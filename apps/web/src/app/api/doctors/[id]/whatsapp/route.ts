import crypto from 'crypto';
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextResponse } from 'next/server';
import {
  getDoctorCommissionReportSql,
  isSqlitePrimaryEnabled,
  recordAuditLogSql,
} from '../../../../../lib/repos';
import {
  buildDoctorCommissionReportHtml,
  buildDoctorWhatsAppMessage,
  formatDoctorDisplayName,
  normalizeDoctorWhatsAppPhone,
} from '../../../../../lib/doctorCommissionReport';
import { renderHtmlToImages } from '../../../../../lib/htmlToImageRenderer';
import { whatsappWebEngine } from '../../../../../lib/whatsappWebEngine';
import {
  enqueueAndTryDispatchOutbox,
  toOutboxMediaBase64,
  type OutboxMediaItem,
} from '../../../../../lib/outboxWorker';
import { isRequestFromLoopback, requireRole } from '../../../../../lib/authSession';
import { withAuditActor } from '../../../../../lib/auditContext';

export const dynamic = 'force-dynamic';

function getTempFilePath(filename: string): string {
  const tmpDir = process.env.TEMP || process.env.TMP || os.tmpdir();
  return path.join(tmpDir, filename);
}

function resolveWhatsAppDesktopScriptPath(): string | null {
  const candidates: string[] = [];
  const resourcesPath = (process as any).resourcesPath;
  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, 'app.asar.unpacked', 'services', 'whatsappAutoPaste.ps1'));
    candidates.push(path.join(resourcesPath, 'services', 'whatsappAutoPaste.ps1'));
  }
  if (process.execPath) {
    const execDir = path.dirname(process.execPath);
    candidates.push(path.join(execDir, 'resources', 'app.asar.unpacked', 'services', 'whatsappAutoPaste.ps1'));
    candidates.push(path.join(execDir, 'services', 'whatsappAutoPaste.ps1'));
  }
  candidates.push(
    path.join(process.cwd(), 'apps', 'desktop', 'services', 'whatsappAutoPaste.ps1'),
    path.join(process.cwd(), 'services', 'whatsappAutoPaste.ps1'),
    path.join(process.cwd(), 'scripts', 'whatsappAutoPaste.ps1'),
    path.join(process.cwd(), '..', 'desktop', 'services', 'whatsappAutoPaste.ps1'),
    path.join(process.cwd(), '..', '..', 'desktop', 'services', 'whatsappAutoPaste.ps1')
  );
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

export async function POST(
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

    const body = await request.json().catch(() => ({}));
    const periodType = body?.period || body?.periodType || 'month';
    const detailMode = body?.detailMode || body?.detail || 'detailed';
    const requestedMode: 'auto' | 'whatsapp_web' | 'desktop' | 'prepare' =
      ['auto', 'whatsapp_web', 'desktop', 'prepare'].includes(String(body?.mode || 'auto').toLowerCase())
        ? (String(body.mode).toLowerCase() as 'auto' | 'whatsapp_web' | 'desktop' | 'prepare')
        : 'auto';
    const imageFormat: 'png' | 'jpeg' =
      String(body?.imageFormat || 'png').toLowerCase() === 'jpeg' ? 'jpeg' : 'png';

    const report = await getDoctorCommissionReportSql(params.id, {
      periodType,
      startDate: body?.startDate,
      endDate: body?.endDate,
      weekOffset: body?.weekOffset,
      year: body?.year,
      month: body?.month,
      detailMode,
    });

    if (!report) {
      return NextResponse.json({ success: false, message: 'الطبيب غير موجود' }, { status: 404 });
    }

    const docDisplay = formatDoctorDisplayName(report.doctor.name);
    const rawPhone = String(body?.phone ?? report.doctor.phone ?? '').trim();
    const cleanPhone = normalizeDoctorWhatsAppPhone(rawPhone);
    const caption =
      typeof body?.customMessage === 'string' && body.customMessage.trim().length > 0
        ? body.customMessage.trim()
        : buildDoctorWhatsAppMessage(report);

    const waLink = cleanPhone
      ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(caption)}`
      : null;

    if (requestedMode !== 'prepare' && !cleanPhone) {
      return NextResponse.json(
        {
          success: false,
          delivered: false,
          message: `يرجى إدخال رقم واتساب صالح للطبيب (${docDisplay}) قبل الإرسال.`,
        },
        { status: 400 }
      );
    }

    // Generate high-resolution (2x Retina) report image(s) from the HTML template
    const html = buildDoctorCommissionReportHtml(report);
    const renderedImages = await renderHtmlToImages(html, {
      format: imageFormat,
      requestUrl: request.url,
    });

    if (!renderedImages || renderedImages.length === 0) {
      return NextResponse.json(
        { success: false, message: 'تعذر توليد صورة تقرير الطبيب.' },
        { status: 500 }
      );
    }

    const totalPages = renderedImages.length;
    const safeDocName = report.doctor.name.replace(/[\\/:*?"<>|\s]+/g, '_');
    const ext = imageFormat === 'jpeg' ? 'jpg' : 'png';
    const mime = imageFormat === 'jpeg' ? 'image/jpeg' : 'image/png';

    const pagesPayload = renderedImages.map((img, idx) => ({
      pageIndex: img.pageIndex,
      pageNumber: idx + 1,
      totalPages,
      dataUrl: img.dataUrl,
      fileName:
        totalPages > 1
          ? `تقرير_نسبة_${safeDocName}_${report.period.fileSlug}_صفحة_${idx + 1}.${ext}`
          : `تقرير_نسبة_${safeDocName}_${report.period.fileSlug}.${ext}`,
    }));

    if (requestedMode === 'prepare') {
      return NextResponse.json({
        success: true,
        delivered: false,
        mode: 'prepare',
        doctorId: report.doctor.id,
        doctorName: docDisplay,
        phone: cleanPhone,
        waLink,
        caption,
        totalPages,
        pages: pagesPayload,
      });
    }

    const waStatus = whatsappWebEngine.getStatus();
    const shouldUseWhatsAppWeb =
      requestedMode === 'whatsapp_web' || (requestedMode === 'auto' && waStatus.connected);

    // Path 1: Connected built-in WhatsApp Web (Baileys + persistent Outbox)
    if (shouldUseWhatsAppWeb) {
      const outboxItems: OutboxMediaItem[] = renderedImages.map((img, idx) => {
        const isFirst = idx === 0;
        const itemCaption =
          totalPages === 1
            ? caption
            : isFirst
              ? `${caption}\n\n📄 (صفحة 1 من ${totalPages})`
              : `📄 صفحة (${idx + 1} من ${totalPages}) — ${report.period.shortTitleAr}\n${docDisplay} • ${report.period.labelAr}`;
        return {
          type: 'image',
          mediaBase64: toOutboxMediaBase64(img.buffer),
          fileName: pagesPayload[idx].fileName,
          mimetype: mime,
          caption: itemCaption,
        };
      });

      const idempotencyKey =
        typeof body?.idempotencyKey === 'string' && body.idempotencyKey.trim()
          ? body.idempotencyKey.trim()
          : `doc-wa-${report.doctor.id}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

      if (isSqlitePrimaryEnabled()) {
        const outcome = await enqueueAndTryDispatchOutbox({
          channel: 'WHATSAPP_MEDIA',
          idempotencyKey,
          payload: {
            kind: 'WHATSAPP_MEDIA',
            phone: cleanPhone,
            patientName: `${docDisplay} (${report.period.shortTitleAr})`,
            items: outboxItems,
            markDeliveredOnSuccess: false,
          },
        });

        await withAuditActor(request, () =>
          recordAuditLogSql({
            action: 'CREATE',
            entity: 'DOCTOR_COMMISSION',
            entityId: report.doctor.id,
            details: `إرسال ${report.period.shortTitleAr} (${report.period.labelAr}) عبر واتساب للطبيب ${docDisplay} إلى ${cleanPhone} (${totalPages} صفحة) — الحالة: ${outcome.status}`,
          })
        );

        if (outcome.delivered) {
          return NextResponse.json({
            success: true,
            delivered: true,
            queued: false,
            mode: 'whatsapp_web',
            jobId: outcome.jobId,
            messageId: outcome.messageId,
            doctorId: report.doctor.id,
            doctorName: docDisplay,
            phone: cleanPhone,
            totalPages,
            waLink,
            caption,
            message:
              totalPages > 1
                ? `تم إرسال ${totalPages} صور للتقرير مع الملخص النصي إلى واتساب ${docDisplay} بنجاح ✓`
                : `تم إرسال صورة التقرير مع الملخص النصي إلى واتساب ${docDisplay} بنجاح ✓`,
          });
        }

        if (outcome.queued) {
          return NextResponse.json(
            {
              success: true,
              delivered: false,
              queued: true,
              mode: 'whatsapp_web',
              jobId: outcome.jobId,
              status: outcome.status,
              nextRetryAt: outcome.nextRetryAt,
              doctorId: report.doctor.id,
              doctorName: docDisplay,
              phone: cleanPhone,
              totalPages,
              waLink,
              caption,
              message: `تمت جدولة إرسال تقرير ${docDisplay} في صندوق الصادر (Outbox) وسيُرسل تلقائياً فور اتصال واتساب.`,
            },
            { status: 202 }
          );
        }

        return NextResponse.json(
          {
            success: false,
            delivered: false,
            queued: false,
            mode: 'whatsapp_web',
            jobId: outcome.jobId,
            status: outcome.status,
            waLink,
            caption,
            pages: pagesPayload,
            message: outcome.lastError || 'تعذر إرسال التقرير عبر واتساب ويب.',
          },
          { status: 500 }
        );
      }

      // Direct non-SQLite fallback
      for (let i = 0; i < outboxItems.length; i++) {
        const item = outboxItems[i];
        await whatsappWebEngine.sendMedia({
          phone: cleanPhone,
          type: 'image',
          mediaBuffer: item.mediaBase64,
          fileName: item.fileName,
          mimetype: item.mimetype,
          caption: item.caption,
        });
        if (i < outboxItems.length - 1) {
          await new Promise((r) => setTimeout(r, 350));
        }
      }

      return NextResponse.json({
        success: true,
        delivered: true,
        queued: false,
        mode: 'whatsapp_web',
        doctorId: report.doctor.id,
        doctorName: docDisplay,
        phone: cleanPhone,
        totalPages,
        waLink,
        caption,
        message: `تم إرسال صورة التقرير والملخص النصي إلى واتساب ${docDisplay} بنجاح ✓`,
      });
    }

    // Path 2: WhatsApp Desktop auto-paste automation on Windows loopback host
    const scriptPath =
      process.platform === 'win32' && isRequestFromLoopback(request)
        ? resolveWhatsAppDesktopScriptPath()
        : null;

    if (
      scriptPath &&
      /^\d{8,15}$/.test(cleanPhone) &&
      (requestedMode === 'desktop' || requestedMode === 'auto')
    ) {
      const timestamp = Date.now();
      const safeId = report.doctor.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'doc';
      const tempPaths: string[] = [];
      for (let i = 0; i < renderedImages.length; i++) {
        const filePath = getTempFilePath(`labryo-wa-doc-${safeId}-${timestamp}-${i + 1}.${ext}`);
        fs.writeFileSync(filePath, renderedImages[i].buffer);
        tempPaths.push(filePath);
      }

      const tempCaptionPath = getTempFilePath(`labryo-wa-cap-doc-${safeId}-${timestamp}.txt`);
      fs.writeFileSync(tempCaptionPath, caption, 'utf8');

      const args = [
        '-STA',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        scriptPath,
        '-Phone',
        cleanPhone,
        '-ImagePath',
        tempPaths[0],
        '-ImagePaths',
        tempPaths.join('|'),
        '-CaptionFile',
        tempCaptionPath,
      ];

      execFile('powershell', args, { windowsHide: true }, (err) => {
        if (err) {
          console.error('[DoctorWhatsAppDesktop] execFile error:', err);
        }
      });

      await withAuditActor(request, () =>
        recordAuditLogSql({
          action: 'CREATE',
          entity: 'DOCTOR_COMMISSION',
          entityId: report.doctor.id,
          details: `فتح واتساب سطح المكتب وإرفاق ${report.period.shortTitleAr} (${totalPages} صفحة) للطبيب ${docDisplay} (${cleanPhone})`,
        })
      );

      return NextResponse.json({
        success: true,
        delivered: false,
        queued: false,
        mode: 'desktop',
        doctorId: report.doctor.id,
        doctorName: docDisplay,
        phone: cleanPhone,
        totalPages,
        waLink,
        caption,
        message:
          totalPages > 1
            ? `تم فتح واتساب سطح المكتب للطبيب ${docDisplay} وإرفاق ${totalPages} صور للتقرير مع الملخص النصي — راجعها واضغط إرسال ✓`
            : `تم فتح واتساب سطح المكتب للطبيب ${docDisplay} وإرفاق صورة التقرير والملخص النصي — اضغط إرسال ✓`,
      });
    }

    // Path 3: Remote LAN browser or non-Windows fallback -> return HD images + waLink
    return NextResponse.json({
      success: true,
      delivered: false,
      queued: false,
      mode: 'fallback',
      doctorId: report.doctor.id,
      doctorName: docDisplay,
      phone: cleanPhone,
      totalPages,
      waLink,
      caption,
      pages: pagesPayload,
      message:
        'جلسة واتساب ويب غير متصلة حالياً. تم تجهيز صورة التقرير عالية الدقة والملخص النصي — يمكنك حفظ الصورة ومشاركتها أو فتح محادثة واتساب مباشرة.',
    });
  } catch (err: any) {
    console.error('[DoctorWhatsAppAPI] POST error:', err);
    return NextResponse.json(
      {
        success: false,
        delivered: false,
        message: err?.message || 'تعذر إرسال تقرير الطبيب عبر واتساب',
      },
      { status: 500 }
    );
  }
}
