import { NextResponse } from 'next/server';
import { listInventoryLotsSql } from '../../../../lib/repos';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const itemId = searchParams.get('itemId') || undefined;
    const status = searchParams.get('status') || undefined;
    const expiryFilter = (searchParams.get('expiryFilter') as any) || 'ALL';
    const lots = await listInventoryLotsSql({ itemId, status, expiryFilter });
    return NextResponse.json(lots);
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل في جلب سجل الدفعات' },
      { status: 500 }
    );
  }
}
