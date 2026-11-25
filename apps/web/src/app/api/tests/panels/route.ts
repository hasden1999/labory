import { NextResponse } from 'next/server';
import {
  createPanelSql,
  isSqlitePrimaryEnabled,
  listPanelsSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';

export async function GET() {
  const panels = await listPanelsSql();
  return NextResponse.json(panels || []);
}

export async function POST(req: Request) {
  try {
    const data = await req.json();
    if (!data.name || data.price === undefined || !data.testIds || !Array.isArray(data.testIds)) {
      return NextResponse.json({ message: 'اسم الباقة والسعر وقائمة الفحوصات مطلوبة' }, { status: 400 });
    }

    const panel = await withAuditActor(req, () => createPanelSql(data));
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'CREATE', panel.id);
    }
    return NextResponse.json(panel, { status: 201 });
  } catch (err: any) {
    console.error('Error creating panel:', err);
    return NextResponse.json({ message: err?.message || 'خطأ أثناء إضافة الباقة' }, { status: 500 });
  }
}
