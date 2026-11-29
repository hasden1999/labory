import { NextResponse } from 'next/server';
import { listPhlebotomyQueueSql } from '../../../../lib/repos';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const rawDate = String(searchParams.get('dateFilter') || 'today').toLowerCase();
    const dateFilter = rawDate === 'week' || rawDate === 'all' ? rawDate : 'today';
    const rawStatus = String(searchParams.get('status') || 'ALL').toUpperCase();
    const status = rawStatus === 'PENDING' || rawStatus === 'COLLECTED' ? rawStatus : 'ALL';
    const query = searchParams.get('query') || undefined;
    const limit = searchParams.get('limit') ? Number(searchParams.get('limit')) : 80;

    const result = await listPhlebotomyQueueSql({
      dateFilter: dateFilter as any,
      status: status as any,
      query,
      limit: Number.isFinite(limit) ? limit : 80,
    });

    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'تعذر تحميل قائمة سحب العينات' },
      { status: 500 }
    );
  }
}
