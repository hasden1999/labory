import { NextRequest, NextResponse } from 'next/server';
import {
  getPairedDevices,
  getPendingRequests,
  approvePairingRequest,
  rejectPairingRequest,
  revokeDevice,
  setDeviceBlocked,
  recordDevicePing,
  isDeviceTokenActive,
  verifyInternalTokenCheckProof,
  sanitizePairedDevice,
  PairedDevice,
} from '@/lib/networkDeviceManager';
import { isStrictLoopbackAccessRequest } from '@/lib/backupSecurity';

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

    // Never leak plaintext device tokens in GET responses
    const paired = getPairedDevices().map(sanitizePairedDevice);
    const pending = auth.isLoopback || auth.isAdmin ? getPendingRequests() : [];

    return NextResponse.json({
      success: true,
      paired,
      pending,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message }, { status: 500 });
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
      if (auth.device) {
        recordDevicePing(auth.device.id, latencyMs);
      }
      return NextResponse.json({ success: true, timestamp: Date.now() });
    }

    // Administrative actions strictly require true loopback (Central Server) or an ADMIN device
    if (!auth.isLoopback && !auth.isAdmin) {
      return NextResponse.json({ success: false, error: 'يتطلب صلاحية إدارة السيرفر' }, { status: 403 });
    }

    if (action === 'approve') {
      if (!requestId) return NextResponse.json({ success: false, error: 'requestId مطلوب' }, { status: 400 });
      const allowedRoles = new Set(['ADMIN', 'OPERATOR', 'RECEPTION', 'TECHNICIAN', 'VIEWER']);
      const safeRole: PairedDevice['role'] = allowedRoles.has(role) ? role : 'OPERATOR';
      const device = approvePairingRequest(requestId, safeRole);
      if (!device) return NextResponse.json({ success: false, error: 'تعذر العثور على الطلب أو انتهت صلاحيته' }, { status: 404 });
      return NextResponse.json({ success: true, device: sanitizePairedDevice(device) });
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
    return NextResponse.json({ success: false, error: err?.message }, { status: 500 });
  }
}
