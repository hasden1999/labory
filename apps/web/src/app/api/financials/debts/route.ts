import { NextResponse } from 'next/server';
import { getDebtorsSummarySql } from '../../../../lib/repos';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rbacGuard = await enforceApiRbac(request, {
    routePath: '/api/financials/debts',
    method: 'GET',
  });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type') || undefined;
    const status = searchParams.get('status') || undefined;
    const query = searchParams.get('query') || undefined;
    const pageParam = searchParams.get('page');
    const pageSizeParam = searchParams.get('pageSize') || searchParams.get('limit');
    const pagination =
      pageParam !== null || pageSizeParam !== null
        ? {
            page: pageParam ? Number(pageParam) : 1,
            pageSize: pageSizeParam ? Number(pageSizeParam) : 50,
          }
        : undefined;

    const res = await getDebtorsSummarySql(type, status, query, pagination);
    const result = (res.debtors || []).map((d: any) => ({
      ...d,
      balance: Number(d.remainingBalance ?? d.balance ?? 0),
    }));

    return NextResponse.json(result);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل جلب الذمم والديون', { logTag: 'financials_debts' });
  }
}
