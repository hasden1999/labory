import { NextResponse } from 'next/server';
import { getTestProfitabilitySql } from '../../../../lib/repos';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const timeframe = searchParams.get('timeframe') || 'all';
    const breakdown = await getTestProfitabilitySql(timeframe);
    return NextResponse.json(breakdown);
  } catch (err: any) {
    return NextResponse.json(
      { message: err.message || 'فشل في حساب تحليل الربحية' },
      { status: 500 }
    );
  }
}
