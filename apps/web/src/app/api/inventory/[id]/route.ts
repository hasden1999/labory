import { NextResponse } from 'next/server';
import {
  deleteInventoryItemSql,
  isSqlitePrimaryEnabled,
  updateInventoryItemSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/inventory/[id]', method: 'PATCH' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await request.json();
    const updated = await withAuditActor(request, () => updateInventoryItemSql(params.id, body || {}));
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('INVENTORY', 'UPDATE', params.id);
    }
    return NextResponse.json(updated);
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل في تحديث بيانات الصنف' },
      { status: 400 }
    );
  }
}

export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/inventory/[id]', method: 'PUT' });
  if (!rbacGuard.ok) return rbacGuard.response;
  return PATCH(request, context);
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/inventory/[id]', method: 'DELETE' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const ok = await withAuditActor(request, () => deleteInventoryItemSql(params.id));
    if (!ok) {
      return NextResponse.json({ message: 'الصنف غير موجود' }, { status: 404 });
    }
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('INVENTORY', 'DELETE', params.id);
    }
    return NextResponse.json({ success: true, message: 'تم حذف الصنف من المخزون بنجاح' });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل في حذف الصنف', { logTag: 'inventory_id' });
  }
}
