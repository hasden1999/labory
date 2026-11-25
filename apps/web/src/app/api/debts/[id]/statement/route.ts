import { NextResponse } from 'next/server';
import { getDebtorStatementSql } from '../../../../../lib/repos';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: { id: string } }
) {
  try {
    const { id } = params;
    const result = await getDebtorStatementSql(id);
    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json(
      { message: err.message || 'فشل جلب كشف الحساب' },
      { status: 404 }
    );
  }
}
