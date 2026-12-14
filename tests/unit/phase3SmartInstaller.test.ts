/**
 * Phase 3 Unit & Integration Tests:
 *  - Native Windows Smart Bootstrapper (`apps/desktop/dist/Labryo-LIMS-Smart-Installer.exe`, < 500 KB)
 *  - Real `--inspect-json` host detection (RtlGetVersion, arch, RAM, disk, UTF-8 Arabic labels, TLS 1.2)
 *  - Real `--test-decision` across all 5+ OS/Arch matrix cases (Win11 x64, Win10 x64, Win10 x86, Win7 x64, Win7 x86, Win8.1 x64)
 *  - Real Offline USB auto-detection (highest semver modern vs Universal legacy + valid/tampered `.sha256` sidecar)
 *  - Real Local Loopback HTTP Server download & SHA-256 verification (accepts valid hash for modern & legacy; rejects & deletes tampered payload)
 *  - `tools/deploy/publish_desktop_release.js` dual-channel `latest.json` preservation (`--modern-only`, `--legacy-only`, overrides, `node --check`)
 *
 * Run with: npx tsx tests/unit/phase3SmartInstaller.test.ts
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '..', '..');
const SMART_EXE = path.join(ROOT, 'apps', 'desktop', 'dist', 'Labryo-LIMS-Smart-Installer.exe');
const SMART_SHA_FILE = `${SMART_EXE}.sha256`;
const BUILD_SCRIPT = path.join(ROOT, 'tools', 'smart-installer', 'build-smart-installer.js');
const PUBLISH_SCRIPT = path.join(ROOT, 'tools', 'deploy', 'publish_desktop_release.js');

function sha256Hex(content: Buffer | string): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function runSmartInstaller(args: string[]): { status: number; stdout: string; stderr: string; json: any } {
  const res = spawnSync(SMART_EXE, args, {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 20000,
  });
  if (res.error) {
    throw res.error;
  }
  const stdout = (res.stdout || '').trim();
  const stderr = (res.stderr || '').trim();
  let json: any = null;
  if (stdout) {
    try {
      json = JSON.parse(stdout);
    } catch (err) {
      throw new Error(`Invalid JSON from Smart Installer (${args.join(' ')}):\nSTDOUT: ${stdout}\nSTDERR: ${stderr}\nERR: ${err}`);
    }
  }
  return { status: res.status ?? -1, stdout, stderr, json };
}

function runSmartInstallerAsync(args: string[]): Promise<{ status: number; stdout: string; stderr: string; json: any }> {
  return new Promise((resolve, reject) => {
    const child = spawn(SMART_EXE, args, {
      cwd: ROOT,
      windowsHide: true,
    });
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      reject(new Error(`Smart Installer timed out after 20s (${args.join(' ')})`));
    }, 20000);

    child.stdout.on('data', (c) => outChunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    child.stderr.on('data', (c) => errChunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const stdout = Buffer.concat(outChunks).toString('utf8').trim();
      const stderr = Buffer.concat(errChunks).toString('utf8').trim();
      let json: any = null;
      if (stdout) {
        try {
          json = JSON.parse(stdout);
        } catch (err) {
          reject(new Error(`Invalid JSON from Smart Installer (${args.join(' ')}):\nSTDOUT: ${stdout}\nSTDERR: ${stderr}\nERR: ${err}`));
          return;
        }
      }
      resolve({ status: code ?? -1, stdout, stderr, json });
    });
  });
}

function ensureBuiltOnWindows(): void {
  if (process.platform !== 'win32') return;
  if (!fs.existsSync(SMART_EXE)) {
    console.log('   (Smart Installer binary not yet built; compiling via build-smart-installer.js...)');
    const builder = require('../../tools/smart-installer/build-smart-installer.js');
    builder.buildSmartInstaller();
  }
}

function testSyntaxChecks(): void {
  console.log('▶ [1/6] Checking JS syntax via `node --check`...');
  execFileSync(process.execPath, ['--check', BUILD_SCRIPT], { cwd: ROOT, stdio: 'pipe' });
  execFileSync(process.execPath, ['--check', PUBLISH_SCRIPT], { cwd: ROOT, stdio: 'pipe' });
  console.log('   ✓ build-smart-installer.js and publish_desktop_release.js passed `node --check`');
}

function testCompiledBinaryArtifact(): void {
  console.log('▶ [2/6] Verifying compiled Labryo-LIMS-Smart-Installer.exe artifact, size (<500 KB) & SHA-256...');
  assert.ok(fs.existsSync(SMART_EXE), `Compiled executable missing: ${SMART_EXE}`);
  assert.ok(fs.existsSync(SMART_SHA_FILE), `SHA-256 sidecar missing: ${SMART_SHA_FILE}`);

  const stats = fs.statSync(SMART_EXE);
  const sizeKb = stats.size / 1024;
  assert.ok(stats.size > 10 * 1024, `Unexpectedly tiny executable: ${stats.size} bytes`);
  assert.ok(stats.size < 2 * 1024 * 1024, `Executable must be < 2 MB (got ${sizeKb.toFixed(2)} KB)`);
  assert.ok(stats.size < 500 * 1024, `Executable expected to be < 500 KB (got ${sizeKb.toFixed(2)} KB)`);

  // Verify PE header starts with "MZ"
  const head = Buffer.alloc(2);
  const fd = fs.openSync(SMART_EXE, 'r');
  try {
    fs.readSync(fd, head, 0, 2, 0);
  } finally {
    fs.closeSync(fd);
  }
  assert.equal(head.toString('ascii'), 'MZ', 'Output binary must be a valid Windows PE executable (MZ header)');

  const actualSha = sha256Hex(fs.readFileSync(SMART_EXE));
  const recordedSha = fs.readFileSync(SMART_SHA_FILE, 'utf8').trim().toLowerCase();
  assert.match(actualSha, /^[0-9a-f]{64}$/);
  assert.equal(recordedSha, actualSha, '.sha256 sidecar must match actual compiled executable SHA-256');

  // Verify Zero-.NET & Zero-CRT/VC++ runtime imports (works on fresh Windows 7-11 32/64-bit)
  const builder = require('../../tools/smart-installer/build-smart-installer.js');
  const peAudit = builder.auditPeZeroDependencies(SMART_EXE);
  assert.equal(peAudit.machine, 'x86', 'Smart Installer must be 32-bit x86 so it runs on both 32-bit and 64-bit Windows');
  assert.equal(peAudit.hasDotNetClr, false, 'Smart Installer must NEVER depend on .NET Framework CLR');
  assert.ok(
    peAudit.importedDlls.length > 0 &&
      !peAudit.importedDlls.some((d: string) => /mscoree|vcruntime|msvcp|msvcr|ucrtbase|api-ms-win/i.test(d)),
    `Smart Installer must import ONLY Win7-universal OS DLLs (got: ${peAudit.importedDlls.join(', ')})`
  );

  // Verify WhatsApp-safe ZIP package (`Labryo-LIMS-Smart-Installer.zip`) opens natively via Windows .NET ZipFile
  // (inspected in-memory so GitHub Runner 8.3 temp paths & Defender real-time scans on %TEMP% cannot interfere).
  const smartZip = SMART_EXE.replace(/\.exe$/i, '.zip');
  assert.ok(fs.existsSync(smartZip), `Smart Installer ZIP archive missing: ${smartZip}`);
  const zipHead = fs.readFileSync(smartZip).subarray(0, 4);
  assert.equal(zipHead.toString('hex'), '504b0304', 'ZIP archive must start with valid PKZIP signature');
  const expectedEntryName = path.basename(SMART_EXE);
  const zipInspectScript = [
    'Add-Type -AssemblyName System.IO.Compression.FileSystem;',
    `$z = [System.IO.Compression.ZipFile]::OpenRead($env:LABRYO_SMART_ZIP);`,
    'try {',
    '  $e = $z.GetEntry($env:LABRYO_SMART_ENTRY);',
    '  if ($null -eq $e) { Write-Output "MISSING"; exit 0 }',
    '  $s = $e.Open();',
    '  try {',
    '    $sha = [System.Security.Cryptography.SHA256]::Create();',
    '    $hash = ($sha.ComputeHash($s) | ForEach-Object { $_.ToString("x2") }) -join "";',
    '    Write-Output "OK:$($e.FullName):$hash";',
    '  } finally { $s.Dispose() }',
    '} finally { $z.Dispose() }',
  ].join(' ');
  const zipOut = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-Command', zipInspectScript],
    {
      cwd: ROOT,
      env: { ...process.env, LABRYO_SMART_ZIP: smartZip, LABRYO_SMART_ENTRY: expectedEntryName },
      encoding: 'utf8',
      windowsHide: true,
    }
  ).trim();
  assert.ok(
    zipOut.startsWith(`OK:${expectedEntryName}:`),
    `ZIP archive must contain ${expectedEntryName} at root (got: ${zipOut})`
  );
  const extractedSha = zipOut.slice(`OK:${expectedEntryName}:`.length).trim().toLowerCase();
  assert.equal(extractedSha, actualSha, 'Extracted ZIP exe SHA-256 must match source byte-for-byte');

  console.log(
    `   ✓ Verified zero-dependency native PE binary: ${sizeKb.toFixed(2)} KB (${stats.size} bytes), ` +
      `${peAudit.machine}, .NET=none, DLLs=[${peAudit.importedDlls.join(',')}], ZIP=${(fs.statSync(smartZip).size / 1024).toFixed(2)} KB, SHA-256=${actualSha.slice(0, 16)}...`
  );
}

function testHostInspectJson(): void {
  console.log('▶ [3/6] Executing real `Labryo-LIMS-Smart-Installer.exe --inspect-json` on current Windows host...');
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-smart-inspect-'));
  try {
    const res = runSmartInstaller(['--inspect-json', `--usb-dir=${emptyDir}`]);
    assert.equal(res.status, 0, `--inspect-json must exit 0 (got ${res.status})`);
    assert.ok(res.json, '--inspect-json must emit valid JSON');

    const info = res.json;
    assert.equal(info.simulated, false);
    assert.ok(typeof info.osMajor === 'number' && info.osMajor >= 6, `Unexpected osMajor: ${info.osMajor}`);
    assert.ok(typeof info.osBuild === 'number' && info.osBuild > 0, `Unexpected osBuild: ${info.osBuild}`);

    const hostIs64 = os.arch() === 'x64' || Boolean(process.env.PROCESSOR_ARCHITEW6432);
    assert.equal(info.is64BitOS, hostIs64, `is64BitOS (${info.is64BitOS}) must match current Windows host (${hostIs64})`);
    assert.equal(info.arch, hostIs64 ? '64-bit' : '32-bit');

    const expectedChannel = info.osMajor >= 10 && hostIs64 ? 'modern' : hostIs64 ? 'win7x64' : 'legacy';
    assert.equal(info.channel, expectedChannel);
    assert.equal(
      info.editionLabel,
      expectedChannel === 'modern'
        ? 'النسخة الحديثة السريعة'
        : expectedChannel === 'win7x64'
          ? 'النسخة الحديثة لويندوز 7/8 (64-bit)'
          : 'النسخة المتوافقة للأجهزة القديمة',
      'Arabic editionLabel must be encoded cleanly in UTF-8'
    );
    assert.ok(info.totalRamBytes > 0 && info.totalRamGb > 0, 'Total RAM must be detected via GlobalMemoryStatusEx');
    assert.ok(info.freeDiskBytes > 0 && info.freeDiskGb >= 0, 'Free disk space on system drive must be detected');
    assert.equal(info.mode, 'online', 'Empty USB dir must select online mode');
    assert.equal(info.offlineFile, null);
    assert.equal(info.tls12Enabled, true, 'TLS 1.2 must be enabled explicitly');

    console.log(
      `   ✓ Host detected: ${info.osName} (${info.arch}), RAM=${info.totalRamGb} GB, Free=${info.freeDiskGb} GB -> channel=${info.channel}`
    );
  } finally {
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }
}

function testOsMatrixAndOfflineUsbDetection(): void {
  console.log('▶ [4/6] Testing all 5 OS/arch matrix cases + Offline USB auto-detection & sidecar SHA-256...');
  const emptyUsb = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-usb-empty-'));
  const populatedUsb = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-usb-full-'));

  try {
    // 4a. 6 OS/Arch Matrix Cases (3-Channel Routing: Win10/11 x64 -> modern, Win7/8.1 x64 -> win7x64, any 32-bit -> legacy)
    const matrix = [
      { label: 'Win11 x64', major: 10, minor: 0, build: 22631, is64: true, expectChannel: 'modern', expectOs: 'Windows 11' },
      { label: 'Win10 x64', major: 10, minor: 0, build: 19045, is64: true, expectChannel: 'modern', expectOs: 'Windows 10' },
      { label: 'Win10 x86', major: 10, minor: 0, build: 19045, is64: false, expectChannel: 'legacy', expectOs: 'Windows 10' },
      { label: 'Win7 x64', major: 6, minor: 1, build: 7601, is64: true, expectChannel: 'win7x64', expectOs: 'Windows 7' },
      { label: 'Win7 x86', major: 6, minor: 1, build: 7601, is64: false, expectChannel: 'legacy', expectOs: 'Windows 7' },
      { label: 'Win8.1 x64', major: 6, minor: 3, build: 9600, is64: true, expectChannel: 'win7x64', expectOs: 'Windows 8.1' },
    ];

    for (const c of matrix) {
      const res = runSmartInstaller([
        '--test-decision',
        `--os-major=${c.major}`,
        `--os-minor=${c.minor}`,
        `--os-build=${c.build}`,
        `--is64=${c.is64}`,
        `--usb-dir=${emptyUsb}`,
      ]);
      assert.equal(res.status, 0, `${c.label} must exit 0`);
      assert.equal(res.json.simulated, true);
      assert.equal(res.json.channel, c.expectChannel, `${c.label} must select ${c.expectChannel}`);
      assert.equal(res.json.arch, c.is64 ? '64-bit' : '32-bit');
      assert.ok(res.json.osName.includes(c.expectOs), `${c.label} osName expected "${c.expectOs}", got "${res.json.osName}"`);
      assert.equal(res.json.mode, 'online');
      assert.equal(res.json.offlineFile, null);
      assert.equal(typeof res.json.browserFallbackUrl, 'string', `${c.label} must expose browserFallbackUrl`);
      assert.ok(
        res.json.browserFallbackUrl.startsWith('https://github.com/hasden1999/lab-releases/releases/'),
        `${c.label} browserFallbackUrl must be a trusted HTTPS GitHub Releases URL (got ${res.json.browserFallbackUrl})`
      );
      if (c.expectChannel === 'win7x64') {
        assert.ok(res.json.browserFallbackUrl.includes('Win7x64'), `${c.label} fallback URL must target Win7x64 installer`);
      } else if (c.expectChannel === 'legacy') {
        assert.ok(res.json.browserFallbackUrl.includes('Universal'), `${c.label} fallback URL must target Universal legacy installer`);
      }
    }

    // 4b. Offline USB directory with modern, Win7x64, and Universal legacy setups + smart installer itself
    const modernOld = path.join(populatedUsb, 'Labryo.LIMS.Setup.2.4.5.exe');
    const modernNew = path.join(populatedUsb, 'Labryo.LIMS.Setup.2.5.0.exe');
    const win7x64New = path.join(populatedUsb, 'Labryo.LIMS.Win7x64.Setup.2.5.4.exe');
    const legacyUni = path.join(populatedUsb, 'Labryo_LIMS_v2_Universal_All_Windows_32-64bit_Setup.exe');
    const selfCopy = path.join(populatedUsb, 'Labryo-LIMS-Smart-Installer.exe');

    const modernBytes = Buffer.from('MOCK-MODERN-SETUP-2.5.0-BINARY-CONTENT');
    const win7x64Bytes = Buffer.from('MOCK-WIN7X64-SETUP-2.5.4-BINARY-CONTENT');
    const legacyBytes = Buffer.from('MOCK-UNIVERSAL-LEGACY-SETUP-2.4.6-BINARY-CONTENT');

    fs.writeFileSync(modernOld, 'MOCK-MODERN-OLD-2.4.5');
    fs.writeFileSync(modernNew, modernBytes);
    fs.writeFileSync(`${modernNew}.sha256`, `${sha256Hex(modernBytes)}  Labryo.LIMS.Setup.2.5.0.exe\n`);
    fs.writeFileSync(win7x64New, win7x64Bytes);
    fs.writeFileSync(`${win7x64New}.sha256`, `${sha256Hex(win7x64Bytes)}  Labryo.LIMS.Win7x64.Setup.2.5.4.exe\n`);
    fs.writeFileSync(legacyUni, legacyBytes);
    fs.writeFileSync(`${legacyUni}.sha256`, `${sha256Hex(legacyBytes)}\n`);
    fs.writeFileSync(selfCopy, 'MOCK-SELF');

    // Modern profile -> picks highest semver Labryo.LIMS.Setup.2.5.0.exe (NEVER picks Win7x64 even with higher version 2.5.4!)
    const usbModern = runSmartInstaller([
      '--test-decision',
      '--os-major=10',
      '--os-minor=0',
      '--os-build=22631',
      '--is64=true',
      `--usb-dir=${populatedUsb}`,
      '--verify-offline',
    ]);
    assert.equal(usbModern.status, 0);
    assert.equal(usbModern.json.channel, 'modern');
    assert.equal(usbModern.json.mode, 'offline');
    assert.equal(usbModern.json.modeLabel, 'أوفلاين USB');
    assert.equal(usbModern.json.offlineFileName, 'Labryo.LIMS.Setup.2.5.0.exe');
    assert.equal(usbModern.json.offlineHashVerified, true);

    // Win7 x64 profile -> picks Labryo.LIMS.Win7x64.Setup.2.5.4.exe & verifies .sha256
    const usbWin7x64 = runSmartInstaller([
      '--test-decision',
      '--os-major=6',
      '--os-minor=1',
      '--os-build=7601',
      '--is64=true',
      `--usb-dir=${populatedUsb}`,
      '--verify-offline',
    ]);
    assert.equal(usbWin7x64.status, 0);
    assert.equal(usbWin7x64.json.channel, 'win7x64');
    assert.equal(usbWin7x64.json.mode, 'offline');
    assert.equal(usbWin7x64.json.offlineFileName, 'Labryo.LIMS.Win7x64.Setup.2.5.4.exe');
    assert.equal(usbWin7x64.json.offlineHashVerified, true);

    // Legacy profile -> picks Universal setup & verifies .sha256
    const usbLegacy = runSmartInstaller([
      '--test-decision',
      '--os-major=6',
      '--os-minor=1',
      '--os-build=7601',
      '--is64=false',
      `--usb-dir=${populatedUsb}`,
      '--verify-offline',
    ]);
    assert.equal(usbLegacy.status, 0);
    assert.equal(usbLegacy.json.channel, 'legacy');
    assert.equal(usbLegacy.json.mode, 'offline');
    assert.equal(usbLegacy.json.offlineFileName, 'Labryo_LIMS_v2_Universal_All_Windows_32-64bit_Setup.exe');
    assert.equal(usbLegacy.json.offlineHashVerified, true);

    // Tampered offline .sha256 sidecar -> rejected with exit code 2!
    fs.writeFileSync(`${modernNew}.sha256`, 'f'.repeat(64));
    const usbTampered = runSmartInstaller([
      '--test-decision',
      '--os-major=10',
      '--os-minor=0',
      '--is64=true',
      `--usb-dir=${populatedUsb}`,
      '--verify-offline',
    ]);
    assert.equal(usbTampered.status, 2, 'Tampered offline .sha256 must block execution with exit 2');
    assert.equal(usbTampered.json.offlineHashVerified, false);
    assert.ok(String(usbTampered.json.offlineHashError || '').includes('SHA-256'));

    // 4c. Thin Client installer (`Labryo.LIMS.Client.Setup.*.exe`) MUST NEVER be selected as a Host Server installer!
    const clientOnlyUsb = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-usb-client-only-'));
    try {
      fs.writeFileSync(path.join(clientOnlyUsb, 'Labryo.LIMS.Client.Setup.2.9.9.exe'), 'MOCK-THIN-CLIENT-INSTALLER');
      for (const ch of [
        { major: 10, minor: 0, is64: true, expect: 'modern' },
        { major: 6, minor: 1, is64: true, expect: 'win7x64' },
        { major: 6, minor: 1, is64: false, expect: 'legacy' },
      ]) {
        const res = runSmartInstaller([
          '--test-decision',
          `--os-major=${ch.major}`,
          `--os-minor=${ch.minor}`,
          `--is64=${ch.is64}`,
          `--usb-dir=${clientOnlyUsb}`,
        ]);
        assert.equal(res.status, 0);
        assert.equal(res.json.channel, ch.expect);
        assert.equal(res.json.mode, 'online', `Channel ${ch.expect} must NEVER select Thin Client installer as offline host`);
        assert.equal(res.json.offlineFile, null);
      }
    } finally {
      fs.rmSync(clientOnlyUsb, { recursive: true, force: true });
    }

    // 4d. Offline USB without `.sha256` sidecar MUST fail-closed on `--verify-offline` (AUD-08 USB)
    const noSidecarUsb = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-usb-nosha-'));
    try {
      fs.writeFileSync(path.join(noSidecarUsb, 'Labryo.LIMS.Setup.2.5.4.exe'), 'MOCK-NO-SIDECAR-PAYLOAD');
      const noShaRes = runSmartInstaller([
        '--test-decision',
        '--os-major=10',
        '--os-minor=0',
        '--is64=true',
        `--usb-dir=${noSidecarUsb}`,
        '--verify-offline',
      ]);
      assert.equal(noShaRes.status, 2, 'Missing offline .sha256 must fail-closed with exit 2');
      assert.equal(noShaRes.json.offlineHashVerified, false);
      assert.equal(noShaRes.json.offlineSha256Missing, true);
      assert.ok(String(noShaRes.json.offlineHashError || '').includes('.sha256'));
    } finally {
      fs.rmSync(noSidecarUsb, { recursive: true, force: true });
    }

    console.log('   ✓ All 6 OS matrix cases + Offline USB highest-semver, Thin Client exclusion & valid/missing/tampered .sha256 checks passed');
  } finally {
    fs.rmSync(emptyUsb, { recursive: true, force: true });
    fs.rmSync(populatedUsb, { recursive: true, force: true });
  }
}

async function testLoopbackOnlineDownloadAndSha256Verification(): Promise<void> {
  console.log('▶ [5/6] Testing real loopback HTTP server download + valid vs tampered SHA-256 verification...');

  const downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-smart-dl-'));
  const modernPayload = Buffer.from('MZ-MOCK-LABRYO-MODERN-INSTALLER-2.5.0-' + 'A'.repeat(128 * 1024));
  const win7x64Payload = Buffer.from('MZ-MOCK-LABRYO-WIN7X64-INSTALLER-2.5.0-' + 'W'.repeat(112 * 1024));
  const legacyPayload = Buffer.from('MZ-MOCK-LABRYO-LEGACY-UNIVERSAL-2.4.6-' + 'B'.repeat(96 * 1024));
  const tamperedPayload = Buffer.from('MZ-TAMPERED-EVIL-PAYLOAD-' + 'X'.repeat(64 * 1024));

  const modernSha = sha256Hex(modernPayload);
  const win7x64Sha = sha256Hex(win7x64Payload);
  const legacySha = sha256Hex(legacyPayload);

  let serverPort = 0;
  const server = http.createServer((req, res) => {
    const reqUrl = req.url || '/';
    const baseUrl = `http://127.0.0.1:${serverPort}`;

    if (reqUrl === '/latest-valid.json') {
      const manifest = {
        schemaVersion: 2,
        version: '2.5.0',
        tag: 'v2.5.0',
        filename: 'Labryo.LIMS.Setup.2.5.0.exe',
        sha256: modernSha,
        downloadUrl: `${baseUrl}/files/Labryo.LIMS.Setup.2.5.0.exe`,
        modern: {
          version: '2.5.0',
          tag: 'v2.5.0',
          filename: 'Labryo.LIMS.Setup.2.5.0.exe',
          url: `${baseUrl}/files/Labryo.LIMS.Setup.2.5.0.exe`,
          sha256: modernSha,
          sizeBytes: modernPayload.length,
        },
        win7x64: {
          version: '2.5.0',
          tag: 'v2.5.0',
          filename: 'Labryo.LIMS.Win7x64.Setup.2.5.0.exe',
          url: `${baseUrl}/files/Labryo.LIMS.Win7x64.Setup.2.5.0.exe`,
          sha256: win7x64Sha,
          sizeBytes: win7x64Payload.length,
        },
        legacy: {
          version: '2.4.6',
          tag: 'v2.4.6',
          filename: 'Labryo.LIMS.Universal.Setup.2.4.6.exe',
          url: `${baseUrl}/files/Labryo.LIMS.Universal.Setup.2.4.6.exe`,
          sha256: legacySha,
          sizeBytes: legacyPayload.length,
        },
      };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(manifest));
      return;
    }

    if (reqUrl === '/latest-no-win7x64.json') {
      const manifest = {
        schemaVersion: 2,
        version: '2.5.0',
        modern: {
          version: '2.5.0',
          tag: 'v2.5.0',
          filename: 'Labryo.LIMS.Setup.2.5.0.exe',
          url: `${baseUrl}/files/Labryo.LIMS.Setup.2.5.0.exe`,
          sha256: modernSha,
          sizeBytes: modernPayload.length,
        },
        legacy: {
          version: '2.4.6',
          tag: 'v2.4.6',
          filename: 'Labryo.LIMS.Universal.Setup.2.4.6.exe',
          url: `${baseUrl}/files/Labryo.LIMS.Universal.Setup.2.4.6.exe`,
          sha256: legacySha,
          sizeBytes: legacyPayload.length,
        },
      };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(manifest));
      return;
    }

    if (reqUrl === '/latest-tampered.json') {
      const manifest = {
        schemaVersion: 2,
        version: '2.5.0',
        modern: {
          version: '2.5.0',
          tag: 'v2.5.0',
          filename: 'Labryo.LIMS.Setup.2.5.0.tampered.exe',
          url: `${baseUrl}/files/tampered.exe`,
          sha256: modernSha, // expects valid hash, server serves tampered bytes!
          sizeBytes: tamperedPayload.length,
        },
        legacy: {
          version: '2.4.6',
          tag: 'v2.4.6',
          filename: 'Labryo.LIMS.Universal.Setup.2.4.6.exe',
          url: `${baseUrl}/files/tampered.exe`,
          sha256: legacySha,
          sizeBytes: tamperedPayload.length,
        },
      };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(manifest));
      return;
    }

    if (reqUrl === '/latest-global-paused.json') {
      const manifest = {
        schemaVersion: 2,
        version: '2.5.0',
        modern: {
          version: '2.5.0',
          tag: 'v2.5.0',
          filename: 'Labryo.LIMS.Setup.2.5.0.paused.exe',
          url: `${baseUrl}/files/Labryo.LIMS.Setup.2.5.0.exe`,
          sha256: modernSha,
          sizeBytes: modernPayload.length,
        },
        rollout: {
          globalPaused: true,
          stable: { paused: false, blockedVersions: [] },
        },
      };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(manifest));
      return;
    }

    if (reqUrl === '/latest-win7-paused-modern-blocked.json') {
      const manifest = {
        schemaVersion: 2,
        version: '2.5.0',
        modern: {
          version: '2.5.0',
          tag: 'v2.5.0',
          filename: 'Labryo.LIMS.Setup.2.5.0.blocked.exe',
          url: `${baseUrl}/files/Labryo.LIMS.Setup.2.5.0.exe`,
          sha256: modernSha,
          sizeBytes: modernPayload.length,
        },
        win7x64: {
          version: '2.5.0',
          tag: 'v2.5.0',
          filename: 'Labryo.LIMS.Win7x64.Setup.2.5.0.paused.exe',
          url: `${baseUrl}/files/Labryo.LIMS.Win7x64.Setup.2.5.0.exe`,
          sha256: win7x64Sha,
          sizeBytes: win7x64Payload.length,
        },
        legacy: {
          version: '2.4.6',
          tag: 'v2.4.6',
          filename: 'Labryo.LIMS.Universal.Setup.2.4.6.exe',
          url: `${baseUrl}/files/Labryo.LIMS.Universal.Setup.2.4.6.exe`,
          sha256: legacySha,
          sizeBytes: legacyPayload.length,
        },
        rollout: {
          globalPaused: false,
          stable: { paused: false, blockedVersions: ['2.5.0'] },
          win7x64: { paused: true, blockedVersions: [] },
          legacy: { paused: false, blockedVersions: [] },
        },
      };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(manifest));
      return;
    }

    if (reqUrl === '/files/Labryo.LIMS.Setup.2.5.0.exe') {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(modernPayload.length),
      });
      res.end(modernPayload);
      return;
    }

    if (reqUrl === '/files/Labryo.LIMS.Win7x64.Setup.2.5.0.exe') {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(win7x64Payload.length),
      });
      res.end(win7x64Payload);
      return;
    }

    if (reqUrl === '/files/Labryo.LIMS.Universal.Setup.2.4.6.exe') {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(legacyPayload.length),
      });
      res.end(legacyPayload);
      return;
    }

    if (reqUrl === '/files/tampered.exe') {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(tamperedPayload.length),
      });
      res.end(tamperedPayload);
      return;
    }

    res.writeHead(404);
    res.end('Not Found');
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      serverPort = typeof addr === 'object' && addr ? addr.port : 0;
      resolve();
    });
  });

  try {
    const validManifestUrl = `http://127.0.0.1:${serverPort}/latest-valid.json`;
    const tamperedManifestUrl = `http://127.0.0.1:${serverPort}/latest-tampered.json`;

    // 5a. Valid modern download (Win11 x64)
    const modernRes = await runSmartInstallerAsync([
      '--test-verify-download',
      `--manifest-url=${validManifestUrl}`,
      '--os-major=10',
      '--os-minor=0',
      '--is64=true',
      `--download-dir=${downloadDir}`,
      '--no-cache',
    ]);
    assert.equal(modernRes.status, 0, `Valid modern download must exit 0: ${modernRes.stdout}`);
    assert.equal(modernRes.json.ok, true);
    assert.equal(modernRes.json.verified, true);
    assert.equal(modernRes.json.channel, 'modern');
    assert.equal(modernRes.json.version, '2.5.0');
    assert.equal(modernRes.json.filename, 'Labryo.LIMS.Setup.2.5.0.exe');
    assert.equal(modernRes.json.actualSha256, modernSha);
    assert.equal(modernRes.json.expectedSha256, modernSha);
    assert.equal(modernRes.json.aclHardened, true, 'Download directory must be NTFS ACL-hardened');
    assert.equal(modernRes.json.toctouLockVerified, true, 'Verified download must pass FileShare.Read TOCTOU re-hash');
    assert.ok(fs.existsSync(modernRes.json.savedPath), 'Verified modern file must exist in download dir');

    // 5b. Valid Win7 64-bit download (`win7x64` channel -> latest v2.5.0)
    const win7x64Res = await runSmartInstallerAsync([
      '--test-verify-download',
      `--manifest-url=${validManifestUrl}`,
      '--os-major=6',
      '--os-minor=1',
      '--is64=true',
      `--download-dir=${downloadDir}`,
      '--no-cache',
    ]);
    assert.equal(win7x64Res.status, 0, `Valid win7x64 download must exit 0: ${win7x64Res.stdout}`);
    assert.equal(win7x64Res.json.ok, true);
    assert.equal(win7x64Res.json.verified, true);
    assert.equal(win7x64Res.json.channel, 'win7x64');
    assert.equal(win7x64Res.json.version, '2.5.0');
    assert.equal(win7x64Res.json.filename, 'Labryo.LIMS.Win7x64.Setup.2.5.0.exe');
    assert.equal(win7x64Res.json.actualSha256, win7x64Sha);
    assert.ok(fs.existsSync(win7x64Res.json.savedPath), 'Verified win7x64 file must exist in download dir');

    // 5b-fallback. Win7 64-bit falls back cleanly to `legacy` LTS if older manifest lacks `win7x64`
    const win7FallbackRes = await runSmartInstallerAsync([
      '--test-verify-download',
      `--manifest-url=http://127.0.0.1:${serverPort}/latest-no-win7x64.json`,
      '--os-major=6',
      '--os-minor=1',
      '--is64=true',
      `--download-dir=${downloadDir}`,
      '--no-cache',
    ]);
    assert.equal(win7FallbackRes.status, 0, `Win7 fallback to legacy must exit 0: ${win7FallbackRes.stdout}`);
    assert.equal(win7FallbackRes.json.ok, true);
    assert.equal(win7FallbackRes.json.channel, 'legacy');
    assert.equal(win7FallbackRes.json.version, '2.4.6');

    // 5b-legacy. Valid legacy download (Win7 32-bit -> v2.4.6 LTS)
    const legacyRes = await runSmartInstallerAsync([
      '--test-verify-download',
      `--manifest-url=${validManifestUrl}`,
      '--os-major=6',
      '--os-minor=1',
      '--is64=false',
      `--download-dir=${downloadDir}`,
      '--no-cache',
    ]);
    assert.equal(legacyRes.status, 0, `Valid legacy download must exit 0: ${legacyRes.stdout}`);
    assert.equal(legacyRes.json.ok, true);
    assert.equal(legacyRes.json.verified, true);
    assert.equal(legacyRes.json.channel, 'legacy');
    assert.equal(legacyRes.json.version, '2.4.6');
    assert.equal(legacyRes.json.filename, 'Labryo.LIMS.Universal.Setup.2.4.6.exe');
    assert.equal(legacyRes.json.actualSha256, legacySha);
    assert.ok(fs.existsSync(legacyRes.json.savedPath), 'Verified legacy file must exist in download dir');

    // 5c. Tampered download MUST be rejected with exit code 2 and deleted from disk!
    const tamperedRes = await runSmartInstallerAsync([
      '--test-verify-download',
      `--manifest-url=${tamperedManifestUrl}`,
      '--os-major=10',
      '--os-minor=0',
      '--is64=true',
      `--download-dir=${downloadDir}`,
      '--no-cache',
    ]);
    assert.equal(tamperedRes.status, 2, `Tampered download must fail with exit 2 (got ${tamperedRes.status})`);
    assert.equal(tamperedRes.json.ok, false);
    assert.equal(tamperedRes.json.verified, false);
    assert.equal(tamperedRes.json.errorCode, 'SHA256_MISMATCH');
    assert.equal(tamperedRes.json.expectedSha256, modernSha);
    assert.equal(tamperedRes.json.actualSha256, sha256Hex(tamperedPayload));
    assert.ok(String(tamperedRes.json.error || '').includes('SHA-256'), 'Must return clear Arabic SHA-256 rejection error');
    assert.equal(
      fs.existsSync(path.join(downloadDir, 'Labryo.LIMS.Setup.2.5.0.tampered.exe')),
      false,
      'Tampered executable must NEVER remain in final download path'
    );
    const leftoverParts = fs.readdirSync(downloadDir).filter((f) => f.includes('.part.'));
    assert.equal(leftoverParts.length, 0, 'Tampered .part temp file must be deleted immediately');

    // 5d. Stale local installer (e.g. Downloads\Labryo.LIMS.Setup.2.4.4.exe) MUST switch to online when GitHub has newer 2.5.0!
    const staleDownloadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-stale-dl-'));
    const upToDateUsbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-uptodate-usb-'));
    try {
      fs.writeFileSync(path.join(staleDownloadsDir, 'Labryo.LIMS.Setup.2.4.4.exe'), 'MOCK-OLD-2.4.4');
      fs.writeFileSync(path.join(upToDateUsbDir, 'Labryo.LIMS.Setup.2.5.0.exe'), modernPayload);

      const staleCheck = await runSmartInstallerAsync([
        '--test-decision',
        '--os-major=10',
        '--os-minor=0',
        '--os-build=19045',
        '--is64=true',
        `--usb-dir=${staleDownloadsDir}`,
        '--check-online',
        `--manifest-url=${validManifestUrl}`,
      ]);
      assert.equal(staleCheck.status, 0);
      assert.equal(staleCheck.json.mode, 'online', 'Stale local 2.4.4 must switch to online when 2.5.0 is available');
      assert.equal(staleCheck.json.onlinePreferredOverOffline, true);
      assert.equal(staleCheck.json.offlineVersion, '2.4.4');
      assert.equal(staleCheck.json.onlineVersion, '2.5.0');

      const freshUsbCheck = await runSmartInstallerAsync([
        '--test-decision',
        '--os-major=10',
        '--os-minor=0',
        '--os-build=19045',
        '--is64=true',
        `--usb-dir=${upToDateUsbDir}`,
        '--check-online',
        `--manifest-url=${validManifestUrl}`,
      ]);
      assert.equal(freshUsbCheck.status, 0);
      assert.equal(freshUsbCheck.json.mode, 'offline', 'Up-to-date local 2.5.0 must stay offline to save bandwidth');
      assert.equal(freshUsbCheck.json.onlinePreferredOverOffline, false);
      assert.equal(freshUsbCheck.json.offlineVersion, '2.5.0');
      assert.equal(freshUsbCheck.json.onlineVersion, '2.5.0');

      const unreachableCheck = await runSmartInstallerAsync([
        '--test-decision',
        '--os-major=10',
        '--os-minor=0',
        '--os-build=19045',
        '--is64=true',
        `--usb-dir=${staleDownloadsDir}`,
        '--check-online',
        `--manifest-url=http://127.0.0.1:${serverPort}/not-found.json`,
      ]);
      assert.equal(unreachableCheck.status, 0);
      assert.equal(unreachableCheck.json.mode, 'offline', 'When offline/unreachable, fallback cleanly to local installer');
      assert.equal(unreachableCheck.json.offlineFileName, 'Labryo.LIMS.Setup.2.4.4.exe');

      // Up-to-date local USB without `.sha256` sidecar can verify against matching online official SHA-256!
      const onlineHashVerifyCheck = await runSmartInstallerAsync([
        '--test-decision',
        '--os-major=10',
        '--os-minor=0',
        '--os-build=19045',
        '--is64=true',
        `--usb-dir=${upToDateUsbDir}`,
        '--check-online',
        `--manifest-url=${validManifestUrl}`,
        '--verify-offline',
      ]);
      assert.equal(onlineHashVerifyCheck.status, 0, `Local USB matching online version should verify via official online SHA-256: ${onlineHashVerifyCheck.stdout}`);
      assert.equal(onlineHashVerifyCheck.json.offlineHashVerified, true);
      assert.equal(onlineHashVerifyCheck.json.actualSha256, modernSha);

      // 5e. AUD-114 Rollout Kill-Switch & blockedVersions enforcement
      const globalPausedRes = await runSmartInstallerAsync([
        '--test-verify-download',
        `--manifest-url=http://127.0.0.1:${serverPort}/latest-global-paused.json`,
        '--os-major=10',
        '--os-minor=0',
        '--is64=true',
        `--download-dir=${downloadDir}`,
        '--no-cache',
      ]);
      assert.equal(globalPausedRes.status, 3, `globalPaused must block with exit 3 (got ${globalPausedRes.status})`);
      assert.equal(globalPausedRes.json.ok, false);
      assert.equal(globalPausedRes.json.errorCode, 'ROLLOUT_PAUSED');
      assert.equal(fs.existsSync(path.join(downloadDir, 'Labryo.LIMS.Setup.2.5.0.paused.exe')), false, 'Paused release must never download');

      const blockedVerRes = await runSmartInstallerAsync([
        '--test-verify-download',
        `--manifest-url=http://127.0.0.1:${serverPort}/latest-win7-paused-modern-blocked.json`,
        '--os-major=10',
        '--os-minor=0',
        '--is64=true',
        `--download-dir=${downloadDir}`,
        '--no-cache',
      ]);
      assert.equal(blockedVerRes.status, 3, `blockedVersions must block with exit 3 (got ${blockedVerRes.status})`);
      assert.equal(blockedVerRes.json.ok, false);
      assert.equal(blockedVerRes.json.errorCode, 'VERSION_BLOCKED');
      assert.equal(fs.existsSync(path.join(downloadDir, 'Labryo.LIMS.Setup.2.5.0.blocked.exe')), false);

      const win7PausedRes = await runSmartInstallerAsync([
        '--test-verify-download',
        `--manifest-url=http://127.0.0.1:${serverPort}/latest-win7-paused-modern-blocked.json`,
        '--os-major=6',
        '--os-minor=1',
        '--is64=true',
        `--download-dir=${downloadDir}`,
        '--no-cache',
      ]);
      assert.equal(win7PausedRes.status, 3, `win7x64 paused must block with exit 3 (got ${win7PausedRes.status})`);
      assert.equal(win7PausedRes.json.errorCode, 'ROLLOUT_PAUSED');
      assert.equal(fs.existsSync(path.join(downloadDir, 'Labryo.LIMS.Win7x64.Setup.2.5.0.paused.exe')), false);

      // Legacy remains unblocked when only modern/win7x64 are blocked/paused
      const legacyStillAllowed = await runSmartInstallerAsync([
        '--test-verify-download',
        `--manifest-url=http://127.0.0.1:${serverPort}/latest-win7-paused-modern-blocked.json`,
        '--os-major=6',
        '--os-minor=1',
        '--is64=false',
        `--download-dir=${downloadDir}`,
        '--no-cache',
      ]);
      assert.equal(legacyStillAllowed.status, 0, 'Unblocked legacy channel must still succeed');
      assert.equal(legacyStillAllowed.json.ok, true);

      // Stale local 2.4.4 must NOT switch to blocked online 2.5.0, and local 2.5.0 must be flagged offlineBlockedByRollout=true
      const blockedCompareStale = await runSmartInstallerAsync([
        '--test-decision',
        '--os-major=10',
        '--os-minor=0',
        '--is64=true',
        `--usb-dir=${staleDownloadsDir}`,
        '--check-online',
        `--manifest-url=http://127.0.0.1:${serverPort}/latest-win7-paused-modern-blocked.json`,
      ]);
      assert.equal(blockedCompareStale.status, 0);
      assert.equal(blockedCompareStale.json.mode, 'offline', 'Must not switch offline 2.4.4 to blocked online 2.5.0');
      assert.equal(blockedCompareStale.json.onlineRolloutBlocked, true);
      assert.equal(blockedCompareStale.json.offlineBlockedByRollout, false);

      const blockedCompareLocal250 = await runSmartInstallerAsync([
        '--test-decision',
        '--os-major=10',
        '--os-minor=0',
        '--is64=true',
        `--usb-dir=${upToDateUsbDir}`,
        '--check-online',
        `--manifest-url=http://127.0.0.1:${serverPort}/latest-win7-paused-modern-blocked.json`,
      ]);
      assert.equal(blockedCompareLocal250.status, 0);
      assert.equal(blockedCompareLocal250.json.offlineBlockedByRollout, true, 'Local 2.5.0 must be flagged when listed in blockedVersions');
    } finally {
      fs.rmSync(staleDownloadsDir, { recursive: true, force: true });
      fs.rmSync(upToDateUsbDir, { recursive: true, force: true });
    }

    // 5f. AUD-114 TOCTOU FileShare.Read lock verification on real Windows NTFS
    const lockTestFile = path.join(downloadDir, 'toctou-test-target.exe');
    fs.writeFileSync(lockTestFile, modernPayload);
    const lockOk = runSmartInstaller([
      '--test-toctou-lock',
      `--target-file=${lockTestFile}`,
      `--expected-sha256=${modernSha}`,
    ]);
    assert.equal(lockOk.status, 0, `TOCTOU lock verification must succeed: ${lockOk.stdout}`);
    assert.equal(lockOk.json.ok, true);
    assert.equal(lockOk.json.verified, true);
    assert.equal(lockOk.json.writeBlockedWhileLocked, true, 'Concurrent write MUST be blocked while FileShare.Read lock is held');
    assert.equal(lockOk.json.deleteBlockedWhileLocked, true, 'Concurrent delete MUST be blocked while FileShare.Read lock is held');
    assert.equal(lockOk.json.concurrentReadAllowed, true, 'Concurrent read (OS loader/NSIS) MUST remain allowed while locked');

    const lockBadHash = runSmartInstaller([
      '--test-toctou-lock',
      `--target-file=${lockTestFile}`,
      `--expected-sha256=${'0'.repeat(64)}`,
    ]);
    assert.equal(lockBadHash.status, 2, 'TOCTOU lock with wrong SHA-256 must fail with exit 2');
    assert.equal(lockBadHash.json.verified, false);

    // 5g. AUD-72 Pre-Upgrade Safety Backup & Live `lab.db.lock` Protection
    const preBackupRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-prebackup-'));
    try {
      const freshDataDir = path.join(preBackupRoot, 'fresh', 'data');
      const freshRes = runSmartInstaller([
        '--test-pre-backup',
        `--data-dir=${freshDataDir}`,
        '--channel=modern',
        '--target-version=2.5.5',
      ]);
      assert.equal(freshRes.status, 0);
      assert.equal(freshRes.json.ok, true);
      assert.equal(freshRes.json.skippedFreshInstall, true, 'Fresh install without lab.db must skip backup cleanly');

      const userDataDir = path.join(preBackupRoot, 'existing');
      const existingDataDir = path.join(userDataDir, 'data');
      fs.mkdirSync(existingDataDir, { recursive: true });
      const dbContent = Buffer.from('SQLite format 3\0MOCK-LAB-DB-CONTENT-' + 'D'.repeat(4096));
      const lockSnapContent = Buffer.from('{"schemaVersion":2,"settingsRevision":42}');
      const zoomContent = Buffer.from('{"zoomFactor":0.9}');
      fs.writeFileSync(path.join(existingDataDir, 'lab.db'), dbContent);
      fs.writeFileSync(path.join(existingDataDir, 'config_lock_snapshot.json'), lockSnapContent);
      fs.writeFileSync(path.join(userDataDir, 'display-zoom.json'), zoomContent);

      // Live lock held by currently running test runner PID -> MUST refuse torn backup with exit 4!
      fs.writeFileSync(path.join(existingDataDir, 'lab.db.lock'), JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
      const liveLockRes = runSmartInstaller([
        '--test-pre-backup',
        `--data-dir=${existingDataDir}`,
        '--channel=modern',
        '--target-version=2.5.5',
      ]);
      assert.equal(liveLockRes.status, 4, `Live lab.db.lock must refuse torn backup with exit 4 (got ${liveLockRes.status})`);
      assert.equal(liveLockRes.json.ok, false);
      assert.equal(liveLockRes.json.errorCode, 'DB_LOCK_HELD');
      assert.equal(liveLockRes.json.lockedPid, process.pid);

      // Stale lock (dead PID) -> MUST succeed and create recoveryService-compatible pre_update_* snapshot + SHA-256 manifest!
      fs.writeFileSync(path.join(existingDataDir, 'lab.db.lock'), JSON.stringify({ pid: 999999, startedAt: '2020-01-01T00:00:00Z' }));
      const backupRes = runSmartInstaller([
        '--test-pre-backup',
        `--data-dir=${existingDataDir}`,
        '--channel=modern',
        '--target-version=2.5.5',
      ]);
      assert.equal(backupRes.status, 0, `Pre-upgrade backup with stale lock must succeed: ${backupRes.stdout}`);
      assert.equal(backupRes.json.ok, true);
      assert.equal(backupRes.json.skippedFreshInstall, false);
      assert.equal(backupRes.json.copiedFiles, 3);
      assert.ok(fs.existsSync(backupRes.json.manifestPath), 'pre_update_*_manifest.json must be written atomically');

      const manifest = JSON.parse(fs.readFileSync(backupRes.json.manifestPath, 'utf8'));
      assert.equal(manifest.schemaVersion, 1);
      assert.equal(manifest.source, 'smart-installer');
      assert.equal(manifest.quiesced, true);
      assert.equal(manifest.targetVersion, '2.5.5');
      assert.equal(manifest.files.length, 3);
      const dbEntry = manifest.files.find((f: any) => f.logicalName === 'lab.db');
      assert.ok(dbEntry, 'Manifest must include lab.db');
      assert.equal(dbEntry.sha256, sha256Hex(dbContent), 'Backed-up lab.db SHA-256 must match source byte-for-byte');
      assert.ok(fs.existsSync(path.join(backupRes.json.backupsDir, dbEntry.fileName)));
    } finally {
      fs.rmSync(preBackupRoot, { recursive: true, force: true });
    }

    console.log('   ✓ Loopback HTTP download verified valid/tampered hashes, rollout kill-switch, TOCTOU FileShare.Read lock, and pre-upgrade DB safety backup');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(downloadDir, { recursive: true, force: true });
  }
}

function testPublishDesktopReleaseDualChannelPreservation(): void {
  console.log('▶ [6/6] Testing publish_desktop_release.js dual-channel latest.json preservation & flags...');

  const pub = require('../../tools/deploy/publish_desktop_release.js');

  const shaModern250 = 'a'.repeat(64);
  const shaLegacyCustom = 'b'.repeat(64);
  const shaLegacy247 = 'c'.repeat(64);

  // 6a. Flag parsing & mutual exclusion
  const modernArgs = pub.parsePublishArgs(['--modern-only', '--build']);
  assert.equal(modernArgs.mode, 'modern-only');
  assert.equal(modernArgs.modernOnly, true);
  assert.equal(modernArgs.legacyOnly, false);
  assert.equal(modernArgs.shouldBuild, true);

  const legacyArgs = pub.parsePublishArgs([
    '--legacy-only',
    '--legacy-version=2.4.7',
    `--legacy-sha256=${shaLegacy247}`,
  ]);
  assert.equal(legacyArgs.mode, 'legacy-only');
  assert.equal(legacyArgs.legacyOnly, true);
  assert.equal(legacyArgs.legacyOverrides.version, '2.4.7');
  assert.equal(legacyArgs.legacyOverrides.sha256, shaLegacy247);

  assert.throws(
    () => pub.parsePublishArgs(['--modern-only', '--legacy-only']),
    /modern-only/i,
    'Passing both --modern-only and --legacy-only must throw'
  );

  // 6b. Modern-only v2.5.0 release preserves existing custom `legacy` section (NEVER deletes or nulls it!)
  const existingDual = {
    schemaVersion: 2,
    version: '2.4.6',
    tag: 'v2.4.6',
    modern: {
      version: '2.4.6',
      tag: 'v2.4.6',
      filename: 'Labryo.LIMS.Setup.2.4.6.exe',
      url: 'https://github.com/hasden1999/lab-releases/releases/download/v2.4.6/Labryo.LIMS.Setup.2.4.6.exe',
      sha256: '1'.repeat(64),
      sizeBytes: 98000000,
    },
    legacy: {
      version: '2.4.6',
      tag: 'v2.4.6',
      filename: 'Labryo.LIMS.Universal.Setup.2.4.6.exe',
      url: 'https://github.com/hasden1999/lab-releases/releases/download/v2.4.6/Labryo.LIMS.Universal.Setup.2.4.6.exe',
      sha256: shaLegacyCustom,
      sizeBytes: 92161846,
      lts: true,
    },
  };

  const modernOnlyManifest = pub.buildDualChannelManifest({
    mode: 'modern-only',
    existingManifest: existingDual,
    freshModern: {
      version: '2.5.0',
      tag: 'v2.5.0',
      filename: 'Labryo.LIMS.Setup.2.5.0.exe',
      url: 'https://github.com/hasden1999/lab-releases/releases/download/v2.5.0/Labryo.LIMS.Setup.2.5.0.exe',
      sha256: shaModern250,
      sizeBytes: 78000000,
    },
    freshLegacy: null,
    env: {},
  });

  assert.equal(modernOnlyManifest.schemaVersion, 2);
  assert.equal(modernOnlyManifest.version, '2.5.0');
  assert.equal(modernOnlyManifest.sha256, shaModern250);
  assert.equal(modernOnlyManifest.modern.version, '2.5.0');
  assert.equal(modernOnlyManifest.modern.filename, 'Labryo.LIMS.Setup.2.5.0.exe');
  assert.equal(modernOnlyManifest.modern.sha256, shaModern250);
  assert.ok(modernOnlyManifest.legacy && typeof modernOnlyManifest.legacy === 'object', 'legacy must NEVER be null');
  assert.equal(modernOnlyManifest.legacy.version, '2.4.6', 'existing legacy version must be preserved');
  assert.equal(modernOnlyManifest.legacy.sha256, shaLegacyCustom, 'existing legacy sha256 must be preserved');
  assert.equal(
    modernOnlyManifest.legacy.url,
    'https://github.com/hasden1999/lab-releases/releases/download/v2.4.6/Labryo.LIMS.Universal.Setup.2.4.6.exe'
  );
  assert.equal(modernOnlyManifest.legacy.lts, true);

  // 6c. Upgrading an old single-channel latest.json (no `legacy` key) injects configured DEFAULT_LEGACY_LTS_CHANNEL (v2.4.6 LTS)
  const upgradedFromOld = pub.buildDualChannelManifest({
    mode: 'modern-only',
    existingManifest: {
      version: '2.4.5',
      tag: 'v2.4.5',
      filename: 'Labryo.LIMS.Setup.2.4.5.exe',
      downloadUrl: 'https://github.com/hasden1999/lab-releases/releases/download/v2.4.5/Labryo.LIMS.Setup.2.4.5.exe',
      sha256: '2'.repeat(64),
    },
    freshModern: {
      version: '2.5.0',
      tag: 'v2.5.0',
      filename: 'Labryo.LIMS.Setup.2.5.0.exe',
      url: 'https://github.com/hasden1999/lab-releases/releases/download/v2.5.0/Labryo.LIMS.Setup.2.5.0.exe',
      sha256: shaModern250,
      sizeBytes: 78000000,
    },
    env: {},
  });

  assert.equal(upgradedFromOld.legacy.version, pub.DEFAULT_LEGACY_LTS_CHANNEL.version);
  assert.equal(upgradedFromOld.legacy.sha256, pub.DEFAULT_LEGACY_LTS_CHANNEL.sha256);
  assert.equal(upgradedFromOld.legacy.url, pub.DEFAULT_LEGACY_LTS_CHANNEL.url);

  // 6d. Legacy-only update preserves existing `modern` channel completely intact!
  const legacyOnlyManifest = pub.buildDualChannelManifest({
    mode: 'legacy-only',
    existingManifest: modernOnlyManifest,
    freshModern: null,
    freshLegacy: {
      version: '2.4.7',
      tag: 'v2.4.7',
      filename: 'Labryo.LIMS.Universal.Setup.2.4.7.exe',
      url: 'https://github.com/hasden1999/lab-releases/releases/download/v2.4.7/Labryo.LIMS.Universal.Setup.2.4.7.exe',
      sha256: shaLegacy247,
      sizeBytes: 91500000,
    },
    env: {},
  });

  assert.equal(legacyOnlyManifest.modern.version, '2.5.0', 'legacy-only must preserve existing modern version');
  assert.equal(legacyOnlyManifest.modern.sha256, shaModern250, 'legacy-only must preserve existing modern sha256');
  assert.equal(legacyOnlyManifest.legacy.version, '2.4.7', 'legacy-only must update legacy version');
  assert.equal(legacyOnlyManifest.legacy.sha256, shaLegacy247, 'legacy-only must update legacy sha256');

  // 6e. Upload plan isolation: --modern-only never uploads legacy files; --legacy-only never overwrites latest.yml/stable.yml
  const tmpPlanDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-plan-'));
  try {
    const f = (name: string) => {
      const p = path.join(tmpPlanDir, name);
      fs.writeFileSync(p, 'stub');
      return p;
    };
    const modernArtifacts = {
      exePath: f('modern.exe'),
      remoteName: 'Labryo.LIMS.Setup.2.5.0.exe',
      blockmapPath: f('modern.exe.blockmap'),
      sha256Path: f('modern.exe.sha256'),
      latestYmlPath: f('latest.yml'),
      stableYmlPath: f('stable.yml'),
    };
    const legacyArtifacts = {
      exePath: f('legacy.exe'),
      remoteName: 'Labryo.LIMS.Universal.Setup.2.4.6.exe',
      blockmapPath: f('legacy.exe.blockmap'),
      sha256Path: f('legacy.exe.sha256'),
      legacyYmlPath: f('legacy.yml'),
    };
    const manifestFile = f('latest.json');

    const modernPlanNames = pub
      .collectUploadPlan({ mode: 'modern-only', manifestPath: manifestFile, modernArtifacts, legacyArtifacts })
      .map((i: any) => i.remoteName);
    assert.ok(modernPlanNames.includes('Labryo.LIMS.Setup.2.5.0.exe'));
    assert.ok(modernPlanNames.includes('latest.json'));
    assert.ok(modernPlanNames.includes('latest.yml'));
    assert.ok(!modernPlanNames.some((n: string) => n.includes('Universal') || n === 'legacy.yml'));

    const legacyPlanNames = pub
      .collectUploadPlan({ mode: 'legacy-only', manifestPath: manifestFile, modernArtifacts, legacyArtifacts })
      .map((i: any) => i.remoteName);
    assert.ok(legacyPlanNames.includes('Labryo.LIMS.Universal.Setup.2.4.6.exe'));
    assert.ok(legacyPlanNames.includes('legacy.yml'));
    assert.ok(legacyPlanNames.includes('latest.json'));
    assert.ok(!legacyPlanNames.includes('latest.yml'));
    assert.ok(!legacyPlanNames.includes('stable.yml'));
    assert.ok(!legacyPlanNames.includes('Labryo.LIMS.Setup.2.5.0.exe'));

    // 6f. Three-channel preservation & win7x64-only / orphan win7x64.yml protection
    const shaWin7x64 = 'd'.repeat(64);
    const win7x64Args = pub.parsePublishArgs(['--win7x64-only']);
    assert.equal(win7x64Args.mode, 'win7x64-only');
    assert.equal(win7x64Args.win7x64Only, true);
    assert.throws(() => pub.parsePublishArgs(['--modern-only', '--win7x64-only']));
    assert.throws(() => pub.parsePublishArgs(['--channel=beta', '--win7x64-only']));

    const threeChannelManifest = pub.buildDualChannelManifest({
      mode: 'win7x64-only',
      existingManifest: modernOnlyManifest,
      freshWin7X64: {
        version: '2.5.4',
        tag: 'v2.5.4',
        filename: 'Labryo.LIMS.Win7x64.Setup.2.5.4.exe',
        url: 'https://github.com/hasden1999/lab-releases/releases/download/v2.5.4/Labryo.LIMS.Win7x64.Setup.2.5.4.exe',
        sha256: shaWin7x64,
        sizeBytes: 88000000,
      },
      env: {},
    });
    assert.equal(threeChannelManifest.modern.version, '2.5.0', 'win7x64-only must preserve modern');
    assert.equal(threeChannelManifest.win7x64.version, '2.5.4', 'win7x64-only must write win7x64');
    assert.equal(threeChannelManifest.win7x64.sha256, shaWin7x64);
    assert.equal(threeChannelManifest.legacy.version, '2.4.6', 'win7x64-only must preserve legacy v2.4.6 LTS');
    assert.ok(threeChannelManifest.rollout.win7x64, 'rollout must include win7x64 policy');

    // Subsequent --modern-only release preserves BOTH existing win7x64 AND legacy v2.4.6
    const afterModernOnly = pub.buildDualChannelManifest({
      mode: 'modern-only',
      existingManifest: threeChannelManifest,
      freshModern: {
        version: '2.5.5',
        tag: 'v2.5.5',
        filename: 'Labryo.LIMS.Setup.2.5.5.exe',
        url: 'https://github.com/hasden1999/lab-releases/releases/download/v2.5.5/Labryo.LIMS.Setup.2.5.5.exe',
        sha256: 'e'.repeat(64),
        sizeBytes: 87000000,
      },
      env: {},
    });
    assert.equal(afterModernOnly.modern.version, '2.5.5');
    assert.equal(afterModernOnly.win7x64.version, '2.5.4', 'modern-only must preserve win7x64');
    assert.equal(afterModernOnly.legacy.version, '2.4.6', 'modern-only must preserve legacy');

    const win7x64Artifacts = {
      exePath: f('win7x64.exe'),
      remoteName: 'Labryo.LIMS.Win7x64.Setup.2.5.4.exe',
      blockmapPath: f('win7x64.exe.blockmap'),
      sha256Path: f('win7x64.exe.sha256'),
      win7x64YmlPath: f('win7x64.yml'),
    };
    const win7PlanNames = pub
      .collectUploadPlan({
        mode: 'win7x64-only',
        manifestPath: manifestFile,
        modernArtifacts,
        win7x64Artifacts,
        legacyArtifacts,
      })
      .map((i: any) => i.remoteName);
    assert.ok(win7PlanNames.includes('Labryo.LIMS.Win7x64.Setup.2.5.4.exe'));
    assert.ok(win7PlanNames.includes('win7x64.yml'));
    assert.ok(win7PlanNames.includes('latest.json'));
    assert.ok(!win7PlanNames.includes('latest.yml'));
    assert.ok(!win7PlanNames.includes('legacy.yml'));

    // Orphan win7x64.yml invariant: missing exe -> must NOT upload win7x64.yml
    const orphanWin7Plan = pub
      .collectUploadPlan({
        mode: 'dual',
        manifestPath: manifestFile,
        modernArtifacts,
        win7x64Artifacts: {
          exePath: path.join(tmpPlanDir, 'MISSING_WIN7.exe'),
          remoteName: 'Labryo.LIMS.Win7x64.Setup.2.5.4.exe',
          win7x64YmlPath: f('win7x64-orphan.yml'),
        },
      })
      .map((i: any) => i.remoteName);
    assert.ok(!orphanWin7Plan.includes('win7x64.yml'), 'Must NEVER upload orphan win7x64.yml without matching .exe');
  } finally {
    fs.rmSync(tmpPlanDir, { recursive: true, force: true });
  }

  console.log('   ✓ publish_desktop_release.js dual-channel preservation, --modern-only & --legacy-only isolation passed');
}

async function main(): Promise<void> {
  console.log('🧪 Running Phase 3 Smart Installer & Dual-Channel Release Test Suite...');
  testSyntaxChecks();

  if (process.platform === 'win32') {
    ensureBuiltOnWindows();
    testCompiledBinaryArtifact();
    testHostInspectJson();
    testOsMatrixAndOfflineUsbDetection();
    await testLoopbackOnlineDownloadAndSha256Verification();
  } else {
    console.log('⚠️ Skipping Windows native .exe tests on non-Windows platform.');
  }

  testPublishDesktopReleaseDualChannelPreservation();
  console.log('✅ ALL PHASE 3 SMART INSTALLER & DUAL-CHANNEL TESTS PASSED (6/6).');
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Phase 3 Smart Installer test failed:', err);
    process.exit(1);
  });
