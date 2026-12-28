import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import Module from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

const ROOT = path.resolve(__dirname, '..', '..');
const DESKTOP_DIR = path.join(ROOT, 'apps', 'desktop');

const recoveryService = require('../../apps/desktop/services/recoveryService.js');
const diagnosticsService = require('../../apps/desktop/services/diagnosticsService.js');
const publishRelease = require('../../tools/deploy/publish_desktop_release.js');

function parseSqlitePathFromDatabaseUrl(): string | null {
  const raw = String(process.env.DATABASE_URL || '').trim();
  if (!raw.startsWith('file:')) return null;
  const cleaned = raw.slice('file:'.length).split('?')[0];
  return path.resolve(cleaned);
}

async function withMockedMainExports<T>(
  appDataRoot: string,
  canonicalUserData: string,
  fn: (mainExports: any) => Promise<T> | T
): Promise<T> {
  const origLoad = (Module as any)._load;
  const mainJsPath = path.join(DESKTOP_DIR, 'main.js');
  (Module as any)._load = function (request: string, parent: any, isMain: boolean) {
    if (request === 'electron') {
      return {
        app: {
          getVersion: () => '2.5.2',
          getName: () => '@lab-manager/desktop',
          getPath: (name: string) => {
            if (name === 'userData') return canonicalUserData;
            if (name === 'appData') return appDataRoot;
            return appDataRoot;
          },
          getAppPath: () => DESKTOP_DIR,
          isPackaged: true,
          disableHardwareAcceleration: () => {},
          commandLine: { appendSwitch: () => {} },
          requestSingleInstanceLock: () => true,
          whenReady: () => new Promise(() => {}),
          on: () => {},
          quit: () => {},
        },
        BrowserWindow: class {},
        ipcMain: { handle: () => {}, on: () => {} },
        shell: { openExternal: () => Promise.resolve(), openPath: () => Promise.resolve('') },
        dialog: { showMessageBoxSync: () => 0, showMessageBox: async () => ({ response: 0 }) },
        Tray: class {},
        Menu: { buildFromTemplate: () => ({}) },
        nativeImage: { createEmpty: () => ({}) },
        Notification: { isSupported: () => false },
        powerMonitor: { on: () => {} },
        screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1440, height: 900 } }), on: () => {} },
      };
    }
    return origLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[require.resolve(mainJsPath)];
    const mainExports = require(mainJsPath);
    return await fn(mainExports);
  } finally {
    (Module as any)._load = origLoad;
  }
}

async function suite1_AppDataGuardAndRecovery(templateDbPath: string) {
  console.log('▶ [1/6] Testing AppData canonical userData guard & anomaly halt/recovery...');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-appdata-guard-'));
  const appDataDir = path.join(tmpRoot, 'AppData', 'Roaming');
  const canonicalUserData = path.join(appDataDir, '@lab-manager', 'desktop');
  const canonicalDataDir = path.join(canonicalUserData, 'data');

  try {
    await withMockedMainExports(appDataDir, canonicalUserData, async (mainExports) => {
      // 1a. Truly fresh install -> 'fresh'
      const freshRes = mainExports.verifyCanonicalUserDataGuard({
        isPackaged: true,
        canonicalUserData,
        appDataDir,
        isIa32: false,
      });
      assert.equal(freshRes.status, 'fresh');

      // 1b. Sibling folder in %APPDATA%\Labryo LIMS\data\lab.db (proves appData scan, NOT dirname(@lab-manager)!)
      const siblingDir = path.join(appDataDir, 'Labryo LIMS');
      fs.mkdirSync(path.join(siblingDir, 'data'), { recursive: true });
      fs.copyFileSync(templateDbPath, path.join(siblingDir, 'data', 'lab.db'));

      const siblingRes = mainExports.verifyCanonicalUserDataGuard({
        isPackaged: true,
        canonicalUserData,
        appDataDir,
        isIa32: false,
      });
      assert.equal(siblingRes.status, 'sibling_detected', 'Must detect sibling DB relative to %APPDATA% even for scoped @lab-manager/desktop');
      assert.equal(path.resolve(siblingRes.siblingWithDb), path.resolve(siblingDir));

      // Default choice 0 (safe exit) MUST halt startup and NEVER seed an empty DB
      const safeExitOutcome = await mainExports.handleUserDataGuardAnomaly(siblingRes, {
        showMessageBoxSync: () => 0,
        openPath: () => {},
        isIa32: false,
      });
      assert.equal(safeExitOutcome.proceed, false);
      assert.equal(safeExitOutcome.action, 'safe_exit');
      assert.equal(fs.existsSync(path.join(canonicalDataDir, 'lab.db')), false, 'Safe exit must NOT create empty lab.db');

      // Choice 1 (copy after temp verification) with REAL SQLite verification succeeds cleanly
      const copyOutcome = await mainExports.handleUserDataGuardAnomaly(siblingRes, {
        showMessageBoxSync: () => 1,
        openPath: () => {},
        isIa32: false,
        runtimeExe: process.execPath,
        useElectronRunAsNode: false,
      });
      assert.equal(copyOutcome.proceed, true);
      assert.equal(copyOutcome.action, 'copied_sibling');
      assert.equal(fs.existsSync(path.join(canonicalDataDir, 'lab.db')), true, 'Verified sibling DB must be copied atomically');

      // 1c. Now canonical DB exists -> 'ok'
      const okRes = mainExports.verifyCanonicalUserDataGuard({
        isPackaged: true,
        canonicalUserData,
        appDataDir,
        isIa32: false,
      });
      assert.equal(okRes.status, 'ok');

      // 1d. Remove canonical DB AND sibling, leave config_lock_snapshot.json -> 'missing_db_with_live_artifacts'
      fs.unlinkSync(path.join(canonicalDataDir, 'lab.db'));
      fs.rmSync(siblingDir, { recursive: true, force: true });
      fs.writeFileSync(path.join(canonicalDataDir, 'config_lock_snapshot.json'), JSON.stringify({ version: 2 }), 'utf8');

      const missingRes = mainExports.verifyCanonicalUserDataGuard({
        isPackaged: true,
        canonicalUserData,
        appDataDir,
        isIa32: false,
      });
      assert.equal(missingRes.status, 'missing_db_with_live_artifacts');
      assert.ok(missingRes.detectedArtifacts.includes('config_lock_snapshot.json'));

      // Choice 0 halts cleanly without seeding empty DB
      const haltMissing = await mainExports.handleUserDataGuardAnomaly(missingRes, {
        showMessageBoxSync: () => 0,
        openPath: () => {},
        isIa32: false,
      });
      assert.equal(haltMissing.proceed, false);
      assert.equal(fs.existsSync(path.join(canonicalDataDir, 'lab.db')), false);

      // 1e. resolveVerificationRuntime & isExactUrlOriginMatch & startDeviceBridgeBestEffort regression checks
      const rtRunAsNode = mainExports.resolveVerificationRuntime({
        execPath: 'C:\\Program Files\\Labryo\\Labryo.exe',
        useElectronRunAsNode: true,
        projectRoot: ROOT,
      });
      assert.equal(rtRunAsNode.runtimeExe, 'C:\\Program Files\\Labryo\\Labryo.exe');
      assert.equal(rtRunAsNode.useElectronRunAsNode, true);
      assert.ok(rtRunAsNode.prismaClientPath && fs.existsSync(rtRunAsNode.prismaClientPath), 'Must resolve default prismaClientPath');

      const fakeResDir = path.join(tmpRoot, 'resources-with-node');
      const fakeBundledNode = path.join(fakeResDir, 'engine', 'node', 'node.exe');
      fs.mkdirSync(path.dirname(fakeBundledNode), { recursive: true });
      fs.writeFileSync(fakeBundledNode, 'stub');
      const rtBundled = mainExports.resolveVerificationRuntime({
        execPath: 'C:\\Program Files\\Labryo\\Labryo.exe',
        resourcesPath: fakeResDir,
        projectRoot: ROOT,
        useElectronRunAsNode: false,
      });
      assert.equal(rtBundled.runtimeExe, fakeBundledNode, 'Must fall back to engine/node/node.exe when primary engine/node.exe is absent');
      assert.equal(rtBundled.useElectronRunAsNode, false);

      // Batch 4 (AUD-69): Primary Win7 x64 path `engine/node.exe` MUST take priority over legacy `engine/node/node.exe`
      const primaryWin7Node = path.join(fakeResDir, 'engine', 'node.exe');
      fs.writeFileSync(primaryWin7Node, 'stub-win7-x64');
      const rtPrimary = mainExports.resolveVerificationRuntime({
        execPath: 'C:\\Program Files\\Labryo\\Labryo.exe',
        resourcesPath: fakeResDir,
        projectRoot: ROOT,
        useElectronRunAsNode: false,
      });
      assert.equal(rtPrimary.runtimeExe, primaryWin7Node, 'Must prioritize engine/node.exe on Win7 x64');
      assert.equal(rtPrimary.useElectronRunAsNode, false);

      const rtElectronFallback = mainExports.resolveVerificationRuntime({
        execPath: 'C:\\Program Files\\Labryo\\Labryo.exe',
        resourcesPath: path.join(tmpRoot, 'no-bundled-node'),
        projectRoot: ROOT,
        useElectronRunAsNode: false,
      });
      assert.equal(rtElectronFallback.runtimeExe, 'C:\\Program Files\\Labryo\\Labryo.exe');
      assert.equal(
        rtElectronFallback.useElectronRunAsNode,
        true,
        'Falling back to non-node Electron exe MUST force ELECTRON_RUN_AS_NODE=1 to prevent recursive GUI launch'
      );

      const rtNodeFallback = mainExports.resolveVerificationRuntime({
        execPath: 'C:\\nodejs\\node.exe',
        resourcesPath: path.join(tmpRoot, 'no-bundled-node'),
        projectRoot: ROOT,
        useElectronRunAsNode: false,
      });
      assert.equal(rtNodeFallback.useElectronRunAsNode, false, 'Plain node.exe must not require ELECTRON_RUN_AS_NODE=1');

      // Exact LAN origin matching (prevents 192.168.1.5 prefix collision with 192.168.1.50)
      assert.equal(mainExports.isExactUrlOriginMatch('http://192.168.1.5:8080/settings', 'http://192.168.1.5:8080'), true);
      assert.equal(mainExports.isExactUrlOriginMatch('http://192.168.1.50:8080/settings', 'http://192.168.1.5'), false);
      assert.equal(mainExports.isExactUrlOriginMatch('http://192.168.1.50:8080/settings', 'http://192.168.1.5:8080'), false);
      assert.equal(mainExports.isExactUrlOriginMatch('not-a-url', 'http://192.168.1.5:8080'), false);

      // startDeviceBridgeBestEffort restarts device bridge cleanly with writable dataDir
      let startedBridgeArgs: any = null;
      const bridgeStarted = mainExports.startDeviceBridgeBestEffort({
        dataDir: canonicalDataDir,
        port: 5055,
        webPort: 8088,
        service: {
          start: async (cfg: any) => {
            startedBridgeArgs = cfg;
          },
        },
      });
      assert.equal(bridgeStarted, true);
      assert.deepEqual(startedBridgeArgs, {
        port: 5055,
        host: '127.0.0.1',
        webPort: 8088,
        dataDir: canonicalDataDir,
      });
    });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
  console.log('   ✓ AppData guard (scoped %APPDATA% sibling scan, live artifact halt, verified copy) passed');
}

async function suite2_PreUpdateBackupHardening(templateDbPath: string) {
  console.log('▶ [2/6] Testing pre-update backup manifest SHA-256, live-lock abort, LAN client skip & backupEngine exclusion...');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-preupd-harden-'));
  const dataDir = path.join(tmpDir, 'data');
  const backupsDir = path.join(dataDir, 'backups');
  fs.mkdirSync(backupsDir, { recursive: true });
  fs.copyFileSync(templateDbPath, path.join(dataDir, 'lab.db'));
  fs.writeFileSync(path.join(dataDir, 'config_lock_snapshot.json'), JSON.stringify({ version: 2, payload: {} }), 'utf8');
  fs.writeFileSync(path.join(tmpDir, 'display-zoom.json'), JSON.stringify({ factor: 1.0 }), 'utf8');

  const origLoad = (Module as any)._load;
  const origDataDir = process.env.LABRYO_DATA_DIR;
  const origSkipSvc = process.env.LABRYO_SKIP_WIN_SERVICES;
  process.env.LABRYO_DATA_DIR = dataDir;
  process.env.LABRYO_SKIP_WIN_SERVICES = '1';

  const mockAutoUpdater: any = {
    channel: 'stable',
    allowPrerelease: false,
    on: () => {},
    quitAndInstallCalls: 0,
    quitAndInstall() {
      this.quitAndInstallCalls += 1;
    },
  };

  (Module as any)._load = function (request: string, parent: any, isMain: boolean) {
    if (request === 'electron') {
      return {
        app: { getVersion: () => '2.5.2', getName: () => '@lab-manager/desktop', getPath: () => tmpDir, isPackaged: true },
        ipcMain: { handle: () => {} },
      };
    }
    if (request === 'electron-updater') {
      return { autoUpdater: mockAutoUpdater };
    }
    return origLoad.call(this, request, parent, isMain);
  };

  try {
    const updPath = path.join(DESKTOP_DIR, 'services', 'updateService.js');
    delete require.cache[require.resolve(updPath)];
    const { UpdateService } = require(updPath);
    const svc = new UpdateService();
    svc.log = () => {};
    svc.setRolloutManifestFetcher(async () => null);
    svc.state.latestVersion = '2.5.3';

    // 2a. createPreUpdateBackup creates SHA-256 manifest + verifies hashes
    const created = await svc.createPreUpdateBackup({ fromVersion: '2.5.2', targetVersion: '2.5.3', quiesced: true });
    assert.equal(created, true);
    const groups = recoveryService.parsePreUpdateSnapshotGroups(backupsDir);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].hasManifest, true);
    assert.equal(groups[0].fromVersion, '2.5.2');
    assert.equal(groups[0].targetVersion, '2.5.3');
    assert.equal(groups[0].quiesced, true);

    const manifestPath = path.join(backupsDir, `pre_update_${groups[0].snapshotId}_manifest.json`);
    const manifestObj = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(manifestObj.schemaVersion, 1);
    const dbEntry = manifestObj.files.find((f: any) => f.logicalName === 'lab.db');
    assert.ok(dbEntry && /^[0-9a-f]{64}$/.test(dbEntry.sha256), 'Manifest must record valid SHA-256 for lab.db');

    // 2b. Live lab.db.lock held by active PID aborts quitAndInstall BEFORE torn backup & triggers recovery handler!
    fs.writeFileSync(path.join(dataDir, 'lab.db.lock'), JSON.stringify({ pid: process.pid }), 'utf8');
    let recoveryRan = false;
    let backupAttempted = false;
    svc.waitForDatabaseQuiescence = async () => false;
    svc.createPreUpdateBackup = async () => {
      backupAttempted = true;
      return true;
    };
    svc.setBeforeInstallHandler(async () => {});
    svc.setBackupFailureRecoveryHandler(async () => {
      recoveryRan = true;
    });
    const lockAbortRes = await svc.quitAndInstall();
    assert.equal(lockAbortRes.success, false);
    assert.equal(lockAbortRes.error, 'DB_LOCK_HELD');
    assert.equal(backupAttempted, false, 'Must NOT attempt torn SQLite backup while live PID holds lab.db.lock');
    assert.equal(recoveryRan, true, 'Must trigger backupFailureRecoveryHandler when aborting on live lock');
    fs.unlinkSync(path.join(dataDir, 'lab.db.lock'));

    // 2c. LAN Client mode skips local DB quiescence & pre-update backup cleanly
    const lanSvc = new UpdateService();
    lanSvc.log = () => {};
    lanSvc.setRolloutManifestFetcher(async () => null);
    lanSvc.setLanClientModeProvider(() => true);
    let hostBackupCalled = false;
    lanSvc.createPreUpdateBackup = async () => {
      hostBackupCalled = true;
      return true;
    };
    const lanRes = await lanSvc.quitAndInstall();
    assert.equal(lanRes.success, true);
    assert.equal(lanRes.lanClient, true);
    assert.equal(hostBackupCalled, false, 'LAN Client mode must skip local DB pre-update backup');

    // 2d. backupEngine.ts list & prune MUST exclude pre_update_* and safety_restore_* files
    fs.writeFileSync(path.join(backupsDir, 'regular_backup_1.json'), '{"ok":true}', 'utf8');
    fs.writeFileSync(path.join(backupsDir, 'safety_restore_2026-11-28T00-00-00-000Z.json'), '{"ok":true}', 'utf8');
    const { listBackupSnapshotsUnified, pruneBackupSnapshotsUnified } = await import('../../apps/web/src/lib/backupEngine');
    const listed = listBackupSnapshotsUnified().map((b) => b.fileName);
    assert.ok(listed.includes('regular_backup_1.json'));
    assert.ok(!listed.some((n) => n.startsWith('pre_update_') || n.startsWith('safety_restore_')), 'Regular backup list must exclude pre_update_* and safety_restore_*');
    pruneBackupSnapshotsUnified(0);
    assert.equal(fs.existsSync(manifestPath), true, 'Regular prune must NEVER delete pre_update_* files');
  } finally {
    (Module as any)._load = origLoad;
    if (origDataDir === undefined) delete process.env.LABRYO_DATA_DIR;
    else process.env.LABRYO_DATA_DIR = origDataDir;
    if (origSkipSvc === undefined) delete process.env.LABRYO_SKIP_WIN_SERVICES;
    else process.env.LABRYO_SKIP_WIN_SERVICES = origSkipSvc;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  console.log('   ✓ Pre-update backup SHA-256 manifest, live lock abort, LAN client skip & backupEngine exclusion passed');
}

async function suite3_AtomicPreUpdateRestore(templateDbPath: string) {
  console.log('▶ [3/6] Testing atomic IPC pre-update restore (Phase 0 WAL verify, swap, rollback, origin/LAN guards)...');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-atomic-restore-'));
  const userDataDir = path.join(tmpDir, 'userData');
  const dataDir = path.join(userDataDir, 'data');
  const backupsDir = path.join(dataDir, 'backups');
  fs.mkdirSync(backupsDir, { recursive: true });

  try {
    // 3a. Loopback sender & snapshotId guards
    assert.equal(recoveryService.isAllowedLoopbackSenderUrl('http://127.0.0.1:8080/settings', 8080), true);
    assert.equal(recoveryService.isAllowedLoopbackSenderUrl('http://localhost:8080/settings', 8080), true);
    assert.equal(recoveryService.isAllowedLoopbackSenderUrl('http://192.168.1.50:8080/settings', 8080), false);
    assert.equal(recoveryService.isAllowedLoopbackSenderUrl('http://127.0.0.1:9999/settings', 8080), false);
    assert.equal(recoveryService.isAllowedLoopbackSenderUrl('file:///C:/evil.html', 8080), false);

    assert.equal(recoveryService.isValidSnapshotId('2026-11-28T10-20-30-123Z'), true);
    assert.equal(recoveryService.isValidSnapshotId('../2026-11-28T10-20-30-123Z'), false);
    assert.equal(recoveryService.isValidSnapshotId('arbitrary'), false);

    const lanBlocked = await recoveryService.executeAtomicPreUpdateRestore({
      dataDir,
      userDataDir,
      snapshotId: '2026-11-28T10-20-30-123Z',
      isLanClientMode: true,
    });
    assert.equal(lanBlocked.success, false);
    assert.equal(lanBlocked.code, 'RESTORE_HOST_ONLY');

    // 3b. Prepare REAL SQLite snapshot DB with WAL data ("Patient Before Update")
    const snapId = '2026-11-28T09-15-00-000Z';
    const liveDbPath = path.join(dataDir, 'lab.db');
    fs.copyFileSync(templateDbPath, liveDbPath);

    const dbUrl = `file:${liveDbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000`;
    let prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    await prisma.$connect();
    await prisma.$queryRawUnsafe('PRAGMA journal_mode=WAL;');
    await prisma.patient.create({
      data: { id: 'pat-before', name: 'Patient Before Update', age: 30, gender: 'M' },
    });
    await prisma.$disconnect();

    // Copy snapshot files WITH prefix (including WAL/SHM if present) + SHA-256 manifest
    const snapFiles: Array<{ logicalName: string; fileName: string; sizeBytes: number; sha256: string }> = [];
    for (const f of ['lab.db', 'lab.db-wal', 'lab.db-shm']) {
      const src = path.join(dataDir, f);
      if (fs.existsSync(src)) {
        const destName = `pre_update_${snapId}_${f}`;
        const dest = path.join(backupsDir, destName);
        fs.copyFileSync(src, dest);
        snapFiles.push({
          logicalName: f,
          fileName: destName,
          sizeBytes: fs.statSync(dest).size,
          sha256: recoveryService.sha256FileSync(dest),
        });
      }
    }
    fs.writeFileSync(
      path.join(backupsDir, `pre_update_${snapId}_manifest.json`),
      JSON.stringify({ schemaVersion: 1, snapshotId: snapId, fromVersion: '2.5.1', targetVersion: '2.5.2', files: snapFiles }, null, 2),
      'utf8'
    );

    // Mutate LIVE DB to represent post-update state ("Patient After Update") + stale post-update config_lock_snapshot.json
    prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    await prisma.$connect();
    await prisma.patient.create({
      data: { id: 'pat-after', name: 'Patient After Update', age: 44, gender: 'F' },
    });
    await prisma.$queryRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE);');
    await prisma.$disconnect();
    fs.writeFileSync(path.join(dataDir, 'config_lock_snapshot.json'), JSON.stringify({ version: 2, appVersion: '2.5.2' }), 'utf8');

    // 3c. Tampered/corrupted snapshot MUST fail in Phase 0 WITHOUT stopping live backend!
    const badSnapId = '2026-11-28T08-00-00-000Z';
    fs.writeFileSync(path.join(backupsDir, `pre_update_${badSnapId}_lab.db`), 'NOT_A_VALID_SQLITE_FILE', 'utf8');
    let stopCalledOnCorrupt = false;
    const corruptRes = await recoveryService.executeAtomicPreUpdateRestore({
      dataDir,
      userDataDir,
      snapshotId: badSnapId,
      isLanClientMode: false,
      runtimeExe: process.execPath,
      useElectronRunAsNode: false,
      stopServicesFn: async () => {
        stopCalledOnCorrupt = true;
      },
    });
    assert.equal(corruptRes.success, false);
    assert.equal(corruptRes.code, 'SNAPSHOT_VERIFICATION_FAILED');
    assert.equal(stopCalledOnCorrupt, false, 'Corrupt snapshot must fail in Phase 0 BEFORE stopping live services');

    // 3d. Simulated Phase 4 /ready failure MUST automatically rollback to post-update live DB!
    const rollbackRes = await recoveryService.executeAtomicPreUpdateRestore({
      dataDir,
      userDataDir,
      snapshotId: snapId,
      isLanClientMode: false,
      runtimeExe: process.execPath,
      useElectronRunAsNode: false,
      confirmFn: async () => true,
      stopServicesFn: async () => {},
      waitForQuiescenceFn: async () => true,
      startServicesFn: async () => {},
      waitForReadyFn: async () => true,
      simulateFailureStage: 'ready',
    });
    assert.equal(rollbackRes.success, false);
    assert.equal(rollbackRes.rolledBack, true);

    prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    await prisma.$connect();
    const afterRollbackPatients = await prisma.patient.findMany({ select: { id: true } });
    await prisma.$disconnect();
    assert.ok(
      afterRollbackPatients.some((p) => p.id === 'pat-after'),
      'Automatic rollback must preserve original live DB (pat-after still present)'
    );
    assert.equal(fs.existsSync(path.join(dataDir, 'config_lock_snapshot.json')), true, 'Rollback must restore original config_lock_snapshot.json');

    // 3e. Full successful atomic restore -> live DB restored to pat-before, safety backup created, stale config_lock removed!
    const stages: string[] = [];
    const okRes = await recoveryService.executeAtomicPreUpdateRestore({
      dataDir,
      userDataDir,
      snapshotId: snapId,
      isLanClientMode: false,
      runtimeExe: process.execPath,
      useElectronRunAsNode: false,
      confirmFn: async ({ verifyRes }: any) => {
        assert.equal(verifyRes.counts.patients, 1);
        return true;
      },
      stopServicesFn: async () => {},
      waitForQuiescenceFn: async () => true,
      startServicesFn: async () => {},
      waitForReadyFn: async () => true,
      onProgress: (p: any) => stages.push(p.stage),
    });
    assert.equal(okRes.success, true);
    assert.ok(okRes.safetyBackupDir && fs.existsSync(path.join(okRes.safetyBackupDir, 'lab.db')), 'Safety backup of live DB must be preserved');
    assert.equal(fs.existsSync(path.join(dataDir, 'config_lock_snapshot.json')), false, 'Stale post-update config_lock_snapshot.json must be removed when absent from snapshot');
    assert.ok(stages.includes('verifying_snapshot') && stages.includes('swapping_files') && stages.includes('restarting_backend'));

    prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    await prisma.$connect();
    const restoredPatients = await prisma.patient.findMany({ select: { id: true } });
    await prisma.$disconnect();
    assert.deepEqual(
      restoredPatients.map((p) => p.id),
      ['pat-before'],
      'Restored live DB must contain exact pre-update snapshot state'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  console.log('   ✓ Atomic pre-update restore (Phase 0 WAL verify, corrupt rejection, rollback, live swap) passed');
}

async function suite4_ZeroPhiDiagnosticsAndLogHygiene() {
  console.log('▶ [4/6] Testing Zero-PHI diagnostics ZIP, 15+ token redaction, internal diagnostics-meta & log hygiene...');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-diag-zerophi-'));
  const userDataDir = path.join(tmpDir, 'userData');
  const dataDir = path.join(userDataDir, 'data');
  const logsDir = path.join(userDataDir, 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const liveDeviceSecret = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const syntheticGhPat = ['ghp', 'SuperSecretGitHubToken1234567890abcd'].join('_');
  const syntheticPemHeader = ['-----BEGIN', 'PRIVATE', 'KEY-----'].join(' ');
  const syntheticPemFooter = ['-----END', 'PRIVATE', 'KEY-----'].join(' ');
  const plantedSecretsAndPhi = [
    '+9647701234567',
    '07712345678',
    '٠٧٧٠١٢٣٤٥٦٧',
    '9647701234567@s.whatsapp.net',
    'Dr. Ali Al-Mansoor',
    syntheticGhPat,
    'LIC2-ABCD-EFGH-1234',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhZG1pbiJ9.SignatureValue123456',
    'lbs1.sessionTokenPayloadSecret123456',
    liveDeviceSecret,
    'BEGIN PRIVATE KEY',
    'DrAhmedPersonal',
    'PatientSecretName',
    'AlShifaPrivateLab',
    'secretpatient@example.com',
    'ALI^MOHAMMED^HASSAN',
  ];

  const dirtyEngineLog = [
    '[2026-11-28T08:00:00Z] Boot path C:\\Users\\DrAhmedPersonal\\AppData\\Roaming\\@lab-manager\\desktop',
    '[2026-11-28T08:00:01Z] ✅ [WhatsAppWebEngine] Connected as: 9647701234567 (Dr. Ali Al-Mansoor)',
    '[2026-11-28T08:00:02Z] JID=9647701234567@s.whatsapp.net phone=+9647701234567 alt=07712345678 ar=٠٧٧٠١٢٣٤٥٦٧',
    '[2026-11-28T08:00:03Z] Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhZG1pbiJ9.SignatureValue123456',
    `[2026-11-28T08:00:04Z] Cookie: lbs1.sessionTokenPayloadSecret123456 GH_TOKEN=${syntheticGhPat}`,
    `[2026-11-28T08:00:05Z] License=LIC2-ABCD-EFGH-1234 Secret=${liveDeviceSecret} email=secretpatient@example.com`,
    `${syntheticPemHeader}\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcw\n${syntheticPemFooter}`,
    '{"patientName": "PatientSecretName", "labName": "AlShifaPrivateLab"}',
    'PID|1||12345||ALI^MOHAMMED^HASSAN||19850101|M',
    '========================================================',
    '📱 [WHATSAPP DIAGNOSTIC EVENT RECEIVED FROM CLIENT]',
    '{"phone": "07712345678", "patientName": "PatientSecretName"}',
    '========================================================',
    '[2026-11-28T08:00:09Z] Server ready on port 8080',
  ].join('\n');

  fs.writeFileSync(path.join(logsDir, 'engine.log'), dirtyEngineLog, 'utf8');
  fs.writeFileSync(path.join(logsDir, 'updater.log'), '[2026-11-28T08:01:00Z] Checked stable channel ok\n', 'utf8');
  fs.writeFileSync(
    path.join(dataDir, 'upgrade_report.json'),
    JSON.stringify({
      previousVersion: '2.5.1',
      currentVersion: '2.5.2',
      checkedAt: '2026-11-28T08:00:00.000Z',
      status: 'OK',
      repaired: false,
      repairedCount: 0,
      repairedFields: ['printRangeScope'],
      staleSnapshotWarning: false,
      extraInjectedPhi: 'PatientSecretName',
    }),
    'utf8'
  );
  const lockPayload = { settings: { labName: 'AlShifaPrivateLab', phone: '07712345678' }, lockedTests: [{ id: 't1' }] };
  const lockChecksum = crypto.createHash('sha256').update(JSON.stringify(lockPayload)).digest('hex');
  fs.writeFileSync(
    path.join(dataDir, 'config_lock_snapshot.json'),
    JSON.stringify({ version: 2, capturedAt: '2026-11-28T08:00:00Z', appVersion: '2.5.2', checksum: lockChecksum, payload: lockPayload }),
    'utf8'
  );

  const origDeviceSecret = process.env.LABRYO_DEVICE_SECRET;
  process.env.LABRYO_DEVICE_SECRET = liveDeviceSecret;

  try {
    // 4a. Test /api/internal/diagnostics-meta auth & strict KV allowlist
    const { prisma } = await import('../../apps/web/src/lib/prisma');
    await prisma.systemKV.upsert({
      where: { key: 'license:payload' },
      create: { key: 'license:payload', valueJson: JSON.stringify('LIC2-SECRET-LEAK-TEST') },
      update: { valueJson: JSON.stringify('LIC2-SECRET-LEAK-TEST') },
    });
    await prisma.systemKV.upsert({
      where: { key: 'staff:pin:admin' },
      create: { key: 'staff:pin:admin', valueJson: JSON.stringify('SUPER_SECRET_PIN_HASH') },
      update: { valueJson: JSON.stringify('SUPER_SECRET_PIN_HASH') },
    });
    // Wave 3 KV shapes: numeric migration:v146.version (148) & normalizedCategories in englishSectionsAndLocksV1
    await prisma.systemKV.upsert({
      where: { key: 'migration:v146' },
      create: { key: 'migration:v146', valueJson: JSON.stringify({ completedAt: '2026-11-28T07:00:00.000Z', version: 148 }) },
      update: { valueJson: JSON.stringify({ completedAt: '2026-11-28T07:00:00.000Z', version: 148 }) },
    });
    await prisma.systemKV.upsert({
      where: { key: 'migration:englishSectionsAndLocksV1' },
      create: {
        key: 'migration:englishSectionsAndLocksV1',
        valueJson: JSON.stringify({ completedAt: '2026-11-28T07:05:00.000Z', normalizedCategories: 42 }),
      },
      update: {
        valueJson: JSON.stringify({ completedAt: '2026-11-28T07:05:00.000Z', normalizedCategories: 42 }),
      },
    });

    const diagRoute = await import('../../apps/web/src/app/api/internal/diagnostics-meta/route');

    // Missing secret -> 403
    const noSecretRes = await diagRoute.GET(
      new Request('http://127.0.0.1:8080/api/internal/diagnostics-meta', {
        headers: { host: '127.0.0.1:8080' },
      })
    );
    assert.equal(noSecretRes.status, 403);

    // Non-loopback host with valid secret -> 403
    const lanHostRes = await diagRoute.GET(
      new Request('http://192.168.1.50:8080/api/internal/diagnostics-meta', {
        headers: { host: '192.168.1.50:8080', 'x-labryo-bridge-secret': liveDeviceSecret },
      })
    );
    assert.equal(lanHostRes.status, 403);

    // Valid loopback + valid bridge secret -> 200 with zero secret leaks & accurate Wave 3 KV fields
    const okMetaRes = await diagRoute.GET(
      new Request('http://127.0.0.1:8080/api/internal/diagnostics-meta', {
        headers: { host: '127.0.0.1:8080', 'x-labryo-bridge-secret': liveDeviceSecret },
      })
    );
    assert.equal(okMetaRes.status, 200);
    const metaBody = await okMetaRes.json();
    const metaJsonStr = JSON.stringify(metaBody);
    assert.equal(metaBody.ok, true);
    assert.equal(metaBody.zeroPhi, true);
    assert.equal(metaBody.migrations?.v146Summary?.version, '148', 'diagnostics-meta must read numeric migration:v146.version');
    assert.equal(
      metaBody.migrations?.englishSectionsSummary?.migratedCount,
      42,
      'diagnostics-meta must read normalizedCategories from migration:englishSectionsAndLocksV1'
    );
    assert.ok(!metaJsonStr.includes('LIC2-SECRET-LEAK-TEST'), 'diagnostics-meta must NEVER leak license:* KV');
    assert.ok(!metaJsonStr.includes('SUPER_SECRET_PIN_HASH'), 'diagnostics-meta must NEVER leak staff:pin:* KV');

    // 4b. Build ZIP bundle & verify PKZIP + Zero-PHI across EVERY entry!
    const bundle = await diagnosticsService.buildZeroPhiDiagnosticBundle({
      appInfo: { version: '2.5.2', channel: 'stable', runtimeMode: 'LOCAL_64BIT', isPackaged: true, isLanClientMode: false },
      userDataDir,
      dataDir,
      webPort: 8080,
      deviceSecret: liveDeviceSecret,
      fetchBackendMetaFn: async () => ({ ok: true, data: metaBody }),
    });

    assert.ok(Buffer.isBuffer(bundle.zipBuffer) && bundle.zipBuffer.readUInt32LE(0) === 0x04034b50, 'Output must be valid PKZIP');
    const unzipped = diagnosticsService.parseZipEntries(bundle.zipBuffer);
    assert.deepEqual(Array.from(unzipped.keys()).sort(), ['logs/engine.redacted.log', 'logs/updater.redacted.log', 'manifest.json']);

    for (const [entryName, contentBuf] of unzipped.entries()) {
      const content = contentBuf.toString('utf8');
      for (const forbidden of plantedSecretsAndPhi) {
        assert.ok(
          !content.includes(forbidden),
          `Zero-PHI violation: "${forbidden}" leaked into diagnostic ZIP entry "${entryName}"!`
        );
      }
    }

    const parsedManifest = JSON.parse(unzipped.get('manifest.json')!.toString('utf8'));
    assert.equal(parsedManifest.storage.configLockFile.fileChecksumValid, true);
    assert.equal(parsedManifest.storage.configLockFile.fileChecksumPrefix8, lockChecksum.slice(0, 8));
    assert.equal(parsedManifest.storage.configLockFile.payload, undefined, 'configLockFile must never include payload');
    assert.equal(parsedManifest.offlineUpgradeReport.extraInjectedPhi, undefined, 'upgrade report must enforce strict picklist');

    // 4c. Test /api/whatsapp/diagnostic-log loopback guard & field sanitization
    const waDiagRoute = await import('../../apps/web/src/app/api/whatsapp/diagnostic-log/route');
    const waLanBlocked = await waDiagRoute.POST(
      new Request('http://192.168.1.9:8080/api/whatsapp/diagnostic-log', {
        method: 'POST',
        headers: { host: '192.168.1.9:8080', 'content-type': 'application/json' },
        body: JSON.stringify({ event: 'qr', patientName: 'Secret' }),
      }) as any
    );
    assert.equal(waLanBlocked.status, 403);

    const waLoopOk = await waDiagRoute.POST(
      new Request('http://127.0.0.1:8080/api/whatsapp/diagnostic-log', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' },
        body: JSON.stringify({ event: 'qr_ready', status: 'ok', patientName: 'Secret' }),
      }) as any
    );
    assert.equal(waLoopOk.status, 200);

    // 4d. Static log hygiene checks
    const waEngineSrc = fs.readFileSync(path.join(ROOT, 'apps', 'web', 'src', 'lib', 'whatsappWebEngine.ts'), 'utf8');
    assert.ok(!waEngineSrc.includes('Connected as: ${cleanId}'), 'whatsappWebEngine.ts must NOT log raw WhatsApp phone/name');
    const supportModalSrc = fs.readFileSync(
      path.join(ROOT, 'apps', 'web', 'src', 'components', 'common', 'RemoteSupportModal.tsx'),
      'utf8'
    );
    assert.ok(!supportModalSrc.includes("'v2.1.8'"), 'RemoteSupportModal.tsx must NOT hardcode stale v2.1.8');
  } finally {
    if (origDeviceSecret === undefined) delete process.env.LABRYO_DEVICE_SECRET;
    else process.env.LABRYO_DEVICE_SECRET = origDeviceSecret;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  console.log('   ✓ Zero-PHI PKZIP bundle, 16-token redaction, diagnostics-meta auth & log hygiene passed');
}

async function suite5_PilotBetaAndKillSwitch() {
  console.log('▶ [5/6] Testing Pilot (beta) rollout channel, instant kill-switch & lean --modern-only legacy policy...');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-rollout-beta-'));
  const origLoad = (Module as any)._load;
  const origLegacy = process.env.LABRYO_LEGACY_EDITION;

  const mockAutoUpdater: any = {
    channel: 'stable',
    allowPrerelease: false,
    _events: {} as Record<string, (...args: any[]) => any>,
    on(evt: string, fn: (...args: any[]) => any) {
      this._events[evt] = fn;
    },
    checkForUpdates: async () => ({ updateInfo: { version: '2.5.3-beta.1' } }),
    downloadCalls: 0,
    downloadUpdate: async () => {
      mockAutoUpdater.downloadCalls += 1;
    },
    quitAndInstall: () => {},
  };

  (Module as any)._load = function (request: string, parent: any, isMain: boolean) {
    if (request === 'electron') {
      return {
        app: { getVersion: () => '2.5.2', getName: () => '@lab-manager/desktop', getPath: () => tmpDir, isPackaged: true },
        ipcMain: { handle: () => {} },
      };
    }
    if (request === 'electron-updater') {
      return { autoUpdater: mockAutoUpdater };
    }
    return origLoad.call(this, request, parent, isMain);
  };

  try {
    const updPath = path.join(DESKTOP_DIR, 'services', 'updateService.js');
    delete require.cache[require.resolve(updPath)];
    const { UpdateService, compareSemver, evaluateRolloutKillSwitch } = require(updPath);

    // 5a. Semver ordering with beta prereleases
    assert.equal(compareSemver('2.5.3', '2.5.3-beta.1'), 1);
    assert.equal(compareSemver('2.5.3-beta.2', '2.5.3-beta.1'), 1);
    assert.equal(compareSemver('2.5.3-beta.1', '2.5.2'), 1);
    assert.equal(compareSemver('2.5.2', '2.5.2'), 0);

    // 5b. Kill-switch evaluation
    const pausedManifest = {
      rollout: {
        stable: { paused: false, blockedVersions: ['2.5.3'] },
        beta: { paused: true, blockedVersions: [], message: 'Pilot paused' },
        legacy: { paused: false, blockedVersions: [] },
      },
    };
    assert.equal(evaluateRolloutKillSwitch('beta', '2.5.3-beta.1', pausedManifest).blocked, true);
    assert.equal(evaluateRolloutKillSwitch('stable', '2.5.3', pausedManifest).blocked, true);
    assert.equal(evaluateRolloutKillSwitch('stable', '2.5.4', pausedManifest).blocked, false);

    // 5c. UpdateService enforces kill-switch on update-available, downloadUpdate, and quitAndInstall
    delete process.env.LABRYO_LEGACY_EDITION;
    const svc = new UpdateService();
    svc.log = () => {};
    svc.setChannel('beta');
    svc.setRolloutManifestFetcher(async () => pausedManifest);
    svc.configureAutoUpdater();

    await mockAutoUpdater._events['update-available']({ version: '2.5.3-beta.1' });
    assert.equal(svc.getState().status, 'idle', 'Paused rollout must suppress update-available');
    assert.equal(svc.getState().rolloutPaused, true);

    svc.state.latestVersion = '2.5.3-beta.1';
    const dlBlocked = await svc.downloadUpdate();
    assert.equal(dlBlocked.success, false);
    assert.equal(dlBlocked.error, 'KILL_SWITCH_ACTIVE');
    assert.equal(mockAutoUpdater.downloadCalls, 0);

    const qaiBlocked = await svc.quitAndInstall();
    assert.equal(qaiBlocked.success, false);
    assert.equal(qaiBlocked.error, 'KILL_SWITCH_ACTIVE');

    // 5d. Legacy profile handles missing legacy.yml (404 on modern-only release) cleanly via latest.json
    process.env.LABRYO_LEGACY_EDITION = '1';
    mockAutoUpdater.checkForUpdates = async () => {
      throw new Error('Cannot find legacy.yml in the latest release artifacts (ERR_UPDATER_CHANNEL_FILE_NOT_FOUND)');
    };
    const legSvc = new UpdateService();
    legSvc.log = () => {};
    legSvc.state.currentVersion = '2.4.6';
    legSvc.setRolloutManifestFetcher(async () => ({
      legacy: {
        version: '2.4.6',
        url: 'https://github.com/hasden1999/lab-releases/releases/download/v2.4.6/Labryo.LIMS.Universal.Setup.2.4.6.exe',
      },
      rollout: { legacy: { paused: false, blockedVersions: [] } },
    }));
    const legCheck = await legSvc.checkForUpdates(true);
    assert.equal(legCheck.success, true);
    assert.equal(legCheck.upToDate, true);
    assert.equal(legSvc.getState().status, 'idle');

    // 5d-win7x64. Win7/8 64-bit profile handles missing win7x64.yml cleanly via latest.json & respects rollout.win7x64 kill-switch
    delete process.env.LABRYO_LEGACY_EDITION;
    process.env.LABRYO_WIN7_X64_EDITION = '1';
    mockAutoUpdater.checkForUpdates = async () => {
      throw new Error('Cannot find win7x64.yml in the latest release artifacts (ERR_UPDATER_CHANNEL_FILE_NOT_FOUND)');
    };
    const win7Svc = new UpdateService();
    win7Svc.log = () => {};
    win7Svc.state.currentVersion = '2.5.4';
    win7Svc.setRolloutManifestFetcher(async () => ({
      win7x64: {
        version: '2.5.5',
        url: 'https://github.com/hasden1999/lab-releases/releases/download/v2.5.5/Labryo.LIMS.Win7x64.Setup.2.5.5.exe',
      },
      rollout: { win7x64: { paused: true, blockedVersions: [], message: 'Win7x64 rollout paused' } },
    }));
    const win7PausedCheck = await win7Svc.checkForUpdates(true);
    assert.equal(win7PausedCheck.success, true);
    assert.equal(win7PausedCheck.rolloutPaused, true);
    assert.equal(win7Svc.getState().status, 'idle');
    assert.equal(win7Svc.getState().rolloutPaused, true);

    win7Svc.setRolloutManifestFetcher(async () => ({
      win7x64: {
        version: '2.5.5',
        url: 'https://github.com/hasden1999/lab-releases/releases/download/v2.5.5/Labryo.LIMS.Win7x64.Setup.2.5.5.exe',
      },
      rollout: { win7x64: { paused: false, blockedVersions: [] } },
    }));
    const win7AvailCheck = await win7Svc.checkForUpdates(true);
    assert.equal(win7AvailCheck.success, true);
    assert.equal(win7Svc.getState().status, 'available');
    assert.equal(win7Svc.getState().latestVersion, '2.5.5');
    delete process.env.LABRYO_WIN7_X64_EDITION;

    // 5e. publish_desktop_release.js --channel=beta, rollout block & no orphan legacy.yml
    const betaArgs = publishRelease.parsePublishArgs(['--channel=beta', '--build']);
    assert.equal(betaArgs.channel, 'beta');
    assert.equal(betaArgs.isBetaChannel, true);
    assert.equal(betaArgs.mode, 'modern-only');

    assert.throws(() => publishRelease.parsePublishArgs(['--channel=beta', '--legacy-only']));

    const f = (name: string) => {
      const p = path.join(tmpDir, name);
      fs.writeFileSync(p, 'stub');
      return p;
    };
    const modernArts = {
      exePath: f('modern.exe'),
      remoteName: 'Labryo.LIMS.Setup.2.5.3-beta.1.exe',
      latestYmlPath: f('latest.yml'),
      betaYmlPath: f('beta.yml'),
      stableYmlPath: f('stable.yml'),
    };
    const betaPlan = publishRelease
      .collectUploadPlan({
        mode: 'modern-only',
        channel: 'beta',
        manifestPath: f('latest.json'),
        modernArtifacts: modernArts,
      })
      .map((i: any) => i.remoteName);
    assert.ok(betaPlan.includes('beta.yml') && betaPlan.includes('latest.yml'));
    assert.ok(!betaPlan.includes('latest.json'), 'Beta channel must NEVER overwrite production latest.json');
    assert.ok(!betaPlan.includes('stable.yml'), 'Beta channel must NEVER upload stable.yml');

    // Orphan legacy.yml invariant: missing exePath -> legacy.yml MUST NOT be uploaded!
    const orphanPlan = publishRelease
      .collectUploadPlan({
        mode: 'dual',
        channel: 'stable',
        manifestPath: f('latest.json'),
        modernArtifacts: modernArts,
        legacyArtifacts: {
          exePath: path.join(tmpDir, 'DOES_NOT_EXIST.exe'),
          remoteName: 'Labryo.LIMS.Universal.Setup.2.4.6.exe',
          legacyYmlPath: f('legacy.yml'),
        },
      })
      .map((i: any) => i.remoteName);
    assert.ok(!orphanPlan.includes('legacy.yml'), 'Must NEVER upload orphan legacy.yml without matching Universal Setup .exe');

    // Rollout overrides in buildDualChannelManifest
    const manifestWithRollout = publishRelease.buildDualChannelManifest({
      mode: 'modern-only',
      freshModern: {
        version: '2.5.3',
        tag: 'v2.5.3',
        filename: 'Labryo.LIMS.Setup.2.5.3.exe',
        url: 'https://github.com/hasden1999/lab-releases/releases/download/v2.5.3/Labryo.LIMS.Setup.2.5.3.exe',
        sha256: 'a'.repeat(64),
        sizeBytes: 80000000,
      },
      rolloutOverrides: { pausedChannels: ['beta'], blockedVersions: ['2.5.3-beta.1'], message: 'Hold beta' },
      env: {},
    });
    assert.equal(manifestWithRollout.rollout.beta.paused, true);
    assert.ok(manifestWithRollout.rollout.beta.blockedVersions.includes('2.5.3-beta.1'));
    assert.equal(manifestWithRollout.rollout.stable.paused, false);
  } finally {
    (Module as any)._load = origLoad;
    if (origLegacy === undefined) delete process.env.LABRYO_LEGACY_EDITION;
    else process.env.LABRYO_LEGACY_EDITION = origLegacy;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  console.log('   ✓ Pilot (beta) channel, kill-switch, legacy 404 fallback & publish script invariants passed');
}

function suite6_CrossDomainAndTimeoutChecks() {
  console.log('▶ [6/6] Verifying shutdown timeouts, banner text, preload bridge & LabContext nit cleanup...');
  const shutdownSrc = fs.readFileSync(
    path.join(ROOT, 'apps', 'web', 'src', 'app', 'api', 'internal', 'shutdown', 'route.ts'),
    'utf8'
  );
  assert.ok(
    shutdownSrc.includes('3000') && (shutdownSrc.includes('5000') || shutdownSrc.includes('3500')),
    'shutdown route must allow 3000ms DB + >=3500ms overall timeout'
  );

  const bannerSrc = fs.readFileSync(
    path.join(ROOT, 'apps', 'web', 'src', 'components', 'common', 'UpdateNotificationBanner.tsx'),
    'utf8'
  );
  assert.ok(bannerSrc.includes("'stable' | 'beta' | 'legacy'"), 'UpdateNotificationBanner must type legacy channel');
  assert.ok(!bannerSrc.includes('لاحقاً (عند الإغلاق)'), 'UpdateNotificationBanner must not claim install-on-quit');
  assert.ok(
    bannerSrc.includes('formatUserFriendlyReleaseNotes'),
    'UpdateNotificationBanner must format raw HTML/Markdown release notes cleanly for end users'
  );

  // Verify release notes formatter strips HTML, file paths, and SHA-256 noise into clean Arabic bullets
  const { formatUserFriendlyReleaseNotes } = require('../../apps/web/src/lib/releaseNotesFormatter');
  const htmlSample = `
    <h2>تحديث نظام المختبرات الطبية (v2.7.1-beta.1)</h2>
    <ul>
      <li><strong>إصلاح طابعة الفواتير</strong> (<code>apps/web/src/lib/posReceiptHtml.ts</code>) — 2026-12-28</li>
      <li>إضافة دعم جهاز Snibe MAGLUMI X3</li>
      <li>بصمة التحقق الرقمية (SHA-256): <code>${'a'.repeat(64)}</code></li>
      <li>التحقق الشامل: npm run verify typecheck test:unit 91/91</li>
    </ul>
  `;
  const formatted = formatUserFriendlyReleaseNotes(htmlSample);
  assert.equal(formatted.items.length, 2, 'Formatter must keep only clean user-facing bullets');
  assert.ok(formatted.items[0].includes('إصلاح طابعة الفواتير') && !formatted.items[0].includes('posReceiptHtml.ts'));
  assert.ok(!formatted.items.some((x: string) => /<[^>]+>|SHA-256|test:unit/i.test(x)));

  const publishMod = require(path.join(ROOT, 'tools', 'deploy', 'publish_desktop_release.js'));
  const friendlyFromChangelog = publishMod.getUserFriendlyReleaseNotes('2.7.1-beta.1');
  assert.ok(
    typeof friendlyFromChangelog === 'string' &&
      friendlyFromChangelog.length > 0 &&
      !friendlyFromChangelog.includes('apps/web/') &&
      !friendlyFromChangelog.includes('npm run verify'),
    'publish_desktop_release.getUserFriendlyReleaseNotes must extract plain Arabic notes without developer jargon'
  );

  const preloadSrc = fs.readFileSync(path.join(DESKTOP_DIR, 'preload.js'), 'utf8');
  assert.ok(preloadSrc.includes("ipcRenderer.invoke('backup:list-pre-update')"));
  assert.ok(preloadSrc.includes("ipcRenderer.invoke('backup:restore-pre-update'"));
  assert.ok(preloadSrc.includes("ipcRenderer.invoke('diagnostics:export-bundle')"));

  const labCtxSrc = fs.readFileSync(path.join(ROOT, 'apps', 'web', 'src', 'components', 'LabContext.tsx'), 'utf8');
  assert.ok(!labCtxSrc.includes('Boolean(detail?.serverBootChanged) || true'), 'LabContext nit must be cleaned');

  const versionRouteSrc = fs.readFileSync(
    path.join(ROOT, 'apps', 'web', 'src', 'app', 'api', 'version', 'check', 'route.ts'),
    'utf8'
  );
  assert.ok(versionRouteSrc.includes('Smart-Installer|Universal|Portable'), '/api/version/check must filter out non-standard Setup exe assets');

  const mainJsSrc = fs.readFileSync(path.join(DESKTOP_DIR, 'main.js'), 'utf8');
  assert.ok(
    (mainJsSrc.match(/startDeviceBridgeBestEffort\(/g) || []).length >= 5,
    'main.js must define and invoke startDeviceBridgeBestEffort in revealMainWindow, backupFailureRecoveryHandler, backup:restore-pre-update, and watchdog'
  );
  assert.ok(
    !mainJsSrc.includes('senderUrl.startsWith(lanServerOrigin)'),
    'diagnostics:export-bundle must use exact URL origin matching instead of prefix startsWith'
  );

  console.log('   ✓ Cross-domain timeout, banner, preload & cleanup invariants passed');
}

async function run() {
  const templateDbPath = parseSqlitePathFromDatabaseUrl();
  assert.ok(
    templateDbPath && fs.existsSync(templateDbPath),
    'desktopRecoveryAndDiagnostics.test.ts requires isolated temp SQLite DATABASE_URL (provisioned by run_test_suite.mjs)'
  );
  console.log('🧪 Running Wave 4B Desktop Recovery, Zero-PHI Diagnostics & Rollout Unit Suite...');
  await suite1_AppDataGuardAndRecovery(templateDbPath);
  await suite2_PreUpdateBackupHardening(templateDbPath);
  await suite3_AtomicPreUpdateRestore(templateDbPath);
  await suite4_ZeroPhiDiagnosticsAndLogHygiene();
  await suite5_PilotBetaAndKillSwitch();
  suite6_CrossDomainAndTimeoutChecks();
  console.log('✅ ALL WAVE 4B DESKTOP RECOVERY & DIAGNOSTICS TESTS PASSED (6/6).');
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ desktopRecoveryAndDiagnostics.test.ts failed:', err);
    process.exit(1);
  });
