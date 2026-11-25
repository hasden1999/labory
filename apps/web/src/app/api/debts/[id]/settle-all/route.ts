import { NextResponse } from 'next/server';
import {
  isSqlitePrimaryEnabled,
  settleAllDebtorSql,
} from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: { id: string } }
) {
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
