import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import {
  verifyBackupSessionToken,
  signHmacHex,
  timingSafeEqualStr,
  isValidBackupSessionTokenFormat,
} from './lib/backupTokenUtils';
import {
  APP_RUNTIME_VERSION,
  APP_SCHEMA_VERSION,
  MIN_COMPATIBLE_WEB_VERSION,
  LABRYO_VERSION_HEADERS,
} from './lib/appVersion';
import {
  isVerifiedLoopbackRequest,
  isTrustedProxyEnforced,
  signTrustedPeerHeaders,
} from './lib/trustedPeerIp';

function withVersionHeaders(response: NextResponse): NextResponse {
  const version = (process.env.LABRYO_APP_VERSION || APP_RUNTIME_VERSION).trim();
  response.headers.set(LABRYO_VERSION_HEADERS.VERSION, version);
  response.headers.set(LABRYO_VERSION_HEADERS.SCHEMA_VERSION, APP_SCHEMA_VERSION);
  response.headers.set(LABRYO_VERSION_HEADERS.MIN_CLIENT_VERSION, MIN_COMPATIBLE_WEB_VERSION);
  // AUD-88: Baseline HTTP security headers across all responses
  if (!response.headers.has('X-Content-Type-Options')) {
    response.headers.set('X-Content-Type-Options', 'nosniff');
  }
  if (!response.headers.has('X-Frame-Options')) {
    response.headers.set('X-Frame-Options', 'SAMEORIGIN');
  }
  if (!response.headers.has('Referrer-Policy')) {
    response.headers.set('Referrer-Policy', 'no-referrer');
  }
  if (!response.headers.has('Permissions-Policy')) {
    response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  }
  return response;
}

function getEdgeDeviceTokenSecret(): string {
  // IMPORTANT: Do NOT read BACKUP_ADMIN_SECRET here; backupAuth.ts mutates process.env.BACKUP_ADMIN_SECRET
  // lazily at runtime inside the Node.js runtime only, which Edge middleware cannot observe.
  // Never fall back to a hardcoded static secret: if neither LABRYO_DEVICE_SECRET nor JWT_SECRET
  // is injected into Edge runtime, fail closed and reject non-loopback device tokens.
  return (process.env.LABRYO_DEVICE_SECRET || process.env.JWT_SECRET || '').trim();
}

async function isDeviceTokenSignatureValid(token: string, secret: string): Promise<boolean> {
  if (!secret || !token || !token.startsWith('lab_') || token.length !== 52) return false;
  const hex = token.slice(4);
  if (!/^[0-9a-f]{48}$/.test(hex)) return false;
  const nonce = hex.slice(0, 32);
  const sig = hex.slice(32);
  try {
    const fullSig = await signHmacHex(`device:${nonce}`, secret);
    return timingSafeEqualStr(sig, fullSig.slice(0, 16));
  } catch {
    return false;
  }
}

const DEVICE_STATUS_CACHE_TTL_MS = 30_000;
const DEVICE_STATUS_CACHE_MAX_SIZE = 500;
const deviceStatusCache = new Map<string, { active: boolean; expiresAt: number }>();

async function verifyDeviceTokenActiveViaLoopback(
  token: string,
  request: NextRequest,
  secret: string
): Promise<boolean> {
  const now = Date.now();
  const cached = deviceStatusCache.get(token);
  if (cached && now < cached.expiresAt) {
    return cached.active;
  }

  const rawPort =
    process.env.LABRYO_INTERNAL_PORT ||
    process.env.LABRYO_PUBLIC_PORT ||
    request.nextUrl.port ||
    process.env.PORT ||
    '8080';
  const port = /^\d{1,5}$/.test(rawPort) ? rawPort : '8080';
  const probeUrl = `http://127.0.0.1:${port}/api/network/devices?checkToken=${encodeURIComponent(token)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1500);

  try {
    const proof = await signHmacHex(`check:${token}`, secret);
    const probeHeaders: Record<string, string> = {
      'x-labryo-internal-check': proof,
    };
    if (isTrustedProxyEnforced()) {
      const signedPeer = await signTrustedPeerHeaders('127.0.0.1');
      if (signedPeer) {
        Object.assign(probeHeaders, signedPeer);
      }
    }
    const res = await fetch(probeUrl, {
      method: 'GET',
      headers: probeHeaders,
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      return false;
    }
    const payload = (await res.json()) as { active?: boolean };
    const active = payload?.active === true;
    if (deviceStatusCache.size >= DEVICE_STATUS_CACHE_MAX_SIZE) {
      deviceStatusCache.clear();
    }
    deviceStatusCache.set(token, {
      active,
      expiresAt: now + DEVICE_STATUS_CACHE_TTL_MS,
    });
    return active;
  } catch {
    // Fail closed if live device revocation status cannot be confirmed
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

const SAFE_HOST_HEADER_PATTERN = /^(?:[a-zA-Z0-9._-]+|\[[0-9a-fA-F:]+\])(?::(\d{1,5}))?$/;

function buildPublicRedirectUrl(request: NextRequest, targetPath: string): URL {
  const rawHost = (request.headers.get('host') || '').trim();
  const hostMatch = rawHost ? SAFE_HOST_HEADER_PATTERN.exec(rawHost) : null;
  if (hostMatch) {
    const portStr = hostMatch[1];
    const portNum = portStr ? Number(portStr) : null;
    if (portNum === null || (Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535)) {
      const proto = request.nextUrl.protocol === 'https:' ? 'https:' : 'http:';
      try {
        return new URL(targetPath, `${proto}//${rawHost}`);
      } catch {
        // Fall through to request.url fallback
      }
    }
  }
  return new URL(targetPath, request.url);
}

async function isLoopback(req: NextRequest): Promise<boolean> {
  return isVerifiedLoopbackRequest(req);
}

export async function middleware(request: NextRequest) {
  return withVersionHeaders(await handleMiddlewareRequest(request));
}

async function handleMiddlewareRequest(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  const loopback = await isLoopback(request);

  // 1. Backup endpoints are admin-only and fail closed.
  if (pathname.startsWith('/api/backup')) {
    // Session token generation is strictly restricted to loopback
    if (pathname === '/api/backup/session') {
      if (!loopback) {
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
      if (loopback && cleanToken && isValidBackupSessionTokenFormat(cleanToken)) {
        return NextResponse.next();
      }
      if (!loopback && cleanToken) {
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

  // Invalidate live device revocation cache immediately on device management mutations
  if (pathname === '/api/network/devices' && request.method === 'POST') {
    deviceStatusCache.clear();
  }

  // 2. Allow Central Server (verified loopback) full access to all pages and APIs
  if (loopback) {
    return NextResponse.next();
  }

  // 3. Public paths allowed for all network devices (AUD-46: /api/settings and /api/network/diagnostics removed)
  const isPublicPath =
    pathname.startsWith('/connect') ||
    pathname.startsWith('/_next') ||
    pathname.startsWith('/fonts') ||
    pathname.startsWith('/verify') ||
    pathname.startsWith('/api/verify') ||
    pathname.startsWith('/api/public/branding') ||
    pathname.startsWith('/api/network/pair') ||
    pathname.startsWith('/api/network/status') ||
    pathname.startsWith('/api/network/shortcut') ||
    pathname.startsWith('/api/version') ||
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

  // 4. Check device token from header or cookie (or query param for SSE events) for client devices
  const rawToken =
    request.headers.get('x-device-token') ||
    request.cookies.get('labryo_device_token')?.value ||
    (pathname.startsWith('/api/network/events') ? request.nextUrl.searchParams.get('token') : null);

  // Enforce strict token structure: lab_ followed by 48 hex characters, HMAC signature, and live non-revoked status
  const DEVICE_TOKEN_PATTERN = /^lab_[0-9a-f]{48}$/;
  const edgeSecret = getEdgeDeviceTokenSecret();
  let deviceToken: string | null = null;
  if (rawToken && edgeSecret && DEVICE_TOKEN_PATTERN.test(rawToken)) {
    const isSigValid = await isDeviceTokenSignatureValid(rawToken, edgeSecret);
    if (isSigValid) {
      const isActive = await verifyDeviceTokenActiveViaLoopback(rawToken, request, edgeSecret);
      if (isActive) {
        deviceToken = rawToken;
      }
    }
  }

  if (!deviceToken) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json(
        {
          success: false,
          error: 'UNAUTHORIZED_DEVICE',
          message: 'الجهاز غير مقترن أو تم إلغاء/حظر صلاحيته من السيرفر المركزي. يرجى إتمام الاقتران من صفحة /connect أولاً.',
        },
        { status: 401 }
      );
    }

    // Redirect browser to connect page using the client-facing Host header (never the internal proxy loopback port)
    const connectUrl = buildPublicRedirectUrl(request, '/connect');
    const redirectRes = NextResponse.redirect(connectUrl);
    if (request.cookies.get('labryo_device_token')?.value) {
      redirectRes.cookies.delete('labryo_device_token');
    }
    return redirectRes;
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
