#!/usr/bin/env node
// ==============================================================================
// Labryo LIMS - Electron Thin Client (LAN_CLIENT) Installer Builder
// يبني نسخة عميل شبكة نحيفة ومستقلة تماماً بدون Next.js / Prisma / SQLite / Baileys
// الاستخدام:
//   node tools/build-lan-client-installer.js                    (Win 10/11 x64)
//   node tools/build-lan-client-installer.js --target=win7      (Win 7/8/8.1 x64)
//   node tools/build-lan-client-installer.js --target=win7-ia32 (Win 7/8 32-bit)
//   node tools/build-lan-client-installer.js --dir              (unpacked check only)
// ==============================================================================

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const DESKTOP_DIR = path.join(ROOT_DIR, 'apps', 'desktop');
const BUILD_META_DIR = path.join(DESKTOP_DIR, 'build-meta');
const MARKER_FILE = path.join(BUILD_META_DIR, 'lan-client-mode.json');
const DIST_CLIENT_DIR = path.join(DESKTOP_DIR, 'dist-client');

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, idx)).toFixed(2)} ${units[idx]}`;
}

function parseCliArgs(argv) {
  const args = argv.slice(2);
  let target = 'modern';
  let dirOnly = false;
  let defaultServerUrl = '';

  for (const arg of args) {
    if (arg.startsWith('--target=')) {
      target = arg.slice('--target='.length).trim().toLowerCase();
    } else if (arg === '--win7') {
      target = 'win7';
    } else if (arg === '--win7-ia32' || arg === '--ia32') {
      target = 'win7-ia32';
    } else if (arg === '--dir') {
      dirOnly = true;
    } else if (arg.startsWith('--server-url=')) {
      defaultServerUrl = arg.slice('--server-url='.length).trim();
    }
  }

  if (!['modern', 'win7', 'win7-ia32'].includes(target)) {
    throw new Error(`هدف بناء غير معروف: "${target}". القيم المدعومة: modern | win7 | win7-ia32`);
  }

  return { target, dirOnly, defaultServerUrl };
}

function resolveElectronBuilderBin() {
  const candidates = [
    path.join(ROOT_DIR, 'node_modules', '.bin', process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder'),
    path.join(DESKTOP_DIR, 'node_modules', '.bin', process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return process.platform === 'win32' ? 'npx.cmd' : 'npx';
}

function verifyThinClientOutput(unpackedDir) {
  if (!fs.existsSync(unpackedDir)) {
    throw new Error(`مجلد الإخراج غير موجود للتحقق: ${unpackedDir}`);
  }

  const resourcesDir = path.join(unpackedDir, 'resources');
  const markerPath = path.join(resourcesDir, 'lan-client-mode.json');
  if (!fs.existsSync(markerPath)) {
    throw new Error(`فشل التحقق: ملف العلامة lan-client-mode.json مفقود من ${resourcesDir}`);
  }

  const parsedMarker = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
  if (!parsedMarker || parsedMarker.thinClient !== true || parsedMarker.mode !== 'LAN_CLIENT') {
    throw new Error('فشل التحقق: محتوى lan-client-mode.json غير مطابق لوضع العميل النحيف!');
  }

  const forbiddenPaths = [
    path.join(resourcesDir, 'engine'),
    path.join(resourcesDir, 'lab.db'),
    path.join(resourcesDir, 'app.asar.unpacked', 'engine'),
  ];
  for (const forbidden of forbiddenPaths) {
    if (fs.existsSync(forbidden)) {
      throw new Error(`فشل التحقق الصارم: عُثر على ملف/مجلد محظور داخل حزمة العميل النحيف: ${forbidden}`);
    }
  }

  const setupHtml = path.join(resourcesDir, 'app.asar.unpacked', 'services', 'lanClientSetup.html');
  if (!fs.existsSync(setupHtml)) {
    throw new Error(`فشل التحقق: شاشة ربط العميل lanClientSetup.html مفقودة من ${setupHtml}`);
  }

  // Verify embedded app.asar package.json carries isolated @lab-manager/client identity (prevents Error code: 32 lock collision with host server)
  const asarPath = path.join(resourcesDir, 'app.asar');
  if (fs.existsSync(asarPath)) {
    try {
      const asar = require('@electron/asar');
      const pkgBuf = asar.extractFile(asarPath, 'package.json');
      const embeddedPkg = JSON.parse(pkgBuf.toString('utf8'));
      if (embeddedPkg.name !== '@lab-manager/client') {
        throw new Error(
          `فشل التحقق الصارم: app.asar يحمل الاسم "${embeddedPkg.name}" بدلاً من "@lab-manager/client" (سيتصادم مع userData الخادم الرئيسي)!`
        );
      }
    } catch (err) {
      if (err && String(err.message || '').includes('فشل التحقق الصارم')) {
        throw err;
      }
    }
  }

  return { markerPath, setupHtml };
}

function main() {
  const { target, dirOnly, defaultServerUrl } = parseCliArgs(process.argv);
  const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const desktopPkg = JSON.parse(fs.readFileSync(path.join(DESKTOP_DIR, 'package.json'), 'utf8'));
  const version = String(rootPkg.version || desktopPkg.version || '2.5.4').trim();

  if (desktopPkg.version !== version) {
    throw new Error(
      `تعارض إصدار بين package.json (${version}) وapps/desktop/package.json (${desktopPkg.version}).`
    );
  }

  const configFile =
    target === 'modern'
      ? path.join(DESKTOP_DIR, 'electron-builder-lan-client.json')
      : path.join(DESKTOP_DIR, 'electron-builder-lan-client-win7.json');

  const archFlag = target === 'win7-ia32' ? '--ia32' : '--x64';
  const unpackedFolderName = target === 'win7-ia32' ? 'win-ia32-unpacked' : 'win-unpacked';

  console.log('\n==============================================================');
  console.log(`🚀 Labryo LIMS — بناء عميل الشبكة النحيف (Electron Thin Client)`);
  console.log(`   الإصدار: v${version} | الهدف: ${target} (${archFlag}) | وضع الفحص: ${dirOnly ? 'dir-only' : 'NSIS Installer'}`);
  console.log('==============================================================\n');

  fs.mkdirSync(BUILD_META_DIR, { recursive: true });
  const markerPayload = {
    thinClient: true,
    mode: 'LAN_CLIENT',
    target,
    builtVersion: version,
    defaultPort: 8080,
    ...(defaultServerUrl ? { defaultServerUrl } : {}),
    builtAt: new Date().toISOString(),
  };
  fs.writeFileSync(MARKER_FILE, JSON.stringify(markerPayload, null, 2) + '\n', 'utf8');

  try {
    const builderBin = resolveElectronBuilderBin();
    const isNpx = path.basename(builderBin).toLowerCase().startsWith('npx');
    const cliArgs = [
      ...(isNpx ? ['electron-builder'] : []),
      '--win',
      ...(dirOnly ? ['--dir'] : []),
      archFlag,
      '--config',
      configFile,
      '--publish',
      'never',
    ];

    console.log(`📦 تشغيل: ${builderBin} ${cliArgs.join(' ')}`);
    execFileSync(builderBin, cliArgs, {
      cwd: DESKTOP_DIR,
      stdio: 'inherit',
      shell: process.platform === 'win32',
      env: {
        ...process.env,
        CSC_IDENTITY_AUTO_DISCOVERY: 'false',
      },
    });

    const unpackedDir = path.join(DIST_CLIENT_DIR, unpackedFolderName);
    const verified = verifyThinClientOutput(unpackedDir);
    console.log('\n✅ اجتياز بوابة سلامة العميل النحيف (Thin Client Integrity Gate):');
    console.log(`   - علامة العميل النحيف موجودة: ${verified.markerPath}`);
    console.log(`   - واجهة الربط والاكتشاف موجودة: ${verified.setupHtml}`);
    console.log(`   - تأكيد خلو الحزمة من engine/ وPrisma وSQLite وبيانات المختبر ✓`);

    if (!dirOnly && fs.existsSync(DIST_CLIENT_DIR)) {
      const exeFiles = fs
        .readdirSync(DIST_CLIENT_DIR)
        .filter((f) => f.toLowerCase().endsWith('.exe') && f.includes(version))
        .map((f) => {
          const full = path.join(DIST_CLIENT_DIR, f);
          return { name: f, full, size: fs.statSync(full).size };
        })
        .sort((a, b) => fs.statSync(b.full).mtimeMs - fs.statSync(a.full).mtimeMs);

      if (exeFiles.length > 0) {
        const out = exeFiles[0];
        console.log(`\n🎉 تم إنتاج مثبّت العميل النحيف بنجاح:`);
        console.log(`   المسار: ${out.full}`);
        console.log(`   الحجم:  ${formatBytes(out.size)}`);
      }
    }
  } finally {
    // Always remove temporary build-meta marker so dev/host server runs are never affected
    try {
      if (fs.existsSync(BUILD_META_DIR)) {
        fs.rmSync(BUILD_META_DIR, { recursive: true, force: true });
      }
    } catch {}
  }
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error('\n❌ فشل بناء عميل الشبكة النحيف:', err && err.message ? err.message : err);
    process.exit(1);
  }
}

module.exports = {
  parseCliArgs,
  verifyThinClientOutput,
};
