import { NextResponse } from 'next/server';
import {
  isSqlitePrimaryEnabled,
  updateTubeStatusSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent, readActorWorkstationId } from '../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';

export const dynamic = 'force-dynamic';

const ALLOWED_ACTIONS = new Set(['COLLECT', 'RECEIVE', 'IN_ANALYSIS', 'REJECT', 'RESET', 'NOTE']);

export async function PATCH(
  request: Request,
  context: { params: Promise<{ tubeId: string }> }
) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/tubes/[tubeId]', method: 'PATCH' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await request.json().catch(() => ({}));
    const action = String(body?.action || '').trim().toUpperCase();
    if (!ALLOWED_ACTIONS.has(action)) {
      return NextResponse.json(
        { message: 'إجراء غير صالح لتحديث حالة الأنبوب' },
        { status: 400 }
      );
    }

    const result = await withAuditActor(request, () =>
      updateTubeStatusSql(params.tubeId, {
        action: action as any,
        actorName: body?.actorName,
        rejectionReason: body?.rejectionReason,
        notes: body?.notes,
        createRecollection: body?.createRecollection !== false,
      })
    );

    if (!result) {
      return NextResponse.json({ message: 'الأنبوب غير موجود' }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      const actorWorkstationId = readActorWorkstationId(request);
      broadcastEvent('SAMPLE', 'UPDATE', result.tube.sampleId, {
        tubeId: result.tube.id,
        tubeAction: action,
        tubeStatus: result.tube.status,
        ...(result.tube.sampleNumber !== undefined ? { sampleNumber: result.tube.sampleNumber } : {}),
        ...(action === 'COLLECT' ? { eventSubtype: 'TUBES_COLLECTED' } : {}),
        ...(actorWorkstationId ? { actorWorkstationId } : {}),
      });
    }

    return NextResponse.json({
      success: true,
      tube: result.tube,
      recollectionTube: result.recollectionTube ?? null,
    });
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل تحديث حالة الأنبوب' },
      { status: 400 }
    );
  }
}
