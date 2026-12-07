import { NextResponse } from 'next/server';
import { getCurrentShiftSql } from '../../../../../lib/repos';
import { enforceOptionalRequestApiRbac } from '../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rbacGuard = await enforceOptionalRequestApiRbac(request, { routePath: '/api/financials/shifts/current', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const shiftData = await getCurrentShiftSql();
    return NextResponse.json(shiftData);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل جلب الوردية الحالية', { logTag: 'financials_shifts_current' });
  }
}
