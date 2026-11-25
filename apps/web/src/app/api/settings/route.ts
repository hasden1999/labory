import { NextResponse } from 'next/server';
import {
  getSettingsSql,
  isSqlitePrimaryEnabled,
  updateSettingsSql,
} from '../../../lib/repos';
import { withAuditActor } from '../../../lib/auditContext';
import { broadcastEvent, getLocalIpAddress } from '../../../lib/networkDeviceManager';
import { hasConfiguredSupervisor } from '../../../lib/supervisors';

export const dynamic = 'force-dynamic';

export async function GET() {
  const settings = (await getSettingsSql()) || ({} as any);
  const localIp = getLocalIpAddress();
  const port = 8080;
  const detectedLanUrl = `http://${localIp}:${port}`;
  const hasServerIdentity = Boolean(
    settings?.isConfigured ||
    (settings?.labName && settings.labName.trim().length > 0) ||
    hasConfiguredSupervisor(settings) ||
    (settings?.phone && settings.phone.trim().length > 0)
  );

  return NextResponse.json({
    ...settings,
    isConfigured: hasServerIdentity,
    detectedLanIp: localIp,
    detectedPort: port,
    detectedLanUrl,
    activeBaseUrl: settings.serverBaseUrl?.trim() || detectedLanUrl,
  });
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const updated = await withAuditActor(request, () => updateSettingsSql(body));
    try {
      if (isSqlitePrimaryEnabled()) {
        broadcastEvent('SETTING', 'UPDATE', 'lab_settings', updated);
      } else {
        broadcastEvent('SETTING', 'UPDATE', 'lab_settings', updated);
      }
    } catch {}
    return NextResponse.json(updated);
  } catch (err: any) {
    return NextResponse.json({ message: err.message || 'فشل حفظ الإعدادات' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  return POST(request);
}

export async function PATCH(request: Request) {
  return POST(request);
}