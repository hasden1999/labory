import { NextResponse } from 'next/server';
import {
  deleteDeviceSql,
  getDeviceDetailWithLogsSql,
  isSqlitePrimaryEnabled,
  updateDeviceSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: { id: string } }) {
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
    return NextResponse.json({ message: 'فشل تحميل بيانات الجهاز', error: err?.message }, { status: 500 });
  }
}

export async function PUT(request: Request, { params }: { params: { id: string } }) {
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
    return NextResponse.json({ message: 'فشل تحديث الجهاز', error: err?.message }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: { id: string } }) {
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
    return NextResponse.json({ message: 'فشل حذف الجهاز', error: err?.message }, { status: 500 });
  }
}
