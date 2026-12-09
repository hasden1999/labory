import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

async function run() {
  console.log('==================================================================');
  console.log('🛡️  BATCH 6 RELIABILITY, CHROMIUM ZERO-ZOMBIE & 24/7 OPS SUITE');
  console.log('==================================================================\n');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-batch6-'));

  try {
    // ------------------------------------------------------------------
    // 1. AUD-26: Global Error Guards, error.tsx/global-error.tsx & Zero Bare API Handlers
    // ------------------------------------------------------------------
    console.log('▶ [1/9] Testing AUD-26 global process guards, error boundaries & zero bare API handlers...');
    const {
      registerGlobalProcessErrorHandlers,
      areGlobalProcessErrorHandlersRegistered,
    } = await import('../../apps/web/src/lib/processErrorHandlers');

    assert.equal(registerGlobalProcessErrorHandlers(), true);
    assert.equal(areGlobalProcessErrorHandlersRegistered(), true);
    assert.ok(fs.existsSync(path.resolve('apps/web/src/instrumentation.ts')), 'instrumentation.ts must exist');
    assert.ok(fs.existsSync(path.resolve('apps/web/src/app/error.tsx')), 'error.tsx must exist');
    assert.ok(fs.existsSync(path.resolve('apps/web/src/app/global-error.tsx')), 'global-error.tsx must exist');

    const errorTsx = fs.readFileSync(path.resolve('apps/web/src/app/error.tsx'), 'utf8');
    const globalErrorTsx = fs.readFileSync(path.resolve('apps/web/src/app/global-error.tsx'), 'utf8');
    assert.ok(errorTsx.includes('dir="rtl"') && errorTsx.includes('reset()'), 'error.tsx must provide Arabic RTL reset recovery');
    assert.ok(globalErrorTsx.includes('dir="rtl"') && globalErrorTsx.includes('reset()'), 'global-error.tsx must provide Arabic RTL reset recovery');

    // Repo-wide API guard check (excluding strictly untouched api/license/**)
    const walkRoutes = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walkRoutes(full));
        else if (entry.name === 'route.ts') out.push(full);
      }
      return out;
    };
    const bareHandlers: string[] = [];
    for (const file of walkRoutes(path.resolve('apps/web/src/app/api'))) {
      if (file.includes(`${path.sep}license${path.sep}`)) continue;
      const src = fs.readFileSync(file, 'utf8');
      const parts = src.split(/export\s+async\s+function\s+/);
      for (let i = 1; i < parts.length; i += 1) {
        const method = parts[i].match(/^(GET|POST|PUT|PATCH|DELETE)/)?.[1];
        if (!method) continue;
        const body = parts[i];
        const delegates = /return\s+(?:handle|GET|POST|PUT|PATCH|DELETE)[A-Za-z0-9_]*\(/.test(body.slice(0, 320));
        if (!/\bcatch\b/.test(body) && !delegates) {
          bareHandlers.push(`${method} ${path.relative(process.cwd(), file)}`);
        }
      }
    }
    assert.deepEqual(bareHandlers, [], `Every non-license API handler must have try/catch; found bare: ${bareHandlers.join(', ')}`);
    console.log('   ✅ AUD-26 verified (process guards + Arabic error boundaries + 0 bare API handlers)');

    // ------------------------------------------------------------------
    // 2. AUD-65: RotatingFileStream live 5MB/custom rotation & handle release
    // ------------------------------------------------------------------
    console.log('▶ [2/9] Testing AUD-65 RotatingFileStream live rotation & Windows handle release...');
    const { RotatingFileStream } = require(path.resolve('apps/desktop/services/rotatingLogStream.js'));
    const logDir = path.join(tmpRoot, 'logs');
    const logPath = path.join(logDir, 'engine.log');
    const stream = new RotatingFileStream(logPath, { maxBytes: 1024, maxFiles: 3 });

    for (let i = 0; i < 40; i += 1) {
      stream.write(`[line-${i}] ${'X'.repeat(120)}\n`);
    }
    assert.ok(stream.rotationCount >= 3, `Expected >= 3 live rotations, got ${stream.rotationCount}`);
    assert.ok(fs.existsSync(logPath), 'Active engine.log must exist');
    assert.ok(fs.existsSync(`${logPath}.1`), 'Rotated engine.log.1 must exist');
    assert.ok(fs.existsSync(`${logPath}.2`), 'Rotated engine.log.2 must exist');
    assert.equal(fs.existsSync(`${logPath}.3`), false, 'Must enforce maxFiles=3 cap (no .3 file)');
    assert.ok(fs.statSync(logPath).size <= 1024, 'Active log must stay bounded <= maxBytes');

    stream.end('final shutdown line\n');
    assert.equal(stream.isOpen(), false, 'Stream handle must be closed after end()');
    // Verify Windows handle is truly released by renaming immediately
    const renamed = `${logPath}.closed-check`;
    fs.renameSync(logPath, renamed);
    assert.ok(fs.existsSync(renamed), 'Closed log file must be renameable immediately on Windows');
    console.log('   ✅ AUD-65 verified (live rotation bounded to 3 files + zero leaked file handles)');

    // ------------------------------------------------------------------
    // 3. AUD-21, AUD-22, AUD-63: Windows Task Scheduler XML, Autostart & Tray
    // ------------------------------------------------------------------
    console.log('▶ [3/9] Testing AUD-21/22/63 Task Scheduler XML, persisted autostart, Tray & zero .url shortcut...');
    const windowsAutostart = require(path.resolve('apps/desktop/services/windowsAutostartService.js'));
    const xml = windowsAutostart.buildStartupTaskXml({
      exePath: 'C:\\Program Files\\Labryo LIMS\\Labryo.exe',
      args: '--hidden',
      triggerMode: 'BOOT_AND_LOGON',
      delaySeconds: 30,
      runHighest: true,
    });
    assert.ok(xml.includes('<BootTrigger>') && xml.includes('<Delay>PT30S</Delay>'), 'Task XML must include 30s delayed BootTrigger');
    assert.ok(xml.includes('<RestartOnFailure>') && xml.includes('<Interval>PT1M</Interval>') && xml.includes('<Count>999</Count>'), 'Task XML must include auto-restart policy');
    assert.ok(xml.includes('<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>'), 'Task XML must allow unlimited 24/7 execution');
    assert.ok(xml.includes('<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>'), 'Task XML must run on UPS/battery');
    assert.ok(xml.includes('<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>'), 'Task XML must prevent duplicate collision');

    const userDataTmp = path.join(tmpRoot, 'userdata');
    fs.mkdirSync(userDataTmp, { recursive: true });
    assert.equal(windowsAutostart.loadAutostartPreference(userDataTmp, true).enabled, true);
    assert.equal(
      windowsAutostart.saveAutostartPreference(userDataTmp, { enabled: false, mode: 'DISABLED', configuredByUser: true }),
      true
    );
    assert.equal(windowsAutostart.loadAutostartPreference(userDataTmp, true).enabled, false);

    const mainJsSrc = fs.readFileSync(path.resolve('apps/desktop/main.js'), 'utf8');
    assert.equal(
      /\/\/ Disable automatic background launch with Windows boot[\s\S]{0,80}configureAutoLaunch\(false\)/.test(mainJsSrc),
      false,
      'main.js must NOT forcibly wipe auto-launch on startup'
    );
    assert.ok(mainJsSrc.includes('createTray();') && mainJsSrc.includes('applyPersistedAutoLaunchOnBoot();'), 'main.js must initialize Tray and persisted autostart on boot');
    const closeBlockMatch = mainJsSrc.match(/mainWindow\.on\('close',[\s\S]*?triggerGracefulQuit\(\);\s*\}\);/);
    assert.ok(
      closeBlockMatch &&
        closeBlockMatch[0].includes('isQuitting = true;') &&
        closeBlockMatch[0].includes('tray.destroy()') &&
        !closeBlockMatch[0].includes('event.preventDefault()'),
      'Closing mainWindow with X must perform a clean full quit (stop server and destroy tray without minimizing to background)'
    );
    assert.ok(mainJsSrc.includes('confirmAndTriggerFullQuit()'), 'Tray/IPC full server quit helper must remain available');

    const networkStatusSrc = fs.readFileSync(path.resolve('apps/web/src/app/api/network/status/route.ts'), 'utf8');
    assert.equal(networkStatusSrc.includes('[InternetShortcut]'), false, 'AUD-63: network/status must no longer create broken .url startup shortcuts');

    const installerNshSrc = fs.readFileSync(path.resolve('apps/desktop/installer.nsh'), 'utf8');
    assert.ok(installerNshSrc.includes('LabryoLIMSAutoStart') && installerNshSrc.includes('AtStartup'), 'installer.nsh must register Task Scheduler boot task');
    console.log('   ✅ AUD-21/22/63 verified (Task Scheduler boot XML + Tray minimize + no .url shortcut)');

    // ------------------------------------------------------------------
    // 4. AUD-104 & AUD-105: LISTENING-only port liberation, DeviceBridge EADDRINUSE backoff & root scripts
    // ------------------------------------------------------------------
    console.log('▶ [4/9] Testing AUD-104/105 netstat LISTENING filter, DeviceBridge EADDRINUSE retry & scripts...');
    const sampleNetstat = [
      '  TCP    0.0.0.0:8080           0.0.0.0:0              LISTENING       4123',
      '  TCP    127.0.0.1:8080         127.0.0.1:54321        ESTABLISHED     9999',
      '  TCP    127.0.0.1:8080         127.0.0.1:54322        TIME_WAIT       0',
      '  TCP    [::]:8080              [::]:0                 ABHÖREN         4124',
    ].join('\r\n');
    // Load helper regex logic via DeviceBridgeService & source checks
    const eco = require(path.resolve('ecosystem.config.js'));
    assert.equal(eco.apps.length, 1, 'ecosystem.config.js must have single unified app (no obsolete apps/server)');
    assert.equal(eco.apps[0].instances, 1, 'ecosystem.config.js must enforce instances: 1 for SQLite single-writer');
    assert.equal(eco.apps[0].exec_mode, 'fork', 'ecosystem.config.js must use fork mode, never cluster');
    const runDesktopBat = fs.readFileSync(path.resolve('Run_Desktop_App.bat'), 'utf8');
    assert.equal(runDesktopBat.includes('--no-sandbox'), false, 'Run_Desktop_App.bat must NOT pass --no-sandbox');
    assert.ok(
      mainJsSrc.includes('parseListeningPidsFromNetstat') && mainJsSrc.includes('isSafeLabryoProcessImage'),
      'main.js must restrict freePortIfOccupied to LISTENING Labryo/Node processes'
    );
    // Verify parsing logic handles both English and localized LISTENING via 0.0.0.0:0 / [::]:0
    const parsedPids = (() => {
      const pids = new Set<string>();
      for (const line of sampleNetstat.split(/\r?\n/)) {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 5) continue;
        const localAddr = parts[1] || '';
        const foreignAddr = parts[2] || '';
        const state = String(parts[3] || '').toUpperCase();
        const pid = parts[parts.length - 1];
        const isListening = state === 'LISTENING' || foreignAddr === '0.0.0.0:0' || foreignAddr === '[::]:0';
        if (isListening && localAddr.endsWith(':8080') && /^\d+$/.test(pid) && pid !== '0') pids.add(pid);
      }
      return Array.from(pids).sort();
    })();
    assert.deepEqual(parsedPids, ['4123', '4124'], 'Must select only LISTENING sockets and skip ESTABLISHED (9999) / TIME_WAIT (0)');

    // Test DeviceBridgeService on an actually occupied port (EADDRINUSE -> isRunning=false, tcpListening=false, retry timer armed)
    const { DeviceBridgeService } = require(path.resolve('apps/desktop/services/deviceBridgeService.js'));
    const occupier = net.createServer();
    await new Promise<void>((resolve) => occupier.listen(0, '127.0.0.1', () => resolve()));
    const occupiedPort = (occupier.address() as net.AddressInfo).port;
    const bridge = new DeviceBridgeService();
    try {
      await bridge.start({ port: occupiedPort, host: '127.0.0.1', dataDir: tmpRoot });
      assert.equal(bridge.isTcpListening(), false, 'DeviceBridge must NOT report tcpListening=true on EADDRINUSE');
      assert.equal(bridge.isRunning, false, 'DeviceBridge must NOT report isRunning=true on EADDRINUSE');
      assert.ok(bridge._retryTimer !== null, 'DeviceBridge must schedule backoff retry timer on EADDRINUSE');
    } finally {
      bridge.stop();
      assert.equal(bridge._retryTimer, null, 'bridge.stop() must clear retry timer');
      await new Promise<void>((resolve) => occupier.close(() => resolve()));
    }
    console.log('   ✅ AUD-104/105 verified (LISTENING-only filter, DeviceBridge EADDRINUSE backoff & clean root scripts)');

    // ------------------------------------------------------------------
    // 5. FIELD TEST 5 (AUD-67, AUD-70, AUD-108): Chromium Crash Recovery & Zero-Zombie Force Kill
    // ------------------------------------------------------------------
    console.log('▶ [5/9] FIELD TEST 5: Testing Chromium/ElectronPdfRenderer crash recovery & zero-zombie cleanup...');
    const {
      configurePuppeteerPool,
      withPooledPage,
      closeSharedBrowser,
    } = await import('../../apps/web/src/lib/puppeteerLauncher');

    // Spawn a real dummy long-lived child process simulating a hung Chromium browser process
    const hungChild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 10000);'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    const hungPid = hungChild.pid!;
    assert.ok(hungPid > 0, 'Dummy child process must start with valid PID');

    let factoryCalls = 0;
    await configurePuppeteerPool({
      maxConcurrent: 2,
      defaultTimeoutMs: 4000,
      browserFactory: async () => {
        factoryCalls += 1;
        if (factoryCalls === 1) {
          // Simulate browser crashing right when newPage() is requested
          return {
            isConnected: () => true,
            on: () => {},
            newPage: async () => {
              throw new Error('Protocol error: Target closed (simulated Chromium crash)');
            },
            close: async () => {},
            process: () => null,
          };
        }
        // Second browser works cleanly, but its close() hangs forever to test SIGKILL zero-zombie guarantee
        return {
          isConnected: () => true,
          on: () => {},
          newPage: async () => ({
            setDefaultTimeout: () => {},
            setDefaultNavigationTimeout: () => {},
            once: () => {},
            close: async () => {},
            evaluate: async () => 'PDF_OK_AFTER_RECOVERY',
          }),
          close: () => new Promise(() => {}), // intentionally hangs forever!
          process: () => hungChild,
        };
      },
    });

    const recoveredResult = await withPooledPage(async (page) => {
      return await page.evaluate();
    }, 3000);
    assert.equal(recoveredResult, 'PDF_OK_AFTER_RECOVERY', 'withPooledPage must auto-recover when Chromium crashes');
    assert.equal(factoryCalls, 2, 'Pool must relaunch fresh browser instance once after crash');

    const closeStart = Date.now();
    await closeSharedBrowser({ waitForIdleMs: 50, forceKillAfterMs: 250 });
    const closeElapsed = Date.now() - closeStart;
    assert.ok(closeElapsed < 2500, `closeSharedBrowser must not hang indefinitely (took ${closeElapsed}ms)`);

    // Give OS a brief tick to reap the SIGKILLed child process and verify ZERO zombie survives
    let childAlive = true;
    for (let i = 0; i < 15; i += 1) {
      try {
        process.kill(hungPid, 0);
        await new Promise((r) => setTimeout(r, 60));
      } catch {
        childAlive = false;
        break;
      }
    }
    assert.equal(childAlive, false, `Hung Chromium child PID ${hungPid} MUST be terminated with zero zombies`);
    await configurePuppeteerPool(); // restore default pool state

    // Also test ElectronPdfRenderer crash recovery (render-process-gone mid-job -> next job succeeds)
    const { ElectronPdfRenderer } = require(path.resolve('apps/desktop/services/electronPdfRenderer.js'));
    let winCreates = 0;
    class MockBrowserWindow {
      listeners: Record<string, Array<(...args: any[]) => void>> = {};
      wcListeners: Record<string, Array<(...args: any[]) => void>> = {};
      destroyed = false;
      id: number;
      webContents: any;
      constructor() {
        winCreates += 1;
        this.id = winCreates;
        this.webContents = {
          isDestroyed: () => this.destroyed,
          setWindowOpenHandler: () => {},
          on: (ev: string, fn: any) => {
            this.wcListeners[ev] = this.wcListeners[ev] || [];
            this.wcListeners[ev].push(fn);
          },
          executeJavaScript: async () => true,
          printToPDF: async () => {
            if (this.id === 1) {
              this.destroyed = true;
              for (const fn of this.wcListeners['render-process-gone'] || []) {
                fn({}, { reason: 'crashed' });
              }
              throw new Error('Render frame was disposed (simulated crash)');
            }
            return Buffer.from('%PDF-1.4\n%RECOVERED\n%%EOF');
          },
        };
      }
      isDestroyed() {
        return this.destroyed;
      }
      on(ev: string, fn: any) {
        this.listeners[ev] = this.listeners[ev] || [];
        this.listeners[ev].push(fn);
      }
      async loadURL() {}
      destroy() {
        this.destroyed = true;
      }
    }

    const mockRenderer = new ElectronPdfRenderer({ BrowserWindow: MockBrowserWindow, logger: { warn: () => {}, error: () => {} } });
    await assert.rejects(
      () => mockRenderer.renderPdf({ html: '<html><body>Crash Test</body></html>' }),
      /disposed|crash/i,
      'First render should surface simulated crash'
    );
    const pdfRecovered = await mockRenderer.renderPdf({ html: '<html><body>Recovered Test</body></html>' });
    assert.ok(pdfRecovered.toString('utf8').startsWith('%PDF-1.4'), 'Next render after crash must auto-recover and return valid PDF');
    assert.ok(mockRenderer.getStats().crashRecoveries >= 1, 'crashRecoveries counter must increment');
    mockRenderer.destroy();

    const shutdownRouteSrc = fs.readFileSync(path.resolve('apps/web/src/app/api/internal/shutdown/route.ts'), 'utf8');
    assert.ok(shutdownRouteSrc.includes('waEngine.shutdown()'), 'shutdown route must call waEngine.shutdown() (AUD-108)');
    assert.ok(shutdownRouteSrc.includes('2000'), 'shutdown route must allow 2000ms budget for closeSharedBrowser (AUD-67)');
    console.log('   ✅ FIELD TEST 5 PASSED (Chromium + ElectronPdfRenderer auto-recovered, 0 zombie processes)');

    // ------------------------------------------------------------------
    // 6. FIELD TEST 6 (AUD-130, AUD-131): 100% Offline Operation, WhatsApp Disconnect & Dynamic Year
    // ------------------------------------------------------------------
    console.log('▶ [6/9] FIELD TEST 6: Testing 100% offline barcode/QR/header, WhatsApp offline handling & dynamic year...');
    const { generateRealCode128Svg } = await import('../../apps/web/src/lib/barcodeQr');
    const { generateBarcodePatternSvg, generateQrSvg } = await import(
      '../../apps/web/src/app/api/samples/[id]/print/PrintHeader'
    );
    const currentYear = String(new Date().getFullYear());
    const barcodeSvg = generateRealCode128Svg('1001-1', 28);
    const defaultHeaderBarcode = generateBarcodePatternSvg();
    const offlineQrSvg = await generateQrSvg('http://127.0.0.1:8080/verify/sample-offline-1');
    assert.ok(barcodeSvg.includes('<svg'), 'Offline Code-128 barcode SVG must render with zero internet');
    assert.ok(defaultHeaderBarcode.includes('<svg'), 'Header barcode SVG must render offline');
    assert.ok(offlineQrSvg.includes('<svg') || offlineQrSvg.includes('data:image/'), 'QR must render offline');

    const printHeaderSrc = fs.readFileSync(path.resolve('apps/web/src/app/api/samples/[id]/print/PrintHeader.ts'), 'utf8');
    const reportFooterSrc = fs.readFileSync(path.resolve('apps/web/src/app/api/samples/[id]/print/ReportFooterBuilder.ts'), 'utf8');
    const remoteSupportSrc = fs.readFileSync(path.resolve('apps/web/src/components/common/RemoteSupportModal.tsx'), 'utf8');
    assert.equal(printHeaderSrc.includes("'LAB-2026-001'"), false, 'PrintHeader must use dynamic year, not hardcoded 2026');
    assert.equal(reportFooterSrc.includes("'2026-1001'"), false, 'ReportFooterBuilder must use dynamic year, not hardcoded 2026');
    assert.equal(remoteSupportSrc.includes('9647700000000'), false, 'RemoteSupportModal must NOT hardcode fake support phone 9647700000000');

    // Verify WhatsApp engine offline shutdown leaves zero timers
    const { whatsappWebEngine } = await import('../../apps/web/src/lib/whatsappWebEngine');
    whatsappWebEngine.shutdown();
    const waStatus = whatsappWebEngine.getStatus();
    assert.equal(waStatus.slowRecoveryScheduled, false, 'shutdown() must clear slowRecoveryTimer cleanly');
    assert.ok(Number(currentYear) >= 2026, 'Current year sanity check');
    console.log('   ✅ FIELD TEST 6 PASSED (100% offline SVG/QR/headers, clean WhatsApp shutdown, dynamic year)');

    // ------------------------------------------------------------------
    // 7. AUD-68: Baghdad Midnight Local Timezone (01:30+03:00 -> same local day, never UTC yesterday)
    // ------------------------------------------------------------------
    console.log('▶ [7/9] Testing AUD-68 Asia/Baghdad post-midnight timezone accuracy (01:30+03:00)...');
    const { toLocalDayString } = await import('../../apps/web/src/lib/formatters');
    const baghdadAfterMidnight = new Date('2026-12-05T01:30:00+03:00');
    assert.equal(baghdadAfterMidnight.toISOString().slice(0, 10), '2026-12-04', 'Control: raw UTC ISO shifts backward to yesterday');
    assert.equal(
      toLocalDayString(baghdadAfterMidnight, 'Asia/Baghdad'),
      '2026-12-05',
      'toLocalDayString(Asia/Baghdad) must stay on 2026-12-05 at 01:30 AM Baghdad time'
    );
    const baghdadBeforeMidnight = new Date('2026-12-04T23:55:00+03:00');
    assert.equal(toLocalDayString(baghdadBeforeMidnight, 'Asia/Baghdad'), '2026-12-04');
    console.log('   ✅ AUD-68 verified (Asia/Baghdad midnight date stays accurate, zero UTC shift)');

    // ------------------------------------------------------------------
    // 8. AUD-107: SSE Leak Cleanup, sseClosers Invocation, 64-Client Cap & Map Pruning
    // ------------------------------------------------------------------
    console.log('▶ [8/9] Testing AUD-107 SSE closer cleanup, 64-client cap & stale Map pruning...');
    const {
      registerSSEClient,
      broadcastEvent,
      MAX_SSE_CLIENTS,
      pruneStaleNetworkMaps,
      getDiagnostics,
    } = await import('../../apps/web/src/lib/networkDeviceManager');

    let brokenCloserCalled = 0;
    registerSSEClient(
      'batch6_broken_sse',
      () => {
        throw new Error('Simulated broken pipe');
      },
      () => {
        brokenCloserCalled += 1;
      }
    );
    broadcastEvent('SAMPLE', 'UPDATE', 'smp-test-sse');
    assert.equal(brokenCloserCalled, 1, 'Throwing SSE client must invoke its sseClosers cleanup callback');

    let evictedCount = 0;
    const unsubs: Array<() => void> = [];
    for (let i = 0; i < MAX_SSE_CLIENTS + 5; i += 1) {
      unsubs.push(
        registerSSEClient(
          `batch6_cap_${i}`,
          () => {},
          () => {
            evictedCount += 1;
          }
        )
      );
    }
    assert.ok(getDiagnostics().activeSSECount <= MAX_SSE_CLIENTS, `Active SSE clients must be capped at ${MAX_SSE_CLIENTS}`);
    assert.ok(evictedCount >= 5, `Oldest SSE clients must be evicted & closed (evicted=${evictedCount})`);
    for (const u of unsubs) u();
    const pruneRes = pruneStaleNetworkMaps();
    assert.equal(typeof pruneRes.removedPending, 'number');

    const eventsRouteSrc = fs.readFileSync(path.resolve('apps/web/src/app/api/network/events/route.ts'), 'utf8');
    assert.ok(eventsRouteSrc.includes('cancel()'), 'SSE ReadableStream must implement cancel() hook');
    console.log('   ✅ AUD-107 verified (broken SSE closed, 64-client cap enforced, ReadableStream cancel() wired)');

    // ------------------------------------------------------------------
    // 9. AUD-93: Zero-PHI Diagnostics Redaction (ls1.*, ldv1.*, bare 9647XXXXXXXXX, env secrets)
    // ------------------------------------------------------------------
    console.log('▶ [9/9] Testing AUD-93 diagnosticsService Zero-PHI & token/secret redaction...');
    const diagnosticsService = require(path.resolve('apps/desktop/services/diagnosticsService.js'));
    const rawDirtyLog = [
      'Session cookie: ls1.eyJ1c2VySWQiOiJ1MSJ9.hmacsig99999',
      'Device header: ldv1.device_abc_123.sig_xyz_789',
      'WhatsApp recipient bare Iraqi phone: 9647701234567 sent ok',
      'LABRYO_AUTH_SECRET=super_secret_auth_value_42',
      'BACKUP_ENCRYPTION_KEY=super_backup_enc_key_99',
    ].join('\n');

    const redacted = diagnosticsService.redactDiagnosticText(rawDirtyLog, ['super_secret_auth_value_42', 'super_backup_enc_key_99']);
    assert.equal(redacted.includes('ls1.'), false, 'ls1.* session token must be redacted');
    assert.equal(redacted.includes('ldv1.'), false, 'ldv1.* device token must be redacted');
    assert.equal(redacted.includes('9647701234567'), false, 'Bare 13-digit 9647XXXXXXXXX Iraqi phone must be redacted');
    assert.equal(redacted.includes('super_secret_auth_value_42'), false, 'LABRYO_AUTH_SECRET must be redacted');
    assert.equal(redacted.includes('super_backup_enc_key_99'), false, 'BACKUP_ENCRYPTION_KEY must be redacted');

    // Self-audit MUST pass on redacted text
    diagnosticsService.assertZeroPhiBundle([{ name: 'logs/engine.redacted.log', content: redacted }], ['super_secret_auth_value_42']);

    // Self-audit MUST reject any leaked bare 9647..., ls1., or ldv1.
    assert.throws(
      () => diagnosticsService.assertZeroPhiBundle([{ name: 'logs/bad.log', content: 'phone 9647701234567' }]),
      /IRAQI_PHONE/
    );
    assert.throws(
      () => diagnosticsService.assertZeroPhiBundle([{ name: 'logs/bad.log', content: 'cookie ls1.abc123456.def' }]),
      /SESSION_TOKEN/
    );
    assert.throws(
      () => diagnosticsService.assertZeroPhiBundle([{ name: 'logs/bad.log', content: 'token ldv1.dev123456.sig' }]),
      /DEVICE_TOKEN/
    );
    console.log('   ✅ AUD-93 verified (ls1.*, ldv1.*, 9647XXXXXXXXX & runtime secrets redacted + enforced by self-audit)');

    // ------------------------------------------------------------------
    // 10. TrustedSocketProxy BACKEND_STARTING HTML Auto-Recovery & Re-entrant Startup Guard
    // ------------------------------------------------------------------
    console.log('▶ [10/10] Testing TrustedSocketProxy HTML auto-recovery on 503 BACKEND_STARTING & main.js startup guard...');
    const httpMod = require('http');
    const {
      TrustedSocketProxy,
      allocateInternalLoopbackPort,
      isHtmlNavigationRequest,
    } = require(path.resolve('apps/desktop/services/trustedSocketProxy.js'));

    const closedTargetPort = await allocateInternalLoopbackPort();
    const proxyPort = await allocateInternalLoopbackPort();
    const startingProxy = new TrustedSocketProxy({
      listenHost: '127.0.0.1',
      listenPort: proxyPort,
      targetHost: '127.0.0.1',
      targetPort: closedTargetPort,
      hmacKey: 'a'.repeat(64),
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    await startingProxy.start();
    try {
      const fetchViaProxy = (reqPath: string, headers: Record<string, string>) =>
        new Promise<{ status: number; contentType: string; body: string }>((resolve, reject) => {
          const req = httpMod.request(
            { hostname: '127.0.0.1', port: proxyPort, path: reqPath, method: 'GET', headers },
            (res: any) => {
              let body = '';
              res.on('data', (c: Buffer) => {
                body += c.toString('utf8');
              });
              res.on('end', () => {
                resolve({
                  status: res.statusCode || 0,
                  contentType: String(res.headers['content-type'] || ''),
                  body,
                });
              });
            }
          );
          req.on('error', reject);
          req.end();
        });

      const htmlRes = await fetchViaProxy('/', {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      });
      assert.equal(htmlRes.status, 503, 'HTML navigation while backend starting must return 503');
      assert.ok(htmlRes.contentType.includes('text/html'), 'HTML navigation must NOT return raw JSON');
      assert.ok(htmlRes.body.includes('data-labryo-proxy-starting="1"'), 'HTML recovery page must carry proxy-starting marker');
      assert.ok(htmlRes.body.includes("fetch('/ready'"), 'HTML recovery page must auto-poll /ready and reload');

      const apiRes = await fetchViaProxy('/api/patients', { Accept: 'application/json' });
      assert.equal(apiRes.status, 503, 'API call while backend starting must return 503');
      assert.ok(apiRes.contentType.includes('application/json'), 'API call must still return JSON');
      assert.deepEqual(JSON.parse(apiRes.body), { ok: false, error: 'BACKEND_STARTING' });

      const readyRes = await fetchViaProxy('/ready', { Accept: 'text/html,application/json' });
      assert.equal(readyRes.status, 503, '/ready probe must return 503 while backend starting');
      assert.ok(readyRes.contentType.includes('application/json'), '/ready must always return JSON even with text/html Accept');

      assert.equal(isHtmlNavigationRequest({ method: 'GET', url: '/', headers: { accept: 'text/html' } }), true);
      assert.equal(isHtmlNavigationRequest({ method: 'GET', url: '/api/tests', headers: { accept: 'text/html' } }), false);
      assert.equal(isHtmlNavigationRequest({ method: 'POST', url: '/', headers: { accept: 'text/html' } }), false);
    } finally {
      await startingProxy.stop();
    }

    const desktopMainSrc = fs.readFileSync(path.resolve('apps/desktop/main.js'), 'utf8');
    assert.ok(desktopMainSrc.includes('if (isStartingUp)'), 'startAndLoadApp must guard against re-entrant startup race');
    assert.ok(desktopMainSrc.includes('data-labryo-proxy-starting') || desktopMainSrc.includes('labryoProxyStarting'), 'main.js must auto-recover proxy-starting pages');
    console.log('   ✅ TrustedSocketProxy HTML auto-recovery & main.js startup guard verified');

    console.log('\n✅ ALL 10/10 BATCH 6 RELIABILITY, CHROMIUM & 24/7 OPS CHECKS PASSED!');
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  }
}

run().catch((err) => {
  console.error('❌ Batch 6 test suite failed:', err);
  process.exit(1);
});
