import { getSharedBrowser } from './puppeteerLauncher';
import { GET as getPrintReport } from '../app/api/samples/[id]/print/route';

const SAFE_LOCAL_BASE_URL_RE = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/i;

export function resolveSafePuppeteerBaseUrl(rawBaseUrl?: string, fallbackPort?: string): string {
  const candidate = String(rawBaseUrl || '').trim().replace(/\/+$/, '');
  if (SAFE_LOCAL_BASE_URL_RE.test(candidate)) {
    return candidate;
  }
  const rawPort = String(fallbackPort || process.env.PORT || '8080').trim();
  const safePort = /^\d{1,5}$/.test(rawPort) ? rawPort : '8080';
  return `http://127.0.0.1:${safePort}`;
}

interface GeneratePdfOptions {
  section?: string;
  baseUrl?: string;
  testIds?: string[];
  paperSize?: 'A4' | 'A5' | string;
  hidePrevious?: boolean;
  showPrevious?: boolean;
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

  const customRequest = new Request(urlObj.toString(), {
    headers: {
      'Accept': 'text/html',
      'User-Agent': 'Labryo-Internal-PDF-Renderer',
    },
  });

  const printResponse = await getPrintReport(customRequest, { params: { id: sampleId } });
  if (!printResponse.ok) {
    throw new Error(`فشل إنشاء قالب التقرير للطباعة (Status: ${printResponse.status})`);
  }
  const blockedReason = printResponse.headers.get('X-Report-Blocked');
  if (blockedReason) {
    throw new Error('لا توجد نتائج مدخلة للفحوصات المحددة لتوليد ملف PDF.');
  }

  let html = await printResponse.text();
  const candidateBaseUrl = options?.baseUrl || `${urlObj.protocol}//${urlObj.host}`;
  const safeBaseUrl = resolveSafePuppeteerBaseUrl(candidateBaseUrl, urlObj.port);

  // Inject strictly validated loopback <base href="..."> so local fonts and assets resolve safely
  if (!html.includes('<base ')) {
    html = html.replace('<head>', `<head>\n  <base href="${safeBaseUrl}/">`);
  }

  const browser = await getSharedBrowser();
  const page = await browser.newPage();

  try {
    page.setDefaultTimeout(25000);
    await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 20000 });

    // Ensure all web fonts are loaded
    await page.evaluateHandle('document.fonts.ready').catch(() => {});

    const effectivePaper = String(options?.paperSize || urlObj.searchParams.get('paperSize') || 'A4').toUpperCase();
    const pdfFormat = effectivePaper === 'A5' ? 'A5' : 'A4';

    const pdfUint8Array = await page.pdf({
      format: pdfFormat,
      printBackground: true,
      preferCSSPageSize: true,
      margin: { top: '0mm', right: '0mm', bottom: '0mm', left: '0mm' },
    });

    return Buffer.from(pdfUint8Array);
  } finally {
    await page.close().catch(() => {});
  }
}
