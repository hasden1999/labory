#!/usr/bin/env node
/**
 * Builds the zero-dependency Native Win32 x86 Smart Bootstrapper
 * (`apps/desktop/dist/Labryo-LIMS-Smart-Installer.exe`) using MSVC x86
 * (`cl.exe`, `lib.exe`, `link.exe`, `cvtres.exe`).
 *
 * Zero .NET Framework, Zero Visual C++ Redistributable (`vcruntime140.dll`),
 * Zero UCRT (`api-ms-win-crt-*`), Zero Windows SDK required.
 *
 * Output:
 *   - apps/desktop/dist/Labryo-LIMS-Smart-Installer.exe (~50–150 KB, native PE x86)
 *   - apps/desktop/dist/Labryo-LIMS-Smart-Installer.exe.sha256
 *
 * Target runtime: Windows 7 RTM/SP1, 8, 8.1, 10, 11 (both 32-bit and 64-bit via WoW64).
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const SMART_DIR = __dirname;
const SOURCE_FILE = path.join(SMART_DIR, 'LabryoSmartInstaller.cpp');
const HEADER_FILE = path.join(SMART_DIR, 'win32_minimal.h');
const MANIFEST_FILE = path.join(SMART_DIR, 'app.manifest');
const ICON_FILE = path.join(ROOT_DIR, 'apps', 'desktop', 'assets', 'app.ico');
const DEFAULT_OUT_DIR = path.join(ROOT_DIR, 'apps', 'desktop', 'dist');
const DEFAULT_OUT_EXE = path.join(DEFAULT_OUT_DIR, 'Labryo-LIMS-Smart-Installer.exe');

const ALLOWED_WIN7_SYSTEM_DLLS = new Set([
  'kernel32.dll',
  'advapi32.dll',
  'shell32.dll',
  'version.dll',
  'winhttp.dll',
  'comctl32.dll',
  'user32.dll',
  'gdi32.dll',
]);

function computeFileSha256(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function crc32Buf(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Pure-Node standard PKZIP 2.0 (Deflate) archive builder for single-file distribution
 * (opens natively in Windows 7/8/10/11 Explorer and allows direct download on WhatsApp Web).
 */
function createSingleFileZip(sourceFilePath, zipOutPath) {
  const raw = fs.readFileSync(sourceFilePath);
  const compressed = zlib.deflateRawSync(raw, { level: 9 });
  const crc = crc32Buf(raw);
  const entryName = Buffer.from(path.basename(sourceFilePath), 'utf8');

  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  // Local file header (30 bytes + filename)
  const localHdr = Buffer.alloc(30);
  localHdr.writeUInt32LE(0x04034b50, 0);
  localHdr.writeUInt16LE(20, 4);                // version needed: 2.0
  localHdr.writeUInt16LE(0x0800, 6);            // UTF-8 flag
  localHdr.writeUInt16LE(8, 8);                 // method: Deflate
  localHdr.writeUInt16LE(dosTime, 10);
  localHdr.writeUInt16LE(dosDate, 12);
  localHdr.writeUInt32LE(crc, 14);
  localHdr.writeUInt32LE(compressed.length, 18);
  localHdr.writeUInt32LE(raw.length, 22);
  localHdr.writeUInt16LE(entryName.length, 26);
  localHdr.writeUInt16LE(0, 28);

  const cdOffset = localHdr.length + entryName.length + compressed.length;

  // Central directory header (46 bytes + filename)
  const cdHdr = Buffer.alloc(46);
  cdHdr.writeUInt32LE(0x02014b50, 0);
  cdHdr.writeUInt16LE(20, 4);                   // version made by
  cdHdr.writeUInt16LE(20, 6);                   // version needed
  cdHdr.writeUInt16LE(0x0800, 8);               // UTF-8 flag
  cdHdr.writeUInt16LE(8, 10);                   // Deflate
  cdHdr.writeUInt16LE(dosTime, 12);
  cdHdr.writeUInt16LE(dosDate, 14);
  cdHdr.writeUInt32LE(crc, 16);
  cdHdr.writeUInt32LE(compressed.length, 20);
  cdHdr.writeUInt32LE(raw.length, 24);
  cdHdr.writeUInt16LE(entryName.length, 28);
  cdHdr.writeUInt16LE(0, 30);                   // extra len
  cdHdr.writeUInt16LE(0, 32);                   // comment len
  cdHdr.writeUInt16LE(0, 34);                   // disk start
  cdHdr.writeUInt16LE(0, 36);                   // internal attrs
  cdHdr.writeUInt32LE(0x20, 38);                // external attrs (archive)
  cdHdr.writeUInt32LE(0, 42);                   // local header offset

  const cdSize = cdHdr.length + entryName.length;

  // End of Central Directory record (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  eocd.writeUInt16LE(0, 20);

  const zipBuf = Buffer.concat([localHdr, entryName, compressed, cdHdr, entryName, eocd]);
  fs.writeFileSync(zipOutPath, zipBuf);
  return {
    zipPath: zipOutPath,
    sizeBytes: zipBuf.length,
    sizeKb: Number((zipBuf.length / 1024).toFixed(2)),
    sha256: crypto.createHash('sha256').update(zipBuf).digest('hex'),
  };
}

function findVsInstallations() {
  const roots = [];
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const vswhere = path.join(pf86, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');

  if (fs.existsSync(vswhere)) {
    try {
      const out = execFileSync(vswhere, ['-all', '-products', '*', '-property', 'installationPath'], {
        encoding: 'utf8',
        windowsHide: true,
      });
      for (const line of out.split(/\r?\n/)) {
        const p = line.trim();
        if (p && fs.existsSync(p)) roots.push(p);
      }
    } catch {
      // Fallback to standard probe paths below
    }
  }

  for (const base of [pf, pf86]) {
    for (const year of ['2022', '2019', '2026']) {
      for (const edition of ['Enterprise', 'Professional', 'Community', 'BuildTools']) {
        const p = path.join(base, 'Microsoft Visual Studio', year, edition);
        if (fs.existsSync(p) && !roots.includes(p)) roots.push(p);
      }
    }
  }
  return roots;
}

function findMsvcToolchain() {
  const vsRoots = findVsInstallations();
  for (const vsRoot of vsRoots) {
    const msvcBase = path.join(vsRoot, 'VC', 'Tools', 'MSVC');
    if (!fs.existsSync(msvcBase)) continue;
    const versions = fs
      .readdirSync(msvcBase)
      .filter((v) => fs.statSync(path.join(msvcBase, v)).isDirectory())
      .sort()
      .reverse();

    for (const ver of versions) {
      const verDir = path.join(msvcBase, ver);
      for (const hostSub of ['Hostx64\\x86', 'Hostx86\\x86']) {
        const binDir = path.join(verDir, 'bin', hostSub);
        const cl = path.join(binDir, 'cl.exe');
        const lib = path.join(binDir, 'lib.exe');
        const link = path.join(binDir, 'link.exe');
        const cvtres = path.join(binDir, 'cvtres.exe');
        const chkstk = path.join(verDir, 'lib', 'x86', 'chkstk.obj');
        if (fs.existsSync(cl) && fs.existsSync(lib) && fs.existsSync(link) && fs.existsSync(cvtres)) {
          return {
            vsRoot,
            version: ver,
            binDir,
            cl,
            lib,
            link,
            cvtres,
            chkstk: fs.existsSync(chkstk) ? chkstk : null,
          };
        }
      }
    }
  }
  return null;
}

/**
 * Parses `win32_minimal.h` DLL sections (`// === foo.dll ===`) and extracts every
 * `__stdcall` function name and parameter count so we can generate clean unmangled
 * x86 import libraries using `cl /Zl` + `lib /NODEFAULTLIB` with zero Windows SDK.
 */
function parseWin32ImportsFromHeader(headerPath) {
  const src = fs.readFileSync(headerPath, 'utf8');
  const dllMap = new Map();
  let currentDll = null;

  for (const rawLine of src.split(/\r?\n/)) {
    const line = rawLine.trim();
    const secMatch = line.match(/^\/\/\s*===\s*([A-Za-z0-9_.-]+\.dll)\s*===$/i);
    if (secMatch) {
      currentDll = secMatch[1].toLowerCase();
      if (!dllMap.has(currentDll)) dllMap.set(currentDll, []);
      continue;
    }
    if (!currentDll) continue;
    if (line.startsWith('}')) {
      currentDll = null;
      continue;
    }
    const fnMatch = line.match(/__stdcall\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*;/);
    if (!fnMatch) continue;
    const fnName = fnMatch[1];
    const paramsRaw = fnMatch[2].trim();
    let stackBytes = 0;
    if (paramsRaw && paramsRaw !== 'void') {
      const params = paramsRaw.split(',');
      for (const p of params) {
        const pt = p.trim();
        // LARGE_INTEGER passed by value is 8 bytes on x86; all other Win32 args here are 4 bytes
        if (/^LARGE_INTEGER\b/.test(pt) && !pt.includes('*')) {
          stackBytes += 8;
        } else {
          stackBytes += 4;
        }
      }
    }
    dllMap.get(currentDll).push({ name: fnName, stackBytes });
  }
  return dllMap;
}

function buildImportLibraries(toolchain, headerPath, workDir) {
  const dllMap = parseWin32ImportsFromHeader(headerPath);
  const libPaths = [];

  for (const [dllName, funcs] of dllMap.entries()) {
    if (funcs.length === 0) continue;
    const base = dllName.replace(/\.dll$/i, '');
    const stubC = path.join(workDir, `imp_${base}.c`);
    const stubObj = path.join(workDir, `imp_${base}.obj`);
    const defFile = path.join(workDir, `imp_${base}.def`);
    const libFile = path.join(workDir, `imp_${base}.lib`);

    const cLines = ['typedef unsigned int u32;'];
    const defLines = [`LIBRARY ${dllName}`, 'EXPORTS'];

    for (const fn of funcs) {
      const nArgs = fn.stackBytes / 4;
      const argList = [];
      for (let i = 0; i < nArgs; i++) argList.push(`u32 a${i}`);
      cLines.push(`void __stdcall ${fn.name}(${argList.join(', ')}) {}`);
      defLines.push(fn.name);
    }

    fs.writeFileSync(stubC, cLines.join('\n') + '\n', 'utf8');
    fs.writeFileSync(defFile, defLines.join('\n') + '\n', 'utf8');

    execFileSync(toolchain.cl, ['/nologo', '/Zl', '/c', `/Fo:${stubObj}`, stubC], {
      cwd: workDir,
      windowsHide: true,
      stdio: 'pipe',
    });
    execFileSync(
      toolchain.lib,
      ['/nologo', '/NODEFAULTLIB', '/MACHINE:X86', `/DEF:${defFile}`, stubObj, `/OUT:${libFile}`],
      {
        cwd: workDir,
        windowsHide: true,
        stdio: 'pipe',
      }
    );
    libPaths.push(libFile);
  }
  return libPaths;
}

// ============================================================================
// Pure-Node Win32 Binary .RES Builder (RT_ICON, RT_GROUP_ICON, RT_MANIFEST, RT_VERSION)
// Eliminates any dependency on Windows SDK `rc.exe`.
// ============================================================================

function pad4(buf) {
  const rem = buf.length % 4;
  return rem === 0 ? buf : Buffer.concat([buf, Buffer.alloc(4 - rem)]);
}

function makeResEntry(typeId, nameId, langId, dataBuf) {
  const header = Buffer.alloc(32);
  header.writeUInt32LE(dataBuf.length, 0); // DataSize
  header.writeUInt32LE(32, 4);             // HeaderSize (two numeric IDs)
  header.writeUInt16LE(0xffff, 8);         // Type numeric marker
  header.writeUInt16LE(typeId, 10);        // Type ID
  header.writeUInt16LE(0xffff, 12);        // Name numeric marker
  header.writeUInt16LE(nameId, 14);        // Name ID
  header.writeUInt32LE(0, 16);             // DataVersion
  header.writeUInt16LE(0x1030, 20);        // MemoryFlags (MOVEABLE | PURE | DISCARDABLE)
  header.writeUInt16LE(langId, 22);        // LanguageId
  header.writeUInt32LE(0, 24);             // Version
  header.writeUInt32LE(0, 28);             // Characteristics
  return Buffer.concat([header, pad4(dataBuf)]);
}

function makeVersionBlock(keyStr, valueBuf, type, childrenBufs) {
  const keyBuf = Buffer.from(`${keyStr}\0`, 'utf16le');
  const valLen = type === 1 ? valueBuf.length / 2 : valueBuf.length;
  const headerAndKey = pad4(Buffer.concat([Buffer.alloc(6), keyBuf]));
  const body = pad4(valueBuf);
  const children = childrenBufs.length > 0 ? Buffer.concat(childrenBufs.map(pad4)) : Buffer.alloc(0);
  const totalLen = headerAndKey.length + body.length + children.length;

  headerAndKey.writeUInt16LE(totalLen, 0);
  headerAndKey.writeUInt16LE(valLen, 2);
  headerAndKey.writeUInt16LE(type, 4);

  return Buffer.concat([headerAndKey, body, children]);
}

function buildVsVersionInfoBuf() {
  // VS_FIXEDFILEINFO (52 bytes) — v2.1.0.0
  const ffi = Buffer.alloc(52);
  ffi.writeUInt32LE(0xfeef04bd, 0);  // dwSignature
  ffi.writeUInt32LE(0x00010000, 4);  // dwStrucVersion
  ffi.writeUInt32LE(0x00020001, 8);  // dwFileVersionMS (2.1)
  ffi.writeUInt32LE(0x00000000, 12); // dwFileVersionLS (0.0)
  ffi.writeUInt32LE(0x00020001, 16); // dwProductVersionMS (2.1)
  ffi.writeUInt32LE(0x00000000, 20); // dwProductVersionLS (0.0)
  ffi.writeUInt32LE(0x0000003f, 24); // dwFileFlagsMask
  ffi.writeUInt32LE(0x00000000, 28); // dwFileFlags
  ffi.writeUInt32LE(0x00040004, 32); // dwFileOS (VOS_NT_WINDOWS32)
  ffi.writeUInt32LE(0x00000001, 36); // dwFileType (VFT_APP)
  ffi.writeUInt32LE(0x00000000, 40); // dwFileSubtype

  const strings = [
    ['CompanyName', 'Labryo Clinical LIMS'],
    ['FileDescription', 'Labryo LIMS Smart Installer (Native Win32 x86 — Windows 7-11)'],
    ['FileVersion', '2.1.0.0'],
    ['InternalName', 'Labryo-LIMS-Smart-Installer.exe'],
    ['LegalCopyright', 'Copyright (c) Labryo Clinical LIMS'],
    ['OriginalFilename', 'Labryo-LIMS-Smart-Installer.exe'],
    ['ProductName', 'Labryo LIMS Smart Installer'],
    ['ProductVersion', '2.1.0.0'],
  ];

  const stringEntries = strings.map(([k, v]) =>
    makeVersionBlock(k, Buffer.from(`${v}\0`, 'utf16le'), 1, [])
  );
  const stringTable = makeVersionBlock('040904b0', Buffer.alloc(0), 1, stringEntries);
  const stringFileInfo = makeVersionBlock('StringFileInfo', Buffer.alloc(0), 1, [stringTable]);

  const transVal = Buffer.alloc(4);
  transVal.writeUInt16LE(0x0409, 0);
  transVal.writeUInt16LE(0x04b0, 2);
  const varEntry = makeVersionBlock('Translation', transVal, 0, []);
  const varFileInfo = makeVersionBlock('VarFileInfo', Buffer.alloc(0), 1, [varEntry]);

  return makeVersionBlock('VS_VERSION_INFO', ffi, 0, [stringFileInfo, varFileInfo]);
}

function buildWin32ResourceFile(resOutPath, manifestPath, iconPath) {
  const parts = [];
  // Empty 32-byte Win32 RES file prefix header
  parts.push(makeResEntry(0, 0, 0, Buffer.alloc(0)));

  // 1. RT_MANIFEST (24), ID 1
  const manifestBuf = fs.readFileSync(manifestPath);
  parts.push(makeResEntry(24, 1, 0x0409, manifestBuf));

  // 2. RT_VERSION (16), ID 1
  parts.push(makeResEntry(16, 1, 0x0409, buildVsVersionInfoBuf()));

  // 3. RT_ICON (3) + RT_GROUP_ICON (14), ID 1
  if (iconPath && fs.existsSync(iconPath)) {
    const ico = fs.readFileSync(iconPath);
    if (ico.length >= 6 && ico.readUInt16LE(0) === 0 && ico.readUInt16LE(2) === 1) {
      const count = ico.readUInt16LE(4);
      const grpParts = [Buffer.alloc(6)];
      grpParts[0].writeUInt16LE(0, 0);
      grpParts[0].writeUInt16LE(1, 2);
      grpParts[0].writeUInt16LE(count, 4);

      for (let i = 0; i < count; i++) {
        const off = 6 + i * 16;
        if (off + 16 > ico.length) break;
        const bytesInRes = ico.readUInt32LE(off + 8);
        const imageOffset = ico.readUInt32LE(off + 12);
        if (imageOffset + bytesInRes > ico.length) continue;

        const iconId = i + 1;
        const imgBuf = ico.subarray(imageOffset, imageOffset + bytesInRes);
        parts.push(makeResEntry(3, iconId, 0x0409, imgBuf));

        // GRPICONDIRENTRY is 14 bytes (first 12 bytes identical to ICONDIRENTRY + 2-byte nID)
        const grpEntry = Buffer.alloc(14);
        ico.copy(grpEntry, 0, off, off + 12);
        grpEntry.writeUInt16LE(iconId, 12);
        grpParts.push(grpEntry);
      }
      parts.push(makeResEntry(14, 1, 0x0409, Buffer.concat(grpParts)));
    }
  }

  fs.writeFileSync(resOutPath, Buffer.concat(parts));
}

/**
 * Pure-JS PE32 Zero-Dependency Auditor:
 * Mechanically verifies that the compiled binary:
 *  - Is valid PE32 x86 (Machine 0x014C) with WINDOWS_GUI subsystem (Win7 compatible <= 6.1)
 *  - Has ZERO .NET CLR header (`DataDirectory[14]` == 0)
 *  - Imports ONLY Win7-universal system DLLs (ZERO mscoree, vcruntime, msvcp, ucrtbase, api-ms-win-*)
 */
function auditPeZeroDependencies(exePath) {
  const buf = fs.readFileSync(exePath);
  if (buf.length < 0x100 || buf.toString('ascii', 0, 2) !== 'MZ') {
    throw new Error('PE audit failed: missing MZ header.');
  }
  const peOff = buf.readUInt32LE(0x3c);
  if (buf.toString('ascii', peOff, peOff + 4) !== 'PE\0\0') {
    throw new Error('PE audit failed: missing PE signature.');
  }
  const machine = buf.readUInt16LE(peOff + 4);
  if (machine !== 0x014c) {
    throw new Error(`PE audit failed: expected x86 machine 0x014c, got 0x${machine.toString(16)}`);
  }
  const numSections = buf.readUInt16LE(peOff + 6);
  const optHeaderSize = buf.readUInt16LE(peOff + 20);
  const optOff = peOff + 24;
  const optMagic = buf.readUInt16LE(optOff);
  if (optMagic !== 0x010b) {
    throw new Error(`PE audit failed: expected PE32 optional header 0x010b, got 0x${optMagic.toString(16)}`);
  }

  const majorOsVer = buf.readUInt16LE(optOff + 40);
  const minorOsVer = buf.readUInt16LE(optOff + 42);
  const majorSubVer = buf.readUInt16LE(optOff + 48);
  const minorSubVer = buf.readUInt16LE(optOff + 50);
  const subsystem = buf.readUInt16LE(optOff + 68);
  const numRvaAndSizes = buf.readUInt32LE(optOff + 92);
  const dataDirOff = optOff + 96;

  if (subsystem !== 2) {
    throw new Error(`PE audit failed: expected WINDOWS_GUI subsystem (2), got ${subsystem}`);
  }
  if (majorSubVer > 6 || (majorSubVer === 6 && minorSubVer > 1)) {
    throw new Error(`PE audit failed: subsystem version ${majorSubVer}.${minorSubVer} exceeds Windows 7 (6.1)`);
  }

  // CLR Runtime Header = DataDirectory[14]
  let clrRva = 0;
  let clrSize = 0;
  if (numRvaAndSizes > 14) {
    clrRva = buf.readUInt32LE(dataDirOff + 14 * 8);
    clrSize = buf.readUInt32LE(dataDirOff + 14 * 8 + 4);
  }
  if (clrRva !== 0 || clrSize !== 0) {
    throw new Error(`PE audit failed: binary still contains a .NET CLR header (RVA=${clrRva}, Size=${clrSize})`);
  }

  // Section table for RVA -> File Offset translation
  const secOff = optOff + optHeaderSize;
  const sections = [];
  for (let i = 0; i < numSections; i++) {
    const s = secOff + i * 40;
    sections.push({
      vSize: buf.readUInt32LE(s + 8),
      vAddr: buf.readUInt32LE(s + 12),
      rawSize: buf.readUInt32LE(s + 16),
      rawPtr: buf.readUInt32LE(s + 20),
    });
  }
  function rvaToOff(rva) {
    for (const s of sections) {
      const span = Math.max(s.vSize, s.rawSize);
      if (rva >= s.vAddr && rva < s.vAddr + span) {
        return s.rawPtr + (rva - s.vAddr);
      }
    }
    return -1;
  }

  // Import Directory = DataDirectory[1]
  const impRva = buf.readUInt32LE(dataDirOff + 1 * 8);
  const impOff = impRva ? rvaToOff(impRva) : -1;
  const importedDlls = [];
  if (impOff >= 0) {
    for (let pos = impOff; pos + 20 <= buf.length; pos += 20) {
      const nameRva = buf.readUInt32LE(pos + 12);
      const firstThunk = buf.readUInt32LE(pos + 16);
      if (nameRva === 0 && firstThunk === 0) break;
      const nameOff = rvaToOff(nameRva);
      if (nameOff < 0) continue;
      let end = nameOff;
      while (end < buf.length && buf[end] !== 0) end++;
      const dllName = buf.toString('ascii', nameOff, end).toLowerCase();
      importedDlls.push(dllName);
    }
  }

  const disallowed = importedDlls.filter((d) => !ALLOWED_WIN7_SYSTEM_DLLS.has(d));
  if (disallowed.length > 0) {
    throw new Error(
      `PE audit failed: disallowed non-Win7/runtime DLL imports detected: ${disallowed.join(', ')}`
    );
  }

  return {
    machine: 'x86',
    subsystem: `WINDOWS_GUI ${majorSubVer}.${minorSubVer}`,
    osVersion: `${majorOsVer}.${minorOsVer}`,
    hasDotNetClr: false,
    importedDlls,
  };
}

const DEFAULT_FALLBACK_BROWSER_URLS = {
  modern: 'https://github.com/hasden1999/lab-releases/releases/latest',
  win7x64: 'https://github.com/hasden1999/lab-releases/releases/download/v2.5.4/Labryo.LIMS.Win7x64.Setup.2.5.4.exe',
  legacy: 'https://github.com/hasden1999/lab-releases/releases/download/v2.4.6/Labryo.LIMS.Universal.Setup.2.4.6.exe',
};

function sanitizeTrustedGithubReleaseUrl(candidate, fallback) {
  if (typeof candidate !== 'string') return fallback;
  const trimmed = candidate.trim();
  if (
    trimmed.startsWith('https://github.com/hasden1999/lab-releases/releases/') &&
    !/["\\\r\n\t\s]/.test(trimmed)
  ) {
    return trimmed;
  }
  return fallback;
}

function generateFallbackUrlsHeader(workDir, manifestPath = path.join(DEFAULT_OUT_DIR, 'latest.json')) {
  const urls = { ...DEFAULT_FALLBACK_BROWSER_URLS };
  if (manifestPath && fs.existsSync(manifestPath)) {
    try {
      const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      urls.modern = sanitizeTrustedGithubReleaseUrl(
        (m.modern && (m.modern.url || m.modern.downloadUrl)) || m.downloadUrl,
        urls.modern
      );
      urls.win7x64 = sanitizeTrustedGithubReleaseUrl(
        m.win7x64 && (m.win7x64.url || m.win7x64.downloadUrl),
        urls.win7x64
      );
      urls.legacy = sanitizeTrustedGithubReleaseUrl(
        m.legacy && (m.legacy.url || m.legacy.downloadUrl),
        urls.legacy
      );
    } catch {
      // Keep hardcoded safe defaults if latest.json cannot be parsed
    }
  }
  const headerOut = path.join(workDir, 'fallback_urls.h');
  const content = [
    '#pragma once',
    `#define LABRYO_FALLBACK_URL_MODERN  L"${urls.modern}"`,
    `#define LABRYO_FALLBACK_URL_WIN7X64 L"${urls.win7x64}"`,
    `#define LABRYO_FALLBACK_URL_LEGACY  L"${urls.legacy}"`,
    '',
  ].join('\n');
  fs.writeFileSync(headerOut, content, 'utf8');
  return urls;
}

function buildSmartInstaller(options = {}) {
  const outExe = options.outExe ? path.resolve(options.outExe) : DEFAULT_OUT_EXE;
  const outDir = path.dirname(outExe);
  const toolchain = findMsvcToolchain();

  if (!toolchain) {
    throw new Error(
      'لم يتم العثور على مترجم MSVC C++ (cl.exe / link.exe) من Visual Studio 2022/2019 لبناء المثبّت الذكي الأصلي.'
    );
  }
  if (!fs.existsSync(SOURCE_FILE)) {
    throw new Error(`ملف المصدر غير موجود: ${SOURCE_FILE}`);
  }
  if (!fs.existsSync(HEADER_FILE)) {
    throw new Error(`ملف الترويسة غير موجود: ${HEADER_FILE}`);
  }
  if (!fs.existsSync(MANIFEST_FILE)) {
    throw new Error(`ملف المانيفست غير موجود: ${MANIFEST_FILE}`);
  }

  fs.mkdirSync(outDir, { recursive: true });
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-smart-build-'));

  try {
    // 1. Build clean unmangled x86 import libs for the 8 Win7-universal system DLLs
    const importLibs = buildImportLibraries(toolchain, HEADER_FILE, workDir);

    // 2. Build Win32 .res resource file (icon + manifest + version info) -> .res.obj
    const resFile = path.join(workDir, 'smart_installer.res');
    const resObj = path.join(workDir, 'smart_installer_res.obj');
    buildWin32ResourceFile(resFile, MANIFEST_FILE, ICON_FILE);
    execFileSync(toolchain.cvtres, ['/nologo', '/MACHINE:X86', `/OUT:${resObj}`, resFile], {
      cwd: workDir,
      windowsHide: true,
      stdio: 'pipe',
    });

    // 2b. Generate trusted compile-time fallback download URLs for browser fallback on legacy Win7
    generateFallbackUrlsHeader(workDir, options.manifestPath);

    // 3. Compile native Win32 x86 C++ source (zero CRT, zero exceptions, zero RTTI, zero .NET)
    const mainObj = path.join(workDir, 'LabryoSmartInstaller.obj');
    const compileStdout = execFileSync(
      toolchain.cl,
      [
        '/nologo',
        '/O1',
        '/Os',
        '/GS-',
        '/EHs-c-',
        '/GR-',
        '/Zl',
        '/W3',
        '/utf-8',
        '/DUNICODE',
        '/D_UNICODE',
        '/DLABRYO_USE_GENERATED_FALLBACK_URLS',
        `/I${workDir}`,
        `/I${SMART_DIR}`,
        '/c',
        `/Fo:${mainObj}`,
        SOURCE_FILE,
      ],
      {
        cwd: workDir,
        encoding: 'utf8',
        windowsHide: true,
      }
    );

    // 4. Link zero-dependency Win32 x86 PE executable (Subsystem 6.0 -> Win7/8/8.1/10/11)
    const linkArgs = [
      '/nologo',
      '/NODEFAULTLIB',
      '/SUBSYSTEM:WINDOWS,6.0',
      '/OSVERSION:6.0',
      '/MACHINE:X86',
      '/ENTRY:wWinMainCRTStartup',
      '/OPT:REF',
      '/OPT:ICF',
      '/DYNAMICBASE',
      '/NXCOMPAT',
      `/OUT:${outExe}`,
      mainObj,
      resObj,
      ...importLibs,
    ];
    if (toolchain.chkstk) {
      linkArgs.push(toolchain.chkstk);
    }

    const linkStdout = execFileSync(toolchain.link, linkArgs, {
      cwd: workDir,
      encoding: 'utf8',
      windowsHide: true,
    });

    if (!fs.existsSync(outExe)) {
      throw new Error(`فشل توليد الملف التنفيذي المتوقع: ${outExe}`);
    }

    // 5. Mechanically verify ZERO .NET and ZERO external CRT/VC++ DLL imports!
    const peAudit = auditPeZeroDependencies(outExe);

    const stats = fs.statSync(outExe);
    const sha256 = computeFileSha256(outExe);
    const sha256File = `${outExe}.sha256`;
    fs.writeFileSync(sha256File, `${sha256}\n`, 'utf8');

    const zipOutPath = outExe.replace(/\.exe$/i, '.zip');
    const zipInfo = createSingleFileZip(outExe, zipOutPath);

    return {
      compilerPath: toolchain.cl,
      msvcVersion: toolchain.version,
      outExe,
      sha256File,
      zipPath: zipInfo.zipPath,
      zipSizeBytes: zipInfo.sizeBytes,
      zipSizeKb: zipInfo.sizeKb,
      zipSha256: zipInfo.sha256,
      sizeBytes: stats.size,
      sizeKb: Number((stats.size / 1024).toFixed(2)),
      sha256,
      peAudit,
      compilerOutput: [compileStdout, linkStdout].map((s) => (s || '').trim()).filter(Boolean).join('\n'),
    };
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup failures
    }
  }
}

function main() {
  console.log('==============================================================');
  console.log('  [SMART-INSTALLER] بناء المثبّت الذكي الأصلي (Win32 x86 — Zero .NET)');
  console.log('==============================================================');

  const outArg = process.argv.find((a) => a.startsWith('--out='));
  const customOut = outArg ? outArg.slice('--out='.length) : undefined;

  const res = buildSmartInstaller({ outExe: customOut });

  if (res.compilerOutput) {
    console.log(res.compilerOutput);
  }
  console.log(`✅ المترجم المستخدم: ${res.compilerPath} (MSVC ${res.msvcVersion})`);
  console.log(`✅ الملف الناتج:    ${res.outExe}`);
  console.log(`✅ الحجم النهائي:   ${res.sizeKb} KB (${res.sizeBytes.toLocaleString('en-US')} bytes)`);
  console.log(`✅ فحص PE:          ${res.peAudit.machine} | ${res.peAudit.subsystem} | .NET CLR: لا يوجد`);
  console.log(`✅ المكتبات فقط:    ${res.peAudit.importedDlls.join(', ')}`);
  console.log(`✅ بصمة SHA-256:    ${res.sha256}`);
  console.log(`✅ ملف البصمة:      ${res.sha256File}`);
  console.log(`✅ نسخة واتساب ZIP: ${res.zipPath} (${res.zipSizeKb} KB)`);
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
  HEADER_FILE,
  MANIFEST_FILE,
  ICON_FILE,
  DEFAULT_OUT_EXE,
  ALLOWED_WIN7_SYSTEM_DLLS,
  findMsvcToolchain,
  auditPeZeroDependencies,
  createSingleFileZip,
  computeFileSha256,
  buildSmartInstaller,
};
