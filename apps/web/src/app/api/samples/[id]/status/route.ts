import { NextResponse } from 'next/server';
import {
  isSqlitePrimaryEnabled,
  lookupSampleByIdOrNumber,
  updateSampleSql,
} from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';

export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  try {
    const body = await request.json();
    const existing = await lookupSampleByIdOrNumber(params.id);
    if (!existing) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    if (!body?.status) {
      return NextResponse.json(existing);
    }

    const updated = await withAuditActor(request, () =>
      updateSampleSql(existing.id, { status: body.status })
    );
    if (!updated) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SAMPLE', 'UPDATE', updated.id, {
        sampleNumber: updated.sampleNumber,
        status: updated.status,
      });
    }

    return NextResponse.json(updated);
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل تحديث حالة العينة' },
      { status: 500 }
    );
  }
}
