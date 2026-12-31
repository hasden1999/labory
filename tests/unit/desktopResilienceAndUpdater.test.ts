import assert from 'node:assert';
import fs from 'node:fs';
import http from 'node:http';
import Module from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..', '..');
const DESKTOP_DIR = path.join(ROOT, 'apps', 'desktop');

function readDesktopFile(...parts: string[]): string {
  return fs.readFileSync(path.join(DESKTOP_DIR, ...parts), 'utf8');
}

function listenServer(server: net.Server | http.Server, port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        resolve(addr.port);
      } else {
        reject(new Error('Failed resolving server port'));
      }
    });
  });
}

function closeServer(server: net.Server | http.Server, sockets?: Set<net.Socket>): Promise<void> {
  return new Promise((resolve) => {
    if (sockets) {
      for (const s of sockets) {
        try {
          s.destroy();
        } catch {}
      }
      sockets.clear();
    }
    if (typeof (server as any).closeAllConnections === 'function') {
      try {
        (server as any).closeAllConnections();
      } catch {}
    }
    server.close(() => resolve());
  });
}

async function getFreeEphemeralPort(): Promise<number> {
  const probe = net.createServer();
  const port = await listenServer(probe, 0, '127.0.0.1');
  await closeServer(probe);
  return port;
}

async function testMainJsBehavioralAndSecurity() {
  console.log('▶ [1/5] Testing main.js behavioral resilience (secret, fast port probe, protocol allowlist, temp PHI purge)...');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-desktop-resilience-'));
  const origLoad = (Module as any)._load;
  const origEnvSecret = process.env.LABRYO_DEVICE_SECRET;

  let updateServiceRequiredAtLoad = false;
  const mainJsPath = path.join(DESKTOP_DIR, 'main.js');
  const updateServicePath = path.join(DESKTOP_DIR, 'services', 'updateService.js');

  const registeredIpcHandlers = new Map<string, (...args: any[]) => any>();
  const registeredIpcListeners = new Map<string, (...args: any[]) => any>();
  const openedExternalUrls: string[] = [];

  (Module as any)._load = function (request: string, parent: any, isMain: boolean) {
    if (request === 'electron') {
      return {
        app: {
          getVersion: () => '2.4.5',
          getName: () => 'Labryo LIMS',
          getPath: (name: string) => (name === 'userData' ? path.join(tmpRoot, 'userData') : tmpRoot),
          getAppPath: () => DESKTOP_DIR,
          isPackaged: false,
          disableHardwareAcceleration: () => {},
          commandLine: { appendSwitch: () => {} },
          requestSingleInstanceLock: () => true,
          whenReady: () => new Promise(() => {}), // Stay pending so module import has zero background spawns
          on: () => {},
          quit: () => {},
        },
        BrowserWindow: class {},
        ipcMain: {
          handle: (channel: string, handler: (...args: any[]) => any) => registeredIpcHandlers.set(channel, handler),
          on: (channel: string, handler: (...args: any[]) => any) => registeredIpcListeners.set(channel, handler),
        },
        shell: {
          openExternal: (url: string) => {
            openedExternalUrls.push(url);
            return Promise.resolve();
          },
        },
        dialog: {},
        Tray: class {},
        Menu: { buildFromTemplate: () => ({}) },
        nativeImage: { createEmpty: () => ({}) },
        Notification: { isSupported: () => false },
        powerMonitor: { on: () => {} },
        screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1440, height: 900 } }), on: () => {} },
      };
    }
    if (request === './services/updateService' || request === updateServicePath) {
      updateServiceRequiredAtLoad = true;
    }
    return origLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[require.resolve(mainJsPath)];
    const mainExports = require(mainJsPath);

    // 1a. Lazy-load updateService check (MUST NOT be eagerly required at T0)
    assert.strictEqual(
      updateServiceRequiredAtLoad,
      false,
      'updateService must NOT be eagerly required at T0 during main.js load'
    );

    // 1b. Per-install persistent LABRYO_DEVICE_SECRET
    const dataDir = path.join(tmpRoot, 'data');
    delete process.env.LABRYO_DEVICE_SECRET;
    const secret1 = mainExports.ensureDeviceSealSecret(dataDir);
    assert.match(secret1, /^[0-9a-f]{64}$/, 'ensureDeviceSealSecret must generate a 32-byte (64 hex chars) secret');
    assert.strictEqual(process.env.LABRYO_DEVICE_SECRET, secret1, 'process.env.LABRYO_DEVICE_SECRET must be set');
    const keyFile = path.join(dataDir, 'secrets', 'device_seal.key');
    assert.ok(fs.existsSync(keyFile), 'device_seal.key must be persisted under <dataDir>/secrets/');
    assert.strictEqual(fs.readFileSync(keyFile, 'utf8').trim(), secret1);

    // Calling again must return the exact same persistent secret
    const secret2 = mainExports.ensureDeviceSealSecret(dataDir);
    assert.strictEqual(secret2, secret1, 'ensureDeviceSealSecret must reload the same persisted secret');

    // 1c. Fast <1ms-class bind probe in resolveAvailablePort (eliminates ~1,050ms sequential timeout)
    const freePort = await getFreeEphemeralPort();
    const t0 = performance.now();
    const freeRes = await mainExports.resolveAvailablePort(freePort);
    const elapsedMs = performance.now() - t0;
    assert.deepStrictEqual(freeRes, { port: freePort, alreadyRunning: false });
    assert.ok(
      elapsedMs < 250,
      `resolveAvailablePort on a free port took ${elapsedMs.toFixed(1)}ms (expected <250ms, old connect probe was ~1050ms)`
    );

    // Occupied by non-Labryo wildcard listener -> must detect EADDRINUSE and fall back cleanly
    // Pass an explicit ephemeral free fallback port so running a live Labryo instance on :8080
    // never causes false-positive reuse in FALLBACK_PORTS.
    const occupiedSockets = new Set<net.Socket>();
    const occupiedServer = net.createServer((sock) => {
      occupiedSockets.add(sock);
      sock.on('close', () => occupiedSockets.delete(sock));
      sock.end();
    });
    const occupiedPort = await listenServer(occupiedServer, 0, '0.0.0.0');
    const freeFallbackPort = await getFreeEphemeralPort();
    try {
      const fbRes = await mainExports.resolveAvailablePort(occupiedPort, [freeFallbackPort]);
      assert.strictEqual(fbRes.port, freeFallbackPort, 'Occupied external port must trigger fallback port selection');
      assert.strictEqual(fbRes.alreadyRunning, false);
    } finally {
      await closeServer(occupiedServer, occupiedSockets);
    }

    // Occupied by healthy Labryo /ready endpoint -> must reuse with alreadyRunning: true
    const healthyServer = http.createServer((req, res) => {
      if (req.url?.startsWith('/ready')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ready: true }));
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    const healthyPort = await listenServer(healthyServer, 0, '0.0.0.0');
    try {
      const reuseRes = await mainExports.resolveAvailablePort(healthyPort);
      assert.deepStrictEqual(reuseRes, { port: healthyPort, alreadyRunning: true });
    } finally {
      await closeServer(healthyServer);
    }

    // 1d. Protocol allowlist (setWindowOpenHandler & open-external)
    assert.strictEqual(
      mainExports.parseAllowedExternalUrl('https://github.com/hasden1999/lab-releases/releases/latest'),
      'https://github.com/hasden1999/lab-releases/releases/latest'
    );
    assert.strictEqual(mainExports.parseAllowedExternalUrl('http://192.168.1.50:8080/connect'), 'http://192.168.1.50:8080/connect');
    assert.strictEqual(mainExports.parseAllowedExternalUrl('mailto:support@labryo.com'), 'mailto:support@labryo.com');

    const blockedUrls = [
      'file:///C:/Windows/System32/calc.exe',
      'file://192.168.1.2/share/evil.exe',
      'smb://192.168.1.2/share/doc.pdf',
      '\\\\192.168.1.2\\share\\evil.exe',
      '//evil.host/share/payload.exe',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'ms-msdt:/id PCWDiagnostic',
      '',
    ];
    for (const bad of blockedUrls) {
      assert.strictEqual(mainExports.parseAllowedExternalUrl(bad), null, `Must block dangerous URL: ${bad}`);
    }

    // Also verify open-external IPC handler enforces the same allowlist
    const openExternalListener = registeredIpcListeners.get('open-external');
    assert.ok(openExternalListener, 'open-external IPC listener must be registered');
    openExternalListener({}, 'file:///C:/Windows/win.ini');
    openExternalListener({}, 'javascript:alert(1)');
    openExternalListener({}, 'mailto:lab@example.com');
    assert.deepStrictEqual(openedExternalUrls, ['mailto:lab@example.com']);

    // 1d-2. Main window navigation boundary guard (prevents GitHub 404 / external links from trapping the Electron window)
    assert.strictEqual(
      mainExports.isAllowedMainWindowUrl('http://127.0.0.1:8080/system', { isLanClientMode: false, webPort: 8080 }),
      true
    );
    assert.strictEqual(
      mainExports.isAllowedMainWindowUrl('http://localhost:8085/connect', { isLanClientMode: false, webPort: 8085 }),
      true
    );
    assert.strictEqual(
      mainExports.isAllowedMainWindowUrl('data:text/html;charset=utf-8,<h1>Recovery</h1>', { isLanClientMode: false, webPort: 8080 }),
      true
    );
    assert.strictEqual(
      mainExports.isAllowedMainWindowUrl('about:blank', { isLanClientMode: false, webPort: 8080 }),
      true
    );
    assert.strictEqual(
      mainExports.isAllowedMainWindowUrl('blob:http://127.0.0.1:8080/550e8400-e29b-41d4', { isLanClientMode: false, webPort: 8080 }),
      true
    );
    assert.strictEqual(
      mainExports.isAllowedMainWindowUrl(
        'https://github.com/hasden1999/lab-releases/releases/download/v2.5.5-beta.1/Labryo.LIMS.Client.Setup.2.5.5-beta.1.exe',
        { isLanClientMode: false, webPort: 8080 }
      ),
      false,
      'Host mainWindow MUST NEVER navigate to external GitHub URLs'
    );
    assert.strictEqual(
      mainExports.isAllowedMainWindowUrl('http://127.0.0.1:9999/other', { isLanClientMode: false, webPort: 8080 }),
      false,
      'Host mainWindow MUST reject unrelated localhost ports'
    );
    assert.strictEqual(
      mainExports.isAllowedMainWindowUrl('file:///C:/Windows/win.ini', { isLanClientMode: false, webPort: 8080 }),
      false
    );
    assert.strictEqual(
      mainExports.isAllowedMainWindowUrl('blob:https://evil.example/payload', { isLanClientMode: false, webPort: 8080 }),
      false
    );
    // LAN Client mode allows paired server origin & exact bundled setup HTML, blocks GitHub and arbitrary hosts/files
    const mockSetupUrl = 'file:///C:/Program%20Files/Labryo%20Client/resources/app.asar.unpacked/services/lanClientSetup.html';
    assert.strictEqual(
      mainExports.isAllowedMainWindowUrl('http://192.168.1.20:8080/connect', {
        isLanClientMode: true,
        lanServerOrigin: 'http://192.168.1.20:8080',
        setupFileUrl: mockSetupUrl,
      }),
      true
    );
    assert.strictEqual(
      mainExports.isAllowedMainWindowUrl(
        'file:///c:/Program%20Files/Labryo%20Client/resources/app.asar.unpacked/services/lanClientSetup.html?retry=1',
        {
          isLanClientMode: true,
          lanServerOrigin: 'http://192.168.1.20:8080',
          setupFileUrl: mockSetupUrl,
        }
      ),
      true
    );
    assert.strictEqual(
      mainExports.isAllowedMainWindowUrl('https://github.com/hasden1999/lab-releases', {
        isLanClientMode: true,
        lanServerOrigin: 'http://192.168.1.20:8080',
        setupFileUrl: mockSetupUrl,
      }),
      false
    );
    assert.strictEqual(
      mainExports.isAllowedMainWindowUrl('http://192.168.1.99:8080/', {
        isLanClientMode: true,
        lanServerOrigin: 'http://192.168.1.20:8080',
        setupFileUrl: mockSetupUrl,
      }),
      false
    );
    assert.strictEqual(
      mainExports.isAllowedMainWindowUrl('file:///C:/evil.html', {
        isLanClientMode: true,
        lanServerOrigin: 'http://192.168.1.20:8080',
        setupFileUrl: mockSetupUrl,
      }),
      false
    );

    // 1e. Temp PHI cleanup (purgeLabryoTempReports)
    const fakeTemp = path.join(tmpRoot, 'fake-temp');
    const legacyReports = path.join(fakeTemp, 'labryo_reports');
    fs.mkdirSync(legacyReports, { recursive: true });
    fs.writeFileSync(path.join(legacyReports, 'patient_report.png'), 'png');
    fs.writeFileSync(path.join(fakeTemp, 'labryo_wa_12345_1.png'), 'png');
    fs.writeFileSync(path.join(fakeTemp, 'labryo-wa-12345-1.png'), 'png');
    fs.writeFileSync(path.join(fakeTemp, 'labryo_wa_caption_12345.txt'), 'secret caption');
    fs.writeFileSync(path.join(fakeTemp, 'labryo-wa-share.log'), 'phone=0770');
    fs.writeFileSync(path.join(fakeTemp, 'labryo-whatsapp-paste.log'), 'phone=0770');
    fs.writeFileSync(path.join(fakeTemp, 'labryo-preload.log'), 'url');
    const unrelatedFile = path.join(fakeTemp, 'other-app-file.txt');
    fs.writeFileSync(unrelatedFile, 'keep-me');

    const removed = mainExports.purgeLabryoTempReports(fakeTemp);
    assert.ok(removed >= 6, `Expected at least 6 temp PHI artifacts purged, got ${removed}`);
    assert.strictEqual(fs.existsSync(legacyReports), false, 'labryo_reports dir must be deleted');
    assert.strictEqual(fs.existsSync(path.join(fakeTemp, 'labryo_wa_12345_1.png')), false);
    assert.strictEqual(fs.existsSync(path.join(fakeTemp, 'labryo-wa-12345-1.png')), false);
    assert.strictEqual(fs.existsSync(path.join(fakeTemp, 'labryo_wa_caption_12345.txt')), false);
    assert.strictEqual(fs.existsSync(path.join(fakeTemp, 'labryo-wa-share.log')), false);
    assert.strictEqual(fs.existsSync(path.join(fakeTemp, 'labryo-whatsapp-paste.log')), false);
    assert.strictEqual(fs.existsSync(path.join(fakeTemp, 'labryo-preload.log')), false);
    assert.strictEqual(fs.existsSync(unrelatedFile), true, 'Unrelated temp files must NOT be touched');

    // 1e-2. Thermal barcode print pageSize (microns), landscape=false, scaleFactor=100, and viewportSize
    assert.deepStrictEqual(
      mainExports.resolvePrintPageSize('http://127.0.0.1:8080/api/barcode/test-label?widthMm=50&heightMm=25'),
      { width: 50000, height: 25000 },
      'resolvePrintPageSize must return exact micron dimensions for /api/barcode/test-label (not undefined)'
    );
    assert.deepStrictEqual(
      mainExports.resolvePrintPageSize(
        'http://127.0.0.1:8080/api/samples/s1/barcode?widthMm=40&heightMm=30',
        { width: 50, height: 25 }
      ),
      { width: 50000, height: 25000 },
      'Explicit pageSizeMm object must take precedence and convert to microns'
    );
    assert.deepStrictEqual(
      mainExports.resolvePrintPageSize('http://127.0.0.1:8080/api/samples/s1/barcode'),
      { width: 50000, height: 25000 },
      'Barcode route without explicit size must default to 50x25mm in microns'
    );
    assert.strictEqual(
      mainExports.resolvePrintPageSize('http://127.0.0.1:8080/api/samples/s1/print?paperSize=A5'),
      'A5'
    );
    assert.strictEqual(
      mainExports.resolvePrintPageSize('http://127.0.0.1:8080/api/samples/s1/receipt'),
      'A5'
    );

    const barcodePrintBuilt = mainExports.buildElectronPrintOptions(
      'http://127.0.0.1:8080/api/barcode/test-label?widthMm=50&heightMm=25&autoprint=1',
      { silent: true, deviceName: 'MFLABEL DT426B', pageSizeMm: { width: 50, height: 25 } }
    );
    assert.strictEqual(barcodePrintBuilt.isBarcodePrint, true);
    assert.strictEqual(barcodePrintBuilt.cleanUrl.includes('autoprint'), false);
    assert.deepStrictEqual(barcodePrintBuilt.electronPrintOpts.pageSize, { width: 50000, height: 25000 });
    assert.strictEqual(barcodePrintBuilt.electronPrintOpts.scaleFactor, 100);
    assert.strictEqual(barcodePrintBuilt.electronPrintOpts.landscape, false);
    assert.deepStrictEqual(barcodePrintBuilt.electronPrintOpts.margins, { marginType: 'none' });
    assert.ok(
      barcodePrintBuilt.viewportSize &&
        barcodePrintBuilt.viewportSize.width >= 180 &&
        barcodePrintBuilt.viewportSize.width <= 200 &&
        barcodePrintBuilt.viewportSize.height >= 90 &&
        barcodePrintBuilt.viewportSize.height <= 105,
      `Expected ~189x95 px viewport for 50x25mm label, got ${JSON.stringify(barcodePrintBuilt.viewportSize)}`
    );

    // 1e-2b. Thermal barcode driver compatibility modes (FORCE_LANDSCAPE, USE_DRIVER_DEFAULTS) & 90° rotation
    const barcodeForceLandscape = mainExports.buildElectronPrintOptions(
      'http://127.0.0.1:8080/api/barcode/test-label?widthMm=50&heightMm=25&driverMode=FORCE_LANDSCAPE',
      {
        silent: true,
        deviceName: 'Xprinter XP-365B',
        pageSizeMm: { width: 50, height: 25 },
        barcodeDriverMode: 'FORCE_LANDSCAPE',
      }
    );
    assert.strictEqual(barcodeForceLandscape.isBarcodePrint, true);
    assert.strictEqual(barcodeForceLandscape.electronPrintOpts.landscape, true);
    assert.deepStrictEqual(
      barcodeForceLandscape.electronPrintOpts.pageSize,
      { width: 25000, height: 50000 },
      'FORCE_LANDSCAPE must pass short-edge width x long-edge height to avoid Windows GDI double rotation'
    );
    assert.ok(
      barcodeForceLandscape.viewportSize && barcodeForceLandscape.viewportSize.width > barcodeForceLandscape.viewportSize.height,
      'FORCE_LANDSCAPE must keep horizontal viewport for HTML rendering'
    );

    const barcodeDriverDefaults = mainExports.buildElectronPrintOptions(
      'http://127.0.0.1:8080/api/barcode/test-label?widthMm=50&heightMm=25&driverMode=USE_DRIVER_DEFAULTS',
      {
        silent: true,
        deviceName: 'LABEL 8',
        pageSizeMm: { width: 50, height: 25 },
        barcodeDriverMode: 'USE_DRIVER_DEFAULTS',
      }
    );
    assert.strictEqual(barcodeDriverDefaults.isBarcodePrint, true);
    assert.strictEqual(barcodeDriverDefaults.electronPrintOpts.pageSize, undefined);
    assert.strictEqual(barcodeDriverDefaults.electronPrintOpts.landscape, undefined);
    assert.strictEqual(
      barcodeDriverDefaults.electronPrintOpts.scaleFactor,
      undefined,
      'USE_DRIVER_DEFAULTS must omit scaleFactor so Chromium/Windows thermal drivers do not trigger silent orientation/scaling mismatch'
    );
    assert.deepStrictEqual(
      barcodeDriverDefaults.electronPrintOpts.margins,
      { marginType: 'custom', top: 0, bottom: 0, left: 0, right: 0 },
      'USE_DRIVER_DEFAULTS must pass zero custom margins matching proven thermal driver behavior'
    );
    assert.ok(barcodeDriverDefaults.viewportSize && barcodeDriverDefaults.viewportSize.width >= 180);

    const barcodeRotated90 = mainExports.buildElectronPrintOptions(
      'http://127.0.0.1:8080/api/samples/s1/barcode?widthMm=50&heightMm=25&rotation=90',
      {
        silent: true,
        deviceName: 'LABEL 8',
        pageSizeMm: { width: 50, height: 25 },
        barcodeRotationDeg: 90,
      }
    );
    assert.deepStrictEqual(
      barcodeRotated90.electronPrintOpts.pageSize,
      { width: 25000, height: 50000 },
      '90° rotation on 50x25 must swap physical pageSize to 25x50mm'
    );
    assert.strictEqual(barcodeRotated90.electronPrintOpts.landscape, false);
    assert.ok(
      barcodeRotated90.viewportSize && barcodeRotated90.viewportSize.height > barcodeRotated90.viewportSize.width,
      '90° rotation must produce tall viewport matching rotated CSS page'
    );

    const verticalRollRotated90 = mainExports.buildElectronPrintOptions(
      'http://127.0.0.1:8080/api/samples/s1/barcode?widthMm=25&heightMm=50&rotation=90',
      {
        silent: true,
        pageSizeMm: { width: 25, height: 50 },
        barcodeRotationDeg: 90,
      }
    );
    assert.deepStrictEqual(
      verticalRollRotated90.electronPrintOpts.pageSize,
      { width: 25000, height: 50000 },
      'Vertical 25x50 roll with 90° rotation must NOT double-swap pageSize'
    );

    const reportPrintBuilt = mainExports.buildElectronPrintOptions(
      'http://127.0.0.1:8080/api/samples/s1/print?paperSize=A4',
      { silent: true, paperSize: 'A4', deviceName: 'Canon LBP6030' }
    );
    assert.strictEqual(reportPrintBuilt.isBarcodePrint, false);
    assert.strictEqual(reportPrintBuilt.electronPrintOpts.pageSize, 'A4');
    assert.strictEqual(reportPrintBuilt.viewportSize, null);

    // 1e-3. ElectronPdfRenderer.printUrl resizes hidden window for barcode viewport and restores 840x1122 afterwards
    const { ElectronPdfRenderer } = require(path.join(DESKTOP_DIR, 'services', 'electronPdfRenderer.js'));
    const resizeCalls: Array<[number, number]> = [];
    const zoomCalls: number[] = [];
    let printedOptsSeen: any = null;
    class FakePrintWindow {
      webContents = {
        setWindowOpenHandler: () => {},
        setZoomFactor: (factor: number) => {
          zoomCalls.push(factor);
        },
        on: () => {},
        executeJavaScript: async () => true,
        print: (opts: any, cb: (ok: boolean, reason?: string) => void) => {
          printedOptsSeen = opts;
          cb(true, '');
        },
      };
      on() {}
      isDestroyed() { return false; }
      setContentSize(w: number, h: number) { resizeCalls.push([w, h]); }
      async loadURL() {}
      destroy() {}
    }
    const pdfRenderer = new ElectronPdfRenderer({ BrowserWindow: FakePrintWindow, logger: { warn() {} } });
    const printRes = await pdfRenderer.printUrl(
      barcodePrintBuilt.cleanUrl,
      barcodePrintBuilt.electronPrintOpts,
      { viewportSize: barcodePrintBuilt.viewportSize }
    );
    assert.strictEqual(printRes.success, true);
    assert.deepStrictEqual(printedOptsSeen.pageSize, { width: 50000, height: 25000 });
    assert.ok(
      zoomCalls.length >= 1 && zoomCalls.every((z) => z === 1),
      `ElectronPdfRenderer.printUrl must force zoomFactor=1 to prevent OS DPI magnification, got ${JSON.stringify(zoomCalls)}`
    );
    assert.deepStrictEqual(
      resizeCalls,
      [
        [barcodePrintBuilt.viewportSize.width, barcodePrintBuilt.viewportSize.height],
        [840, 1122],
      ],
      'ElectronPdfRenderer.printUrl must resize hidden window to label viewport and restore 840x1122 in finally'
    );
    await pdfRenderer.destroy();

    // 1e-4. Black-screen elimination & seamless reveal coordination
    const themeDir = path.join(tmpRoot, 'theme-ud');
    fs.mkdirSync(themeDir, { recursive: true });
    assert.strictEqual(
      mainExports.resolveMainWindowBackgroundColor(themeDir),
      '#f8fafc',
      'Default mainWindow backgroundColor must match Clean Clinical Light theme (#f8fafc), never dark/black #090d16'
    );
    fs.writeFileSync(path.join(themeDir, 'ui-theme.json'), JSON.stringify({ theme: 'dark' }), 'utf8');
    assert.strictEqual(
      mainExports.resolveMainWindowBackgroundColor(themeDir),
      '#0b1120',
      'Persisted dark theme must resolve #0b1120 backgroundColor'
    );
    assert.ok(
      mainExports.REVEAL_SAFETY_FALLBACK_MS >= 6000,
      'Safety reveal timeout must be >= 6000ms (never premature 2000ms black-screen flash)'
    );

    // Verify createCoordinatedWindowRevealer ignores premature dom-ready and reveals on ready-to-show + ui-ready
    const winOnceListeners: Record<string, (...args: any[]) => void> = {};
    const wcOnceListeners: Record<string, (...args: any[]) => void> = {};
    const fakeRevealWin = {
      once: (ev: string, fn: (...args: any[]) => void) => {
        winOnceListeners[ev] = fn;
      },
      webContents: {
        once: (ev: string, fn: (...args: any[]) => void) => {
          wcOnceListeners[ev] = fn;
        },
      },
    };
    const revealReasons: string[] = [];
    const revealer = mainExports.createCoordinatedWindowRevealer({
      win: fakeRevealWin,
      onReveal: (reason: string) => revealReasons.push(reason),
      safetyTimeoutMs: 5000,
      finishLoadGraceMs: 400,
      readyToShowGraceMs: 150,
    });
    // Premature dom-ready MUST NOT reveal the window
    wcOnceListeners['dom-ready']?.();
    assert.strictEqual(revealReasons.length, 0, 'dom-ready alone must NOT prematurely reveal unpainted mainWindow');
    // ERR_ABORTED (-3) must NOT prematurely reveal
    wcOnceListeners['did-fail-load']?.({}, -3);
    assert.strictEqual(revealReasons.length, 0, 'ERR_ABORTED (-3) must be ignored by coordinated revealer');
    // ready-to-show + ui-ready triggers immediate single reveal
    winOnceListeners['ready-to-show']?.();
    assert.strictEqual(revealReasons.length, 0, 'Waiting for React ui-ready beacon before revealing');
    revealer.triggerUiReady();
    assert.deepStrictEqual(revealReasons, ['ui-ready+ready-to-show']);
    // Subsequent triggers are strictly idempotent
    revealer.revealNow('duplicate');
    assert.strictEqual(revealReasons.length, 1);

    // 1e-5. Non-blocking async autostart service helpers exist
    const windowsAutostart = require(path.join(DESKTOP_DIR, 'services', 'windowsAutostartService.js'));
    assert.strictEqual(typeof windowsAutostart.isWindowsStartupTaskInstalledAsync, 'function');
    assert.strictEqual(typeof windowsAutostart.installWindowsStartupTaskAsync, 'function');
  } finally {
    (Module as any)._load = origLoad;
    if (origEnvSecret === undefined) delete process.env.LABRYO_DEVICE_SECRET;
    else process.env.LABRYO_DEVICE_SECRET = origEnvSecret;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // 1f. Static security & watchdog invariants on apps/desktop/main.js
  const mainSrc = readDesktopFile('main.js');
  assert.ok(
    mainSrc.includes('function resolveRendererAllowOrigin(rawUrl)') &&
      mainSrc.includes('allowOrigin: resolveRendererAllowOrigin(cleanUrl)') &&
      mainSrc.includes('allowOrigin: resolveRendererAllowOrigin(reportUrl)'),
    'main.js must pass resolveRendererAllowOrigin(...) for local and LAN silent print / image rendering (prevents ERR_BLOCKED_BY_CLIENT -20)'
  );
  const watchdogBlockMatch = mainSrc.match(/function startBackgroundHealthWatchdog\(\)[\s\S]*?\n\}/);
  assert.ok(watchdogBlockMatch, 'startBackgroundHealthWatchdog must exist in main.js');
  const watchdogBlock = watchdogBlockMatch[0];
  assert.ok(
    !watchdogBlock.includes('serverStartPromise'),
    'startBackgroundHealthWatchdog must NOT reference undeclared local serverStartPromise'
  );
  assert.ok(
    watchdogBlock.includes('activeServerStartPromise'),
    'startBackgroundHealthWatchdog must check module-scoped activeServerStartPromise'
  );
  assert.ok(
    watchdogBlock.indexOf('try {') < watchdogBlock.indexOf('activeServerStartPromise'),
    'activeServerStartPromise check must be inside try { ... } catch in startBackgroundHealthWatchdog'
  );
  assert.ok(mainSrc.includes("process.on('unhandledRejection'"), 'main.js must register unhandledRejection handler');
  assert.ok(mainSrc.includes("process.on('uncaughtException'"), 'main.js must register uncaughtException handler');
  assert.ok(mainSrc.includes("process.env.LABRYO_ALLOW_DEVTOOLS === '1'"), 'DevTools shortcut must be gated in packaged builds');
  assert.ok(
    mainSrc.includes('const safeSampleId = encodeURIComponent(rawSampleId);'),
    'report:generate-image must encode sampleId with encodeURIComponent'
  );
  assert.ok(mainSrc.includes('sandbox: true'), 'mainWindow webPreferences must enable sandbox: true');
  assert.ok(!mainSrc.includes("execFile('cmd.exe', ['/c', 'start'"), 'whatsapp:share-direct must NOT fall back to cmd.exe /c start');
  assert.ok(mainSrc.includes('LABRYO_DEVICE_SECRET: deviceSealSecret'), 'getStartCommand must inject LABRYO_DEVICE_SECRET into backend env');
  assert.ok(
    mainSrc.includes('process.env.LABRYO_DATA_DIR = initialDataDir;') &&
      mainSrc.includes('dataDir: bridgeDataDir,'),
    'main.js must set process.env.LABRYO_DATA_DIR in main process and pass writable dataDir to deviceBridgeService.start()'
  );
  assert.ok(
    mainSrc.includes("path.join(app.getPath('userData'), 'data')"),
    'resolveDesktopDataDir must use writable userData/data in packaged perMachine builds'
  );
  assert.ok(
    mainSrc.includes('function isAllowedMainWindowUrl(') &&
      mainSrc.includes("mainWindow.webContents.on('will-redirect'") &&
      mainSrc.includes("handleDisallowedMainNavigation(event, url, 'will-navigate')") &&
      mainSrc.includes("handleDisallowedMainNavigation(event, url, 'will-redirect')") &&
      mainSrc.includes('Restoring main window from external URL'),
    'main.js must guard will-navigate, will-redirect, and showMainWindow against external URL hijacking (e.g. GitHub 404)'
  );
  assert.ok(
    mainSrc.includes('backgroundColor: resolveMainWindowBackgroundColor()') &&
      mainSrc.includes("ipcMain.on('window:ui-ready'") &&
      mainSrc.includes('isWindowsStartupTaskInstalledAsync()') &&
      !mainSrc.includes('setTimeout(revealMainWindow, 20);'),
    'main.js must use theme-matched backgroundColor, coordinated window:ui-ready reveal (no premature dom-ready+20ms), and non-blocking async autostart'
  );
  assert.ok(
    mainSrc.includes("ipcMain.handle('printer:inspect'") &&
      mainSrc.includes("ipcMain.handle('printer:open-settings'") &&
      mainSrc.includes('resolveVerifiedPrintersForIpc(') &&
      mainSrc.includes('electronPrintOpts.usePrinterDefaultPageSize = true;'),
    'main.js must wire printer:inspect, printer:open-settings with origin+spooler verification and usePrinterDefaultPageSize on Electron >= 41'
  );
  const providersSrc = fs.readFileSync(path.join(ROOT, 'apps', 'web', 'src', 'components', 'Providers.tsx'), 'utf8');
  assert.ok(
    providersSrc.includes('DesktopUiReadyBeacon') && providersSrc.includes('desktop.notifyUiReady()'),
    'Providers.tsx must notify Electron after React mount + double rAF paint'
  );

  console.log('   ✓ main.js secret, fast port bind probe, watchdog, protocol allowlist, DevTools gate, dataDir bridge wiring & temp PHI cleanup passed');
}

function testPreloadAndWhatsappScript() {
  console.log('▶ [2/5] Testing preload.js & whatsappAutoPaste.ps1 privacy and hardening...');

  const preloadSrc = readDesktopFile('preload.js');
  assert.ok(!preloadSrc.includes('appendFileSync'), 'preload.js must NOT call synchronous fs.appendFileSync');
  assert.ok(!preloadSrc.includes("require('fs')"), 'preload.js must NOT require fs');
  assert.ok(!preloadSrc.includes('labryo-preload.log'), 'preload.js must NOT write labryo-preload.log');
  assert.ok(preloadSrc.includes("contextBridge.exposeInMainWorld('electronDesktop'"), 'preload.js must keep electronDesktop bridge intact');
  assert.ok(preloadSrc.includes("resetLoopLock: () => ipcRenderer.invoke('updater:reset-loop-lock')"), 'preload.js must expose updater.resetLoopLock');
  assert.ok(preloadSrc.includes("notifyUiReady: () => ipcRenderer.send('window:ui-ready')"), 'preload.js must expose notifyUiReady');
  assert.ok(preloadSrc.includes("setThemePreference: (theme) => ipcRenderer.send('window:theme-changed', theme)"), 'preload.js must expose setThemePreference');
  assert.ok(
    preloadSrc.includes("inspectPrinter: (params) => ipcRenderer.invoke('printer:inspect', params || {})") &&
      preloadSrc.includes("openPrinterSettings: (params) => ipcRenderer.invoke('printer:open-settings', params || {})"),
    'preload.js must expose inspectPrinter and openPrinterSettings IPC bridges'
  );

  const ps1Src = readDesktopFile('services', 'whatsappAutoPaste.ps1');
  assert.ok(!ps1Src.includes('labryo-whatsapp-paste.log'), 'whatsappAutoPaste.ps1 must NOT log to labryo-whatsapp-paste.log');
  assert.ok(!ps1Src.includes("Phone='$Phone'"), 'whatsappAutoPaste.ps1 must NOT log raw phone numbers');
  assert.ok(!ps1Src.includes("Caption='$capSnippet'"), 'whatsappAutoPaste.ps1 must NOT log patient captions');
  assert.ok(!ps1Src.includes('Copy-Item -Path $cleanP -Destination $perm'), 'whatsappAutoPaste.ps1 must NOT permanently copy patient PNGs into labryo_reports');
  assert.ok(!/cmd\.exe\s+\/c\s+start/i.test(ps1Src), 'whatsappAutoPaste.ps1 must NOT invoke cmd.exe /c start');
  assert.ok(ps1Src.includes('Remove-Item -Path $CaptionFile'), 'whatsappAutoPaste.ps1 must clean up temporary caption file');
  assert.ok(ps1Src.includes('Remove-Item -Path $imgPath'), 'whatsappAutoPaste.ps1 must clean up temporary report PNG files');

  console.log('   ✓ preload.js & whatsappAutoPaste.ps1 privacy and cleanup checks passed');
}

async function testUpdateServiceResilience() {
  console.log('▶ [3/5] Testing updateService.js legacy lock, Universal URL, backup-before-kill & loop reset...');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-updater-resilience-'));
  const origLoad = (Module as any)._load;
  const origLegacyEnv = process.env.LABRYO_LEGACY_EDITION;
  const origDataDirEnv = process.env.LABRYO_DATA_DIR;

  const ipcHandlers = new Map<string, (...args: any[]) => any>();
  const mockAutoUpdater: any = {
    channel: 'stable',
    allowPrerelease: false,
    autoDownload: false,
    autoInstallOnAppQuit: false,
    allowDowngrade: false,
    _events: {} as Record<string, (...args: any[]) => any>,
    on(evt: string, fn: (...args: any[]) => any) {
      this._events[evt] = fn;
    },
    checkForUpdates: async () => {
      throw new Error('net::ERR_CONNECTION_TIMED_OUT');
    },
    quitAndInstallCalls: 0,
    quitAndInstall() {
      this.quitAndInstallCalls += 1;
    },
  };

  (Module as any)._load = function (request: string, parent: any, isMain: boolean) {
    if (request === 'electron') {
      return {
        app: {
          getVersion: () => '2.4.5',
          getName: () => 'Labryo LIMS',
          getPath: () => tmpDir,
          isPackaged: true,
        },
        ipcMain: {
          handle: (ch: string, fn: (...args: any[]) => any) => ipcHandlers.set(ch, fn),
        },
      };
    }
    if (request === 'electron-updater') {
      return { autoUpdater: mockAutoUpdater };
    }
    return origLoad.call(this, request, parent, isMain);
  };

  try {
    const updateServicePath = path.join(DESKTOP_DIR, 'services', 'updateService.js');
    delete require.cache[require.resolve(updateServicePath)];
    const { UpdateService } = require(updateServicePath);

    // 3a. Legacy profile channel lock via BOTH direct method and IPC handler
    process.env.LABRYO_LEGACY_EDITION = '1';
    const legacySvc = new UpdateService();
    legacySvc.log = () => {};
    legacySvc.setupIpcHandlers();
    assert.strictEqual(legacySvc.getChannel(), 'legacy');

    const setChannelIpc = ipcHandlers.get('updater:set-channel');
    assert.ok(setChannelIpc, 'updater:set-channel IPC handler must be registered');
    const blockedStable = setChannelIpc({}, 'stable');
    assert.strictEqual(blockedStable.success, false, 'Legacy profile MUST refuse switching channel to stable');
    assert.strictEqual(legacySvc.getChannel(), 'legacy');
    const blockedBeta = setChannelIpc({}, 'beta');
    assert.strictEqual(blockedBeta.success, false, 'Legacy profile MUST refuse switching channel to beta');
    assert.strictEqual(legacySvc.getChannel(), 'legacy');

    // Legacy manualDownloadUrl MUST point to tag-specific Universal.Setup.<ver>.exe
    legacySvc.updateHistory = { targetVersion: '2.5.0', attempts: 2 };
    legacySvc.verifyPostUpdateStatus();
    assert.strictEqual(legacySvc.isLoopLocked, true);
    assert.strictEqual(
      legacySvc.getState().manualDownloadUrl,
      'https://github.com/hasden1999/lab-releases/releases/download/v2.5.0/Labryo.LIMS.Universal.Setup.2.5.0.exe',
      'Legacy profile manualDownloadUrl must point to tag-specific Labryo.LIMS.Universal.Setup.<ver>.exe'
    );

    // Loop-lock reset via IPC handler
    const resetLoopIpc = ipcHandlers.get('updater:reset-loop-lock');
    assert.ok(resetLoopIpc, 'updater:reset-loop-lock IPC handler must be registered');
    const resetRes = resetLoopIpc({});
    assert.strictEqual(resetRes.success, true);
    assert.strictEqual(legacySvc.isLoopLocked, false);
    assert.strictEqual(legacySvc.getState().loopDetected, false);
    assert.strictEqual(legacySvc.getState().manualDownloadUrl, null);

    // 3a-win7x64. Win7/8/8.1 64-bit profile locks to `win7x64`, uses Win7x64 Setup URL, and backs up `lab.db` (NOT lab_store.json!)
    delete process.env.LABRYO_LEGACY_EDITION;
    process.env.LABRYO_WIN7_X64_EDITION = '1';
    ipcHandlers.clear();
    const win7Svc = new UpdateService();
    win7Svc.log = () => {};
    win7Svc.setupIpcHandlers();
    assert.strictEqual(win7Svc.isLegacyProfile(), false, 'Win7 x64 profile MUST NOT be misclassified as ia32 legacy');
    assert.strictEqual(win7Svc.isWin7X64Profile(), true);
    assert.strictEqual(win7Svc.getChannel(), 'win7x64');

    const win7SetChannelIpc = ipcHandlers.get('updater:set-channel')!;
    assert.strictEqual(win7SetChannelIpc({}, 'stable').success, false, 'Win7 x64 profile MUST refuse switching to stable');
    assert.strictEqual(win7SetChannelIpc({}, 'beta').success, false, 'Win7 x64 profile MUST refuse switching to beta');
    assert.strictEqual(win7SetChannelIpc({}, 'legacy').success, false, 'Win7 x64 profile MUST refuse switching to legacy ia32');
    assert.strictEqual(win7Svc.getChannel(), 'win7x64');
    assert.strictEqual(
      win7Svc.buildManualDownloadUrl('2.5.4'),
      'https://github.com/hasden1999/lab-releases/releases/download/v2.5.4/Labryo.LIMS.Win7x64.Setup.2.5.4.exe',
      'Win7 x64 manualDownloadUrl must point to tag-specific Labryo.LIMS.Win7x64.Setup.<ver>.exe'
    );

    // Verify pre-update backup on Win7 x64 requires & backs up SQLite `lab.db` (NOT lab_store.json)
    const win7DataDir = path.join(tmpDir, 'win7-sqlite-data');
    fs.mkdirSync(win7DataDir, { recursive: true });
    fs.writeFileSync(path.join(win7DataDir, 'lab.db'), 'SQLITE-WIN7-X64-TEST-DATA');
    process.env.LABRYO_DATA_DIR = win7DataDir;
    const win7BackupOk = await win7Svc.createPreUpdateBackup({ targetVersion: '2.5.5' });
    assert.strictEqual(win7BackupOk, true, 'Win7 x64 pre-update backup MUST succeed using lab.db even without lab_store.json');
    const win7Backups = fs.readdirSync(path.join(win7DataDir, 'backups'));
    assert.ok(win7Backups.some((f) => f.endsWith('_lab.db')), 'Win7 x64 pre-update backup must include lab.db');
    delete process.env.LABRYO_WIN7_X64_EDITION;

    // 3b. Modern x64 profile channel switching updates autoUpdater.channel & uses x64 Setup URL
    delete process.env.LABRYO_LEGACY_EDITION;
    ipcHandlers.clear();
    const modernSvc = new UpdateService();
    modernSvc.log = () => {};
    modernSvc.configureAutoUpdater();
    assert.strictEqual(
      mockAutoUpdater.disableDifferentialDownload,
      true,
      'updateService MUST set autoUpdater.disableDifferentialDownload = true to prevent 0->100% double downloads'
    );
    assert.strictEqual(
      mockAutoUpdater.disableWebInstaller,
      true,
      'updateService MUST disable web installer fallback explicitly'
    );
    modernSvc.setupIpcHandlers();

    const modernSetChannelIpc = ipcHandlers.get('updater:set-channel')!;
    const betaRes = modernSetChannelIpc({}, 'beta');
    assert.strictEqual(betaRes.success, true);
    assert.strictEqual(modernSvc.getChannel(), 'beta');
    assert.strictEqual(mockAutoUpdater.channel, 'beta', 'updater:set-channel MUST update autoUpdater.channel');
    assert.strictEqual(mockAutoUpdater.allowPrerelease, true);

    modernSvc.updateHistory = { targetVersion: '2.5.0', attempts: 2 };
    modernSvc.verifyPostUpdateStatus();
    assert.strictEqual(
      modernSvc.getState().manualDownloadUrl,
      'https://github.com/hasden1999/lab-releases/releases/download/v2.5.0/Labryo.LIMS.Setup.2.5.0.exe',
      'Modern x64 manualDownloadUrl must point to tag-specific Labryo.LIMS.Setup.<ver>.exe'
    );
    assert.strictEqual(
      modernSvc.buildManualDownloadUrl('2.5.3-beta.1'),
      'https://github.com/hasden1999/lab-releases/releases/download/v2.5.3-beta.1/Labryo.LIMS.Setup.2.5.3-beta.1.exe',
      'Beta prerelease manualDownloadUrl must preserve prerelease semver tag'
    );

    // 3c. Dynamic version fallback (NO hardcoded 1.5.9)
    const netErrRes = await modernSvc.checkForUpdates(true);
    assert.strictEqual(netErrRes.success, false);
    assert.ok(!String(netErrRes.error || '').includes('1.5.9'), 'Error message must NOT contain hardcoded 1.5.9');
    assert.ok(String(netErrRes.error || '').includes('2.4.5'), 'Error message must dynamically include app.getVersion()');

    // 3d. quitAndInstall backup-failure safety:
    // Case 1: Pre-flight backup destination unwritable -> aborts BEFORE beforeInstallHandler!
    const badFilePath = path.join(tmpDir, 'not-a-dir');
    fs.writeFileSync(badFilePath, 'blocker');
    process.env.LABRYO_DATA_DIR = badFilePath;
    let beforeInstallCalledOnPreflightFail = false;
    modernSvc.setBeforeInstallHandler(async () => {
      beforeInstallCalledOnPreflightFail = true;
    });
    const preflightFailRes = await modernSvc.quitAndInstall();
    assert.strictEqual(preflightFailRes.success, false);
    assert.strictEqual(
      beforeInstallCalledOnPreflightFail,
      false,
      'Unwritable backup destination must abort BEFORE calling beforeInstallHandler'
    );

    // Case 2: Backup fails after quiescence -> skips Stop-Process/quitAndInstall AND triggers recovery handler!
    const goodDataDir = path.join(tmpDir, 'good-data');
    fs.mkdirSync(goodDataDir, { recursive: true });
    process.env.LABRYO_DATA_DIR = goodDataDir;
    let recoveryCalled = false;
    modernSvc.setBeforeInstallHandler(async () => {});
    modernSvc.setBackupFailureRecoveryHandler(async () => {
      recoveryCalled = true;
    });
    modernSvc.createPreUpdateBackup = () => false;
    mockAutoUpdater.quitAndInstallCalls = 0;

    const failBackupRes = await modernSvc.quitAndInstall();
    assert.strictEqual(failBackupRes.success, false);
    assert.strictEqual(recoveryCalled, true, 'backupFailureRecoveryHandler must run when backup fails so backend restarts');
    assert.strictEqual(mockAutoUpdater.quitAndInstallCalls, 0, 'autoUpdater.quitAndInstall must NOT run when backup fails');

    // Verify source ordering: createPreUpdateBackup() appears BEFORE Stop-Process -Force in quitAndInstall()
    const updSrc = readDesktopFile('services', 'updateService.js');
    const qaiSrc = updSrc.slice(updSrc.indexOf('async quitAndInstall()'));
    const backupIdx = qaiSrc.indexOf('const backupOk = this.createPreUpdateBackup(');
    const forceKillIdx = qaiSrc.indexOf('Stop-Process -Force');
    const netStopIdx = qaiSrc.indexOf("['stop', 'LabryoLIMS']");
    assert.ok(backupIdx > 0 && forceKillIdx > backupIdx, 'createPreUpdateBackup() must run BEFORE forceful Stop-Process -Force');
    assert.ok(netStopIdx > 0 && netStopIdx < backupIdx, 'Windows service stop must run BEFORE quiescence & createPreUpdateBackup()');
    assert.ok(!updSrc.includes('1.5.9'), 'updateService.js must not contain stale hardcoded 1.5.9');
  } finally {
    (Module as any)._load = origLoad;
    if (origLegacyEnv === undefined) delete process.env.LABRYO_LEGACY_EDITION;
    else process.env.LABRYO_LEGACY_EDITION = origLegacyEnv;
    delete process.env.LABRYO_WIN7_X64_EDITION;
    if (origDataDirEnv === undefined) delete process.env.LABRYO_DATA_DIR;
    else process.env.LABRYO_DATA_DIR = origDataDirEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log('   ✓ updateService.js legacy lock, Universal URL, backup-before-kill, recovery & dynamic version passed');
}

function testInstallersAndBuilderConfigs() {
  console.log('▶ [4/5] Testing NSIS installers (firewall private profile, UDP 41234, legacy customInit kill, deleteAppDataOnUninstall)...');

  const modernNsh = readDesktopFile('installer.nsh');
  const legacyNsh = readDesktopFile('installer-legacy.nsh');

  for (const [label, src] of [
    ['installer.nsh', modernNsh],
    ['installer-legacy.nsh', legacyNsh],
  ]) {
    assert.ok(
      src.includes('protocol=TCP localport=8080 profile=private'),
      `${label} must restrict TCP 8080 firewall rule to profile=private`
    );
    assert.ok(
      src.includes('protocol=TCP localport=5000 profile=private'),
      `${label} must restrict TCP 5000 firewall rule to profile=private`
    );
    assert.ok(
      src.includes('protocol=UDP localport=41234 profile=private'),
      `${label} must allow UDP 41234 LAN discovery restricted to profile=private`
    );
    assert.ok(
      src.includes('LabryoLIMS.exe'),
      `${label} must terminate legacy LabryoLIMS.exe executable name`
    );
    assert.ok(
      src.includes('8085') && src.includes('3880'),
      `${label} must clean up FALLBACK_PORTS in customInit/customUnInstall`
    );
    assert.ok(
      src.includes('Add-MpPreference') &&
        src.includes('-ExclusionPath') &&
        src.includes('-ExclusionProcess') &&
        src.includes('@lab-manager'),
      `${label} must register Windows Defender ExclusionPath ($INSTDIR & @lab-manager) and ExclusionProcess for fast cold startup`
    );
    assert.ok(
      src.includes('Remove-MpPreference'),
      `${label} must clean up Windows Defender $INSTDIR/process exclusions on uninstall`
    );
  }

  const lanClientNsh = readDesktopFile('installer-lan-client.nsh');
  assert.ok(
    lanClientNsh.includes('Add-MpPreference') &&
      lanClientNsh.includes('LabryoClient.exe') &&
      lanClientNsh.includes('Remove-MpPreference'),
    'installer-lan-client.nsh must register and clean up Windows Defender exclusions for LabryoClient.exe'
  );

  // Legacy installer must kill :8080 listener inside customInit (BEFORE file copy), NOT in customInstall
  const initBlockMatch = legacyNsh.match(/!macro customInit([\s\S]*?)!macroend/);
  const installBlockMatch = legacyNsh.match(/!macro customInstall([\s\S]*?)!macroend/);
  assert.ok(initBlockMatch && installBlockMatch, 'installer-legacy.nsh must contain customInit and customInstall macros');
  assert.ok(
    initBlockMatch[1].includes(':8080') && initBlockMatch[1].includes('taskkill /f /pid'),
    'installer-legacy.nsh must kill :8080 listener inside customInit before file copy'
  );
  assert.ok(
    !installBlockMatch[1].includes('taskkill /f /pid'),
    'installer-legacy.nsh must NOT leave :8080 taskkill in customInstall after file copy'
  );

  console.log('▶ [5/5] Testing electron-builder-legacy.json, electron-builder-win7-x64.json & apps/desktop/package.json packaging exclusions...');

  const legacyCfg = JSON.parse(readDesktopFile('electron-builder-legacy.json'));
  const win7x64Cfg = JSON.parse(readDesktopFile('electron-builder-win7-x64.json'));
  const desktopPkg = JSON.parse(readDesktopFile('package.json'));

  assert.strictEqual(
    desktopPkg.build?.nsis?.deleteAppDataOnUninstall,
    false,
    'apps/desktop/package.json build.nsis.deleteAppDataOnUninstall MUST be explicitly false'
  );
  assert.strictEqual(
    legacyCfg.nsis?.deleteAppDataOnUninstall,
    false,
    'electron-builder-legacy.json nsis.deleteAppDataOnUninstall MUST be explicitly false'
  );
  assert.strictEqual(
    win7x64Cfg.nsis?.deleteAppDataOnUninstall,
    false,
    'electron-builder-win7-x64.json nsis.deleteAppDataOnUninstall MUST be explicitly false'
  );
  assert.strictEqual(win7x64Cfg.electronVersion, '22.3.27', 'electron-builder-win7-x64.json must pin Electron 22.3.27');
  assert.deepStrictEqual(win7x64Cfg.win?.target?.[0]?.arch, ['x64'], 'electron-builder-win7-x64.json must target x64');
  assert.strictEqual(win7x64Cfg.publish?.[0]?.channel, 'win7x64', 'electron-builder-win7-x64.json must publish to win7x64 channel');

  assert.deepStrictEqual(
    legacyCfg.asarUnpack,
    ['services/**/*'],
    'electron-builder-legacy.json must define asarUnpack: ["services/**/*"]'
  );
  assert.deepStrictEqual(
    win7x64Cfg.asarUnpack,
    ['services/**/*'],
    'electron-builder-win7-x64.json must define asarUnpack: ["services/**/*"]'
  );

  const requiredExclusions = [
    '!**/*.d.ts',
    '!**/node_modules/@types/**',
    '!**/.env*',
    '!**/secrets/**',
    '!**/*.key',
    '!**/backups/**',
    '!**/whatsapp_auth/**',
    '!**/outbox_media/**',
    '!**/device_bridge_spool.ndjson',
    '!**/config_lock_snapshot.json',
    '!**/pre_update_*',
    '!**/*.db.lock',
    '!**/display-zoom.json',
    '!**/network_server_id.txt',
    '!**/network_devices.json',
    '!**/updater_settings.json',
    '!**/upgrade_report.json',
    '!**/*.labbak',
  ];

  const legacyFilter: string[] = legacyCfg.extraResources?.[0]?.filter || [];
  const win7x64Filter: string[] = win7x64Cfg.extraResources?.[0]?.filter || [];
  const modernFilter: string[] = desktopPkg.build?.extraResources?.[0]?.filter || [];

  for (const rule of requiredExclusions) {
    assert.ok(legacyFilter.includes(rule), `electron-builder-legacy.json extraResources.filter missing: ${rule}`);
    assert.ok(win7x64Filter.includes(rule), `electron-builder-win7-x64.json extraResources.filter missing: ${rule}`);
    assert.ok(modernFilter.includes(rule), `apps/desktop/package.json build.extraResources.filter missing: ${rule}`);
  }

  console.log('   ✓ NSIS installers & electron-builder filters verified');
}

async function testRendererCacheGuardAndSelfHeal() {
  console.log('▶ [6/6] Testing rendererCacheGuard (version cache purge, /_next/static self-heal, loop guard & main.js wiring)...');

  const guardPath = path.join(DESKTOP_DIR, 'services', 'rendererCacheGuard.js');
  delete require.cache[require.resolve(guardPath)];
  const guard = require(guardPath);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-cache-guard-'));
  try {
    const userDataDir = path.join(tmpRoot, 'userData');
    const dataDir = path.join(userDataDir, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const sentinelDb = path.join(dataDir, 'lab.db');
    fs.writeFileSync(sentinelDb, 'SENTINEL-LAB-DB-DO-NOT-TOUCH', 'utf8');

    const storageCalls: any[] = [];
    let cacheClears = 0;
    let codeCacheClears = 0;

    let completedListener: ((details: any) => void) | null = null;
    let errorListener: ((details: any) => void) | null = null;
    const mockSession = {
      clearCache: async () => {
        cacheClears += 1;
      },
      clearCodeCaches: async (_opts: any) => {
        codeCacheClears += 1;
      },
      clearStorageData: async (opts: any) => {
        storageCalls.push(opts);
      },
      webRequest: {
        onCompleted: (_filter: any, fn: any) => {
          completedListener = typeof _filter === 'function' ? _filter : fn || null;
        },
        onErrorOccurred: (_filter: any, fn: any) => {
          errorListener = typeof _filter === 'function' ? _filter : fn || null;
        },
      },
    };

    // 6a. First launch with stamp missing -> clears ONLY ephemeral caches, never touches data/ or localStorage/cookies
    const first = await guard.ensureVersionCacheHygiene({
      userDataDir,
      appVersion: '2.5.3',
      session: mockSession,
    });
    assert.strictEqual(first.purged, true, 'First version-stamped launch must purge stale Chromium caches');
    assert.strictEqual(cacheClears, 1);
    assert.strictEqual(codeCacheClears, 1);
    assert.strictEqual(storageCalls.length, 1);
    assert.deepStrictEqual(
      storageCalls[0].storages,
      ['serviceworkers', 'cachestorage'],
      'clearStorageData MUST ONLY clear serviceworkers and cachestorage (never localStorage or cookies)'
    );
    assert.strictEqual(
      fs.readFileSync(sentinelDb, 'utf8'),
      'SENTINEL-LAB-DB-DO-NOT-TOUCH',
      'Cache hygiene must NEVER modify or delete <userData>/data/lab.db'
    );

    // 6b. Second launch with same version -> no-op (zero extra cache clears)
    const second = await guard.ensureVersionCacheHygiene({
      userDataDir,
      appVersion: '2.5.3',
      session: mockSession,
    });
    assert.strictEqual(second.purged, false, 'Repeated launch on identical version must skip cache purge');
    assert.strictEqual(second.reason, 'version_unchanged');
    assert.strictEqual(cacheClears, 1);

    // 6c. Upgrade to new version -> automatically purges stale caches again
    const upgraded = await guard.ensureVersionCacheHygiene({
      userDataDir,
      appVersion: '2.5.4',
      session: mockSession,
    });
    assert.strictEqual(upgraded.purged, true, 'App version upgrade must automatically purge stale Chromium caches');
    assert.strictEqual(upgraded.previousVersion, '2.5.3');
    assert.strictEqual(upgraded.currentVersion, '2.5.4');
    assert.strictEqual(cacheClears, 2);

    // 6d. URL & status classification checks
    assert.strictEqual(
      guard.shouldTriggerStaticAssetHeal({
        url: 'http://127.0.0.1:8080/_next/static/css/app-abc123.css',
        statusCode: 404,
        allowedOrigin: 'http://127.0.0.1:8080',
      }),
      true
    );
    assert.strictEqual(
      guard.shouldTriggerStaticAssetHeal({
        url: 'http://192.168.1.50:8080/_next/static/chunks/main-xyz.js',
        error: 'net::ERR_FAILED',
        allowedOrigin: 'http://192.168.1.50:8080',
      }),
      true
    );
    assert.strictEqual(
      guard.shouldTriggerStaticAssetHeal({
        url: 'http://127.0.0.1:8080/_next/static/chunks/main-xyz.js',
        error: 'net::ERR_ABORTED',
        allowedOrigin: 'http://127.0.0.1:8080',
      }),
      false,
      'Normal aborted navigations (net::ERR_ABORTED) must NEVER trigger self-heal'
    );
    assert.strictEqual(
      guard.shouldTriggerStaticAssetHeal({
        url: 'http://127.0.0.1:8080/_next/static/media/cairo.woff2',
        statusCode: 404,
        allowedOrigin: 'http://127.0.0.1:8080',
      }),
      false,
      'Non-CSS/JS static assets must not trigger full-window reloads'
    );
    assert.strictEqual(
      guard.shouldTriggerStaticAssetHeal({
        url: 'http://evil.example/_next/static/chunks/main.js',
        statusCode: 404,
        allowedOrigin: 'http://127.0.0.1:8080',
      }),
      false,
      'Foreign origins must never trigger self-heal'
    );

    // 6e. attachStaticAssetSelfHeal: burst coalescing, hidden-window isolation, and loop guard
    let nowMs = 100_000;
    let hardReloadCount = 0;
    let shuttingDown = false;
    const fakeMainWindow = {
      isDestroyed: () => false,
      webContents: {
        id: 101,
        isDestroyed: () => false,
        reloadIgnoringCache: () => {
          hardReloadCount += 1;
        },
      },
    };

    const handle = guard.attachStaticAssetSelfHeal({
      session: mockSession,
      getWindow: () => fakeMainWindow,
      getAllowedOrigin: () => 'http://127.0.0.1:8080',
      isShuttingDown: () => shuttingDown,
      nowFn: () => nowMs,
      minIntervalMs: 5000,
      windowMs: 60000,
      maxHealsPerWindow: 2,
    });
    assert.strictEqual(handle.attached, true);
    assert.ok(completedListener && errorListener, 'webRequest onCompleted & onErrorOccurred must be attached');

    // Failure from a hidden print window (different webContentsId) must be ignored
    completedListener!({
      url: 'http://127.0.0.1:8080/_next/static/css/old.css',
      statusCode: 404,
      webContentsId: 999,
    });
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(hardReloadCount, 0, 'Hidden print window asset failures must NOT reload mainWindow');

    // Burst of 4 failing chunks within same tick must coalesce into exactly 1 cache purge + 1 hard reload
    for (let i = 0; i < 4; i++) {
      completedListener!({
        url: `http://127.0.0.1:8080/_next/static/chunks/chunk-${i}.js`,
        statusCode: 404,
        webContentsId: 101,
      });
    }
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(hardReloadCount, 1, 'Burst of failing chunks must coalesce into a single reload');

    // Second failure after minIntervalMs -> allowed (attempt 2/2)
    nowMs += 6000;
    errorListener!({
      url: 'http://127.0.0.1:8080/_next/static/css/old.css',
      error: 'net::ERR_FAILED',
      webContentsId: 101,
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(hardReloadCount, 2, 'Second failure after cooldown must trigger attempt 2/2');

    // Third failure within sliding window -> blocked by loop guard (maxHealsPerWindow=2)
    nowMs += 6000;
    completedListener!({
      url: 'http://127.0.0.1:8080/_next/static/chunks/main.js',
      statusCode: 404,
      webContentsId: 101,
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(hardReloadCount, 2, 'Loop guard MUST prevent a 3rd automatic reload within the same window');

    // Shutdown guard check (after window expires)
    nowMs += 70000;
    shuttingDown = true;
    completedListener!({
      url: 'http://127.0.0.1:8080/_next/static/chunks/main.js',
      statusCode: 404,
      webContentsId: 101,
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(hardReloadCount, 2, 'Self-heal must not run when app is shutting down');
    handle.detach();

    // 6f. Verify main.js wiring (startup version hygiene, static self-heal, hard reload shortcuts)
    const mainSrc = readDesktopFile('main.js');
    assert.ok(
      mainSrc.includes("require('./services/rendererCacheGuard')"),
      'main.js must load rendererCacheGuard service'
    );
    assert.ok(
      mainSrc.includes('rendererCacheGuard.ensureVersionCacheHygiene'),
      'main.js must run version-stamped Chromium cache hygiene on startup'
    );
    assert.ok(
      mainSrc.includes('rendererCacheGuard.attachStaticAssetSelfHeal'),
      'main.js must attach /_next/static self-heal guard on startup'
    );
    assert.ok(
      mainSrc.includes('mainWindow.webContents.reloadIgnoringCache()'),
      'main.js F5 / Ctrl+R / Ctrl+Shift+R shortcuts must use reloadIgnoringCache()'
    );

    console.log('   ✓ rendererCacheGuard version purge, static self-heal, loop guard & main.js wiring verified');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

async function testPrinterDiagnosticsService() {
  console.log('▶ [7/7] Testing printerDiagnosticsService (strict spooler whitelist, safe PowerShell inspect & rundll32 settings launcher)...');

  const svcPath = path.join(DESKTOP_DIR, 'services', 'printerDiagnosticsService.js');
  delete require.cache[require.resolve(svcPath)];
  const svc = require(svcPath);

  // 7a. Mode normalization & JSON parser
  assert.strictEqual(svc.normalizePrinterSettingsMode('preferences'), 'preferences');
  assert.strictEqual(svc.normalizePrinterSettingsMode('  PROPERTIES  '), 'properties');
  assert.strictEqual(svc.normalizePrinterSettingsMode('/c calc.exe'), 'preferences');
  assert.strictEqual(svc.normalizePrinterSettingsMode(null), 'preferences');

  assert.deepStrictEqual(
    svc.parsePrinterInspectJson('noise warning\n{"ok":true,"printerName":"LABEL 8","paperWidthMm":50,"paperHeightMm":30}\n'),
    { ok: true, printerName: 'LABEL 8', paperWidthMm: 50, paperHeightMm: 30 }
  );
  assert.deepStrictEqual(
    svc.parsePrinterInspectJson('{"ok":false,"message":"Unavailable"}'),
    { ok: false, message: 'Unavailable' }
  );
  assert.strictEqual(svc.parsePrinterInspectJson('not json at all'), null);
  assert.strictEqual(svc.parsePrinterInspectJson(''), null);

  // 7b. Real script discovery & hygiene
  const resolvedScript = svc.resolvePrinterInspectScriptPath({
    isPackaged: false,
    baseDir: path.join(DESKTOP_DIR, 'services'),
  });
  assert.ok(resolvedScript && resolvedScript.endsWith('printerInspect.ps1'), 'Must resolve real printerInspect.ps1');
  const psSrc = fs.readFileSync(resolvedScript, 'utf8');
  assert.ok(psSrc.includes('System.Drawing.Printing.PrinterSettings'), 'printerInspect.ps1 must query .NET PrinterSettings');
  assert.ok(!/Invoke-Expression|Start-Process|cmd\.exe/i.test(psSrc), 'printerInspect.ps1 must stay strictly read-only');

  const installedPrinters = [
    { name: 'Canon LBP6030', isDefault: true },
    { name: 'LABEL 8', isDefault: false },
  ];

  // 7c. Spoofed / injected printer names MUST be rejected BEFORE spawning any process
  let execCalls: Array<{ file: string; args: string[]; opts: any }> = [];
  let spawnCalls: Array<{ file: string; args: string[]; opts: any }> = [];
  let unrefCount = 0;
  let clockMs = 10_000;

  const ctrl = svc.createPrinterDiagnosticsController({
    platform: 'win32',
    now: () => clockMs,
    resolveScriptPath: () => resolvedScript,
    execFile: (file: string, args: string[], opts: any, cb: any) => {
      execCalls.push({ file, args, opts });
      cb(
        null,
        JSON.stringify({
          ok: true,
          printerName: args[args.length - 1],
          paperName: '50mm x 30mm',
          paperWidthMm: 50,
          paperHeightMm: 30,
          landscape: false,
          dpiX: 203,
          dpiY: 203,
          hardMarginXMm: 0,
          hardMarginYMm: 0,
        }),
        ''
      );
    },
    spawn: (file: string, args: string[], opts: any) => {
      spawnCalls.push({ file, args, opts });
      return {
        on: () => {},
        unref: () => {
          unrefCount += 1;
        },
      };
    },
    logger: { warn() {} },
  });

  const spoofInspect = await ctrl.inspectPrinter({
    deviceName: 'LABEL 8 $(calc.exe)',
    installedPrinters,
  });
  assert.strictEqual(spoofInspect.success, false, 'Unlisted printer with shell metacharacters must be blocked');
  assert.strictEqual(execCalls.length, 0, 'Blocked inspect must NEVER invoke powershell.exe');

  const ctrlCharOpen = ctrl.openPrinterSettings({
    deviceName: 'LABEL 8\r\ncalc',
    mode: 'properties',
    installedPrinters,
  });
  assert.strictEqual(ctrlCharOpen.success, false, 'Control characters in printer name must be blocked');
  assert.strictEqual(spawnCalls.length, 0, 'Blocked settings open must NEVER invoke rundll32.exe');

  // 7d. Valid inspectPrinter call (explicit printer & default printer fallback)
  const okInspect = await ctrl.inspectPrinter({
    deviceName: 'LABEL 8',
    installedPrinters,
  });
  assert.strictEqual(okInspect.success, true);
  assert.strictEqual(okInspect.printerName, 'LABEL 8');
  assert.strictEqual(okInspect.paperName, '50mm x 30mm');
  assert.strictEqual(okInspect.paperWidthMm, 50);
  assert.strictEqual(okInspect.paperHeightMm, 30);
  assert.strictEqual(okInspect.landscape, false);
  assert.strictEqual(okInspect.dpiX, 203);
  assert.strictEqual(execCalls.length, 1);
  assert.strictEqual(execCalls[0].file, 'powershell.exe');
  assert.deepStrictEqual(execCalls[0].args, [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    resolvedScript,
    '-PrinterName',
    'LABEL 8',
  ]);
  assert.strictEqual(execCalls[0].opts.windowsHide, true);
  assert.strictEqual(execCalls[0].opts.timeout, svc.INSPECT_TIMEOUT_MS);
  assert.strictEqual(execCalls[0].opts.shell, undefined);

  const defaultInspect = await ctrl.inspectPrinter({
    deviceName: '',
    installedPrinters,
  });
  assert.strictEqual(defaultInspect.success, true);
  assert.strictEqual(defaultInspect.printerName, 'Canon LBP6030', 'Empty deviceName must fall back to default installed printer');

  // 7e. Valid openPrinterSettings (preferences /e, cooldown guard, properties /p)
  const prefRes = ctrl.openPrinterSettings({
    deviceName: 'LABEL 8',
    mode: 'preferences',
    installedPrinters,
  });
  assert.strictEqual(prefRes.success, true);
  assert.strictEqual(prefRes.mode, 'preferences');
  assert.strictEqual(spawnCalls.length, 1);
  assert.strictEqual(spawnCalls[0].file, 'rundll32.exe');
  assert.deepStrictEqual(spawnCalls[0].args, ['printui.dll,PrintUIEntry', '/e', '/n', 'LABEL 8']);
  assert.strictEqual(spawnCalls[0].opts.detached, true);
  assert.strictEqual(spawnCalls[0].opts.stdio, 'ignore');
  assert.strictEqual(spawnCalls[0].opts.shell, undefined);
  assert.strictEqual(unrefCount, 1);

  // Rapid duplicate click within 600ms cooldown must be throttled
  clockMs += 200;
  const throttled = ctrl.openPrinterSettings({
    deviceName: 'LABEL 8',
    mode: 'properties',
    installedPrinters,
  });
  assert.strictEqual(throttled.success, false, 'Rapid clicks inside cooldown window must be throttled');
  assert.strictEqual(spawnCalls.length, 1);

  // After cooldown -> properties launches with /p
  clockMs += 700;
  const propRes = ctrl.openPrinterSettings({
    deviceName: 'LABEL 8',
    mode: 'properties',
    installedPrinters,
  });
  assert.strictEqual(propRes.success, true);
  assert.strictEqual(propRes.mode, 'properties');
  assert.deepStrictEqual(spawnCalls[1].args, ['printui.dll,PrintUIEntry', '/p', '/n', 'LABEL 8']);
  assert.strictEqual(unrefCount, 2);

  // 7f. Non-Windows platform safety
  const linuxCtrl = svc.createPrinterDiagnosticsController({
    platform: 'linux',
    resolveScriptPath: () => resolvedScript,
    execFile: () => {
      throw new Error('Must not run on linux');
    },
    spawn: () => {
      throw new Error('Must not run on linux');
    },
  });
  assert.strictEqual((await linuxCtrl.inspectPrinter({ deviceName: 'LABEL 8', installedPrinters })).success, false);
  assert.strictEqual(linuxCtrl.openPrinterSettings({ deviceName: 'LABEL 8', installedPrinters }).success, false);

  console.log('   ✓ printerDiagnosticsService whitelist, PowerShell inspect, rundll32 preferences/properties & cooldown passed');
}

let completedAllTests = false;
process.on('beforeExit', () => {
  if (!completedAllTests) {
    console.error('❌ Test suite exited prematurely before completing all assertions!');
    process.exit(1);
  }
});

async function run() {
  console.log('🧪 Running Desktop Resilience, Security, Updater & Installer Unit Suite...');
  await testMainJsBehavioralAndSecurity();
  testPreloadAndWhatsappScript();
  await testUpdateServiceResilience();
  testInstallersAndBuilderConfigs();
  await testRendererCacheGuardAndSelfHeal();
  await testPrinterDiagnosticsService();
  completedAllTests = true;
  console.log('✅ ALL DESKTOP RESILIENCE & UPDATER UNIT TESTS PASSED.');
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Desktop resilience & updater test failed:', err);
    process.exit(1);
  });
