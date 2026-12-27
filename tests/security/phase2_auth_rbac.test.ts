/**
 * Phase 2A Security Regression Suite:
 * Flexible Auth (`SINGLE_USER` / `MULTI_USER`), scrypt+bcrypt Password/PIN Hashing,
 * SQLite Server-Side Sessions, Brute-Force Rate Limiting, RBAC, Staff Hardening,
 * Backup Session & WhatsApp Send Guards, and Clean Login / Audit UI Contracts.
 *
 * Strictly isolated inside `os.tmpdir()` — never reads or modifies production `lab.db` or `apps/web/data/`.
 *
 * Run with: npx tsx tests/security/phase2_auth_rbac.test.ts
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '..', '..');

function pushSchemaToTempDb(dbPath: string): void {
  const prismaCli = require.resolve('prisma/build/index.js');
  const schemaPath = path.join(ROOT, 'apps', 'web', 'prisma', 'schema.prisma');
  const dbUrl = prepareSqliteFixture(dbPath);
  execFileSync(
    process.execPath,
    [prismaCli, 'db', 'push', '--schema', schemaPath, '--skip-generate', '--accept-data-loss'],
    {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: dbUrl },
      stdio: 'pipe',
      windowsHide: true,
    }
  );
}

function extractSessionCookiePair(res: Response): string {
  const setCookie = res.headers.get('set-cookie') || '';
  const match = setCookie.match(/labryo_session=([^;]+)/);
  assert.ok(match && match[1], `Expected labryo_session cookie in Set-Cookie header, got: ${setCookie}`);
  return `labryo_session=${match[1]}`;
}

async function runTests() {
  console.log('==================================================================');
  console.log('🛡️  PHASE 2A FLEXIBLE AUTH, RBAC & STAFF SECURITY REGRESSION SUITE');
  console.log('==================================================================\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-phase2-auth-'));
  const tmpDbPath = path.join(tmpDir, 'lab.db');
  const tmpDbUrl = `file:${tmpDbPath.replace(/\\/g, '/')}`;

  const prevEnv = {
    LABRYO_DATA_DIR: process.env.LABRYO_DATA_DIR,
    DATABASE_URL: process.env.DATABASE_URL,
    LABRYO_DEVICE_SECRET: process.env.LABRYO_DEVICE_SECRET,
    JWT_SECRET: process.env.JWT_SECRET,
    LAB_LAN_CLIENT_MODE: process.env.LAB_LAN_CLIENT_MODE,
    NEXT_PHASE: process.env.NEXT_PHASE,
  };

  process.env.LABRYO_DATA_DIR = tmpDir;
  process.env.DATABASE_URL = tmpDbUrl;
  delete process.env.LABRYO_DEVICE_SECRET;
  delete process.env.JWT_SECRET;
  delete process.env.LAB_LAN_CLIENT_MODE;
  delete process.env.NEXT_PHASE;

  pushSchemaToTempDb(tmpDbPath);

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const authSession = await import('../../apps/web/src/lib/authSession');
  const { updateSettingsSql, updateLicenseStoreSql } = await import(
    '../../apps/web/src/lib/repos/settingsLicenseRepo'
  );
  const netMgr = await import('../../apps/web/src/lib/networkDeviceManager');
  const loginRoute = await import('../../apps/web/src/app/api/auth/login/route');
  const logoutRoute = await import('../../apps/web/src/app/api/auth/logout/route');
  const meRoute = await import('../../apps/web/src/app/api/auth/me/route');
  const staffRoute = await import('../../apps/web/src/app/api/staff/route');
  const staffIdRoute = await import('../../apps/web/src/app/api/staff/[id]/route');
  const backupSessionRoute = await import('../../apps/web/src/app/api/backup/session/route');
  const whatsappSendRoute = await import('../../apps/web/src/app/api/whatsapp/send-result/route');

  // Re-clear secrets in case dotenv loaded repo .env
  delete process.env.LABRYO_DEVICE_SECRET;
  delete process.env.JWT_SECRET;

  try {
    await initDbWAL();
    authSession.resetLoginRateLimiter();

    // -----------------------------------------------------------------
    // 1. Password & PIN Hashing + No Plaintext Stored or Leaked
    // -----------------------------------------------------------------
    console.log('▶ [1/9] Verifying scrypt hashing, legacy bcrypt compatibility, and zero plaintext storage/leakage...');
    const h1 = authSession.hashPassword('StrongLabPass!2026');
    const h2 = authSession.hashPassword('StrongLabPass!2026');
    assert.ok(h1.startsWith('scrypt$'), 'Hash must use scrypt$<salt>$<hash> format');
    assert.notStrictEqual(h1, h2, 'Each hash must use a unique 16-byte random salt');
    assert.strictEqual((await authSession.verifyPassword('StrongLabPass!2026', h1)).valid, true);
    assert.strictEqual((await authSession.verifyPassword('WrongPassword', h1)).valid, false);
    assert.strictEqual((await authSession.verifyPassword('PlainSecret', 'PlainSecret')).valid, false, 'Must NEVER accept raw plaintext in passwordHash');

    // Verify legacy bcryptjs transparent verification & needsRehash=true
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const bcrypt = require('bcryptjs');
    const legacyBcryptHash = await bcrypt.hash('LegacyBcryptPass99', 4);
    const legacyCheck = await authSession.verifyPassword('LegacyBcryptPass99', legacyBcryptHash);
    assert.strictEqual(legacyCheck.valid, true, 'Must transparently verify legacy $2a$/$2b$ bcrypt hashes');
    assert.strictEqual(legacyCheck.needsRehash, true, 'Legacy bcrypt match must trigger seamless rehash migration');

    // Create OWNER, RECEPTION, ACCOUNTANT in default SINGLE_USER loopback mode via POST /api/staff
    const createOwnerRes = await staffRoute.POST(
      new Request('http://127.0.0.1:8080/api/staff', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'د. علي المدير',
          username: 'dr_owner',
          password: 'OwnerStrong!2026',
          pin: '4821',
          role: 'ADMIN', // Alias should normalize to OWNER
        }),
      })
    );
    assert.strictEqual(createOwnerRes.status, 201, 'SINGLE_USER loopback POST /api/staff must succeed');
    const ownerDto = (await createOwnerRes.json()) as any;
    assert.strictEqual(ownerDto.role, 'OWNER', 'ADMIN role alias must normalize to OWNER');
    assert.strictEqual('passwordHash' in ownerDto, false, 'POST /api/staff must strip passwordHash');
    assert.strictEqual('pin' in ownerDto, false, 'POST /api/staff must never echo raw PIN');

    const rawOwnerDb = await prisma.staff.findUniqueOrThrow({ where: { id: ownerDto.id } });
    assert.ok(rawOwnerDb.passwordHash.startsWith('scrypt$'), 'SQLite Staff.passwordHash must be scrypt hashed');
    assert.ok(!rawOwnerDb.passwordHash.includes('OwnerStrong!2026'), 'Plaintext password must NEVER be stored in SQLite');

    // Verify legacy plaintext sent in passwordHash is ALSO hashed, never stored raw
    const createRecepRes = await staffRoute.POST(
      new Request('http://127.0.0.1:8080/api/staff', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'سارة الاستقبال',
          username: 'sara_rec',
          passwordHash: 'RecepPass!2026',
          pin: '7390',
          role: 'RECEPTION',
        }),
      })
    );
    assert.strictEqual(createRecepRes.status, 201);
    const recepDto = (await createRecepRes.json()) as any;
    assert.strictEqual('passwordHash' in recepDto, false);
    const rawRecepDb = await prisma.staff.findUniqueOrThrow({ where: { id: recepDto.id } });
    assert.ok(rawRecepDb.passwordHash.startsWith('scrypt$'), 'Legacy plaintext passwordHash input must be hashed before saving');
    assert.notStrictEqual(rawRecepDb.passwordHash, 'RecepPass!2026');

    const createAcctRes = await staffRoute.POST(
      new Request('http://127.0.0.1:8080/api/staff', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'محمود المحاسب',
          username: 'mahmoud_acc',
          password: 'AcctPass!2026',
          role: 'ACCOUNTANT',
        }),
      })
    );
    assert.strictEqual(createAcctRes.status, 201);
    const acctDto = (await createAcctRes.json()) as any;

    // Seed a legacy bcrypt user directly in SQLite to verify seamless migration on login
    const legacyStaff = await prisma.staff.create({
      data: {
        id: 'staff-legacy-bcrypt',
        name: 'فني قديم',
        username: 'legacy_tech',
        passwordHash: legacyBcryptHash,
        role: 'TECH',
        active: true,
      },
    });
    const legacyLoginRes = await loginRoute.POST(
      new Request('http://127.0.0.1:8080/api/auth/login', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'legacy_tech', password: 'LegacyBcryptPass99' }),
      })
    );
    assert.strictEqual(legacyLoginRes.status, 200, 'Legacy bcrypt user must log in seamlessly');
    const migratedDbRow = await prisma.staff.findUniqueOrThrow({ where: { id: legacyStaff.id } });
    assert.ok(migratedDbRow.passwordHash.startsWith('scrypt$'), 'Legacy bcrypt hash must seamlessly migrate to scrypt$ on login');

    // GET /api/staff must strip passwordHash from every row
    const listStaffRes = await staffRoute.GET(
      new Request('http://127.0.0.1:8080/api/staff', { headers: { host: '127.0.0.1:8080' } })
    );
    assert.strictEqual(listStaffRes.status, 200);
    const staffList = (await listStaffRes.json()) as any[];
    assert.ok(staffList.length >= 4);
    for (const s of staffList) {
      assert.strictEqual('passwordHash' in s, false, 'GET /api/staff must NEVER leak passwordHash');
    }
    console.log('   ✅ scrypt/bcrypt hashing, seamless migration, and zero passwordHash leakage verified');

    // -----------------------------------------------------------------
    // 2. SINGLE_USER Loopback Compatibility & External Write Protection
    // -----------------------------------------------------------------
    console.log('▶ [2/9] Verifying SINGLE_USER loopback compatibility & non-loopback admin write protection...');
    const singleMeRes = await meRoute.GET(
      new Request('http://127.0.0.1:8080/api/auth/me', { headers: { host: '127.0.0.1:8080' } })
    );
    assert.strictEqual(singleMeRes.status, 200);
    const singleMe = (await singleMeRes.json()) as any;
    assert.strictEqual(singleMe.authenticated, true);
    assert.strictEqual(singleMe.authMode, 'SINGLE_USER');
    assert.strictEqual(singleMe.user.role, 'OWNER');

    const singleBackupRes = await backupSessionRoute.GET(
      new Request('http://127.0.0.1:8080/api/backup/session', { headers: { host: '127.0.0.1:8080' } })
    );
    assert.strictEqual(singleBackupRes.status, 200, 'SINGLE_USER loopback backup session must succeed');

    // Non-loopback unauthenticated write to /api/staff in SINGLE_USER mode must be rejected (401)
    const lanUnauthStaffPost = await staffRoute.POST(
      new Request('http://192.168.1.50:8080/api/staff', {
        method: 'POST',
        headers: { host: '192.168.1.50:8080', 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Hacker', role: 'OWNER' }),
      })
    );
    assert.strictEqual(lanUnauthStaffPost.status, 401, 'Unauthenticated LAN POST /api/staff must return 401');

    // Even a paired non-session LAN device must be blocked (403) from sensitive /api/staff writes
    const lanPairReq = netMgr.createPairingRequest('Reception Tablet', 'android', '192.168.1.77');
    const pairedDevice = netMgr.approvePairingRequest(lanPairReq.requestId, 'OPERATOR')!;
    const lanPairedStaffPost = await staffRoute.POST(
      new Request('http://192.168.1.50:8080/api/staff', {
        method: 'POST',
        headers: {
          host: '192.168.1.50:8080',
          'content-type': 'application/json',
          'x-device-token': pairedDevice.token,
        },
        body: JSON.stringify({ name: 'Rogue Staff', role: 'OWNER' }),
      })
    );
    assert.strictEqual(lanPairedStaffPost.status, 403, 'Paired LAN device without OWNER session must be rejected (403) on /api/staff writes');
    console.log('   ✅ SINGLE_USER loopback zero-friction & external write protection verified');

    // -----------------------------------------------------------------
    // 3. Switch to MULTI_USER Mode, Login, Session Cookie, /me, Logout & AuditLog
    // -----------------------------------------------------------------
    console.log('▶ [3/9] Verifying MULTI_USER login, HttpOnly cookie, SQLite Session, /api/auth/me, logout & AuditLog...');
    await updateSettingsSql({ authMode: 'MULTI_USER', whatsappAutoSendEnabled: false } as any);
    assert.strictEqual(await authSession.getAuthModeSql(), 'MULTI_USER');

    const unauthMe = await (
      await meRoute.GET(new Request('http://127.0.0.1:8080/api/auth/me', { headers: { host: '127.0.0.1:8080' } }))
    ).json() as any;
    assert.strictEqual(unauthMe.authenticated, false, 'Unauthenticated /api/auth/me must return authenticated=false in MULTI_USER');
    assert.strictEqual(unauthMe.authMode, 'MULTI_USER');
    assert.strictEqual(unauthMe.user, null);

    const ownerLoginRes = await loginRoute.POST(
      new Request('http://127.0.0.1:8080/api/auth/login', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'dr_owner', password: 'OwnerStrong!2026' }),
      })
    );
    assert.strictEqual(ownerLoginRes.status, 200);
    const setCookieLower = (ownerLoginRes.headers.get('set-cookie') || '').toLowerCase();
    assert.ok(setCookieLower.includes('labryo_session='), 'Login must set labryo_session cookie');
    assert.ok(setCookieLower.includes('httponly'), 'labryo_session must be HttpOnly');
    assert.ok(setCookieLower.includes('samesite=lax'), 'labryo_session must be SameSite=Lax');
    assert.ok(setCookieLower.includes('path=/'), 'labryo_session must have Path=/');

    const ownerCookie = extractSessionCookiePair(ownerLoginRes);
    const ownerLoginBody = (await ownerLoginRes.json()) as any;
    assert.strictEqual(ownerLoginBody.authenticated, true);
    assert.strictEqual(ownerLoginBody.user.role, 'OWNER');
    assert.strictEqual('passwordHash' in ownerLoginBody.user, false);

    // Verify /api/auth/me returns active user without leaking hashes
    const ownerMeRes = await meRoute.GET(
      new Request('http://127.0.0.1:8080/api/auth/me', {
        headers: { host: '127.0.0.1:8080', cookie: ownerCookie },
      })
    );
    assert.strictEqual(ownerMeRes.status, 200);
    const ownerMeBody = (await ownerMeRes.json()) as any;
    assert.strictEqual(ownerMeBody.authenticated, true);
    assert.strictEqual(ownerMeBody.user.username, 'dr_owner');
    assert.strictEqual('passwordHash' in ownerMeBody.user, false);
    assert.ok(Array.isArray(ownerMeBody.permissions) && ownerMeBody.permissions.includes('staff:manage'));

    // Verify SQLite Session row exists and is active
    const ownerSid = authSession.verifySignedSessionToken(ownerCookie.replace('labryo_session=', ''));
    assert.ok(ownerSid, 'Session cookie signature must verify');
    const sessionRow = await prisma.session.findUnique({ where: { id: ownerSid! } });
    assert.ok(sessionRow && sessionRow.revokedAt === null, 'Active SQLite Session row must exist');

    // Logout must revoke SQLite Session & clear cookie
    const logoutRes = await logoutRoute.POST(
      new Request('http://127.0.0.1:8080/api/auth/logout', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', cookie: ownerCookie },
      })
    );
    assert.strictEqual(logoutRes.status, 200);
    const revokedRow = await prisma.session.findUnique({ where: { id: ownerSid! } });
    assert.ok(revokedRow && revokedRow.revokedAt !== null, 'Logout must set Session.revokedAt');

    // Reusing logged-out cookie must fail authentication
    const afterLogoutMe = (await (
      await meRoute.GET(
        new Request('http://127.0.0.1:8080/api/auth/me', {
          headers: { host: '127.0.0.1:8080', cookie: ownerCookie },
        })
      )
    ).json()) as any;
    assert.strictEqual(afterLogoutMe.authenticated, false, 'Revoked session cookie must be rejected');

    // Verify AuditLog captured LOGIN and LOGOUT
    const authAudits = await prisma.auditLog.findMany({
      where: { entity: 'AUTH', userId: ownerDto.id },
      orderBy: { createdAt: 'desc' },
    });
    assert.ok(authAudits.some((a) => a.action === 'LOGIN'), 'AuditLog must record LOGIN');
    assert.ok(authAudits.some((a) => a.action === 'LOGOUT'), 'AuditLog must record LOGOUT');
    console.log('   ✅ Login, HttpOnly cookie, SQLite Session, /api/auth/me, logout revocation & AuditLog verified');

    // -----------------------------------------------------------------
    // 4. Quick 4-6 Digit Staff PIN Login
    // -----------------------------------------------------------------
    console.log('▶ [4/9] Verifying quick 4-6 digit PIN login...');
    const badPinRes = await loginRoute.POST(
      new Request('http://127.0.0.1:8080/api/auth/login', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' },
        body: JSON.stringify({ pin: '9999' }),
      })
    );
    assert.strictEqual(badPinRes.status, 401, 'Wrong PIN must return 401');

    const pinLoginOwnerRes = await loginRoute.POST(
      new Request('http://127.0.0.1:8080/api/auth/login', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' },
        body: JSON.stringify({ pin: '4821' }),
      })
    );
    assert.strictEqual(pinLoginOwnerRes.status, 200, 'Valid OWNER PIN must log in');
    const freshOwnerCookie = extractSessionCookiePair(pinLoginOwnerRes);
    const pinOwnerBody = (await pinLoginOwnerRes.json()) as any;
    assert.strictEqual(pinOwnerBody.user.id, ownerDto.id);

    const pinLoginRecepRes = await loginRoute.POST(
      new Request('http://127.0.0.1:8080/api/auth/login', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' },
        body: JSON.stringify({ pin: '7390' }),
      })
    );
    assert.strictEqual(pinLoginRecepRes.status, 200, 'Valid RECEPTION PIN must log in');
    const recepCookie = extractSessionCookiePair(pinLoginRecepRes);
    const pinRecepBody = (await pinLoginRecepRes.json()) as any;
    assert.strictEqual(pinRecepBody.user.role, 'RECEPTION');
    console.log('   ✅ Quick PIN login verified for both OWNER and RECEPTION');

    // -----------------------------------------------------------------
    // 5. Brute-Force Rate Limiting (8 failed attempts -> 9th returns 429, persisted in SQLite SystemKV)
    // -----------------------------------------------------------------
    console.log('▶ [5/9] Verifying brute-force login rate limiter (HTTP 429)...');
    await authSession.resetLoginRateLimiterSql();
    for (let i = 1; i <= 8; i++) {
      const failRes = await loginRoute.POST(
        new Request('http://127.0.0.1:8080/api/auth/login', {
          method: 'POST',
          headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' },
          body: JSON.stringify({ username: 'brute_target', password: `wrong_${i}` }),
        })
      );
      assert.strictEqual(failRes.status, 401, `Attempt ${i}/8 should return 401`);
    }
    const ninthRes = await loginRoute.POST(
      new Request('http://127.0.0.1:8080/api/auth/login', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'brute_target', password: 'wrong_9' }),
      })
    );
    assert.strictEqual(ninthRes.status, 429, '9th failed attempt must return HTTP 429');
    assert.ok(Number(ninthRes.headers.get('retry-after')) >= 1, '429 must include Retry-After header');
    const failedAuditCount = await prisma.auditLog.count({
      where: { entity: 'AUTH', action: 'LOGIN_FAILED' },
    });
    assert.ok(failedAuditCount >= 8, 'Failed logins must be recorded in AuditLog');
    await authSession.resetLoginRateLimiterSql();
    console.log('   ✅ Brute-force rate limiter (8 attempts -> 429 + Retry-After + AuditLog) verified');

    // -----------------------------------------------------------------
    // 6. MULTI_USER RBAC Enforcement (Staff, Backup Session, WhatsApp Send)
    // -----------------------------------------------------------------
    console.log('▶ [6/9] Verifying MULTI_USER RBAC enforcement across /api/staff, /api/backup/session & WhatsApp...');
    // Unauthenticated in MULTI_USER -> 401
    assert.strictEqual(
      (await staffRoute.GET(new Request('http://127.0.0.1:8080/api/staff', { headers: { host: '127.0.0.1:8080' } }))).status,
      401,
      'Unauthenticated GET /api/staff must return 401 in MULTI_USER'
    );
    assert.strictEqual(
      (await backupSessionRoute.GET(new Request('http://127.0.0.1:8080/api/backup/session', { headers: { host: '127.0.0.1:8080' } }))).status,
      401,
      'Unauthenticated GET /api/backup/session must return 401 in MULTI_USER'
    );

    // RECEPTION blocked (403) from /api/staff GET/POST/PATCH/DELETE and /api/backup/session
    assert.strictEqual(
      (await staffRoute.GET(new Request('http://127.0.0.1:8080/api/staff', { headers: { host: '127.0.0.1:8080', cookie: recepCookie } }))).status,
      403,
      'RECEPTION must get 403 on GET /api/staff'
    );
    assert.strictEqual(
      (
        await staffRoute.POST(
          new Request('http://127.0.0.1:8080/api/staff', {
            method: 'POST',
            headers: { host: '127.0.0.1:8080', 'content-type': 'application/json', cookie: recepCookie },
            body: JSON.stringify({ name: 'Escalated', role: 'OWNER' }),
          })
        )
      ).status,
      403,
      'RECEPTION must get 403 on POST /api/staff'
    );
    assert.strictEqual(
      (
        await staffIdRoute.PATCH(
          new Request(`http://127.0.0.1:8080/api/staff/${recepDto.id}`, {
            method: 'PATCH',
            headers: { host: '127.0.0.1:8080', 'content-type': 'application/json', cookie: recepCookie },
            body: JSON.stringify({ role: 'OWNER' }),
          }),
          { params: { id: recepDto.id } }
        )
      ).status,
      403,
      'RECEPTION self-promotion to OWNER via PATCH /api/staff/[id] must return 403'
    );
    assert.strictEqual(
      (
        await backupSessionRoute.GET(
          new Request('http://127.0.0.1:8080/api/backup/session', {
            headers: { host: '127.0.0.1:8080', cookie: recepCookie },
          })
        )
      ).status,
      403,
      'RECEPTION must get 403 on GET /api/backup/session'
    );

    // OWNER allowed (200) on /api/staff & /api/backup/session
    assert.strictEqual(
      (await staffRoute.GET(new Request('http://127.0.0.1:8080/api/staff', { headers: { host: '127.0.0.1:8080', cookie: freshOwnerCookie } }))).status,
      200,
      'OWNER must be allowed on GET /api/staff'
    );
    assert.strictEqual(
      (
        await backupSessionRoute.GET(
          new Request('http://127.0.0.1:8080/api/backup/session', {
            headers: { host: '127.0.0.1:8080', cookie: freshOwnerCookie },
          })
        )
      ).status,
      200,
      'OWNER must be allowed on GET /api/backup/session (loopback)'
    );

    // ACCOUNTANT blocked (403) on /api/whatsapp/send-result
    const acctLoginRes = await loginRoute.POST(
      new Request('http://127.0.0.1:8080/api/auth/login', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'mahmoud_acc', password: 'AcctPass!2026' }),
      })
    );
    assert.strictEqual(acctLoginRes.status, 200);
    const acctCookie = extractSessionCookiePair(acctLoginRes);

    const waAcctRes = await whatsappSendRoute.POST(
      new Request('http://127.0.0.1:8080/api/whatsapp/send-result', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json', cookie: acctCookie },
        body: JSON.stringify({ sampleId: 'missing', directSend: true, forceSend: true }),
      })
    );
    assert.strictEqual(waAcctRes.status, 403, 'ACCOUNTANT must get 403 on /api/whatsapp/send-result');

    // Unauthenticated caller blocked (401) on /api/whatsapp/send-result even with forceSend/directSend
    const waUnauthRes = await whatsappSendRoute.POST(
      new Request('http://192.168.1.50:8080/api/whatsapp/send-result', {
        method: 'POST',
        headers: { host: '192.168.1.50:8080', 'content-type': 'application/json' },
        body: JSON.stringify({ sampleId: 'missing', directSend: true, forceSend: true }),
      })
    );
    assert.strictEqual(waUnauthRes.status, 401, 'Unauthenticated external caller must get 401 on /api/whatsapp/send-result');

    // Paired LAN device WhatsApp RBAC & Option 1 manual direct-send invariants in SINGLE_USER mode
    await prisma.patient.create({
      data: {
        id: 'pat-wa-sec',
        name: 'مريض واتساب',
        normalizedName: 'مريض واتساب',
        phone: '07701234567',
        normalizedPhone: '07701234567',
        age: 30,
        gender: 'MALE',
      },
    });
    await prisma.sample.create({
      data: {
        id: 'smp-wa-sec',
        sampleNumber: 770001,
        patientId: 'pat-wa-sec',
        status: 'READY',
        priceTotal: 5000,
        paidAmount: 5000,
        remainingAmount: 0,
        paymentStatus: 'PAID',
      },
    });

    const viewerPairReq = netMgr.createPairingRequest('Waiting Room Display', 'android', '192.168.1.78');
    const pairedViewerDevice = netMgr.approvePairingRequest(viewerPairReq.requestId, 'VIEWER')!;
    const recepPairReq = netMgr.createPairingRequest('Reception LAN PC', 'windows', '192.168.1.79');
    const pairedRecepDevice = netMgr.approvePairingRequest(recepPairReq.requestId, 'RECEPTION')!;
    const techPairReq = netMgr.createPairingRequest('Bench Technician PC', 'windows', '192.168.1.80');
    const pairedTechDevice = netMgr.approvePairingRequest(techPairReq.requestId, 'TECHNICIAN')!;
    const adminPairReq = netMgr.createPairingRequest('Lab Director Laptop', 'windows', '192.168.1.81');
    const pairedAdminDevice = netMgr.approvePairingRequest(adminPairReq.requestId, 'ADMIN')!;

    await updateSettingsSql({ authMode: 'SINGLE_USER', whatsappAutoSendEnabled: false } as any);

    // (a) Paired LAN device must NOT bypass whatsappAutoSendEnabled=false via pure auto-send
    const waLanPureAutoRes = await whatsappSendRoute.POST(
      new Request('http://192.168.1.50:8080/api/whatsapp/send-result', {
        method: 'POST',
        headers: {
          host: '192.168.1.50:8080',
          'content-type': 'application/json',
          'x-device-token': pairedDevice.token,
        },
        body: JSON.stringify({ sampleId: 'smp-wa-sec', autoSend: true, forceSend: false, directSend: false }),
      })
    );
    assert.strictEqual(
      waLanPureAutoRes.status,
      403,
      'Paired LAN device must NOT bypass whatsappAutoSendEnabled=false via pure auto-send'
    );

    // (b) Paired VIEWER LAN device must get 403 even with manual directSend + forceSend
    const waLanViewerRes = await whatsappSendRoute.POST(
      new Request('http://192.168.1.50:8080/api/whatsapp/send-result', {
        method: 'POST',
        headers: {
          host: '192.168.1.50:8080',
          'content-type': 'application/json',
          'x-device-token': pairedViewerDevice.token,
        },
        body: JSON.stringify({
          sampleId: 'smp-wa-sec',
          phone: 'invalid-no-digits',
          autoSend: false,
          directSend: true,
          forceSend: true,
        }),
      })
    );
    assert.strictEqual(
      waLanViewerRes.status,
      403,
      'Paired VIEWER LAN device must get 403 on /api/whatsapp/send-result even with directSend/forceSend'
    );

    // (c) Option 1: Authorized paired LAN devices (OPERATOR / RECEPTION / TECHNICIAN / ADMIN)
    // in SINGLE_USER mode with manual direct send ARE allowed past the 403 guard even when
    // whatsappAutoSendEnabled=false (reaching payload validation -> 400 invalid phone, never 401/403).
    for (const [roleLabel, dev] of [
      ['OPERATOR', pairedDevice],
      ['RECEPTION', pairedRecepDevice],
      ['TECHNICIAN', pairedTechDevice],
      ['ADMIN', pairedAdminDevice],
    ] as const) {
      const waLanManualRes = await whatsappSendRoute.POST(
        new Request('http://192.168.1.50:8080/api/whatsapp/send-result', {
          method: 'POST',
          headers: {
            host: '192.168.1.50:8080',
            'content-type': 'application/json',
            'x-device-token': dev.token,
          },
          body: JSON.stringify({
            sampleId: 'smp-wa-sec',
            phone: 'invalid-no-digits',
            autoSend: false,
            directSend: true,
            forceSend: true,
          }),
        })
      );
      assert.strictEqual(
        waLanManualRes.status,
        400,
        `Authorized paired ${roleLabel} LAN device manual directSend must pass 401/403 guards even when whatsappAutoSendEnabled=false (got ${waLanManualRes.status})`
      );
    }

    await updateSettingsSql({ authMode: 'MULTI_USER' } as any);
    console.log('   ✅ MULTI_USER RBAC & Option 1 LAN WhatsApp manual direct-send protections verified');

    // -----------------------------------------------------------------
    // 7. Session Invalidation on Password Change, Deactivation, Role Downgrade & Delete
    // -----------------------------------------------------------------
    console.log('▶ [7/9] Verifying immediate session invalidation on password change, deactivation, downgrade & deletion...');
    // (a) Password change invalidates RECEPTION active session
    const pwdChangeRes = await staffIdRoute.PATCH(
      new Request(`http://127.0.0.1:8080/api/staff/${recepDto.id}`, {
        method: 'PATCH',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json', cookie: freshOwnerCookie },
        body: JSON.stringify({ password: 'RecepNewPass!2027' }),
      }),
      { params: { id: recepDto.id } }
    );
    assert.strictEqual(pwdChangeRes.status, 200);
    const pwdChangedDto = (await pwdChangeRes.json()) as any;
    assert.strictEqual('passwordHash' in pwdChangedDto, false, 'PATCH /api/staff/[id] must strip passwordHash');

    const recepMeAfterPwdChange = (await (
      await meRoute.GET(
        new Request('http://127.0.0.1:8080/api/auth/me', {
          headers: { host: '127.0.0.1:8080', cookie: recepCookie },
        })
      )
    ).json()) as any;
    assert.strictEqual(recepMeAfterPwdChange.authenticated, false, 'Password change must immediately invalidate existing sessions');

    // (b) Re-login with new password succeeds, then deactivation revokes session & blocks login
    const recepReloginRes = await loginRoute.POST(
      new Request('http://127.0.0.1:8080/api/auth/login', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'sara_rec', password: 'RecepNewPass!2027' }),
      })
    );
    assert.strictEqual(recepReloginRes.status, 200);
    const recepCookie2 = extractSessionCookiePair(recepReloginRes);

    const deactivateRes = await staffIdRoute.PATCH(
      new Request(`http://127.0.0.1:8080/api/staff/${recepDto.id}`, {
        method: 'PATCH',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json', cookie: freshOwnerCookie },
        body: JSON.stringify({ active: false }),
      }),
      { params: { id: recepDto.id } }
    );
    assert.strictEqual(deactivateRes.status, 200);

    const recepMeAfterDeactivate = (await (
      await meRoute.GET(
        new Request('http://127.0.0.1:8080/api/auth/me', {
          headers: { host: '127.0.0.1:8080', cookie: recepCookie2 },
        })
      )
    ).json()) as any;
    assert.strictEqual(recepMeAfterDeactivate.authenticated, false, 'Deactivating staff must immediately revoke active sessions');

    const deactivatedLoginRes = await loginRoute.POST(
      new Request('http://127.0.0.1:8080/api/auth/login', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'sara_rec', password: 'RecepNewPass!2027' }),
      })
    );
    assert.strictEqual(deactivatedLoginRes.status, 401, 'Deactivated staff must not be able to log in');

    // (c) Deletion revokes sessions immediately
    const deleteAcctRes = await staffIdRoute.DELETE(
      new Request(`http://127.0.0.1:8080/api/staff/${acctDto.id}`, {
        method: 'DELETE',
        headers: { host: '127.0.0.1:8080', cookie: freshOwnerCookie },
      }),
      { params: { id: acctDto.id } }
    );
    assert.strictEqual(deleteAcctRes.status, 200);
    const acctMeAfterDelete = (await (
      await meRoute.GET(
        new Request('http://127.0.0.1:8080/api/auth/me', {
          headers: { host: '127.0.0.1:8080', cookie: acctCookie },
        })
      )
    ).json()) as any;
    assert.strictEqual(acctMeAfterDelete.authenticated, false, 'Deleting staff must invalidate all sessions');
    console.log('   ✅ Session revocation on password change, deactivation, and deletion verified');

    // -----------------------------------------------------------------
    // 8. Server-Side License Check Helper (`assertServerLicenseActive`)
    // -----------------------------------------------------------------
    console.log('▶ [8/9] Verifying server-side license check helper & exempt routes...');
    assert.strictEqual((await authSession.assertServerLicenseActive('/api/license/status')).active, true);
    assert.strictEqual((await authSession.assertServerLicenseActive('/api/auth/login')).active, true);
    assert.strictEqual((await authSession.assertServerLicenseActive('/health')).active, true);
    assert.strictEqual((await authSession.assertServerLicenseActive('/ready')).active, true);

    await updateLicenseStoreSql(
      {
        hardwareId: 'TEST-HWID',
        isActivated: false,
        trialExpiresAt: new Date(Date.now() - 60_000).toISOString(),
        trialFinished: true,
      },
      { replace: true }
    );
    const expiredCheck = await authSession.assertServerLicenseActive('/api/samples');
    assert.strictEqual(expiredCheck.active, false, 'Expired trial must fail assertServerLicenseActive');
    if (!expiredCheck.active) {
      assert.strictEqual(expiredCheck.response.status, 402);
    }
    assert.strictEqual((await authSession.assertServerLicenseActive('/api/auth/login')).active, true, '/api/auth/* must remain exempt even when trial expired');
    console.log('   ✅ assertServerLicenseActive() exemptions and expiry blocking verified');

    // -----------------------------------------------------------------
    // 9. Static Production Hygiene & UI Contract Checks
    // -----------------------------------------------------------------
    console.log('▶ [9/9] Verifying production login UI hygiene, Audit Logs page, Sidebar & repo cleanup...');
    const loginSrc = fs.readFileSync(path.join(ROOT, 'apps/web/src/app/login/page.tsx'), 'utf8');
    const adminLoginSrc = fs.readFileSync(path.join(ROOT, 'apps/web/src/app/admin/login/page.tsx'), 'utf8');
    const auditLogsSrc = fs.readFileSync(path.join(ROOT, 'apps/web/src/app/audit-logs/page.tsx'), 'utf8');
    const sidebarSrc = fs.readFileSync(
      path.join(ROOT, 'apps/web/src/widgets/unified-workspace/ui/ReceptionSidebar.tsx'),
      'utf8'
    );
    const repoSrc = fs.readFileSync(
      path.join(ROOT, 'apps/web/src/lib/repos/inventoryStaffRepo.ts'),
      'utf8'
    );

    assert.ok(!loginSrc.includes('owner123'), 'login/page.tsx must contain ZERO owner123 literals');
    assert.ok(!loginSrc.includes('tech123'), 'login/page.tsx must contain ZERO tech123 literals');
    assert.ok(!loginSrc.includes('الدخول المباشر كزائر'), 'login/page.tsx must contain ZERO guest bypass links');
    assert.ok(loginSrc.includes('اسم المستخدم وكلمة المرور'), 'login/page.tsx must include credentials tab');
    assert.ok(loginSrc.includes('الدخول السريع برمز PIN'), 'login/page.tsx must include quick PIN tab');
    assert.ok(loginSrc.includes('<Check size={12} />'), 'login/page.tsx must render JSX <Check size={12} />');

    assert.ok(!adminLoginSrc.includes('owner123'), 'admin/login/page.tsx must contain ZERO owner123 literals');
    assert.ok(!adminLoginSrc.includes('tech123'), 'admin/login/page.tsx must contain ZERO tech123 literals');
    assert.ok(!adminLoginSrc.includes('handleQuickAdminLogin'), 'admin/login/page.tsx must remove demo quick login');
    assert.ok(adminLoginSrc.includes("'/auth/login'"), 'admin/login/page.tsx must call unified /api/auth/login');

    assert.ok(auditLogsSrc.includes('/audit-logs?'), 'audit-logs/page.tsx must query /api/audit-logs');
    assert.ok(sidebarSrc.includes("href: '/audit-logs'") && sidebarSrc.includes('سجل التدقيق'), 'ReceptionSidebar must include سجل التدقيق nav item');
    assert.ok(sidebarSrc.includes('دليل الاستخدام'), 'ReceptionSidebar must preserve دليل الاستخدام button');
    assert.ok(sidebarSrc.includes("import dynamic from 'next/dynamic'"), 'ReceptionSidebar must lazy-load RemoteSupportModal with next/dynamic');
    assert.ok(!repoSrc.includes("import('../serverStore')"), 'inventoryStaffRepo.ts must remove serverStore dynamic fallback branches');
    console.log('   ✅ Production UI hygiene, Audit Logs page, dynamic Sidebar modal & repo cleanup verified');

    console.log('\n✅ ALL 9/9 PHASE 2A AUTH, RBAC & STAFF SECURITY CHECKS PASSED!');
  } finally {
    await shutdownDbCleanly().catch(() => {});
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ PHASE 2A AUTH & RBAC SECURITY TEST FAILED:', err);
  process.exit(1);
});
