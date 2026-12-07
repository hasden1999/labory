import { NextResponse } from 'next/server';
import { lookupSampleByIdOrNumber, recordAuditLogSql } from '../../../../../lib/repos';
import { generateReportImages } from '../../../../../lib/puppeteerImageGenerator';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';
import { withAuditActor } from '../../../../../lib/auditContext';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const guard = await enforceApiRbac(request, {
    routePath: `/api/samples/${params.id}/image`,
    method: 'GET',
  });
  if (!guard.ok) return guard.response;

  const sample = await lookupSampleByIdOrNumber(params.id);

  if (!sample) {
    return new Response('Sample not found', { status: 404 });
  }

  const { searchParams } = new URL(request.url);
  const section = (searchParams.get('section') || 'all').toLowerCase();
  const format = (searchParams.get('format') || 'png').toLowerCase();
  const pageParam = searchParams.get('page');
  const returnAllJson = searchParams.get('all') === 'true' || format === 'json';
  const paperSize = searchParams.get('paperSize') || undefined;
  const hidePrevious = searchParams.get('hidePrevious') === 'true' || searchParams.get('hidePrevious') === '1';
  const testIds = (searchParams.get('testIds') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const requestedPageIndex = pageParam !== null && pageParam !== undefined && pageParam !== ''
    ? parseInt(pageParam, 10)
    : undefined;

  try {
    const isPng = format === 'png';
    const images = await generateReportImages(sample.id, request.url, {
      section,
      format: isPng ? 'png' : 'jpeg',
      pageIndex: requestedPageIndex,
      paperSize,
      hidePrevious,
      testIds: testIds.length > 0 ? testIds : undefined,
    });

    if (returnAllJson) {
      return NextResponse.json({
        sampleId: sample.id,
        sampleNumber: sample.sampleNumber,
        totalPages: images.length > 0 ? images[0].totalPages : 0,
        images: images.map(img => ({
          pageIndex: img.pageIndex,
          dataUrl: img.dataUrl,
        })),
      });
    }

    const targetImg = images[0];
    if (!targetImg) {
      return new Response('No report image generated', { status: 500 });
    }

    const pageSuffix = requestedPageIndex !== undefined ? `-p${requestedPageIndex + 1}` : '';
    const ext = isPng ? 'png' : 'jpg';

    await withAuditActor(request, () =>
      recordAuditLogSql({
        action: 'REPORT_EXPORTED',
        entity: 'SAMPLE',
        entityId: sample.id,
        details: {
          summary: `تصدير صورة التقرير للعينة #${sample.sampleNumber}`,
          format: isPng ? 'png' : 'jpeg',
          sampleNumber: sample.sampleNumber,
          section,
          totalPages: targetImg.totalPages,
          pageIndex: targetImg.pageIndex,
        },
      })
    );

    return new Response(new Uint8Array(targetImg.buffer), {
      status: 200,
      headers: {
        'Content-Type': isPng ? 'image/png' : 'image/jpeg',
        'Content-Disposition': `inline; filename="sample-${sample.sampleNumber}-${section}${pageSuffix}.${ext}"`,
        'X-Total-Pages': String(targetImg.totalPages),
        'X-Page-Index': String(targetImg.pageIndex),
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل توليد صورة التقرير الطبي', { logTag: 'ImageRoute' });
  }
}
