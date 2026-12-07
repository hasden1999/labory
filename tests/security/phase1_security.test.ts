/**
 * Phase 1 security regression tests (static + git index checks).
 *
 * These tests fail if session revocation, audit logging, Ed25519 licensing,
 * HWID-bound trials, or PHI tracking hygiene are reverted.
 *
 * They never boot the app and never read patient data.
 *
 * Run with: npx tsx tests/security/phase1_security.test.ts
 */
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..', '..');

function read(rel: string): string {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function trackedFiles(): string[] {
  const out = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' });
  return out.split(/\r?\n/).filter(Boolean);
}

let passed = 0;

function check(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`[PASS] ${name}`);
}

check('Session model exists in canonical Prisma schema', () => {
  const src = read('apps/web/prisma/schema.prisma');
  assert.ok(src.includes('model Session {'), 'apps/web/prisma/schema.prisma must declare Session');
  assert.ok(src.includes('revokedAt'), 'Session must support revocation');
  assert.ok(src.includes('expiresAt'), 'Session must support expiry');
});

check('Session table is created additively on existing databases', () => {
  const src = read('apps/web/src/lib/prisma.ts');
  assert.ok(src.includes('CREATE TABLE IF NOT EXISTS "Session"'), 'apps/web/src/lib/prisma.ts must ensure Session');
  assert.ok(src.includes('ensureSessionTable'), 'apps/web/src/lib/prisma.ts must call ensureSessionTable');
});

check('Login issues a server-side session and signs its id', () => {
  const loginRoute = read('apps/web/src/app/api/auth/login/route.ts');
  const authSession = read('apps/web/src/lib/authSession.ts');
  assert.ok(authSession.includes('client.session.create'), 'login must persist a server-side session in SQLite');
  assert.ok(authSession.includes('signSessionId(sessionId)'), 'session cookie/token must carry signed session id');
  assert.ok(authSession.includes('SESSION_TTL_HOURS'), 'sessions must enforce TTL expiration');
  assert.ok(loginRoute.includes("action: 'LOGIN'"), 'login must be audited');
});

check('Every authenticated request checks the session in the database', () => {
  const src = read('apps/web/src/lib/authSession.ts');
  assert.ok(src.includes('client.session.findUnique'), 'getCurrentSessionUser must load the session from SQLite');
  assert.ok(src.includes('session.revokedAt !== null'), 'must reject revoked sessions');
  assert.ok(src.includes('session.expiresAt.getTime() <= now'), 'must reject expired sessions');
  assert.ok(src.includes('status: 401'), 'revoked/expired sessions must return 401');
});

check('Logout and account changes revoke sessions', () => {
  const logoutRoute = read('apps/web/src/app/api/auth/logout/route.ts');
  const staffRepo = read('apps/web/src/lib/repos/inventoryStaffRepo.ts');
  const authSession = read('apps/web/src/lib/authSession.ts');
  assert.ok(logoutRoute.includes('revokeSessionByIdSql'), 'logout route must revoke session');
  assert.ok(authSession.includes('data: { revokedAt: new Date() }'), 'revocation must stamp revokedAt');
  assert.ok(
    staffRepo.includes('revokeAllSessionsForUserSql'),
    'deactivation/password change/deletion must revoke all user sessions'
  );
});

check('Audit writer never breaks the business operation', () => {
  const src = read('apps/web/src/lib/repos/auditRepo.ts');
  assert.ok(src.includes('export async function recordAuditLogSql'), 'recordAuditLogSql must exist');
  assert.ok(src.includes('catch (err: any)'), 'audit failures must be caught');
  assert.ok(!src.includes('throw'), 'audit failures must never throw');
});

check('Licensing uses Ed25519 public-key verification', () => {
  const src = read('apps/web/src/lib/licensing.ts');
  assert.ok(!src.includes('MASTER_SECRET'), 'licensing must not keep a symmetric master secret');
  assert.ok(src.includes("startsWith('LIC2-')"), 'licensing must accept LIC2-');
  assert.ok(src.includes('crypto.verify('), 'licensing must verify Ed25519 signatures');
  assert.ok(src.includes('LABRYO_LICENSE_PUBLIC_KEY'), 'licensing must allow public key override');
});

check('Legacy LIC- licenses are gated behind an explicit flag', () => {
  const src = read('apps/web/src/lib/licensing.ts');
  assert.ok(src.includes("LABRYO_ALLOW_LEGACY_LICENSES === '1'"), 'licensing must gate legacy licenses');
  assert.ok(src.includes('LABRYO_LEGACY_LICENSE_SECRET'), 'licensing must require a legacy secret');
});

check('Client-side license signing is disabled', () => {
  const src = read('apps/web/src/lib/licensing.ts');
  assert.ok(
    src.includes('Client-side license generation is disabled'),
    'client-side keygen must throw unless the migration flag is enabled'
  );
  assert.ok(
    src.includes('Use scripts/license-keygen.mjs with the Ed25519 private key'),
    'the error must point operators to the offline Ed25519 keygen'
  );
});

check('Offline key generator exists and never embeds a private key', () => {
  const src = read('scripts/license-keygen.mjs');
  assert.ok(src.includes("crypto.generateKeyPairSync('ed25519')"), 'keygen must generate Ed25519 keys');
  assert.ok(src.includes('crypto.sign('), 'keygen must sign licenses');
  assert.ok(!src.includes('BEGIN PRIVATE KEY'), 'keygen must not embed a private key');
  assert.ok(src.includes('migrate-legacy'), 'keygen must provide a legacy migration command');
});

check('Trials are bound to the machine HWID', () => {
  const statusRoute = read('apps/web/src/app/api/license/status/route.ts');
  const repo = read('apps/web/src/lib/repos/settingsLicenseRepo.ts');
  assert.ok(
    statusRoute.includes('findPriorTrialByHwid') || statusRoute.includes('l.hardwareId === hwid'),
    'trial lookup must be scoped to the current HWID'
  );
  assert.ok(repo.includes('where: { hardwareId }'), 'SQLite license trial lookup must filter by hardwareId');
});

check('Login relies strictly on HttpOnly session cookie with zero localStorage token storage', () => {
  const login = read('apps/web/src/app/login/page.tsx');
  const loginRoute = read('apps/web/src/app/api/auth/login/route.ts');
  const api = read('apps/web/src/lib/api.ts');
  const adminAuth = read('apps/web/src/lib/adminAuth.ts');
  assert.ok(!loginRoute.includes('token: session.signedToken'), '/api/auth/login must not echo signed session token in JSON body');
  assert.ok(!login.includes("localStorage.setItem('auth_token'"), 'login must not write auth_token');
  assert.ok(!api.includes("localStorage.setItem('lab_token'"), 'API must never persist session token in localStorage');
  assert.ok(!adminAuth.includes("localStorage.setItem('admin_token'"), 'adminAuth must never persist admin_token in localStorage');
  assert.ok(api.includes("credentials: 'same-origin'"), 'API must send HttpOnly cookies via credentials: same-origin');
  assert.ok(login.includes("localStorage.setItem('lab_user'"), 'login must store non-sensitive display user profile');
});

check('Unified backend protects secrets without duplicate server directory', () => {
  assert.strictEqual(
    fs.existsSync(path.join(root, 'apps/server')),
    false,
    'legacy duplicate apps/server must be retired on main'
  );
  const netMgr = read('apps/web/src/lib/networkDeviceManager.ts');
  assert.ok(netMgr.includes('LABRYO_DEVICE_SECRET'), 'device signing secret must support env override');
  assert.ok(netMgr.includes('device_seal.key'), 'device signing secret must persist in protected key file');
});

check('Build tracing excludes PHI, databases and secrets', () => {
  const config = read('apps/web/next.config.js');
  assert.ok(
    config.includes('outputFileTracingExcludes') && config.includes("'*': SENSITIVE_TRACE_PATTERNS"),
    'Next 15 top-level outputFileTracingExcludes with SENSITIVE_TRACE_PATTERNS is required across Windows/Linux/macOS'
  );
  for (const pattern of [
    '**/apps/web/data/**/*',
    '**/apps/web/prisma/**/*.db',
    '**/.env',
  ]) {
    assert.ok(config.includes(pattern), `trace patterns must include ${pattern}`);
  }

  const installer = read('tools/build-standalone-installer.js');
  assert.ok(installer.includes('sensitiveStandaloneDataDirs'), 'installer must clean standalone data');
  assert.ok(installer.includes('standaloneWebPrismaDir'), 'installer must clean bundled databases');
});

check('PHI stores are ignored and no longer tracked', () => {
  const ignore = read('.gitignore');
  assert.ok(ignore.includes('apps/web/data/lab_store*.json'), 'web lab_store must be ignored');
  assert.ok(ignore.includes('apps/desktop/engine/data/lab_store*.json'), 'engine lab_store must be ignored');
  assert.ok(
    ignore.includes('apps/desktop/engine/standalone/data/lab_store*.json'),
    'standalone lab_store must be ignored'
  );

  const phi = trackedFiles().filter((file) =>
    /(^|\/)lab_store[^/]*\.json$/i.test(file) ||
    /(^|\/)clinical_templates\.json$/i.test(file) ||
    /(^|\/)auto_snapshot_[^/]*\.json$/i.test(file)
  );
  assert.deepStrictEqual(phi, [], `PHI files must not be tracked: ${phi.join(', ')}`);
});

console.log(`\nPhase 1 security regression: ${passed}/15 checks passed.`);
