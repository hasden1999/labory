import { NextResponse } from 'next/server';
import {
  deleteSampleSql,
  isSqlitePrimaryEnabled,
  lookupSampleByIdOrNumber,
  updateSampleSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import { enforceApiRbac, ROLE_GROUPS } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const guard = await enforceApiRbac(request, {
      routePath: `/api/samples/${params.id}`,
      method: 'GET',
    });
    if (!guard.ok) return guard.response;

    const sample = await lookupSampleByIdOrNumber(params.id);
    if (!sample) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }
    return NextResponse.json(sample);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل جلب العينة', { logTag: 'SampleIdGET' });
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const guard = await enforceApiRbac(request, {
      routePath: `/api/samples/${params.id}`,
      method: 'PATCH',
    });
    if (!guard.ok) return guard.response;

    const { id } = params;
    const body = await request.json();

    const sample = await lookupSampleByIdOrNumber(id);
    if (!sample) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    // Field-level RBAC enforcement on PATCH /api/samples/[id]
    const actorRole = guard.user.role;
    const nextStatusUpper = String(body?.status || '').trim().toUpperCase();
    const prevStatusUpper = String(sample.status || '').trim().toUpperCase();

    if (nextStatusUpper === 'VERIFIED') {
      const verifyGuard = await enforceApiRbac(request, {
        routePath: `/api/samples/${params.id}`,
        method: 'PATCH',
        allowedRoles: ROLE_GROUPS.OWNER_OR_PATHOLOGIST,
      });
      if (!verifyGuard.ok) return verifyGuard.response;
    } else if (nextStatusUpper && nextStatusUpper !== prevStatusUpper) {
      const allowedStatusRoles =
        nextStatusUpper === 'DELIVERED'
          ? ROLE_GROUPS.FRONT_DESK_AND_CLINICAL
          : ROLE_GROUPS.CLINICAL_STAFF;
      if (!allowedStatusRoles.includes(actorRole)) {
        return NextResponse.json(
          {
            success: false,
            error: 'FORBIDDEN_ROLE',
            message: 'ليس لديك الصلاحية الكافية لتغيير حالة هذه العينة.',
          },
          { status: 403 }
        );
      }
    }

    const mutatesFinancialField =
      (body?.priceTotal !== undefined && Number(body.priceTotal) !== Number(sample.priceTotal ?? 0)) ||
      (body?.discount !== undefined && Number(body.discount) !== Number(sample.discount ?? 0)) ||
      (body?.discountPercent !== undefined &&
        Number(body.discountPercent) !== Number(sample.discountPercent ?? 0)) ||
      (body?.paidAmount !== undefined && Number(body.paidAmount) !== Number(sample.paidAmount ?? 0)) ||
      (body?.paymentMethod !== undefined &&
        String(body.paymentMethod ?? '') !== String(sample.paymentMethod ?? 'نقداً'));

    if (mutatesFinancialField && !ROLE_GROUPS.BILLING_STAFF.includes(actorRole)) {
      return NextResponse.json(
        {
          success: false,
          error: 'FORBIDDEN_ROLE',
          message: 'تعديل المبالغ أو الخصومات أو الدفعات المالية غير متاح لصلاحية هذا الحساب.',
        },
        { status: 403 }
      );
    }

    // Large discounts (> 50%) require OWNER privileges (aligned with POST /api/samples)
    if (mutatesFinancialField && actorRole !== 'OWNER') {
      const effectiveTotal =
        body?.priceTotal !== undefined ? Number(body.priceTotal) : Number(sample.priceTotal ?? 0);
      const reqDiscountPct =
        body?.discountPercent !== undefined
          ? Number(body.discountPercent)
          : Number(sample.discountPercent ?? 0);
      const reqDiscount =
        body?.discount !== undefined ? Number(body.discount) : Number(sample.discount ?? 0);
      const discountChanged =
        (body?.discountPercent !== undefined &&
          Number(body.discountPercent) !== Number(sample.discountPercent ?? 0)) ||
        (body?.discount !== undefined && Number(body.discount) !== Number(sample.discount ?? 0));
      if (
        discountChanged &&
        ((Number.isFinite(reqDiscountPct) && reqDiscountPct > 50) ||
          (Number.isFinite(reqDiscount) &&
            Number.isFinite(effectiveTotal) &&
            effectiveTotal > 0 &&
            reqDiscount > effectiveTotal * 0.5))
      ) {
        return NextResponse.json(
          {
            success: false,
            error: 'FORBIDDEN_ROLE',
            message: 'الخصومات التي تتجاوز 50% تتطلب صلاحية مدير المختبر (OWNER) فقط.',
          },
          { status: 403 }
        );
      }
    }

    const mutatesClinicalField =
      (body?.notes !== undefined && String(body.notes ?? '') !== String(sample.notes ?? '')) ||
      (body?.clinicalContext !== undefined &&
        JSON.stringify(body.clinicalContext ?? null) !==
          JSON.stringify((sample as any).clinicalContext ?? null)) ||
      (body?.clinicalContextJson !== undefined &&
        String(body.clinicalContextJson ?? '') !== String((sample as any).clinicalContextJson ?? ''));

    if (mutatesClinicalField && !ROLE_GROUPS.CLINICAL_STAFF.includes(actorRole)) {
      return NextResponse.json(
        {
          success: false,
          error: 'FORBIDDEN_ROLE',
          message: 'تعديل الملاحظات السريرية أو السياق السريري متاح للطاقم المختبري والطبي فقط.',
        },
        { status: 403 }
      );
    }

    const oldPaid = Number(sample.paidAmount || 0);
    const oldRemaining = Number(sample.remainingAmount || 0);

    const updated = await withAuditActor(request, () => updateSampleSql(sample.id, body));
    if (!updated) {
      return NextResponse.json({ message: 'تعذر تحديث العينة' }, { status: 400 });
    }

    const paymentDelta = Math.round(Number(updated.paidAmount || 0) - oldPaid);
    const remainingDelta = Math.round(Number(updated.remainingAmount || 0) - oldRemaining);

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SAMPLE', 'UPDATE', updated.id, {
        sampleNumber: updated.sampleNumber,
        status: updated.status,
        paymentStatus: updated.paymentStatus,
        remainingAmount: updated.remainingAmount,
      });
      if (paymentDelta !== 0 || remainingDelta !== 0) {
        broadcastEvent('FINANCIAL', 'UPDATE', updated.id, {
          sampleNumber: updated.sampleNumber,
        });
      }
    }

    return NextResponse.json(updated);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل تحديث العينة', {
      status: 400,
      logTag: 'SampleIdPATCH',
      allowSafeMessage: true,
    });
  }
}

export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  return PATCH(request, context);
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const guard = await enforceApiRbac(request, {
      routePath: `/api/samples/${params.id}`,
      method: 'DELETE',
    });
    if (!guard.ok) return guard.response;

    const { id } = params;
    const sample = await lookupSampleByIdOrNumber(id);
    if (!sample) {
      return NextResponse.json({ message: 'العينة غير موجودة للحذف' }, { status: 404 });
    }

    const success = await withAuditActor(request, () => deleteSampleSql(sample.id));
    if (!success) {
      return NextResponse.json({ message: 'تعذر حذف العينة' }, { status: 400 });
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SAMPLE', 'DELETE', sample.id);
    }

    return NextResponse.json({ success: true, message: 'تم حذف العينة بنجاح' });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل حذف العينة', { logTag: 'SampleIdDELETE' });
  }
}
