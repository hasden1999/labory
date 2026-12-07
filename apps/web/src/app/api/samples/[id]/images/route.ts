import { NextResponse } from 'next/server';
import { lookupSampleByIdOrNumber, recordAuditLogSql } from '../../../../../lib/repos';
import { generateReportImages } from '../../../../../lib/puppeteerImageGenerator';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';
import { withAuditActor } from '../../../../../lib/auditContext';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';
import { parseReportDateOverride } from '../../../../../lib/formatters';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const guard = await enforceApiRbac(request, {
    routePath: `/api/samples/${params.id}/images`,
    method: 'GET',
  });
  if (!guard.ok) return guard.response;

  const sample = await lookupSampleByIdOrNumber(params.id);

  if (!sample) {
    return NextResponse.json({ error: 'Sample not found' }, { status: 404 });
  }

  const { searchParams } = new URL(request.url);
  const section = (searchParams.get('section') || 'all').toLowerCase();
  const format = (searchParams.get('format') || 'png').toLowerCase();
  const paperSize = searchParams.get('paperSize') || undefined;
  const hidePrevious = searchParams.get('hidePrevious') === 'true' || searchParams.get('hidePrevious') === '1';
  const reportDateOverride = parseReportDateOverride(
    searchParams.get('reportDate'),
    sample.createdAt
  );
  const testIds = (searchParams.get('testIds') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  try {
    const isPng = format !== 'jpeg' && format !== 'jpg';
    const images = await generateReportImages(sample.id, request.url, {
      section,
      format: isPng ? 'png' : 'jpeg',
      paperSize,
      hidePrevious,
      reportDate: reportDateOverride?.localDateTime,
      testIds: testIds.length > 0 ? testIds : undefined,
    });

    const patient = sample.patient || { name: 'المريض' };
    const totalPages = images.length;

    const pages = images.map((img, idx) => ({
      pageIndex: img.pageIndex,
      pageNumber: idx + 1,
      totalPages,
      dataUrl: img.dataUrl,
      imageUrl: `/api/samples/${sample.id}/image?section=${section}&page=${img.pageIndex}&format=${isPng ? 'png' : 'jpeg'}`,
      caption: totalPages > 1
        ? `📄 صورة (${idx + 1}/${totalPages}): تقرير التحاليل الطبية المعتمد - عينة #${sample.sampleNumber}\nالمريض: ${patient.name}`
        : `📄 تقرير التحاليل الطبية المعتمد - عينة #${sample.sampleNumber}\nالمريض: ${patient.name}`,
    }));

    await withAuditActor(request, () =>
      recordAuditLogSql({
        action: 'REPORT_EXPORTED',
        entity: 'SAMPLE',
        entityId: sample.id,
        details: {
          summary: `تصدير صور التقرير (${totalPages} صفحة) للعينة #${sample.sampleNumber}`,
          format: 'images',
          sampleNumber: sample.sampleNumber,
          section,
          totalPages,
          ...(reportDateOverride ? { customReportDate: reportDateOverride.localDateTime } : {}),
        },
      })
    );

    return NextResponse.json({
      sampleId: sample.id,
      sampleNumber: sample.sampleNumber,
      patientName: patient.name,
      totalPages,
      pages,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل توليد صور التقرير الطبي', { logTag: 'ImagesRoute' });
  }
}
