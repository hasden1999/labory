import { NextResponse } from 'next/server';
import { whatsappWebEngine, SendMediaParams } from '../../../../lib/whatsappWebEngine';
import { isSqlitePrimaryEnabled } from '../../../../lib/repos';
import { enqueueAndTryDispatchOutbox, toOutboxMediaBase64 } from '../../../../lib/outboxWorker';
import { requireRole, StaffRole } from '../../../../lib/authSession';

export const dynamic = 'force-dynamic';

const WHATSAPP_SEND_MEDIA_ROLES: StaffRole[] = ['OWNER', 'PATHOLOGIST', 'TECHNICIAN', 'RECEPTION'];

export async function POST(request: Request) {
  try {
    const auth = await requireRole(request, WHATSAPP_SEND_MEDIA_ROLES);
    if (!auth.ok) {
      return auth.response;
    }

    const body = (await request.json()) as SendMediaParams & {
      idempotencyKey?: string;
      sampleId?: string;
    };
    if (!body?.phone) {
      return NextResponse.json({ success: false, message: 'رقم هاتف المريض مطلوب' }, { status: 400 });
    }
    if (!body?.mediaBuffer) {
      return NextResponse.json({ success: false, message: 'محتوى ملف النتيجة مطلوب' }, { status: 400 });
    }

    if (isSqlitePrimaryEnabled()) {
      const outcome = await enqueueAndTryDispatchOutbox({
        channel: 'WHATSAPP_MEDIA',
        sampleId: body.sampleId,
        idempotencyKey: body.idempotencyKey,
        payload: {
          kind: 'WHATSAPP_MEDIA',
          phone: body.phone,
          sampleId: body.sampleId,
          items: [
            {
              type: body.type || 'image',
              mediaBase64: toOutboxMediaBase64(body.mediaBuffer),
              caption: body.caption,
              fileName: body.fileName,
              mimetype: body.mimetype,
            },
          ],
        },
      });

      if (outcome.delivered) {
        return NextResponse.json({
          success: true,
          delivered: true,
          queued: false,
          jobId: outcome.jobId,
          deduplicated: outcome.deduplicated,
          messageId: outcome.messageId,
        });
      }

      if (outcome.queued) {
        return NextResponse.json(
          {
            success: true,
            delivered: false,
            queued: true,
            jobId: outcome.jobId,
            status: outcome.status,
            nextRetryAt: outcome.nextRetryAt,
            deduplicated: outcome.deduplicated,
            message: 'تمت جدولة إرسال الوسائط في صندوق الصادر (Outbox) لحين اتصال واتساب.',
          },
          { status: 202 }
        );
      }

      return NextResponse.json(
        {
          success: false,
          delivered: false,
          queued: false,
          jobId: outcome.jobId,
          status: outcome.status,
          message: outcome.lastError || 'تعذر إرسال الوسائط عبر جلسة واتساب ويب',
        },
        { status: 500 }
      );
    }

    const result = await whatsappWebEngine.sendMedia({
      phone: body.phone,
      type: body.type || 'image',
      mediaBuffer: body.mediaBuffer,
      caption: body.caption,
      fileName: body.fileName,
      mimetype: body.mimetype,
    });
    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json(
      {
        success: false,
        message: err?.message || 'تعذر إرسال الوسائط عبر جلسة واتساب ويب',
      },
      { status: 500 }
    );
  }
}
