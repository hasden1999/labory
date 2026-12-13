import { NextResponse } from 'next/server';
import { getDoctorCommissionReportSql } from '../../../../../lib/repos';
import {
  buildDoctorCommissionReportHtml,
  buildDoctorWhatsAppMessage,
  formatDoctorDisplayName,
} from '../../../../../lib/doctorCommissionReport';
import { renderHtmlToImages } from '../../../../../lib/htmlToImageRenderer';
import { renderHtmlToPdfBuffer } from '../../../../../lib/puppeteerPdfGenerator';
import { requireRole } from '../../../../../lib/authSession';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  try {
    const authGuard = await requireRole(request, [
      'OWNER',
      'ACCOUNTANT',
      'PATHOLOGIST',
      'RECEPTION',
    ]);
    if (!authGuard.ok) {
      return authGuard.response;
    }

    const { searchParams } = new URL(request.url);
    const periodType = searchParams.get('period') || searchParams.get('periodType') || 'month';
    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');
    const weekOffset = searchParams.get('weekOffset');
    const year = searchParams.get('year');
    const month = searchParams.get('month');
    const detailMode = searchParams.get('detail') || searchParams.get('detailMode') || 'detailed';
    const format = String(searchParams.get('format') || 'json').trim().toLowerCase();
    const imageFormat: 'png' | 'jpeg' =
      String(searchParams.get('imageFormat') || 'png').trim().toLowerCase() === 'jpeg'
        ? 'jpeg'
        : 'png';
    const isDownload = searchParams.get('download') === '1' || searchParams.get('download') === 'true';
    const paperSize: 'A4' | 'A5' =
      String(searchParams.get('paperSize') || 'A4').trim().toUpperCase() === 'A5' ? 'A5' : 'A4';

    const report = await getDoctorCommissionReportSql(params.id, {
      periodType,
      startDate,
      endDate,
      weekOffset,
      year,
      month,
      detailMode,
    });

    if (!report) {
      return NextResponse.json({ message: 'الطبيب غير موجود' }, { status: 404 });
    }

    const whatsappMessage = buildDoctorWhatsAppMessage(report);

    if (format === 'html') {
      const html = buildDoctorCommissionReportHtml(report, { paperSize });
      return new NextResponse(html, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'private, no-store',
        },
      });
    }

    if (format === 'pdf') {
      const html = buildDoctorCommissionReportHtml(report, { paperSize });
      const pdfBuffer = await renderHtmlToPdfBuffer(html, {
        paperSize,
        requestUrl: request.url,
      });
      const safeDocName = report.doctor.name.replace(/[\\/:*?"<>|\s]+/g, '_');
      const fileName = `تقرير_نسبة_${safeDocName}_${report.period.fileSlug}.pdf`;
      return new NextResponse(new Uint8Array(pdfBuffer), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `${isDownload ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(fileName)}`,
          'Cache-Control': 'private, no-store',
        },
      });
    }

    if (format === 'images') {
      const html = buildDoctorCommissionReportHtml(report);
      const images = await renderHtmlToImages(html, {
        format: imageFormat,
        requestUrl: request.url,
      });
      const safeDocName = report.doctor.name.replace(/[\\/:*?"<>|\s]+/g, '_');
      const ext = imageFormat === 'jpeg' ? 'jpg' : 'png';
      return NextResponse.json(
        {
          doctorId: report.doctor.id,
          doctorName: formatDoctorDisplayName(report.doctor.name),
          periodLabel: report.period.labelAr,
          fileSlug: report.period.fileSlug,
          totalPages: images.length,
          caption: whatsappMessage,
          pages: images.map((img, idx) => ({
            pageIndex: img.pageIndex,
            pageNumber: idx + 1,
            totalPages: images.length,
            dataUrl: img.dataUrl,
            fileName:
              images.length > 1
                ? `تقرير_نسبة_${safeDocName}_${report.period.fileSlug}_صفحة_${idx + 1}.${ext}`
                : `تقرير_نسبة_${safeDocName}_${report.period.fileSlug}.${ext}`,
          })),
        },
        {
          headers: {
            'Cache-Control': 'private, no-store',
          },
        }
      );
    }

    return NextResponse.json(
      {
        report,
        whatsappMessage,
      },
      {
        headers: {
          'Cache-Control': 'private, no-store',
        },
      }
    );
  } catch (err: any) {
    console.error('[DoctorReportAPI] GET error:', err);
    return safeApiErrorResponse(err, 'فشل إنشاء تقرير نسبة الطبيب', { logTag: 'doctors_id_report' });
  }
}
