import { NextResponse } from 'next/server';
import { getOrCreateBackupSecret, verifyBackupSessionTokenSync } from './backupAuth';
import { isVerifiedLoopbackRequestSync } from './trustedPeerIpNode';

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
 * Enforces strict fail-closed loopback-only network posture on backup routes.
 * When `LABRYO_TRUSTED_PROXY_ACTIVE=1`, requires cryptographically verified
 * `x-labryo-peer-*` HMAC signature from `trustedSocketProxy.js` with loopback peer IP.
 */
export function isStrictLoopbackAccessRequest(request: Request): boolean {
  return isVerifiedLoopbackRequestSync(request);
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
