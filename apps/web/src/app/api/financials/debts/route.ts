import { NextResponse } from 'next/server';
import { getDebtorsSummarySql } from '../../../../lib/repos';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type') || undefined;
    const status = searchParams.get('status') || undefined;
    const query = searchParams.get('query') || undefined;

    const res = await getDebtorsSummarySql(type, status, query);
    const result = (res.debtors || []).map((d: any) => ({
      ...d,
      balance: Number(d.remainingBalance ?? d.balance ?? 0),
    }));

    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json({ message: err.message || 'فشل جلب الذمم والديون' }, { status: 500 });
  }
}
