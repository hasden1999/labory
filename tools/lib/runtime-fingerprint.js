#!/usr/bin/env node
'use strict';

/**
 * Deterministic Base-Runtime Fingerprint for Labryo LIMS Lightweight Patch Updates.
 *
 * Computes a single SHA-256 hash (`baseRuntimeHash`) covering ONLY the immutable
 * runtime base that is NOT replaced by `Labryo.LIMS.Patch.<ver>.exe`:
 *   1. Electron runtime version, architecture, and invariant Chromium/Electron binaries
 *      (explicitly excluding the branded app `.exe` whose PE ProductVersion is patched
 *      by rcedit on every version bump).
 *   2. Bundled `node.exe` (when present in `engine/`).
 *   3. Every file under `engine/standalone/node_modules/` (including `next`,
 *      `@prisma/client`, `.prisma/client`, `query_engine-windows.dll.node`,
 *      `@whiskeysockets/baileys`, `puppeteer`, etc.).
 *
 * Invariant:
 *   - If neither Electron nor `node_modules` (nor Prisma schema/generated client)
 *     changed between v2.6.0 and v2.6.1, `baseRuntimeHash` is 100% identical ->
 *     clients safely download the ~8 MB Patch installer.
 *   - If even 1 byte changed inside Electron binaries or `node_modules`,
 *     `baseRuntimeHash` changes -> clients automatically fall back to the full
 *     ~131 MB Setup installer.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const SCHEMA_VERSION = 1;
const RUNTIME_MANIFEST_FILENAME = 'base-runtime.json';

// Invariant Electron/Chromium runtime files that rcedit NEVER mutates across app versions.
const INVARIANT_ELECTRON_FILES = Object.freeze([
  'icudtl.dat',
  'v8_context_snapshot.bin',
  'snapshot_blob.bin',
  'ffmpeg.dll',
  'libEGL.dll',
  'libGLESv2.dll',
  'vk_swiftshader.dll',
  'resources.pak',
  'chrome_100_percent.pak',
  'chrome_200_percent.pak',
]);

function isValidSha256(val) {
  return typeof val === 'string' && /^[0-9a-f]{64}$/i.test(val.trim());
}

function hashFileSha256(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(256 * 1024);
  try {
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function collectFilesSorted(rootDir, currentDir = rootDir, out = []) {
  if (!fs.existsSync(currentDir)) return out;
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectFilesSorted(rootDir, fullPath, out);
    } else if (entry.isFile()) {
      const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');
      out.push({ relPath, fullPath });
    }
  }
  return out;
}

function hashDirectoryDeterministic(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) {
    throw new Error(`Cannot compute deterministic hash; directory missing: ${dirPath}`);
  }
  const files = collectFilesSorted(dirPath);
  const overall = crypto.createHash('sha256');
  let totalBytes = 0;
  for (const item of files) {
    const stat = fs.statSync(item.fullPath);
    totalBytes += stat.size;
    const fileSha = hashFileSha256(item.fullPath);
    overall.update(`${item.relPath}\0${stat.size}\0${fileSha}\n`, 'utf8');
  }
  return {
    sha256: overall.digest('hex'),
    fileCount: files.length,
    totalBytes,
  };
}

function findElectronRuntimeDir({ rootDir, desktopDir, electronRuntimeDir } = {}) {
  const candidates = [
    electronRuntimeDir,
    desktopDir ? path.join(desktopDir, 'dist', 'win-unpacked') : null,
    desktopDir ? path.join(desktopDir, 'node_modules', 'electron', 'dist') : null,
    rootDir ? path.join(rootDir, 'node_modules', 'electron', 'dist') : null,
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const hasCoreFile = INVARIANT_ELECTRON_FILES.some((f) => fs.existsSync(path.join(candidate, f)));
      if (hasCoreFile) {
        return candidate;
      }
    }
  }
  return null;
}

function hashElectronInvariantRuntime(electronRuntimeDir, electronVersion, arch) {
  const hash = crypto.createHash('sha256');
  hash.update(`electron:${String(electronVersion || '').trim()}|arch:${String(arch || 'x64').trim()}\n`, 'utf8');

  const hashedFiles = [];
  if (electronRuntimeDir && fs.existsSync(electronRuntimeDir)) {
    for (const fname of INVARIANT_ELECTRON_FILES) {
      const full = path.join(electronRuntimeDir, fname);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        const stat = fs.statSync(full);
        const fsha = hashFileSha256(full);
        hash.update(`${fname}\0${stat.size}\0${fsha}\n`, 'utf8');
        hashedFiles.push(fname);
      }
    }
  }

  return {
    sha256: hash.digest('hex'),
    runtimeDir: electronRuntimeDir || null,
    hashedFiles,
  };
}

function hashBundledNodeRuntime(engineDir) {
  const candidates = [
    path.join(engineDir, 'node.exe'),
    path.join(engineDir, 'node', 'node.exe'),
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
      return {
        mode: 'bundled-node',
        sha256: hashFileSha256(cand),
        sizeBytes: fs.statSync(cand).size,
      };
    }
  }
  return {
    mode: 'electron-run-as-node',
    sha256: crypto.createHash('sha256').update('electron-run-as-node').digest('hex'),
    sizeBytes: 0,
  };
}

function computeBaseRuntimeFingerprint({
  rootDir,
  desktopDir,
  engineDir,
  electronRuntimeDir,
  electronVersion,
  channel = 'modern',
  arch = 'x64',
} = {}) {
  const resolvedDesktopDir = desktopDir || (rootDir ? path.join(rootDir, 'apps', 'desktop') : null);
  const resolvedEngineDir = engineDir || (resolvedDesktopDir ? path.join(resolvedDesktopDir, 'engine') : null);
  if (!resolvedEngineDir || !fs.existsSync(resolvedEngineDir)) {
    throw new Error(`Engine directory not found for base-runtime fingerprint: ${resolvedEngineDir}`);
  }

  let resolvedElectronVersion = electronVersion;
  if (!resolvedElectronVersion && resolvedDesktopDir) {
    const pkgPath = path.join(resolvedDesktopDir, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      resolvedElectronVersion =
        (pkg.build && pkg.build.electronVersion) ||
        (pkg.devDependencies && pkg.devDependencies.electron) ||
        '';
      resolvedElectronVersion = String(resolvedElectronVersion).replace(/^[~^]/, '').trim();
    }
  }
  if (!resolvedElectronVersion) {
    throw new Error('Unable to determine electronVersion for base-runtime fingerprint.');
  }

  const nodeModulesDir = path.join(resolvedEngineDir, 'standalone', 'node_modules');
  if (!fs.existsSync(nodeModulesDir)) {
    throw new Error(`standalone/node_modules directory missing: ${nodeModulesDir}`);
  }

  const resolvedElectronRuntimeDir = findElectronRuntimeDir({
    rootDir,
    desktopDir: resolvedDesktopDir,
    electronRuntimeDir,
  });

  const electronPart = hashElectronInvariantRuntime(resolvedElectronRuntimeDir, resolvedElectronVersion, arch);
  const nodePart = hashBundledNodeRuntime(resolvedEngineDir);
  const modulesPart = hashDirectoryDeterministic(nodeModulesDir);

  const combined = crypto.createHash('sha256');
  combined.update(`schema:${SCHEMA_VERSION}\n`, 'utf8');
  combined.update(`channel:${channel}\n`, 'utf8');
  combined.update(`arch:${arch}\n`, 'utf8');
  combined.update(`electronVersion:${resolvedElectronVersion}\n`, 'utf8');
  combined.update(`electronRuntime:${electronPart.sha256}\n`, 'utf8');
  combined.update(`nodeRuntime:${nodePart.mode}:${nodePart.sha256}\n`, 'utf8');
  combined.update(`nodeModules:${modulesPart.fileCount}:${modulesPart.totalBytes}:${modulesPart.sha256}\n`, 'utf8');

  const baseRuntimeHash = combined.digest('hex');

  return {
    schemaVersion: SCHEMA_VERSION,
    channel,
    arch,
    electronVersion: resolvedElectronVersion,
    baseRuntimeHash,
    components: {
      electronRuntimeHash: electronPart.sha256,
      electronHashedFiles: electronPart.hashedFiles,
      bundledNodeMode: nodePart.mode,
      bundledNodeHash: nodePart.sha256,
      nodeModulesHash: modulesPart.sha256,
      nodeModulesFileCount: modulesPart.fileCount,
      nodeModulesTotalBytes: modulesPart.totalBytes,
    },
    generatedAt: new Date().toISOString(),
  };
}

function writeBaseRuntimeManifest(engineDir, fingerprint) {
  if (!engineDir || !fingerprint || !isValidSha256(fingerprint.baseRuntimeHash)) {
    throw new Error('Invalid baseRuntimeHash fingerprint cannot be written.');
  }
  const destPath = path.join(engineDir, RUNTIME_MANIFEST_FILENAME);
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, JSON.stringify(fingerprint, null, 2) + '\n', 'utf8');
  return destPath;
}

function readBaseRuntimeManifest(manifestPath) {
  try {
    if (!manifestPath || !fs.existsSync(manifestPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || !isValidSha256(parsed.baseRuntimeHash)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

module.exports = {
  SCHEMA_VERSION,
  RUNTIME_MANIFEST_FILENAME,
  INVARIANT_ELECTRON_FILES,
  isValidSha256,
  hashFileSha256,
  hashDirectoryDeterministic,
  findElectronRuntimeDir,
  computeBaseRuntimeFingerprint,
  writeBaseRuntimeManifest,
  readBaseRuntimeManifest,
};
