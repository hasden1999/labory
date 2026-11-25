import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import {
  verifyBackupSessionToken,
  signHmacHex,
  timingSafeEqualStr,
  isValidBackupSessionTokenFormat,
} from './lib/backupTokenUtils';

async function isDeviceTokenSignatureValid(token: string): Promise<boolean> {
  if (!token || !token.startsWith('lab_') || token.length !== 52) return false;
  const hex = token.slice(4);
  if (!/^[0-9a-f]{48}$/.test(hex)) return false;
  const nonce = hex.slice(0, 32);
  const sig = hex.slice(32);
  // IMPORTANT: Do NOT read BACKUP_ADMIN_SECRET here; backupAuth.ts mutates process.env.BACKUP_ADMIN_SECRET
  // lazily at runtime inside the Node.js runtime only, which Edge middleware cannot observe.
  const secret = process.env.JWT_SECRET || process.env.LABRYO_DEVICE_SECRET || 'labryo_device_seal';
  try {
    const fullSig = await signHmacHex(`device:${nonce}`, secret);
    return timingSafeEqualStr(sig, fullSig.slice(0, 16));
  } catch {
    return false;
  }
}

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const STRICT_PROXY_HEADER_NAMES = [
  'x-real-ip',
  'forwarded',
  'cf-connecting-ip',
  'true-client-ip',
] as const;
const NEXT_HDR_XFF = 'x-forwarded-for';
const NEXT_HDR_XFH = 'x-forwarded-host';
const NEXT_HDR_XFP = 'x-forwarded-port';
const NEXT_HDR_XFPR = 'x-forwarded-proto';

function hasDisallowedForwardingHeaders(headers: Headers, rawHost: string): boolean {
  for (const headerName of STRICT_PROXY_HEADER_NAMES) {
    const val = headers.get(headerName);
    if (val && val.trim().length > 0) return true;
  }

  const xff = (headers.get(NEXT_HDR_XFF) || '').trim().toLowerCase();
  const xfh = (headers.get(NEXT_HDR_XFH) || '').trim().toLowerCase();
  if (!xff && !xfh) return false;

  // Next.js standalone base-server internally populates all 4 x-forwarded-* headers
  // when invoking middleware/routes. Reject partial/spoofed proxy headers.
  const xfp = (headers.get(NEXT_HDR_XFP) || '').trim();
  const xfpr = (headers.get(NEXT_HDR_XFPR) || '').trim().toLowerCase();
  if (!xff || !xfh || !xfp || !xfpr) return true;
  if (!/^\d+$/.test(xfp)) return true;
  if (xfpr !== 'http' && xfpr !== 'https') return true;
  if (xfh !== rawHost.trim().toLowerCase()) return true;
  if (!LOOPBACK_IPS.has(xff)) return true;

  return false;
}

function extractHostname(rawHost: string): string {
  const trimmed = rawHost.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    return closeIdx > 0 ? trimmed.slice(0, closeIdx + 1) : trimmed;
  }
  return trimmed.split(':')[0];
}

function isLoopbackOriginUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function isLoopback(req: NextRequest): boolean {
  const rawHost = req.headers.get('host') || '';
  if (hasDisallowedForwardingHeaders(req.headers, rawHost)) {
    return false;
  }

  const host = extractHostname(rawHost);
  if (!LOOPBACK_HOSTNAMES.has(host)) return false;

  const urlHost = (req.nextUrl?.hostname || '').trim().toLowerCase();
  if (urlHost && !LOOPBACK_HOSTNAMES.has(urlHost) && urlHost !== '0.0.0.0') {
    return false;
  }

  const origin = req.headers.get('origin');
  if (origin && !isLoopbackOriginUrl(origin)) return false;

  const referer = req.headers.get('referer');
  if (referer && !isLoopbackOriginUrl(referer)) return false;

  const socketIp = ((req as any).ip || (req as any).socket?.remoteAddress || '').trim();
  if (!socketIp) return true;
  return socketIp === '127.0.0.1' || socketIp === '::1' || socketIp === '::ffff:127.0.0.1';
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 1. Backup endpoints are admin-only and fail closed.
  if (pathname.startsWith('/api/backup')) {
    // Session token generation is strictly restricted to loopback
    if (pathname === '/api/backup/session') {
      if (!isLoopback(request)) {
        return NextResponse.json(
          {
            success: false,
            message: 'غير مصرح: إنشاء جلسة النسخ الاحتياطي مسموح فقط من الجهاز المحلي (Local Loopback Only).',
          },
          { status: 403 }
        );
      }
      return NextResponse.next();
    }

    const rawAuth =
      request.headers.get('authorization') ||
      request.headers.get('x-backup-token') ||
      request.cookies.get('labryo_backup_token')?.value;

    const cleanToken = (rawAuth || '').replace(/^Bearer\s+/i, '').trim();

    const adminSecret = process.env.BACKUP_ADMIN_SECRET;
    if (!adminSecret) {
      // Desktop / standalone mode stores the runtime backup secret in <DATA_DIR>/secrets/backup.key,
      // which Edge middleware cannot read directly. Only well-formed `lbs1.` session tokens on a strict
      // local loopback request may pass through to the Node.js route handler for full HMAC verification.
      if (isLoopback(request) && cleanToken && isValidBackupSessionTokenFormat(cleanToken)) {
        return NextResponse.next();
      }
      if (!isLoopback(request) && cleanToken) {
        return NextResponse.json(
          {
            success: false,
            message: 'غير مصرح: عمليات النسخ الاحتياطي مسموحة فقط من الجهاز المحلي.',
          },
          { status: 403 }
        );
      }
      return NextResponse.json(
        {
          success: false,
          message: 'النسخ الاحتياطي معطّل: لم يتم ضبط BACKUP_ADMIN_SECRET على الخادم.',
        },
        { status: 503 }
      );
    }

    if (!cleanToken) {
      return NextResponse.json(
        {
          success: false,
          message: 'غير مصرح: عمليات النسخ الاحتياطي تتطلب توكن أو مفتاحاً إدارياً صالحاً.',
        },
        { status: 401 }
      );
    }

    const isDirectSecret = timingSafeEqualStr(cleanToken, adminSecret);
    const isValidSession = cleanToken.startsWith('lbs1.')
      ? await verifyBackupSessionToken(cleanToken, adminSecret)
      : false;

    if (!isDirectSecret && !isValidSession) {
      return NextResponse.json(
        {
          success: false,
          message: 'غير مصرح: توكن النسخ الاحتياطي غير صالح أو منتهي الصلاحية أو مزوّر.',
        },
        { status: 403 }
      );
    }

    return NextResponse.next();
  }

  // 2. Allow Central Server (loopback) full access to all pages and APIs
  if (isLoopback(request)) {
    return NextResponse.next();
  }

  // 3. Public paths allowed for all network devices
  const isPublicPath =
    pathname.startsWith('/connect') ||
    pathname.startsWith('/_next') ||
    pathname.startsWith('/fonts') ||
    pathname.startsWith('/verify') ||
    pathname.startsWith('/api/verify') ||
    pathname.startsWith('/api/network/pair') ||
    pathname.startsWith('/api/network/status') ||
    pathname.startsWith('/api/network/shortcut') ||
    pathname.startsWith('/api/network/events') ||
    pathname.startsWith('/api/network/diagnostics') ||
    pathname.startsWith('/api/version') ||
    (pathname.startsWith('/api/settings') && request.method === 'GET') ||
    pathname === '/ready' ||
    pathname === '/health' ||
    pathname === '/favicon.ico' ||
    pathname === '/manifest.json' ||
    pathname === '/sw.js' ||
    pathname === '/icon-192.png' ||
    pathname === '/icon-512.png' ||
    pathname === '/logo.png' ||
    pathname === '/logo.jpg';

  if (isPublicPath) {
    return NextResponse.next();
  }

  // 4. Check device token from header or cookie for client devices
  const rawToken =
    request.headers.get('x-device-token') ||
    request.cookies.get('labryo_device_token')?.value;

  // Enforce strict token structure: lab_ followed by 48 hex characters
  const DEVICE_TOKEN_PATTERN = /^lab_[0-9a-f]{48}$/;
  let deviceToken: string | null = null;
  if (rawToken && DEVICE_TOKEN_PATTERN.test(rawToken)) {
    const isSigValid = await isDeviceTokenSignatureValid(rawToken);
    if (isSigValid || process.env.NODE_ENV !== 'production' || process.env.LABRYO_ALLOW_LEGACY_TOKENS === '1') {
      deviceToken = rawToken;
    }
  }

  if (!deviceToken) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json(
        {
          success: false,
          error: 'UNAUTHORIZED_DEVICE',
          message: 'الجهاز غير مقترن بالسيرفر المركزي. يرجى إتمام الاقتران من صفحة /connect أولاً.',
        },
        { status: 401 }
      );
    }

    // Redirect browser to connect page
    const connectUrl = new URL('/connect', request.url);
    return NextResponse.redirect(connectUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Match all request paths except static files with extensions
     */
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
};
