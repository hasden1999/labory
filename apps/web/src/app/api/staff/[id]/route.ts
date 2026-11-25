import { NextResponse } from 'next/server';
import {
  deleteStaffMemberSql,
  isSqlitePrimaryEnabled,
  updateStaffMemberSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';

export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  try {
    const body = await request.json();
    const updated = await withAuditActor(request, () => updateStaffMemberSql(params.id, body || {}));
    if (!updated) {
      return NextResponse.json({ message: 'الموظف غير موجود' }, { status: 404 });
    }
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'UPDATE', params.id);
    }
    return NextResponse.json(updated);
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل في تحديث بيانات الموظف' },
      { status: 400 }
    );
  }
}

export async function DELETE(request: Request, { params }: { params: { id: string } }) {
  try {
    const ok = await withAuditActor(request, () => deleteStaffMemberSql(params.id));
    if (!ok) {
      return NextResponse.json({ message: 'الموظف غير موجود' }, { status: 404 });
    }
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'DELETE', params.id);
    }
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل في حذف الموظف' },
      { status: 500 }
    );
  }
}
