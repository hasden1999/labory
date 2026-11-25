import { NextResponse } from 'next/server';
import {
  isSqlitePrimaryEnabled,
  lookupSampleByIdOrNumber,
  rejectSampleSql,
} from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';

export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const body = await request.json();
    const existing = await lookupSampleByIdOrNumber(params.id);

    if (!existing) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    const sample = await withAuditActor(request, () =>
      rejectSampleSql(existing.id, {
        reason: body.reason || 'OTHER',
        notes: body.notes || undefined,
        rejectedBy: body.rejectedBy || 'مختبر التحليلات',
      })
    );

    if (!sample) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SAMPLE', 'UPDATE', sample.id, {
        sampleNumber: sample.sampleNumber,
        status: sample.status,
      });
    }

    return NextResponse.json({ success: true, sample });
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل تسجيل رفض العينة' },
      { status: 500 }
    );
  }
}
