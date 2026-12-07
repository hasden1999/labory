import { NextResponse } from 'next/server';
import { listInventoryLotsSql } from '../../../../lib/repos';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/inventory/lots', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);
    const itemId = searchParams.get('itemId') || undefined;
    const status = searchParams.get('status') || undefined;
    const expiryFilter = (searchParams.get('expiryFilter') as any) || 'ALL';
    const activeOnly =
      searchParams.get('activeOnly') === '1' || searchParams.get('activeOnly') === 'true';
    const pageParam = searchParams.get('page');
    const limitParam = searchParams.get('limit');
    const lots = await listInventoryLotsSql({
      itemId,
      status,
      expiryFilter,
      activeOnly,
      ...(pageParam !== null ? { page: Number(pageParam) } : {}),
      ...(limitParam !== null ? { limit: Number(limitParam) } : {}),
    });
    return NextResponse.json(lots);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل في جلب سجل الدفعات', { logTag: 'inventory_lots' });
  }
}
