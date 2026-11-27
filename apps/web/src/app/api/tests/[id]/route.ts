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

export const dynamic = 'force-dynamic';

function clearTestsRoutePayloadCache(): void {
  const g = globalThis as unknown as { __labryoTestsPayloadCache?: unknown };
  g.__labryoTestsPayloadCache = null;
}

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const test = await getCatalogTestByIdOrCodeSql(params.id);
  if (!test) {
    return NextResponse.json({ message: 'الفحص غير موجود' }, { status: 404 });
  }
  return NextResponse.json(test);
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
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
    return NextResponse.json({ message: err?.message || 'خطأ أثناء تعديل الفحص' }, { status: 500 });
  }
}

export async function PUT(req: Request, { params }: { params: { id: string } }) {
  return PATCH(req, { params });
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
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
    return NextResponse.json({ message: err?.message || 'خطأ أثناء حذف الفحص' }, { status: 500 });
  }
}
