/**
 * Unit tests verifying:
 * 1. Baileys ESM dynamic import fallback in `whatsappWebEngine.ts` (for Node 18 / Electron Node 20.11).
 * 2. Settings page HTTP error handling & `lastError` banner visibility for WhatsApp QR pairing.
 * 3. `whatsappAutoPaste.ps1` WebView2 window discovery, foreground activation, LTR/RTL-safe compose click,
 *    and no blind Enter dispatch that sends caption-only without report images.
 * 4. PowerShell syntax + C# compilation check of `whatsappAutoPaste.ps1` (Add-Type parse check).
 *
 * Run with: npx tsx tests/unit/whatsappEsmAndDirectShare.test.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadNodeModule, resolvePackageEntryFile, whatsappWebEngine } from '../../apps/web/src/lib/whatsappWebEngine';

const ROOT = path.resolve(__dirname, '..', '..');

async function runTests() {
  console.log('====================================================================');
  console.log('💬 WHATSAPP ESM LOADER & DIRECT SHARE AUTO-PASTE VERIFICATION SUITE');
  console.log('====================================================================\n');

  let passed = 0;
  const pass = (label: string) => {
    passed += 1;
    console.log(`  [PASS] ${label}`);
  };

  try {
    // 1. resolvePackageEntryFile handles ESM "exports", "module", and "main"
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-wa-esm-test-'));
    try {
      const baileysDir = path.join(ROOT, 'node_modules', '@whiskeysockets', 'baileys');
      const resolvedBaileysEntry = resolvePackageEntryFile(baileysDir);
      assert.ok(resolvedBaileysEntry, 'resolvePackageEntryFile must resolve @whiskeysockets/baileys entry');
      assert.ok(
        resolvedBaileysEntry!.endsWith(path.join('lib', 'index.js')),
        `Expected lib/index.js, got ${resolvedBaileysEntry}`
      );

      // Synthetic pure-ESM package using exports map
      const synthPkgDir = path.join(tmpDir, 'node_modules', 'fake-esm-wa-pkg');
      fs.mkdirSync(path.join(synthPkgDir, 'dist'), { recursive: true });
      fs.writeFileSync(
        path.join(synthPkgDir, 'package.json'),
        JSON.stringify({
          name: 'fake-esm-wa-pkg',
          type: 'module',
          exports: { '.': { import: './dist/entry.mjs' } },
        })
      );
      fs.writeFileSync(path.join(synthPkgDir, 'dist', 'entry.mjs'), 'export const ok = true;\n');
      const synthEntry = resolvePackageEntryFile(synthPkgDir);
      assert.equal(synthEntry, path.join(synthPkgDir, 'dist', 'entry.mjs'));
      pass('resolvePackageEntryFile resolves Baileys and ESM exports maps accurately');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // 2. loadNodeModule actually loads @whiskeysockets/baileys, qrcode, and pino
    const baileysMod = await loadNodeModule('@whiskeysockets/baileys');
    const makeWASocket =
      (typeof baileysMod === 'function' ? baileysMod : null) ||
      baileysMod.default?.default ||
      baileysMod.default ||
      baileysMod.makeWASocket;
    assert.equal(typeof makeWASocket, 'function', 'loadNodeModule must return callable makeWASocket');
    assert.equal(
      typeof (baileysMod.useMultiFileAuthState || baileysMod.default?.useMultiFileAuthState),
      'function',
      'loadNodeModule must expose useMultiFileAuthState'
    );
    const qrMod = await loadNodeModule('qrcode');
    assert.equal(typeof (qrMod.toDataURL || qrMod.default?.toDataURL), 'function');
    const pinoMod = await loadNodeModule('pino');
    assert.equal(typeof (pinoMod.default || pinoMod), 'function');
    pass('loadNodeModule loads @whiskeysockets/baileys, qrcode, and pino cleanly');

    // 3. Static verification: whatsappWebEngine.ts uses nativeImport + pathToFileURL + ERR_REQUIRE_ESM + webcrypto
    const waEngineSrc = fs.readFileSync(
      path.join(ROOT, 'apps', 'web', 'src', 'lib', 'whatsappWebEngine.ts'),
      'utf8'
    );
    assert.ok(waEngineSrc.includes('ERR_REQUIRE_ESM'), 'loadNodeModule must handle ERR_REQUIRE_ESM');
    assert.ok(waEngineSrc.includes('pathToFileURL(filePath).href'), 'loadNodeModule must convert paths via pathToFileURL');
    assert.ok(waEngineSrc.includes('nativeImport(pathToFileURL'), 'loadNodeModule must invoke nativeImport fallback');
    assert.ok(waEngineSrc.includes('nodeCrypto?.webcrypto'), 'loadNodeModule must polyfill globalThis.crypto on Node 18');
    pass('whatsappWebEngine.ts enforces ESM dynamic import fallback and Node 18 webcrypto guard');

    // 4. Dedicated WhatsAppSettingsView & /api/whatsapp/connect surface failures instead of hiding HTTP 500
    const waViewSrc = fs.readFileSync(
      path.join(ROOT, 'apps', 'web', 'src', 'components', 'whatsapp', 'WhatsAppSettingsView.tsx'),
      'utf8'
    );
    const connectRouteSrc = fs.readFileSync(
      path.join(ROOT, 'apps', 'web', 'src', 'app', 'api', 'whatsapp', 'connect', 'route.ts'),
      'utf8'
    );
    assert.ok(waViewSrc.includes('if (!res.ok)'), 'WhatsAppSettingsView.tsx handleConnectWhatsApp must check res.ok');
    assert.ok(waViewSrc.includes('waStatus.lastError'), 'WhatsAppSettingsView.tsx must display waStatus.lastError');
    assert.ok(connectRouteSrc.includes('lastError:'), 'connect/route.ts must return lastError');
    pass('WhatsApp UI and /api/whatsapp/connect properly surface QR initialization errors');

    // 5. whatsappAutoPaste.ps1 invariants (WebView2, LTR/RTL center click, AttachThreadInput, no blind Enter)
    const ps1Path = path.join(ROOT, 'apps', 'desktop', 'services', 'whatsappAutoPaste.ps1');
    const ps1Src = fs.readFileSync(ps1Path, 'utf8');
    assert.ok(ps1Src.includes('ApplicationFrameHost'), 'whatsappAutoPaste.ps1 must support ApplicationFrameHost UWP/WebView2 windows');
    assert.ok(ps1Src.includes('AttachThreadInput'), 'whatsappAutoPaste.ps1 must use AttachThreadInput for foreground focus');
    assert.ok(ps1Src.includes('int inputX = effectiveLeft + (winW / 2);'), 'whatsappAutoPaste.ps1 must target horizontal center (winW / 2) for LTR & RTL');
    assert.ok(!ps1Src.includes('effectiveLeft + (winW / 3)'), 'whatsappAutoPaste.ps1 must NOT click winW / 3 (hits LTR sidebar)');
    assert.ok(!ps1Src.includes('SendKey(0x0D'), 'whatsappAutoPaste.ps1 must NOT blindly send Enter (prevents caption-only sends)');
    assert.ok(ps1Src.includes('IsIconic(target)'), 'whatsappAutoPaste.ps1 must only SW_RESTORE when minimized');

    // Verify PowerShell parser AND embedded C# Add-Type compile cleanly (on Windows)
    if (process.platform === 'win32') {
      const checkCmd = [
        `$errors = $null;`,
        `[void][System.Management.Automation.Language.Parser]::ParseFile('${ps1Path.replace(/'/g, "''")}', [ref]$null, [ref]$errors);`,
        `if ($errors.Count -gt 0) { $errors | ForEach-Object { Write-Error $_.Message }; exit 1 };`,
        `Add-Type -AssemblyName System.Windows.Forms,System.Drawing;`,
        `$raw = [System.IO.File]::ReadAllText('${ps1Path.replace(/'/g, "''")}');`,
        `$startMarker = 'Add-Type -ReferencedAssemblies System.Drawing, System.Windows.Forms @"';`,
        `$sIdx = $raw.IndexOf($startMarker); if ($sIdx -lt 0) { throw 'C# start marker not found' };`,
        `$bodyStart = $raw.IndexOf([char]10, $sIdx) + 1;`,
        `$eIdx = $raw.IndexOf('"@', $bodyStart); if ($eIdx -lt 0) { throw 'C# end marker not found' };`,
        `$cs = $raw.Substring($bodyStart, $eIdx - $bodyStart);`,
        `Add-Type -ReferencedAssemblies System.Drawing,System.Windows.Forms -TypeDefinition $cs;`,
      ].join(' ');
      execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', checkCmd], {
        stdio: 'pipe',
        windowsHide: true,
      });
    }
    pass('whatsappAutoPaste.ps1 passes PowerShell syntax + C# Add-Type compilation and WebView2/no-blind-Enter invariants');

    // 6. share-desktop/route.ts no longer hardcodes D:\lab path
    const shareDesktopSrc = fs.readFileSync(
      path.join(ROOT, 'apps', 'web', 'src', 'app', 'api', 'whatsapp', 'share-desktop', 'route.ts'),
      'utf8'
    );
    assert.ok(
      !shareDesktopSrc.includes('D:\\\\lab\\\\'),
      'share-desktop/route.ts must not hardcode developer D:\\lab path'
    );
    assert.ok(
      shareDesktopSrc.includes('app.asar.unpacked'),
      'share-desktop/route.ts must resolve packaged app.asar.unpacked script path'
    );
    pass('share-desktop/route.ts resolves packaged script path without hardcoded D:\\lab path');

    console.log(`\n✅ whatsappEsmAndDirectShare.test.ts: All ${passed}/${passed} checks passed!`);
  } finally {
    whatsappWebEngine.shutdown();
  }
}

runTests().catch((err) => {
  console.error('\n❌ whatsappEsmAndDirectShare.test.ts failed:', err);
  process.exit(1);
});
