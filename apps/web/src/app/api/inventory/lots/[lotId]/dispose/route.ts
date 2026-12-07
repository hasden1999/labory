import { NextResponse } from 'next/server';
import { disposeExpiredLotSql, isSqlitePrimaryEnabled } from '../../../../../../lib/repos';
import { withAuditActor } from '../../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../../../lib/rbacPolicy';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, context: { params: Promise<{ lotId: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/inventory/lots/[lotId]/dispose', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    let notes: string | undefined;
    try {
      const text = await request.text();
      if (text && text.trim()) {
        const body = JSON.parse(text);
        notes = body?.notes ? String(body.notes) : undefined;
      }
    } catch {}

    const updatedItem = await withAuditActor(request, () =>
      disposeExpiredLotSql(params.lotId, notes)
    );
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('INVENTORY', 'UPDATE', updatedItem.id);
    }
    return NextResponse.json(updatedItem);
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل في إتلاف الدفعة' },
      { status: 400 }
    );
  }
}
