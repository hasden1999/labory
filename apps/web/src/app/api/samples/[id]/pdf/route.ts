import { NextResponse } from 'next/server';
import { lookupSampleByIdOrNumber, recordAuditLogSql } from '../../../../../lib/repos';
import { generatePuppeteerPdf } from '../../../../../lib/puppeteerPdfGenerator';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';
import { withAuditActor } from '../../../../../lib/auditContext';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';
import { parseReportDateOverride } from '../../../../../lib/formatters';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const guard = await enforceApiRbac(request, {
    routePath: `/api/samples/${params.id}/pdf`,
    method: 'GET',
  });
  if (!guard.ok) return guard.response;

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
  const reportDateOverride = parseReportDateOverride(
    searchParams.get('reportDate'),
    sample.createdAt
  );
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
      reportDate: reportDateOverride?.localDateTime,
      testIds: testIds.length > 0 ? testIds : undefined,
    });
    const safeArabicPatient = (sample.patient?.name || 'مريض').replace(/[\\/:*?"<>|\s]/g, '_');
    const fileName = `تقرير_طبي_عينة_${sample.sampleNumber}_${safeArabicPatient}.pdf`;
    const disposition = download ? 'attachment' : 'inline';

    await withAuditActor(request, () =>
      recordAuditLogSql({
        action: 'REPORT_EXPORTED',
        entity: 'SAMPLE',
        entityId: sample.id,
        details: {
          summary: `تصدير تقرير PDF للعينة #${sample.sampleNumber}`,
          format: 'pdf',
          sampleNumber: sample.sampleNumber,
          section,
          paperSize: paperSize || 'A4',
          download,
          ...(reportDateOverride ? { customReportDate: reportDateOverride.localDateTime } : {}),
        },
      })
    );

    return new Response(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${disposition}; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
    });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.includes('لا توجد نتائج مدخلة')) {
      return NextResponse.json({ message: msg }, { status: 400 });
    }
    return safeApiErrorResponse(err, 'فشل توليد ملف PDF', { logTag: 'PuppeteerPDFRoute' });
  }
}
