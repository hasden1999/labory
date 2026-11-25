#!/usr/bin/env node
/**
 * Builds the native Windows Smart Bootstrapper (Labryo-LIMS-Smart-Installer.exe)
 * using the built-in .NET Framework 4.0 C# compiler (csc.exe).
 *
 * Output:
 *   - apps/desktop/dist/Labryo-LIMS-Smart-Installer.exe (~20–80 KB, zero external dependencies)
 *   - apps/desktop/dist/Labryo-LIMS-Smart-Installer.exe.sha256
 *
 * Target runtime: Windows 7 SP1, 8, 8.1, 10, 11 (both 32-bit and 64-bit) via /platform:x86.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const SMART_DIR = __dirname;
const SOURCE_FILE = path.join(SMART_DIR, 'LabryoSmartInstaller.cs');
const MANIFEST_FILE = path.join(SMART_DIR, 'app.manifest');
const ICON_FILE = path.join(ROOT_DIR, 'apps', 'desktop', 'assets', 'app.ico');
const DEFAULT_OUT_DIR = path.join(ROOT_DIR, 'apps', 'desktop', 'dist');
const DEFAULT_OUT_EXE = path.join(DEFAULT_OUT_DIR, 'Labryo-LIMS-Smart-Installer.exe');

function findCscCompiler() {
  const winDir = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows';
  const candidates = [
    path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
    path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
    'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function computeFileSha256(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function buildSmartInstaller(options = {}) {
  const outExe = options.outExe ? path.resolve(options.outExe) : DEFAULT_OUT_EXE;
  const outDir = path.dirname(outExe);
  const cscPath = options.cscPath || findCscCompiler();

  if (!cscPath || !fs.existsSync(cscPath)) {
    throw new Error(
      'لم يتم العثور على مترجم C# المدمج في ويندوز (C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe).'
    );
  }
  if (!fs.existsSync(SOURCE_FILE)) {
    throw new Error(`ملف المصدر غير موجود: ${SOURCE_FILE}`);
  }
  if (!fs.existsSync(MANIFEST_FILE)) {
    throw new Error(`ملف المانيفست غير موجود: ${MANIFEST_FILE}`);
  }

  fs.mkdirSync(outDir, { recursive: true });

  const args = [
    '/nologo',
    '/target:winexe',
    '/platform:x86',
    '/optimize+',
    '/codepage:65001',
    '/utf8output',
    `/win32manifest:${MANIFEST_FILE}`,
    '/reference:System.dll',
    '/reference:System.Core.dll',
    '/reference:System.Drawing.dll',
    '/reference:System.Windows.Forms.dll',
    `/out:${outExe}`,
  ];

  if (fs.existsSync(ICON_FILE)) {
    args.push(`/win32icon:${ICON_FILE}`);
  }

  args.push(SOURCE_FILE);

  const stdout = execFileSync(cscPath, args, {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    windowsHide: true,
  });

  if (!fs.existsSync(outExe)) {
    throw new Error(`فشل توليد الملف التنفيذي المتوقع: ${outExe}`);
  }

  const stats = fs.statSync(outExe);
  const sha256 = computeFileSha256(outExe);
  const sha256File = `${outExe}.sha256`;
  fs.writeFileSync(sha256File, `${sha256}\n`, 'utf8');

  return {
    cscPath,
    outExe,
    sha256File,
    sizeBytes: stats.size,
    sizeKb: Number((stats.size / 1024).toFixed(2)),
    sha256,
    compilerOutput: (stdout || '').trim(),
  };
}

function main() {
  console.log('==============================================================');
  console.log('  [SMART-INSTALLER] بناء المثبّت الذكي Labryo-LIMS-Smart-Installer.exe');
  console.log('==============================================================');

  const outArg = process.argv.find((a) => a.startsWith('--out='));
  const customOut = outArg ? outArg.slice('--out='.length) : undefined;

  const res = buildSmartInstaller({ outExe: customOut });

  if (res.compilerOutput) {
    console.log(res.compilerOutput);
  }
  console.log(`✅ المترجم المستخدم: ${res.cscPath}`);
  console.log(`✅ الملف الناتج:    ${res.outExe}`);
  console.log(`✅ الحجم النهائي:   ${res.sizeKb} KB (${res.sizeBytes.toLocaleString('en-US')} bytes)`);
  console.log(`✅ بصمة SHA-256:    ${res.sha256}`);
  console.log(`✅ ملف البصمة:      ${res.sha256File}`);
  console.log('==============================================================\n');
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error('❌ فشل بناء المثبّت الذكي:', err && err.message ? err.message : err);
    if (err && err.stdout) console.error(String(err.stdout));
    if (err && err.stderr) console.error(String(err.stderr));
    process.exit(1);
  }
}

module.exports = {
  ROOT_DIR,
  SMART_DIR,
  SOURCE_FILE,
  MANIFEST_FILE,
  ICON_FILE,
  DEFAULT_OUT_EXE,
  findCscCompiler,
  computeFileSha256,
  buildSmartInstaller,
};
