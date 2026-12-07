import { NextResponse } from 'next/server';
import { isSqlitePrimaryEnabled, receiveInventoryLotSql } from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/inventory/[id]/receive', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await request.json();
    const updated = await withAuditActor(request, () =>
      receiveInventoryLotSql(params.id, {
        packs: Number(body?.packs ?? body?.quantity ?? 0),
        lotNumber: body?.lotNumber ? String(body.lotNumber) : undefined,
        expiryDate: body?.expiryDate ?? null,
        receivedDate: body?.receivedDate ?? null,
        costPerPack:
          body?.costPerPack !== undefined && body?.costPerPack !== ''
            ? Number(body.costPerPack)
            : body?.costPerUnit !== undefined && body?.costPerUnit !== ''
            ? Number(body.costPerUnit)
            : undefined,
        supplier: body?.supplier ?? null,
        notes: body?.notes ?? null,
        financeMode: body?.financeMode || 'NONE',
        paymentMethod: body?.paymentMethod || 'نقداً',
      })
    );

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('INVENTORY', 'UPDATE', params.id);
      if (body?.financeMode === 'EXPENSE' || body?.financeMode === 'SUPPLIER_DEBT') {
        broadcastEvent('FINANCIAL', 'CREATE', params.id);
      }
    }

    return NextResponse.json(updated, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل في توريد الدفعة الجديدة' },
      { status: 400 }
    );
  }
}
