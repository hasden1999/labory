import { NextResponse } from 'next/server';
import { deleteDeviceMappingSql, isSqlitePrimaryEnabled } from '../../../../../../lib/repos';
import { withAuditActor } from '../../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../../lib/safeApiError';

export async function DELETE(request: Request, context: { params: Promise<{ id: string; mapId: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/devices/[id]/mappings/[mapId]', method: 'DELETE' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const ok = await withAuditActor(request, () => deleteDeviceMappingSql(params.id, params.mapId));
    if (!ok) {
      return NextResponse.json({ message: 'الربط غير موجود أو تم حذفه مسبقاً' }, { status: 404 });
    }
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'UPDATE', params.id);
    }

    return NextResponse.json({ success: true, message: 'تم حذف ربط الفحص بنجاح' });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل حذف الربط', { logTag: 'devices_id_mappings_mapId' });
  }
}
