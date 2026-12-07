import { NextResponse } from 'next/server';
import { requireRole, StaffRole } from '../../../../../../lib/authSession';
import {
  cancelOutboxJobSql,
  normalizeAndValidateOutboxPhone,
  retryOutboxJobSql,
} from '../../../../../../lib/outboxWorker';

export const dynamic = 'force-dynamic';

const OUTBOX_ALLOWED_ROLES: StaffRole[] = [
  'OWNER',
  'PATHOLOGIST',
  'TECHNICIAN',
  'RECEPTION',
];

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const authGuard = await requireRole(request, OUTBOX_ALLOWED_ROLES);
    if (!authGuard.ok) {
      return authGuard.response;
    }

    const params = await context.params;
    const jobId = String(params?.id || '').trim();
    if (!jobId) {
      return NextResponse.json(
        { success: false, message: 'معرّف مهمة الإرسال مطلوب.' },
        { status: 400 }
      );
    }

    let body: { phone?: string } = {};
    try {
      const rawText = await request.text();
      if (rawText.trim()) {
        const parsed = JSON.parse(rawText);
        if (parsed && typeof parsed === 'object') {
          body = parsed;
        }
      }
    } catch {
      return NextResponse.json(
        { success: false, message: 'صيغة بيانات الطلب غير صالحة (JSON).' },
        { status: 400 }
      );
    }

    let validatedPhone: string | undefined;
    if (body.phone !== undefined && body.phone !== null && String(body.phone).trim() !== '') {
      try {
        validatedPhone = normalizeAndValidateOutboxPhone(String(body.phone));
      } catch (phoneErr: any) {
        return NextResponse.json(
          {
            success: false,
            message: phoneErr?.message || 'رقم الهاتف غير صالح؛ يرجى إدخال أرقام صحيحة فقط.',
          },
          { status: 400 }
        );
      }
    }

    let updated;
    try {
      updated = await retryOutboxJobSql(jobId, {
        phone: validatedPhone,
      });
    } catch (retryErr: any) {
      const msg = String(retryErr?.message || 'تعذر جدولة إعادة الإرسال.');
      const isConflict =
        msg.includes('قيد الإرسال حالياً') || msg.includes('بنجاح مسبقاً');
      return NextResponse.json(
        {
          success: false,
          message: msg,
        },
        { status: isConflict ? 409 : 400 }
      );
    }

    if (!updated) {
      return NextResponse.json(
        { success: false, message: 'مهمة الإرسال غير موجودة في صندوق الصادر.' },
        { status: 404 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        job: updated,
        message: validatedPhone
          ? 'تم تحديث رقم الهاتف وجدولة إعادة الإرسال فوراً ✓'
          : 'تمت جدولة إعادة الإرسال فوراً ✓',
      },
      { status: 200 }
    );
  } catch (err: any) {
    console.error('[WhatsAppOutboxRetryAPI] POST error:', err);
    return NextResponse.json(
      {
        success: false,
        message: err?.message || 'تعذر إعادة إرسال المهمة.',
      },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const authGuard = await requireRole(request, OUTBOX_ALLOWED_ROLES);
    if (!authGuard.ok) {
      return authGuard.response;
    }

    const params = await context.params;
    const jobId = String(params?.id || '').trim();
    if (!jobId) {
      return NextResponse.json(
        { success: false, message: 'معرّف مهمة الإرسال مطلوب.' },
        { status: 400 }
      );
    }

    const cancelled = await cancelOutboxJobSql(jobId);
    if (!cancelled) {
      return NextResponse.json(
        { success: false, message: 'مهمة الإرسال غير موجودة في صندوق الصادر.' },
        { status: 404 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        job: cancelled,
        message: 'تم إلغاء المهمة وحذف ملفاتها المؤقتة بنجاح.',
      },
      { status: 200 }
    );
  } catch (err: any) {
    console.error('[WhatsAppOutboxRetryAPI] DELETE error:', err);
    return NextResponse.json(
      {
        success: false,
        message: err?.message || 'تعذر إلغاء المهمة.',
      },
      { status: 500 }
    );
  }
}
