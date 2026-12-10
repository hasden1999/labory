/**
 * Wave 2A Unit & Regression Tests:
 *  - Pooled hidden Electron PDF & Report Image Renderer (auth token 401/200, queue serialization, timeout/crash recovery, destroy)
 *  - puppeteerPdfGenerator.ts & puppeteerImageGenerator.ts Electron loopback delegation + Puppeteer fallback
 *  - apps/desktop/main.js stdout readiness signal, backgroundThrottling: true, auto-launch skip, ELECTRON_RUN_AS_NODE=1, PID-safe shutdown
 *  - apps/desktop/services/updateService.js async fs.promises.copyFile pre-update backup + strict PID kill
 *  - tools/build-standalone-installer.js & apps/desktop/installer.nsh slim x64 packaging invariants
 *
 * Run with: npx tsx tests/unit/phase2DesktopPackagingAndPdf.test.ts
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import Module from 'node:module';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..', '..');
const DESKTOP_DIR = path.join(ROOT, 'apps', 'desktop');

function readText(...parts: string[]): string {
  return fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
}

function httpRequestRaw(options: {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(options.url);
    const bodyBuf = options.body ? Buffer.from(options.body, 'utf8') : null;
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: Number(parsed.port),
        path: `${parsed.pathname}${parsed.search}`,
        method: options.method || 'POST',
        headers: {
          ...(bodyBuf ? { 'Content-Type': 'application/json', 'Content-Length': String(bodyBuf.length) } : {}),
          ...(options.headers || {}),
        },
        timeout: 10000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode || 500,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('HTTP timeout')));
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

class MockBrowserWindow extends EventEmitter {
  static instances: MockBrowserWindow[] = [];
  static createdOptions: any[] = [];
  static delayMs = 0;
  static mockCardCount = 2;
  static activeRenders = 0;
  static peakActiveRenders = 0;
  static renderTimeline: string[] = [];
  static shouldHangNextPdf = false;

  public destroyed = false;
  public lastLoadedUrl = '';
  public lastLoadedHtmlFetched = '';
  public lastPrintToPdfOpts: any = null;
  public contentSize: [number, number] = [840, 1122];
  public webContents: EventEmitter & Record<string, any>;

  constructor(opts: any) {
    super();
    MockBrowserWindow.instances.push(this);
    MockBrowserWindow.createdOptions.push(opts);

    const wc = new EventEmitter() as EventEmitter & Record<string, any>;
    wc.isDestroyed = () => this.destroyed;
    wc.setWindowOpenHandler = () => {};
    wc.setZoomFactor = () => {};
    wc.executeJavaScript = async (code: string) => {
      if (code.includes('querySelectorAll(".report-card").length')) {
        return MockBrowserWindow.mockCardCount;
      }
      if (code.includes('getBoundingClientRect')) {
        return 1040;
      }
      return 1100;
    };
    wc.printToPDF = async (pdfOpts: any) => {
      this.lastPrintToPdfOpts = pdfOpts;
      MockBrowserWindow.activeRenders += 1;
      if (MockBrowserWindow.activeRenders > MockBrowserWindow.peakActiveRenders) {
        MockBrowserWindow.peakActiveRenders = MockBrowserWindow.activeRenders;
      }
      MockBrowserWindow.renderTimeline.push(`start:${pdfOpts.pageSize}`);
      try {
        if (MockBrowserWindow.shouldHangNextPdf) {
          MockBrowserWindow.shouldHangNextPdf = false;
          await new Promise((r) => setTimeout(r, 400));
        } else if (MockBrowserWindow.delayMs > 0) {
          await new Promise((r) => setTimeout(r, MockBrowserWindow.delayMs));
        }
        MockBrowserWindow.renderTimeline.push(`end:${pdfOpts.pageSize}`);
        return Buffer.from(`%PDF-1.4-MOCK-${pdfOpts.pageSize}`);
      } finally {
        MockBrowserWindow.activeRenders -= 1;
      }
    };
    wc.capturePage = async (rect?: any) => {
      const tag = `${rect?.width || 840}x${rect?.height || 1040}`;
      return {
        toPNG: () => Buffer.from(`PNG_MOCK_${tag}`),
        toJPEG: (q: number) => Buffer.from(`JPEG_Q${q}_${tag}`),
      };
    };
    wc.print = (printOpts: any, cb: (ok: boolean, reason: string) => void) => {
      setImmediate(() => cb(true, ''));
    };

    this.webContents = wc;
  }

  isDestroyed() {
    return this.destroyed;
  }

  setContentSize(w: number, h: number) {
    this.contentSize = [w, h];
  }

  async loadURL(url: string) {
    this.lastLoadedUrl = url;
    if (url.includes('/__doc/')) {
      const res = await httpRequestRaw({ url, method: 'GET' });
      assert.equal(res.statusCode, 200, 'Transient /__doc/<id> endpoint must serve HTML once');
      this.lastLoadedHtmlFetched = res.body.toString('utf8');
    }
  }

  destroy() {
    if (!this.destroyed) {
      this.destroyed = true;
      this.emit('closed');
    }
  }

  close() {
    this.destroy();
  }
}

async function testElectronPdfRenderer() {
  console.log('▶ [1/6] Testing electronPdfRenderer.js auth token enforcement, queue serialization & crash recovery...');

  MockBrowserWindow.instances = [];
  MockBrowserWindow.createdOptions = [];
  MockBrowserWindow.delayMs = 0;
  MockBrowserWindow.mockCardCount = 2;
  MockBrowserWindow.activeRenders = 0;
  MockBrowserWindow.peakActiveRenders = 0;
  MockBrowserWindow.renderTimeline = [];
  MockBrowserWindow.shouldHangNextPdf = false;

  const { ElectronPdfRenderer } = require('../../apps/desktop/services/electronPdfRenderer.js');
  const renderer = new ElectronPdfRenderer({
    BrowserWindow: MockBrowserWindow,
    defaultTimeoutMs: 5000,
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  });

  const info = await renderer.start();
  try {
    assert.ok(info.running, 'Renderer micro-server must be running');
    assert.match(info.url, /^http:\/\/127\.0\.0\.1:\d+$/, 'Renderer must bind strictly to 127.0.0.1 ephemeral port');
    assert.match(info.token, /^[0-9a-f]{64}$/, 'Per-launch render token must be 64-char random hex');

    // 1a. Missing token -> 401
    const missingTokenPdf = await httpRequestRaw({
      url: `${info.url}/render-pdf`,
      method: 'POST',
      body: JSON.stringify({ html: '<html><head></head><body>Test</body></html>' }),
    });
    assert.equal(missingTokenPdf.statusCode, 401, 'Missing x-labryo-render-token must return HTTP 401');

    // 1b. Wrong token -> 401
    const wrongTokenImg = await httpRequestRaw({
      url: `${info.url}/render-image`,
      method: 'POST',
      headers: { 'x-labryo-render-token': '0'.repeat(64) },
      body: JSON.stringify({ html: '<html><head></head><body>Test</body></html>' }),
    });
    assert.equal(wrongTokenImg.statusCode, 401, 'Wrong x-labryo-render-token must return HTTP 401');

    // 1c. Health requires token too
    const unauthHealth = await httpRequestRaw({ url: `${info.url}/health`, method: 'GET' });
    assert.equal(unauthHealth.statusCode, 401, '/health without token must return HTTP 401');

    // 1d. Valid token PDF render -> 200 application/pdf + sandboxed BrowserWindow
    const pdfRes = await httpRequestRaw({
      url: `${info.url}/render-pdf`,
      method: 'POST',
      headers: { 'x-labryo-render-token': info.token },
      body: JSON.stringify({
        html: '<html><head></head><body>Lab Report</body></html>',
        baseUrl: 'http://127.0.0.1:8080',
        paperSize: 'A5',
      }),
    });
    assert.equal(pdfRes.statusCode, 200, 'Authenticated /render-pdf must succeed with 200');
    assert.equal(pdfRes.headers['content-type'], 'application/pdf');
    assert.equal(pdfRes.body.toString('utf8'), '%PDF-1.4-MOCK-A5');
    assert.equal(MockBrowserWindow.instances.length, 1, 'Exactly one hidden BrowserWindow should be lazily created');
    const winOpts = MockBrowserWindow.createdOptions[0];
    assert.equal(winOpts.show, false, 'Hidden renderer window must set show: false');
    assert.equal(winOpts.webPreferences.sandbox, true, 'Hidden renderer window must enable sandbox: true');
    assert.equal(winOpts.webPreferences.contextIsolation, true, 'Hidden renderer window must enable contextIsolation: true');
    assert.equal(winOpts.webPreferences.nodeIntegration, false, 'Hidden renderer window must disable nodeIntegration');
    assert.ok(
      MockBrowserWindow.instances[0].lastLoadedHtmlFetched.includes('<base href="http://127.0.0.1:8080/">'),
      'Safe loopback <base href> must be injected into transient rendered HTML'
    );
    assert.equal(renderer.pendingDocs.size, 0, 'Transient HTML doc map must be empty after render');

    // 1e. SSRF check: reject non-loopback URL
    const ssrfRes = await httpRequestRaw({
      url: `${info.url}/render-pdf`,
      method: 'POST',
      headers: { 'x-labryo-render-token': info.token },
      body: JSON.stringify({ url: 'http://192.168.1.99:8080/secret' }),
    });
    assert.equal(ssrfRes.statusCode, 400, 'Non-loopback render URL must be rejected with HTTP 400');

    // 1f. Valid token multi-card image render -> 200 JSON with 2 pages (reusing SAME window!)
    const imgRes = await httpRequestRaw({
      url: `${info.url}/render-image`,
      method: 'POST',
      headers: { 'x-labryo-render-token': info.token },
      body: JSON.stringify({
        html: '<html><head></head><body><div class="report-card">1</div><div class="report-card">2</div></body></html>',
        format: 'png',
      }),
    });
    assert.equal(imgRes.statusCode, 200);
    const imgJson = JSON.parse(imgRes.body.toString('utf8'));
    assert.equal(imgJson.success, true);
    assert.equal(imgJson.totalPages, 2);
    assert.equal(imgJson.pages.length, 2);
    assert.equal(imgJson.pages[0].pageIndex, 0);
    assert.equal(imgJson.pages[1].pageIndex, 1);
    assert.ok(imgJson.pages[0].dataUrl.startsWith('data:image/png;base64,'));
    assert.equal(MockBrowserWindow.instances.length, 1, 'Multi-card image render must reuse the SAME pooled BrowserWindow');

    // 1g. Queue serialization: 3 concurrent jobs must run strictly 1 at a time (peakActiveRenders === 1)
    MockBrowserWindow.delayMs = 35;
    MockBrowserWindow.peakActiveRenders = 0;
    MockBrowserWindow.renderTimeline = [];

    const [p1, p2, p3] = await Promise.all([
      renderer.renderPdf({ html: '<p>1</p>', paperSize: 'A4' }),
      renderer.renderPdf({ html: '<p>2</p>', paperSize: 'A5' }),
      renderer.renderPdf({ html: '<p>3</p>', paperSize: 'A4' }),
    ]);
    assert.equal(p1.toString('utf8'), '%PDF-1.4-MOCK-A4');
    assert.equal(p2.toString('utf8'), '%PDF-1.4-MOCK-A5');
    assert.equal(p3.toString('utf8'), '%PDF-1.4-MOCK-A4');
    assert.equal(MockBrowserWindow.peakActiveRenders, 1, 'Pooled queue must serialize renders strictly one at a time');
    assert.deepEqual(MockBrowserWindow.renderTimeline, [
      'start:A4',
      'end:A4',
      'start:A5',
      'end:A5',
      'start:A4',
      'end:A4',
    ]);
    assert.equal(MockBrowserWindow.instances.length, 1, 'All 3 serialized renders must reuse the single pooled window');
    MockBrowserWindow.delayMs = 0;

    // 1h. Crash auto-recovery: simulate render-process-gone -> next job automatically spawns replacement window
    MockBrowserWindow.instances[0].webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    assert.equal(renderer.getStats().crashRecoveries, 1);
    const recoveredPdf = await renderer.renderPdf({ html: '<p>recovered</p>', paperSize: 'A4' });
    assert.equal(recoveredPdf.toString('utf8'), '%PDF-1.4-MOCK-A4');
    assert.equal(MockBrowserWindow.instances.length, 2, 'Crashed hidden window must be recreated cleanly on next job');

    // 1i. Timeout auto-recovery: hanging render times out cleanly without poisoning subsequent jobs
    MockBrowserWindow.shouldHangNextPdf = true;
    await assert.rejects(
      () => renderer.renderPdf({ html: '<p>hang</p>', paperSize: 'A4', timeoutMs: 60 }),
      /timed out/i,
      'Hung render must reject on timeout'
    );
    const afterTimeoutPdf = await renderer.renderPdf({ html: '<p>ok</p>', paperSize: 'A5' });
    assert.equal(afterTimeoutPdf.toString('utf8'), '%PDF-1.4-MOCK-A5');
    assert.equal(MockBrowserWindow.instances.length, 3, 'Timed-out hidden window must be recycled cleanly');
  } finally {
    await renderer.destroy();
  }

  assert.equal(renderer.isRunning(), false, 'destroy() must stop the loopback micro-server');
  assert.equal(renderer.getStats().hasWindow, false, 'destroy() must destroy the hidden window');
  await assert.rejects(() => renderer.renderPdf({ html: '<p>after</p>' }), /destroyed/i);

  console.log('   ✓ electronPdfRenderer.js auth (401/200), FIFO queue serialization, crash/timeout recovery & destroy passed');
}

async function testWebPdfAndImageElectronDelegation() {
  console.log('▶ [2/6] Testing puppeteerPdfGenerator.ts & puppeteerImageGenerator.ts Electron delegation + fallback...');

  const {
    resolveElectronRenderConfig,
    renderPdfViaElectron,
  } = await import('../../apps/web/src/lib/puppeteerPdfGenerator');
  const { renderImagesViaElectron } = await import('../../apps/web/src/lib/puppeteerImageGenerator');
  const { ElectronPdfRenderer } = require('../../apps/desktop/services/electronPdfRenderer.js');

  const origUrl = process.env.LABRYO_ELECTRON_RENDER_URL;
  const origTok = process.env.LABRYO_ELECTRON_RENDER_TOKEN;

  MockBrowserWindow.instances = [];
  MockBrowserWindow.delayMs = 0;
  MockBrowserWindow.mockCardCount = 2;

  const renderer = new ElectronPdfRenderer({
    BrowserWindow: MockBrowserWindow,
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  });
  const info = await renderer.start();

  try {
    // 2a. Fallback check: when env vars are unset -> resolveElectronRenderConfig() returns null (Puppeteer path)
    delete process.env.LABRYO_ELECTRON_RENDER_URL;
    delete process.env.LABRYO_ELECTRON_RENDER_TOKEN;
    assert.equal(resolveElectronRenderConfig(), null, 'Unset env vars must cleanly fall back to Puppeteer');

    // Non-loopback URL must be rejected even if set
    process.env.LABRYO_ELECTRON_RENDER_URL = 'http://192.168.1.50:9999';
    process.env.LABRYO_ELECTRON_RENDER_TOKEN = info.token;
    assert.equal(resolveElectronRenderConfig(), null, 'Non-loopback LABRYO_ELECTRON_RENDER_URL must be rejected');

    // 2b. Valid Electron loopback env -> delegates PDF & multi-card images directly to Electron renderer
    process.env.LABRYO_ELECTRON_RENDER_URL = info.url;
    process.env.LABRYO_ELECTRON_RENDER_TOKEN = info.token;
    const cfg = resolveElectronRenderConfig();
    assert.deepEqual(cfg, { url: info.url, token: info.token });

    const pdfBuf = await renderPdfViaElectron('<html><head></head><body>CBC Report</body></html>', {
      paperSize: 'A4',
      baseUrl: 'http://127.0.0.1:8080',
    });
    assert.equal(pdfBuf.toString('utf8'), '%PDF-1.4-MOCK-A4');

    const imgPages = await renderImagesViaElectron(
      '<html><head></head><body><div class="report-card">P1</div><div class="report-card">P2</div></body></html>',
      { baseUrl: 'http://127.0.0.1:8080', format: 'jpeg', pageIndex: 1 }
    );
    assert.equal(imgPages.length, 1, 'pageIndex=1 must return single targeted page');
    assert.equal(imgPages[0].pageIndex, 1);
    assert.equal(imgPages[0].totalPages, 2);
    assert.ok(imgPages[0].dataUrl.startsWith('data:image/jpeg;base64,'));
    assert.ok(imgPages[0].buffer.length > 0);

    // 2c. Wrong token fails fast with 401 error
    await assert.rejects(
      () =>
        renderPdfViaElectron('<html></html>', {
          config: { url: info.url, token: 'bad-token' },
        }),
      /401/
    );

    // 2d. Verify generator source wires Electron delegation + clean Puppeteer fallback
    const pdfSrc = readText('apps', 'web', 'src', 'lib', 'puppeteerPdfGenerator.ts');
    const imgSrc = readText('apps', 'web', 'src', 'lib', 'puppeteerImageGenerator.ts');
    assert.ok(pdfSrc.includes('resolveElectronRenderConfig()'), 'puppeteerPdfGenerator.ts must check Electron renderer config');
    assert.ok(pdfSrc.includes('renderPdfViaElectron('), 'puppeteerPdfGenerator.ts must delegate to renderPdfViaElectron');
    assert.ok(
      pdfSrc.includes('withPooledPage(') || pdfSrc.includes('getSharedBrowser()'),
      'puppeteerPdfGenerator.ts must retain pooled Puppeteer fallback'
    );
    assert.ok(imgSrc.includes('resolveElectronRenderConfig()'), 'puppeteerImageGenerator.ts must check Electron renderer config');
    assert.ok(imgSrc.includes('renderImagesViaElectron('), 'puppeteerImageGenerator.ts must delegate to renderImagesViaElectron');
    assert.ok(
      imgSrc.includes('withPooledPage(') || imgSrc.includes('getSharedBrowser()'),
      'puppeteerImageGenerator.ts must retain pooled Puppeteer fallback'
    );
    assert.ok(imgSrc.includes('lookupSampleByIdOrNumber('), 'puppeteerImageGenerator.ts must look up samples directly via SQLite repo');
    assert.ok(!imgSrc.includes('serverStore'), 'puppeteerImageGenerator.ts must not reference retired serverStore');
  } finally {
    await renderer.destroy();
    if (origUrl === undefined) delete process.env.LABRYO_ELECTRON_RENDER_URL;
    else process.env.LABRYO_ELECTRON_RENDER_URL = origUrl;
    if (origTok === undefined) delete process.env.LABRYO_ELECTRON_RENDER_TOKEN;
    else process.env.LABRYO_ELECTRON_RENDER_TOKEN = origTok;
  }

  console.log('   ✓ puppeteerPdfGenerator.ts & puppeteerImageGenerator.ts Electron delegation + fallback passed');
}

async function testMainJsPhase2StartupAndRunAsNode() {
  console.log('▶ [3/6] Testing main.js stdout readiness, backgroundThrottling, auto-launch skip & ELECTRON_RUN_AS_NODE=1...');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-phase2-main-'));
  const origLoad = (Module as any)._load;
  const origExecPath = process.execPath;
  const origResourcesPath = (process as any).resourcesPath;

  let currentOpenAtLogin = false;
  let setLoginItemCalls = 0;
  let mockIsPackaged = false;

  const mainJsPath = path.join(DESKTOP_DIR, 'main.js');

  (Module as any)._load = function (request: string, parent: any, isMain: boolean) {
    if (request === 'electron') {
      return {
        app: {
          getVersion: () => '2.4.6',
          getName: () => 'Labryo LIMS',
          getPath: (name: string) => (name === 'userData' ? path.join(tmpRoot, 'userData') : tmpRoot),
          getAppPath: () => DESKTOP_DIR,
          get isPackaged() {
            return mockIsPackaged;
          },
          getLoginItemSettings: () => ({ openAtLogin: currentOpenAtLogin }),
          setLoginItemSettings: (opts: any) => {
            setLoginItemCalls += 1;
            currentOpenAtLogin = Boolean(opts.openAtLogin);
          },
          disableHardwareAcceleration: () => {},
          commandLine: { appendSwitch: () => {} },
          requestSingleInstanceLock: () => true,
          whenReady: () => new Promise(() => {}),
          on: () => {},
          quit: () => {},
        },
        BrowserWindow: MockBrowserWindow,
        ipcMain: { handle: () => {}, on: () => {} },
        shell: { openExternal: () => Promise.resolve() },
        dialog: {},
        Tray: class {},
        Menu: { buildFromTemplate: () => ({}) },
        nativeImage: { createEmpty: () => ({}) },
        Notification: { isSupported: () => false },
        powerMonitor: { on: () => {} },
        screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1440, height: 900 } }), on: () => {} },
      };
    }
    return origLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[require.resolve(mainJsPath)];
    const mainExports = require(mainJsPath);

    // 3a. Stdout readiness pattern matching & instant wakeup
    assert.equal(mainExports.isNextServerReadyStdout('   ▲ Next.js 14.2.5\n   ✓ Ready in 842ms'), true);
    assert.equal(mainExports.isNextServerReadyStdout('Listening on http://0.0.0.0:8080'), true);
    assert.equal(mainExports.isNextServerReadyStdout('started server on 0.0.0.0:8080'), true);
    assert.equal(mainExports.isNextServerReadyStdout('Loading Prisma schema...'), false);

    mainExports.resetBackendStdoutReadiness();
    const t0 = performance.now();
    const waitPromise = mainExports.waitForNextReadinessSignal(2500);
    setTimeout(() => mainExports.notifyBackendStdoutReady(), 15);
    const signalSource = await waitPromise;
    const wakeMs = performance.now() - t0;
    assert.equal(signalSource, 'stdout', 'waitForNextReadinessSignal must wake immediately on stdout ready');
    assert.ok(wakeMs < 1500, `Stdout wakeup took ${wakeMs.toFixed(1)}ms (expected <1500ms, not full 2500ms poll delay)`);

    // 3b. configureAutoLaunch skips Registry write when setting already matches
    currentOpenAtLogin = false;
    setLoginItemCalls = 0;
    const skipped = mainExports.configureAutoLaunch(false);
    assert.equal(skipped, false, 'configureAutoLaunch(false) must skip Registry write when openAtLogin is already false');
    assert.equal(setLoginItemCalls, 0);

    const updated = mainExports.configureAutoLaunch(true);
    assert.equal(updated, true, 'configureAutoLaunch(true) must write when setting differs');
    assert.equal(setLoginItemCalls, 1);

    const skippedAgain = mainExports.configureAutoLaunch(true);
    assert.equal(skippedAgain, false, 'configureAutoLaunch(true) must skip when already true');
    assert.equal(setLoginItemCalls, 1);

    // 3c. Packaged x64 getStartCommand uses ELECTRON_RUN_AS_NODE=1 with shell: false
    const fakeResources = path.join(tmpRoot, 'resources');
    const fakeServerDir = path.join(fakeResources, 'engine', 'standalone', 'apps', 'web');
    fs.mkdirSync(fakeServerDir, { recursive: true });
    fs.writeFileSync(path.join(fakeServerDir, 'server.js'), '// stub');

    mockIsPackaged = true;
    Object.defineProperty(process, 'resourcesPath', { value: fakeResources, configurable: true });
    Object.defineProperty(process, 'execPath', {
      value: 'C:\\Program Files\\Labryo LIMS\\Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية.exe',
      configurable: true,
    });

    const startCfg = mainExports.getStartCommand(ROOT, 8080);
    assert.equal(startCfg.cmd, process.execPath, 'Packaged x64 must spawn Electron process.execPath');
    assert.equal(startCfg.shell, false, 'Spawn of process.execPath with Arabic/spaces MUST set shell: false');
    assert.equal(startCfg.extraEnv.ELECTRON_RUN_AS_NODE, '1', 'Packaged x64 must set ELECTRON_RUN_AS_NODE=1');
    assert.equal(mainExports.supportsNodeCompileCache('24.23.0'), true, 'Electron 45 / Node 24 supports NODE_COMPILE_CACHE');
    assert.equal(mainExports.supportsNodeCompileCache('20.18.0'), false, 'Legacy Node 20 Electron omits NODE_COMPILE_CACHE');
    assert.equal(mainExports.supportsNodeCompileCache('18.20.7'), false, 'Legacy Node 18 Win7 omits NODE_COMPILE_CACHE');
    if (mainExports.supportsNodeCompileCache()) {
      assert.ok(
        typeof startCfg.extraEnv.NODE_COMPILE_CACHE === 'string' && startCfg.extraEnv.NODE_COMPILE_CACHE.includes('compile-cache'),
        'NODE_COMPILE_CACHE must be enabled on Node >= 22 (Electron 45) for fast cold startups'
      );
    } else {
      assert.equal(startCfg.extraEnv.NODE_COMPILE_CACHE, undefined, 'NODE_COMPILE_CACHE must be omitted on Node < 22 Electron');
    }
    assert.match(startCfg.extraEnv.LABRYO_DEVICE_SECRET, /^[0-9a-f]{64}$/);
  } finally {
    (Module as any)._load = origLoad;
    Object.defineProperty(process, 'execPath', { value: origExecPath, configurable: true });
    Object.defineProperty(process, 'resourcesPath', { value: origResourcesPath, configurable: true });
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // 3d. Static invariants in apps/desktop/main.js
  const mainSrc = readText('apps', 'desktop', 'main.js');
  assert.ok(mainSrc.includes('backgroundThrottling: true'), 'mainWindow must enable backgroundThrottling: true');
  assert.ok(mainSrc.includes('waitForNextReadinessSignal('), 'startAndLoadApp must use stdout readiness signal');
  assert.ok(mainSrc.includes('LABRYO_ELECTRON_RENDER_URL'), 'main.js must pass LABRYO_ELECTRON_RENDER_URL to backend');
  assert.ok(mainSrc.includes('LABRYO_ELECTRON_RENDER_TOKEN'), 'main.js must pass LABRYO_ELECTRON_RENDER_TOKEN to backend');
  assert.ok(mainSrc.includes('destroyElectronPdfRenderer()'), 'main.js must destroy pooled renderer on app quit');
  assert.ok(mainSrc.includes('setBackendPidProvider(() => getBackendPid())'), 'main.js must wire exact backend PID to updateService');

  console.log('   ✓ main.js stdout readiness, backgroundThrottling: true, auto-launch skip, ELECTRON_RUN_AS_NODE=1 & PID wiring passed');
}

async function testUpdateServiceAsyncBackupAndPidKill() {
  console.log('▶ [4/6] Testing updateService.js async pre-update backup & strict PID-safe kill...');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-phase2-upd-'));
  const origLoad = (Module as any)._load;
  const origDataDir = process.env.LABRYO_DATA_DIR;

  (Module as any)._load = function (request: string, parent: any, isMain: boolean) {
    if (request === 'electron') {
      return {
        app: {
          getVersion: () => '2.4.6',
          getName: () => 'Labryo LIMS',
          getPath: () => tmpDir,
          isPackaged: true,
        },
        ipcMain: { handle: () => {} },
      };
    }
    if (request === 'electron-updater') {
      return {
        autoUpdater: { on: () => {}, quitAndInstall: () => {} },
      };
    }
    return origLoad.call(this, request, parent, isMain);
  };

  try {
    const updateServicePath = path.join(DESKTOP_DIR, 'services', 'updateService.js');
    delete require.cache[require.resolve(updateServicePath)];
    const { UpdateService } = require(updateServicePath);

    const svc = new UpdateService();
    svc.log = () => {};

    // 4a. Async pre-update backup uses fs.promises.copyFile and creates all SQLite + JSON backups cleanly
    const dataDir = path.join(tmpDir, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'lab.db'), 'SQLITE_MAIN_CONTENT');
    fs.writeFileSync(path.join(dataDir, 'lab.db-wal'), 'WAL_CONTENT');
    fs.writeFileSync(path.join(dataDir, 'lab_store.json'), '{"patients":[]}');
    process.env.LABRYO_DATA_DIR = dataDir;

    const backupPromise = svc.createPreUpdateBackup();
    assert.ok(backupPromise && typeof backupPromise.then === 'function', 'createPreUpdateBackup() must return a Promise (async)');
    const backupOk = await backupPromise;
    assert.equal(backupOk, true);

    const backupsDir = path.join(dataDir, 'backups');
    const created = fs.readdirSync(backupsDir);
    assert.ok(created.some((f) => f.endsWith('_lab.db')), 'lab.db backup must be created');
    assert.ok(created.some((f) => f.endsWith('_lab.db-wal')), 'lab.db-wal backup must be created');
    assert.ok(created.some((f) => f.endsWith('_lab_store.json')), 'lab_store.json backup must be created');
    assert.ok(!created.some((f) => f.includes('.tmp-')), 'No leftover atomic temp files should remain');

    // 4b. Strict PID tracking safety (NEVER returns own Electron parent PID!)
    svc.setBackendPidProvider(() => process.pid);
    assert.equal(svc.getTrackedBackendPid(), null, 'getTrackedBackendPid() must refuse to return current Electron process.pid');
    svc.setBackendPidProvider(() => -1);
    assert.equal(svc.getTrackedBackendPid(), null);
    svc.setBackendPidProvider(() => 43210);
    assert.equal(svc.getTrackedBackendPid(), 43210, 'getTrackedBackendPid() must return valid child backend PID');

    // 4c. Static source verification: no blocking copyFileSync, no blanket Get-Process -Name node
    const updSrc = readText('apps', 'desktop', 'services', 'updateService.js');
    assert.ok(!updSrc.includes('copyFileSync'), 'updateService.js must NOT use blocking fs.copyFileSync');
    assert.ok(updSrc.includes('fs.promises.copyFile'), 'updateService.js must use non-blocking fs.promises.copyFile');
    assert.ok(!updSrc.includes('Get-Process -Name node'), 'updateService.js must NOT kill all processes named node');
    assert.ok(updSrc.includes('Stop-Process -Force -Id ${trackedBackendPid}'), 'updateService.js must kill strictly by tracked PID');
  } finally {
    (Module as any)._load = origLoad;
    if (origDataDir === undefined) delete process.env.LABRYO_DATA_DIR;
    else process.env.LABRYO_DATA_DIR = origDataDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log('   ✓ updateService.js async pre-update backup & strict PID-safe kill passed');
}

function testSlimX64PackagingAndInstallerNsh() {
  console.log('▶ [5/6] Testing build-standalone-installer.js slimmer x64 packaging & installer.nsh...');

  const builderMod = require('../../tools/build-standalone-installer.js');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-phase2-pkg-'));

  try {
    // 5a. resolveSmokeTestRuntime selects Electron with ELECTRON_RUN_AS_NODE=1 when available
    const fakeDesktop = path.join(tmpDir, 'desktop');
    const fakeUnpacked = path.join(fakeDesktop, 'dist', 'win-unpacked');
    fs.mkdirSync(fakeUnpacked, { recursive: true });
    const fakeElectronExe = path.join(fakeUnpacked, 'Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية.exe');
    fs.writeFileSync(fakeElectronExe, 'stub');

    const runtime = builderMod.resolveSmokeTestRuntime({
      rootDir: tmpDir,
      desktopDir: fakeDesktop,
      engineDir: path.join(fakeDesktop, 'engine'),
    });
    assert.equal(runtime.useElectronRunAsNode, true, 'Smoke gate must choose ELECTRON_RUN_AS_NODE=1 when x64 Electron binary exists');
    assert.equal(runtime.runtimeExe, fakeElectronExe);

    // 5b. Source checks for single canonical seed/public copy, Prisma WASM/generator/binary & .d.ts pruning, and ELECTRON_RUN_AS_NODE=1
    const builderSrc = readText('tools', 'build-standalone-installer.js');
    assert.ok(builderSrc.includes("'generator-build'"), 'build-standalone-installer.js must strip @prisma/client/generator-build');
    assert.ok(builderSrc.includes("'binary.js'"), 'build-standalone-installer.js must strip @prisma/client/runtime/binary.js');
    assert.ok(builderSrc.includes("file.endsWith('.wasm')"), 'build-standalone-installer.js must strip unused Prisma *.wasm files');
    assert.ok(builderSrc.includes("entry.name.endsWith('.d.ts')"), 'build-standalone-installer.js must strip *.d.ts declarations');
    assert.ok(builderSrc.includes("entry.name === '@types'"), 'build-standalone-installer.js must strip @types packages');
    assert.ok(builderSrc.includes("ELECTRON_RUN_AS_NODE: '1'"), 'Smoke Gate must spawn Electron with ELECTRON_RUN_AS_NODE=1');
    assert.ok(builderSrc.includes('shell: false'), 'Smoke Gate must spawn Electron with shell: false');
    assert.ok(
      !builderSrc.includes('fs.cpSync(publicSrc, rootPublicDest'),
      'build-standalone-installer.js must NOT duplicate public/ into standalone root'
    );

    // 5c. installer.nsh checks: tree kill (/T) for Electron + child, port 8080 kill in both customInit & customUnInstall
    const nshSrc = readText('apps', 'desktop', 'installer.nsh');
    assert.ok(nshSrc.includes('taskkill /F /T /IM "Labryo LIMS'), 'installer.nsh must tree-kill Electron parent + ELECTRON_RUN_AS_NODE child');
    const uninstMatch = nshSrc.match(/!macro customUnInstall([\s\S]*?)!macroend/);
    assert.ok(uninstMatch && uninstMatch[1].includes(':8080'), 'installer.nsh customUnInstall must kill residual :8080 listener');
    assert.ok(nshSrc.includes('protocol=TCP localport=8080 profile=private'), 'installer.nsh must preserve Private firewall rules');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log('   ✓ build-standalone-installer.js slimmer x64 packaging & installer.nsh verified');
}

async function run() {
  console.log('🧪 Running Wave 2A Desktop Startup, Pooled Electron PDF/Image & Slim x64 Packaging Suite...');
  await testElectronPdfRenderer();
  await testWebPdfAndImageElectronDelegation();
  await testMainJsPhase2StartupAndRunAsNode();
  await testUpdateServiceAsyncBackupAndPidKill();
  testSlimX64PackagingAndInstallerNsh();
  console.log('▶ [6/6] Final integrity check complete.');
  console.log('✅ ALL WAVE 2A DESKTOP PACKAGING & POOLED PDF/IMAGE TESTS PASSED.');
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Wave 2A desktop/PDF test failed:', err);
    process.exit(1);
  });
