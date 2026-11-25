import { NextResponse } from 'next/server';
import { deleteExpenseSql, isSqlitePrimaryEnabled } from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';

export async function DELETE(request: Request, { params }: { params: { id: string } }) {
  try {
    const ok = await withAuditActor(request, () => deleteExpenseSql(params.id));
    if (!ok) {
      return NextResponse.json({ message: 'المصروف غير موجود' }, { status: 404 });
    }
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('FINANCIAL', 'DELETE', params.id);
    }
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل في حذف المصروف' },
      { status: 500 }
    );
  }
}
