import { NextResponse } from 'next/server';
import { getCurrentShiftSql } from '../../../../../lib/repos';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const shiftData = await getCurrentShiftSql();
    return NextResponse.json(shiftData);
  } catch (err: any) {
    return NextResponse.json({ message: err.message || 'فشل جلب الوردية الحالية' }, { status: 500 });
  }
}
