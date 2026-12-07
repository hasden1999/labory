import { NextResponse } from 'next/server';
import { listInventoryTransactionsSql } from '../../../../lib/repos';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/inventory/transactions', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);
    const result = await listInventoryTransactionsSql({
      itemId: searchParams.get('itemId') || undefined,
      type: searchParams.get('type') || undefined,
      reason: searchParams.get('reason') || undefined,
      search: searchParams.get('search') || undefined,
      startDate: searchParams.get('startDate') || undefined,
      endDate: searchParams.get('endDate') || undefined,
      page: searchParams.get('page') ? Number(searchParams.get('page')) : 1,
      limit: searchParams.get('limit') ? Number(searchParams.get('limit')) : 50,
    });
    return NextResponse.json(result);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل في جلب سجل حركات المخزون', { logTag: 'inventory_transactions' });
  }
}
