import { NextResponse } from 'next/server';
import { isSqlitePrimaryEnabled, resetAllTestPricesToDefaultSql } from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export async function POST(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/tests/reset-prices', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const result = await withAuditActor(request, () => resetAllTestPricesToDefaultSql());
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'UPDATE', 'tests_catalog');
    }
    return NextResponse.json({
      success: true,
      ...result,
      testsCount: result.updatedTests,
      panelsCount: result.updatedPanels,
    });
  } catch (err: any) {
    console.error('[API] Error resetting test prices:', err);
    return safeApiErrorResponse(err, 'فشل استعادة أسعار الفحوصات الافتراضية', { logTag: 'tests_reset_prices' });
  }
}
