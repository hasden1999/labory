import { NextResponse } from 'next/server';
import { applyIncomingResultSql, isSqlitePrimaryEnabled } from '../../../../../../lib/repos';
import { withAuditActor } from '../../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../../lib/networkDeviceManager';
import { enforceApiRbac, ROLE_GROUPS } from '../../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../../lib/safeApiError';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const baseGuard = await enforceApiRbac(request, {
      routePath: `/api/devices/incoming-results/${params.id}/apply`,
      method: 'POST',
    });
    if (!baseGuard.ok) return baseGuard.response;

    const body = await request.json().catch(() => ({}));
    const wantsForceOverwrite = Boolean(body?.forceOverwrite);

    // AUD-02 / AUD-34: forceOverwrite on VERIFIED/DELIVERED results requires OWNER or PATHOLOGIST
    if (wantsForceOverwrite) {
      const forceGuard = await enforceApiRbac(request, {
        routePath: `/api/devices/incoming-results/${params.id}/apply`,
        method: 'POST',
        allowedRoles: ROLE_GROUPS.OWNER_OR_PATHOLOGIST,
      });
      if (!forceGuard.ok) return forceGuard.response;
    }

    const targetSampleRef =
      body?.sampleId != null && String(body.sampleId).trim() !== ''
        ? String(body.sampleId).trim()
        : body?.sampleNumber != null && String(body.sampleNumber).trim() !== ''
        ? String(body.sampleNumber).trim()
        : '';

    if (!targetSampleRef) {
      return NextResponse.json(
        { message: 'يرجى تحديد العينة (sampleId أو sampleNumber) المطلوب إسناد النتيجة إليها' },
        { status: 400 }
      );
    }

    const res = await withAuditActor(request, () =>
      applyIncomingResultSql(params.id, targetSampleRef, body?.testCatalogId || undefined, {
        forceOverwrite: wantsForceOverwrite,
        applySiblingBatch: body?.applyBatch !== false,
      })
    );

    if (!res.success) {
      return NextResponse.json(
        {
          success: false,
          message: res.message,
          locked: Boolean(res.locked),
          warning: res.warning,
        },
        { status: res.locked ? 409 : 400 }
      );
    }

    if (isSqlitePrimaryEnabled()) {
      const broadcastId = res.sample?.id || targetSampleRef;
      broadcastEvent('RESULT', 'UPDATE', broadcastId);
      broadcastEvent('SAMPLE', 'UPDATE', broadcastId);
    }

    return NextResponse.json({
      success: true,
      message: res.message,
      warning: res.warning,
      appliedItems: res.appliedItems ?? 1,
      skippedVerifiedItems: res.skippedVerifiedItems ?? 0,
      histogramsSaved: Boolean(res.histogramsSaved),
      sample: res.sample,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل إسناد النتيجة', { logTag: 'DeviceApplyIncoming' });
  }
}
