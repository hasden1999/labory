import { NextResponse } from 'next/server';
import {
  deletePanelSql,
  isSqlitePrimaryEnabled,
  listPanelsSql,
  updatePanelSql,
} from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const rbacGuard = await enforceApiRbac(req, { routePath: '/api/tests/panels/[id]', method: 'GET' });
    if (!rbacGuard.ok) return rbacGuard.response;
    const panels = await listPanelsSql();
    const panel = (panels || []).find((p: any) => p.id === params.id);
    if (!panel) {
      return NextResponse.json({ message: 'الباقة غير موجودة' }, { status: 404 });
    }
    return NextResponse.json(panel);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر تحميل بيانات الباقة', { logTag: 'tests_panels_id_get' });
  }
}

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(req, { routePath: '/api/tests/panels/[id]', method: 'PATCH' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const data = await req.json();
    const updated = await withAuditActor(req, () => updatePanelSql(params.id, data));
    if (!updated) {
      return NextResponse.json({ message: 'الباقة غير موجودة' }, { status: 404 });
    }
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'UPDATE', updated.id);
    }
    return NextResponse.json(updated);
  } catch (err: any) {
    console.error('Error updating panel:', err);
    return safeApiErrorResponse(err, 'خطأ أثناء تعديل الباقة', { logTag: 'tests_panels_id' });
  }
}

export async function PUT(req: Request, context: { params: Promise<{ id: string }> }) {
  const rbacGuard = await enforceApiRbac(req, { routePath: '/api/tests/panels/[id]', method: 'PUT' });
  if (!rbacGuard.ok) return rbacGuard.response;
  return PATCH(req, context);
}

export async function DELETE(req: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(req, { routePath: '/api/tests/panels/[id]', method: 'DELETE' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const success = await withAuditActor(req, () => deletePanelSql(params.id));
    if (!success) {
      return NextResponse.json({ message: 'الباقة غير موجودة' }, { status: 404 });
    }
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'DELETE', params.id);
    }
    return NextResponse.json({ success: true, message: 'تم حذف الباقة بنجاح' });
  } catch (err: any) {
    console.error('Error deleting panel:', err);
    return safeApiErrorResponse(err, 'خطأ أثناء حذف الباقة', { logTag: 'tests_panels_id' });
  }
}
