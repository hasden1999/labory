/**
 * Independent Phase 1 Verification Suite (DB Single-Writer Lock, PRAGMAs, Retry & Internal Shutdown Guard)
 *
 * Runs strictly isolated against temporary SQLite files in `os.tmpdir()`.
 * Never modifies production `apps/web/prisma/lab.db` or `apps/web/data/`.
 *
 * Run with: npx tsx tests/security/phase1_db_and_shutdown.test.ts
 */
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import {
  acquireDbWriterLock,
  acquireDbWriterLockWithWait,
  releaseDbWriterLock,
  resolveDbLockPath,
  isPidAlive,
  withSqliteRetry,
  DbWriterLockError,
} from '../../apps/web/src/lib/sqliteLock';

const ROOT = path.resolve(__dirname, '..', '..');
const TSX_CLI = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

function runTsxEval(
  code: string,
  envOverrides: Record<string, string | undefined>
): { status: number | null; stdout: string; stderr: string } {
  const env: Record<string, string | undefined> = { ...process.env, ...envOverrides };
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete env[k];
  }
  const res = spawnSync(process.execPath, [TSX_CLI, '-e', code], {
    cwd: ROOT,
    env: env as NodeJS.ProcessEnv,
    encoding: 'utf8',
    timeout: 25000,
    windowsHide: true,
  });
  return {
    status: res.status,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
  };
}

function spawnTsxWorker(
  code: string,
  envOverrides: Record<string, string | undefined>
): ReturnType<typeof spawn> {
  const env: Record<string, string | undefined> = { ...process.env, ...envOverrides };
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete env[k];
  }
  return spawn(process.execPath, [TSX_CLI, '-e', code], {
    cwd: ROOT,
    env: env as NodeJS.ProcessEnv,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
}

function waitForLine(
  proc: ReturnType<typeof spawn>,
  prefix: string,
  timeoutMs = 15000
): Promise<string> {
  return new Promise((resolve, reject) => {
    let buf = '';
    let stderrBuf = '';
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for "${prefix}". stdout=${buf} stderr=${stderrBuf}`));
    }, timeoutMs);

    const onData = (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      const lines = buf.split(/\r?\n/);
      for (const line of lines) {
        if (line.startsWith(prefix)) {
          cleanup();
          resolve(line);
          return;
        }
      }
    };

    const onErr = (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
    };

    const onExit = (code: number | null) => {
      cleanup();
      reject(new Error(`Worker exited early (code=${code}) before "${prefix}". stdout=${buf} stderr=${stderrBuf}`));
    };

    const cleanup = () => {
      clearTimeout(timer);
      proc.stdout?.off('data', onData);
      proc.stderr?.off('data', onErr);
      proc.off('exit', onExit);
    };

    proc.stdout?.on('data', onData);
    proc.stderr?.on('data', onErr);
    proc.on('exit', onExit);
  });
}

function waitForExit(proc: ReturnType<typeof spawn>, timeoutMs = 10000): Promise<number | null> {
  return new Promise((resolve, reject) => {
    if (proc.exitCode !== null) return resolve(proc.exitCode);
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {}
      reject(new Error('Worker did not exit within timeout'));
    }, timeoutMs);
    proc.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

async function runTests() {
  console.log('==========================================================');
  console.log('🛡️  INDEPENDENT PHASE 1 VERIFICATION SUITE (OS TMPDIR)');
  console.log('==========================================================\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-phase1-qa-'));
  const tmpDbPath = path.join(tmpDir, 'lab.db');
  const tmpDbUrl = `file:${tmpDbPath.replace(/\\/g, '/')}`;
  const expectedLockPath = path.join(tmpDir, 'lab.db.lock');

  const baseEnv = {
    LABRYO_DATA_DIR: tmpDir,
    DATABASE_URL: tmpDbUrl,
    LAB_DISABLE_DB_LOCK: undefined,
    LAB_LAN_CLIENT_MODE: undefined,
    NEXT_PHASE: undefined,
  };

  try {
    fs.writeFileSync(tmpDbPath, '');
    assert.strictEqual(resolveDbLockPath(tmpDbPath), expectedLockPath, 'Lock path must sit next to DB as lab.db.lock');

    // -----------------------------------------------------------------
    // 1. Live single-writer lock blocks 2nd live writer PID & verifies PRAGMAs
    // -----------------------------------------------------------------
    console.log('▶ [1/6] Testing live single-writer lab.db.lock + 64-bit SQLite PRAGMAs...');
    const holderScript = `
      import { prisma, initDbWAL, shutdownDbCleanly } from './apps/web/src/lib/prisma';
      async function main() {
        await initDbWAL();
        const q = async (sql) => await prisma.$queryRawUnsafe(sql);
        const journalMode = await q('PRAGMA journal_mode;');
        const synchronous = await q('PRAGMA synchronous;');
        const foreignKeys = await q('PRAGMA foreign_keys;');
        const busyTimeout = await q('PRAGMA busy_timeout;');
        const cacheSize = await q('PRAGMA cache_size;');
        const mmapSize = await q('PRAGMA mmap_size;');
        const tempStore = await q('PRAGMA temp_store;');
        console.log('READY:' + JSON.stringify({
          pid: process.pid,
          journalMode,
          synchronous,
          foreignKeys,
          busyTimeout,
          cacheSize,
          mmapSize,
          tempStore,
        }, (_k, v) => (typeof v === 'bigint' ? Number(v) : v)));
        process.stdin.resume();
        process.stdin.on('data', async () => {
          await shutdownDbCleanly();
          process.exit(0);
        });
      }
      main().catch((e) => { console.error(e); process.exit(1); });
    `;

    const holder = spawnTsxWorker(holderScript, baseEnv);
    try {
      const readyLine = await waitForLine(holder, 'READY:');
      const info = JSON.parse(readyLine.slice('READY:'.length));

      assert.strictEqual(fs.existsSync(expectedLockPath), true, 'lab.db.lock must exist while writer is active');
      const lockPayload = JSON.parse(fs.readFileSync(expectedLockPath, 'utf8'));
      assert.strictEqual(lockPayload.pid, info.pid, 'Lockfile PID must match writer PID');
      assert.strictEqual(lockPayload.hostname, os.hostname(), 'Lockfile must record hostname');
      assert.strictEqual(lockPayload.arch, process.arch, 'Lockfile must record arch');
      assert.ok(Date.parse(lockPayload.startedAt) > 0, 'Lockfile must record valid startedAt');

      // Check 64-bit PRAGMA values
      const val = (rows: any[], key: string) => rows?.[0]?.[key] ?? Object.values(rows?.[0] || {})[0];
      assert.strictEqual(String(val(info.journalMode, 'journal_mode')).toLowerCase(), 'wal', 'journal_mode must be WAL');
      assert.strictEqual(Number(val(info.synchronous, 'synchronous')), 2, 'synchronous must be FULL (2)');
      assert.strictEqual(Number(val(info.foreignKeys, 'foreign_keys')), 1, 'foreign_keys must be ON (1)');
      assert.strictEqual(Number(val(info.busyTimeout, 'timeout')), 15000, 'busy_timeout must be 15000');
      assert.strictEqual(Number(val(info.cacheSize, 'cache_size')), -64000, 'cache_size must be -64000');
      const expectedMmap = process.platform === 'win32' ? 0 : 268435456;
      assert.strictEqual(
        Number(val(info.mmapSize, 'mmap_size')),
        expectedMmap,
        `mmap_size must be ${expectedMmap} (AUD-95: 0 on Windows)`
      );
      assert.strictEqual(Number(val(info.tempStore, 'temp_store')), 2, 'temp_store must be MEMORY (2)');

      // Attempt 2nd live writer on same DB -> module import must not crash, and initDbWAL() must fail closed with DbWriterLockError
      const contender = runTsxEval(
        `
          import { DbWriterLockError } from './apps/web/src/lib/sqliteLock';
          async function main() {
            const mod = await import('./apps/web/src/lib/prisma');
            try {
              await mod.initDbWAL();
              console.error('UNEXPECTED_SUCCESS');
              process.exit(2);
            } catch (err: any) {
              if (err instanceof DbWriterLockError && err?.code === 'SQLITE_WRITER_LOCK_HELD') {
                console.log('BLOCKED:' + JSON.stringify({ code: err.code, holderPid: err.holderPid, msg: err.message }));
                process.exit(0);
              }
              console.error('WRONG_ERROR', err);
              process.exit(3);
            }
          }
          main().catch((e) => { console.error(e); process.exit(4); });
        `,
        baseEnv
      );
      assert.strictEqual(contender.status, 0, `2nd live writer must fail closed cleanly. stdout=${contender.stdout} stderr=${contender.stderr}`);
      const blockedLine = contender.stdout.split(/\r?\n/).find((l) => l.startsWith('BLOCKED:'));
      assert.ok(blockedLine, 'Contender must emit BLOCKED marker');
      const blockedPayload = JSON.parse(blockedLine.slice('BLOCKED:'.length));
      assert.strictEqual(blockedPayload.holderPid, info.pid, 'Contender error must identify live holder PID');

      // While writer is active, LAN client mode must skip lock acquisition cleanly
      const lanSkip = runTsxEval(
        `
          import { initDbWAL } from './apps/web/src/lib/prisma';
          async function main() {
            await initDbWAL();
            console.log('LAN_SKIP_OK');
            process.exit(0);
          }
          main().catch((e) => { console.error(e); process.exit(1); });
        `,
        { ...baseEnv, LAB_LAN_CLIENT_MODE: '1' }
      );
      assert.strictEqual(lanSkip.status, 0, `LAN client mode must skip writer lock. stderr=${lanSkip.stderr}`);
      assert.ok(lanSkip.stdout.includes('LAN_SKIP_OK'));
      assert.strictEqual(fs.existsSync(expectedLockPath), true, 'LAN client must NOT remove live writer lock');

      // Clean shutdown of holder must remove lockfile
      holder.stdin?.write('stop\n');
      const exitCode = await waitForExit(holder);
      assert.strictEqual(exitCode, 0, 'Holder must exit 0 cleanly');
      assert.strictEqual(fs.existsSync(expectedLockPath), false, 'shutdownDbCleanly() must release lab.db.lock');
    } finally {
      if (holder.exitCode === null) {
        try { holder.kill('SIGKILL'); } catch {}
      }
    }
    console.log('  ✅ [1/6] Passed: Single-writer lock, live PID block, LAN skip, and 7 PRAGMAs verified.\n');

    // -----------------------------------------------------------------
    // 2. Stale dead-PID lock recovery + ownership protection
    // -----------------------------------------------------------------
    console.log('▶ [2/6] Testing stale dead-PID lock recovery & release ownership guard...');
    const deadProc = spawnSync(process.execPath, ['-e', 'process.exit(0)'], { windowsHide: true });
    const deadPid = deadProc.pid!;
    assert.ok(deadPid > 0, 'Must obtain exited child PID');
    assert.strictEqual(isPidAlive(deadPid), false, `Exited PID ${deadPid} must not be alive`);

    fs.writeFileSync(
      expectedLockPath,
      JSON.stringify({ pid: deadPid, startedAt: '2026-01-01T00:00:00.000Z', hostname: os.hostname(), arch: process.arch }),
      'utf8'
    );

    const recovered = acquireDbWriterLock(tmpDbPath);
    assert.strictEqual(recovered, true, 'acquireDbWriterLock must recover stale dead-PID lock');
    const newLock = JSON.parse(fs.readFileSync(expectedLockPath, 'utf8'));
    assert.strictEqual(newLock.pid, process.pid, 'Recovered lock must now belong to current live PID');
    assert.strictEqual(acquireDbWriterLock(tmpDbPath), true, 'Re-entrant acquire by same PID must succeed');

    // Verify stale lock with a live PID belonging to a non-node executable (Windows PID reuse) is recovered
    if (process.platform === 'win32') {
      assert.strictEqual(
        isPidAlive(process.pid, 'some_unrelated_windows_service.exe'),
        false,
        'PID reused by unrelated executable must not be treated as live SQLite writer'
      );
      fs.writeFileSync(
        expectedLockPath,
        JSON.stringify({
          pid: process.pid,
          startedAt: '2026-01-01T00:00:00.000Z',
          hostname: os.hostname(),
          arch: process.arch,
          executable: 'some_unrelated_windows_service.exe',
        }),
        'utf8'
      );
      const recoveredReusedPid = acquireDbWriterLock(tmpDbPath);
      assert.strictEqual(recoveredReusedPid, true, 'acquireDbWriterLock must recover lock when PID was reused by non-node executable');
      releaseDbWriterLock();
    }

    // Verify acquireDbWriterLockWithWait succeeds if lock is released within the grace window
    const waiterHolder = spawnTsxWorker(
      `
        import { acquireDbWriterLock, releaseDbWriterLock } from './apps/web/src/lib/sqliteLock';
        acquireDbWriterLock(${JSON.stringify(tmpDbPath)});
        console.log('WAITER_LOCK_HELD');
        setTimeout(() => {
          releaseDbWriterLock();
          console.log('WAITER_LOCK_RELEASED');
          process.exit(0);
        }, 350);
      `,
      baseEnv
    );
    try {
      await waitForLine(waiterHolder, 'WAITER_LOCK_HELD');
      const acquiredAfterWait = await acquireDbWriterLockWithWait(tmpDbPath, 2500);
      assert.strictEqual(acquiredAfterWait, true, 'acquireDbWriterLockWithWait must succeed once exiting writer releases lock');
      releaseDbWriterLock();
      await waitForExit(waiterHolder);
    } finally {
      if (waiterHolder.exitCode === null) {
        try { waiterHolder.kill('SIGKILL'); } catch {}
      }
    }

    // Verify skip flags in-process when lock not held
    releaseDbWriterLock();
    assert.strictEqual(fs.existsSync(expectedLockPath), false, 'releaseDbWriterLock must remove own lockfile');

    // Write a lock owned by a live dummy PID (current process) with mismatched startedAt and verify release doesn't clobber foreign lock
    fs.writeFileSync(
      expectedLockPath,
      JSON.stringify({ pid: process.pid + 999999, startedAt: new Date().toISOString(), hostname: os.hostname(), arch: process.arch }),
      'utf8'
    );
    releaseDbWriterLock();
    assert.strictEqual(fs.existsSync(expectedLockPath), true, 'releaseDbWriterLock must not delete foreign lockfile');
    fs.unlinkSync(expectedLockPath);

    // Verify NEXT_PHASE and LAB_DISABLE_DB_LOCK skip lock creation
    const skipBuild = runTsxEval(
      `
        import { acquireDbWriterLock } from './apps/web/src/lib/sqliteLock';
        const res = acquireDbWriterLock(${JSON.stringify(tmpDbPath)});
        if (res !== false) process.exit(2);
        process.exit(0);
      `,
      { ...baseEnv, NEXT_PHASE: 'phase-production-build' }
    );
    assert.strictEqual(skipBuild.status, 0, 'NEXT_PHASE=phase-production-build must skip lock');
    assert.strictEqual(fs.existsSync(expectedLockPath), false);

    const skipTestFlag = runTsxEval(
      `
        import { acquireDbWriterLock } from './apps/web/src/lib/sqliteLock';
        const res = acquireDbWriterLock(${JSON.stringify(tmpDbPath)});
        if (res !== false) process.exit(2);
        process.exit(0);
      `,
      { ...baseEnv, LAB_DISABLE_DB_LOCK: '1' }
    );
    assert.strictEqual(skipTestFlag.status, 0, 'LAB_DISABLE_DB_LOCK=1 must skip lock');
    assert.strictEqual(fs.existsSync(expectedLockPath), false);
    console.log('  ✅ [2/6] Passed: Stale dead-PID recovery, ownership guard, and skip flags verified.\n');

    // -----------------------------------------------------------------
    // 3. withSqliteRetry transient lock retry & non-transient fast-fail
    // -----------------------------------------------------------------
    console.log('▶ [3/6] Testing withSqliteRetry contention backoff & exhaustion...');
    const transientErrors = [
      Object.assign(new Error('SQLITE_BUSY: database is locked'), { code: 'SQLITE_BUSY' }),
      Object.assign(new Error('SQLITE_LOCKED: table locked'), { code: 'SQLITE_LOCKED' }),
      Object.assign(new Error('Operation timed out'), { code: 'P1008' }),
      Object.assign(new Error('Timed out fetching a new connection from the connection pool'), { code: 'P2024' }),
      Object.assign(new Error('Raw query failed'), { code: 'P2010', meta: { code: '5', message: 'database is locked' } }),
    ];

    for (let idx = 0; idx < transientErrors.length; idx++) {
      let attempts = 0;
      const result = await withSqliteRetry(async () => {
        attempts++;
        if (attempts < 3) throw transientErrors[idx];
        return `ok-${idx}`;
      }, `transient-${idx}`);
      assert.strictEqual(result, `ok-${idx}`);
      assert.strictEqual(attempts, 3, `Transient error #${idx} must succeed on attempt 3`);
    }

    // Non-transient error must fail immediately without retry
    let nonTransientCalls = 0;
    await assert.rejects(
      withSqliteRetry(async () => {
        nonTransientCalls++;
        throw Object.assign(new Error('UNIQUE constraint failed'), { code: 'P2002' });
      }, 'non-transient'),
      /UNIQUE constraint failed/
    );
    assert.strictEqual(nonTransientCalls, 1, 'Non-transient error must not be retried');

    // Persistent SQLITE_BUSY must exhaust after 6 retries (7 total attempts)
    let persistentCalls = 0;
    await assert.rejects(
      withSqliteRetry(async () => {
        persistentCalls++;
        throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
      }, 'exhaustion'),
      /database is locked/
    );
    assert.strictEqual(persistentCalls, 7, 'Persistent lock error must attempt 1 initial + 6 retries = 7');
    console.log('  ✅ [3/6] Passed: withSqliteRetry handles all transient codes, fast-fails non-transient, and caps at 6 retries.\n');

    // -----------------------------------------------------------------
    // 4. checkpointDbWAL PASSIVE & TRUNCATE verification
    // -----------------------------------------------------------------
    console.log('▶ [4/6] Testing checkpointDbWAL(PASSIVE | TRUNCATE) & connection_limit=1...');
    const cpCheck = runTsxEval(
      `
        import { initDbWAL, checkpointDbWAL, shutdownDbCleanly } from './apps/web/src/lib/prisma';
        async function main() {
          await initDbWAL();
          await checkpointDbWAL('PASSIVE');
          await checkpointDbWAL('TRUNCATE');
          await shutdownDbCleanly();
          console.log('CHECKPOINT_OK');
          process.exit(0);
        }
        main().catch((e) => { console.error(e); process.exit(1); });
      `,
      baseEnv
    );
    assert.strictEqual(cpCheck.status, 0, `checkpointDbWAL must succeed. stderr=${cpCheck.stderr}`);
    assert.ok(cpCheck.stdout.includes('CHECKPOINT_OK'));
    assert.strictEqual(fs.existsSync(expectedLockPath), false, 'Lock must be released after shutdownDbCleanly');
    console.log('  ✅ [4/6] Passed: checkpointDbWAL(PASSIVE/TRUNCATE) & clean lock release verified.\n');

    // -----------------------------------------------------------------
    // 5. /api/internal/shutdown loopback guard + live DB/store cleanup
    // -----------------------------------------------------------------
    console.log('▶ [5/6] Testing /api/internal/shutdown origin/host/proxy rejections & loopback success...');
    const shutdownCheck = runTsxEval(
      `
        import assert from 'node:assert';
        import fs from 'node:fs';
        import { initDbWAL } from './apps/web/src/lib/prisma';
        import { POST } from './apps/web/src/app/api/internal/shutdown/route';

        async function main() {
          await initDbWAL();
          assert.strictEqual(fs.existsSync(${JSON.stringify(expectedLockPath)}), true, 'Lock must be held before shutdown');

          const rejectedCases = [
            new Request('http://192.168.1.50:8080/api/internal/shutdown', {
              method: 'POST',
              headers: { host: '192.168.1.50:8080' },
            }),
            new Request('http://127.0.0.1:8080/api/internal/shutdown', {
              method: 'POST',
              headers: { host: '127.0.0.1:8080', origin: 'http://evil.example.com' },
            }),
            new Request('http://localhost:8080/api/internal/shutdown', {
              method: 'POST',
              headers: { host: 'localhost:8080', origin: 'http://192.168.1.20:8080' },
            }),
            new Request('http://127.0.0.1:8080/api/internal/shutdown', {
              method: 'POST',
              headers: { host: '127.0.0.1:8080', referer: 'http://192.168.1.20:8080/settings' },
            }),
            new Request('http://127.0.0.1:8080/api/internal/shutdown', {
              method: 'POST',
              headers: { host: '127.0.0.1:8080', 'x-forwarded-for': '127.0.0.1' },
            }),
            new Request('http://127.0.0.1:8080/api/internal/shutdown', {
              method: 'POST',
              headers: { host: '127.0.0.1:8080', 'x-forwarded-host': 'localhost:8080' },
            }),
            new Request('http://127.0.0.1:8080/api/internal/shutdown', {
              method: 'POST',
              headers: { host: '127.0.0.1:8080', 'x-real-ip': '192.168.1.5' },
            }),
          ];

          for (const req of rejectedCases) {
            const res = await POST(req);
            assert.strictEqual(res.status, 403, 'Non-loopback/external/proxied shutdown must return 403');
          }

          // Socket IP spoofing check
          const lanSocketReq = new Request('http://127.0.0.1:8080/api/internal/shutdown', {
            method: 'POST',
            headers: { host: '127.0.0.1:8080' },
          });
          Object.defineProperty(lanSocketReq, 'ip', { value: '192.168.1.88' });
          const lanSocketRes = await POST(lanSocketReq);
          assert.strictEqual(lanSocketRes.status, 403, 'Non-loopback socket IP must return 403');

          // Lock must STILL be held after rejected calls
          assert.strictEqual(fs.existsSync(${JSON.stringify(expectedLockPath)}), true, 'Rejected requests must NOT close DB lock');

          // Valid loopback POST (without x-labryo-exit so test inspects response & disk state)
          const okReq = new Request('http://127.0.0.1:8080/api/internal/shutdown', {
            method: 'POST',
            headers: { host: '127.0.0.1:8080', origin: 'http://127.0.0.1:8080' },
          });
          const okRes = await POST(okReq);
          assert.strictEqual(okRes.status, 200, 'Valid loopback shutdown must return 200');
          const body = await okRes.json();
          assert.strictEqual(body.ok, true);
          assert.strictEqual(body.dbClosed, true, 'Loopback shutdown must cleanly close initialized Prisma/WAL DB');
          assert.strictEqual(fs.existsSync(${JSON.stringify(expectedLockPath)}), false, 'Loopback shutdown must release lab.db.lock');
          console.log('SHUTDOWN_ROUTE_OK');
          process.exit(0);
        }
        main().catch((e) => { console.error(e); process.exit(1); });
      `,
      baseEnv
    );
    assert.strictEqual(shutdownCheck.status, 0, `Shutdown route check failed. stderr=${shutdownCheck.stderr} stdout=${shutdownCheck.stdout}`);
    assert.ok(shutdownCheck.stdout.includes('SHUTDOWN_ROUTE_OK'));
    console.log('  ✅ [5/6] Passed: /api/internal/shutdown rejects LAN/external/proxied origins (403) and flushes DB on loopback (200).\n');

    // -----------------------------------------------------------------
    // 6. Desktop graceful shutdown & ia32 LAN Client wiring check
    // -----------------------------------------------------------------
    console.log('▶ [6/6] Verifying Electron main.js graceful shutdown ordering & ia32 mode...');
    const mainJsPath = path.join(ROOT, 'apps', 'desktop', 'main.js');
    const mainJs = fs.readFileSync(mainJsPath, 'utf8');
    const syntax = spawnSync(process.execPath, ['--check', mainJsPath], { encoding: 'utf8', windowsHide: true });
    assert.strictEqual(syntax.status, 0, `apps/desktop/main.js syntax check failed: ${syntax.stderr}`);

    const idxGracefulReq = mainJs.indexOf('requestBackendGracefulShutdown(WEB_PORT, 4000)');
    const idxTaskkill = mainJs.indexOf('taskkill /pid ${pid} /T /F');
    assert.ok(idxGracefulReq > 0 && idxTaskkill > idxGracefulReq, 'killBackendProcess must invoke /api/internal/shutdown (4000ms timeout) BEFORE taskkill fallback');
    assert.ok(mainJs.includes("process.env.LAB_32BIT_LOCAL_MODE = '1'"), 'ia32 standalone must set LAB_32BIT_LOCAL_MODE=1');
    assert.ok(mainJs.includes("process.env.LAB_LAN_CLIENT_MODE = '1'"), 'LAN client mode must set LAB_LAN_CLIENT_MODE=1');
    assert.ok(mainJs.includes('isLanClientMode ? Promise.resolve(true) : ensureServerStarted()'), 'LAN client mode must not spawn local Next.js server');

    const prismaSrc = fs.readFileSync(path.join(ROOT, 'apps', 'web', 'src', 'lib', 'prisma.ts'), 'utf8');
    assert.ok(prismaSrc.includes("params.set('connection_limit', '1')"), 'prisma.ts must enforce connection_limit=1');
    assert.ok(prismaSrc.includes('PRAGMA synchronous = FULL;'), 'prisma.ts must enforce synchronous = FULL');
    assert.ok(prismaSrc.includes('PRAGMA busy_timeout = 15000;'), 'prisma.ts must enforce busy_timeout = 15000');
    assert.ok(
      prismaSrc.includes('PRAGMA mmap_size = ${mmapSize};') && prismaSrc.includes("process.platform === 'win32' ? 0 : 268435456"),
      'prisma.ts must enforce mmap_size = 0 on Windows (AUD-95) and 268435456 elsewhere'
    );
    assert.ok(!prismaSrc.includes('$executeRawUnsafe(\'PRAGMA'), 'prisma.ts must never invoke PRAGMA via $executeRawUnsafe');
    console.log('  ✅ [6/6] Passed: main.js shutdown order, ia32 LAN Client mode, and prisma.ts static invariants verified.\n');

    console.log('==========================================================');
    console.log('🎉 ALL 6/6 PHASE 1 VERIFICATION CHECKS PASSED!');
    console.log('==========================================================');
  } finally {
    releaseDbWriterLock();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Phase 1 verification failed:', err);
    process.exit(1);
  });
