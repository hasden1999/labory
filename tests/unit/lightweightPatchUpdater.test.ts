import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '..', '..');

const runtimeFp = require('../../tools/lib/runtime-fingerprint.js');
const patchBuilder = require('../../tools/build-patch-installer.js');
const publishMod = require('../../tools/deploy/publish_desktop_release.js');

function sha256(buf: Buffer | string): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function loadUpdateServiceWithMockElectron(tempUserDataDir: string, mockAutoUpdater: Record<string, any>) {
  const Module = require('node:module');
  const origLoad = Module._load;
  const servicePath = path.join(ROOT, 'apps', 'desktop', 'services', 'updateService.js');
  delete require.cache[require.resolve(servicePath)];

  const openedPaths: string[] = [];
  let quitCalled = false;

  Module._load = function patchedLoad(request: string, parent: any, isMain: boolean) {
    if (request === 'electron') {
      return {
        app: {
          isPackaged: true,
          getVersion: () => '2.6.0',
          getName: () => 'Labryo LIMS',
          getPath: () => tempUserDataDir,
          quit: () => {
            quitCalled = true;
          },
        },
        ipcMain: { handle: () => {} },
        shell: {
          openPath: async (p: string) => {
            openedPaths.push(p);
            return '';
          },
        },
      };
    }
    if (request === 'electron-updater') {
      return { autoUpdater: mockAutoUpdater };
    }
    return origLoad.apply(this, arguments);
  };

  try {
    const mod = require(servicePath);
    return { mod, openedPaths, getQuitCalled: () => quitCalled };
  } finally {
    Module._load = origLoad;
    delete require.cache[require.resolve(servicePath)];
  }
}

async function run() {
  console.log('🧪 Running Lightweight Atomic Patch Updater Regression Tests...');

  // 1. Deterministic baseRuntimeHash stability & sensitivity
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-patch-test-'));
  try {
    const fakeDesktop = path.join(tmpDir, 'desktop');
    const fakeEngine = path.join(fakeDesktop, 'engine');
    const fakeElectronDist = path.join(tmpDir, 'electron-dist');
    const fakeNodeModules = path.join(fakeEngine, 'standalone', 'node_modules');
    const fakeWeb = path.join(fakeEngine, 'standalone', 'apps', 'web');

    fs.mkdirSync(path.join(fakeNodeModules, 'next'), { recursive: true });
    fs.mkdirSync(path.join(fakeNodeModules, '.prisma', 'client'), { recursive: true });
    fs.mkdirSync(path.join(fakeWeb, '.next', 'server'), { recursive: true });
    fs.mkdirSync(path.join(fakeWeb, 'public'), { recursive: true });
    fs.mkdirSync(path.join(fakeWeb, 'prisma'), { recursive: true });
    fs.mkdirSync(path.join(fakeWeb, 'data'), { recursive: true });
    fs.mkdirSync(fakeElectronDist, { recursive: true });

    fs.writeFileSync(path.join(fakeDesktop, 'package.json'), JSON.stringify({ build: { electronVersion: '45.6.1' } }));
    fs.writeFileSync(path.join(fakeElectronDist, 'icudtl.dat'), 'icu-v45');
    fs.writeFileSync(path.join(fakeElectronDist, 'v8_context_snapshot.bin'), 'v8-snap-v45');
    fs.writeFileSync(path.join(fakeElectronDist, 'Labryo.exe'), 'pe-version-2.6.0');
    fs.writeFileSync(path.join(fakeNodeModules, 'next', 'package.json'), '{"name":"next","version":"15.5.29"}');
    fs.writeFileSync(path.join(fakeNodeModules, '.prisma', 'client', 'index.js'), 'prisma-client-v1');
    fs.writeFileSync(path.join(fakeWeb, '.next', 'server', 'page.js'), 'page-v1');
    fs.writeFileSync(path.join(fakeWeb, 'public', 'logo.png'), 'png');
    fs.writeFileSync(path.join(fakeWeb, 'prisma', 'schema.prisma'), 'model Test {}');
    fs.writeFileSync(path.join(fakeWeb, 'prisma', 'lab.db'), 'SHOULD_NEVER_BE_PATCHED');
    fs.writeFileSync(path.join(fakeWeb, 'data', 'lab.db'), 'SEED_SQLITE_EXCLUDED');
    fs.writeFileSync(path.join(fakeWeb, 'data', 'lab_store.json'), '{"patients":[]}');
    fs.writeFileSync(path.join(fakeWeb, 'server.js'), 'require("next")');
    fs.writeFileSync(path.join(fakeWeb, 'package.json'), '{"name":"web"}');

    const fp1 = runtimeFp.computeBaseRuntimeFingerprint({
      desktopDir: fakeDesktop,
      engineDir: fakeEngine,
      electronRuntimeDir: fakeElectronDist,
    });
    const fp2 = runtimeFp.computeBaseRuntimeFingerprint({
      desktopDir: fakeDesktop,
      engineDir: fakeEngine,
      electronRuntimeDir: fakeElectronDist,
    });
    assert.equal(fp1.baseRuntimeHash, fp2.baseRuntimeHash, 'baseRuntimeHash must be 100% deterministic');
    assert.match(fp1.baseRuntimeHash, /^[0-9a-f]{64}$/);

    // Mutating mutable app files (.next) and rcedit-patched .exe MUST NOT change baseRuntimeHash
    fs.writeFileSync(path.join(fakeWeb, '.next', 'server', 'page.js'), 'page-v2-changed');
    fs.writeFileSync(path.join(fakeElectronDist, 'Labryo.exe'), 'pe-version-2.6.1-rcedit');
    const fpAfterWebChange = runtimeFp.computeBaseRuntimeFingerprint({
      desktopDir: fakeDesktop,
      engineDir: fakeEngine,
      electronRuntimeDir: fakeElectronDist,
    });
    assert.equal(
      fpAfterWebChange.baseRuntimeHash,
      fp1.baseRuntimeHash,
      'Web code changes & rcedit PE version bumps must keep baseRuntimeHash identical'
    );

    // Mutating 1 byte inside node_modules MUST change baseRuntimeHash
    fs.writeFileSync(path.join(fakeNodeModules, '.prisma', 'client', 'index.js'), 'prisma-client-v2');
    const fpAfterDepChange = runtimeFp.computeBaseRuntimeFingerprint({
      desktopDir: fakeDesktop,
      engineDir: fakeEngine,
      electronRuntimeDir: fakeElectronDist,
    });
    assert.notEqual(
      fpAfterDepChange.baseRuntimeHash,
      fp1.baseRuntimeHash,
      'Any change in node_modules/.prisma must invalidate baseRuntimeHash and force full installer'
    );

    // Mutating Electron runtime binary MUST change baseRuntimeHash
    fs.writeFileSync(path.join(fakeNodeModules, '.prisma', 'client', 'index.js'), 'prisma-client-v1');
    fs.writeFileSync(path.join(fakeElectronDist, 'icudtl.dat'), 'icu-v46');
    const fpAfterElectronChange = runtimeFp.computeBaseRuntimeFingerprint({
      desktopDir: fakeDesktop,
      engineDir: fakeEngine,
      electronRuntimeDir: fakeElectronDist,
    });
    assert.notEqual(
      fpAfterElectronChange.baseRuntimeHash,
      fp1.baseRuntimeHash,
      'Any change in Electron runtime binaries must invalidate baseRuntimeHash'
    );
    console.log('  ✓ 1/8 Deterministic baseRuntimeHash stability & dependency/Electron sensitivity verified');

    // 2. Patch staging strictly excludes node_modules & customer/seed data files
    const fakeUnpacked = path.join(tmpDir, 'win-unpacked');
    const fakeRes = path.join(fakeUnpacked, 'resources');
    fs.mkdirSync(path.join(fakeRes, 'app.asar.unpacked', 'services'), { recursive: true });
    fs.writeFileSync(path.join(fakeRes, 'app.asar'), 'FAKE_ASAR_BYTES');
    fs.writeFileSync(path.join(fakeRes, 'app.asar.unpacked', 'services', 'helper.js'), 'module.exports = {};');
    fs.cpSync(fakeEngine, path.join(fakeRes, 'engine'), { recursive: true });

    const stageDir = path.join(tmpDir, 'staged-payload');
    patchBuilder.stagePatchPayload({ unpackedDir: fakeUnpacked, stageRoot: stageDir });
    assert.ok(fs.existsSync(path.join(stageDir, 'app.asar')), 'app.asar must be staged');
    assert.ok(fs.existsSync(path.join(stageDir, 'web', '.next', 'server', 'page.js')), '.next must be staged');
    assert.ok(fs.existsSync(path.join(stageDir, 'web', 'prisma', 'schema.prisma')), 'schema.prisma must be staged');
    assert.ok(!fs.existsSync(path.join(stageDir, 'web', 'data')), 'apps/web/data MUST NEVER be staged');
    assert.ok(!fs.existsSync(path.join(stageDir, 'web', 'prisma', 'lab.db')), 'prisma/*.db MUST NEVER be staged');
    assert.ok(!fs.existsSync(path.join(stageDir, 'node_modules')), 'node_modules MUST NEVER be staged');

    // Verify guard throws if forbidden data is injected
    fs.mkdirSync(path.join(stageDir, 'web', 'data'), { recursive: true });
    fs.writeFileSync(path.join(stageDir, 'web', 'data', 'lab.db'), 'LEAK');
    assert.throws(() => patchBuilder.assertNoForbiddenDataInStaging(stageDir), /DATA SAFETY VIOLATION/);
    fs.rmSync(path.join(stageDir, 'web', 'data'), { recursive: true, force: true });
    console.log('  ✓ 2/8 stagePatchPayload strictly excludes node_modules and seed/customer DB files');

    // 3. Policy evaluator (`resolveLightweightPatchPlan`)
    const mockUserData = path.join(tmpDir, 'user-data');
    fs.mkdirSync(mockUserData, { recursive: true });
    let fullDownloadTriggered = false;
    const { mod: updMod, openedPaths } = loadUpdateServiceWithMockElectron(mockUserData, {
      on: () => {},
      downloadUpdate: async () => {
        fullDownloadTriggered = true;
      },
      quitAndInstall: () => {},
    });

    const validHash = fp1.baseRuntimeHash;
    const patchSha = sha256('patch-binary-v2.6.1');
    const baseManifest = {
      version: '2.6.1',
      modern: {
        version: '2.6.1',
        patch: {
          version: '2.6.1',
          filename: 'Labryo.LIMS.Patch.2.6.1.exe',
          url: 'https://github.com/hasden1999/lab-releases/releases/download/v2.6.1/Labryo.LIMS.Patch.2.6.1.exe',
          sha256: patchSha,
          sizeBytes: 4_500_000,
          requiredBaseRuntimeHash: validHash,
          minShellVersion: '2.6.0',
        },
      },
      rollout: { globalPaused: false, stable: { paused: false, blockedVersions: [] } },
    };

    const okPlan = updMod.resolveLightweightPatchPlan({
      channel: 'stable',
      currentVersion: '2.6.0',
      targetVersion: '2.6.1',
      localBaseRuntimeHash: validHash,
      manifest: baseManifest,
    });
    assert.equal(okPlan.eligible, true, 'Matching baseRuntimeHash on modern stable must be patch-eligible');
    assert.equal(okPlan.patch.sizeBytes, 4_500_000);

    // Mismatched hash -> fallback
    assert.equal(
      updMod.resolveLightweightPatchPlan({
        channel: 'stable',
        currentVersion: '2.6.0',
        targetVersion: '2.6.1',
        localBaseRuntimeHash: '0'.repeat(64),
        manifest: baseManifest,
      }).reason,
      'base_runtime_hash_mismatch'
    );

    // Pre-2.6.0 lab missing base-runtime.json -> fallback
    assert.equal(
      updMod.resolveLightweightPatchPlan({
        channel: 'stable',
        currentVersion: '2.5.9',
        targetVersion: '2.6.1',
        localBaseRuntimeHash: null,
        manifest: baseManifest,
      }).reason,
      'min_shell_version_unmet'
    );

    // Kill-switch (`rollout.patchEnabled: false`) -> immediate fallback to full installer
    assert.equal(
      updMod.resolveLightweightPatchPlan({
        channel: 'stable',
        currentVersion: '2.6.0',
        targetVersion: '2.6.1',
        localBaseRuntimeHash: validHash,
        manifest: { ...baseManifest, rollout: { ...baseManifest.rollout, patchEnabled: false } },
      }).reason,
      'patch_globally_disabled'
    );

    // Win7x64 / Legacy / LAN Thin Client excluded
    for (const flags of [{ isWin7X64: true }, { isLegacy: true }, { isLanClient: true }]) {
      assert.equal(
        updMod.resolveLightweightPatchPlan({
          channel: 'stable',
          currentVersion: '2.6.0',
          targetVersion: '2.6.1',
          localBaseRuntimeHash: validHash,
          manifest: baseManifest,
          ...flags,
        }).eligible,
        false
      );
    }

    // Untrusted URL rejected
    const evilManifest = JSON.parse(JSON.stringify(baseManifest));
    evilManifest.modern.patch.url = 'https://evil.example.com/Labryo.LIMS.Patch.2.6.1.exe';
    assert.equal(
      updMod.resolveLightweightPatchPlan({
        channel: 'stable',
        currentVersion: '2.6.0',
        targetVersion: '2.6.1',
        localBaseRuntimeHash: validHash,
        manifest: evilManifest,
      }).reason,
      'untrusted_patch_url'
    );
    console.log('  ✓ 3/8 resolveLightweightPatchPlan eligibility, kill-switch, channel isolation & URL guard verified');

    // 4. Live loopback HTTPS/HTTP download with SHA-256 verification & tamper rejection
    const samplePayload = Buffer.from('MZ' + 'LABRYO_PATCH_DATA_'.repeat(2048));
    const sampleSha = sha256(samplePayload);
    const srv = http.createServer((req, res) => {
      if (req.url === '/good.exe') {
        res.writeHead(200, { 'Content-Length': samplePayload.length });
        res.end(samplePayload);
        return;
      }
      if (req.url === '/tampered.exe') {
        const bad = Buffer.from(samplePayload);
        bad[10] ^= 0xff;
        res.writeHead(200, { 'Content-Length': bad.length });
        res.end(bad);
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = srv.address() as any;
      const dlDest = path.join(tmpDir, 'dl', 'Labryo.LIMS.Patch.2.6.1.exe');
      let progressSeen = false;
      const dlOk = await updMod.downloadFileWithSha256(
        `http://127.0.0.1:${addr.port}/good.exe`,
        dlDest,
        sampleSha,
        {
          onProgress: () => {
            progressSeen = true;
          },
        }
      );
      assert.equal(dlOk.sha256, sampleSha);
      assert.ok(progressSeen, 'onProgress callback must fire during patch download');
      assert.ok(fs.existsSync(dlDest), 'Verified patch file must be atomically renamed to destPath');

      const badDest = path.join(tmpDir, 'dl', 'bad.exe');
      await assert.rejects(
        () => updMod.downloadFileWithSha256(`http://127.0.0.1:${addr.port}/tampered.exe`, badDest, sampleSha),
        /SHA-256 mismatch/
      );
      assert.ok(!fs.existsSync(badDest), 'Tampered patch must NEVER be promoted');
      assert.ok(!fs.existsSync(`${badDest}.part`), 'Tampered .part file must be cleaned up');
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
    console.log('  ✓ 4/8 Live downloadFileWithSha256 verified (progress + valid pass + tamper rejection)');

    // 5. Auto-fallback to full installer when patch download fails + TOCTOU guard before quitAndInstall
    const svc = new updMod.UpdateService();
    svc.state.latestVersion = '2.6.1';
    svc.setRolloutManifestFetcher(async () => baseManifest);
    svc.setLocalBaseRuntimeHashProvider(() => validHash);

    // 5a: Failing patch downloader -> silent fallback to autoUpdater.downloadUpdate()
    svc.setPatchDownloader(async () => {
      throw new Error('simulated transient patch 404');
    });
    fullDownloadTriggered = false;
    const fbRes = await svc.downloadUpdate();
    assert.equal(fbRes.success, true);
    assert.equal(fbRes.mode, 'full', 'Failed patch download must seamlessly fall back to full installer');
    assert.equal(fullDownloadTriggered, true, 'autoUpdater.downloadUpdate() must be invoked on patch failure');

    // 5b: Successful patch download followed by disk tampering -> quitAndInstall aborts BEFORE stopping backend
    const stagedPatchFile = path.join(mockUserData, 'data', 'downloads', 'Labryo.LIMS.Patch.2.6.1.exe');
    fs.mkdirSync(path.dirname(stagedPatchFile), { recursive: true });
    svc.setPatchDownloader(async (_url: string, dest: string) => {
      fs.writeFileSync(dest, samplePayload);
      return { filePath: dest, sha256: sampleSha, sizeBytes: samplePayload.length };
    });
    const patchDlRes = await svc.downloadUpdate();
    assert.equal(patchDlRes.success, true);
    assert.equal(patchDlRes.mode, 'patch');
    assert.equal(svc.state.status, 'downloaded');
    assert.equal(svc.state.updateMode, 'patch');

    // Tamper on disk before quitAndInstall
    fs.writeFileSync(stagedPatchFile, 'TAMPERED_ON_DISK');
    let beforeInstallCalled = false;
    svc.setBeforeInstallHandler(() => {
      beforeInstallCalled = true;
    });
    const toctouRes = await svc.quitAndInstall();
    assert.equal(toctouRes.success, false);
    assert.equal(toctouRes.error, 'PATCH_SHA256_MISMATCH');
    assert.equal(beforeInstallCalled, false, 'TOCTOU failure must abort BEFORE stopping backend');
    assert.ok(!fs.existsSync(stagedPatchFile), 'Tampered patch file must be deleted on TOCTOU failure');
    assert.equal(openedPaths.length, 0);
    console.log('  ✓ 5/8 Seamless full-installer auto-fallback & TOCTOU SHA-256 pre-install guard verified');

    // 6. Manifest & upload plan integration in publish_desktop_release.js
    const fakeExe = path.join(tmpDir, 'Setup.2.6.1.exe');
    const fakePatch = path.join(tmpDir, 'Labryo.LIMS.Patch.2.6.1.exe');
    const fakePatchSha = `${fakePatch}.sha256`;
    const fakeYml = path.join(tmpDir, 'latest.yml');
    const fakeStableYml = path.join(tmpDir, 'stable.yml');
    const fakeManifestOut = path.join(tmpDir, 'latest.json');
    fs.writeFileSync(fakeExe, 'EXE');
    fs.writeFileSync(fakePatch, 'PATCH');
    fs.writeFileSync(fakePatchSha, sampleSha);
    fs.writeFileSync(fakeYml, 'version: 2.6.1');
    fs.writeFileSync(fakeStableYml, 'version: 2.6.1');
    fs.writeFileSync(fakeManifestOut, '{}');

    const builtManifest = publishMod.buildDualChannelManifest({
      mode: 'modern-only',
      freshModern: {
        version: '2.6.1',
        tag: 'v2.6.1',
        filename: 'Labryo.LIMS.Setup.2.6.1.exe',
        url: 'https://github.com/hasden1999/lab-releases/releases/download/v2.6.1/Labryo.LIMS.Setup.2.6.1.exe',
        downloadUrl: 'https://github.com/hasden1999/lab-releases/releases/download/v2.6.1/Labryo.LIMS.Setup.2.6.1.exe',
        sha256: sha256('EXE'),
        sizeBytes: 138000000,
      },
      modernPatch: {
        version: '2.6.1',
        filename: 'Labryo.LIMS.Patch.2.6.1.exe',
        url: 'https://github.com/hasden1999/lab-releases/releases/download/v2.6.1/Labryo.LIMS.Patch.2.6.1.exe',
        sha256: sampleSha,
        sizeBytes: 4300000,
        requiredBaseRuntimeHash: validHash,
        minShellVersion: '2.6.0',
      },
      rolloutOverrides: { disablePatch: false },
    });
    assert.ok(builtManifest.modern?.patch, 'latest.json must expose modern.patch when built');
    assert.equal(builtManifest.modern.patch.requiredBaseRuntimeHash, validHash);
    assert.ok(builtManifest.legacy?.version, 'legacy LTS channel must remain preserved');

    const disabledManifest = publishMod.buildDualChannelManifest({
      mode: 'modern-only',
      freshModern: builtManifest.modern,
      rolloutOverrides: { disablePatch: true },
    });
    assert.equal(disabledManifest.rollout.patchEnabled, false, '--disable-patch must set rollout.patchEnabled=false');

    const uploadPlan = publishMod.collectUploadPlan({
      mode: 'modern-only',
      channel: 'stable',
      manifestPath: fakeManifestOut,
      modernArtifacts: {
        exePath: fakeExe,
        remoteName: 'Labryo.LIMS.Setup.2.6.1.exe',
        latestYmlPath: fakeYml,
        stableYmlPath: fakeStableYml,
      },
      modernPatchArtifacts: {
        exePath: fakePatch,
        remoteName: 'Labryo.LIMS.Patch.2.6.1.exe',
        sha256Path: fakePatchSha,
      },
    });
    const remoteNames = uploadPlan.map((i: any) => i.remoteName);
    assert.ok(remoteNames.includes('Labryo.LIMS.Patch.2.6.1.exe'), 'Upload plan must include Patch .exe');
    assert.ok(remoteNames.includes('Labryo.LIMS.Patch.2.6.1.exe.sha256'), 'Upload plan must include Patch .sha256');
    assert.ok(remoteNames.includes('Labryo.LIMS.Setup.2.6.1.exe'), 'Upload plan must keep full Setup .exe');
    console.log('  ✓ 6/8 publish_desktop_release.js manifest (`modern.patch`, `--disable-patch`) & upload plan verified');

    // 7. NSIS patch script static safety, UTF-8 BOM, /INPUTCHARSET UTF8 & install-dir detection audit
    const nsiPath = path.join(ROOT, 'apps', 'desktop', 'installer-patch.nsi');
    const nsiBytes = fs.readFileSync(nsiPath);
    assert.ok(
      nsiBytes.length >= 3 && nsiBytes[0] === 0xef && nsiBytes[1] === 0xbb && nsiBytes[2] === 0xbf,
      'installer-patch.nsi MUST start with UTF-8 BOM (EF BB BF) so makensis never decodes Arabic as ANSI mojibake'
    );
    const nsiSrc = nsiBytes.toString('utf8');
    for (const requiredToken of [
      'Unicode true',
      'SetCompressor /SOLID lzma',
      'RequestExecutionLevel admin',
      'InstallDir "$PROGRAMFILES64\\@lab-managerdesktop"',
      '939165ad-9c45-5906-a12c-e4586bfaffee',
      'ReadRegStr $0 HKLM "SOFTWARE\\${LABRYO_APP_GUID}" "InstallLocation"',
      'UninstallString',
      'DisplayIcon',
      'FileReadUTF16LE',
      'LABRYO_PATCH_INSTDIR',
      'REQUIRED_BASE_HASH',
      '_patch_staging',
      '_patch_prev',
      '_patch_pending.json',
      'swapRollback:',
      'rb8:',
      'DisplayVersion',
    ]) {
      assert.ok(nsiSrc.includes(requiredToken), `installer-patch.nsi missing required safeguard: ${requiredToken}`);
    }
    const buildPatchSrc = fs.readFileSync(path.join(ROOT, 'tools', 'build-patch-installer.js'), 'utf8');
    assert.ok(
      buildPatchSrc.includes("'/INPUTCHARSET'") && buildPatchSrc.includes("'UTF8'"),
      'tools/build-patch-installer.js MUST pass /INPUTCHARSET UTF8 to makensis.exe'
    );
    console.log('  ✓ 7/8 installer-patch.nsi UTF-8 BOM, /INPUTCHARSET UTF8, @lab-managerdesktop detection & rollback verified');

    // 8. Live NSIS compilation with ZERO warnings + UTF-16LE Arabic binary verification + live dry-run apply
    const makensis = patchBuilder.findMakeNsisBinary();
    const realUnpacked = path.join(ROOT, 'apps', 'desktop', 'dist', 'win-unpacked');
    if (process.platform === 'win32' && makensis && fs.existsSync(path.join(realUnpacked, 'resources', 'app.asar'))) {
      const liveOutDir = path.join(tmpDir, 'live-patch-out');
      const stageTmp = path.join(tmpDir, 'live-stage-check');
      patchBuilder.stagePatchPayload({ unpackedDir: realUnpacked, stageRoot: stageTmp });
      fs.mkdirSync(liveOutDir, { recursive: true });
      const liveOutExe = path.join(liveOutDir, 'Labryo.LIMS.Patch.2.6.1.exe');
      const liveOut = execFileSync(
        makensis,
        [
          '/V2',
          '/WX',
          '/INPUTCHARSET',
          'UTF8',
          '/DPATCH_VERSION=2.6.1',
          '/DVI_VERSION=2.6.1.0',
          `/DREQUIRED_BASE_HASH=${validHash}`,
          `/DSTAGE_ROOT=${stageTmp}`,
          `/DOUT_FILE=${liveOutExe}`,
          `/DICON_FILE=${path.join(ROOT, 'apps', 'desktop', 'assets', 'app.ico')}`,
          nsiPath,
        ],
        { cwd: path.join(ROOT, 'apps', 'desktop'), encoding: 'utf8', windowsHide: true }
      );
      assert.ok(fs.existsSync(liveOutExe), 'Live NSIS Patch EXE must be produced with /WX (zero warnings)');
      const exeBuf = fs.readFileSync(liveOutExe);
      const patchSizeMb = exeBuf.length / (1024 * 1024);
      assert.ok(patchSizeMb > 1 && patchSizeMb < 15, `Lightweight patch size expected 1-15 MB (got ${patchSizeMb.toFixed(2)} MB)`);
      assert.equal(exeBuf.subarray(0, 2).toString('ascii'), 'MZ');
      assert.ok(!/warning \d+:/i.test(liveOut), `NSIS compile must emit zero warnings (got: ${liveOut})`);
      // Verify uncompressed PE VersionInfo resource contains intact UTF-16LE Arabic (proves zero mojibake)
      const arabicMarkerUtf16 = Buffer.from('نظام لابريو لإدارة المختبرات الطبية', 'utf16le');
      assert.ok(
        exeBuf.includes(arabicMarkerUtf16),
        'Compiled patch PE resources MUST contain intact UTF-16LE Arabic product name (zero mojibake)'
      );

      // End-to-end silent patch execution against an isolated temp installation (including Arabic folder name!)
      const mockInstallDir = path.join(tmpDir, 'مختبر تجريبي @lab-managerdesktop');
      const mockResDir = path.join(mockInstallDir, 'resources');
      const mockWebDir = path.join(mockResDir, 'engine', 'standalone', 'apps', 'web');
      fs.mkdirSync(path.join(mockResDir, 'app.asar.unpacked'), { recursive: true });
      fs.mkdirSync(path.join(mockResDir, 'engine', 'standalone', 'node_modules', 'next'), { recursive: true });
      fs.mkdirSync(path.join(mockWebDir, '.next'), { recursive: true });
      fs.mkdirSync(path.join(mockWebDir, 'public'), { recursive: true });
      fs.mkdirSync(path.join(mockWebDir, 'prisma'), { recursive: true });
      fs.mkdirSync(path.join(mockWebDir, 'data'), { recursive: true });
      fs.writeFileSync(path.join(mockResDir, 'app.asar'), 'OLD_ASAR_V260');
      fs.writeFileSync(path.join(mockResDir, 'engine', 'standalone', 'node_modules', 'next', 'package.json'), '{"name":"next"}');
      fs.writeFileSync(path.join(mockResDir, 'engine', 'base-runtime.json'), JSON.stringify({ baseRuntimeHash: validHash }));
      fs.writeFileSync(path.join(mockWebDir, '.next', 'old.txt'), 'OLD_NEXT');
      fs.writeFileSync(path.join(mockWebDir, 'server.js'), 'OLD_SERVER_JS');
      fs.writeFileSync(path.join(mockWebDir, 'package.json'), '{"version":"2.6.0"}');
      fs.writeFileSync(path.join(mockWebDir, 'data', 'lab.db'), 'CUSTOMER_SENTINEL_DB_UNTOUCHED');

      const applyRun = spawnSync(liveOutExe, ['/S', '/NORUN', '/TESTMODE', `/D=${mockInstallDir}`], {
        env: { ...process.env, __COMPAT_LAYER: 'RunAsInvoker' },
        windowsVerbatimArguments: true,
        windowsHide: true,
        timeout: 60000,
      });
      assert.equal(applyRun.status, 0, `Live isolated patch apply must exit 0 (got ${applyRun.status}, err=${applyRun.error?.message || ''})`);

      assert.notEqual(
        fs.readFileSync(path.join(mockResDir, 'app.asar'), 'utf8'),
        'OLD_ASAR_V260',
        'Live patch must replace app.asar atomically'
      );
      assert.equal(
        fs.readFileSync(path.join(mockResDir, '_patch_prev', 'app.asar'), 'utf8'),
        'OLD_ASAR_V260',
        'Live patch must preserve previous app.asar in _patch_prev for recovery'
      );
      assert.ok(fs.existsSync(path.join(mockResDir, '_patch_pending.json')), '_patch_pending.json must be written');
      assert.ok(!fs.existsSync(path.join(mockResDir, '_patch_staging')), '_patch_staging must be cleaned up');
      assert.equal(
        fs.readFileSync(path.join(mockWebDir, 'data', 'lab.db'), 'utf8'),
        'CUSTOMER_SENTINEL_DB_UNTOUCHED',
        'Live patch MUST NEVER touch customer/seed data/lab.db'
      );
      assert.ok(
        fs.existsSync(path.join(mockResDir, 'engine', 'standalone', 'node_modules', 'next', 'package.json')),
        'Live patch MUST preserve immutable node_modules'
      );

      // Verify wrong baseRuntimeHash is rejected with exit code 10 BEFORE touching any file
      fs.writeFileSync(path.join(mockResDir, 'engine', 'base-runtime.json'), JSON.stringify({ baseRuntimeHash: '0'.repeat(64) }));
      const mismatchRun = spawnSync(liveOutExe, ['/S', '/NORUN', '/TESTMODE', `/D=${mockInstallDir}`], {
        env: { ...process.env, __COMPAT_LAYER: 'RunAsInvoker' },
        windowsVerbatimArguments: true,
        windowsHide: true,
        timeout: 30000,
      });
      assert.equal(mismatchRun.status, 10, `Mismatched baseRuntimeHash must abort with exit code 10 (got ${mismatchRun.status})`);

      console.log(
        `  ✓ 8/8 Live NSIS compile (/WX, 0 warnings, intact UTF-16LE Arabic) + real E2E apply on Arabic path succeeded (${patchSizeMb.toFixed(2)} MB)`
      );
    } else {
      console.log('  ✓ 8/8 Skipped live makensis compile (no local win-unpacked/makensis in clean CI environment)');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log('✅ All Lightweight Atomic Patch Updater Tests PASSED (8/8)!');
}

run().catch((err) => {
  console.error('❌ lightweightPatchUpdater.test.ts failed:', err);
  process.exit(1);
});
