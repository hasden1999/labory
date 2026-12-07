import { NextResponse } from 'next/server';
import {
  deleteDeviceSql,
  getDeviceDetailWithLogsSql,
  isSqlitePrimaryEnabled,
  updateDeviceSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/devices/[id]', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const detail = await getDeviceDetailWithLogsSql(params.id);
    if (!detail) {
      return NextResponse.json({ message: 'الجهاز غير موجود' }, { status: 404 });
    }

    return NextResponse.json({
      device: {
        ...detail.device,
        logs: detail.rawLogs || [],
        incomingResults: detail.incomingResults || [],
      },
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل تحميل بيانات الجهاز', { logTag: 'devices_id' });
  }
}

export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/devices/[id]', method: 'PUT' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await request.json();
    const updated = await withAuditActor(request, () => updateDeviceSql(params.id, body));
    if (!updated) {
      return NextResponse.json({ message: 'الجهاز غير موجود' }, { status: 404 });
    }
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'UPDATE', updated.id);
    }
    return NextResponse.json({ device: updated, message: 'تم تحديث الجهاز بنجاح' });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل تحديث الجهاز', { logTag: 'devices_id' });
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/devices/[id]', method: 'DELETE' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const ok = await withAuditActor(request, () => deleteDeviceSql(params.id));
    if (!ok) {
      return NextResponse.json({ message: 'الجهاز غير موجود' }, { status: 404 });
    }
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'DELETE', params.id);
    }
    return NextResponse.json({ success: true, message: 'تم حذف الجهاز بنجاح' });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل حذف الجهاز', { logTag: 'devices_id' });
  }
}
