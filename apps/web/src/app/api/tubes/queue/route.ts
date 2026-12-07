import { NextResponse } from 'next/server';
import { listPhlebotomyQueueSql } from '../../../../lib/repos';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/tubes/queue', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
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
    return safeApiErrorResponse(err, 'تعذر تحميل قائمة سحب العينات', { logTag: 'tubes_queue' });
  }
}
