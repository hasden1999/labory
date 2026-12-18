import { attachStrictPrintSsrfGuard, withPooledPage } from './puppeteerLauncher';
import { lookupSampleByIdOrNumber } from './repos';
import { GET as getPrintReport } from '../app/api/samples/[id]/print/route';
import { markInternalAuthorizedRequest } from './authSession';
import {
  postLoopbackJson,
  resolveElectronRenderConfig,
  resolveSafePuppeteerBaseUrl,
  type ElectronRenderConfig,
} from './puppeteerPdfGenerator';

export interface ReportImageResult {
  buffer: Buffer;
  dataUrl: string;
  pageIndex: number;
  totalPages: number;
}

export interface GenerateReportImagesOptions {
  section?: string;
  format?: 'png' | 'jpeg';
  pageIndex?: number;
  testIds?: string[];
  paperSize?: 'A4' | 'A5' | string;
  hidePrevious?: boolean;
  reportDate?: string;
}

export async function renderImagesViaElectron(
  html: string,
  options: {
    baseUrl?: string;
    format?: 'png' | 'jpeg';
    pageIndex?: number;
    quality?: number;
    width?: number;
    deviceScaleFactor?: number;
    timeoutMs?: number;
    config?: ElectronRenderConfig | null;
  } = {}
): Promise<ReportImageResult[]> {
  const cfg = options.config ?? resolveElectronRenderConfig();
  if (!cfg) {
    throw new Error('Electron image renderer is not configured');
  }
  const format = (options.format || 'png').toLowerCase() === 'jpeg' ? 'jpeg' : 'png';
  const mime = format === 'png' ? 'image/png' : 'image/jpeg';
  const res = await postLoopbackJson(
    `${cfg.url}/render-image`,
    cfg.token,
    {
      html,
      baseUrl: options.baseUrl,
      format,
      quality: options.quality ?? 92,
      pageIndex: options.pageIndex,
      width: options.width ?? 840,
      deviceScaleFactor: options.deviceScaleFactor ?? 2,
      timeoutMs: options.timeoutMs || 25000,
    },
    (options.timeoutMs || 25000) + 2000
  );

  if (res.statusCode !== 200) {
    const errText = res.body.toString('utf8').slice(0, 300);
    throw new Error(`Electron image renderer failed (${res.statusCode}): ${errText}`);
  }

  let parsed: any = null;
  try {
    parsed = JSON.parse(res.body.toString('utf8'));
  } catch {
    throw new Error('Electron image renderer returned invalid JSON');
  }

  const rawPages = Array.isArray(parsed?.pages) ? parsed.pages : [];
  if (rawPages.length === 0) {
    throw new Error('Electron image renderer returned zero pages');
  }

  return rawPages.map((p: any, idx: number) => {
    const base64 = String(p.base64 || '').replace(/^data:image\/\w+;base64,/, '');
    const buffer = Buffer.from(base64, 'base64');
    const pageMime = typeof p.mime === 'string' && p.mime ? p.mime : mime;
    const dataUrl =
      typeof p.dataUrl === 'string' && p.dataUrl.startsWith('data:image/')
        ? p.dataUrl
        : `data:${pageMime};base64,${buffer.toString('base64')}`;
    return {
      buffer,
      dataUrl,
      pageIndex: typeof p.pageIndex === 'number' ? p.pageIndex : idx,
      totalPages: typeof p.totalPages === 'number' ? p.totalPages : rawPages.length,
    };
  });
}

/**
 * Generates independent, high-resolution (2x Retina) medical report images for each page/card.
 * If a sample contains multiple cards (e.g. Chemistry/Sugar + Urine/GUE), each card is
 * captured as a distinct, un-cropped, properly formatted A4 image instead of a single long image.
 */
export async function generateReportImages(
  sampleId: string,
  reqUrl?: string,
  options?: GenerateReportImagesOptions
): Promise<ReportImageResult[]> {
  const sample = await lookupSampleByIdOrNumber(sampleId);
  if (!sample) {
    throw new Error(`العينة غير موجودة: ${sampleId}`);
  }

  const effectiveReqUrl = reqUrl || 'http://127.0.0.1:8080/api/samples/image';
  let urlObj: URL;
  try {
    urlObj = new URL(effectiveReqUrl);
  } catch {
    urlObj = new URL('http://127.0.0.1:8080/api/samples/image');
  }
  const safeBaseUrl = resolveSafePuppeteerBaseUrl(`${urlObj.protocol}//${urlObj.host}`, urlObj.port);
  const safeSampleId = encodeURIComponent(String(sample.id));

  const printUrl = new URL(`/api/samples/${safeSampleId}/print`, safeBaseUrl);
  printUrl.searchParams.set('mode', 'single');
  printUrl.searchParams.set('force', 'true');
  if (options?.section && options.section !== 'all') {
    printUrl.searchParams.set('section', options.section);
  }
  if (Array.isArray(options?.testIds) && options!.testIds.length > 0) {
    printUrl.searchParams.set('testIds', options!.testIds.join(','));
  }
  if (options?.paperSize) {
    printUrl.searchParams.set('paperSize', String(options.paperSize).toUpperCase());
  }
  if (options?.hidePrevious) {
    printUrl.searchParams.set('hidePrevious', 'true');
  }
  if (options?.reportDate && options.reportDate.trim()) {
    printUrl.searchParams.set('reportDate', options.reportDate.trim());
  }

  const customRequest = markInternalAuthorizedRequest(
    new Request(printUrl.toString(), {
      headers: { 'host': new URL(safeBaseUrl).host },
    })
  );

  const printResponse = await getPrintReport(customRequest, { params: Promise.resolve({ id: sample.id }) });
  const blockedReason = printResponse.headers.get('X-Report-Blocked');
  if (blockedReason) {
    throw new Error('لا توجد نتائج مدخلة للفحوصات المحددة لتوليد صورة التقرير.');
  }
  let html = await printResponse.text();

  if (!html.includes('<base ')) {
    html = html.replace('<head>', `<head>\n  <base href="${safeBaseUrl}/">`);
  }

  // Fast path: when running inside Electron desktop, delegate directly to pooled hidden BrowserWindow
  // over authenticated loopback micro-server (zero 2nd Chromium launch, <300-600ms warm).
  // AUD-70: Retry ElectronPdfRenderer once after brief pause on transient hidden-window crash recovery.
  const electronCfg = resolveElectronRenderConfig();
  if (electronCfg) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await renderImagesViaElectron(html, {
          baseUrl: safeBaseUrl,
          format: (options?.format || 'png').toLowerCase() === 'jpeg' ? 'jpeg' : 'png',
          pageIndex: options?.pageIndex,
          quality: 92,
          width: 840,
          timeoutMs: 25000,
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
          '[ImageGenerator] Electron pooled renderer unavailable after retry, falling back to Puppeteer:',
          electronErr?.message || electronErr
        );
      }
    }
  }

  // AUD-67 / AUD-44: Strictly enforce bounded concurrency, timeout & SSRF request allowlist
  return await withPooledPage(async (page) => {
    await attachStrictPrintSsrfGuard(page, safeBaseUrl ? [safeBaseUrl] : []);
    await page.setViewport({
      width: 840,
      height: 1100,
      deviceScaleFactor: 2,
    });

    await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 15000 });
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
    const isPng = (options?.format || 'png').toLowerCase() === 'png';
    const mime = isPng ? 'image/png' : 'image/jpeg';

    if (cards.length === 0) {
      const buf = await page.screenshot({
        type: isPng ? 'png' : 'jpeg',
        ...(isPng ? {} : { quality: 92 }),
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

    if (options?.pageIndex !== undefined && options.pageIndex >= 0 && options.pageIndex < cards.length) {
      const targetCard = cards[options.pageIndex];
      const buf = await targetCard.screenshot({
        type: isPng ? 'png' : 'jpeg',
        ...(isPng ? {} : { quality: 92 }),
      });
      const nodeBuffer = Buffer.from(buf);
      return [
        {
          buffer: nodeBuffer,
          dataUrl: `data:${mime};base64,${nodeBuffer.toString('base64')}`,
          pageIndex: options.pageIndex,
          totalPages: cards.length,
        },
      ];
    }

    const results: ReportImageResult[] = [];
    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      const buf = await card.screenshot({
        type: isPng ? 'png' : 'jpeg',
        ...(isPng ? {} : { quality: 92 }),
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
  }, 25000);
}
