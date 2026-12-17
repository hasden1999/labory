/**
 * Hardened Backup Security & Isolation Suite (Batch 4 / AUD-101):
 * Strictly isolated inside `os.tmpdir()` — never reads or modifies repo `apps/web/prisma/lab.db`.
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

async function runTests() {
  console.log('--- Running Hardened Backup Security Tests (OS TMPDIR Isolated) ---');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-backup-sec-'));
  const tmpDbPath = path.join(tmpDir, 'lab.db');
  const prevEnv = {
    LABRYO_DATA_DIR: process.env.LABRYO_DATA_DIR,
    DATABASE_URL: process.env.DATABASE_URL,
    BACKUP_ADMIN_SECRET: process.env.BACKUP_ADMIN_SECRET,
    LAB_LAN_CLIENT_MODE: process.env.LAB_LAN_CLIENT_MODE,
    LABRYO_TRUSTED_PROXY_ACTIVE: process.env.LABRYO_TRUSTED_PROXY_ACTIVE,
    LABRYO_PEER_HMAC_KEY: process.env.LABRYO_PEER_HMAC_KEY,
  };

  delete process.env.LAB_LAN_CLIENT_MODE;
  delete process.env.BACKUP_ADMIN_SECRET;
  delete process.env.LABRYO_TRUSTED_PROXY_ACTIVE;
  delete process.env.LABRYO_PEER_HMAC_KEY;
  process.env.LABRYO_DATA_DIR = tmpDir;
  process.env.DATABASE_URL = `file:${tmpDbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000`;

  pushSchemaToTempDb(tmpDbPath);

  const { isLocalLoopbackRequest } = await import('../../apps/web/src/lib/backupSecurity');
  const {
    getOrCreateBackupSecret,
    createBackupSessionToken,
    verifyBackupSessionTokenSync,
  } = await import('../../apps/web/src/lib/backupAuth');
  const { verifyBackupSessionToken } = await import('../../apps/web/src/lib/backupTokenUtils');
  const { restoreBackupUnified } = await import('../../apps/web/src/lib/backupEngine');
  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');

  try {
    const secret = getOrCreateBackupSecret();
    assert.ok(secret && secret.length >= 32, 'Secret must be at least 32 characters');

    const validToken = await createBackupSessionToken(secret);
    assert.ok(validToken.startsWith('lbs1.'), 'Token must start with lbs1.');

    // 1. Verify valid token in sync and async
    assert.strictEqual(verifyBackupSessionTokenSync(validToken, secret), true, 'Valid token must verify synchronously');
    assert.strictEqual(await verifyBackupSessionToken(validToken, secret), true, 'Valid token must verify asynchronously');

    // 2. Bearer prefix normalization
    assert.strictEqual(verifyBackupSessionTokenSync(`Bearer ${validToken}`, secret), true);
    assert.strictEqual(await verifyBackupSessionToken(`Bearer ${validToken}`, secret), true);

    // 3. Reject fake token with fake signature
    const fakeToken = 'lbs1.1730680000000.abcd1234abcd1234.0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    assert.strictEqual(verifyBackupSessionTokenSync(fakeToken, secret), false, 'Fake token must be rejected');
    assert.strictEqual(await verifyBackupSessionToken(fakeToken, secret), false, 'Fake token must be rejected in Web Crypto');

    // 4. Reject tampered signature
    const tamperedToken = validToken.slice(0, -4) + 'ffff';
    assert.strictEqual(verifyBackupSessionTokenSync(tamperedToken, secret), false, 'Tampered token must be rejected');
    assert.strictEqual(await verifyBackupSessionToken(tamperedToken, secret), false, 'Tampered token must be rejected in Web Crypto');

    // 5. Loopback request guard - Localhost allowed
    const localReq = new Request('http://localhost:3000/api/backup', {
      headers: {
        host: 'localhost:3000',
        authorization: `Bearer ${validToken}`,
      },
    });
    assert.strictEqual(isLocalLoopbackRequest(localReq), true, 'Localhost request with valid token must pass');

    // 6. Loopback request guard - Reject LAN IP
    const lanReq = new Request('http://192.168.1.150:3000/api/backup', {
      headers: {
        host: '192.168.1.150:3000',
        authorization: `Bearer ${validToken}`,
      },
    });
    assert.strictEqual(isLocalLoopbackRequest(lanReq), false, 'LAN host request must be rejected');

    // 7. Loopback request guard - Reject foreign Origin
    const foreignOriginReq = new Request('http://localhost:3000/api/backup', {
      headers: {
        host: 'localhost:3000',
        origin: 'http://evil.example.com',
        authorization: `Bearer ${validToken}`,
      },
    });
    assert.strictEqual(isLocalLoopbackRequest(foreignOriginReq), false, 'Foreign origin must be rejected');

    // 8. Restore integrity validation in isolated temp SQLite DB
    await initDbWAL();
    const invalidJson = await restoreBackupUnified({
      kind: 'jsonText',
      jsonText: '{"corrupted": true}',
    });
    assert.strictEqual(invalidJson.success, false, 'Invalid backup structure must be rejected');

    for (let i = 0; i < 8; i++) {
      await prisma.patient.create({
        data: {
          id: `pat-sec-${i}`,
          name: `مريض أمان ${i}`,
          gender: 'ذكر',
        },
      });
      await prisma.sample.create({
        data: {
          id: `sample-sec-${i}`,
          sampleNumber: 9000 + i,
          patientId: `pat-sec-${i}`,
          status: 'COMPLETED',
          priceTotal: 10000,
          paidAmount: 10000,
          remainingAmount: 0,
          paymentMethod: 'نقداً',
        },
      });
    }

    const blankWipePayload = JSON.stringify({
      patients: [],
      samples: [],
      settings: { labName: 'PWNED-BY-LAN' },
    });
    const wipeResult = await restoreBackupUnified({
      kind: 'jsonText',
      jsonText: blankWipePayload,
    });
    assert.strictEqual(wipeResult.success, false, 'Blank wipe attack must be rejected');

    console.log('[PASS] All Hardened Backup Security Tests Passed Successfully!');
  } finally {
    await shutdownDbCleanly();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }

  process.exit(0);
}

runTests().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
