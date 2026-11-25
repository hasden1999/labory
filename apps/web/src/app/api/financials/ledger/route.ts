import { NextResponse } from 'next/server';
import { clampLimit, clampPage, listLedgerSql } from '../../../../lib/repos';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const page = clampPage(searchParams.get('page'), 1);
    const limit = clampLimit(searchParams.get('limit'), 50, 200);
    const rawType = (searchParams.get('type') || 'ALL').toUpperCase();
    const type = (['ALL', 'INCOME', 'EXPENSE', 'DEBT'].includes(rawType) ? rawType : 'ALL') as
      | 'ALL'
      | 'INCOME'
      | 'EXPENSE'
      | 'DEBT';
    const timeframe = searchParams.get('timeframe') || 'all';
    const search = searchParams.get('query') || searchParams.get('search') || undefined;
    const startDate = searchParams.get('startDate') || undefined;
    const endDate = searchParams.get('endDate') || undefined;
    const paymentMethod = searchParams.get('paymentMethod') || undefined;

    const result = await listLedgerSql({
      page,
      limit,
      type,
      timeframe,
      search,
      startDate,
      endDate,
      paymentMethod,
    });

    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل تحميل سجل الحركات المالية' },
      { status: 500 }
    );
  }
}
