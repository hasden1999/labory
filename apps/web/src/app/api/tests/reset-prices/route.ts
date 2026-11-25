import { NextResponse } from 'next/server';
import { isSqlitePrimaryEnabled, resetAllTestPricesToDefaultSql } from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';

export async function POST(request: Request) {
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
    return NextResponse.json(
      { message: err.message || 'فشل استعادة أسعار الفحوصات الافتراضية' },
      { status: 500 }
    );
  }
}
