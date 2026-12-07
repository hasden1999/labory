import http from 'http';
import { attachStrictPrintSsrfGuard, withPooledPage } from './puppeteerLauncher';
import { GET as getPrintReport } from '../app/api/samples/[id]/print/route';
import { markInternalAuthorizedRequest } from './authSession';

const SAFE_LOCAL_BASE_URL_RE = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/i;

export interface ElectronRenderConfig {
  url: string;
  token: string;
}

export function resolveSafePuppeteerBaseUrl(rawBaseUrl?: string, fallbackPort?: string): string {
  const candidate = String(rawBaseUrl || '').trim().replace(/\/+$/, '');
  if (SAFE_LOCAL_BASE_URL_RE.test(candidate)) {
    return candidate;
  }
  const rawPort = String(fallbackPort || process.env.LABRYO_PUBLIC_PORT || process.env.PORT || '8080').trim();
  const safePort = /^\d{1,5}$/.test(rawPort) ? rawPort : '8080';
  return `http://127.0.0.1:${safePort}`;
}

export function resolveElectronRenderConfig(): ElectronRenderConfig | null {
  const rawUrl = String(process.env.LABRYO_ELECTRON_RENDER_URL || '').trim().replace(/\/+$/, '');
  const token = String(process.env.LABRYO_ELECTRON_RENDER_TOKEN || '').trim();
  if (!rawUrl || !token) return null;
  if (!SAFE_LOCAL_BASE_URL_RE.test(rawUrl)) return null;
  return { url: rawUrl, token };
}

export function postLoopbackJson(
  endpointUrl: string,
  token: string,
  payload: Record<string, unknown>,
  timeoutMs = 25000
): Promise<{ statusCode: number; contentType: string; body: Buffer }> {
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(endpointUrl);
    } catch {
      reject(new Error('Invalid Electron renderer URL'));
      return;
    }
    if (parsed.protocol !== 'http:' || (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost')) {
      reject(new Error('Electron renderer URL must be loopback http://127.0.0.1 or localhost'));
      return;
    }

    const bodyBuf = Buffer.from(JSON.stringify(payload), 'utf8');
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: Number(parsed.port) || 80,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': bodyBuf.length,
          'x-labryo-render-token': token,
          Connection: 'close',
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode || 500,
            contentType: String(res.headers['content-type'] || ''),
            body: Buffer.concat(chunks),
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Electron renderer request timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);
    req.write(bodyBuf);
    req.end();
  });
}

export async function renderPdfViaElectron(
  html: string,
  options: {
    paperSize?: 'A4' | 'A5' | string;
    baseUrl?: string;
    timeoutMs?: number;
    config?: ElectronRenderConfig | null;
  } = {}
): Promise<Buffer> {
  const cfg = options.config ?? resolveElectronRenderConfig();
  if (!cfg) {
    throw new Error('Electron PDF renderer is not configured');
  }
  const effectivePaper = String(options.paperSize || 'A4').toUpperCase() === 'A5' ? 'A5' : 'A4';
  const res = await postLoopbackJson(
    `${cfg.url}/render-pdf`,
    cfg.token,
    {
      html,
      baseUrl: options.baseUrl,
      paperSize: effectivePaper,
      printBackground: true,
      preferCSSPageSize: true,
      timeoutMs: options.timeoutMs || 25000,
    },
    (options.timeoutMs || 25000) + 2000
  );

  if (res.statusCode !== 200) {
    const errText = res.body.toString('utf8').slice(0, 300);
    throw new Error(`Electron PDF renderer failed (${res.statusCode}): ${errText}`);
  }
  if (!res.body || res.body.length === 0) {
    throw new Error('Electron PDF renderer returned an empty PDF buffer');
  }
  return res.body;
}

interface GeneratePdfOptions {
  section?: string;
  baseUrl?: string;
  testIds?: string[];
  paperSize?: 'A4' | 'A5' | string;
  hidePrevious?: boolean;
  showPrevious?: boolean;
  reportDate?: string;
}

export interface RenderHtmlToPdfOptions {
  paperSize?: 'A4' | 'A5' | string;
  baseUrl?: string;
  requestUrl?: string | URL;
  timeoutMs?: number;
}

/**
 * Renders an HTML document into an authentic vector PDF buffer using Electron's
 * pooled hidden BrowserWindow renderer when available, with Puppeteer fallback.
 */
export async function renderHtmlToPdfBuffer(
  rawHtml: string,
  options?: RenderHtmlToPdfOptions
): Promise<Buffer> {
  let parsedBase: string | undefined = options?.baseUrl;
  let fallbackPort: string | undefined;
  if (!parsedBase && options?.requestUrl) {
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

  const effectivePaper = String(options?.paperSize || 'A4').toUpperCase();
  const pdfFormat = effectivePaper === 'A5' ? 'A5' : 'A4';
  const timeoutMs = options?.timeoutMs || 25000;

  // Fast path: when running inside Electron desktop, delegate directly to pooled hidden BrowserWindow
  // over authenticated loopback micro-server (zero 2nd Chromium launch, <300-600ms warm).
  // AUD-70: Retry ElectronPdfRenderer once after brief pause in case its hidden window just self-recovered from a crash.
  const electronCfg = resolveElectronRenderConfig();
  if (electronCfg) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await renderPdfViaElectron(html, {
          paperSize: pdfFormat,
          baseUrl: safeBaseUrl,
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
          '[PDFGenerator] Electron pooled renderer unavailable after retry, falling back to Puppeteer:',
          electronErr?.message || electronErr
        );
      }
    }
  }

  // AUD-67 / AUD-44: Strictly enforce bounded concurrency, timeout & SSRF request allowlist
  return await withPooledPage(async (page) => {
    page.setDefaultTimeout(timeoutMs);
    await attachStrictPrintSsrfGuard(page, options?.baseUrl ? [options.baseUrl] : []);
    await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: Math.min(timeoutMs, 20000) });

    // Ensure all web fonts are loaded
    await page.evaluateHandle('document.fonts.ready').catch(() => {});

    const pdfUint8Array = await page.pdf({
      format: pdfFormat,
      printBackground: true,
      preferCSSPageSize: true,
      margin: { top: '0mm', right: '0mm', bottom: '0mm', left: '0mm' },
    });

    return Buffer.from(pdfUint8Array);
  }, timeoutMs);
}

/**
 * Generates an authentic vector PDF representation of the medical report
 * using Puppeteer and the exact same HTML/CSS template engine as print/route.ts.
 * Reflects all template styles, custom colors, logos, and clinical findings.
 */
export async function generatePuppeteerPdf(
  sampleId: string,
  requestUrl?: string | URL,
  options?: GeneratePdfOptions
): Promise<Buffer> {
  const section = (options?.section || 'all').toLowerCase();
  const safeSampleId = encodeURIComponent(String(sampleId));
  let urlObj: URL;
  try {
    urlObj = requestUrl ? new URL(String(requestUrl)) : new URL(`http://127.0.0.1:8080/api/samples/${safeSampleId}/print`);
  } catch {
    urlObj = new URL(`http://127.0.0.1:8080/api/samples/${safeSampleId}/print`);
  }
  
  urlObj.pathname = `/api/samples/${safeSampleId}/print`;
  urlObj.searchParams.set('force', 'true');
  if (section && section !== 'all') {
    urlObj.searchParams.set('section', section);
  }
  if (Array.isArray(options?.testIds) && options!.testIds.length > 0) {
    urlObj.searchParams.set('testIds', options!.testIds.join(','));
  }
  if (options?.paperSize) {
    urlObj.searchParams.set('paperSize', String(options.paperSize).toUpperCase());
  }
  if (options?.hidePrevious) {
    urlObj.searchParams.set('hidePrevious', 'true');
  } else if (options?.showPrevious) {
    urlObj.searchParams.set('showPrevious', 'true');
  }
  if (options?.reportDate && options.reportDate.trim()) {
    urlObj.searchParams.set('reportDate', options.reportDate.trim());
  }

  const customRequest = markInternalAuthorizedRequest(
    new Request(urlObj.toString(), {
      headers: {
        'Accept': 'text/html',
        'User-Agent': 'Labryo-Internal-PDF-Renderer',
      },
    })
  );

  const printResponse = await getPrintReport(customRequest, { params: Promise.resolve({ id: sampleId }) });
  if (!printResponse.ok) {
    throw new Error(`فشل إنشاء قالب التقرير للطباعة (Status: ${printResponse.status})`);
  }
  const blockedReason = printResponse.headers.get('X-Report-Blocked');
  if (blockedReason) {
    throw new Error('لا توجد نتائج مدخلة للفحوصات المحددة لتوليد ملف PDF.');
  }

  const html = await printResponse.text();
  const candidateBaseUrl = options?.baseUrl || `${urlObj.protocol}//${urlObj.host}`;
  const effectivePaper = String(options?.paperSize || urlObj.searchParams.get('paperSize') || 'A4').toUpperCase();

  return renderHtmlToPdfBuffer(html, {
    paperSize: effectivePaper,
    baseUrl: candidateBaseUrl,
    requestUrl: urlObj,
  });
}
