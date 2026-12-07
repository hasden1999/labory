import { NextResponse } from 'next/server';
import {
  isSqlitePrimaryEnabled,
  recordDebtTransactionSql,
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
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/debts/[id]/transaction', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { id } = params;
    const body = await request.json();

    const result = await withAuditActor(request, () =>
      recordDebtTransactionSql(id, {
        type: body.type,
        amount: body.amount,
        notes: body.notes,
        sampleId: body.sampleId,
        paymentMethod: body.paymentMethod,
      })
    );
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('FINANCIAL', 'UPDATE', id);
      if (body.sampleId) {
        broadcastEvent('SAMPLE', 'UPDATE', String(body.sampleId));
      }
    }

    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json(
      { message: err.message || 'فشل تسجيل الحركة المالية' },
      { status: 400 }
    );
  }
}
