import { NextRequest, NextResponse } from 'next/server';
import {
  createPairingRequest,
  checkPairingStatus,
  verifyDeviceToken,
  getServerStatus,
  autoPairLanDevice,
  PairingQueueFullError,
} from '@/lib/networkDeviceManager';
import {
  DEFAULT_PAIRED_DEVICE_ROLE,
  normalizePairedDeviceRole,
} from '@/lib/lanDeviceRoles';
import { getSettingsSql } from '@/lib/repos';
import { getVerifiedClientIpSync, isVerifiedLoopbackRequestSync } from '@/lib/trustedPeerIpNode';
import { safeApiErrorResponse } from '@/lib/safeApiError';

export const dynamic = 'force-dynamic';

function getClientIp(req: NextRequest): string {
  // SECURITY: never trust client-supplied forwarding headers; only verified trusted-proxy or socket IP.
  return getVerifiedClientIpSync(req);
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const { action, name, platform, requestId, token } = body;
    const clientIp = getClientIp(req);

    if (action === 'auto_pair') {
      if (process.env.LABRYO_ALLOW_AUTO_PAIR !== '1') {
        return NextResponse.json(
          {
            success: false,
            status: 'DISABLED',
            error: 'الاقتران التلقائي معطّل. استخدم طلب اقتران يوافق عليه مدير المختبر.',
          },
          { status: 403 }
        );
      }
      const settings = await getSettingsSql().catch(() => null);
      const defaultRole = normalizePairedDeviceRole(
        settings?.defaultLanDeviceRole,
        DEFAULT_PAIRED_DEVICE_ROLE
      );
      const result = autoPairLanDevice(
        name || 'جهاز شبكة محلي',
        platform || 'other',
        clientIp,
        defaultRole
      );
      if (result.blocked || !result.device) {
        return NextResponse.json(
          { success: false, status: 'BLOCKED', error: 'تم حظر هذا الجهاز من قِبل مدير المختبر' },
          { status: 403 }
        );
      }
      const server = getServerStatus();
      const res = NextResponse.json({
        success: true,
        status: 'APPROVED',
        device: {
          id: result.device.id,
          name: result.device.name,
          token: result.device.token,
          role: result.device.role,
        },
        server,
      });
      res.cookies.set('labryo_device_token', result.device.token, {
        path: '/',
        maxAge: 31536000,
        httpOnly: true,
        sameSite: 'lax',
      });
      return res;
    }

    if (action === 'request') {
      let pairReq;
      try {
        pairReq = createPairingRequest(name || 'جهاز عميل جديد', platform || 'other', clientIp);
      } catch (pairErr: any) {
        if (pairErr instanceof PairingQueueFullError || pairErr?.code === 'PAIRING_QUEUE_FULL') {
          const res = NextResponse.json(
            { success: false, error: 'PAIRING_QUEUE_FULL', message: pairErr.message },
            { status: 429 }
          );
          res.headers.set('Retry-After', '60');
          return res;
        }
        throw pairErr;
      }
      const server = getServerStatus();
      return NextResponse.json({
        success: true,
        requestId: pairReq.requestId,
        deviceId: pairReq.deviceId,
        name: pairReq.name,
        code: pairReq.code,
        expiresAt: pairReq.expiresAt,
        server,
      });
    }

    if (action === 'check') {
      if (!requestId) {
        return NextResponse.json({ success: false, error: 'requestId is required' }, { status: 400 });
      }
      const check = checkPairingStatus(requestId);
      const res = NextResponse.json({
        success: true,
        status: check.status,
        device: check.device ? {
          id: check.device.id,
          name: check.device.name,
          token: check.device.token,
          role: check.device.role,
        } : undefined,
        server: check.status === 'APPROVED' ? getServerStatus() : undefined,
      });
      if (check.status === 'APPROVED' && check.device?.token) {
        res.cookies.set('labryo_device_token', check.device.token, {
          path: '/',
          maxAge: 31536000,
          httpOnly: true,
          sameSite: 'lax',
        });
      }
      return res;
    }

    if (action === 'verify') {
      const cookieToken = req.cookies.get('labryo_device_token')?.value;
      const effectiveToken =
        token ||
        req.headers.get('x-device-token') ||
        cookieToken;
      let verification = verifyDeviceToken(effectiveToken, clientIp);
      let clearedStaleLoopbackCookie = false;

      // Host server (verified loopback) must never be trapped on /connect by a stale/revoked
      // labryo_device_token in localStorage or an HttpOnly cookie.
      if (!verification.valid && effectiveToken && isVerifiedLoopbackRequestSync(req)) {
        verification = { valid: true, isLoopback: true };
        clearedStaleLoopbackCookie = true;
      }

      const res = NextResponse.json({
        success: true,
        valid: verification.valid,
        isLoopback: verification.isLoopback,
        device: verification.device ? {
          id: verification.device.id,
          name: verification.device.name,
          role: verification.device.role,
          token: verification.device.token,
        } : undefined,
        server: verification.valid ? getServerStatus() : undefined,
      });
      if (verification.valid && verification.device?.token) {
        res.cookies.set('labryo_device_token', verification.device.token, {
          path: '/',
          maxAge: 31536000,
          httpOnly: true,
          sameSite: 'lax',
        });
      } else if (clearedStaleLoopbackCookie || (cookieToken && !verification.valid)) {
        res.cookies.delete('labryo_device_token');
      }
      return res;
    }

    return NextResponse.json({ success: false, error: 'Invalid action' }, { status: 400 });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر معالجة طلب الاقتران', { logTag: 'NetworkPair' });
  }
}
