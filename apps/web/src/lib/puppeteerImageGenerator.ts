import { getSharedBrowser } from './puppeteerLauncher';
import { isSqlitePrimaryEnabled, lookupSampleByIdOrNumber } from './repos';
import { GET as getPrintReport } from '../app/api/samples/[id]/print/route';
import { resolveSafePuppeteerBaseUrl } from './puppeteerPdfGenerator';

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
  let sample: any = null;
  if (isSqlitePrimaryEnabled()) {
    sample = await lookupSampleByIdOrNumber(sampleId);
  } else {
    const { getStore } = await import('./serverStore');
    const store = getStore();
    sample = store.samples.find(s => s.id === sampleId || String(s.sampleNumber) === sampleId) || null;
    if (!sample) {
      sample = await lookupSampleByIdOrNumber(sampleId);
    }
  }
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

  const customRequest = new Request(printUrl.toString(), {
    headers: { 'host': new URL(safeBaseUrl).host },
  });

  const printResponse = await getPrintReport(customRequest, { params: { id: sample.id } });
  const blockedReason = printResponse.headers.get('X-Report-Blocked');
  if (blockedReason) {
    throw new Error('لا توجد نتائج مدخلة للفحوصات المحددة لتوليد صورة التقرير.');
  }
  let html = await printResponse.text();

  if (!html.includes('<base ')) {
    html = html.replace('<head>', `<head>\n  <base href="${safeBaseUrl}/">`);
  }

  const browser = await getSharedBrowser();
  const page = await browser.newPage();
  try {
    await page.setViewport({
      width: 840,
      height: 1100,
      deviceScaleFactor: 2,
    });

    await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await page.evaluateHandle('document.fonts.ready').catch(() => {});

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
  } finally {
    await page.close().catch(() => {});
  }
}
