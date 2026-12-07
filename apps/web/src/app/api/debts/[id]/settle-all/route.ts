import { NextResponse } from 'next/server';
import {
  isSqlitePrimaryEnabled,
  settleAllDebtorSql,
} from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/debts/[id]/settle-all', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { id } = params;
    let body: any = {};
    try {
      body = await request.json();
    } catch {}

    const result = await withAuditActor(request, () =>
      settleAllDebtorSql(id, {
        amount: body.amount,
        paymentMethod: body.paymentMethod,
        notes: body.notes,
      })
    );
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('FINANCIAL', 'UPDATE', id);
      broadcastEvent('SAMPLE', 'UPDATE', id);
    }

    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json(
      { message: err.message || 'فشل تسوية وتصفية الحساب' },
      { status: 400 }
    );
  }
}
