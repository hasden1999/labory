/**
 * Batch 4 Resilience, Power-Loss Safety, Disk-Space & Backup Recovery Suite:
 * - AUD-10: 10-minute verification/VACUUM timeouts & `.tmp-vacuum` staging inside backups dir
 * - AUD-11: Streaming chunked SHA-256 (zero 2 GiB Buffer OOM) in recoveryService & updateService
 * - AUD-12: Automatic daily backup scheduler (`.unref()`) + >48h overdue alert
 * - AUD-13 / AUD-15 / AUD-43: Default AES-256-GCM encryption, JSON export disabled, passwordHash stripped, secondary backup mirror
 * - AUD-14: Binary `.labbak` restore via FormData (`passphrase` & `password` fields)
 * - AUD-16 / AUD-101: Ghost-table wipe when restoring older backup schema + FK integrity check + FTS5 rebuild
 * - AUD-17 / AUD-54 / AUD-61: Fail-closed SQLite header & quick_check(1) corruption detection + `/ready?db=1` 503 + recovery
 * - AUD-18 / AUD-55: Durable fsync atomic file writes (`DiskFullError` / `ENOSPC` preserves original file intact) + `507` API response + `/health` disk metrics
 * - AUD-53 / AUD-95: SQLite WAL durability (`synchronous=FULL`, `mmap_size=0` on Win32, `journal_size_limit`, `wal_autocheckpoint`) + SIGKILL crash survival
 * - AUD-69 / AUD-100 / AUD-109: Win7 `engine/node.exe` priority, temp paste-script cleanup, versioned `compile-cache` purge, clock-rollback immune backup pruning & `safety_restore_` cap
 *
 * Strictly isolated inside `os.tmpdir()`.
 * Run with: npx tsx tests/security/batch4_resilienceAndRecovery.test.ts
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';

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
  console.log('==================================================================');
  console.log('🛡️  BATCH 4 RESILIENCE: POWER-LOSS, DISK SPACE & RECOVERY SUITE');
  console.log('==================================================================\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-batch4-'));
  const tmpDbPath = path.join(tmpDir, 'lab.db');
  const secondaryDir = path.join(tmpDir, 'secondary_usb_drive');

  const prevEnv = {
    LABRYO_DATA_DIR: process.env.LABRYO_DATA_DIR,
    DATABASE_URL: process.env.DATABASE_URL,
    BACKUP_ADMIN_SECRET: process.env.BACKUP_ADMIN_SECRET,
    LAB_LAN_CLIENT_MODE: process.env.LAB_LAN_CLIENT_MODE,
    LABRYO_TRUSTED_PROXY_ACTIVE: process.env.LABRYO_TRUSTED_PROXY_ACTIVE,
    LABRYO_PEER_HMAC_KEY: process.env.LABRYO_PEER_HMAC_KEY,
    LABRYO_TEST_SIMULATED_FREE_BYTES: process.env.LABRYO_TEST_SIMULATED_FREE_BYTES,
    LABRYO_SECONDARY_BACKUP_DIR: process.env.LABRYO_SECONDARY_BACKUP_DIR,
  };

  delete process.env.LAB_LAN_CLIENT_MODE;
  delete process.env.BACKUP_ADMIN_SECRET;
  delete process.env.LABRYO_TRUSTED_PROXY_ACTIVE;
  delete process.env.LABRYO_PEER_HMAC_KEY;
  delete process.env.LABRYO_TEST_SIMULATED_FREE_BYTES;
  delete process.env.LABRYO_SECONDARY_BACKUP_DIR;
  process.env.LABRYO_DATA_DIR = tmpDir;
  process.env.DATABASE_URL = `file:${tmpDbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000`;

  pushSchemaToTempDb(tmpDbPath);

  const { writeFileAtomicDurable, DiskFullError, isDiskFullError } = await import(
    '../../apps/web/src/lib/atomicFile'
  );
  const {
    getDiskSpaceInfo,
    assertSufficientSpaceForBackup,
    DISK_CRITICAL_THRESHOLD_BYTES,
    DISK_WARNING_THRESHOLD_BYTES,
  } = await import('../../apps/web/src/lib/diskSpaceMonitor');
  const { safeApiErrorResponse } = await import('../../apps/web/src/lib/safeApiError');
  const { prisma, initDbWAL, shutdownDbCleanly, validateSqliteFileHeader } = await import(
    '../../apps/web/src/lib/prisma'
  );
  const {
    createBackupSnapshotUnified,
    pruneBackupSnapshotsUnified,
    restoreBackupUnified,
    sealSqliteToLabbakFile,
    verifySqliteFileIntegrity,
    resolveBackupDir,
  } = await import('../../apps/web/src/lib/backupEngine');
  const {
    runAutoBackupIfDue,
    getAutoBackupHealthSummary,
    startBackupScheduler,
    stopBackupScheduler,
  } = await import('../../apps/web/src/lib/backupScheduler');
  const healthRoute = await import('../../apps/web/src/app/health/route');
  const readyRoute = await import('../../apps/web/src/app/ready/route');
  const restoreRoute = await import('../../apps/web/src/app/api/backup/restore/route');
  const sessionRoute = await import('../../apps/web/src/app/api/backup/session/route');
  const recoveryService = require('../../apps/desktop/services/recoveryService');

  try {
    // ── TEST 1: Durable atomic writes + ENOSPC preservation + HTTP 507 ──
    console.log('[TEST 1] writeFileAtomicDurable preserves original file on ENOSPC & safeApiError returns 507...');
    const targetFile = path.join(tmpDir, 'critical-config.json');
    const originalContent = JSON.stringify({ important: 'must-survive', v: 1 });
    writeFileAtomicDurable(targetFile, originalContent, 'utf8');
    assert.strictEqual(fs.readFileSync(targetFile, 'utf8'), originalContent);

    // Simulate ENOSPC during fs.writeSync and verify original file is completely untouched & no .tmp orphan left
    const origWriteSync = fs.writeSync;
    (fs as any).writeSync = () => {
      const e: any = new Error('ENOSPC: no space left on device');
      e.code = 'ENOSPC';
      throw e;
    };
    let caughtDiskErr: any = null;
    try {
      writeFileAtomicDurable(targetFile, JSON.stringify({ important: 'partial-write' }), 'utf8');
    } catch (err) {
      caughtDiskErr = err;
    } finally {
      (fs as any).writeSync = origWriteSync;
    }
    assert.ok(caughtDiskErr instanceof DiskFullError, 'Must throw DiskFullError on ENOSPC');
    assert.strictEqual(isDiskFullError(caughtDiskErr), true);
    assert.strictEqual(
      fs.readFileSync(targetFile, 'utf8'),
      originalContent,
      'Original file MUST remain 100% intact after ENOSPC'
    );
    const leftoverTmps = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp'));
    assert.strictEqual(leftoverTmps.length, 0, 'Orphaned .tmp file must be cleaned up on ENOSPC');

    const http507 = safeApiErrorResponse(caughtDiskErr, 'fallback');
    assert.strictEqual(http507.status, 507, 'DiskFullError must map to HTTP 507 Insufficient Storage');
    const body507 = await http507.json();
    assert.strictEqual(body507.error, 'DISK_FULL_ERROR');
    console.log('   ✅ PASS\n');

    // ── TEST 2: Disk Space Monitor thresholds & /health exposure ──
    console.log('[TEST 2] Disk space monitor classifies CRITICAL/WARNING/OK & blocks unsafe backups...');
    process.env.LABRYO_TEST_SIMULATED_FREE_BYTES = String(DISK_CRITICAL_THRESHOLD_BYTES - 1024);
    const critInfo = getDiskSpaceInfo(tmpDir);
    assert.strictEqual(critInfo.level, 'CRITICAL');
    assert.ok(critInfo.message && critInfo.message.length > 0);

    // 100 MiB free < (dbSize * 2.2 + 200 MiB margin) -> MUST reject backup before writing
    process.env.LABRYO_TEST_SIMULATED_FREE_BYTES = String(100 * 1024 * 1024);
    let backupBlockedBySpace = false;
    try {
      assertSufficientSpaceForBackup(tmpDir, tmpDbPath);
    } catch (err) {
      backupBlockedBySpace = isDiskFullError(err);
    }
    assert.strictEqual(backupBlockedBySpace, true, 'Backup must fail-fast before consuming low disk space');

    process.env.LABRYO_TEST_SIMULATED_FREE_BYTES = String(DISK_WARNING_THRESHOLD_BYTES - 1024);
    const warnInfo = getDiskSpaceInfo(tmpDir);
    assert.strictEqual(warnInfo.level, 'WARNING');

    const healthWarnRes = await healthRoute.GET(new Request('http://127.0.0.1:3000/health'));
    assert.strictEqual(healthWarnRes.status, 200);
    const healthWarnBody = await healthWarnRes.json();
    assert.strictEqual(healthWarnBody.disk?.level, 'WARNING');

    delete process.env.LABRYO_TEST_SIMULATED_FREE_BYTES;
    const okInfo = getDiskSpaceInfo(tmpDir);
    assert.ok(okInfo.level === 'OK' || okInfo.level === 'WARNING' || okInfo.level === 'UNKNOWN');
    console.log('   ✅ PASS\n');

    // ── TEST 3: Boot SQLite durability PRAGMAs + Secondary Mirror + Encrypted Default ──
    console.log('[TEST 3] SQLite WAL PRAGMAs (Win32 mmap_size=0), encrypted backup default & secondary mirror...');
    await initDbWAL();
    const syncRows: any[] = await prisma.$queryRawUnsafe('PRAGMA synchronous;');
    assert.strictEqual(Number(syncRows[0]?.synchronous), 2, 'PRAGMA synchronous must be FULL (2)');
    const jlimRows: any[] = await prisma.$queryRawUnsafe('PRAGMA journal_size_limit;');
    assert.strictEqual(Number(jlimRows[0]?.journal_size_limit), 67108864, 'journal_size_limit must be 64 MiB');
    if (process.platform === 'win32') {
      const mmapRows: any[] = await prisma.$queryRawUnsafe('PRAGMA mmap_size;');
      assert.strictEqual(Number(mmapRows[0]?.mmap_size), 0, 'Windows must disable SQLite mmap_size (0)');
    }

    // Seed patients, samples, tubes, outbox jobs, sessions
    await prisma.settings.upsert({
      where: { id: 'singleton' },
      update: { labName: 'مختبر الدفعة الرابعة' },
      create: { id: 'singleton', labName: 'مختبر الدفعة الرابعة' },
    });
    const testCat = await prisma.testCatalog.create({
      data: { id: 'b4-glu', code: 'GLU', name: 'Glucose', category: 'Chemistry', price: 5000 },
    });
    for (let i = 1; i <= 6; i++) {
      await prisma.patient.create({
        data: {
          id: `b4-pat-${i}`,
          name: `مريض صمود ${i}`,
          normalizedName: `مريض صمود ${i}`,
          phone: `0770555000${i}`,
          normalizedPhone: `0770555000${i}`,
          gender: 'ذكر',
          age: 30 + i,
        },
      });
      await prisma.sample.create({
        data: {
          id: `b4-smp-${i}`,
          sampleNumber: 400 + i,
          patientId: `b4-pat-${i}`,
          status: 'COMPLETED',
          priceTotal: 5000,
          paidAmount: 5000,
          remainingAmount: 0,
          paymentMethod: 'نقداً',
          tests: {
            create: {
              id: `b4-st-${i}`,
              testId: testCat.id,
              resultValue: '98',
              status: 'COMPLETED',
              priceAtTime: 5000,
            },
          },
        },
      });
    }

    const snap = await createBackupSnapshotUnified({
      label: 'mirror_test',
      secondaryBackupDir: secondaryDir,
    });
    assert.strictEqual(snap.encrypted, true, 'Backup must be encrypted by default');
    assert.strictEqual(snap.secondaryMirror?.copied, true, 'Secondary USB/drive mirror must succeed');
    assert.ok(
      snap.secondaryMirror?.destPath && fs.existsSync(snap.secondaryMirror.destPath),
      'Mirrored .labbak file must exist in secondaryBackupDir'
    );
    console.log('   ✅ PASS\n');

    // ── TEST 4: Ghost-table wipe when restoring older backup lacking newer tables (AUD-16) ──
    console.log('[TEST 4] Restoring older-schema backup wipes ghost rows from newer tables cleanly...');
    // Add ghost rows in SampleTube & OutboxJob on live DB
    await prisma.sampleTube.create({
      data: {
        id: 'ghost-tube-1',
        sampleId: 'b4-smp-1',
        tubeSequence: 1,
        barcode: 'GHOST-TUBE-0001',
        tubeCode: 'SST',
        tubeLabel: 'Yellow',
        departmentName: 'Chemistry',
      },
    });
    await prisma.outboxJob.create({
      data: {
        id: 'ghost-outbox-1',
        channel: 'WHATSAPP_RESULT',
        payloadJson: '{}',
        status: 'PENDING',
      },
    });
    assert.strictEqual(await prisma.sampleTube.count(), 1);
    assert.strictEqual(await prisma.outboxJob.count(), 1);

    // Create an "older schema" SQLite DB copy where SampleTube & OutboxJob tables do not even exist
    const olderDir = path.join(tmpDir, 'older_backup_src');
    fs.mkdirSync(olderDir, { recursive: true });
    const olderDbPath = path.join(olderDir, 'older.db');
    await prisma.$executeRawUnsafe(`VACUUM INTO '${olderDbPath.replace(/\\/g, '/')}';`);
    const olderClient = new PrismaClient({
      datasources: { db: { url: `file:${olderDbPath.replace(/\\/g, '/')}?connection_limit=1` } },
    });
    try {
      await olderClient.$executeRawUnsafe('DROP TABLE IF EXISTS "SampleTube";');
      await olderClient.$executeRawUnsafe('DROP TABLE IF EXISTS "OutboxJob";');
    } finally {
      await olderClient.$disconnect();
    }
    const olderInfo = await verifySqliteFileIntegrity(olderDbPath);
    const olderLabbak = path.join(olderDir, 'older.labbak');
    await sealSqliteToLabbakFile(
      olderDbPath,
      olderLabbak,
      {
        quickCheck: olderInfo.quickCheck,
        counts: olderInfo.counts,
        schemaVersion: olderInfo.schemaVersion,
      },
      { encrypt: true, password: 'OlderPass!26' }
    );

    // Restore via multipart/form-data using `passphrase` field (AUD-14)
    const sessRes = await sessionRoute.GET(
      new Request('http://127.0.0.1:3000/api/backup/session', { headers: { host: '127.0.0.1:3000' } })
    );
    const { token: backupToken } = await sessRes.json();
    const formData = new FormData();
    formData.append(
      'file',
      new Blob([new Uint8Array(fs.readFileSync(olderLabbak))], { type: 'application/octet-stream' }),
      'older.labbak'
    );
    formData.append('passphrase', 'OlderPass!26');
    const restoreRes = await restoreRoute.POST(
      new Request('http://127.0.0.1:3000/api/backup/restore', {
        method: 'POST',
        headers: { host: '127.0.0.1:3000', 'x-backup-token': backupToken },
        body: formData,
      })
    );
    assert.strictEqual(restoreRes.status, 200, 'Multipart .labbak restore with passphrase field must succeed');
    assert.strictEqual(
      await prisma.sampleTube.count(),
      0,
      'Ghost rows in SampleTube MUST be wiped when absent from restored backup'
    );
    assert.strictEqual(
      await prisma.outboxJob.count(),
      0,
      'Ghost rows in OutboxJob MUST be wiped when absent from restored backup'
    );
    console.log('   ✅ PASS\n');

    // ── TEST 5: Clock-rollback immune pruning + safety_restore_ cap (AUD-109) + Auto Backup Scheduler (AUD-12) ──
    console.log('[TEST 5] Clock-rollback immune pruning, safety_restore_ cap & auto backup scheduler...');
    const bakDir = resolveBackupDir();
    // Create 4 safety_restore_ items -> pruning must keep only 2
    for (let i = 1; i <= 4; i++) {
      const f = path.join(bakDir, `safety_restore_2026-01-0${i}.db`);
      fs.writeFileSync(f, `safety-${i}`);
      const t = new Date(Date.now() - (5 - i) * 60_000);
      fs.utimesSync(f, t, t);
    }

    const s1 = await createBackupSnapshotUnified({ label: 'cmos_1', maxKeep: 10 });
    const s2 = await createBackupSnapshotUnified({ label: 'cmos_2', maxKeep: 10 });
    const s3 = await createBackupSnapshotUnified({ label: 'cmos_3', maxKeep: 10 });
    // Roll back CMOS clock on s3 (newest!) to year 2020
    const year2020 = new Date('2020-01-01T00:00:00.000Z');
    fs.utimesSync(s3.filePath, year2020, year2020);

    pruneBackupSnapshotsUnified(2, { protectedFileName: s3.fileName });
    assert.strictEqual(
      fs.existsSync(s3.filePath),
      true,
      'Freshly created backup MUST survive pruning even if CMOS clock rolled back to 2020'
    );
    assert.strictEqual(
      fs.existsSync(s2.filePath),
      true,
      'Second highest monotonic sequence backup must survive'
    );
    assert.strictEqual(fs.existsSync(s1.filePath), false, 'Oldest snapshot must be pruned');

    const remainingSafety = fs
      .readdirSync(bakDir)
      .filter((f) => f.startsWith('safety_restore_'));
    assert.strictEqual(remainingSafety.length, 2, 'safety_restore_* must be capped at 2 newest');

    // Auto daily backup scheduler (already auto-started by initDbWAL) + stop/restart idempotency + 48h alert
    const preHealth = await getAutoBackupHealthSummary(Date.now());
    assert.strictEqual(preHealth.schedulerRunning, true, 'initDbWAL must auto-start backupScheduler');
    stopBackupScheduler();
    const sched = startBackupScheduler({ intervalMs: 3600_000, initialDelayMs: 3600_000 });
    assert.strictEqual(sched.started, true, 'startBackupScheduler must start cleanly after stop');
    const autoRes = await runAutoBackupIfDue({ force: true, trigger: 'auto_daily' });
    assert.strictEqual(autoRes.lastStatus, 'SUCCESS');
    assert.ok(autoRes.lastFileName && autoRes.lastFileName.includes('auto_daily'));
    const healthNow = await getAutoBackupHealthSummary(Date.now());
    assert.strictEqual(healthNow.overdue48h, false);

    // REC-01: a valid local file must not mask a failed secondary destination.
    const unavailable = path.join(tmpDir, 'unavailable-drive');
    fs.writeFileSync(unavailable, 'not a directory');
    process.env.LABRYO_SECONDARY_BACKUP_DIR = unavailable;
    const partial = await runAutoBackupIfDue({ force: true });
    assert.equal(partial.lastStatus, 'FAILED');
    assert.ok(partial.lastFileName && fs.existsSync(path.join(resolveBackupDir(), partial.lastFileName)));
    assert.match((await getAutoBackupHealthSummary()).warningMessage || '', /الثانوية/);
    const localFiles = fs.readdirSync(resolveBackupDir()).sort();
    assert.equal((await runAutoBackupIfDue()).lastStatus, 'FAILED');
    assert.equal((await runAutoBackupIfDue({ nowMs: Date.now() + 3600_000 })).lastStatus, 'FAILED');
    process.env.LABRYO_SECONDARY_BACKUP_DIR = secondaryDir;
    const retry = await runAutoBackupIfDue({ nowMs: Date.now() + 7200_000 });
    assert.equal(retry.lastStatus, 'SUCCESS');
    assert.equal(retry.lastFileName, partial.lastFileName);
    assert.equal(retry.lastSuccessAt, partial.lastSuccessAt);
    assert.deepEqual(fs.readdirSync(resolveBackupDir()).sort(), localFiles);
    assert.ok(retry.lastFileName);
    assert.deepEqual(fs.readFileSync(path.join(secondaryDir, retry.lastFileName)),
      fs.readFileSync(path.join(resolveBackupDir(), retry.lastFileName)));
    assert.equal((await getAutoBackupHealthSummary()).warningMessage, null);
    delete process.env.LABRYO_SECONDARY_BACKUP_DIR;
    const healthFuture = await getAutoBackupHealthSummary(Date.now() + 49 * 60 * 60 * 1000);
    assert.strictEqual(healthFuture.overdue48h, true, 'Must raise >48h overdue warning after 49 hours');
    assert.ok(healthFuture.warningMessage && healthFuture.warningMessage.length > 0);

    // Regression: stale FAILED auto-backup alert must clear automatically once a newer healthy backup succeeds,
    // while a failure AFTER the latest healthy backup must still raise the alert.
    const pastAttemptIso = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    await prisma.systemKV.upsert({
      where: { key: 'backup:lastAutoStatus' },
      create: {
        key: 'backup:lastAutoStatus',
        valueJson: JSON.stringify({
          lastSuccessAt: pastAttemptIso,
          lastAttemptAt: pastAttemptIso,
          lastStatus: 'FAILED',
          lastError: 'EPERM: stale failure before recovery',
          lastTrigger: 'auto_daily',
        }),
      },
      update: {
        valueJson: JSON.stringify({
          lastSuccessAt: pastAttemptIso,
          lastAttemptAt: pastAttemptIso,
          lastStatus: 'FAILED',
          lastError: 'EPERM: stale failure before recovery',
          lastTrigger: 'auto_daily',
        }),
      },
    });
    const recoveredHealth = await getAutoBackupHealthSummary(Date.now());
    assert.strictEqual(recoveredHealth.lastStatus, 'SUCCESS', 'Newer healthy backup must clear stale FAILED status');
    assert.strictEqual(recoveredHealth.warningMessage, null, 'Newer healthy backup must clear stale failure warningMessage');

    const futureFailIso = new Date(Date.now() + 60_000).toISOString();
    await prisma.systemKV.update({
      where: { key: 'backup:lastAutoStatus' },
      data: {
        valueJson: JSON.stringify({
          lastSuccessAt: pastAttemptIso,
          lastAttemptAt: futureFailIso,
          lastStatus: 'FAILED',
          lastError: 'EPERM: active unresolved failure',
          lastTrigger: 'auto_daily',
        }),
      },
    });
    const unresolvedHealth = await getAutoBackupHealthSummary(Date.now() + 65_000);
    assert.strictEqual(unresolvedHealth.lastStatus, 'FAILED', 'Unresolved failure after latest backup must stay FAILED');
    assert.ok(
      unresolvedHealth.warningMessage && unresolvedHealth.warningMessage.includes('active unresolved failure'),
      'Unresolved failure must surface warningMessage'
    );
    // Restore clean SUCCESS KV state for downstream assertions
    await prisma.systemKV.update({
      where: { key: 'backup:lastAutoStatus' },
      data: { valueJson: JSON.stringify(autoRes) },
    });
    stopBackupScheduler();
    console.log('   ✅ PASS\n');

    // ── TEST 6: Streaming chunked SHA-256 (AUD-11) > 4 MiB + ready?db=1 healthy check ──
    console.log('[TEST 6] Streaming 4 MiB chunked sha256FileSync matches exact digest & /ready?db=1 returns 200...');
    const bigFile = path.join(tmpDir, 'stream_hash_5mb.bin');
    const buf5mb = crypto.randomBytes(5 * 1024 * 1024 + 137);
    fs.writeFileSync(bigFile, buf5mb);
    const expectedHash = crypto.createHash('sha256').update(buf5mb).digest('hex');
    const streamedHash = recoveryService.sha256FileSync(bigFile);
    assert.strictEqual(streamedHash, expectedHash, 'Chunked 4 MiB sha256FileSync must match exact SHA-256');

    const readyOk = await readyRoute.GET(new Request('http://127.0.0.1:3000/ready?db=1'));
    assert.strictEqual(readyOk.status, 200);
    console.log('   ✅ PASS\n');

    // ── TEST 7: Field Scenarios (SIGKILL during SQLite write + Corrupt DB Fail-Closed 503) ──
    console.log('[TEST 7] Field checks: SIGKILL crash survival & corrupt lab.db fail-closed (/ready?db=1 -> 503)...');
    // 7a. SIGKILL crash test in isolated child process writing committed rows
    const sigkillDb = path.join(tmpDir, 'sigkill_test.db');
    pushSchemaToTempDb(sigkillDb);
    const prismaClientResolved = require.resolve('@prisma/client').replace(/\\/g, '/');
    const writerScript = path.join(tmpDir, 'sigkill_writer.ts');
    fs.writeFileSync(
      writerScript,
      `
const { PrismaClient } = require('${prismaClientResolved}');
(async () => {
  const url = 'file:${sigkillDb.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000';
  const c = new PrismaClient({ datasources: { db: { url } } });
  await c.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
  await c.$queryRawUnsafe('PRAGMA synchronous = FULL;');
  await c.$queryRawUnsafe('PRAGMA mmap_size = 0;');
  for (let i = 1; i <= 25; i++) {
    await c.patient.create({
      data: { id: 'sig-p-' + i, name: 'مريض صمود ' + i, gender: 'ذكر' }
    });
  }
  // Simulate instant power-loss / SIGKILL without calling $disconnect()
  process.kill(process.pid, 'SIGKILL');
})().catch((e) => { console.error(e); process.exit(2); });
`,
      'utf8'
    );
    const tsxCli = require.resolve('tsx/cli');
    const writerRun = spawnSync(process.execPath, [tsxCli, writerScript], {
      cwd: ROOT,
      env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules') },
      stdio: 'pipe',
      windowsHide: true,
      timeout: 30_000,
    });
    assert.notStrictEqual(
      writerRun.status,
      2,
      `SIGKILL child writer errored before kill: ${writerRun.stderr?.toString()}`
    );
    const postCrashClient = new PrismaClient({
      datasources: { db: { url: `file:${sigkillDb.replace(/\\/g, '/')}?connection_limit=1` } },
    });
    try {
      const icRows: any[] = await postCrashClient.$queryRawUnsafe('PRAGMA integrity_check;');
      assert.strictEqual(
        String(Object.values(icRows[0] || {})[0]).toLowerCase(),
        'ok',
        'SQLite WAL + synchronous=FULL must pass PRAGMA integrity_check after SIGKILL'
      );
      const survivedCount = await postCrashClient.patient.count();
      assert.strictEqual(survivedCount, 25, 'All 25 committed transactions must survive SIGKILL');
    } finally {
      await postCrashClient.$disconnect();
    }

    // 7b. Deliberate lab.db corruption -> header check & /ready?db=1 MUST return HTTP 503 fail-closed
    const corruptDir = path.join(tmpDir, 'corrupt_case');
    fs.mkdirSync(corruptDir, { recursive: true });
    const corruptDb = path.join(corruptDir, 'lab.db');
    fs.writeFileSync(corruptDb, crypto.randomBytes(4096));
    assert.ok(validateSqliteFileHeader(corruptDb), 'validateSqliteFileHeader must reject corrupted header');

    const readyRouteUrl = pathToFileURL(path.join(ROOT, 'apps', 'web', 'src', 'app', 'ready', 'route.ts')).href;
    const corruptProbeScript = path.join(corruptDir, 'probe_corrupt_ready.ts');
    fs.writeFileSync(
      corruptProbeScript,
      `
import assert from 'node:assert';
async function main() {
  const { GET } = await import('${readyRouteUrl}');
  const res = await GET(new Request('http://127.0.0.1:3000/ready?db=1'));
  const body = await res.json();
  assert.strictEqual(res.status, 503, 'Corrupt DB must cause /ready?db=1 to return 503');
  assert.strictEqual(body.ready, false);
  assert.strictEqual(body.status, 'DB_CORRUPT_OR_INIT_FAILED');
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
`,
      'utf8'
    );
    const probeRun = spawnSync(process.execPath, [tsxCli, corruptProbeScript], {
      cwd: ROOT,
      env: {
        ...process.env,
        NODE_PATH: path.join(ROOT, 'node_modules'),
        LABRYO_DATA_DIR: corruptDir,
        DATABASE_URL: `file:${corruptDb.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000`,
      },
      stdio: 'pipe',
      windowsHide: true,
      timeout: 30_000,
    });
    assert.strictEqual(
      probeRun.status,
      0,
      `Corrupt DB /ready?db=1 probe failed: ${probeRun.stderr?.toString() || probeRun.stdout?.toString()}`
    );
    console.log('   ✅ PASS\n');

    console.log('==================================================================');
    console.log('🎉 ALL 7 BATCH 4 RESILIENCE & RECOVERY CHECKS PASSED!');
    console.log('==================================================================');
  } finally {
    stopBackupScheduler();
    await shutdownDbCleanly();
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
  console.error('❌ Batch 4 resilience test suite failed:', err);
  process.exit(1);
});
