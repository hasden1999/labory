import { NextResponse } from 'next/server';
import {
  deletePanelSql,
  isSqlitePrimaryEnabled,
  listPanelsSql,
  updatePanelSql,
} from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const panels = await listPanelsSql();
  const panel = (panels || []).find((p: any) => p.id === params.id);
  if (!panel) {
    return NextResponse.json({ message: 'الباقة غير موجودة' }, { status: 404 });
  }
  return NextResponse.json(panel);
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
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
    return NextResponse.json({ message: err?.message || 'خطأ أثناء تعديل الباقة' }, { status: 500 });
  }
}

export async function PUT(req: Request, { params }: { params: { id: string } }) {
  return PATCH(req, { params });
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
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
    return NextResponse.json({ message: err?.message || 'خطأ أثناء حذف الباقة' }, { status: 500 });
  }
}
