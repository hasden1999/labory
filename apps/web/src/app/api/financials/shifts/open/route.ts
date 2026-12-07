import { NextResponse } from 'next/server';
import { isSqlitePrimaryEnabled, openShiftSql } from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';

export async function POST(req: Request) {
  const rbacGuard = await enforceApiRbac(req, { routePath: '/api/financials/shifts/open', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await req.json();
    const newShift = await withAuditActor(req, () =>
      openShiftSql({
        startingCash: Number(body?.startingCash || 0),
        openedById: body?.openedById ? String(body.openedById) : undefined,
        notes: body?.notes ? String(body.notes) : undefined,
      })
    );
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('FINANCIAL', 'CREATE', newShift.id);
    }
    return NextResponse.json(newShift, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ message: err.message || 'فشل فتح الوردية' }, { status: 400 });
  }
}
