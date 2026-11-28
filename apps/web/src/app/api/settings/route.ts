import { NextResponse } from 'next/server';
import {
  getSettingsSql,
  updateSettingsSql,
} from '../../../lib/repos';
import { CbcMigrationConflictError } from '../../../lib/repos/settingsLicenseRepo';
import { withAuditActor } from '../../../lib/auditContext';
import { broadcastEvent, getLocalIpAddress } from '../../../lib/networkDeviceManager';
import { hasConfiguredSupervisor } from '../../../lib/supervisors';

export const dynamic = 'force-dynamic';

export async function GET() {
  const settings = (await getSettingsSql()) || ({} as any);
  const localIp = getLocalIpAddress();
  const port = Number(process.env.PORT) || 8080;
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
      const slimPayload = {
        settingsRevision: updated.settingsRevision ?? 0,
        updatedAt: Date.now(),
      };
      broadcastEvent('SETTING', 'UPDATE', 'lab_settings', slimPayload);
    } catch {}
    return NextResponse.json(updated);
  } catch (err: any) {
    if (err instanceof CbcMigrationConflictError || err?.code === 'CBC_MIGRATION_CONFLICT') {
      return NextResponse.json(
        {
          error: 'CBC_MIGRATION_CONFLICT',
          message: err.message || 'تعارض ترحيل إعدادات CBC — تم حفظ إعدادات أخرى على الخادم',
          serverCbcConfig: err.serverCbcConfig ?? null,
          serverSettingsRevision: err.serverSettingsRevision ?? 0,
        },
        { status: 409 }
      );
    }
    return NextResponse.json({ message: err.message || 'فشل حفظ الإعدادات' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  return POST(request);
}

export async function PATCH(request: Request) {
  return POST(request);
}