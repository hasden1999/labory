import { NextResponse } from 'next/server';
import { listCatalogTestsSql } from '../../../../lib/repos';
import { enforceOptionalRequestApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const rbacGuard = await enforceOptionalRequestApiRbac(request, { routePath: '/api/catalog/tests', method: 'GET' });
    if (!rbacGuard.ok) return rbacGuard.response;
    const tests = await listCatalogTestsSql();
    return NextResponse.json(tests);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر تحميل قائمة فحوصات الدليل', { logTag: 'CatalogTestsAPI' });
  }
}