/**
 * Independent Phase 4 Verification Suite:
 * - Loopback & Proxy-Header Fail-Closed Guard (middleware + backupSecurity + session)
 * - Atomic `VACUUM INTO` `.labbak` Backup + `PRAGMA quick_check` + Count Parity + Retention
 * - AES-256-GCM Encryption, Passphrase/Tamper Rejection, Restore Swap & Blank-Wipe Protection
 * - Non-Blocking Async Shift-Close Backup Trigger & Status Endpoint
 * - SQLite Log Retention Pruning (`DeviceRawLog`, `Session`, `OutboxJob`) & `.unref()` Scheduler
 * - Desktop `UpdateService.quitAndInstall()` Quiescence-Before-Backup Ordering
 *
 * Strictly isolated against temporary directories inside `os.tmpdir()`.
 * Never reads or modifies production `apps/web/prisma/lab.db` or `apps/web/data/`.
 *
 * Run with: npx tsx tests/security/phase4_backup_and_retention.test.ts
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import Module from 'node:module';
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

async function seedLabRecords(prisma: any): Promise<void> {
  await prisma.settings.upsert({
    where: { id: 'singleton' },
    update: { labName: 'مختبر الاختبار الذري', phone: '07700000000' },
    create: {
      id: 'singleton',
      labName: 'مختبر الاختبار الذري',
      phone: '07700000000',
      reportFooter: 'تقرير مختبري تجريبي',
    },
  });

  await prisma.staff.upsert({
    where: { id: 'staff-qa-1' },
    update: {},
    create: {
      id: 'staff-qa-1',
      name: 'QA Operator',
      username: 'qa_operator',
      passwordHash: 'hash_qa',
      role: 'ADMIN',
      active: true,
    },
  });

  await prisma.testCatalog.upsert({
    where: { id: 'test-cbc' },
    update: {},
    create: {
      id: 'test-cbc',
      code: 'CBC',
      name: 'Complete Blood Count',
      category: 'Hematology',
      price: 15000,
      unit: '10^9/L',
      refRangeText: '4-11',
    },
  });

  for (let i = 1; i <= 7; i++) {
    const pid = `pat-qa-${i}`;
    const sid = `smp-qa-${i}`;
    await prisma.patient.create({
      data: {
        id: pid,
        name: `مريض اختبار ${i}`,
        normalizedName: `مريض اختبار ${i}`,
        phone: `0770123400${i}`,
        normalizedPhone: `0770123400${i}`,
        age: 20 + i,
        gender: i % 2 === 0 ? 'أنثى' : 'ذكر',
      },
    });
    await prisma.sample.create({
      data: {
        id: sid,
        sampleNumber: 100 + i,
        patientId: pid,
        status: 'READY',
        priceTotal: 15000,
        paidAmount: 15000,
        remainingAmount: 0,
        paymentStatus: 'PAID',
        paymentMethod: 'نقداً',
        tests: {
          create: {
            id: `st-qa-${i}`,
            testId: 'test-cbc',
            priceAtTime: 15000,
            resultValue: String(5 + i * 0.5),
            status: 'COMPLETED',
          },
        },
      },
    });
  }

  for (let i = 1; i <= 4; i++) {
    await prisma.financialTransaction.create({
      data: {
        id: `fin-qa-${i}`,
        voucherNumber: 1000 + i,
        patientId: `pat-qa-${i}`,
        sampleId: `smp-qa-${i}`,
        type: 'INCOME_SAMPLE',
        amount: 15000,
        paymentMethod: 'نقداً',
        description: `دفعة QA ${i}`,
      },
    });
  }
}

async function runTests() {
  console.log('==================================================================');
  console.log('🛡️  INDEPENDENT PHASE 4 VERIFICATION SUITE (OS TMPDIR ISOLATED)');
  console.log('==================================================================\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-phase4-qa-'));
  const tmpDbPath = path.join(tmpDir, 'lab.db');
  const tmpDbUrl = `file:${tmpDbPath.replace(/\\/g, '/')}`;

  // Configure isolated environment BEFORE importing any app/lib module
  process.env.LABRYO_DATA_DIR = tmpDir;
  process.env.DATABASE_URL = tmpDbUrl;
  delete process.env.LAB_LAN_CLIENT_MODE;
  delete process.env.LAB_DISABLE_DB_LOCK;
  delete process.env.NEXT_PHASE;
  delete process.env.BACKUP_ADMIN_SECRET;
  delete process.env.BACKUP_ENCRYPTION_KEY;

  pushSchemaToTempDb(tmpDbPath);

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const { NextRequest } = await import('next/server');
  const { middleware } = await import('../../apps/web/src/middleware');
  const { isStrictLoopbackAccessRequest, isLocalLoopbackRequest } = await import(
    '../../apps/web/src/lib/backupSecurity'
  );
  const { GET: sessionGet } = await import('../../apps/web/src/app/api/backup/session/route');
  const { GET: listGet } = await import('../../apps/web/src/app/api/backup/list/route');
  const { POST: snapshotPost } = await import('../../apps/web/src/app/api/backup/snapshot/route');
  const { GET: backupRootGet, POST: backupRootPost } = await import(
    '../../apps/web/src/app/api/backup/route'
  );
  const { GET: exportGet } = await import('../../apps/web/src/app/api/backup/export/route');
  const { POST: restorePost } = await import('../../apps/web/src/app/api/backup/restore/route');
  const { GET: statusGet } = await import('../../apps/web/src/app/api/backup/status/route');
  const { POST: closeShiftPost } = await import(
    '../../apps/web/src/app/api/financials/shifts/close/route'
  );
  const {
    createBackupSnapshotUnified,
    extractLabbakToTempDb,
    readLabbakHeader,
    listBackupSnapshotsUnified,
    triggerAsyncBackupJob,
    queryBackupCoreCounts,
  } = await import('../../apps/web/src/lib/backupEngine');
  const {
    runRetentionCleanup,
    startRetentionScheduler,
    stopRetentionScheduler,
    getRetentionStatus,
  } = await import('../../apps/web/src/lib/retention');

  // Re-clear secrets in case dotenv loaded repo .env during module import
  delete process.env.BACKUP_ADMIN_SECRET;
  delete process.env.BACKUP_ENCRYPTION_KEY;

  try {
    await initDbWAL();
    const dbList = await prisma.$queryRawUnsafe<Array<{ name: string; file: string }>>(
      'PRAGMA database_list;'
    );
    const mainDbFile = path.resolve(String(dbList.find((d) => d.name === 'main')?.file || ''));
    assert.strictEqual(
      mainDbFile.toLowerCase(),
      path.resolve(tmpDbPath).toLowerCase(),
      'Prisma must strictly isolate to temporary os.tmpdir() DB'
    );
    await seedLabRecords(prisma);

    // -------------------------------------------------------------------
    // 1. Loopback & Proxy-Header Fail-Closed Guard (Session + Middleware)
    // -------------------------------------------------------------------
    console.log('▶ [1/6] Verifying strict loopback & middleware fail-closed backup security...');

    for (const hdr of [
      'x-forwarded-for',
      'x-forwarded-host',
      'x-real-ip',
      'forwarded',
      'cf-connecting-ip',
      'true-client-ip',
    ]) {
      const spoofedSessionReq = new Request('http://127.0.0.1:3000/api/backup/session', {
        headers: { host: '127.0.0.1:3000', [hdr]: '127.0.0.1' },
      });
      assert.strictEqual(
        isStrictLoopbackAccessRequest(spoofedSessionReq),
        false,
        `Proxy header ${hdr} must be rejected by isStrictLoopbackAccessRequest`
      );
      const res = await sessionGet(spoofedSessionReq);
      assert.strictEqual(res.status, 403, `Session GET with ${hdr} must return 403`);

      const mwReq = new NextRequest('http://127.0.0.1:3000/api/backup/session', {
        headers: { host: '127.0.0.1:3000', [hdr]: '127.0.0.1' },
      });
      const mwRes = await middleware(mwReq);
      assert.strictEqual(mwRes.status, 403, `Middleware with ${hdr} must return 403`);
    }

    for (const badReq of [
      new Request('http://192.168.1.50:3000/api/backup/session', {
        headers: { host: '192.168.1.50:3000' },
      }),
      new Request('http://0.0.0.0:3000/api/backup/session', {
        headers: { host: '0.0.0.0:3000' },
      }),
      new Request('http://127.0.0.1:3000/api/backup/session', {
        headers: { host: '127.0.0.1:3000', origin: 'http://evil-lan.local' },
      }),
      new Request('http://127.0.0.1:3000/api/backup/session', {
        headers: { host: '127.0.0.1:3000', referer: 'http://192.168.1.99:3000/settings' },
      }),
    ]) {
      assert.strictEqual(
        isStrictLoopbackAccessRequest(badReq),
        false,
        `Non-loopback origin/host/url must fail: ${badReq.url}`
      );
    }

    const remoteSocketReq: any = new Request('http://127.0.0.1:3000/api/backup/session', {
      headers: { host: '127.0.0.1:3000' },
    });
    remoteSocketReq.ip = '192.168.1.44';
    assert.strictEqual(
      isStrictLoopbackAccessRequest(remoteSocketReq),
      false,
      'Non-loopback socket IP must be rejected even with localhost Host'
    );

    // Valid loopback session issue without BACKUP_ADMIN_SECRET (desktop secret file mode)
    const validSessionRes = await sessionGet(
      new Request('http://127.0.0.1:3000/api/backup/session', {
        headers: { host: '127.0.0.1:3000' },
      })
    );
    assert.strictEqual(validSessionRes.status, 200, 'Loopback session generation must succeed');
    const sessionData = (await validSessionRes.json()) as { success: boolean; token: string };
    assert.strictEqual(sessionData.success, true);
    assert.ok(sessionData.token.startsWith('lbs1.'), 'Session token must carry lbs1. prefix');
    assert.ok(
      fs.existsSync(path.join(tmpDir, 'secrets', 'backup.key')),
      'Desktop backup secret key file must persist inside LABRYO_DATA_DIR/secrets/backup.key'
    );

    const loopbackHeaders = {
      host: '127.0.0.1:3000',
      'x-backup-token': sessionData.token,
    };
    const bearerLoopbackReq = new Request('http://127.0.0.1:3000/api/backup/list', {
      headers: { host: '127.0.0.1:3000', authorization: `Bearer ${sessionData.token}` },
    });
    assert.strictEqual(
      isLocalLoopbackRequest(bearerLoopbackReq),
      true,
      'Authorization: Bearer lbs1.... must validate on strict loopback'
    );

    // Edge Middleware in desktop mode (when Edge runtime lacks BACKUP_ADMIN_SECRET env var):
    // - loopback + valid lbs1. format -> passes through (NextResponse.next)
    // - unauthenticated -> 503 fail closed
    // - non-loopback with lbs1. -> 403 fail closed
    const cachedSecret = process.env.BACKUP_ADMIN_SECRET;
    delete process.env.BACKUP_ADMIN_SECRET;

    const mwAllow = await middleware(
      new NextRequest('http://127.0.0.1:3000/api/backup/list', { headers: loopbackHeaders })
    );
    assert.strictEqual(mwAllow.headers.get('x-middleware-next'), '1', 'Loopback lbs1. must pass Edge middleware to Node verifier');

    const mwUnauth = await middleware(
      new NextRequest('http://127.0.0.1:3000/api/backup/list', {
        headers: { host: '127.0.0.1:3000' },
      })
    );
    assert.strictEqual(mwUnauth.status, 503, 'Missing token with unset BACKUP_ADMIN_SECRET must fail closed (503)');

    const mwLanToken = await middleware(
      new NextRequest('http://192.168.1.10:3000/api/backup/list', {
        headers: { host: '192.168.1.10:3000', 'x-backup-token': sessionData.token },
      })
    );
    assert.strictEqual(mwLanToken.status, 403, 'Non-loopback lbs1. token must be rejected by middleware (403)');

    // Restore secret in env & verify tampered lbs1. token fails HMAC verification with 403
    if (cachedSecret) process.env.BACKUP_ADMIN_SECRET = cachedSecret;
    const tamperedToken = sessionData.token.slice(0, -4) + 'dead';
    const mwTampered = await middleware(
      new NextRequest('http://127.0.0.1:3000/api/backup/list', {
        headers: { host: '127.0.0.1:3000', 'x-backup-token': tamperedToken },
      })
    );
    assert.strictEqual(mwTampered.status, 403, 'Tampered lbs1. token must be rejected (403)');

    // Stop scheduler created inside sessionGet until explicit scheduler test
    stopRetentionScheduler();
    console.log('   ✅ Loopback, proxy-header & middleware checks passed');

    // -------------------------------------------------------------------
    // 2. Atomic VACUUM INTO `.labbak` + PRAGMA quick_check + Retention
    // -------------------------------------------------------------------
    console.log('▶ [2/6] Verifying atomic VACUUM INTO .labbak snapshot, quick_check & pruning...');

    const snapRes = await snapshotPost(
      new Request('http://127.0.0.1:3000/api/backup/snapshot', {
        method: 'POST',
        headers: { ...loopbackHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({ label: 'qa_one', maxKeep: 3 }),
      })
    );
    assert.strictEqual(snapRes.status, 200);
    const snap1 = (await snapRes.json()) as any;
    assert.strictEqual(snap1.success, true);
    assert.strictEqual(snap1.format, 'labbak');
    assert.strictEqual(snap1.encrypted, true, 'Batch 4 (AUD-13): Default backup snapshots must be encrypted');
    assert.strictEqual(snap1.quickCheck, 'ok');
    assert.deepStrictEqual(snap1.counts, { Patient: 7, Sample: 7, FinancialTransaction: 4 });

    // Create 3 more snapshots with maxKeep=3 -> total kept must be 3
    for (let i = 2; i <= 4; i++) {
      await new Promise((r) => setTimeout(r, 20));
      await createBackupSnapshotUnified({ label: `qa_${i}`, maxKeep: 3 });
    }
    const listRes = await listGet(
      new Request('http://127.0.0.1:3000/api/backup/list', { headers: loopbackHeaders })
    );
    assert.strictEqual(listRes.status, 200);
    const listed = (await listRes.json()) as any[];
    assert.strictEqual(listed.length, 3, 'Snapshot retention maxKeep=3 must prune older files');
    assert.ok(listed.every((x) => x.format === 'labbak' && x.quickCheck === 'ok'));

    // Also verify GET /api/backup?fileName=... returns JSON labbak-ref by default vs binary download=1
    const refRes = await backupRootGet(
      new Request(`http://127.0.0.1:3000/api/backup?fileName=${encodeURIComponent(listed[0].fileName)}`, {
        headers: loopbackHeaders,
      })
    );
    assert.strictEqual(refRes.status, 200);
    const refBody = (await refRes.json()) as any;
    assert.strictEqual(refBody.format, 'labbak-ref');
    assert.strictEqual(refBody.fileName, listed[0].fileName);

    const binRes = await backupRootGet(
      new Request(
        `http://127.0.0.1:3000/api/backup?fileName=${encodeURIComponent(listed[0].fileName)}&download=1`,
        { headers: loopbackHeaders }
      )
    );
    assert.strictEqual(binRes.status, 200);
    const binBuf = Buffer.from(await binRes.arrayBuffer());
    assert.strictEqual(binBuf.subarray(0, 8).toString('ascii'), 'LABRYOBK');
    console.log('   ✅ VACUUM INTO, PRAGMA quick_check, count parity & snapshot pruning passed');

    // -------------------------------------------------------------------
    // 3. AES-256-GCM Export, Tamper Detection, Restore & Blank-Wipe Guard
    // -------------------------------------------------------------------
    console.log('▶ [3/6] Verifying AES-256-GCM .labbak export, tamper/wrong-passphrase rejection, blank-wipe guard & restore...');

    const encExportRes = await exportGet(
      new Request('http://127.0.0.1:3000/api/backup/export?format=labbak&encrypt=1', {
        headers: { ...loopbackHeaders, 'x-backup-passphrase': 'StrongPass!2026' },
      })
    );
    assert.strictEqual(encExportRes.status, 200);
    assert.strictEqual(encExportRes.headers.get('x-backup-format'), 'labbak');
    assert.strictEqual(encExportRes.headers.get('x-backup-encrypted'), '1');
    assert.strictEqual(encExportRes.headers.get('x-backup-quickcheck'), 'ok');
    const encLabbakBuf = Buffer.from(await encExportRes.arrayBuffer());
    assert.strictEqual(encLabbakBuf.subarray(0, 8).toString('ascii'), 'LABRYOBK');

    // Batch 4 (AUD-13 / AUD-15): Bare GET /api/backup/export defaults to encrypted .labbak,
    // explicit ?format=json is disabled (400), and internal JSON helper strips passwordHash.
    const defaultExportRes = await exportGet(
      new Request('http://127.0.0.1:3000/api/backup/export', { headers: loopbackHeaders })
    );
    assert.strictEqual(defaultExportRes.status, 200);
    assert.strictEqual(defaultExportRes.headers.get('x-backup-format'), 'labbak');
    assert.strictEqual(defaultExportRes.headers.get('x-backup-encrypted'), '1');

    const jsonDisabledRes = await exportGet(
      new Request('http://127.0.0.1:3000/api/backup/export?format=json', { headers: loopbackHeaders })
    );
    assert.strictEqual(jsonDisabledRes.status, 400, 'Full JSON export must be disabled in favor of .labbak');

    const { exportFullStoreJsonFromSqlite } = await import('../../apps/web/src/lib/backupEngine');
    const { store: exportedJson } = await exportFullStoreJsonFromSqlite();
    const exportedJsonText = JSON.stringify(exportedJson);
    assert.strictEqual(exportedJson.patients.length, 7);
    assert.strictEqual(exportedJson.samples.length, 7);
    assert.strictEqual(exportedJson.financialTransactions.length, 4);
    assert.ok(
      exportedJson.staff.every((s: any) => s.passwordHash === undefined),
      'AUD-15: Staff passwordHash must never appear in legacy JSON export'
    );

    // Inspect header metadata and verify wrong password rejection
    const tmpEncPath = path.join(tmpDir, 'exported_enc.labbak');
    fs.writeFileSync(tmpEncPath, encLabbakBuf);
    const parsedHeader = readLabbakHeader(tmpEncPath);
    assert.ok(parsedHeader && parsedHeader.encrypted && parsedHeader.header.algorithm === 'aes-256-gcm');

    const wrongPassRes = await restorePost(
      new Request('http://127.0.0.1:3000/api/backup/restore', {
        method: 'POST',
        headers: {
          ...loopbackHeaders,
          'content-type': 'application/octet-stream',
          'x-backup-passphrase': 'WrongPassword!',
        },
        body: new Uint8Array(encLabbakBuf),
      })
    );
    assert.strictEqual(wrongPassRes.status, 400, 'Wrong AES-GCM passphrase must fail with 400');

    // Bit-flip ciphertext byte -> AES-GCM AuthTag rejection
    const tamperedCipherBuf = Buffer.from(encLabbakBuf);
    const cipherByteIdx = parsedHeader!.dataOffset + 8;
    tamperedCipherBuf[cipherByteIdx] ^= 0xff;
    const tamperCipherRes = await restorePost(
      new Request('http://127.0.0.1:3000/api/backup/restore', {
        method: 'POST',
        headers: {
          ...loopbackHeaders,
          'content-type': 'application/octet-stream',
          'x-backup-passphrase': 'StrongPass!2026',
        },
        body: new Uint8Array(tamperedCipherBuf),
      })
    );
    assert.strictEqual(tamperCipherRes.status, 400, 'Tampered ciphertext must fail AES-GCM verification');

    // Tamper AAD header byte without changing payload length -> AAD check rejection
    const tamperedAadBuf = Buffer.from(encLabbakBuf);
    tamperedAadBuf[20] ^= 0x01;
    const tamperAadRes = await restorePost(
      new Request('http://127.0.0.1:3000/api/backup/restore', {
        method: 'POST',
        headers: {
          ...loopbackHeaders,
          'content-type': 'application/octet-stream',
          'x-backup-passphrase': 'StrongPass!2026',
        },
        body: new Uint8Array(tamperedAadBuf),
      })
    );
    assert.strictEqual(tamperAadRes.status, 400, 'Tampered header AAD must fail verification');

    // Blank-wipe protection for JSON restore directly against SQLite counts
    const emptyJsonRestoreRes = await restorePost(
      new Request('http://127.0.0.1:3000/api/backup/restore', {
        method: 'POST',
        headers: { ...loopbackHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({
          patients: [],
          samples: [],
          settings: exportedJson.settings,
        }),
      })
    );
    assert.strictEqual(
      emptyJsonRestoreRes.status,
      400,
      'Blank-wipe protection must block 0-row JSON restore when SQLite has >5 rows even if RAM store is empty'
    );

    // Blank-wipe protection for empty .labbak archive
    const blankDir = path.join(tmpDir, 'blank_src');
    fs.mkdirSync(blankDir, { recursive: true });
    const blankDbPath = path.join(blankDir, 'blank.db');
    pushSchemaToTempDb(blankDbPath);
    const { sealSqliteToLabbakFile } = await import('../../apps/web/src/lib/backupEngine');
    const blankLabbakPath = path.join(blankDir, 'blank.labbak');
    // Compute raw seal of empty valid schema DB
    const { verifySqliteFileIntegrity } = await import('../../apps/web/src/lib/backupEngine');
    const blankInfo = await verifySqliteFileIntegrity(blankDbPath);
    await sealSqliteToLabbakFile(blankDbPath, blankLabbakPath, {
      quickCheck: blankInfo.quickCheck,
      counts: blankInfo.counts,
      schemaVersion: blankInfo.schemaVersion,
    });
    const emptyLabbakRes = await restorePost(
      new Request('http://127.0.0.1:3000/api/backup/restore', {
        method: 'POST',
        headers: { ...loopbackHeaders, 'content-type': 'application/octet-stream' },
        body: new Uint8Array(fs.readFileSync(blankLabbakPath)),
      })
    );
    assert.strictEqual(
      emptyLabbakRes.status,
      400,
      'Blank-wipe protection must reject 0-row .labbak archive against populated SQLite DB'
    );

    // Mutate live DB (delete 2 patients & 2 samples, insert bogus patient)
    await prisma.sampleTest.deleteMany({ where: { sampleId: { in: ['smp-qa-6', 'smp-qa-7'] } } });
    await prisma.sample.deleteMany({ where: { id: { in: ['smp-qa-6', 'smp-qa-7'] } } });
    await prisma.patient.deleteMany({ where: { id: { in: ['pat-qa-6', 'pat-qa-7'] } } });
    await prisma.patient.create({
      data: {
        id: 'pat-bogus-99',
        name: 'مريض طارئ بعد النسخة',
        normalizedName: 'مريض طارئ بعد النسخة',
        phone: '07709999999',
        normalizedPhone: '07709999999',
        age: 50,
        gender: 'MALE',
      },
    });
    const mutatedCounts = await queryBackupCoreCounts(prisma);
    assert.strictEqual(mutatedCounts.Patient, 6);
    assert.strictEqual(mutatedCounts.Sample, 5);

    // Restore encrypted .labbak via multipart/form-data
    const restoreForm = new FormData();
    restoreForm.set(
      'file',
      new Blob([new Uint8Array(encLabbakBuf)], { type: 'application/octet-stream' }),
      'encrypted.labbak'
    );
    restoreForm.set('password', 'StrongPass!2026');

    const okRestoreRes = await restorePost(
      new Request('http://127.0.0.1:3000/api/backup/restore', {
        method: 'POST',
        headers: loopbackHeaders,
        body: restoreForm,
      })
    );
    assert.strictEqual(okRestoreRes.status, 200, 'Encrypted .labbak multipart restore must succeed');
    const okRestoreJson = (await okRestoreRes.json()) as any;
    assert.strictEqual(okRestoreJson.success, true);
    assert.strictEqual(okRestoreJson.encrypted, true);
    assert.ok(okRestoreJson.safetyBackupFileName, 'Pre-restore safety backup must be created');
    assert.deepStrictEqual(okRestoreJson.counts, {
      Patient: 7,
      Sample: 7,
      FinancialTransaction: 4,
    });

    const restoredCounts = await queryBackupCoreCounts(prisma);
    assert.deepStrictEqual(restoredCounts, { Patient: 7, Sample: 7, FinancialTransaction: 4 });
    const bogusCheck = await prisma.patient.findUnique({ where: { id: 'pat-bogus-99' } });
    assert.strictEqual(bogusCheck, null, 'Post-snapshot bogus patient must not survive .labbak restore');

    // Test legacy .json restore via POST /api/backup { action: 'restore' }
    await prisma.sampleTest.deleteMany({ where: { sampleId: 'smp-qa-7' } });
    await prisma.sample.deleteMany({ where: { id: 'smp-qa-7' } });
    const jsonRestoreRes = await backupRootPost(
      new Request('http://127.0.0.1:3000/api/backup', {
        method: 'POST',
        headers: { ...loopbackHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'restore', data: exportedJsonText }),
      })
    );
    assert.strictEqual(jsonRestoreRes.status, 200);
    const jsonRestorePayload = (await jsonRestoreRes.json()) as any;
    assert.strictEqual(jsonRestorePayload.success, true);
    assert.strictEqual((await queryBackupCoreCounts(prisma)).Sample, 7);

    // Also confirm extractLabbakToTempDb works cleanly with default HKDF server key (no passphrase)
    const hkdfSnap = await createBackupSnapshotUnified({ label: 'hkdf_test', encrypt: true });
    assert.strictEqual(hkdfSnap.encrypted, true);
    const hkdfExtractDb = path.join(tmpDir, 'hkdf_extract.db');
    const hkdfExtracted = await extractLabbakToTempDb(hkdfSnap.filePath, hkdfExtractDb);
    assert.strictEqual(hkdfExtracted.encrypted, true);
    assert.strictEqual(hkdfExtracted.integrity.quickCheck, 'ok');
    console.log('   ✅ AES-256-GCM export, tamper/AAD/passphrase guards, blank-wipe protection & restore passed');

    // -------------------------------------------------------------------
    // 4. Non-Blocking Shift-Close Backup Trigger & Status Endpoint
    // -------------------------------------------------------------------
    console.log('▶ [4/6] Verifying non-blocking shift-close async backup & status polling...');

    const shift = await prisma.cashDrawerShift.create({
      data: {
        id: 'shift-qa-1',
        shiftNumber: 42,
        openedById: 'staff-qa-1',
        startingCash: 100,
        status: 'OPEN',
      },
    });

    const tClose0 = Date.now();
    const closeRes = await closeShiftPost(
      new Request('http://127.0.0.1:3000/api/financials/shifts/close', {
        method: 'POST',
        headers: { host: '127.0.0.1:3000', 'content-type': 'application/json' },
        body: JSON.stringify({ shiftId: shift.id, actualCash: 100, notes: 'QA close' }),
      })
    );
    const closeElapsed = Date.now() - tClose0;
    assert.strictEqual(closeRes.status, 200, 'Shift close must succeed');
    const closedPayload = (await closeRes.json()) as any;
    assert.strictEqual(closedPayload.status, 'CLOSED');
    const shiftBackupJobId = closeRes.headers.get('x-backup-job-id');
    assert.ok(shiftBackupJobId, 'Shift close must schedule async backup and emit x-backup-job-id');
    assert.ok(closeElapsed < 3000, `Shift close must stay non-blocking (elapsed=${closeElapsed}ms)`);

    // Verify deduplication when a job is already running (trigger second async immediately or inspect completion)
    let jobDone: any = null;
    for (let attempt = 0; attempt < 60; attempt++) {
      const stRes = await statusGet(
        new Request(
          `http://127.0.0.1:3000/api/backup/status?jobId=${encodeURIComponent(shiftBackupJobId!)}`,
          { headers: loopbackHeaders }
        )
      );
      assert.strictEqual(stRes.status, 200);
      const stJson = (await stRes.json()) as any;
      if (stJson.queriedJob?.status === 'COMPLETED') {
        jobDone = stJson.queriedJob;
        break;
      }
      if (stJson.queriedJob?.status === 'FAILED') {
        throw new Error(`Shift-close async backup failed: ${stJson.queriedJob.error}`);
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(jobDone, 'Async shift-close backup job must reach COMPLETED state');
    assert.strictEqual(jobDone.trigger, 'shift_close');
    assert.strictEqual(jobDone.format, 'labbak');
    assert.strictEqual(jobDone.quickCheck, 'ok');
    assert.ok(
      fs.existsSync(path.join(tmpDir, 'backups', jobDone.fileName)),
      'Shift-close backup file must exist in backups dir'
    );

    // Deduplication test: two immediate triggerAsyncBackupJob calls share the active job
    const trigA = triggerAsyncBackupJob({ label: 'dedup_a', trigger: 'api' });
    const trigB = triggerAsyncBackupJob({ label: 'dedup_b', trigger: 'api' });
    assert.strictEqual(trigA.accepted, true);
    assert.strictEqual(trigB.deduplicated, true);
    assert.strictEqual(trigB.job.id, trigA.job.id);
    // Let background job settle cleanly before next steps
    for (let attempt = 0; attempt < 60; attempt++) {
      const stRes = await statusGet(
        new Request(`http://127.0.0.1:3000/api/backup/status?jobId=${encodeURIComponent(trigA.job.id)}`, {
          headers: loopbackHeaders,
        })
      );
      const stJson = (await stRes.json()) as any;
      if (stJson.queriedJob?.status !== 'RUNNING') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    stopRetentionScheduler();
    console.log('   ✅ Non-blocking shift-close trigger, status polling & deduplication passed');

    // -------------------------------------------------------------------
    // 5. Log Retention Pruning (DeviceRawLog, Session, OutboxJob)
    // -------------------------------------------------------------------
    console.log('▶ [5/6] Verifying SQLite retention pruning rules & .unref() scheduler...');

    // Clean any pre-existing rows in retention tables first
    await prisma.$executeRawUnsafe('DELETE FROM "DeviceRawLog";');
    await prisma.$executeRawUnsafe('DELETE FROM "Session";');
    await prisma.$executeRawUnsafe('DELETE FROM "OutboxJob";');

    const nowMs = Date.now();
    const DAY = 24 * 60 * 60 * 1000;
    const device = await prisma.labDevice.create({
      data: {
        id: 'dev-qa-ret',
        name: 'QA Analyzer',
        brand: 'Mindray',
        model: 'BC-5000',
        category: 'CBC',
        connectionType: 'TCP_IP',
      },
    });

    // DeviceRawLog: 2 old APPLIED (>30d, mix of epoch ms & ISO string), 1 old DUPLICATE (>30d),
    // PLUS protected rows: old PENDING (>30d), old FAILED (>30d), recent APPLIED (5d)
    await prisma.$executeRawUnsafe(
      `INSERT INTO "DeviceRawLog" ("id","deviceId","direction","message","rawPayload","status","createdAt") VALUES (?, ?, ?, ?, ?, ?, ?)`,
      'drl-old-applied-ms',
      device.id,
      'INCOMING',
      'msg1',
      'raw1',
      'APPLIED',
      nowMs - 40 * DAY
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "DeviceRawLog" ("id","deviceId","direction","message","rawPayload","status","createdAt") VALUES (?, ?, ?, ?, ?, ?, ?)`,
      'drl-old-dup-iso',
      device.id,
      'INCOMING',
      'msg2',
      'raw2',
      'DUPLICATE',
      new Date(nowMs - 35 * DAY).toISOString()
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "DeviceRawLog" ("id","deviceId","direction","message","rawPayload","status","createdAt") VALUES (?, ?, ?, ?, ?, ?, ?)`,
      'drl-old-pending-keep',
      device.id,
      'INCOMING',
      'msg3',
      'raw3',
      'PENDING',
      nowMs - 60 * DAY
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "DeviceRawLog" ("id","deviceId","direction","message","rawPayload","status","createdAt") VALUES (?, ?, ?, ?, ?, ?, ?)`,
      'drl-old-failed-keep',
      device.id,
      'INCOMING',
      'msg4',
      'raw4',
      'FAILED',
      nowMs - 60 * DAY
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "DeviceRawLog" ("id","deviceId","direction","message","rawPayload","status","createdAt") VALUES (?, ?, ?, ?, ?, ?, ?)`,
      'drl-recent-applied-keep',
      device.id,
      'INCOMING',
      'msg5',
      'raw5',
      'APPLIED',
      nowMs - 5 * DAY
    );

    // Session: 1 expired >7d, 1 revoked >7d (future expiresAt), 1 recently expired (1d), 1 active
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Session" ("id","userId","expiresAt","revokedAt","createdAt","lastSeenAt") VALUES (?, ?, ?, ?, ?, ?)`,
      'ses-old-exp',
      'staff-qa-1',
      nowMs - 10 * DAY,
      null,
      nowMs - 20 * DAY,
      nowMs - 19 * DAY
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Session" ("id","userId","expiresAt","revokedAt","createdAt","lastSeenAt") VALUES (?, ?, ?, ?, ?, ?)`,
      'ses-old-revoked',
      'staff-qa-1',
      new Date(nowMs + 10 * DAY).toISOString(),
      new Date(nowMs - 9 * DAY).toISOString(),
      nowMs - 15 * DAY,
      nowMs - 10 * DAY
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Session" ("id","userId","expiresAt","revokedAt","createdAt","lastSeenAt") VALUES (?, ?, ?, ?, ?, ?)`,
      'ses-recent-exp-keep',
      'staff-qa-1',
      nowMs - 1 * DAY,
      null,
      nowMs - 3 * DAY,
      nowMs - 2 * DAY
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Session" ("id","userId","expiresAt","revokedAt","createdAt","lastSeenAt") VALUES (?, ?, ?, ?, ?, ?)`,
      'ses-active-keep',
      'staff-qa-1',
      nowMs + 5 * DAY,
      null,
      nowMs,
      nowMs
    );

    // OutboxJob: 1 SENT >14d, 1 SENT 3d ago (keep), 1 PENDING >14d (keep), 1 DEAD_LETTER >14d (keep)
    await prisma.$executeRawUnsafe(
      `INSERT INTO "OutboxJob" ("id","channel","payloadJson","status","attempts","nextRetryAt","createdAt","updatedAt") VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      'obx-old-sent',
      'WHATSAPP',
      '{}',
      'SENT',
      1,
      nowMs - 25 * DAY,
      nowMs - 25 * DAY,
      nowMs - 20 * DAY
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "OutboxJob" ("id","channel","payloadJson","status","attempts","nextRetryAt","createdAt","updatedAt") VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      'obx-recent-sent-keep',
      'WHATSAPP',
      '{}',
      'SENT',
      1,
      nowMs - 3 * DAY,
      nowMs - 3 * DAY,
      nowMs - 3 * DAY
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "OutboxJob" ("id","channel","payloadJson","status","attempts","nextRetryAt","createdAt","updatedAt") VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      'obx-old-pending-keep',
      'WHATSAPP',
      '{}',
      'PENDING',
      0,
      nowMs - 30 * DAY,
      nowMs - 30 * DAY,
      nowMs - 30 * DAY
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "OutboxJob" ("id","channel","payloadJson","status","attempts","nextRetryAt","createdAt","updatedAt") VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      'obx-old-dead-keep',
      'WHATSAPP',
      '{}',
      'DEAD_LETTER',
      5,
      nowMs - 30 * DAY,
      nowMs - 30 * DAY,
      nowMs - 30 * DAY
    );

    const retentionReport = await runRetentionCleanup({ now: nowMs, batchSize: 50 });
    assert.strictEqual(retentionReport.deleted.deviceRawLog, 2, 'Only APPLIED/DUPLICATE DeviceRawLog >30d deleted');
    assert.strictEqual(retentionReport.deleted.session, 2, 'Only expired/revoked Session >7d deleted');
    assert.strictEqual(retentionReport.deleted.outboxJob, 1, 'Only SENT OutboxJob >14d deleted');
    assert.strictEqual(retentionReport.deleted.total, 5);

    const remDrl = await prisma.deviceRawLog.findMany({ select: { id: true } });
    assert.deepStrictEqual(
      remDrl.map((r: any) => r.id).sort(),
      ['drl-old-failed-keep', 'drl-old-pending-keep', 'drl-recent-applied-keep']
    );
    const remSes = await prisma.session.findMany({ select: { id: true } });
    assert.deepStrictEqual(
      remSes.map((r: any) => r.id).sort(),
      ['ses-active-keep', 'ses-recent-exp-keep']
    );
    const remObx = await prisma.outboxJob.findMany({ select: { id: true } });
    assert.deepStrictEqual(
      remObx.map((r: any) => r.id).sort(),
      ['obx-old-dead-keep', 'obx-old-pending-keep', 'obx-recent-sent-keep']
    );

    const stopSched = startRetentionScheduler({ intervalMs: 60_000, initialDelayMs: 60_000 });
    assert.strictEqual(getRetentionStatus().schedulerActive, true);
    stopSched();
    assert.strictEqual(getRetentionStatus().schedulerActive, false);
    console.log('   ✅ Retention pruning (epoch ms + ISO) & .unref() scheduler checks passed');

    // -------------------------------------------------------------------
    // 6. Desktop UpdateService Quiescence-Before-Backup Ordering
    // -------------------------------------------------------------------
    console.log('▶ [6/6] Verifying UpdateService.quitAndInstall() stops backend BEFORE backup...');

    const desktopDataDir = path.join(tmpDir, 'desktop_update_test');
    fs.mkdirSync(desktopDataDir, { recursive: true });
    const desktopDbPath = path.join(desktopDataDir, 'lab.db');
    const desktopLockPath = path.join(desktopDataDir, 'lab.db.lock');
    fs.writeFileSync(desktopDbPath, 'UNFLUSHED_BEFORE_STOP');
    fs.writeFileSync(desktopLockPath, JSON.stringify({ pid: process.pid }));

    const prevDataDirEnv = process.env.LABRYO_DATA_DIR;
    process.env.LABRYO_DATA_DIR = desktopDataDir;

    const events: string[] = [];
    const origLoad = (Module as any)._load;
    (Module as any)._load = function (request: string, parent: any, isMain: boolean) {
      if (request === 'electron') {
        return {
          app: {
            getVersion: () => '2.2.0',
            getPath: () => desktopDataDir,
          },
          ipcMain: { handle: () => {} },
        };
      }
      if (request === 'electron-updater') {
        return {
          autoUpdater: {
            autoDownload: true,
            autoInstallOnAppQuit: false,
            allowPrerelease: false,
            on: () => {},
            setFeedURL: () => {},
            quitAndInstall: () => events.push('autoUpdater.quitAndInstall'),
          },
        };
      }
      return origLoad.call(this, request, parent, isMain);
    };

    try {
      const updateServicePath = path.join(ROOT, 'apps', 'desktop', 'services', 'updateService.js');
      delete require.cache[require.resolve(updateServicePath)];
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mod = require(updateServicePath);
      const updater = new mod.UpdateService();
      updater.log = () => {};
      updater.setBeforeInstallHandler(async () => {
        events.push('beforeInstallStart');
        await new Promise((r) => setTimeout(r, 80));
        // Simulate WAL checkpoint flush + lab.db.lock release during graceful shutdown
        fs.writeFileSync(desktopDbPath, 'FLUSHED_QUIESCED_STATE');
        if (fs.existsSync(desktopLockPath)) fs.unlinkSync(desktopLockPath);
        events.push('beforeInstallDone');
      });

      const origCreatePreUpdate = updater.createPreUpdateBackup.bind(updater);
      updater.createPreUpdateBackup = () => {
        events.push('backupStart');
        const ok = origCreatePreUpdate();
        events.push('backupDone');
        return ok;
      };

      const quitRes = await updater.quitAndInstall();
      assert.strictEqual(quitRes.success, true);

      assert.deepStrictEqual(events.slice(0, 4), [
        'beforeInstallStart',
        'beforeInstallDone',
        'backupStart',
        'backupDone',
      ]);

      const desktopBackupsDir = path.join(desktopDataDir, 'backups');
      const preFiles = fs.readdirSync(desktopBackupsDir).filter((f) => f.endsWith('_lab.db'));
      assert.strictEqual(preFiles.length, 1, 'Pre-update backup file must exist');
      assert.strictEqual(
        fs.readFileSync(path.join(desktopBackupsDir, preFiles[0]), 'utf8'),
        'FLUSHED_QUIESCED_STATE',
        'Pre-update backup MUST capture post-shutdown flushed SQLite state'
      );

      // Verify pre-update backup pruning keeps 5 newest groups
      for (let g = 1; g <= 6; g++) {
        fs.writeFileSync(
          path.join(desktopBackupsDir, `pre_update_2026-01-0${g}T00-00-00-000Z_lab.db`),
          'old'
        );
      }
      updater.pruneOldPreUpdateBackups(desktopBackupsDir, 5);
      const keptPreFiles = fs.readdirSync(desktopBackupsDir).filter((f) => f.endsWith('_lab.db'));
      assert.strictEqual(keptPreFiles.length, 5, 'pruneOldPreUpdateBackups must retain 5 newest groups');

      // Wait briefly so quitAndInstall setTimeout doesn't fire after temp dir cleanup
      await new Promise((r) => setTimeout(r, 900));
      assert.ok(events.includes('autoUpdater.quitAndInstall'), 'autoUpdater.quitAndInstall must execute after backup');
    } finally {
      (Module as any)._load = origLoad;
      process.env.LABRYO_DATA_DIR = prevDataDirEnv;
    }

    console.log('   ✅ UpdateService shutdown-before-backup ordering verified');
    console.log('\n==================================================================');
    console.log('✅ PHASE 4 SECURITY, BACKUP & RETENTION VERIFICATION PASSED (6/6)');
    console.log('==================================================================');
  } finally {
    stopRetentionScheduler();
    await shutdownDbCleanly();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error('\n❌ PHASE 4 TEST FAILED:', err);
    process.exit(1);
  });
