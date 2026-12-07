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

    if (String(body?.status || '').trim().toUpperCase() === 'VERIFIED') {
      const verifyGuard = await enforceApiRbac(request, {
        routePath: `/api/samples/${params.id}`,
        method: 'PATCH',
        allowedRoles: ROLE_GROUPS.OWNER_OR_PATHOLOGIST,
      });
      if (!verifyGuard.ok) return verifyGuard.response;
    }

    const sample = await lookupSampleByIdOrNumber(id);
    if (!sample) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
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
