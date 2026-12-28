import { NextRequest, NextResponse } from 'next/server';
import {
  getPairedDevices,
  getPendingRequests,
  approvePairingRequest,
  rejectPairingRequest,
  revokeDevice,
  setDeviceBlocked,
  setDeviceRole,
  recordDevicePing,
  isDeviceTokenActive,
  verifyInternalTokenCheckProof,
  sanitizePairedDevice,
  PairedDevice,
} from '@/lib/networkDeviceManager';
import {
  DEFAULT_PAIRED_DEVICE_ROLE,
  VALID_PAIRED_DEVICE_ROLES,
  normalizePairedDeviceRole,
} from '@/lib/lanDeviceRoles';
import { getSettingsSql, recordAuditLogSql } from '@/lib/repos';
import { withAuditActor } from '@/lib/auditContext';
import { isStrictLoopbackAccessRequest } from '@/lib/backupSecurity';
import { enforceApiRbac, ROLE_GROUPS } from '@/lib/rbacPolicy';
import { safeApiErrorResponse } from '@/lib/safeApiError';

export const dynamic = 'force-dynamic';

const STRICT_SPOOFED_PROXY_HEADERS = [
  'x-real-ip',
  'forwarded',
  'cf-connecting-ip',
  'true-client-ip',
] as const;

function hasSpoofedProxyHeader(req: NextRequest): boolean {
  for (const name of STRICT_SPOOFED_PROXY_HEADERS) {
    const val = req.headers.get(name);
    if (val && val.trim().length > 0) return true;
  }
  return false;
}

function resolveDevicesAuth(req: NextRequest): {
  valid: boolean;
  isLoopback: boolean;
  isAdmin: boolean;
  device?: PairedDevice;
} {
  // Check BOTH x-device-token header AND labryo_device_token cookie
  const token =
    req.headers.get('x-device-token') ||
    req.cookies.get('labryo_device_token')?.value ||
    null;

  // Never trust x-real-ip or x-forwarded-for to grant loopback authority
  if (token) {
    const activeCheck = isDeviceTokenActive(token);
    if (!activeCheck.active || !activeCheck.device) {
      return { valid: false, isLoopback: false, isAdmin: false };
    }
    return {
      valid: true,
      isLoopback: false,
      isAdmin: activeCheck.device.role === 'ADMIN',
      device: activeCheck.device,
    };
  }

  if (!hasSpoofedProxyHeader(req) && isStrictLoopbackAccessRequest(req)) {
    return { valid: true, isLoopback: true, isAdmin: true };
  }

  return { valid: false, isLoopback: false, isAdmin: false };
}

export async function GET(req: NextRequest) {
  try {
    // Internal Edge-middleware real-time revocation probe (strict loopback + HMAC proof only)
    const checkToken = req.nextUrl.searchParams.get('checkToken');
    if (checkToken !== null) {
      if (hasSpoofedProxyHeader(req) || !isStrictLoopbackAccessRequest(req)) {
        return NextResponse.json({ success: false, error: 'غير مصرح للوصول' }, { status: 403 });
      }
      const proof = req.headers.get('x-labryo-internal-check');
      if (!verifyInternalTokenCheckProof(checkToken, proof)) {
        return NextResponse.json({ success: false, error: 'غير مصرح للوصول' }, { status: 403 });
      }
      const status = isDeviceTokenActive(checkToken);
      return NextResponse.json({ active: status.active }, { status: 200 });
    }

    const auth = resolveDevicesAuth(req);

    if (!auth.valid) {
      return NextResponse.json({ success: false, error: 'غير مصرح للوصول' }, { status: 401 });
    }

    const rbac = await enforceApiRbac(req, {
      routePath: '/api/network/devices',
      method: 'GET',
      allowViewerDevice: true,
    });
    if (!rbac.ok) return rbac.response;

    // Never leak plaintext device tokens in GET responses
    const paired = getPairedDevices().map(sanitizePairedDevice);
    const canSeePending =
      (auth.isLoopback || auth.isAdmin) &&
      (rbac.via !== 'SESSION' || rbac.user.role === 'OWNER');
    const pending = canSeePending ? getPendingRequests() : [];

    return NextResponse.json({
      success: true,
      paired,
      pending,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل جلب قائمة الأجهزة المقترنة', { logTag: 'NetworkDevicesGET' });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = resolveDevicesAuth(req);
    if (!auth.valid) {
      return NextResponse.json({ success: false, error: 'غير مصرح للوصول' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const { action, requestId, deviceId, role, latencyMs } = body;

    // Ping can be called by any valid active client device or loopback server
    if (action === 'ping') {
      const pingGuard = await enforceApiRbac(req, {
        routePath: '/api/network/devices',
        method: 'POST',
        allowedRoles: ROLE_GROUPS.ALL_STAFF,
        sensitiveAdmin: false,
        allowViewerDevice: true,
      });
      if (!pingGuard.ok) return pingGuard.response;
      if (auth.device) {
        recordDevicePing(auth.device.id, latencyMs);
      }
      return NextResponse.json({ success: true, timestamp: Date.now() });
    }

    // Administrative actions strictly require OWNER RBAC + true loopback or ADMIN device
    const adminGuard = await enforceApiRbac(req, {
      routePath: '/api/network/devices',
      method: 'POST',
      allowedRoles: ROLE_GROUPS.OWNER_ONLY,
      sensitiveAdmin: true,
    });
    if (!adminGuard.ok) return adminGuard.response;

    if (!auth.isLoopback && !auth.isAdmin) {
      return NextResponse.json({ success: false, error: 'يتطلب صلاحية إدارة السيرفر' }, { status: 403 });
    }

    if (action === 'approve') {
      if (!requestId) return NextResponse.json({ success: false, error: 'requestId مطلوب' }, { status: 400 });
      const allowedRoles = new Set<string>(VALID_PAIRED_DEVICE_ROLES);
      const rawRoleUpper = typeof role === 'string' ? role.trim().toUpperCase() : '';
      let safeRole: PairedDevice['role'];
      if (rawRoleUpper === 'OWNER' || rawRoleUpper === 'FULL' || rawRoleUpper === 'FULL_ACCESS') {
        safeRole = 'ADMIN';
      } else if (allowedRoles.has(rawRoleUpper)) {
        safeRole = rawRoleUpper as PairedDevice['role'];
      } else {
        const settings = await getSettingsSql().catch(() => null);
        safeRole = normalizePairedDeviceRole(settings?.defaultLanDeviceRole, DEFAULT_PAIRED_DEVICE_ROLE);
      }
      const device = approvePairingRequest(requestId, safeRole);
      if (!device) return NextResponse.json({ success: false, error: 'تعذر العثور على الطلب أو انتهت صلاحيته' }, { status: 404 });
      await withAuditActor(req, () =>
        recordAuditLogSql({
          action: 'CREATE',
          entity: 'NETWORK_DEVICE',
          entityId: device.id,
          details: {
            summary: `اعتماد اقتران جهاز فرعي "${device.name}" بصلاحية (${device.role})`,
            deviceName: device.name,
            deviceIp: device.ip,
            role: device.role,
          },
        })
      ).catch(() => {});
      return NextResponse.json({ success: true, device: sanitizePairedDevice(device) });
    }

    if (action === 'set_role') {
      if (!deviceId) return NextResponse.json({ success: false, error: 'deviceId مطلوب' }, { status: 400 });
      const allowedRoles = new Set<string>(VALID_PAIRED_DEVICE_ROLES);
      const rawRoleUpper = typeof role === 'string' ? role.trim().toUpperCase() : '';
      const isValidRole =
        rawRoleUpper === 'OWNER' ||
        rawRoleUpper === 'FULL' ||
        rawRoleUpper === 'FULL_ACCESS' ||
        allowedRoles.has(rawRoleUpper);
      if (!isValidRole) {
        return NextResponse.json({ success: false, error: 'صلاحية الجهاز غير صالحة' }, { status: 400 });
      }
      const safeRole = normalizePairedDeviceRole(rawRoleUpper, DEFAULT_PAIRED_DEVICE_ROLE);
      const result = setDeviceRole(deviceId, safeRole);
      if (!result) {
        return NextResponse.json({ success: false, error: 'الجهاز غير موجود' }, { status: 404 });
      }
      await withAuditActor(req, () =>
        recordAuditLogSql({
          action: 'UPDATE',
          entity: 'NETWORK_DEVICE',
          entityId: result.updated.id,
          details: {
            summary: `تعديل صلاحية الجهاز "${result.updated.name}" من (${result.previousRole}) إلى (${result.updated.role})`,
            deviceName: result.updated.name,
            oldData: { role: result.previousRole },
            newData: { role: result.updated.role },
          },
        })
      ).catch(() => {});
      return NextResponse.json({ success: true, device: sanitizePairedDevice(result.updated) });
    }

    if (action === 'reject') {
      if (!requestId) return NextResponse.json({ success: false, error: 'requestId مطلوب' }, { status: 400 });
      const ok = rejectPairingRequest(requestId);
      return NextResponse.json({ success: ok });
    }

    if (action === 'revoke') {
      if (!deviceId) return NextResponse.json({ success: false, error: 'deviceId مطلوب' }, { status: 400 });
      const ok = revokeDevice(deviceId);
      return NextResponse.json({ success: ok });
    }

    if (action === 'block') {
      if (!deviceId) return NextResponse.json({ success: false, error: 'deviceId مطلوب' }, { status: 400 });
      const ok = setDeviceBlocked(deviceId, true);
      return NextResponse.json({ success: ok });
    }

    if (action === 'unblock') {
      if (!deviceId) return NextResponse.json({ success: false, error: 'deviceId مطلوب' }, { status: 400 });
      const ok = setDeviceBlocked(deviceId, false);
      return NextResponse.json({ success: ok });
    }

    return NextResponse.json({ success: false, error: 'إجراء غير معروف' }, { status: 400 });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'حدث خطأ غير متوقع في الخادم', { logTag: 'network_devices' });
  }
}
