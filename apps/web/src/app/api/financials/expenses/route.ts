import { NextResponse } from 'next/server';
import {
  clampLimit,
  clampPage,
  createExpenseSql,
  isSqlitePrimaryEnabled,
  listExpensesSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/financials/expenses', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);
    const isPaged = searchParams.has('page') || searchParams.get('paged') === '1';
    const limit = clampLimit(searchParams.get('limit'), isPaged ? 50 : 200, 200);
    const page = clampPage(searchParams.get('page'), 1);
    const category = searchParams.get('category') || undefined;
    const search = searchParams.get('query') || searchParams.get('search') || undefined;
    const timeframe = searchParams.get('timeframe') || undefined;

    const result = await listExpensesSql({ page, limit, category, search, timeframe });
    return NextResponse.json(isPaged ? result : result.expenses);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل في جلب سجل المصاريف', { logTag: 'financials_expenses' });
  }
}

export async function POST(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/financials/expenses', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await request.json();
    const { description, amount, category, paymentMethod, staffName, date } = body || {};

    if (!description || !amount || Number(amount) <= 0) {
      return NextResponse.json(
        { message: 'الرجاء إدخال تفاصيل ومبلغ المصروف بشكل صحيح' },
        { status: 400 }
      );
    }

    const expense = await withAuditActor(request, () =>
      createExpenseSql({
        description: String(description),
        amount: Number(amount),
        category: category ? String(category) : undefined,
        paymentMethod: paymentMethod ? String(paymentMethod) : undefined,
        staffName: staffName ? String(staffName) : undefined,
        date,
      })
    );
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('FINANCIAL', 'CREATE', expense.id);
    }

    return NextResponse.json(expense, { status: 201 });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'خطأ أثناء تسجيل المصروف', { logTag: 'financials_expenses' });
  }
}
