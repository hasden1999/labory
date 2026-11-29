import { NextResponse } from 'next/server';
import { isSqlitePrimaryEnabled, openInventoryVialSql } from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    let body: Record<string, any> = {};
    try {
      const text = await request.text();
      if (text && text.trim()) {
        body = JSON.parse(text);
      }
    } catch {
      body = {};
    }

    const updated = await withAuditActor(request, () =>
      openInventoryVialSql(params.id, {
        lotId: body?.lotId ? String(body.lotId) : undefined,
        packsToOpen: body?.packsToOpen !== undefined ? Number(body.packsToOpen) : 1,
        discardPreviousOpen: Boolean(body?.discardPreviousOpen),
        notes: body?.notes ? String(body.notes) : undefined,
      })
    );
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('INVENTORY', 'UPDATE', params.id);
    }
    return NextResponse.json(updated);
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل في تسجيل فتح العبوة' },
      { status: 400 }
    );
  }
}
