/**
 * Node.js synchronous companion to `trustedPeerIp.ts` (AUD-01).
 *
 * Uses `node:crypto` (`createHmac` + `timingSafeEqual`) so synchronous Node.js
 * guards (`backupSecurity.ts`, `authSession.ts`, etc.) enforce the exact same
 * HMAC-SHA256 trusted-proxy fail-closed contract without changing their sync API.
 *
 * DO NOT import this module from Next.js Edge Middleware (`middleware.ts`);
 * Edge Middleware MUST import `./trustedPeerIp` (Web Crypto).
 */

import crypto from 'node:crypto';
import {
  TRUSTED_PEER_IP_HEADER,
  TRUSTED_PEER_TS_HEADER,
  TRUSTED_PEER_SIG_HEADER,
  TRUSTED_PEER_MAX_SKEW_SEC,
  normalizePeerIp,
  isLoopbackIpAddress,
  isTrustedProxyEnforced,
  getTrustedPeerHmacKey,
  passesLoopbackHostAndOriginChecks,
} from './trustedPeerIp';

export function signTrustedPeerHeadersSync(
  peerIp: string,
  hmacKey?: string,
  nowSec?: number
): Record<string, string> | null {
  const key = (hmacKey ?? getTrustedPeerHmacKey()).trim();
  const normalizedIp = normalizePeerIp(peerIp);
  if (!key || !normalizedIp) return null;
  const ts = String(nowSec !== undefined ? Math.floor(nowSec) : Math.floor(Date.now() / 1000));
  const sig = crypto
    .createHmac('sha256', key)
    .update(`${normalizedIp}|${ts}`)
    .digest('hex');
  return {
    [TRUSTED_PEER_IP_HEADER]: normalizedIp,
    [TRUSTED_PEER_TS_HEADER]: ts,
    [TRUSTED_PEER_SIG_HEADER]: sig,
  };
}

export function verifyTrustedPeerIpSync(
  headers: Headers,
  options?: { hmacKey?: string; nowMs?: number }
): string | null {
  const key = (options?.hmacKey ?? getTrustedPeerHmacKey()).trim();
  if (!key) return null;

  const peerIp = normalizePeerIp(headers.get(TRUSTED_PEER_IP_HEADER));
  const tsRaw = (headers.get(TRUSTED_PEER_TS_HEADER) || '').trim();
  const sig = (headers.get(TRUSTED_PEER_SIG_HEADER) || '').trim().toLowerCase();

  if (!peerIp || !/^\d{9,12}$/.test(tsRaw) || !/^[0-9a-f]{64}$/.test(sig)) {
    return null;
  }

  const nowSec = Math.floor((options?.nowMs ?? Date.now()) / 1000);
  const tsSec = Number(tsRaw);
  if (!Number.isFinite(tsSec) || Math.abs(nowSec - tsSec) > TRUSTED_PEER_MAX_SKEW_SEC) {
    return null;
  }

  try {
    const expected = crypto
      .createHmac('sha256', key)
      .update(`${peerIp}|${tsRaw}`)
      .digest('hex');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected.toLowerCase(), 'utf8');
    if (a.length !== b.length) return null;
    if (!crypto.timingSafeEqual(a, b)) return null;
    return peerIp;
  } catch {
    return null;
  }
}

export function isVerifiedLoopbackRequestSync(
  req: Request,
  options?: { allowMissingHost?: boolean }
): boolean {
  if (!passesLoopbackHostAndOriginChecks(req, Boolean(options?.allowMissingHost))) {
    return false;
  }

  if (isTrustedProxyEnforced()) {
    const verifiedIp = verifyTrustedPeerIpSync(req.headers);
    return Boolean(verifiedIp && isLoopbackIpAddress(verifiedIp));
  }

  const socketIp = normalizePeerIp(
    String((req as any).ip || (req as any).socket?.remoteAddress || '')
  );
  if (socketIp) {
    return isLoopbackIpAddress(socketIp);
  }

  // Production without trusted proxy AND without exposed socket IP MUST fail closed
  if (process.env.NODE_ENV === 'production' && process.env.LABRYO_DEV_LOOPBACK_MODE !== '1') {
    return false;
  }

  return true;
}

export function getVerifiedClientIpSync(req: Request): string {
  if (isTrustedProxyEnforced()) {
    const verifiedIp = verifyTrustedPeerIpSync(req.headers);
    return verifiedIp || 'unknown';
  }

  const socketIp = normalizePeerIp(
    String((req as any).ip || (req as any).socket?.remoteAddress || '')
  );
  if (socketIp) return socketIp;

  if (passesLoopbackHostAndOriginChecks(req, true)) {
    if (process.env.NODE_ENV !== 'production' || process.env.LABRYO_DEV_LOOPBACK_MODE === '1') {
      return '127.0.0.1';
    }
  }

  return 'unknown';
}
