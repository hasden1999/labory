import { NextResponse } from 'next/server';
import { dispenseInventorySql, isSqlitePrimaryEnabled } from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/inventory/[id]/dispense', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await request.json();
    const updated = await withAuditActor(request, () =>
      dispenseInventorySql(params.id, {
        quantity: Number(body?.quantity ?? 0),
        source: body?.source === 'SEALED' ? 'SEALED' : 'OPEN',
        reason: body?.reason || 'MANUAL_OUT',
        lotId: body?.lotId ? String(body.lotId) : undefined,
        notes: body?.notes ? String(body.notes) : undefined,
        sampleId: body?.sampleId ? String(body.sampleId) : undefined,
      })
    );

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('INVENTORY', 'UPDATE', params.id);
    }

    return NextResponse.json(updated);
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل في تسجيل عملية الصرف' },
      { status: 400 }
    );
  }
}
