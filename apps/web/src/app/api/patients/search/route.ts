import { NextResponse } from 'next/server';
import { searchPatientsSql } from '../../../../lib/repos';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/patients/search', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);
    const q = searchParams.get('q') || '';
    const limitParam = searchParams.get('limit');
    const results = await searchPatientsSql(q, {
      limit: limitParam ? Number(limitParam) : undefined,
    });
    return NextResponse.json(results);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل البحث عن المرضى', { logTag: 'patients_search' });
  }
}
