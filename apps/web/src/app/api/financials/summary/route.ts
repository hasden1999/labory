import { NextResponse } from 'next/server';
import { getFinancialSummarySql } from '../../../../lib/repos';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const rawTimeframe = (searchParams.get('timeframe') || 'all').toLowerCase();
    const timeframe = (['today', 'week', 'month', 'year', 'all'].includes(rawTimeframe)
      ? rawTimeframe
      : 'all') as 'today' | 'week' | 'month' | 'year' | 'all';
    const summary = await getFinancialSummarySql(timeframe);
    return NextResponse.json(summary);
  } catch (err: any) {
    return NextResponse.json(
      { message: err.message || 'فشل في حساب الملخص المالي' },
      { status: 500 }
    );
  }
}
