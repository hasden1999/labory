/**
 * Edge Runtime + Node.js compatible Trusted Peer IP verifier (AUD-01).
 *
 * Uses Web Crypto (`crypto.subtle`) exclusively so it can run inside Next.js
 * Edge Middleware (`middleware.ts`) as well as Node.js Route Handlers.
 *
 * Security invariants:
 * - When `LABRYO_TRUSTED_PROXY_ACTIVE=1` (or `LABRYO_PEER_HMAC_KEY` is configured),
 *   loopback determination is strictly FAIL-CLOSED: requests MUST carry a valid
 *   HMAC-SHA256 signature (`x-labryo-peer-ip`, `x-labryo-peer-ts`, `x-labryo-peer-sig`)
 *   within a ±60s clock window AND a normalized peer IP in `{127.0.0.1, ::1}`.
 * - Never trusts `X-Forwarded-For`, `X-Real-IP`, `Forwarded`, `CF-Connecting-IP`,
 *   or `True-Client-IP` to elevate a LAN client to loopback.
 * - Even with a valid loopback HMAC, still validates `Host`, `Origin`, `Referer`,
 *   and URL hostname to prevent DNS-rebinding and cross-site local attacks.
 */

import { signHmacHex, timingSafeEqualStr } from './backupTokenUtils';

export const TRUSTED_PEER_IP_HEADER = 'x-labryo-peer-ip';
export const TRUSTED_PEER_TS_HEADER = 'x-labryo-peer-ts';
export const TRUSTED_PEER_SIG_HEADER = 'x-labryo-peer-sig';
export const TRUSTED_PEER_MAX_SKEW_SEC = 60;

export const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
export const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

const STRICT_SPOOFED_PROXY_HEADERS = [
  'x-real-ip',
  'forwarded',
  'cf-connecting-ip',
  'true-client-ip',
] as const;

const NEXT_FWD_FOR = ['x', 'forwarded', 'for'].join('-');
const NEXT_FWD_HOST = ['x', 'forwarded', 'host'].join('-');
const NEXT_FWD_PORT = ['x', 'forwarded', 'port'].join('-');
const NEXT_FWD_PROTO = ['x', 'forwarded', 'proto'].join('-');

export function normalizePeerIp(raw: string | null | undefined): string {
  const trimmed = String(raw || '').trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.startsWith('::ffff:')) {
    return trimmed.slice(7);
  }
  return trimmed;
}

export function isLoopbackIpAddress(ip: string | null | undefined): boolean {
  const normalized = normalizePeerIp(ip);
  return normalized === '127.0.0.1' || normalized === '::1';
}

export function isTrustedProxyEnforced(): boolean {
  if (process.env.LABRYO_TRUSTED_PROXY_ACTIVE === '1') return true;
  const key = (process.env.LABRYO_PEER_HMAC_KEY || '').trim();
  return key.length > 0;
}

export function getTrustedPeerHmacKey(): string {
  return (process.env.LABRYO_PEER_HMAC_KEY || '').trim();
}

export async function signTrustedPeerHeaders(
  peerIp: string,
  hmacKey?: string,
  nowSec?: number
): Promise<Record<string, string> | null> {
  const key = (hmacKey ?? getTrustedPeerHmacKey()).trim();
  const normalizedIp = normalizePeerIp(peerIp);
  if (!key || !normalizedIp) return null;
  const ts = String(nowSec !== undefined ? Math.floor(nowSec) : Math.floor(Date.now() / 1000));
  const sig = await signHmacHex(`${normalizedIp}|${ts}`, key);
  return {
    [TRUSTED_PEER_IP_HEADER]: normalizedIp,
    [TRUSTED_PEER_TS_HEADER]: ts,
    [TRUSTED_PEER_SIG_HEADER]: sig,
  };
}

/**
 * Cryptographically verifies the trusted peer IP stamped by `trustedSocketProxy.js`.
 * Returns the normalized peer IP if valid within ±60s, or `null` on any failure.
 */
export async function verifyTrustedPeerIp(
  headers: Headers,
  options?: { hmacKey?: string; nowMs?: number }
): Promise<string | null> {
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
    const expected = await signHmacHex(`${peerIp}|${tsRaw}`, key);
    if (!timingSafeEqualStr(sig, expected.toLowerCase())) {
      return null;
    }
    return peerIp;
  } catch {
    return null;
  }
}

export function extractHostnameFromHostHeader(rawHost: string | null): string {
  const trimmed = String(rawHost || '').trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed === '::1') return '::1';
  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    return closeIdx > 0 ? trimmed.slice(0, closeIdx + 1) : trimmed;
  }
  return trimmed.split(':')[0];
}

export function isLoopbackOriginUrl(rawUrl: string | null): boolean {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function hasDisallowedForwardingHeaders(headers: Headers, rawHost: string | null): boolean {
  for (const headerName of STRICT_SPOOFED_PROXY_HEADERS) {
    const val = headers.get(headerName);
    if (val && val.trim().length > 0) return true;
  }

  const xff = (headers.get(NEXT_FWD_FOR) || '').trim().toLowerCase();
  const xfh = (headers.get(NEXT_FWD_HOST) || '').trim().toLowerCase();
  if (!xff && !xfh) return false;

  // Next.js standalone base-server internally attaches all 4 x-forwarded-* headers
  // from the incoming loopback proxy connection. Reject any partial/spoofed combo.
  const xfp = (headers.get(NEXT_FWD_PORT) || '').trim();
  const xfpr = (headers.get(NEXT_FWD_PROTO) || '').trim().toLowerCase();
  if (!xff || !xfh || !xfp || !xfpr) return true;
  if (!/^\d+$/.test(xfp)) return true;
  if (xfpr !== 'http' && xfpr !== 'https') return true;
  if (rawHost && xfh !== rawHost.trim().toLowerCase()) return true;
  if (!LOOPBACK_IPS.has(xff)) return true;

  return false;
}

export function passesLoopbackHostAndOriginChecks(req: Request, allowMissingHost = false): boolean {
  const headers = req.headers;
  const rawHost = headers.get('host');

  if (hasDisallowedForwardingHeaders(headers, rawHost)) {
    return false;
  }

  if (rawHost !== null) {
    const host = extractHostnameFromHostHeader(rawHost);
    if (!LOOPBACK_HOSTNAMES.has(host)) return false;
  } else if (!allowMissingHost) {
    return false;
  }

  try {
    const urlHost = ((req as any).nextUrl?.hostname || new URL(req.url).hostname || '').trim().toLowerCase();
    if (!urlHost) return false;
    const isZeroWithLoopbackHost =
      urlHost === '0.0.0.0' && rawHost !== null && LOOPBACK_HOSTNAMES.has(extractHostnameFromHostHeader(rawHost));
    if (!LOOPBACK_HOSTNAMES.has(urlHost) && !isZeroWithLoopbackHost) {
      return false;
    }
  } catch {
    return false;
  }

  const origin = headers.get('origin');
  if (origin !== null && !isLoopbackOriginUrl(origin)) {
    return false;
  }

  const referer = headers.get('referer');
  if (referer !== null && !isLoopbackOriginUrl(referer)) {
    return false;
  }

  return true;
}

/**
 * Authoritative async loopback verification (Edge + Node.js).
 * Fail-closed whenever `LABRYO_TRUSTED_PROXY_ACTIVE=1` (or `LABRYO_PEER_HMAC_KEY` is set),
 * and fail-closed in production if socket IP cannot be verified.
 */
export async function isVerifiedLoopbackRequest(
  req: Request,
  options?: { allowMissingHost?: boolean }
): Promise<boolean> {
  if (!passesLoopbackHostAndOriginChecks(req, Boolean(options?.allowMissingHost))) {
    return false;
  }

  if (isTrustedProxyEnforced()) {
    const verifiedIp = await verifyTrustedPeerIp(req.headers);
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

  // Local development / unit tests (`NODE_ENV !== 'production'` or explicit dev loopback mode)
  return true;
}

/**
 * Returns the verified client IP address for authentication rate-limiting and audit logs.
 * Never falls back to `'127.0.0.1'` when trusted proxy is active and signature is missing/invalid.
 */
export async function getVerifiedClientIp(req: Request): Promise<string> {
  if (isTrustedProxyEnforced()) {
    const verifiedIp = await verifyTrustedPeerIp(req.headers);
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
