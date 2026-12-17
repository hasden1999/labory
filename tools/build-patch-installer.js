#!/usr/bin/env node
'use strict';

/**
 * Builds the Lightweight Atomic Patch Installer (`Labryo.LIMS.Patch.<version>.exe`, ~8 MB)
 * from `apps/desktop/dist/win-unpacked` using the existing `makensis.exe` in
 * electron-builder's NSIS cache (zero external dependencies).
 *
 * Strictly includes ONLY:
 *   - `resources/app.asar` + `resources/app.asar.unpacked/`
 *   - `resources/engine/standalone/apps/web/{.next, public, prisma, server.js, package.json}`
 *   - `resources/engine/standalone/{packages, package.json}` (when present)
 * Strictly EXCLUDES:
 *   - `Electron` / `Chromium` binaries (~314 MB)
 *   - `resources/engine/standalone/node_modules/` (~75 MB)
 *   - `resources/engine/standalone/apps/web/data/` (seed `lab.db` / `lab_store.json`)
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const {
  RUNTIME_MANIFEST_FILENAME,
  computeBaseRuntimeFingerprint,
  writeBaseRuntimeManifest,
  readBaseRuntimeManifest,
  isValidSha256,
} = require('./lib/runtime-fingerprint');

const ROOT_DIR = path.resolve(__dirname, '..');
const DESKTOP_DIR = path.join(ROOT_DIR, 'apps', 'desktop');
const DIST_DIR = path.join(DESKTOP_DIR, 'dist');
const UNPACKED_DIR = path.join(DIST_DIR, 'win-unpacked');
const NSI_SCRIPT = path.join(DESKTOP_DIR, 'installer-patch.nsi');

function findMakeNsisBinary() {
  const candidates = [];
  if (process.env.MAKENSIS_PATH) {
    candidates.push(process.env.MAKENSIS_PATH);
  }
  const localAppData = process.env.LOCALAPPDATA || '';
  if (localAppData) {
    const cacheRoot = path.join(localAppData, 'electron-builder', 'Cache', 'nsis');
    if (fs.existsSync(cacheRoot)) {
      const dirs = fs.readdirSync(cacheRoot).sort().reverse();
      for (const dir of dirs) {
        candidates.push(path.join(cacheRoot, dir, 'makensis.exe'));
        candidates.push(path.join(cacheRoot, dir, 'Bin', 'makensis.exe'));
      }
    }
  }
  candidates.push('C:\\Program Files (x86)\\NSIS\\makensis.exe');
  candidates.push('C:\\Program Files\\NSIS\\makensis.exe');

  for (const cand of candidates) {
    if (cand && fs.existsSync(cand)) {
      return cand;
    }
  }

  try {
    const resolved = execFileSync('where.exe', ['makensis.exe'], { encoding: 'utf8', windowsHide: true })
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    if (resolved && fs.existsSync(resolved)) {
      return resolved;
    }
  } catch {}

  return null;
}

function toNumericViVersion(semverStr) {
  const core = String(semverStr || '0.0.0').trim().replace(/^v/i, '').split('-')[0];
  const parts = core.split('.').map((n) => {
    const v = parseInt(n, 10);
    return Number.isFinite(v) && v >= 0 && v <= 65535 ? v : 0;
  });
  while (parts.length < 4) parts.push(0);
  return parts.slice(0, 4).join('.');
}

function assertNoForbiddenDataInStaging(stageRoot) {
  const forbiddenNames = new Set(['lab.db', 'lab.db-wal', 'lab.db-shm', 'lab_store.json']);
  const stack = [stageRoot];
  while (stack.length > 0) {
    const cur = stack.pop();
    const entries = fs.readdirSync(cur, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.toLowerCase() === 'node_modules') {
          throw new Error(`SECURITY/SIZE VIOLATION: node_modules must NEVER be staged in lightweight patch (${full})`);
        }
        if (entry.name.toLowerCase() === 'data' && path.basename(cur).toLowerCase() === 'web') {
          throw new Error(`DATA SAFETY VIOLATION: apps/web/data must NEVER be staged in lightweight patch (${full})`);
        }
        stack.push(full);
      } else if (forbiddenNames.has(entry.name.toLowerCase())) {
        throw new Error(`DATA SAFETY VIOLATION: seed/customer data file (${entry.name}) leaked into lightweight patch (${full})`);
      }
    }
  }
}

function stagePatchPayload({ unpackedDir, stageRoot }) {
  const resourcesDir = path.join(unpackedDir, 'resources');
  const appAsar = path.join(resourcesDir, 'app.asar');
  const appUnpacked = path.join(resourcesDir, 'app.asar.unpacked');
  const standaloneDir = path.join(resourcesDir, 'engine', 'standalone');
  const webDir = path.join(standaloneDir, 'apps', 'web');

  if (!fs.existsSync(appAsar)) {
    throw new Error(`Missing app.asar in win-unpacked: ${appAsar}`);
  }
  if (!fs.existsSync(path.join(webDir, '.next')) || !fs.existsSync(path.join(webDir, 'server.js'))) {
    throw new Error(`Missing standalone web build (.next / server.js) in: ${webDir}`);
  }

  fs.mkdirSync(stageRoot, { recursive: true });
  fs.copyFileSync(appAsar, path.join(stageRoot, 'app.asar'));
  if (fs.existsSync(appUnpacked)) {
    fs.cpSync(appUnpacked, path.join(stageRoot, 'app.asar.unpacked'), { recursive: true });
  }

  const stageWebDir = path.join(stageRoot, 'web');
  fs.mkdirSync(stageWebDir, { recursive: true });

  // Copy ONLY the mutable app-layer files under apps/web (explicitly excluding `data/` and `node_modules/`)
  const webDirsToCopy = ['.next', 'public', 'prisma'];
  for (const sub of webDirsToCopy) {
    const src = path.join(webDir, sub);
    if (fs.existsSync(src)) {
      fs.cpSync(src, path.join(stageWebDir, sub), {
        recursive: true,
        filter: (srcPath) => {
          const base = path.basename(srcPath).toLowerCase();
          if (base === 'lab.db' || base === 'lab.db-wal' || base === 'lab.db-shm' || base.endsWith('.db')) {
            return false;
          }
          return true;
        },
      });
    }
  }

  const webFilesToCopy = ['server.js', 'package.json'];
  for (const fname of webFilesToCopy) {
    const src = path.join(webDir, fname);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(stageWebDir, fname));
    }
  }

  // Optional standalone root files (monorepo packages/ and root package.json)
  const stageStandaloneRoot = path.join(stageRoot, 'standalone_root');
  fs.mkdirSync(stageStandaloneRoot, { recursive: true });
  const rootPkg = path.join(standaloneDir, 'package.json');
  if (fs.existsSync(rootPkg)) {
    fs.copyFileSync(rootPkg, path.join(stageStandaloneRoot, 'package.json'));
  }
  const packagesDir = path.join(standaloneDir, 'packages');
  if (fs.existsSync(packagesDir)) {
    fs.cpSync(packagesDir, path.join(stageStandaloneRoot, 'packages'), { recursive: true });
  }

  // Enforce strict invariant: zero node_modules and zero customer/seed DB files in patch
  assertNoForbiddenDataInStaging(stageRoot);
}

function buildPatchInstaller({
  rootDir = ROOT_DIR,
  desktopDir = DESKTOP_DIR,
  unpackedDir = UNPACKED_DIR,
  outDir = DIST_DIR,
  version,
  minShellVersion = '2.6.0',
} = {}) {
  const pkgVersion = version || require(path.join(desktopDir, 'package.json')).version;
  if (!pkgVersion) {
    throw new Error('Could not resolve version for lightweight patch installer.');
  }
  if (!fs.existsSync(unpackedDir)) {
    throw new Error(`win-unpacked directory not found: ${unpackedDir}. Run full desktop build first.`);
  }
  if (!fs.existsSync(NSI_SCRIPT)) {
    throw new Error(`Patch NSIS script missing: ${NSI_SCRIPT}`);
  }

  const makensis = findMakeNsisBinary();
  if (!makensis) {
    throw new Error('makensis.exe not found in electron-builder cache or system PATH.');
  }

  const resourcesEngineDir = path.join(unpackedDir, 'resources', 'engine');
  const manifestPath = path.join(resourcesEngineDir, RUNTIME_MANIFEST_FILENAME);
  let runtimeManifest = readBaseRuntimeManifest(manifestPath);
  if (!runtimeManifest) {
    runtimeManifest = computeBaseRuntimeFingerprint({
      rootDir,
      desktopDir,
      engineDir: resourcesEngineDir,
      electronRuntimeDir: unpackedDir,
      channel: 'modern',
      arch: 'x64',
    });
    writeBaseRuntimeManifest(resourcesEngineDir, runtimeManifest);
  }
  if (!isValidSha256(runtimeManifest.baseRuntimeHash)) {
    throw new Error('Invalid baseRuntimeHash in base-runtime.json.');
  }

  const remoteName = `Labryo.LIMS.Patch.${pkgVersion}.exe`;
  fs.mkdirSync(outDir, { recursive: true });
  const outExe = path.join(outDir, remoteName);
  if (fs.existsSync(outExe)) {
    fs.unlinkSync(outExe);
  }

  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-patch-stage-'));
  const stageRoot = path.join(tmpBase, 'payload');
  try {
    stagePatchPayload({ unpackedDir, stageRoot });

    const iconFile = path.join(desktopDir, 'assets', 'app.ico');
    const viVersion = toNumericViVersion(pkgVersion);

    const args = [
      '/V2',
      '/INPUTCHARSET',
      'UTF8',
      `/DPATCH_VERSION=${pkgVersion}`,
      `/DVI_VERSION=${viVersion}`,
      `/DREQUIRED_BASE_HASH=${runtimeManifest.baseRuntimeHash}`,
      `/DSTAGE_ROOT=${stageRoot}`,
      `/DOUT_FILE=${outExe}`,
      `/DICON_FILE=${iconFile}`,
      NSI_SCRIPT,
    ];

    execFileSync(makensis, args, {
      cwd: desktopDir,
      stdio: 'inherit',
      windowsHide: true,
    });

    if (!fs.existsSync(outExe)) {
      throw new Error(`makensis completed without producing ${outExe}`);
    }

    const stats = fs.statSync(outExe);
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(outExe)).digest('hex');
    const sha256Path = `${outExe}.sha256`;
    fs.writeFileSync(sha256Path, `${sha256} *${remoteName}\n`, 'utf8');

    // Sanity check: patch installer MUST remain genuinely lightweight (< 40 MB)
    if (stats.size > 40 * 1024 * 1024) {
      throw new Error(
        `Lightweight patch exceeded 40 MB safety cap (${(stats.size / (1024 * 1024)).toFixed(2)} MB); check staging filters!`
      );
    }

    return {
      version: pkgVersion,
      remoteName,
      exePath: outExe,
      sha256Path,
      sha256,
      sizeBytes: stats.size,
      sizeMb: Number((stats.size / (1024 * 1024)).toFixed(2)),
      requiredBaseRuntimeHash: runtimeManifest.baseRuntimeHash,
      electronVersion: runtimeManifest.electronVersion,
      minShellVersion,
    };
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
}

module.exports = {
  findMakeNsisBinary,
  toNumericViVersion,
  assertNoForbiddenDataInStaging,
  stagePatchPayload,
  buildPatchInstaller,
};

if (require.main === module) {
  try {
    const res = buildPatchInstaller();
    console.log('\n======================================================');
    console.log(`  ✅ تم بناء مثبّت الترقية الخفيف بنجاح (${res.remoteName})`);
    console.log(`  📦 الحجم: ${res.sizeMb} MB (${res.sizeBytes} bytes)`);
    console.log(`  🔐 SHA-256: ${res.sha256}`);
    console.log(`  🧬 Base Runtime Hash: ${res.requiredBaseRuntimeHash}`);
    console.log('======================================================\n');
  } catch (err) {
    console.error('❌ فشل بناء مثبّت الترقية الخفيف:', err.message || err);
    process.exit(1);
  }
}
