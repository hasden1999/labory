import { NextResponse } from 'next/server';
import {
  deleteInventoryItemSql,
  isSqlitePrimaryEnabled,
  updateInventoryItemSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';

export async function PATCH(request: Request, { params }: { params: { id: string } }) {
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

export async function PUT(request: Request, { params }: { params: { id: string } }) {
  return PATCH(request, { params });
}

export async function DELETE(request: Request, { params }: { params: { id: string } }) {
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
    return NextResponse.json(
      { message: err?.message || 'فشل في حذف الصنف' },
      { status: 500 }
    );
  }
}
