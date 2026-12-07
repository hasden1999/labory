import { NextResponse } from 'next/server';
import { deleteExpenseSql, isSqlitePrimaryEnabled } from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/financials/expenses/[id]', method: 'DELETE' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { id } = params;
    if (!id) {
      return NextResponse.json({ message: 'معرف المصروف غير صالح' }, { status: 400 });
    }
    const success = await withAuditActor(request, () => deleteExpenseSql(id));
    if (!success) {
      return NextResponse.json({ message: 'لم يتم العثور على المصروف المطلوب' }, { status: 404 });
    }
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('FINANCIAL', 'DELETE', id);
    }
    return NextResponse.json({ success: true, message: 'تم مسح قيد المصروف بنجاح' });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'خطأ أثناء حذف المصروف', { logTag: 'financials_expenses_id' });
  }
}
