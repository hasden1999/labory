import { NextResponse } from 'next/server';
import { clampLimit, getShiftHistorySql } from '../../../../../lib/repos';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const limit = clampLimit(searchParams.get('limit'), 50, 200);
    const history = await getShiftHistorySql(limit);
    return NextResponse.json(history);
  } catch (err: any) {
    return NextResponse.json({ message: err.message || 'فشل جلب سجل الورديات' }, { status: 500 });
  }
}
