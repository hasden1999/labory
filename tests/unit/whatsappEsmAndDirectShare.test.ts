/**
 * Unit tests verifying:
 * 1. Baileys ESM dynamic import fallback in `whatsappWebEngine.ts` (for Node 18 / Electron Node 20.11).
 * 2. Settings page HTTP error handling & `lastError` banner visibility for WhatsApp QR pairing.
 * 3. `whatsappAutoPaste.ps1` v8.0 MSIX AppContainer & WebView2 safety:
 *    - Per-Monitor DPI awareness, pure in-memory clipboard (NO `SetFileDropList` / CF_HDROP),
 *      valid PNG re-encoding, sequential multi-page paste, hardware scan-code `SendInput` (`MapVirtualKey`),
 *      LTR/RTL-safe compose click, AttachThreadInput, and no blind Enter dispatch.
 * 4. `apps/desktop/main.js` `whatsapp:share-direct` does not steal focus back from WhatsApp after opening.
 * 5. Baileys 6.7.24 `400 bad-request` protocol hardening:
 *    - `sanitizeBaileysDeviceList` & `SanitizedUserDevicesCache` strip hosted device `99` / `isHosted`.
 *    - `resolveRecipientTargetFromLookup` preserves canonical PN JID and extracts LID separately.
 *    - `dispatchWithProtocolRecovery` recovers from companion-device `bad-request` via primary-only isolation
 *      and from PN `bad-request` via `@lid` fallback, and emits accurate Arabic errors (never blaming valid phones).
 * 6. `translateOutboxErrorToArabic` & `WhatsAppOutboxPanel.tsx` / `shareReportToWhatsApp.ts` direct-share images flow.
 *
 * Run with: npx tsx tests/unit/whatsappEsmAndDirectShare.test.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  canUseBaileys6LidAddressing,
  isBaileysProtocolRefusalError,
  loadNodeModule,
  normalizeLidJid,
  normalizeStandardPnJid,
  repairAdvDeviceSignatureIfNeeded,
  resolvePackageEntryFile,
  resolveRecipientTargetFromLookup,
  sanitizeBaileysDeviceList,
  SanitizedUserDevicesCache,
  sanitizeUSyncDeviceQueryResult,
  whatsappWebEngine,
} from '../../apps/web/src/lib/whatsappWebEngine';
import { translateOutboxErrorToArabic } from '../../apps/web/src/components/whatsapp/WhatsAppOutboxPanel';

const ROOT = path.resolve(__dirname, '..', '..');

async function runTests() {
  console.log('====================================================================');
  console.log('💬 WHATSAPP ESM LOADER, PROTOCOL HARDENING & DIRECT SHARE SUITE');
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

    // 5. whatsappAutoPaste.ps1 v8.0 invariants (MSIX AppContainer pure in-memory clipboard, DPI, SendInput, WebView2)
    const ps1Path = path.join(ROOT, 'apps', 'desktop', 'services', 'whatsappAutoPaste.ps1');
    const ps1Src = fs.readFileSync(ps1Path, 'utf8');
    assert.ok(ps1Src.includes('ApplicationFrameHost'), 'whatsappAutoPaste.ps1 must support ApplicationFrameHost UWP/WebView2 windows');
    assert.ok(ps1Src.includes('AttachThreadInput'), 'whatsappAutoPaste.ps1 must use AttachThreadInput for foreground focus');
    assert.ok(ps1Src.includes('int inputX = effectiveLeft + (winW / 2);'), 'whatsappAutoPaste.ps1 must target horizontal center (winW / 2) for LTR & RTL');
    assert.ok(!ps1Src.includes('effectiveLeft + (winW / 3)'), 'whatsappAutoPaste.ps1 must NOT click winW / 3 (hits LTR sidebar)');
    assert.ok(!ps1Src.includes('SendKey(0x0D'), 'whatsappAutoPaste.ps1 must NOT blindly send Enter (prevents caption-only sends)');
    assert.ok(ps1Src.includes('IsIconic(target)'), 'whatsappAutoPaste.ps1 must only SW_RESTORE when minimized');
    assert.ok(
      !/SetFileDropList\s*\(/.test(ps1Src),
      'whatsappAutoPaste.ps1 must NOT call SetFileDropList(...) (CF_HDROP fails inside MSIX AppContainer WhatsApp.Root)'
    );
    assert.ok(
      ps1Src.includes('SetProcessDpiAwarenessContext') && ps1Src.includes('SetProcessDPIAware'),
      'whatsappAutoPaste.ps1 must enable Per-Monitor DPI awareness with Win7 fallback'
    );
    assert.ok(
      ps1Src.includes('SendInput') && ps1Src.includes('MapVirtualKey'),
      'whatsappAutoPaste.ps1 must use SendInput with MapVirtualKey hardware scan codes for Arabic/English keyboard safety'
    );
    assert.ok(
      ps1Src.includes('EnsureValidPngBytes') && ps1Src.includes('LoadDetachedBitmap') && ps1Src.includes('PutSingleImageOnClipboard'),
      'whatsappAutoPaste.ps1 must re-encode non-PNG inputs to valid PNG bytes and clone detached Bitmaps for pure in-memory clipboard'
    );
    assert.ok(
      ps1Src.includes('for (int idx = 1; idx < totalImgs; idx++)'),
      'whatsappAutoPaste.ps1 must sequentially paste all additional report pages into WhatsApp media preview'
    );
    assert.ok(
      ps1Src.includes('DetectWhatsAppRtlLayout') &&
        ps1Src.includes('CaptureChatPaneVisualGrid') &&
        ps1Src.includes('PutUnicodeTextOnClipboard') &&
        ps1Src.includes('if (previewVerified && !noAutoSend)'),
      'whatsappAutoPaste.ps1 v9.0 must detect RTL/LTR layout, visually verify Media Preview opened, paste Unicode caption, and only send Enter when previewVerified'
    );

    // Verify PowerShell parser, embedded C# Add-Type compilation, INPUT struct size, and scan-code mapping on Windows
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
        `$inp = New-Object WaMasterAutomator+INPUT;`,
        `$sz = [System.Runtime.InteropServices.Marshal]::SizeOf($inp);`,
        `$expectedSz = if ([IntPtr]::Size -eq 8) { 40 } else { 28 };`,
        `if ($sz -ne $expectedSz) { throw "Unexpected INPUT struct size: $sz (expected $expectedSz)" };`,
        `$scanV = [WaMasterAutomator]::MapVirtualKey(0x56, 0);`,
        `if ($scanV -ne 0x2F) { throw "Unexpected VK_V scan code: $scanV" };`,
      ].join(' ');
      execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', checkCmd], {
        stdio: 'pipe',
        windowsHide: true,
      });
    }
    pass('whatsappAutoPaste.ps1 v9.0 passes PowerShell syntax, C# compile, INPUT struct layout & MSIX pure-memory clipboard invariants');

    // 6. share-desktop/route.ts no longer hardcodes D:\lab path & apps/desktop/main.js does not steal focus after opening WhatsApp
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

    const desktopMainSrc = fs.readFileSync(path.join(ROOT, 'apps', 'desktop', 'main.js'), 'utf8');
    const shareDirectIdx = desktopMainSrc.indexOf("ipcMain.handle('whatsapp:share-direct'");
    assert.ok(shareDirectIdx > 0, 'apps/desktop/main.js must define whatsapp:share-direct IPC handler');
    const shareDirectSlice = desktopMainSrc.slice(shareDirectIdx, shareDirectIdx + 7500);
    assert.ok(
      shareDirectSlice.includes('if (!opened) {\n      restoreMainWindowFocus();') ||
        shareDirectSlice.includes('if (!opened) {\r\n      restoreMainWindowFocus();'),
      'whatsapp:share-direct must only call restoreMainWindowFocus() when WhatsApp failed to open (!opened)'
    );
    assert.ok(
      shareDirectSlice.includes('tempPaths.length > 0\n        ? phoneOnlyUrl') ||
        shareDirectSlice.includes('tempPaths.length > 0\r\n        ? phoneOnlyUrl'),
      'whatsapp:share-direct must launch phoneOnlyUrl when images are attached so caption pastes into Media Preview'
    );
    pass('share-desktop/route.ts packaged path resolution & main.js WhatsApp focus preservation verified');

    // 7. sanitizeBaileysDeviceList & SanitizedUserDevicesCache strip hosted device 99 / isHosted
    const dirtyDevices = [
      { user: '9647801112233', device: 99 },
      { user: '9647801112233', device: '99' },
      { user: '9647801112233', device: 2, isHosted: true },
      { user: '9647801112233', device: 1 },
      { user: '9647801112233', device: 3, isHosted: false },
      { user: '9647801112233', device: -1 },
      { user: '', device: 1 },
      null,
    ];
    const cleanDevices = sanitizeBaileysDeviceList(dirtyDevices);
    assert.deepEqual(cleanDevices, [
      { user: '9647801112233', device: 1 },
      { user: '9647801112233', device: 3 },
    ]);

    const devCache = new SanitizedUserDevicesCache(60_000);
    devCache.set('9647801112233', dirtyDevices);
    assert.deepEqual(devCache.get('9647801112233'), [
      { user: '9647801112233', device: 1 },
      { user: '9647801112233', device: 3 },
    ]);
    // Primary-only empty array must remain cached and truthy so Baileys skips getUSyncDevices
    devCache.set('9647801112233', []);
    const primaryOnlyCached = devCache.get<any[]>('9647801112233');
    assert.ok(Array.isArray(primaryOnlyCached) && primaryOnlyCached.length === 0);
    devCache.del('9647801112233');
    assert.equal(devCache.get('9647801112233'), undefined);
    pass('sanitizeBaileysDeviceList & SanitizedUserDevicesCache strip hosted devices (99/isHosted) and support primary-only isolation');

    // 8. Recipient target normalization, LID extraction & protocol-refusal classification
    assert.equal(normalizeStandardPnJid('9647801112233:54@s.whatsapp.net'), '9647801112233@s.whatsapp.net');
    assert.equal(normalizeStandardPnJid('172427932593787@lid'), '');
    assert.equal(normalizeLidJid('172427932593787:12@lid'), '172427932593787@lid');
    assert.equal(normalizeLidJid('9647801112233@s.whatsapp.net'), '');

    const verifiedPnAndLid = resolveRecipientTargetFromLookup('9647801112233@s.whatsapp.net', [
      { exists: true, jid: '9647801112233@s.whatsapp.net', lid: '172427932593787@lid' },
    ]);
    assert.equal(verifiedPnAndLid.pnJid, '9647801112233@s.whatsapp.net');
    assert.equal(verifiedPnAndLid.lidJid, '172427932593787@lid');
    assert.equal(verifiedPnAndLid.registrationState, 'VERIFIED');

    const lidInJidField = resolveRecipientTargetFromLookup('9647801112233@s.whatsapp.net', [
      { exists: true, jid: '172427932593787@lid' },
    ]);
    assert.equal(lidInJidField.pnJid, '9647801112233@s.whatsapp.net', 'Canonical PN JID must be preserved when onWhatsApp returns @lid in jid');
    assert.equal(lidInJidField.lidJid, '172427932593787@lid');
    assert.equal(lidInJidField.registrationState, 'VERIFIED');

    const unregisteredTarget = resolveRecipientTargetFromLookup('9647809999999@s.whatsapp.net', []);
    assert.equal(unregisteredTarget.registrationState, 'UNREGISTERED');

    const unknownTarget = resolveRecipientTargetFromLookup('9647801112233@s.whatsapp.net', null);
    assert.equal(unknownTarget.registrationState, 'UNKNOWN');

    assert.equal(isBaileysProtocolRefusalError(Object.assign(new Error('bad-request'), { data: 400 })), true);
    assert.equal(isBaileysProtocolRefusalError(new Error('not-acceptable')), true);
    assert.equal(isBaileysProtocolRefusalError(new Error('Connection Closed')), false);
    assert.equal(canUseBaileys6LidAddressing('172427932593787:54@lid'), true);
    assert.equal(canUseBaileys6LidAddressing('172427932593787@lid'), false);
    assert.equal(canUseBaileys6LidAddressing('9647801112233:54@s.whatsapp.net'), false);
    pass('Recipient JID/LID resolution, registration state detection, and protocol-refusal classification verified');

    // 9. Behavioral recovery tests on whatsappWebEngine.sendMedia with mocked Baileys sockets
    const engineAny = whatsappWebEngine as any;
    const origSock = engineAny.sock;
    const origStatus = engineAny.status;
    const origCreds = engineAny.activeAuthCreds;
    const sampleImgBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);

    try {
      // 9a. Hosted device 99 filtered before sendMessage -> succeeds cleanly on attempt 1
      engineAny.userDevicesCache.flushAll();
      engineAny.resolvedTargetCache.clear();
      const sendCallsA: string[] = [];
      engineAny.status = 'CONNECTED';
      engineAny.activeAuthCreds = { me: { id: '9647800000001:54@s.whatsapp.net', lid: '172427932593787:54@lid' } };
      engineAny.sock = {
        authState: { creds: engineAny.activeAuthCreds },
        onWhatsApp: async () => [{ exists: true, jid: '9647801112233@s.whatsapp.net', lid: '222333444555666@lid' }],
        getUSyncDevices: async (jids: string[]) => {
          if (jids[0].includes('9647801112233')) {
            return [
              { user: '9647801112233', device: 99 },
              { user: '9647801112233', device: 1 },
            ];
          }
          return [{ user: '9647800000001', device: 99 }];
        },
        refreshMediaConn: async () => ({ hosts: [{ hostname: 'mmg.whatsapp.net' }] }),
        sendMessage: async (jid: string) => {
          sendCallsA.push(jid);
          // Verify hosted device 99 was already stripped from cache before sendMessage ran
          const targetCached = engineAny.userDevicesCache.get('9647801112233');
          assert.deepEqual(targetCached, [{ user: '9647801112233', device: 1 }]);
          const meCached = engineAny.userDevicesCache.get('9647800000001');
          assert.deepEqual(meCached, []);
          return { key: { id: 'msg-hosted-stripped' }, message: {} };
        },
      };
      const resA = await whatsappWebEngine.sendMedia({
        phone: '07801112233',
        mediaBuffer: sampleImgBuf,
        type: 'image',
        caption: 'تقرير',
        maxAttempts: 1,
      });
      assert.equal(resA.success, true);
      assert.equal(resA.messageId, 'msg-hosted-stripped');
      assert.deepEqual(sendCallsA, ['9647801112233@s.whatsapp.net']);

      // 9b. Companion device 400 bad-request -> Recovery B (primary-device-only cache) succeeds
      engineAny.userDevicesCache.flushAll();
      engineAny.resolvedTargetCache.clear();
      let attemptsB = 0;
      engineAny.sock = {
        authState: { creds: engineAny.activeAuthCreds },
        onWhatsApp: async () => [{ exists: true, jid: '9647802223344@s.whatsapp.net' }],
        getUSyncDevices: async () => [{ user: '9647802223344', device: 2 }],
        refreshMediaConn: async () => ({ hosts: [{ hostname: 'mmg.whatsapp.net' }] }),
        sendMessage: async (jid: string) => {
          attemptsB += 1;
          const cachedDevs = engineAny.userDevicesCache.get('9647802223344');
          if (attemptsB === 1) {
            assert.deepEqual(cachedDevs, [{ user: '9647802223344', device: 2 }]);
            throw Object.assign(new Error('bad-request'), { data: 400 });
          }
          assert.deepEqual(cachedDevs, [], 'Recovery B must isolate target to primary device only ([])');
          assert.deepEqual(engineAny.userDevicesCache.get('9647800000001'), [], 'Recovery B must isolate sender to primary device only ([])');
          return { key: { id: 'msg-primary-only-ok' }, message: {} };
        },
      };
      const resB = await whatsappWebEngine.sendMedia({
        phone: '9647802223344',
        mediaBuffer: sampleImgBuf,
        type: 'image',
        maxAttempts: 1,
      });
      assert.equal(resB.success, true);
      assert.equal(resB.messageId, 'msg-primary-only-ok');
      assert.equal(attemptsB, 2);

      // 9c. PN 400 bad-request -> Recovery C (@lid addressing fallback) succeeds
      engineAny.userDevicesCache.flushAll();
      engineAny.resolvedTargetCache.clear();
      const jidsTriedC: string[] = [];
      engineAny.sock = {
        authState: { creds: engineAny.activeAuthCreds },
        onWhatsApp: async () => [{ exists: true, jid: '9647803334455@s.whatsapp.net', lid: '333444555666777@lid' }],
        getUSyncDevices: async () => [],
        refreshMediaConn: async () => ({ hosts: [{ hostname: 'mmg.whatsapp.net' }] }),
        sendMessage: async (jid: string) => {
          jidsTriedC.push(jid);
          if (jid.endsWith('@s.whatsapp.net')) {
            throw Object.assign(new Error('bad-request'), { data: 400 });
          }
          return { key: { id: 'msg-lid-ok' }, message: {} };
        },
      };
      const resC = await whatsappWebEngine.sendMedia({
        phone: '9647803334455',
        mediaBuffer: sampleImgBuf,
        type: 'image',
        maxAttempts: 1,
      });
      assert.equal(resC.success, true);
      assert.equal(resC.messageId, 'msg-lid-ok');
      assert.equal(engineAny.preferLidForAccount, true, 'Successful PN->LID recovery must enable preferLidForAccount fast-path');
      assert.deepEqual(jidsTriedC, [
        '9647803334455@s.whatsapp.net',
        '9647803334455@s.whatsapp.net',
        '333444555666777@lid',
      ]);

      // 9d. Verified registered number with persistent 400 bad-request must NOT blame phone number
      engineAny.preferLidForAccount = false;
      engineAny.userDevicesCache.flushAll();
      engineAny.resolvedTargetCache.clear();
      engineAny.sock = {
        authState: { creds: engineAny.activeAuthCreds },
        onWhatsApp: async () => [{ exists: true, jid: '9647804445566@s.whatsapp.net', lid: '444555666777888@lid' }],
        getUSyncDevices: async () => [],
        refreshMediaConn: async () => ({ hosts: [{ hostname: 'mmg.whatsapp.net' }] }),
        sendMessage: async () => {
          throw Object.assign(new Error('bad-request'), { data: 400 });
        },
      };
      await assert.rejects(
        () =>
          whatsappWebEngine.sendMedia({
            phone: '9647804445566',
            mediaBuffer: sampleImgBuf,
            type: 'image',
            maxAttempts: 1,
          }),
        (err: any) => {
          const msg = String(err?.message || err);
          assert.ok(
            msg.includes('رفض خادم واتساب طلب الإرسال مؤقتاً'),
            `Verified number persistent bad-request must explain server refusal, got: ${msg}`
          );
          assert.ok(
            !msg.includes('غير صالح') && !msg.includes('غير مسجل'),
            `Verified number must NEVER be blamed as invalid/unregistered, got: ${msg}`
          );
          return true;
        }
      );

      // 9e. Confirmed unregistered number (onWhatsApp -> []) reports accurate unregistered message
      engineAny.userDevicesCache.flushAll();
      engineAny.resolvedTargetCache.clear();
      engineAny.sock = {
        authState: { creds: engineAny.activeAuthCreds },
        onWhatsApp: async () => [],
        getUSyncDevices: async () => [],
        refreshMediaConn: async () => ({ hosts: [{ hostname: 'mmg.whatsapp.net' }] }),
        sendMessage: async () => {
          throw Object.assign(new Error('bad-request'), { data: 400 });
        },
      };
      await assert.rejects(
        () =>
          whatsappWebEngine.sendMedia({
            phone: '9647805556677',
            mediaBuffer: sampleImgBuf,
            type: 'image',
            maxAttempts: 1,
          }),
        (err: any) => {
          const msg = String(err?.message || err);
          assert.ok(
            msg.includes('غير مسجل في واتساب'),
            `Confirmed unregistered number must report unregistered error, got: ${msg}`
          );
          return true;
        }
      );
      pass('whatsappWebEngine.sendMedia recovers from hosted device 99, companion bad-request, and PN->LID fallback accurately');
    } finally {
      engineAny.sock = origSock;
      engineAny.status = origStatus;
      engineAny.activeAuthCreds = origCreds;
      engineAny.preferLidForAccount = false;
      engineAny.userDevicesCache.flushAll();
      engineAny.resolvedTargetCache.clear();
    }

    // 10. Outbox error translation & direct-share-with-images UI/client flow
    const badReqAr = translateOutboxErrorToArabic('bad-request');
    assert.ok(
      badReqAr.includes('رفض خادم واتساب') && !badReqAr.includes('رقم الهاتف غير صالح') && !badReqAr.includes('غير مسجل في واتساب'),
      `translateOutboxErrorToArabic('bad-request') must NOT falsely report invalid/unregistered phone, got: ${badReqAr}`
    );
    const unregAr = translateOutboxErrorToArabic('not on whatsapp');
    assert.ok(
      unregAr.includes('رقم الهاتف غير صالح أو غير مسجل في واتساب'),
      `translateOutboxErrorToArabic('not on whatsapp') must report unregistered phone, got: ${unregAr}`
    );
    const backendAr = 'رفض خادم واتساب طلب الإرسال مؤقتاً (400: bad-request) رغم صحة الرقم';
    assert.equal(translateOutboxErrorToArabic(backendAr), backendAr);

    const outboxPanelSrc = fs.readFileSync(
      path.join(ROOT, 'apps', 'web', 'src', 'components', 'whatsapp', 'WhatsAppOutboxPanel.tsx'),
      'utf8'
    );
    assert.ok(
      outboxPanelSrc.includes('shareReportToWhatsApp') && outboxPanelSrc.includes('bypassWhatsAppWeb: true'),
      'WhatsAppOutboxPanel.tsx direct share must invoke shareReportToWhatsApp with bypassWhatsAppWeb: true to attach report images'
    );

    const shareReportSrc = fs.readFileSync(
      path.join(ROOT, 'apps', 'web', 'src', 'lib', 'shareReportToWhatsApp.ts'),
      'utf8'
    );
    assert.ok(
      shareReportSrc.includes('bypassWhatsAppWeb?: boolean') && shareReportSrc.includes('tryCopyDataUrlImageToBrowserClipboard'),
      'shareReportToWhatsApp.ts must support bypassWhatsAppWeb and browser clipboard image fallback'
    );
    pass('Outbox error translation & direct-share image flow verified (bad-request never falsely blames valid phone)');

    // 11. Cryptographic ADV deviceSignature [6,6] -> [6,1] repair + executeUSyncQuery hosted-device sanitizer
    const libsignalMod = await loadNodeModule('libsignal');
    const bProto = baileysMod.proto || baileysMod.default?.proto;
    const bCurve = baileysMod.Curve || baileysMod.default?.Curve;
    const bGenPub = baileysMod.generateSignalPubKey || baileysMod.default?.generateSignalPubKey;
    const bEncDevId = baileysMod.encodeSignedDeviceIdentity || baileysMod.default?.encodeSignedDeviceIdentity;

    const fakeIdentity = bCurve.generateKeyPair();
    const fakeAccountKey = bCurve.generateKeyPair();
    const detailsBytes = Buffer.from(
      bProto.ADVDeviceIdentity.encode({
        rawId: 12345678,
        timestamp: 1796725766,
        keyIndex: 7,
        accountType: bProto.ADVEncryptionType.HOSTED, // 1 = Meta Business Cloud coexistence
        deviceType: bProto.ADVEncryptionType.E2EE,    // 0 = E2EE linked companion device
      }).finish()
    );
    const accSig = Buffer.from(
      bCurve.sign(fakeAccountKey.private, Buffer.concat([Buffer.from([6, 0]), detailsBytes, fakeIdentity.public]))
    );
    // Reproduce Baileys 6.7.24's buggy [6, 6] signature
    const buggyDevSig66 = Buffer.from(
      bCurve.sign(
        fakeIdentity.private,
        Buffer.concat([Buffer.from([6, 6]), detailsBytes, fakeIdentity.public, fakeAccountKey.public])
      )
    );
    const syntheticCreds: any = {
      signedIdentityKey: fakeIdentity,
      account: {
        details: detailsBytes.toString('base64'),
        accountSignatureKey: Buffer.from(fakeAccountKey.public).toString('base64'),
        accountSignature: accSig.toString('base64'),
        deviceSignature: buggyDevSig66.toString('base64'),
      },
    };
    const msg61 = Buffer.concat([Buffer.from([6, 1]), detailsBytes, fakeIdentity.public, fakeAccountKey.public]);
    assert.equal(
      libsignalMod.curve.verifySignature(bGenPub(fakeIdentity.public), msg61, buggyDevSig66),
      false,
      'Buggy [6,6] signature must fail strict [6,1] verification before repair'
    );

    const repair1 = repairAdvDeviceSignatureIfNeeded(syntheticCreds, baileysMod, libsignalMod);
    assert.equal(repair1.repaired, true, 'repairAdvDeviceSignatureIfNeeded must repair buggy [6,6] signature');
    assert.equal(repair1.reason, 'replaced_buggy_6_6_with_6_1');

    const wireEncoded = bEncDevId(syntheticCreds.account, true);
    const wireDecoded = bProto.ADVSignedDeviceIdentity.decode(wireEncoded);
    assert.equal(
      libsignalMod.curve.verifySignature(
        bGenPub(fakeIdentity.public),
        msg61,
        Buffer.from(wireDecoded.deviceSignature)
      ),
      true,
      'Repaired <device-identity> wire stanza must pass strict [6,1] cryptographic verification'
    );

    const repair2 = repairAdvDeviceSignatureIfNeeded(syntheticCreds, baileysMod, libsignalMod);
    assert.equal(repair2.repaired, false, 'Second repair call must be idempotent');
    assert.equal(repair2.reason, 'already_valid_6_1');

    const usyncSanitized = sanitizeUSyncDeviceQueryResult({
      list: [
        {
          id: '115148576559272@lid',
          devices: {
            deviceList: [
              { id: 0, keyIndex: 1 },
              { id: 5, keyIndex: 2 },
              { id: 99, keyIndex: 3 },
              { id: 12, keyIndex: 4, isHosted: true },
            ],
          },
        },
      ],
    });
    assert.deepEqual(
      usyncSanitized.list[0].devices.deviceList.map((d: any) => d.id),
      [0, 5],
      'sanitizeUSyncDeviceQueryResult must strip hosted devices (id=99 and isHosted=true)'
    );
    pass('ADV deviceSignature [6,6]->[6,1] cryptographic repair & USync hosted-device filter verified');

    // 12. Auto-send on Save/Merge/Print wiring in UnifiedActionBar.tsx & patients/page.tsx
    const actionBarSrc = fs.readFileSync(
      path.join(ROOT, 'apps', 'web', 'src', 'widgets', 'unified-workspace', 'ui', 'UnifiedActionBar.tsx'),
      'utf8'
    );
    assert.ok(
      actionBarSrc.includes('const triggerAutoWhatsAppIfEligible = useCallback') &&
        actionBarSrc.includes('autoSentSampleKeyRef.current === dedupKey') &&
        actionBarSrc.includes('triggerAutoWhatsAppIfEligible(synced, preSaveSnap)') &&
        actionBarSrc.includes('triggerAutoWhatsAppIfEligible(merged, preMergeSnap)') &&
        actionBarSrc.includes('triggerAutoWhatsAppIfEligible(target, prePrintSnap)') &&
        (actionBarSrc.includes('if (!silent && !skipAutoWhatsApp) {\n          triggerAutoWhatsAppIfEligible(finalSample') ||
          actionBarSrc.includes('if (!silent && !skipAutoWhatsApp) {\r\n          triggerAutoWhatsAppIfEligible(finalSample')) &&
        (actionBarSrc.match(/skipAutoWhatsApp:\s*true/g) || []).length >= 3,
      'UnifiedActionBar.tsx must trigger deduplicated WhatsApp Web auto-send across Save, Merge, Print, and non-silent Create without double-sending on manual WhatsApp/Barcode/Receipt'
    );
    const patientsPageSrc = fs.readFileSync(
      path.join(ROOT, 'apps', 'web', 'src', 'app', 'patients', 'page.tsx'),
      'utf8'
    );
    assert.ok(
      (patientsPageSrc.match(/autoSendReportViaWhatsAppWeb\(/g) || []).length >= 2,
      'patients/page.tsx must trigger autoSendReportViaWhatsAppWeb on both Save Results and Print auto-sync'
    );
    pass('Auto-send on Save, Merge, and Print wiring verified across UnifiedActionBar and Patients page');

    console.log(`\n✅ whatsappEsmAndDirectShare.test.ts: All ${passed}/${passed} checks passed!`);
  } finally {
    whatsappWebEngine.shutdown();
  }
}

runTests().catch((err) => {
  console.error('\n❌ whatsappEsmAndDirectShare.test.ts failed:', err);
  process.exit(1);
});
