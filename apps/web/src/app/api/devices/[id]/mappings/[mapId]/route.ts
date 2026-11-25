import { NextResponse } from 'next/server';
import { deleteDeviceMappingSql, isSqlitePrimaryEnabled } from '../../../../../../lib/repos';
import { withAuditActor } from '../../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../../lib/networkDeviceManager';

export async function DELETE(request: Request, { params }: { params: { id: string; mapId: string } }) {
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
    return NextResponse.json({ message: 'فشل حذف الربط', error: err?.message }, { status: 500 });
  }
}
