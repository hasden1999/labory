import { NextResponse } from 'next/server';
import {
  deleteTestSql,
  getCatalogTestByIdOrCodeSql,
  invalidateCatalogRepoCache,
  isSqlitePrimaryEnabled,
  updateTestSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

function clearTestsRoutePayloadCache(): void {
  const g = globalThis as unknown as { __labryoTestsPayloadCache?: unknown };
  g.__labryoTestsPayloadCache = null;
}

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const rbacGuard = await enforceApiRbac(req, { routePath: '/api/tests/[id]', method: 'GET' });
    if (!rbacGuard.ok) return rbacGuard.response;
    const test = await getCatalogTestByIdOrCodeSql(params.id);
    if (!test) {
      return NextResponse.json({ message: 'الفحص غير موجود' }, { status: 404 });
    }
    return NextResponse.json(test);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر تحميل بيانات الفحص', { logTag: 'tests_id_get' });
  }
}

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(req, { routePath: '/api/tests/[id]', method: 'PATCH' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const data = await req.json();
    const updated = await withAuditActor(req, () => updateTestSql(params.id, data));
    if (!updated) {
      return NextResponse.json({ message: 'الفحص غير موجود' }, { status: 404 });
    }
    invalidateCatalogRepoCache();
    clearTestsRoutePayloadCache();
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'UPDATE', updated.id);
    }
    return NextResponse.json(updated);
  } catch (err: any) {
    console.error('Error updating test:', err);
    return safeApiErrorResponse(err, 'خطأ أثناء تعديل الفحص', { logTag: 'tests_id' });
  }
}

export async function PUT(req: Request, context: { params: Promise<{ id: string }> }) {
  const rbacGuard = await enforceApiRbac(req, { routePath: '/api/tests/[id]', method: 'PUT' });
  if (!rbacGuard.ok) return rbacGuard.response;
  return PATCH(req, context);
}

export async function DELETE(req: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(req, { routePath: '/api/tests/[id]', method: 'DELETE' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const success = await withAuditActor(req, () => deleteTestSql(params.id));
    if (!success) {
      return NextResponse.json({ message: 'الفحص غير موجود' }, { status: 404 });
    }
    invalidateCatalogRepoCache();
    clearTestsRoutePayloadCache();
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'DELETE', params.id);
    }
    return NextResponse.json({ success: true, message: 'تم حذف الفحص بنجاح' });
  } catch (err: any) {
    console.error('Error deleting test:', err);
    return safeApiErrorResponse(err, 'خطأ أثناء حذف الفحص', { logTag: 'tests_id' });
  }
}
