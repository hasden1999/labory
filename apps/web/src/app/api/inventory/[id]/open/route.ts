import { NextResponse } from 'next/server';
import { isSqlitePrimaryEnabled, openInventoryVialSql } from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const updated = await withAuditActor(request, () => openInventoryVialSql(params.id));
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'UPDATE', params.id);
    }
    return NextResponse.json(updated);
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل في تسجيل فتح العبوة' },
      { status: 400 }
    );
  }
}
