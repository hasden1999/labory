import { NextResponse } from 'next/server';
import { getTestProfitabilitySql } from '../../../../lib/repos';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/financials/test-profitability', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);
    // Default to current month ('month') to avoid unbounded multi-year SampleTest scans (AUD-28)
    const timeframe = searchParams.get('timeframe') || 'month';
    const breakdown = await getTestProfitabilitySql(timeframe);
    return NextResponse.json(breakdown);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل في حساب تحليل الربحية', { logTag: 'financials_test_profitability' });
  }
}
