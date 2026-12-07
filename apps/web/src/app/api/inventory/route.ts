import { NextResponse } from 'next/server';
import {
  addInventoryItemSql,
  isSqlitePrimaryEnabled,
  listInventoryItemsSql,
} from '../../../lib/repos';
import { withAuditActor } from '../../../lib/auditContext';
import { broadcastEvent } from '../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/inventory', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);
    const includeInactive = searchParams.get('includeInactive') === '1' || searchParams.get('includeInactive') === 'true';
    const items = await listInventoryItemsSql({ includeInactive });
    return NextResponse.json(items);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل في جلب بيانات المخزون والكواشف', { logTag: 'inventory' });
  }
}

export async function POST(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/inventory', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await request.json();
    if (!body?.name || String(body.name).trim().length === 0) {
      return NextResponse.json(
        { message: 'اسم الصنف أو الكاشف مطلوب' },
        { status: 400 }
      );
    }
    const item = await withAuditActor(request, () => addInventoryItemSql(body));
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('INVENTORY', 'CREATE', item.id);
      if (body?.financeMode === 'EXPENSE' || body?.financeMode === 'SUPPLIER_DEBT') {
        broadcastEvent('FINANCIAL', 'CREATE', item.id);
      }
    }
    return NextResponse.json(item, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل في إضافة الصنف إلى المخزون' },
      { status: 400 }
    );
  }
}
