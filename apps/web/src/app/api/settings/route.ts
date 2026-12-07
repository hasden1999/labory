import { NextResponse } from 'next/server';
import {
  getSettingsSql,
  updateSettingsSql,
} from '../../../lib/repos';
import { CbcMigrationConflictError } from '../../../lib/repos/settingsLicenseRepo';
import { InvalidUploadedImageError } from '../../../lib/imageUploadValidator';
import { withAuditActor } from '../../../lib/auditContext';
import { broadcastEvent, getLocalIpAddress } from '../../../lib/networkDeviceManager';
import { hasConfiguredSupervisor } from '../../../lib/supervisors';
import { getAuthModeSql } from '../../../lib/authSession';
import { enforceApiRbac } from '../../../lib/rbacPolicy';
import {
  assertPlainObject,
  PayloadValidationError,
  validationErrorResponse,
} from '../../../lib/inputValidation';
import { safeApiErrorResponse } from '../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    if (request) {
      const guard = await enforceApiRbac(request, { routePath: '/api/settings', method: 'GET' });
      if (!guard.ok) return guard.response;
    } else {
      // Allow zero-arg direct unit test invocations ONLY in non-production SINGLE_USER mode without proxy
      const allowNoReq =
        process.env.NODE_ENV !== 'production' &&
        process.env.LABRYO_TRUSTED_PROXY_ACTIVE !== '1' &&
        (await getAuthModeSql()) === 'SINGLE_USER';
      if (!allowNoReq) {
        return NextResponse.json(
          { success: false, error: 'UNAUTHENTICATED', message: 'يرجى تسجيل الدخول للمتابعة' },
          { status: 401 }
        );
      }
    }

    const settings = (await getSettingsSql()) || ({} as any);
    const localIp = getLocalIpAddress();
    const port = Number(process.env.LABRYO_PUBLIC_PORT || process.env.WEB_PORT || process.env.PORT) || 8080;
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
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر تحميل إعدادات المختبر', { logTag: 'SettingsGET' });
  }
}

export async function POST(request: Request) {
  try {
    const guard = await enforceApiRbac(request, { routePath: '/api/settings', method: 'POST' });
    if (!guard.ok) return guard.response;

    const rawBody = await request.json();
    const body = assertPlainObject(rawBody, 'صيغة بيانات الإعدادات غير صالحة');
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
    if (err instanceof PayloadValidationError) {
      return validationErrorResponse(err);
    }
    if (err instanceof InvalidUploadedImageError || err?.code === 'INVALID_IMAGE_UPLOAD') {
      return NextResponse.json(
        {
          error: 'INVALID_IMAGE_UPLOAD',
          field: err.field || undefined,
          message: err.message || 'ملف الصورة المرفوع غير صالح أو يتجاوز الحجم المسموح به.',
        },
        { status: 400 }
      );
    }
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
    return safeApiErrorResponse(err, 'فشل حفظ الإعدادات', { logTag: 'SettingsAPI' });
  }
}

export async function PUT(request: Request) {
  return POST(request);
}

export async function PATCH(request: Request) {
  return POST(request);
}