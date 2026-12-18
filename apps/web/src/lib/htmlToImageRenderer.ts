import { attachStrictPrintSsrfGuard, withPooledPage } from './puppeteerLauncher';
import {
  renderImagesViaElectron,
  type ReportImageResult,
} from './puppeteerImageGenerator';
import {
  resolveElectronRenderConfig,
  resolveSafePuppeteerBaseUrl,
} from './puppeteerPdfGenerator';

export interface RenderHtmlToImagesOptions {
  format?: 'png' | 'jpeg';
  quality?: number;
  width?: number;
  deviceScaleFactor?: number;
  requestUrl?: string | URL;
  baseUrl?: string;
  timeoutMs?: number;
}

/**
 * Renders any self-contained HTML report document containing `.report-card` sections
 * into high-resolution (2x Retina) PNG/JPEG images using Electron's pooled renderer
 * when available, with automatic Puppeteer fallback.
 */
export async function renderHtmlToImages(
  rawHtml: string,
  options: RenderHtmlToImagesOptions = {}
): Promise<ReportImageResult[]> {
  let parsedBase = options.baseUrl;
  let fallbackPort: string | undefined;
  if (!parsedBase && options.requestUrl) {
    try {
      const u = new URL(String(options.requestUrl));
      parsedBase = `${u.protocol}//${u.host}`;
      fallbackPort = u.port || undefined;
    } catch {}
  }

  const safeBaseUrl = resolveSafePuppeteerBaseUrl(parsedBase, fallbackPort);
  let html = String(rawHtml || '');
  if (!html.includes('<base ')) {
    html = html.replace('<head>', `<head>\n  <base href="${safeBaseUrl}/">`);
  }

  const format: 'png' | 'jpeg' =
    String(options.format || 'png').toLowerCase() === 'jpeg' ? 'jpeg' : 'png';
  const quality = options.quality ?? 92;
  const width = options.width ?? 840;
  const deviceScaleFactor = Math.max(1, Math.min(Number(options.deviceScaleFactor) || 2, 3));
  const timeoutMs = options.timeoutMs ?? 25000;

  const electronCfg = resolveElectronRenderConfig();
  if (electronCfg) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await renderImagesViaElectron(html, {
          baseUrl: safeBaseUrl,
          format,
          quality,
          width,
          deviceScaleFactor,
          timeoutMs,
          config: electronCfg,
        });
      } catch (electronErr: any) {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 250));
          continue;
        }
        if (process.env.LABRYO_ELECTRON_RENDER_STRICT === '1') {
          throw electronErr;
        }
        console.warn(
          '[HtmlToImageRenderer] Electron pooled renderer unavailable after retry, falling back to Puppeteer:',
          electronErr?.message || electronErr
        );
      }
    }
  }

  // AUD-67 / AUD-44: Strictly enforce bounded concurrency, timeout & SSRF request allowlist
  return await withPooledPage(async (page) => {
    await attachStrictPrintSsrfGuard(page, safeBaseUrl ? [safeBaseUrl] : []);
    await page.setViewport({
      width,
      height: 1120,
      deviceScaleFactor,
    });
    await page.setContent(html, {
      waitUntil: 'domcontentloaded',
      timeout: Math.min(timeoutMs, 20000),
    });
    await page
      .evaluate(
        () =>
          new Promise<void>((resolve) => {
            const done = () => resolve();
            const timer = setTimeout(done, 2000);
            const fontsP = document.fonts?.ready?.catch(() => {}) ?? Promise.resolve();
            const imgs = Array.from(document.images || []).map((img) =>
              img.complete
                ? Promise.resolve()
                : new Promise<void>((res) => {
                    img.addEventListener('load', () => res(), { once: true });
                    img.addEventListener('error', () => res(), { once: true });
                  })
            );
            Promise.all([fontsP, ...imgs]).finally(() => {
              clearTimeout(timer);
              done();
            });
          })
      )
      .catch(() => {});

    const cards = await page.$$('.report-card');
    const isPng = format === 'png';
    const mime = isPng ? 'image/png' : 'image/jpeg';

    if (cards.length === 0) {
      const buf = await page.screenshot({
        type: isPng ? 'png' : 'jpeg',
        ...(isPng ? {} : { quality }),
        fullPage: true,
      });
      const nodeBuffer = Buffer.from(buf);
      return [
        {
          buffer: nodeBuffer,
          dataUrl: `data:${mime};base64,${nodeBuffer.toString('base64')}`,
          pageIndex: 0,
          totalPages: 1,
        },
      ];
    }

    const results: ReportImageResult[] = [];
    for (let i = 0; i < cards.length; i++) {
      const buf = await cards[i].screenshot({
        type: isPng ? 'png' : 'jpeg',
        ...(isPng ? {} : { quality }),
      });
      const nodeBuffer = Buffer.from(buf);
      results.push({
        buffer: nodeBuffer,
        dataUrl: `data:${mime};base64,${nodeBuffer.toString('base64')}`,
        pageIndex: i,
        totalPages: cards.length,
      });
    }
    return results;
  }, timeoutMs);
}
