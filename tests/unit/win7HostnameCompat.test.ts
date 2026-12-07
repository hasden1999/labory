import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import {
  getSafeHostname,
  resolveFallbackHostname,
} from '../../apps/web/src/lib/safeHostname';
import {
  acquireDbWriterLock,
  releaseDbWriterLock,
  resolveDbLockPath,
} from '../../apps/web/src/lib/sqliteLock';
import { getServerStatus } from '../../apps/web/src/lib/networkDeviceManager';

function makeWin7EnosysError(): Error {
  const err = new Error(
    'A system error occurred: uv_os_gethostname returned ENOSYS (function not implemented)'
  ) as Error & { code?: string };
  err.code = 'ERR_SYSTEM_ERROR';
  return err;
}

async function run() {
  const rootDir = path.resolve(__dirname, '../..');
  const compatScript = path.join(rootDir, 'apps', 'desktop', 'services', 'win7NodeCompat.js');
  assert.ok(fs.existsSync(compatScript), 'win7NodeCompat.js must exist');

  // 1. resolveFallbackHostname precedence
  assert.equal(
    resolveFallbackHostname({ COMPUTERNAME: 'LAB-WIN7-PC', HOSTNAME: 'other' }),
    'LAB-WIN7-PC'
  );
  assert.equal(
    resolveFallbackHostname({ COMPUTERNAME: '   ', HOSTNAME: 'lab-host' }),
    'lab-host'
  );
  assert.equal(resolveFallbackHostname({ HOSTNAME: '0.0.0.0' }), 'localhost');
  assert.equal(resolveFallbackHostname({}), 'localhost');

  // 2. Simulate Windows 7 uv_os_gethostname ENOSYS in-process
  const origHostname = os.hostname;
  const origComputerName = process.env.COMPUTERNAME;
  const origEnvHostname = process.env.HOSTNAME;
  const origSkipLock = process.env.LABRYO_SKIP_DB_LOCK;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-win7-hostname-'));
  const fakeDbPath = path.join(tmpDir, 'lab.db');
  const lockPath = resolveDbLockPath(fakeDbPath);

  try {
    (os as unknown as { hostname: () => string }).hostname = () => {
      throw makeWin7EnosysError();
    };
    process.env.COMPUTERNAME = 'WIN7-LAB-01';
    delete process.env.HOSTNAME;
    delete process.env.LABRYO_SKIP_DB_LOCK;

    // 2a. getSafeHostname falls back cleanly
    assert.equal(getSafeHostname(), 'WIN7-LAB-01');

    // 2b. acquireDbWriterLock succeeds without throwing ENOSYS and writes fallback hostname
    const acquired = acquireDbWriterLock(fakeDbPath);
    assert.equal(acquired, true, 'acquireDbWriterLock must succeed when os.hostname throws ENOSYS');
    assert.ok(fs.existsSync(lockPath), 'SQLite writer lock file must be created');
    const lockJson = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    assert.equal(lockJson.hostname, 'WIN7-LAB-01');
    releaseDbWriterLock(fakeDbPath);

    // 2c. getServerStatus succeeds without throwing ENOSYS
    const status = getServerStatus();
    assert.equal(status.hostname, 'WIN7-LAB-01');
    assert.ok(status.hostUrl.includes('WIN7-LAB-01'), `Expected hostUrl to include hostname, got ${status.hostUrl}`);

    // 2d. Empty env falls back to 'localhost'
    delete process.env.COMPUTERNAME;
    assert.equal(getSafeHostname(), 'localhost');
  } finally {
    (os as unknown as { hostname: () => string }).hostname = origHostname;
    if (origComputerName === undefined) delete process.env.COMPUTERNAME;
    else process.env.COMPUTERNAME = origComputerName;
    if (origEnvHostname === undefined) delete process.env.HOSTNAME;
    else process.env.HOSTNAME = origEnvHostname;
    if (origSkipLock === undefined) delete process.env.LABRYO_SKIP_DB_LOCK;
    else process.env.LABRYO_SKIP_DB_LOCK = origSkipLock;
    try {
      releaseDbWriterLock(fakeDbPath);
    } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 3. End-to-end child process test of win7NodeCompat.js (CJS, node:os, ESM, and pino/Baileys)
  const childCode = `
    const os = require('os');
    os.hostname = function brokenWin7Hostname() {
      const e = new Error('A system error occurred: uv_os_gethostname returned ENOSYS (function not implemented)');
      e.code = 'ERR_SYSTEM_ERROR';
      throw e;
    };
    require(${JSON.stringify(compatScript)});
    const cjsHost = require('os').hostname();
    const nodeOsHost = require('node:os').hostname();
    let pinoOk = false;
    try {
      const pino = require('pino');
      const logger = pino({ level: 'silent' });
      pinoOk = typeof logger.info === 'function';
    } catch (e) {
      if (e && e.code === 'MODULE_NOT_FOUND') {
        pinoOk = true;
      } else {
        throw e;
      }
    }
    import('node:os').then((esmOs) => {
      const esmHost = esmOs.hostname();
      console.log(JSON.stringify({ cjsHost, nodeOsHost, esmHost, pinoOk }));
    }).catch((err) => {
      console.error(err);
      process.exit(1);
    });
  `;

  const childRes = spawnSync(process.execPath, ['-e', childCode], {
    cwd: rootDir,
    env: { ...process.env, COMPUTERNAME: 'WIN7-CLINIC-64', HOSTNAME: '' },
    encoding: 'utf8',
    windowsHide: true,
  });

  assert.equal(
    childRes.status,
    0,
    `Child compat test failed (status=${childRes.status}):\nstdout=${childRes.stdout}\nstderr=${childRes.stderr}`
  );
  const parsed = JSON.parse(childRes.stdout.trim());
  assert.equal(parsed.cjsHost, 'WIN7-CLINIC-64');
  assert.equal(parsed.nodeOsHost, 'WIN7-CLINIC-64');
  assert.equal(parsed.esmHost, 'WIN7-CLINIC-64');
  assert.equal(parsed.pinoOk, true);

  // 4. Repo-wide static guard: ZERO unguarded os.hostname() calls anywhere in apps/ or packages/
  const allowedWrapperFiles = new Set([
    path.normalize(path.join(rootDir, 'apps', 'web', 'src', 'lib', 'safeHostname.ts')),
    path.normalize(path.join(rootDir, 'apps', 'desktop', 'services', 'win7NodeCompat.js')),
  ]);
  const skipDirs = new Set([
    'node_modules',
    '.next',
    'dist',
    'dist-client',
    'dist-legacy',
    'dist-win7-x64',
    'engine',
    'engine-legacy',
    'engine-win7-x64',
    'coverage',
    '.git',
  ]);
  const violations: string[] = [];
  const walkSourceFiles = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skipDirs.has(entry.name)) walkSourceFiles(full);
        continue;
      }
      if (!/\.(ts|tsx|js|cjs|mjs)$/i.test(entry.name)) continue;
      if (allowedWrapperFiles.has(path.normalize(full))) continue;
      const src = fs.readFileSync(full, 'utf8');
      if (/\bos\.hostname\s*\(/.test(src)) {
        violations.push(path.relative(rootDir, full));
      }
    }
  };
  walkSourceFiles(path.join(rootDir, 'apps'));
  walkSourceFiles(path.join(rootDir, 'packages'));
  assert.deepEqual(
    violations,
    [],
    `Unguarded os.hostname() calls found in application source: ${violations.join(', ')}`
  );

  // 5. Desktop main.js & build-legacy-installer.js permanent Win7 ENOSYS build-gate guards
  const mainJs = fs.readFileSync(path.join(rootDir, 'apps', 'desktop', 'main.js'), 'utf8');
  assert.ok(mainJs.includes('win7NodeCompat.js'), 'main.js must reference win7NodeCompat.js');
  assert.ok(mainJs.includes("'-r', win7CompatScript"), 'main.js must preload win7NodeCompat.js with -r');
  assert.ok(
    mainJs.includes('app.asar.unpacked'),
    'main.js must resolve unpacked win7NodeCompat.js outside app.asar'
  );

  const legacyBuilder = fs.readFileSync(
    path.join(rootDir, 'tools', 'build-legacy-installer.js'),
    'utf8'
  );
  assert.ok(
    legacyBuilder.includes('injectWin7HostnameFixIntoServerJs'),
    'build-legacy-installer.js must inject LABRYO_WIN7_HOSTNAME_FIX into packaged server.js'
  );
  assert.ok(
    legacyBuilder.includes('win7_enosys_sim.js'),
    'build-legacy-installer.js Smoke Gate must simulate Windows 7 uv_os_gethostname ENOSYS'
  );
  assert.ok(
    legacyBuilder.includes("'/api/patients', 'POST'"),
    'build-legacy-installer.js Smoke Gate must verify POST /api/patients under simulated Win7 ENOSYS'
  );
  assert.ok(
    legacyBuilder.includes("'/api/network/status'"),
    'build-legacy-installer.js Smoke Gate must verify GET /api/network/status under simulated Win7 ENOSYS'
  );

  console.log('✅ win7HostnameCompat: all Windows 7 ENOSYS protection & repo-wide build-gate checks passed.');
}

run().catch((err) => {
  console.error('❌ win7HostnameCompat failed:', err);
  process.exit(1);
});
