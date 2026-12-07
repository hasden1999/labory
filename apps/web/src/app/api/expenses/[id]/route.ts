import { NextResponse } from 'next/server';
import { deleteExpenseSql, isSqlitePrimaryEnabled } from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/expenses/[id]', method: 'DELETE' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const ok = await withAuditActor(request, () => deleteExpenseSql(params.id));
    if (!ok) {
      return NextResponse.json({ message: 'المصروف غير موجود' }, { status: 404 });
    }
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('FINANCIAL', 'DELETE', params.id);
    }
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل في حذف المصروف', { logTag: 'expenses_id' });
  }
}
