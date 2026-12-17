/**
 * Unit & integration tests for Remote Hardware-ID Revocation (GitHub Ed25519-signed revoked.json):
 *  - Verifies 100% safety for existing activated labs (Fail-Open on offline, 404, malformed/tampered manifests, other-HWID bans)
 *  - Verifies CLI commands in scripts/license-keygen.mjs (init, sign, ban, unban, ban-list, ban-check)
 *  - Verifies local sealed persistence of revocation across offline disconnects
 *  - Verifies /api/license/activate blocks old keys while allowing offline unban via a newer LIC2- key
 *  - Verifies online unban when HWID is removed from signed revoked.json
 *  - Verifies TrialLockGuard.tsx UI contracts (REVOKED lock for desktop & LAN without affecting normal LAN/activated labs)
 *
 * Run with: npx tsx tests/unit/remoteLicenseRevocation.test.ts
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '..', '..');
const KEYGEN_SCRIPT = path.join(ROOT, 'scripts', 'license-keygen.mjs');

function runKeygen(args: string[]): any {
  const res = spawnSync(process.execPath, [KEYGEN_SCRIPT, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (res.status !== 0) {
    throw new Error(`license-keygen.mjs ${args.join(' ')} failed: ${res.stderr || res.stdout}`);
  }
  return JSON.parse(res.stdout.trim());
}

function provisionFreshPrismaDb(dbPath: string): void {
  const prismaCli = require.resolve('prisma/build/index.js', { paths: [ROOT] });
  const schemaPath = path.join(ROOT, 'apps', 'web', 'prisma', 'schema.prisma');
  const dbUrl = prepareSqliteFixture(dbPath);

  const res = spawnSync(
    process.execPath,
    [prismaCli, 'db', 'push', '--schema', schemaPath, '--skip-generate', '--accept-data-loss'],
    {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: dbUrl },
      encoding: 'utf8',
      windowsHide: true,
    }
  );
  if (res.status !== 0) {
    throw new Error(`prisma db push failed: ${res.stderr || res.stdout}`);
  }
}

async function startMockRevocationServer(): Promise<{
  url: string;
  setResponse: (status: number, body: string) => void;
  close: () => Promise<void>;
}> {
  let currentStatus = 404;
  let currentBody = 'Not Found';

  const server = http.createServer((_req, res) => {
    res.writeHead(currentStatus, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(currentBody);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');

  return {
    url: `http://127.0.0.1:${addr.port}/revoked.json`,
    setResponse: (status: number, body: string) => {
      currentStatus = status;
      currentBody = body;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`  [PASS] ${name}`);
  };

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-revocation-unit-'));
  const keyDir = path.join(tmpRoot, 'keys');
  const revokedFile = path.join(keyDir, 'revoked.json');
  const dbPath = path.join(tmpRoot, 'test.db');
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(dataDir, { recursive: true });

  let prismaToDisconnect: { $disconnect: () => Promise<void> } | null = null;
  let mockServer: Awaited<ReturnType<typeof startMockRevocationServer>> | null = null;

  try {
    console.log('🧪 Running Remote License Revocation Unit & Integration Tests...\n');

    // 1. Initialize isolated Ed25519 keypair via scripts/license-keygen.mjs
    const initOut = runKeygen(['init', '--dir', keyDir]);
    assert.ok(initOut.publicKeyBase64Der, 'init must output publicKeyBase64Der');

    // Configure environment BEFORE importing app modules
    process.env.LABRYO_LICENSE_PUBLIC_KEY = initOut.publicKeyBase64Der;
    process.env.LABRYO_DATA_DIR = dataDir;
    process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, '/')}`;
    delete process.env.LAB_LAN_CLIENT_MODE;
    delete process.env.LABRYO_DISABLE_REMOTE_REVOCATION;

    provisionFreshPrismaDb(dbPath);
    mockServer = await startMockRevocationServer();
    process.env.LABRYO_REVOCATION_URL = mockServer.url;

    const prismaMod = await import('../../apps/web/src/lib/prisma');
    prismaToDisconnect = prismaMod.prisma;

    const licensing = await import('../../apps/web/src/lib/licensing');
    const revocation = await import('../../apps/web/src/lib/licenseRevocation');
    const statusRoute = await import('../../apps/web/src/app/api/license/status/route');
    const activateRoute = await import('../../apps/web/src/app/api/license/activate/route');

    const machineHwid = licensing.getMachineHWID();
    const otherLabHwid = 'LAB-AAAA-BBBB-CCCC';

    // 2. Activate THIS machine with a valid LIC2- key (simulating an existing activated lab)
    const oldSigned = runKeygen([
      'sign',
      '--dir',
      keyDir,
      '--hwid',
      machineHwid,
      '--tier',
      'LIFETIME',
      '--lab',
      'مختبر الأمل التخصصي',
    ]);
    assert.ok(oldSigned.license.startsWith('LIC2-'));

    const activateReq = new Request('http://127.0.0.1/api/license/activate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ licenseKey: oldSigned.license }),
    });
    const activateRes = await activateRoute.POST(activateReq);
    assert.equal(activateRes.status, 200, 'Initial LIC2 activation must succeed');
    pass('Existing lab activates cleanly with LIC2- key without altering tamperSeal');

    // 3. Fail-Open Safety: 404, tampered JSON, and other-HWID bans NEVER stop an activated lab
    // 3a. HTTP 404 (before revoked.json is ever created on GitHub)
    mockServer.setResponse(404, 'Not Found');
    revocation.resetRevocationCacheForTests();
    let res = await statusRoute.GET(new Request('http://127.0.0.1/api/license/status?refreshRevocation=1'));
    let body = await res.json();
    assert.equal(body.status, 'ACTIVE', 'HTTP 404 must keep activated lab ACTIVE');
    assert.equal(body.isLicensed, true);

    // 3b. Forged / tampered manifest attempting to ban THIS machine with invalid signature
    const forgedManifest = {
      version: 1,
      updatedAt: new Date().toISOString(),
      entries: [
        {
          hwidHash: licensing.hashHardwareIdForRevocation(machineHwid),
          revokedAt: new Date().toISOString(),
          reason: 'Forged attack',
        },
      ],
      signature: Buffer.from('forged-invalid-signature').toString('base64url'),
    };
    assert.equal(
      licensing.verifyRevocationManifest(forgedManifest).valid,
      false,
      'Forged revocation manifest must fail Ed25519 verification'
    );
    mockServer.setResponse(200, JSON.stringify(forgedManifest));
    revocation.resetRevocationCacheForTests();
    res = await statusRoute.GET(new Request('http://127.0.0.1/api/license/status?refreshRevocation=1'));
    body = await res.json();
    assert.equal(body.status, 'ACTIVE', 'Forged manifest must NEVER lock an activated lab');
    assert.equal(body.isLicensed, true);

    // 3c. Valid signed manifest banning ONLY another lab (NOT this machine)
    const banOther = runKeygen([
      'ban',
      '--dir',
      keyDir,
      '--file',
      revokedFile,
      '--hwid',
      otherLabHwid,
      '--reason',
      'اشتراك منتهي',
    ]);
    assert.equal(banOther.totalBanned, 1);
    const rawRevokedJson = fs.readFileSync(revokedFile, 'utf8');
    assert.ok(!rawRevokedJson.includes(otherLabHwid), 'Plain HWID must NEVER appear in revoked.json (SHA-256 only)');
    assert.ok(licensing.verifyRevocationManifest(JSON.parse(rawRevokedJson)).valid);

    mockServer.setResponse(200, rawRevokedJson);
    revocation.resetRevocationCacheForTests();
    res = await statusRoute.GET(new Request('http://127.0.0.1/api/license/status?refreshRevocation=1'));
    body = await res.json();
    assert.equal(body.status, 'ACTIVE', 'Banning another lab must NEVER affect this activated lab');
    assert.equal(body.isLicensed, true);

    const checkOther = runKeygen(['ban-check', '--dir', keyDir, '--file', revokedFile, '--hwid', otherLabHwid]);
    const checkSelf = runKeygen(['ban-check', '--dir', keyDir, '--file', revokedFile, '--hwid', machineHwid]);
    assert.equal(checkOther.isBanned, true);
    assert.equal(checkSelf.isBanned, false);
    pass('Fail-Open safety verified: 404, forged signatures, and other-HWID bans never affect activated labs');

    // 4. Remote Ban of THIS machine + Offline Persistence
    await new Promise((r) => setTimeout(r, 25)); // ensure revokedAt > oldSigned.issuedAt
    const banSelf = runKeygen([
      'ban',
      '--dir',
      keyDir,
      '--file',
      revokedFile,
      '--hwid',
      machineHwid,
      '--reason',
      'تم الإيقاف لعدم تسديد الاشتراك',
    ]);
    assert.equal(banSelf.totalBanned, 2);
    const bannedManifestStr = fs.readFileSync(revokedFile, 'utf8');
    mockServer.setResponse(200, bannedManifestStr);
    revocation.resetRevocationCacheForTests();

    res = await statusRoute.GET(new Request('http://127.0.0.1/api/license/status?refreshRevocation=1'));
    body = await res.json();
    assert.equal(body.status, 'REVOKED', 'Banned machine must receive status=REVOKED');
    assert.equal(body.isRevoked, true);
    assert.equal(body.isLicensed, false);
    assert.equal(body.revokedReason, 'تم الإيقاف لعدم تسديد الاشتراك');

    // Simulate going 100% OFFLINE (point URL to dead port / disable remote fetch + clear memory cache)
    const savedUrl = process.env.LABRYO_REVOCATION_URL;
    process.env.LABRYO_DISABLE_REMOTE_REVOCATION = '1';
    revocation.resetRevocationCacheForTests();

    res = await statusRoute.GET(new Request('http://127.0.0.1/api/license/status'));
    body = await res.json();
    assert.equal(body.status, 'REVOKED', 'Sealed local revocation must persist even when client disconnects internet');
    assert.equal(body.isRevoked, true);
    assert.equal(body.isLicensed, false);
    pass('Remote ban locks target machine and persists locally even after internet is disconnected');

    // 5. Anti-Bypass on /api/license/activate & Offline Unban via fresh LIC2- key
    const replayOldRes = await activateRoute.POST(
      new Request('http://127.0.0.1/api/license/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ licenseKey: oldSigned.license }),
      })
    );
    assert.equal(replayOldRes.status, 403, 'Re-entering an older LIC2- key must be rejected while revoked');

    await new Promise((r) => setTimeout(r, 25)); // ensure new key issuedAt > revokedAt
    const freshSigned = runKeygen([
      'sign',
      '--dir',
      keyDir,
      '--hwid',
      machineHwid,
      '--tier',
      'LIFETIME',
      '--lab',
      'مختبر الأمل التخصصي',
    ]);
    const unbanOfflineRes = await activateRoute.POST(
      new Request('http://127.0.0.1/api/license/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ licenseKey: freshSigned.license }),
      })
    );
    assert.equal(unbanOfflineRes.status, 200, 'Newer LIC2- key (issuedAt > revokedAt) must unlock immediately offline');

    res = await statusRoute.GET(new Request('http://127.0.0.1/api/license/status'));
    body = await res.json();
    assert.equal(body.status, 'ACTIVE', 'Status must return ACTIVE immediately after offline unban key');
    assert.equal(body.isLicensed, true);
    pass('Old license replay blocked (HTTP 403) while newer LIC2- key unlocks immediately offline');

    // 6. Online Unban via license-keygen.mjs unban
    delete process.env.LABRYO_DISABLE_REMOTE_REVOCATION;
    process.env.LABRYO_REVOCATION_URL = savedUrl;

    // Ban again AFTER freshSigned.issuedAt
    await new Promise((r) => setTimeout(r, 25));
    runKeygen([
      'ban',
      '--dir',
      keyDir,
      '--file',
      revokedFile,
      '--hwid',
      machineHwid,
      '--reason',
      'إيقاف مؤقت',
    ]);
    mockServer.setResponse(200, fs.readFileSync(revokedFile, 'utf8'));
    revocation.resetRevocationCacheForTests();

    res = await statusRoute.GET(new Request('http://127.0.0.1/api/license/status?refreshRevocation=1'));
    body = await res.json();
    assert.equal(body.status, 'REVOKED', 'Re-banning with newer revokedAt must lock again');

    // Now run unban command and serve clean manifest
    await new Promise((r) => setTimeout(r, 25));
    const unbanOut = runKeygen(['unban', '--dir', keyDir, '--file', revokedFile, '--hwid', machineHwid]);
    assert.equal(unbanOut.removed, true);
    assert.equal(unbanOut.totalBanned, 1, 'Other banned lab must remain in manifest');
    mockServer.setResponse(200, fs.readFileSync(revokedFile, 'utf8'));
    revocation.resetRevocationCacheForTests();

    res = await statusRoute.GET(new Request('http://127.0.0.1/api/license/status?refreshRevocation=1'));
    body = await res.json();
    assert.equal(body.status, 'ACTIVE', 'Removing HWID from signed manifest must automatically unban online');
    assert.equal(body.isLicensed, true);

    const listOut = runKeygen(['ban-list', '--dir', keyDir, '--file', revokedFile]);
    assert.equal(listOut.signatureValid, true);
    assert.equal(listOut.totalBanned, 1);
    pass('Online unban automatically clears local revocation and restores ACTIVE state');

    // 7. TrialLockGuard.tsx UI contract checks
    const guardSrc = fs.readFileSync(
      path.join(ROOT, 'apps', 'web', 'src', 'components', 'TrialLockGuard.tsx'),
      'utf8'
    );
    assert.ok(guardSrc.includes("status === 'REVOKED'"), 'TrialLockGuard must detect status === REVOKED');
    assert.ok(guardSrc.includes('تم إيقاف هذه النسخة من قِبل الإدارة'), 'TrialLockGuard must render revocation heading');
    assert.ok(guardSrc.includes('refreshRevocation=1'), 'TrialLockGuard must offer one-click revocation recheck');
    assert.ok(
      guardSrc.includes('if (isPublicRoute || (!isDesktop && !isRevoked))'),
      'Non-desktop LAN browsers must remain untouched unless explicitly REVOKED'
    );
    pass('TrialLockGuard.tsx enforces REVOKED across desktop & LAN while leaving normal LAN/activated labs untouched');

    console.log(`\n✅ remoteLicenseRevocation.test.ts: All ${passed}/${passed} checks passed!`);
  } finally {
    if (mockServer) {
      await mockServer.close();
    }
    if (prismaToDisconnect) {
      try {
        await prismaToDisconnect.$disconnect();
      } catch {}
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('\n❌ remoteLicenseRevocation.test.ts failed:', err);
  process.exit(1);
});
