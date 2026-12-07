import { NextResponse } from 'next/server';
import { clampLimit, getShiftHistorySql } from '../../../../../lib/repos';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/financials/shifts/history', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);
    const limit = clampLimit(searchParams.get('limit'), 50, 200);
    const history = await getShiftHistorySql(limit);
    return NextResponse.json(history);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل جلب سجل الورديات', { logTag: 'financials_shifts_history' });
  }
}
