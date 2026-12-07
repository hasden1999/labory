import { NextResponse } from 'next/server';
import {
  deleteDoctorCommissionPayoutSql,
  isSqlitePrimaryEnabled,
  recordDoctorCommissionPayoutSql,
} from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { requireRole } from '../../../../../lib/authSession';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  try {
    const authGuard = await requireRole(request, ['OWNER', 'ACCOUNTANT']);
    if (!authGuard.ok) {
      return authGuard.response;
    }

    const body = await request.json().catch(() => ({}));
    const amount = Number(body?.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json(
        { message: 'يرجى إدخال مبلغ صرف صحيح أكبر من صفر' },
        { status: 400 }
      );
    }

    const result = await withAuditActor(request, () =>
      recordDoctorCommissionPayoutSql(params.id, {
        amount,
        paymentMethod: body?.paymentMethod ? String(body.paymentMethod) : 'نقداً',
        notes: body?.notes ? String(body.notes) : undefined,
        periodLabel: body?.periodLabel ? String(body.periodLabel) : undefined,
        paidAt: body?.paidAt ? String(body.paidAt) : undefined,
        createdById: authGuard.user?.name || authGuard.user?.id || 'single_operator',
      })
    );

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('FINANCIAL', 'CREATE', result.payout.id);
    }

    return NextResponse.json(result, { status: 201 });
  } catch (err: any) {
    const msg = err?.message || 'فشل تسجيل سند صرف عمولة الطبيب';
    const status = msg.includes('غير موجود') ? 404 : msg.includes('أكبر من صفر') ? 400 : 500;
    return NextResponse.json({ message: msg }, { status });
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  try {
    const authGuard = await requireRole(request, ['OWNER', 'ACCOUNTANT']);
    if (!authGuard.ok) {
      return authGuard.response;
    }

    const { searchParams } = new URL(request.url);
    let transactionId = searchParams.get('transactionId') || '';
    if (!transactionId) {
      const body = await request.json().catch(() => ({}));
      transactionId = String(body?.transactionId || '').trim();
    }

    if (!transactionId) {
      return NextResponse.json({ message: 'معرّف سند الصرف مطلوب' }, { status: 400 });
    }

    const result = await withAuditActor(request, () =>
      deleteDoctorCommissionPayoutSql(params.id, transactionId)
    );

    if (!result.deleted) {
      return NextResponse.json({ message: 'سند الصرف غير موجود لهذا الطبيب' }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('FINANCIAL', 'DELETE', transactionId);
    }

    return NextResponse.json({
      success: true,
      message: `تم إلغاء سند الصرف ${result.voucherNumber ? `#${result.voucherNumber}` : ''} بنجاح`,
      ...result,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل إلغاء سند صرف عمولة الطبيب', { logTag: 'doctors_id_payouts' });
  }
}
