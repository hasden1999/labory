import { NextResponse } from 'next/server';
import {
  deleteSampleSql,
  isSqlitePrimaryEnabled,
  lookupSampleByIdOrNumber,
  updateSampleSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    const sample = await lookupSampleByIdOrNumber(params.id);
    if (!sample) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }
    return NextResponse.json(sample);
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل جلب العينة' },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  try {
    const { id } = params;
    const body = await request.json();
    const sample = await lookupSampleByIdOrNumber(id);
    if (!sample) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    const oldPaid = Number(sample.paidAmount || 0);
    const oldRemaining = Number(sample.remainingAmount || 0);

    const updated = await withAuditActor(request, () => updateSampleSql(sample.id, body));
    if (!updated) {
      return NextResponse.json({ message: 'تعذر تحديث العينة' }, { status: 400 });
    }

    const paymentDelta = Math.round(Number(updated.paidAmount || 0) - oldPaid);
    const remainingDelta = Math.round(Number(updated.remainingAmount || 0) - oldRemaining);

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SAMPLE', 'UPDATE', updated.id, {
        sampleNumber: updated.sampleNumber,
        status: updated.status,
        paymentStatus: updated.paymentStatus,
        remainingAmount: updated.remainingAmount,
      });
      if (paymentDelta !== 0 || remainingDelta !== 0) {
        broadcastEvent('FINANCIAL', 'UPDATE', updated.id, {
          sampleNumber: updated.sampleNumber,
        });
      }
    }

    return NextResponse.json(updated);
  } catch (err: any) {
    return NextResponse.json({ message: err.message || 'فشل تحديث العينة' }, { status: 400 });
  }
}

export async function PUT(request: Request, context: { params: { id: string } }) {
  return PATCH(request, context);
}

export async function DELETE(request: Request, { params }: { params: { id: string } }) {
  try {
    const { id } = params;
    const sample = await lookupSampleByIdOrNumber(id);
    if (!sample) {
      return NextResponse.json({ message: 'العينة غير موجودة للحذف' }, { status: 404 });
    }

    const success = await withAuditActor(request, () => deleteSampleSql(sample.id));
    if (!success) {
      return NextResponse.json({ message: 'تعذر حذف العينة' }, { status: 400 });
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SAMPLE', 'DELETE', sample.id);
    }

    return NextResponse.json({ success: true, message: 'تم حذف العينة بنجاح' });
  } catch (err: any) {
    return NextResponse.json({ message: err?.message || 'فشل حذف العينة' }, { status: 500 });
  }
}
