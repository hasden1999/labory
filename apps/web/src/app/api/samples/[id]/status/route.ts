import { NextResponse } from 'next/server';
import {
  isSqlitePrimaryEnabled,
  lookupSampleByIdOrNumber,
  updateSampleSql,
} from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';
import { enforceApiRbac, ROLE_GROUPS } from '../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const baseGuard = await enforceApiRbac(request, {
      routePath: `/api/samples/${params.id}/status`,
      method: 'PATCH',
    });
    if (!baseGuard.ok) return baseGuard.response;

    const body = await request.json();
    const nextStatus = String(body?.status || '').trim().toUpperCase();

    // AUD-02: VERIFIED requires OWNER or PATHOLOGIST; clinical statuses require CLINICAL_STAFF; DELIVERED allows front desk too
    if (nextStatus === 'VERIFIED') {
      const verifyGuard = await enforceApiRbac(request, {
        routePath: `/api/samples/${params.id}/status`,
        method: 'PATCH',
        allowedRoles: ROLE_GROUPS.OWNER_OR_PATHOLOGIST,
      });
      if (!verifyGuard.ok) return verifyGuard.response;
    } else if (nextStatus && nextStatus !== 'DELIVERED') {
      const clinicalGuard = await enforceApiRbac(request, {
        routePath: `/api/samples/${params.id}/status`,
        method: 'PATCH',
        allowedRoles: ROLE_GROUPS.CLINICAL_STAFF,
      });
      if (!clinicalGuard.ok) return clinicalGuard.response;
    }

    const existing = await lookupSampleByIdOrNumber(params.id);
    if (!existing) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    if (!body?.status) {
      return NextResponse.json(existing);
    }

    const updated = await withAuditActor(request, () =>
      updateSampleSql(existing.id, { status: body.status })
    );
    if (!updated) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SAMPLE', 'UPDATE', updated.id, {
        sampleNumber: updated.sampleNumber,
        status: updated.status,
      });
    }

    return NextResponse.json(updated);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل تحديث حالة العينة', { logTag: 'SampleStatusAPI' });
  }
}
