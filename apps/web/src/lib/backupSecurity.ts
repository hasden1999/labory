import { NextResponse } from 'next/server';
import { getOrCreateBackupSecret, verifyBackupSessionTokenSync } from './backupAuth';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1', 'localhost']);
const STRICT_PROXY_HEADERS = [
  'x-real-ip',
  'forwarded',
  'cf-connecting-ip',
  'true-client-ip',
] as const;
const NEXT_HDR_XFF = 'x-forwarded-for';
const NEXT_HDR_XFH = 'x-forwarded-host';
const NEXT_HDR_XFP = 'x-forwarded-port';
const NEXT_HDR_XFPR = 'x-forwarded-proto';

function hasDisallowedForwardingHeaders(headers: Headers, rawHost: string | null): boolean {
  for (const headerName of STRICT_PROXY_HEADERS) {
    const val = headers.get(headerName);
    if (val && val.trim().length > 0) return true;
  }
  const xff = (headers.get(NEXT_HDR_XFF) || '').trim().toLowerCase();
  const xfh = (headers.get(NEXT_HDR_XFH) || '').trim().toLowerCase();
  if (!xff && !xfh) return false;

  const xfp = (headers.get(NEXT_HDR_XFP) || '').trim();
  const xfpr = (headers.get(NEXT_HDR_XFPR) || '').trim().toLowerCase();
  if (!xff || !xfh || !xfp || !xfpr) return true;
  if (!/^\d+$/.test(xfp)) return true;
  if (xfpr !== 'http' && xfpr !== 'https') return true;
  if (xfh !== (rawHost || '').trim().toLowerCase()) return true;
  if (!LOOPBACK_IPS.has(xff)) return true;
  return false;
}

function extractHostname(rawHost: string | null): string | null {
  const trimmed = (rawHost || '').trim();
  if (!trimmed) return null;
  if (trimmed === '::1') return '::1';
  try {
    return new URL(`http://${trimmed}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function extractOriginHostname(rawUrl: string | null): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function extractCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) {
      return decodeURIComponent(rest.join('='));
    }
  }
  return null;
}

/**
 * Enforces strict loopback-only network posture on backup routes without
 * trusting any reverse-proxy or forwarding headers.
 */
export function isStrictLoopbackAccessRequest(request: Request): boolean {
  const rawHost = request.headers.get('host');
  if (hasDisallowedForwardingHeaders(request.headers, rawHost)) {
    return false;
  }

  const host = extractHostname(rawHost);
  if (!host || !LOOPBACK_HOSTS.has(host)) {
    return false;
  }

  try {
    const urlHost = new URL(request.url).hostname.toLowerCase();
    // Standalone Next binds HOSTNAME=0.0.0.0 internally; reject any explicit LAN/remote hostname.
    if (!urlHost || (!LOOPBACK_HOSTS.has(urlHost) && urlHost !== '0.0.0.0')) {
      return false;
    }
  } catch {
    return false;
  }

  const origin = request.headers.get('origin');
  if (origin !== null) {
    const originHost = extractOriginHostname(origin);
    if (!originHost || !LOOPBACK_HOSTS.has(originHost)) {
      return false;
    }
  }

  const referer = request.headers.get('referer');
  if (referer !== null) {
    const refererHost = extractOriginHostname(referer);
    if (!refererHost || !LOOPBACK_HOSTS.has(refererHost)) {
      return false;
    }
  }

  const socketIp = String((request as any).ip || (request as any).socket?.remoteAddress || '')
    .trim()
    .toLowerCase();
  if (socketIp && !LOOPBACK_IPS.has(socketIp)) {
    return false;
  }

  return true;
}

/**
 * Backup authorization guard.
 * SECURITY:
 * 1. An administrative secret (BACKUP_ADMIN_SECRET or persistent secret key) is mandatory for every backup operation.
 * 2. Proxy forwarding headers are strictly rejected; Host, URL, Origin, Referer and socket IP must be local loopback.
 * 3. Session tokens must pass cryptographic HMAC-SHA256 verification.
 */
export function isLocalLoopbackRequest(request: Request): boolean {
  const adminSecret = process.env.BACKUP_ADMIN_SECRET || getOrCreateBackupSecret();
  if (!adminSecret) return false;

  const rawAuth =
    request.headers.get('authorization') ||
    request.headers.get('x-backup-token') ||
    extractCookieValue(request.headers.get('cookie'), 'labryo_backup_token');

  if (!rawAuth) return false;

  const cleanToken = rawAuth.replace(/^Bearer\s+/i, '').trim();
  const authHeader =
    cleanToken && verifyBackupSessionTokenSync(cleanToken, adminSecret) ? adminSecret : rawAuth;

  if (authHeader !== `Bearer ${adminSecret}` && authHeader !== adminSecret) return false;

  return isStrictLoopbackAccessRequest(request);
}

export function forbiddenLoopbackResponse() {
  return NextResponse.json(
    {
      success: false,
      message: 'غير مصرح: الوصول لعمليات النسخ الاحتياطي مسموح فقط من هذا الجهاز المحلي (Local Loopback Only) بتصريح إداري صالح.',
    },
    { status: 403 }
  );
}
