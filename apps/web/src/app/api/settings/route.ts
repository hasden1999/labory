import { NextResponse } from 'next/server';
import {
  getSettingsSql,
  listStaffSql,
  recordAuditLogSql,
  updateSettingsSql,
} from '../../../lib/repos';
import { CbcMigrationConflictError } from '../../../lib/repos/settingsLicenseRepo';
import { InvalidUploadedImageError } from '../../../lib/imageUploadValidator';
import { withAuditActor } from '../../../lib/auditContext';
import { broadcastEvent, getLocalIpAddress } from '../../../lib/networkDeviceManager';
import { hasConfiguredSupervisor } from '../../../lib/supervisors';
import { getAuthModeSql, normalizeStaffRole } from '../../../lib/authSession';
import { getPairedDeviceRoleMeta } from '../../../lib/lanDeviceRoles';
import { enforceApiRbac } from '../../../lib/rbacPolicy';
import {
  assertPlainObject,
  PayloadValidationError,
  validationErrorResponse,
} from '../../../lib/inputValidation';
import { safeApiErrorResponse } from '../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

const IGNORED_AUDIT_SETTING_KEYS = new Set([
  'settingsRevision',
  'expectedSettingsRevision',
  'favoriteTestOp',
  'customAntibioticOp',
  'detectedLanIp',
  'detectedPort',
  'detectedLanUrl',
  'activeBaseUrl',
  'isConfigured',
]);

function summarizeSettingAuditValue(val: unknown): unknown {
  if (val === undefined) return null;
  if (val === null || typeof val === 'boolean' || typeof val === 'number') return val;
  if (typeof val === 'string') {
    if (val.startsWith('data:image/') || val.length > 240) {
      return `[بيانات نصية/صورة (${val.length} حرف)]`;
    }
    return val;
  }
  if (Array.isArray(val)) return `[قائمة (${val.length} عنصر)]`;
  if (typeof val === 'object') return `[إعدادات مركّبة (${Object.keys(val as Record<string, unknown>).length} حقول)]`;
  return String(val);
}

function buildSettingsAuditPayload(
  prev: Record<string, any>,
  next: Record<string, any>,
  requestedKeys: string[]
): { summary: string; changedKeys: string[]; oldData: Record<string, unknown>; newData: Record<string, unknown> } | null {
  const oldData: Record<string, unknown> = {};
  const newData: Record<string, unknown> = {};
  const changedKeys: string[] = [];

  for (const key of requestedKeys) {
    if (IGNORED_AUDIT_SETTING_KEYS.has(key)) continue;
    const prevVal = prev?.[key];
    const nextVal = next?.[key];
    if (JSON.stringify(prevVal ?? null) === JSON.stringify(nextVal ?? null)) continue;
    changedKeys.push(key);
    oldData[key] = summarizeSettingAuditValue(prevVal);
    newData[key] = summarizeSettingAuditValue(nextVal);
  }

  if (changedKeys.length === 0) return null;

  const securityHighlights: string[] = [];
  if (changedKeys.includes('authMode')) {
    const modeLabel = String(next?.authMode || '').toUpperCase() === 'MULTI_USER'
      ? 'متعدد الموظفين (MULTI_USER)'
      : 'مختبر فردي (SINGLE_USER)';
    securityHighlights.push(`تغيير وضع الدخول إلى ${modeLabel}`);
  }
  if (changedKeys.includes('lockReportsAfterPrint')) {
    const lockLabel = next?.lockReportsAfterPrint === true
      ? 'تفعيل قفل التقارير بعد الطباعة'
      : 'تعطيل قفل التقارير بعد الطباعة';
    securityHighlights.push(lockLabel);
  }
  if (changedKeys.includes('defaultLanDeviceRole')) {
    const roleMeta = getPairedDeviceRoleMeta(next?.defaultLanDeviceRole);
    securityHighlights.push(`تحديد الصلاحية الافتراضية للأجهزة الفرعية: ${roleMeta.labelAr}`);
  }

  const summary =
    securityHighlights.length > 0
      ? `تحديث إعدادات الأمان والنظام: ${securityHighlights.join('، ')}`
      : `تحديث إعدادات المختبر (${changedKeys.slice(0, 6).join('، ')}${changedKeys.length > 6 ? ` +${changedKeys.length - 6}` : ''})`;

  return { summary, changedKeys, oldData, newData };
}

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
    const prevSettings = ((await getSettingsSql().catch(() => null)) || {}) as Record<string, any>;

    // Server-side anti-lockout guard: prevent enabling MULTI_USER over HTTP unless >= 1 active OWNER exists
    const requestedAuthMode =
      typeof body.authMode === 'string' ? body.authMode.trim().toUpperCase() : '';
    const prevAuthMode = String(prevSettings.authMode || 'SINGLE_USER').trim().toUpperCase();
    if (requestedAuthMode === 'MULTI_USER' && prevAuthMode !== 'MULTI_USER') {
      const staffRows = await listStaffSql().catch(() => []);
      const hasActiveOwner = staffRows.some(
        (s: any) => s && s.active !== false && normalizeStaffRole(s.role) === 'OWNER'
      );
      if (!hasActiveOwner) {
        return NextResponse.json(
          {
            success: false,
            code: 'NO_ACTIVE_OWNER',
            message:
              'لا يمكن تفعيل وضع متعدد الموظفين قبل تسجيل حساب مدير عام (OWNER) نشط واحد على الأقل لمنع إغلاق النظام.',
          },
          { status: 400 }
        );
      }
    }

    const updated = await withAuditActor(request, async () => {
      const saved = await updateSettingsSql(body);
      const auditDiff = buildSettingsAuditPayload(
        prevSettings,
        saved as Record<string, any>,
        Object.keys(body)
      );
      if (auditDiff) {
        await recordAuditLogSql({
          action: 'UPDATE',
          entity: 'SETTINGS',
          entityId: 'lab_settings',
          details: auditDiff,
        });
      }
      return saved;
    });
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