import { NextResponse } from 'next/server';
import {
  isSqlitePrimaryEnabled,
  lookupSampleByIdOrNumber,
  paySampleRemainingSql,
} from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';

export const dynamic = 'force-dynamic';

async function handlePay(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = await request.json();

    const sample = await lookupSampleByIdOrNumber(id);
    if (!sample) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    const rawPay = body.paidAmount ?? body.amount ?? body.payAmount;
    const result = await withAuditActor(request, () =>
      paySampleRemainingSql(sample.id, {
        amount: rawPay !== undefined && rawPay !== null && rawPay !== '' ? Number(rawPay) : undefined,
        paymentMethod: body.paymentMethod,
        notes: body.notes,
      })
    );

    if (isSqlitePrimaryEnabled()) {
      const updatedSample = result?.sample ?? result;
      broadcastEvent('SAMPLE', 'UPDATE', sample.id, {
        sampleNumber: updatedSample?.sampleNumber ?? sample.sampleNumber,
        paymentStatus: updatedSample?.paymentStatus,
        remainingAmount: updatedSample?.remainingAmount,
      });
      broadcastEvent('FINANCIAL', 'UPDATE', sample.id, {
        sampleNumber: updatedSample?.sampleNumber ?? sample.sampleNumber,
      });
    }

    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json(
      { message: err.message || 'فشل سداد متبقي الفحص' },
      { status: 400 }
    );
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/samples/[id]/pay', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  return handlePay(request, context);
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/samples/[id]/pay', method: 'PATCH' });
  if (!rbacGuard.ok) return rbacGuard.response;
  return handlePay(request, context);
}
