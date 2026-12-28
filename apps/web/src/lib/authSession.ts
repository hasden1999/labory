import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { withSqliteRetry } from './sqliteLock';
import { ensureDbReady } from './repos/dbMode';
import { getLicenseStoreSql, getSettingsSql } from './repos/settingsLicenseRepo';
import { isStrictLoopbackAccessRequest } from './backupSecurity';
import { getVerifiedClientIpSync, isVerifiedLoopbackRequestSync } from './trustedPeerIpNode';
import { getDeviceTokenSecret, isDeviceTokenActive } from './networkDeviceManager';
import { getMachineHWID, verifyLicenseKey, verifyLicenseTamperSeal } from './licensing';

// Module-shared WeakSet for in-process internal server calls (e.g. Puppeteer PDF/Image renderer
// invoking GET /api/samples/[id]/print directly without going over HTTP). Impossible to forge over HTTP.
const INTERNAL_AUTH_REQ_SYM = Symbol.for('labryo.internalAuthorizedRequests');
function getInternalAuthRequestSet(): WeakSet<Request> {
  const g = globalThis as unknown as Record<symbol, WeakSet<Request> | undefined>;
  if (!g[INTERNAL_AUTH_REQ_SYM]) {
    g[INTERNAL_AUTH_REQ_SYM] = new WeakSet<Request>();
  }
  return g[INTERNAL_AUTH_REQ_SYM]!;
}

export function markInternalAuthorizedRequest(request: Request): Request {
  getInternalAuthRequestSet().add(request);
  return request;
}

export function isInternalAuthorizedRequest(request: Request): boolean {
  return getInternalAuthRequestSet().has(request);
}

declare const __non_webpack_require__: any;

export type StaffRole = 'OWNER' | 'PATHOLOGIST' | 'TECHNICIAN' | 'RECEPTION' | 'ACCOUNTANT';
export type AuthMode = 'SINGLE_USER' | 'MULTI_USER';

export interface SessionUser {
  id: string;
  name: string;
  username: string;
  role: StaffRole;
  sessionId: string;
  isAdmin?: boolean;
  virtual?: boolean;
}

export type RequireRoleResult =
  | {
      ok: true;
      user: SessionUser;
      authMode: AuthMode;
      via: 'SESSION' | 'LOOPBACK_SINGLE_USER' | 'LAN_DEVICE_SINGLE_USER';
    }
  | {
      ok: false;
      status: 401 | 403;
      response: NextResponse;
    };

export interface RequireRoleOptions {
  /**
   * When true, non-loopback requests in SINGLE_USER mode are rejected unless they carry
   * a real OWNER session (used for /api/staff mutations and /api/backup/session).
   */
  sensitiveAdmin?: boolean;
  /**
   * When true, active paired LAN VIEWER devices are permitted on read-only / heartbeat
   * endpoints in SINGLE_USER mode (still strictly blocked in MULTI_USER without session).
   */
  allowViewerDevice?: boolean;
}

export const SESSION_COOKIE_NAME = 'labryo_session';
export const SESSION_TTL_HOURS = 12;
export const SESSION_TTL_MS = SESSION_TTL_HOURS * 60 * 60 * 1000;
const SESSION_PRUNE_AFTER_DAYS = 7;
const SESSION_TOUCH_INTERVAL_MS = 60_000;

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

const LOGIN_RATE_LIMIT_MAX_ATTEMPTS = 8;
const LOGIN_RATE_LIMIT_IP_MAX_ATTEMPTS = 30;
const LOGIN_PIN_RATE_LIMIT_MAX_ATTEMPTS = 5;
const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_PIN_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const LOGIN_RATE_LIMIT_MAX_KEYS = 5000;
export const LOGIN_LOCKOUT_KV_PREFIX = 'auth:lockout:';

export const STAFF_PIN_KV_PREFIX = 'staff:pin:';

const ROLE_WEIGHT: Record<StaffRole, number> = {
  OWNER: 100,
  PATHOLOGIST: 80,
  TECHNICIAN: 60,
  ACCOUNTANT: 50,
  RECEPTION: 40,
};

const ROLE_PERMISSIONS: Record<StaffRole, string[]> = {
  OWNER: [
    'staff:manage',
    'audit:read',
    'backup:manage',
    'settings:manage',
    'catalog:manage',
    'devices:manage',
    'financials:view',
    'financials:manage',
    'patients:manage',
    'samples:create',
    'results:enter',
    'results:verify',
    'whatsapp:send',
  ],
  PATHOLOGIST: [
    'patients:manage',
    'samples:create',
    'results:enter',
    'results:verify',
    'whatsapp:send',
  ],
  TECHNICIAN: [
    'patients:view',
    'samples:view',
    'results:enter',
    'devices:view',
    'whatsapp:send',
  ],
  RECEPTION: [
    'patients:manage',
    'samples:create',
    'whatsapp:send',
  ],
  ACCOUNTANT: [
    'financials:view',
    'financials:manage',
    'patients:view',
  ],
};

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1', 'localhost']);
const PROXY_HEADER_NAMES = [
  'x-real-ip',
  'forwarded',
  'cf-connecting-ip',
  'true-client-ip',
  'x-forwarded-for',
  'x-forwarded-host',
] as const;

export function normalizeStaffRole(rawRole: unknown): StaffRole {
  const upper = String(rawRole || '')
    .trim()
    .toUpperCase();
  switch (upper) {
    case 'OWNER':
    case 'ADMIN':
    case 'SUPER_ADMIN':
    case 'MANAGER':
      return 'OWNER';
    case 'PATHOLOGIST':
    case 'DOCTOR':
    case 'SUPERVISOR':
      return 'PATHOLOGIST';
    case 'TECHNICIAN':
    case 'TECH':
    case 'LAB_TECH':
    case 'OPERATOR':
      return 'TECHNICIAN';
    case 'RECEPTION':
    case 'RECEPTIONIST':
    case 'FRONT_DESK':
      return 'RECEPTION';
    case 'ACCOUNTANT':
    case 'FINANCE':
    case 'CASHIER':
      return 'ACCOUNTANT';
    default:
      return 'TECHNICIAN';
  }
}

export function isRoleDowngrade(previousRole: unknown, nextRole: unknown): boolean {
  const prev = normalizeStaffRole(previousRole);
  const next = normalizeStaffRole(nextRole);
  return ROLE_WEIGHT[next] < ROLE_WEIGHT[prev];
}

export function getPermissionsForRole(role: StaffRole): string[] {
  return [...(ROLE_PERMISSIONS[role] || ROLE_PERMISSIONS.TECHNICIAN)];
}

export function isValidPinFormat(pin: unknown): pin is string {
  return typeof pin === 'string' && /^\d{4,6}$/.test(pin.trim());
}

export function isHashedPassword(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64,128}$/i.test(trimmed)) {
    return true;
  }
  if (/^\$2[aby]\$\d{2}\$.{53}$/.test(trimmed)) {
    return true;
  }
  return false;
}

function scryptAsync(plain: string, salt: string, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      plain,
      salt,
      keylen,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P },
      (err, derivedKey) => {
        if (err) reject(err);
        else resolve(derivedKey);
      }
    );
  });
}

/**
 * Hashes a password or PIN with Node built-in scrypt + 16-byte random salt.
 * Output format: `scrypt$<32-hex-salt>$<128-hex-derived-key>`.
 */
export function hashPassword(plain: string): string {
  if (typeof plain !== 'string' || plain.length === 0) {
    throw new Error('كلمة المرور أو رمز PIN مطلوب');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto
    .scryptSync(plain, salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P })
    .toString('hex');
  return `scrypt$${salt}$${derived}`;
}

/**
 * Non-blocking async scrypt password/PIN hashing (AUD-89) for HTTP request paths.
 */
export async function hashPasswordAsync(plain: string): Promise<string> {
  if (typeof plain !== 'string' || plain.length === 0) {
    throw new Error('كلمة المرور أو رمز PIN مطلوب');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(plain, salt, SCRYPT_KEYLEN)).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function timingSafeEqualHex(hexA: string, hexB: string): boolean {
  if (hexA.length !== hexB.length || hexA.length === 0 || hexA.length % 2 !== 0) {
    return false;
  }
  try {
    const bufA = Buffer.from(hexA, 'hex');
    const bufB = Buffer.from(hexB, 'hex');
    if (bufA.length !== bufB.length || bufA.length === 0) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

function timingSafeEqualUtf8(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  try {
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

function loadOptionalBcryptJs(): { compare: (s: string, hash: string) => Promise<boolean> } | null {
  try {
    const req = typeof __non_webpack_require__ !== 'undefined' ? __non_webpack_require__ : eval('require');
    const mod = req('bcryptjs');
    if (mod && typeof mod.compare === 'function') {
      return mod;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Timing-safe password / PIN verification.
 * Supports `scrypt$<salt>$<hash>` natively and transparently verifies legacy `$2a$`/`$2b$`/`$2y$`
 * bcrypt hashes when `bcryptjs` is available in node_modules (marking `needsRehash: true`).
 * Never accepts raw plaintext stored passwords.
 */
export async function verifyPassword(
  plain: string,
  storedHash: string | null | undefined
): Promise<{ valid: boolean; needsRehash: boolean }> {
  if (typeof plain !== 'string' || plain.length === 0) {
    return { valid: false, needsRehash: false };
  }
  if (typeof storedHash !== 'string' || storedHash.trim().length === 0) {
    return { valid: false, needsRehash: false };
  }

  const trimmed = storedHash.trim();

  if (trimmed.startsWith('scrypt$')) {
    const parts = trimmed.split('$');
    if (parts.length !== 3) return { valid: false, needsRehash: false };
    const [, salt, expectedHex] = parts;
    if (!salt || !expectedHex || !/^[0-9a-f]+$/i.test(expectedHex) || expectedHex.length % 2 !== 0) {
      return { valid: false, needsRehash: false };
    }
    try {
      const keyLen = expectedHex.length / 2;
      const actualHex = (await scryptAsync(plain, salt, keyLen)).toString('hex');
      const valid = timingSafeEqualHex(actualHex, expectedHex.toLowerCase());
      return { valid, needsRehash: false };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }

  if (/^\$2[aby]\$\d{2}\$/.test(trimmed)) {
    const bcrypt = loadOptionalBcryptJs();
    if (!bcrypt) {
      return { valid: false, needsRehash: false };
    }
    try {
      const valid = Boolean(await bcrypt.compare(plain, trimmed));
      return { valid, needsRehash: valid };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }

  // Never trust or match unhashed plaintext values in passwordHash.
  return { valid: false, needsRehash: false };
}

/**
 * Resolves the HMAC signing secret for `labryo_session` cookies:
 * 1. `process.env.JWT_SECRET`
 * 2. `process.env.LABRYO_DEVICE_SECRET`
 * 3. Persistent `<DATA_DIR>/secrets/device_seal.key` (via `getDeviceTokenSecret()`)
 */
export function getSessionSigningSecret(): string {
  const jwtSecret = (process.env.JWT_SECRET || '').trim();
  if (jwtSecret) return jwtSecret;
  const deviceSecret = (process.env.LABRYO_DEVICE_SECRET || '').trim();
  if (deviceSecret) return deviceSecret;
  return getDeviceTokenSecret();
}

export function signSessionId(sid: string): string {
  const sig = crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(`session:${sid}`)
    .digest('hex');
  return `ls1.${sid}.${sig}`;
}

export function verifySignedSessionToken(token: string | null | undefined): string | null {
  if (!token || typeof token !== 'string') return null;
  const clean = token.trim();
  if (!clean.startsWith('ls1.')) return null;
  const parts = clean.split('.');
  if (parts.length !== 3) return null;
  const [, sid, providedSig] = parts;
  if (!sid || !/^[0-9a-f]{32,128}$/i.test(sid)) return null;
  if (!providedSig || !/^[0-9a-f]{64}$/i.test(providedSig)) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(`session:${sid}`)
    .digest('hex');

  return timingSafeEqualUtf8(providedSig.toLowerCase(), expectedSig.toLowerCase()) ? sid : null;
}

export function extractCookieFromHeader(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      const rawVal = part.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return rawVal;
      }
    }
  }
  return null;
}

export function extractSignedSessionTokenFromRequest(request: Request): string | null {
  const cookieToken = extractCookieFromHeader(request.headers.get('cookie'), SESSION_COOKIE_NAME);
  if (cookieToken) return cookieToken;

  const authHeader = request.headers.get('authorization') || '';
  if (/^Bearer\s+/i.test(authHeader)) {
    const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (bearer.startsWith('ls1.')) {
      return bearer;
    }
  }
  return null;
}

export function extractSessionIdFromRequest(request: Request): string | null {
  const token = extractSignedSessionTokenFromRequest(request);
  return verifySignedSessionToken(token);
}

function isHttpsSessionRequest(request?: Request): boolean {
  if (process.env.LABRYO_COOKIE_SECURE === '1') return true;
  if (!request) return false;
  try {
    const xfProto = (request.headers.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
    if (xfProto === 'https') return true;
    if (typeof request.url === 'string' && request.url.trim().toLowerCase().startsWith('https://')) {
      return true;
    }
  } catch {}
  return false;
}

export function attachSessionCookie(response: NextResponse, signedToken: string, request?: Request): void {
  response.cookies.set(SESSION_COOKIE_NAME, signedToken, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL_HOURS * 60 * 60,
    secure: isHttpsSessionRequest(request),
  });
}

export function clearSessionCookie(response: NextResponse, request?: Request): void {
  response.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
    expires: new Date(0),
    secure: isHttpsSessionRequest(request),
  });
}

export function getClientIpForAuth(request: Request): string {
  return getVerifiedClientIpSync(request);
}

export function isRequestFromLoopback(request: Request): boolean {
  return isVerifiedLoopbackRequestSync(request, { allowMissingHost: true });
}

// ---------------------------------------------------------------------------
// Auth Mode & SQLite Session Registry
// ---------------------------------------------------------------------------

export async function getAuthModeSql(): Promise<AuthMode> {
  try {
    const settings = await getSettingsSql();
    const raw = String((settings as any)?.authMode || '')
      .trim()
      .toUpperCase();
    return raw === 'MULTI_USER' ? 'MULTI_USER' : 'SINGLE_USER';
  } catch {
    return 'SINGLE_USER';
  }
}

export async function createSessionSql(params: {
  userId: string;
  userName: string;
  role: StaffRole;
  ipAddress?: string | null;
  userAgent?: string | null;
}): Promise<{ sessionId: string; signedToken: string; expiresAt: Date }> {
  const client = await ensureDbReady();
  const sessionId = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

  await withSqliteRetry(
    () =>
      client.session.create({
        data: {
          id: sessionId,
          userId: params.userId,
          userName: params.userName,
          role: params.role,
          ipAddress: params.ipAddress ?? null,
          userAgent: params.userAgent ?? null,
          createdAt: now,
          lastSeenAt: now,
          expiresAt,
        },
      }),
    'auth-session-create'
  );

  // Best-effort prune of old expired sessions
  const pruneBefore = new Date(now.getTime() - SESSION_PRUNE_AFTER_DAYS * 24 * 60 * 60 * 1000);
  void client.session
    .deleteMany({
      where: { expiresAt: { lt: pruneBefore } },
    })
    .catch(() => {});

  return {
    sessionId,
    signedToken: signSessionId(sessionId),
    expiresAt,
  };
}

export async function revokeSessionByIdSql(sessionId: string): Promise<boolean> {
  if (!sessionId) return false;
  const client = await ensureDbReady();
  const res = await withSqliteRetry(
    () =>
      client.session.updateMany({
        where: { id: sessionId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    'auth-session-revoke'
  );
  return res.count > 0;
}

export async function revokeAllSessionsForUserSql(
  userId: string,
  txClient?: { session: { updateMany: (args: any) => Promise<{ count: number }> } }
): Promise<number> {
  if (!userId) return 0;
  if (txClient) {
    const res = await txClient.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return res.count;
  }
  const client = await ensureDbReady();
  const res = await withSqliteRetry(
    () =>
      client.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    'auth-session-revoke-all'
  );
  return res.count;
}

export async function getCurrentSessionUser(request: Request): Promise<SessionUser | null> {
  const sid = extractSessionIdFromRequest(request);
  if (!sid) return null;

  try {
    const client = await ensureDbReady();
    const session = await withSqliteRetry(
      () => client.session.findUnique({ where: { id: sid } }),
      'auth-session-lookup'
    );

    const now = Date.now();
    if (!session || session.revokedAt !== null || session.expiresAt.getTime() <= now) {
      return null;
    }

    const staff = await withSqliteRetry(
      () =>
        client.staff.findUnique({
          where: { id: session.userId },
          select: {
            id: true,
            name: true,
            username: true,
            role: true,
            active: true,
          },
        }),
      'auth-staff-lookup'
    );

    if (!staff || staff.active !== true) {
      return null;
    }

    // Best-effort throttled lastSeenAt touch
    if (!session.lastSeenAt || now - session.lastSeenAt.getTime() >= SESSION_TOUCH_INTERVAL_MS) {
      void client.session
        .update({
          where: { id: sid },
          data: { lastSeenAt: new Date(now) },
        })
        .catch(() => {});
    }

    const normalizedRole = normalizeStaffRole(staff.role);
    return {
      id: staff.id,
      name: staff.name,
      username: staff.username,
      role: normalizedRole,
      sessionId: session.id,
      isAdmin: normalizedRole === 'OWNER',
    };
  } catch {
    return null;
  }
}

export function mapPairedDeviceRoleToStaffRole(deviceRole: string): StaffRole | null {
  switch (String(deviceRole || '').trim().toUpperCase()) {
    case 'ADMIN':
    case 'OWNER':
      return 'OWNER';
    case 'PATHOLOGIST':
      return 'PATHOLOGIST';
    case 'OPERATOR':
    case 'TECHNICIAN':
      return 'TECHNICIAN';
    case 'RECEPTION':
      return 'RECEPTION';
    case 'ACCOUNTANT':
      return 'ACCOUNTANT';
    case 'VIEWER':
      return null;
    default:
      return null;
  }
}

export async function requireRole(
  request: Request,
  allowedRoles?: StaffRole[],
  options?: RequireRoleOptions
): Promise<RequireRoleResult> {
  const authMode = await getAuthModeSql();

  // In-process internal server-to-server requests (e.g. Puppeteer PDF/Image renderer invoking
  // GET /api/samples/[id]/print directly via WeakSet marker) are always trusted internal calls.
  if (isInternalAuthorizedRequest(request)) {
    return {
      ok: true,
      user: {
        id: 'internal_renderer',
        name: 'النظام الداخلي',
        username: 'internal_renderer',
        role: 'OWNER',
        sessionId: 'internal_renderer',
        isAdmin: true,
        virtual: true,
      },
      authMode,
      via: 'LOOPBACK_SINGLE_USER',
    };
  }

  const sessionUser = await getCurrentSessionUser(request);

  if (authMode === 'MULTI_USER') {
    if (!sessionUser) {
      return {
        ok: false,
        status: 401,
        response: NextResponse.json(
          {
            success: false,
            error: 'UNAUTHENTICATED',
            message: 'يرجى تسجيل الدخول للمتابعة',
          },
          { status: 401 }
        ),
      };
    }

    if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(sessionUser.role)) {
      return {
        ok: false,
        status: 403,
        response: NextResponse.json(
          {
            success: false,
            error: 'FORBIDDEN_ROLE',
            message: 'ليس لديك الصلاحية الكافية لتنفيذ هذه العملية',
          },
          { status: 403 }
        ),
      };
    }

    return {
      ok: true,
      user: sessionUser,
      authMode,
      via: 'SESSION',
    };
  }

  // SINGLE_USER mode
  if (sessionUser) {
    if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(sessionUser.role)) {
      return {
        ok: false,
        status: 403,
        response: NextResponse.json(
          {
            success: false,
            error: 'FORBIDDEN_ROLE',
            message: 'ليس لديك الصلاحية الكافية لتنفيذ هذه العملية',
          },
          { status: 403 }
        ),
      };
    }
    return {
      ok: true,
      user: sessionUser,
      authMode,
      via: 'SESSION',
    };
  }

  if (isRequestFromLoopback(request)) {
    const virtualOwner: SessionUser = {
      id: 'single_operator',
      name: 'المدير العام',
      username: 'owner',
      role: 'OWNER',
      sessionId: 'local_single_user',
      isAdmin: true,
      virtual: true,
    };
    if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes('OWNER')) {
      return {
        ok: false,
        status: 403,
        response: NextResponse.json(
          {
            success: false,
            error: 'FORBIDDEN_ROLE',
            message: 'ليس لديك الصلاحية الكافية لتنفيذ هذه العملية',
          },
          { status: 403 }
        ),
      };
    }
    return {
      ok: true,
      user: virtualOwner,
      authMode,
      via: 'LOOPBACK_SINGLE_USER',
    };
  }

  // Non-loopback request in SINGLE_USER mode without a staff session:
  // Paired LAN devices act according to their assigned device role (default: ADMIN = full permissions
  // unless restricted by the lab owner). Restricted devices are strictly blocked on sensitiveAdmin
  // routes and outside their assigned role. Host-only physical routes (backup, share-desktop, host NIC)
  // enforce strict loopback separately.
  const deviceToken =
    request.headers.get('x-device-token') ||
    extractCookieFromHeader(request.headers.get('cookie'), 'labryo_device_token');
  const deviceCheck = isDeviceTokenActive(deviceToken);

  if (deviceCheck.active && deviceCheck.device) {
    const isViewerDevice = String(deviceCheck.device.role || '').toUpperCase() === 'VIEWER';
    const mappedRole = mapPairedDeviceRoleToStaffRole(deviceCheck.device.role);
    const isAdminDevice = mappedRole === 'OWNER';

    if (options?.sensitiveAdmin && !isAdminDevice) {
      return {
        ok: false,
        status: 403,
        response: NextResponse.json(
          {
            success: false,
            error: 'FORBIDDEN_ADMIN_ONLY',
            message: 'صلاحية هذا الجهاز مقيّدة: هذه العملية الإدارية متاحة للجهاز الرئيسي أو للأجهزة ذات الصلاحية الكاملة فقط.',
          },
          { status: 403 }
        ),
      };
    }

    if (allowedRoles && allowedRoles.length > 0) {
      const allowedAsViewer = Boolean(options?.allowViewerDevice && isViewerDevice);
      if (!allowedAsViewer && (!mappedRole || !allowedRoles.includes(mappedRole))) {
        return {
          ok: false,
          status: 403,
          response: NextResponse.json(
            {
              success: false,
              error: 'FORBIDDEN_DEVICE_ROLE',
              message: 'صلاحية هذا الجهاز المقترن لا تسمح بهذه العملية.',
            },
            { status: 403 }
          ),
        };
      }
    }

    return {
      ok: true,
      user: {
        id: `device:${deviceCheck.device.id}`,
        name: deviceCheck.device.name,
        username: deviceCheck.device.name,
        role: mappedRole || 'RECEPTION',
        sessionId: `lan_device:${deviceCheck.device.id}`,
        isAdmin: isAdminDevice,
        virtual: true,
      },
      authMode,
      via: 'LAN_DEVICE_SINGLE_USER',
    };
  }

  if (options?.sensitiveAdmin) {
    return {
      ok: false,
      status: 401,
      response: NextResponse.json(
        {
          success: false,
          error: 'UNAUTHENTICATED',
          message: 'يرجى تسجيل الدخول بحساب مدير المختبر أو اقتران الجهاز بالشبكة المحلية أولاً.',
        },
        { status: 401 }
      ),
    };
  }

  return {
    ok: false,
    status: 401,
    response: NextResponse.json(
      {
        success: false,
        error: 'UNAUTHENTICATED',
        message: 'يرجى تسجيل الدخول أو اقتران الجهاز بالشبكة المحلية أولاً.',
      },
      { status: 401 }
    ),
  };
}

// ---------------------------------------------------------------------------
// Persistent SQLite (SystemKV) + In-Memory Brute-Force Login Rate Limiter (AUD-45 / AUD-89)
// ---------------------------------------------------------------------------

interface RateLimitStore {
  attempts: Map<string, number[]>;
  resetCutoffMs: number;
}

const gRateLimit = globalThis as unknown as { __labryoLoginRateLimit?: RateLimitStore };
if (!gRateLimit.__labryoLoginRateLimit) {
  gRateLimit.__labryoLoginRateLimit = {
    attempts: new Map(),
    resetCutoffMs: 0,
  };
}

function getRateLimitStore(): RateLimitStore {
  return gRateLimit.__labryoLoginRateLimit!;
}

function getRateLimitMap(): Map<string, number[]> {
  return getRateLimitStore().attempts;
}

function pruneTimestamps(
  list: number[] | undefined,
  now: number,
  windowMs = LOGIN_RATE_LIMIT_WINDOW_MS
): number[] {
  if (!list || list.length === 0) return [];
  const cutoff = Math.max(now - windowMs, getRateLimitStore().resetCutoffMs);
  return list.filter((ts) => Number.isFinite(ts) && ts > cutoff);
}

function normalizeRateLimitPart(raw: string | undefined, fallback: string): string {
  const clean = String(raw || fallback)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.:@-]/g, '_')
    .slice(0, 96);
  return clean || fallback;
}

function buildRateLimitKeys(
  ip: string,
  identifier?: string
): { userKey: string | null; ipKey: string; pinKey: string } {
  const cleanIp = normalizeRateLimitPart(ip, 'unknown');
  const trimmedId = (identifier || '').trim().toLowerCase();
  const isUserSpecific = Boolean(trimmedId && trimmedId !== '__pin__');
  const cleanUser = isUserSpecific ? normalizeRateLimitPart(trimmedId, '') : '';
  return {
    userKey: cleanUser ? `${LOGIN_LOCKOUT_KV_PREFIX}user:${cleanUser}` : null,
    ipKey: `${LOGIN_LOCKOUT_KV_PREFIX}ip:${cleanIp}`,
    pinKey: `${LOGIN_LOCKOUT_KV_PREFIX}pin:${cleanIp}`,
  };
}

async function readLockoutTimestampsSql(
  key: string,
  now: number,
  windowMs: number
): Promise<number[]> {
  const store = getRateLimitMap();
  const memHits = pruneTimestamps(store.get(key), now, windowMs);
  try {
    const client = await ensureDbReady();
    const row = await withSqliteRetry(
      () => client.systemKV.findUnique({ where: { key } }),
      'auth-lockout-read'
    );
    let dbHits: number[] = [];
    if (row?.valueJson) {
      const parsed = JSON.parse(row.valueJson);
      if (Array.isArray(parsed?.attempts)) {
        dbHits = pruneTimestamps(
          parsed.attempts.map((n: unknown) => Number(n)),
          now,
          windowMs
        );
      }
    }
    // Merge SQLite + memory so neither restarts nor fast concurrent bursts lose counts
    const merged = Array.from(new Set([...dbHits, ...memHits])).sort((a, b) => a - b);
    if (merged.length === 0) store.delete(key);
    else store.set(key, merged);
    return merged;
  } catch {
    return memHits;
  }
}

async function persistLockoutTimestampsSql(
  key: string,
  hits: number[],
  windowMs: number
): Promise<void> {
  const store = getRateLimitMap();
  if (store.size >= LOGIN_RATE_LIMIT_MAX_KEYS) {
    store.clear();
  }
  if (hits.length === 0) {
    store.delete(key);
  } else {
    store.set(key, hits);
  }

  try {
    const client = await ensureDbReady();
    if (hits.length === 0) {
      await withSqliteRetry(
        () => client.systemKV.deleteMany({ where: { key } }),
        'auth-lockout-delete'
      );
      return;
    }
    const payload = JSON.stringify({
      attempts: hits.slice(-100),
      windowMs,
      updatedAt: Date.now(),
    });
    await withSqliteRetry(
      () =>
        client.systemKV.upsert({
          where: { key },
          create: { key, valueJson: payload },
          update: { valueJson: payload },
        }),
      'auth-lockout-write'
    );
  } catch {
    // Keep in-memory enforcement active if SQLite is transiently unavailable
  }
}

export async function checkLoginRateLimitSql(
  ip: string,
  identifier?: string,
  options?: { isPin?: boolean }
): Promise<{
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
  reason?: 'USER' | 'IP' | 'PIN_RATE';
}> {
  const now = Date.now();
  const { userKey, ipKey, pinKey } = buildRateLimitKeys(ip, identifier);

  if (options?.isPin) {
    const pinHits = await readLockoutTimestampsSql(pinKey, now, LOGIN_PIN_RATE_LIMIT_WINDOW_MS);
    if (pinHits.length >= LOGIN_PIN_RATE_LIMIT_MAX_ATTEMPTS) {
      const oldest = pinHits[0];
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + LOGIN_PIN_RATE_LIMIT_WINDOW_MS - now) / 1000)
      );
      return { allowed: false, retryAfterSeconds, remaining: 0, reason: 'PIN_RATE' };
    }
  }

  if (userKey) {
    const userHits = await readLockoutTimestampsSql(userKey, now, LOGIN_RATE_LIMIT_WINDOW_MS);
    if (userHits.length >= LOGIN_RATE_LIMIT_MAX_ATTEMPTS) {
      const oldest = userHits[0];
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + LOGIN_RATE_LIMIT_WINDOW_MS - now) / 1000)
      );
      return { allowed: false, retryAfterSeconds, remaining: 0, reason: 'USER' };
    }

    const ipHits = await readLockoutTimestampsSql(ipKey, now, LOGIN_RATE_LIMIT_WINDOW_MS);
    if (ipHits.length >= LOGIN_RATE_LIMIT_IP_MAX_ATTEMPTS) {
      const oldest = ipHits[0];
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + LOGIN_RATE_LIMIT_WINDOW_MS - now) / 1000)
      );
      return { allowed: false, retryAfterSeconds, remaining: 0, reason: 'IP' };
    }

    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, LOGIN_RATE_LIMIT_MAX_ATTEMPTS - userHits.length),
    };
  }

  const ipHits = await readLockoutTimestampsSql(ipKey, now, LOGIN_RATE_LIMIT_WINDOW_MS);
  if (ipHits.length >= LOGIN_RATE_LIMIT_IP_MAX_ATTEMPTS) {
    const oldest = ipHits[0];
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + LOGIN_RATE_LIMIT_WINDOW_MS - now) / 1000)
    );
    return { allowed: false, retryAfterSeconds, remaining: 0, reason: 'IP' };
  }

  return {
    allowed: true,
    retryAfterSeconds: 0,
    remaining: options?.isPin
      ? Math.max(
          0,
          LOGIN_PIN_RATE_LIMIT_MAX_ATTEMPTS -
            pruneTimestamps(getRateLimitMap().get(pinKey), now, LOGIN_PIN_RATE_LIMIT_WINDOW_MS).length
        )
      : Math.max(0, LOGIN_RATE_LIMIT_IP_MAX_ATTEMPTS - ipHits.length),
  };
}

export async function recordFailedLoginAttemptSql(
  ip: string,
  identifier?: string,
  options?: { isPin?: boolean }
): Promise<void> {
  const now = Date.now();
  const { userKey, ipKey, pinKey } = buildRateLimitKeys(ip, identifier);

  if (userKey) {
    const userHits = await readLockoutTimestampsSql(userKey, now, LOGIN_RATE_LIMIT_WINDOW_MS);
    userHits.push(now);
    await persistLockoutTimestampsSql(userKey, userHits, LOGIN_RATE_LIMIT_WINDOW_MS);
  }

  if (options?.isPin) {
    const pinHits = await readLockoutTimestampsSql(pinKey, now, LOGIN_PIN_RATE_LIMIT_WINDOW_MS);
    pinHits.push(now);
    await persistLockoutTimestampsSql(pinKey, pinHits, LOGIN_PIN_RATE_LIMIT_WINDOW_MS);
  }

  const ipHits = await readLockoutTimestampsSql(ipKey, now, LOGIN_RATE_LIMIT_WINDOW_MS);
  ipHits.push(now);
  await persistLockoutTimestampsSql(ipKey, ipHits, LOGIN_RATE_LIMIT_WINDOW_MS);
}

export async function clearFailedLoginAttemptsSql(
  ip: string,
  identifier?: string
): Promise<void> {
  const { userKey, pinKey } = buildRateLimitKeys(ip, identifier);
  if (userKey) {
    await persistLockoutTimestampsSql(userKey, [], LOGIN_RATE_LIMIT_WINDOW_MS);
  } else {
    await persistLockoutTimestampsSql(pinKey, [], LOGIN_PIN_RATE_LIMIT_WINDOW_MS);
  }
}

export async function resetLoginRateLimiterSql(): Promise<void> {
  const store = getRateLimitStore();
  store.attempts.clear();
  store.resetCutoffMs = Date.now();
  try {
    const client = await ensureDbReady();
    await withSqliteRetry(
      () =>
        client.systemKV.deleteMany({
          where: { key: { startsWith: LOGIN_LOCKOUT_KV_PREFIX } },
        }),
      'auth-lockout-reset'
    );
  } catch {}
}

/**
 * Test helper: clears ONLY the in-memory mirror to simulate a process restart and verify
 * SQLite SystemKV lockout persistence.
 */
export function __clearInMemoryLoginRateLimiterForTest(): void {
  getRateLimitStore().attempts.clear();
}

export function checkLoginRateLimit(
  ip: string,
  identifier?: string
): { allowed: boolean; retryAfterSeconds: number; remaining: number } {
  const now = Date.now();
  const store = getRateLimitMap();
  const { userKey, ipKey } = buildRateLimitKeys(ip, identifier);

  if (userKey) {
    const userHits = pruneTimestamps(store.get(userKey), now, LOGIN_RATE_LIMIT_WINDOW_MS);
    if (userHits.length === 0) store.delete(userKey);
    else store.set(userKey, userHits);
    if (userHits.length >= LOGIN_RATE_LIMIT_MAX_ATTEMPTS) {
      const oldest = userHits[0];
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + LOGIN_RATE_LIMIT_WINDOW_MS - now) / 1000)
      );
      return { allowed: false, retryAfterSeconds, remaining: 0 };
    }
  }

  const ipHits = pruneTimestamps(store.get(ipKey), now, LOGIN_RATE_LIMIT_WINDOW_MS);
  if (ipHits.length === 0) store.delete(ipKey);
  else store.set(ipKey, ipHits);

  if (ipHits.length >= LOGIN_RATE_LIMIT_IP_MAX_ATTEMPTS) {
    const oldest = ipHits[0];
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + LOGIN_RATE_LIMIT_WINDOW_MS - now) / 1000)
    );
    return { allowed: false, retryAfterSeconds, remaining: 0 };
  }

  const activeCount = userKey ? (store.get(userKey)?.length ?? 0) : ipHits.length;
  const maxAttempts = userKey ? LOGIN_RATE_LIMIT_MAX_ATTEMPTS : LOGIN_RATE_LIMIT_IP_MAX_ATTEMPTS;
  return {
    allowed: true,
    retryAfterSeconds: 0,
    remaining: Math.max(0, maxAttempts - activeCount),
  };
}

export function recordFailedLoginAttempt(ip: string, identifier?: string): void {
  const now = Date.now();
  const store = getRateLimitMap();
  if (store.size >= LOGIN_RATE_LIMIT_MAX_KEYS) {
    store.clear();
  }
  const { userKey, ipKey } = buildRateLimitKeys(ip, identifier);

  if (userKey) {
    const userHits = pruneTimestamps(store.get(userKey), now, LOGIN_RATE_LIMIT_WINDOW_MS);
    userHits.push(now);
    store.set(userKey, userHits);
  }

  const ipHits = pruneTimestamps(store.get(ipKey), now, LOGIN_RATE_LIMIT_WINDOW_MS);
  ipHits.push(now);
  store.set(ipKey, ipHits);
}

export function clearFailedLoginAttempts(ip: string, identifier?: string): void {
  const store = getRateLimitMap();
  const { userKey, pinKey } = buildRateLimitKeys(ip, identifier);
  if (userKey) store.delete(userKey);
  else store.delete(pinKey);
}

export function resetLoginRateLimiter(): void {
  const store = getRateLimitStore();
  store.attempts.clear();
  store.resetCutoffMs = Date.now();
  // Fire-and-forget SQLite cleanup for synchronous callers
  void ensureDbReady()
    .then((client) =>
      client.systemKV.deleteMany({
        where: { key: { startsWith: LOGIN_LOCKOUT_KV_PREFIX } },
      })
    )
    .catch(() => {});
}

// ---------------------------------------------------------------------------
// Server-Side License / Trial Enforcement Helper
// ---------------------------------------------------------------------------

const LICENSE_EXEMPT_PREFIXES = [
  '/api/license',
  '/api/auth',
  '/api/version',
  '/api/verify',
  '/api/network/status',
  '/health',
  '/ready',
  '/connect',
  '/verify',
  '/login',
  '/license',
];

export type ServerLicenseCheckResult =
  | { active: true; status: 'EXEMPT' | 'ACTIVE' | 'TRIAL' | 'TRIAL_UNINITIALIZED'; tier?: string }
  | { active: false; status: 'EXPIRED' | 'INVALID' | 'TAMPERED'; response: NextResponse };

export function isLicenseExemptPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const clean = pathname.trim().toLowerCase();
  return LICENSE_EXEMPT_PREFIXES.some((prefix) => clean === prefix || clean.startsWith(`${prefix}/`));
}

/**
 * Server-side license & trial verification helper.
 * Never blocks `/api/license/*`, `/api/auth/*`, `/health`, or `/ready`.
 */
export async function assertServerLicenseActive(
  pathname?: string
): Promise<ServerLicenseCheckResult> {
  if (pathname && isLicenseExemptPath(pathname)) {
    return { active: true, status: 'EXEMPT' };
  }

  const hwid = getMachineHWID();
  const license = await getLicenseStoreSql();

  if (!license) {
    // Fresh uninitialized installation: allow bootstrap so /api/license/status initializes 48h trial cleanly.
    return { active: true, status: 'TRIAL_UNINITIALIZED' };
  }

  if (license.isActivated && license.licenseKey) {
    const verification = verifyLicenseKey(license.licenseKey, hwid);
    if (verification.valid && verification.payload) {
      const expMs = Date.parse(verification.payload.expiryDate);
      if (Number.isFinite(expMs) && expMs > Date.now()) {
        return { active: true, status: 'ACTIVE', tier: verification.payload.tier };
      }
      return {
        active: false,
        status: 'EXPIRED',
        response: NextResponse.json(
          {
            success: false,
            error: 'LICENSE_EXPIRED',
            message: 'انتهت صلاحية ترخيص النظام. يرجى تجديد الترخيص للمتابعة.',
          },
          { status: 402 }
        ),
      };
    }

    return {
      active: false,
      status: 'INVALID',
      response: NextResponse.json(
        {
          success: false,
          error: 'LICENSE_INVALID',
          message: verification.message || 'مفتاح الترخيص غير صالح لهذا الجهاز.',
        },
        { status: 402 }
      ),
    };
  }

  // Trial validation
  if (license.firstRunDate && license.trialExpiresAt && license.tamperSeal) {
    const sealValid = verifyLicenseTamperSeal(
      {
        hardwareId: hwid,
        firstRunDate: license.firstRunDate,
        trialExpiresAt: license.trialExpiresAt,
        maxMonotonicTime: license.maxMonotonicTime,
        isActivated: false,
        licenseKey: '',
        tier: 'TRIAL',
      },
      license.tamperSeal
    );
    if (!sealValid) {
      return {
        active: false,
        status: 'TAMPERED',
        response: NextResponse.json(
          {
            success: false,
            error: 'LICENSE_TAMPERED',
            message: 'تم اكتشاف تعديل غير مصرح به على بيانات الترخيص.',
          },
          { status: 402 }
        ),
      };
    }
  }

  if (!license.trialExpiresAt) {
    return { active: true, status: 'TRIAL_UNINITIALIZED' };
  }

  const trialExpMs = Date.parse(license.trialExpiresAt);
  if (license.trialFinished || !Number.isFinite(trialExpMs) || trialExpMs <= Date.now()) {
    return {
      active: false,
      status: 'EXPIRED',
      response: NextResponse.json(
        {
          success: false,
          error: 'TRIAL_EXPIRED',
          message: 'انتهت الفترة التجريبية المجانية. يرجى تفعيل النسخة للمتابعة.',
        },
        { status: 402 }
      ),
    };
  }

  return { active: true, status: 'TRIAL', tier: 'TRIAL' };
}
