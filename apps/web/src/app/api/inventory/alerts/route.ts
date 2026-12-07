import { NextResponse } from 'next/server';
import { getInventoryAlertsSql } from '../../../../lib/repos';
import { enforceOptionalRequestApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rbacGuard = await enforceOptionalRequestApiRbac(request, { routePath: '/api/inventory/alerts', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const alerts = await getInventoryAlertsSql();
    return NextResponse.json({
      ...alerts.summary,
      ...alerts,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل في جلب تنبيهات المخزون', { logTag: 'inventory_alerts' });
  }
}
