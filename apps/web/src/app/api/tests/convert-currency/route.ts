import { NextResponse } from 'next/server';
import {
  convertAllTestPricesSql,
  getSettingsSql,
  isSqlitePrimaryEnabled,
  listCatalogTestsSql,
  listPanelsSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { targetCurrency, rate } = body;

    if (!targetCurrency) {
      return NextResponse.json({ message: 'العملة المستهدفة مطلوبة' }, { status: 400 });
    }

    const result = await withAuditActor(request, () =>
      convertAllTestPricesSql(targetCurrency, rate ? Number(rate) : undefined)
    );
    const [tests, panels, settings] = await Promise.all([
      listCatalogTestsSql(),
      listPanelsSql(),
      getSettingsSql(),
    ]);

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'UPDATE', 'tests_catalog');
    }

    return NextResponse.json({
      success: true,
      ...result,
      updatedTestsCount: result.updatedTests,
      updatedPanelsCount: result.updatedPanels,
      tests,
      panels,
      settings,
    });
  } catch (err: any) {
    console.error('[API] Error converting currency:', err);
    return NextResponse.json({ message: err.message || 'فشل تحويل أسعار الفحوصات' }, { status: 500 });
  }
}
