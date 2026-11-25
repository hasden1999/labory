import { NextResponse } from 'next/server';
import { getInventoryAlertsSql } from '../../../../lib/repos';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const alerts = await getInventoryAlertsSql();
    return NextResponse.json({
      ...alerts.summary,
      ...alerts,
    });
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل في جلب تنبيهات المخزون' },
      { status: 500 }
    );
  }
}
