import { NextResponse } from 'next/server';
import { lookupSampleByIdOrNumber } from '../../../../../lib/repos';
import { generatePuppeteerPdf } from '../../../../../lib/puppeteerPdfGenerator';

export async function GET(request: Request, { params }: { params: { id: string } }) {
  const sample = await lookupSampleByIdOrNumber(params.id);

  if (!sample) {
    return new Response('العينة غير موجودة (Sample not found)', { status: 404 });
  }

  const { searchParams } = new URL(request.url);
  const section = searchParams.get('section') || 'all';
  const paperSize = searchParams.get('paperSize') || undefined;
  const hidePrevious = searchParams.get('hidePrevious') === 'true' || searchParams.get('hidePrevious') === '1';
  const showPrevious = searchParams.get('showPrevious') === 'true' || searchParams.get('showPrevious') === '1';
  const download = searchParams.get('download') === '1' || searchParams.get('download') === 'true';
  const testIdsRaw = searchParams.get('testIds') || '';
  const testIds = testIdsRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  try {
    const pdfBuffer = await generatePuppeteerPdf(sample.id, request.url, {
      section,
      paperSize,
      hidePrevious,
      showPrevious,
      testIds: testIds.length > 0 ? testIds : undefined,
    });
    const safeArabicPatient = (sample.patient?.name || 'مريض').replace(/[\\/:*?"<>|\s]/g, '_');
    const fileName = `تقرير_طبي_عينة_${sample.sampleNumber}_${safeArabicPatient}.pdf`;
    const disposition = download ? 'attachment' : 'inline';

    return new Response(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${disposition}; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
    });
  } catch (err: any) {
    console.error('[PuppeteerPDFRoute] Error:', err);
    const msg = err?.message || 'فشل توليد ملف PDF';
    const isBlocked = msg.includes('لا توجد نتائج مدخلة');
    return NextResponse.json({ message: msg }, { status: isBlocked ? 400 : 500 });
  }
}
