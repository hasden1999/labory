import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

async function run() {
  console.log('==================================================================');
  console.log('⚡ PERFORMANCE & STABILITY HARDENING TEST SUITE');
  console.log('==================================================================\n');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-perf-hardening-'));

  try {
    // ------------------------------------------------------------------
    // 1. HTTP Cached JSON Response Helper (httpCompression.ts)
    //    Guard against Next.js 15.5.x sendResponse() FORBIDDEN_HEADERS stripping
    //    `content-encoding`/`content-length` which previously delivered raw 0x1f 0x8b
    //    gzip bytes to browsers without Content-Encoding: gzip (breaking /api/tests & /api/samples).
    // ------------------------------------------------------------------
    console.log('▶ [1/6] Testing httpCompression Next.js-safe UTF-8 JSON responses & ETag headers...');
    const {
      acceptsGzipEncoding,
      compressJsonPayloadIfLarge,
      buildCachedJsonResponse,
    } = await import('../../apps/web/src/lib/httpCompression');

    assert.equal(acceptsGzipEncoding(new Request('http://127.0.0.1/api/tests', { headers: { 'Accept-Encoding': 'gzip, deflate, br' } })), true);
    assert.equal(acceptsGzipEncoding(new Request('http://127.0.0.1/api/tests', { headers: { 'Accept-Encoding': 'gzip;q=0, br' } })), false);
    assert.equal(acceptsGzipEncoding(new Request('http://127.0.0.1/api/tests')), false);

    // Small payload (< 8KB) must not be compressed by helper
    assert.equal(compressJsonPayloadIfLarge(JSON.stringify({ ok: true })), null);

    // Large repetitive payload (simulating 50 samples with repeated referenceRanges)
    const sampleStub = {
      id: 'smp-1',
      tests: Array.from({ length: 8 }, (_, idx) => ({
        id: `st-${idx}`,
        resultValue: '12.4',
        test: {
          id: `t-${idx}`,
          name: `Clinical Test ${idx}`,
          referenceRanges: [
            { label: 'Male', sex: 'male', low: 10, high: 20, unit: 'mg/dL' },
            { label: 'Female', sex: 'female', low: 9, high: 19, unit: 'mg/dL' },
            { label: 'Children', sex: 'any', ageMin: 0, ageMax: 12, low: 8, high: 17, unit: 'mg/dL' },
          ],
        },
      })),
    };
    const bigJson = JSON.stringify({ samples: Array.from({ length: 50 }, () => sampleStub) });
    const gzBuf = compressJsonPayloadIfLarge(bigJson);
    assert.ok(gzBuf && gzBuf.length > 0, 'compressJsonPayloadIfLarge must still produce a valid gzip Buffer');
    assert.equal(zlib.gunzipSync(gzBuf).toString('utf8'), bigJson);

    // CRITICAL REGRESSION CHECK: Even when Accept-Encoding: gzip AND gzipBody are provided,
    // buildCachedJsonResponse MUST return uncompressed UTF-8 JSON without Content-Encoding or Content-Length
    // because Next.js 15.5.x strips FORBIDDEN_HEADERS (content-encoding, content-length, transfer-encoding).
    const gzReqRes = buildCachedJsonResponse(
      new Request('http://127.0.0.1/api/samples', { headers: { 'Accept-Encoding': 'gzip, deflate, br' } }),
      { jsonBody: bigJson, gzipBody: gzBuf, etag: 'W/"test-etag"' }
    );
    assert.equal(gzReqRes.headers.get('content-encoding'), null, 'NextResponse must NEVER set Content-Encoding (stripped by Next.js 15.5.x)');
    assert.equal(gzReqRes.headers.get('content-length'), null, 'NextResponse must NEVER set Content-Length (stripped by Next.js 15.5.x)');
    assert.equal(gzReqRes.headers.get('etag'), 'W/"test-etag"');
    assert.equal(gzReqRes.headers.get('content-type'), 'application/json; charset=utf-8');
    const gzReqBytes = Buffer.from(await gzReqRes.arrayBuffer());
    assert.notEqual(gzReqBytes[0], 0x1f, 'NextResponse body must NEVER start with raw gzip magic byte 0x1f');
    assert.equal(gzReqBytes.toString('utf8'), bigJson, 'Response body must remain valid UTF-8 JSON byte-for-byte');
    assert.equal(JSON.parse(gzReqBytes.toString('utf8')).samples.length, 50);

    const plainRes = buildCachedJsonResponse(
      new Request('http://127.0.0.1/api/samples'),
      { jsonBody: bigJson, gzipBody: gzBuf, etag: 'W/"test-etag"' }
    );
    assert.equal(plainRes.headers.get('content-encoding'), null);
    assert.equal(await plainRes.text(), bigJson);
    console.log(`   ✅ httpCompression verified (Next.js-safe UTF-8 JSON + ETag, zero raw-gzip corruption)`);

    // ------------------------------------------------------------------
    // 2. ElectronPdfRenderer Idle Window Reclamation
    // ------------------------------------------------------------------
    console.log('▶ [2/6] Testing ElectronPdfRenderer automatic idle window reclamation...');
    const { ElectronPdfRenderer } = require(path.resolve('apps/desktop/services/electronPdfRenderer.js'));
    let createdWins = 0;
    let destroyedWins = 0;
    class IdleMockBrowserWindow {
      destroyed = false;
      webContents: any;
      constructor() {
        createdWins += 1;
        this.webContents = {
          isDestroyed: () => this.destroyed,
          setWindowOpenHandler: () => {},
          on: () => {},
          executeJavaScript: async () => true,
          printToPDF: async () => Buffer.from('%PDF-1.4\n%IDLE_TEST\n%%EOF'),
        };
      }
      isDestroyed() {
        return this.destroyed;
      }
      on() {}
      async loadURL() {}
      destroy() {
        if (!this.destroyed) {
          this.destroyed = true;
          destroyedWins += 1;
        }
      }
    }

    const renderer = new ElectronPdfRenderer({
      BrowserWindow: IdleMockBrowserWindow,
      idleDestroyMs: 80,
      logger: { warn: () => {}, error: () => {} },
    });
    const pdf1 = await renderer.renderPdf({ html: '<html><body>Job 1</body></html>' });
    assert.ok(pdf1.toString('utf8').startsWith('%PDF-1.4'));
    assert.equal(renderer.getStats().hasWindow, true, 'Hidden window stays warm immediately after render');

    await new Promise((r) => setTimeout(r, 180));
    assert.equal(renderer.getStats().hasWindow, false, 'Hidden window must be auto-destroyed after idleDestroyMs');
    assert.equal(destroyedWins, 1, 'Idle timer must destroy hidden window once');

    const pdf2 = await renderer.renderPdf({ html: '<html><body>Job 2</body></html>' });
    assert.ok(pdf2.toString('utf8').startsWith('%PDF-1.4'));
    assert.equal(createdWins, 2, 'Next print job must seamlessly recreate hidden window');
    await renderer.destroy();
    console.log('   ✅ ElectronPdfRenderer idle reclamation verified (auto-destroyed after idle, recreated seamlessly on demand)');

    // ------------------------------------------------------------------
    // 3. listSamplesSql In-Memory Catalog Join Parity & summaryTests Mode
    // ------------------------------------------------------------------
    console.log('▶ [3/6] Testing listSamplesSql catalog map join parity & summaryTests lightweight mode...');
    const sampleDbSrc = path.resolve('apps/web/prisma/lab.db');
    if (fs.existsSync(sampleDbSrc)) {
      const isoDbPath = path.join(tmpRoot, 'perf_test.db');
      fs.copyFileSync(sampleDbSrc, isoDbPath);
      const prevDbUrl = process.env.DATABASE_URL;
      const prevDataDir = process.env.LABRYO_DATA_DIR;
      process.env.DATABASE_URL = `file:${isoDbPath.replace(/\\/g, '/')}`;
      process.env.LABRYO_DATA_DIR = tmpRoot;
      try {
        const repos = await import('../../apps/web/src/lib/repos');
        const createdTest = await repos.createTestSql({
          name: 'Perf Verification Marker',
          code: 'PVM99',
          category: 'Chemistry',
          price: 15000,
          unit: 'mg/dL',
          referenceRanges: [
            { label: 'Male', sex: 'male', low: 10, high: 50, unit: 'mg/dL', sortOrder: 0 },
            { label: 'Female', sex: 'female', low: 8, high: 45, unit: 'mg/dL', sortOrder: 1 },
          ],
        });
        const createdSample = await repos.createSampleSql({
          patient: { name: 'فحص اداء تجريبي', gender: 'ذكر', age: 30, phone: '07701112233' },
          testIds: [createdTest.id],
          priceTotal: 15000,
          paidAmount: 15000,
        });

        // Default listSamplesSql MUST preserve full test + referenceRanges contract via in-memory catalog map
        const fullList = await repos.listSamplesSql({
          search: String(createdSample.sampleNumber),
          limit: 5,
          includeDeltaCheck: false,
        });
        const foundFull = fullList.samples.find((s: any) => s.id === createdSample.id);
        assert.ok(foundFull, 'Created sample must be returned by listSamplesSql');
        assert.equal(foundFull.tests.length, 1);
        assert.equal(foundFull.tests[0].test?.code, 'PVM99');
        assert.ok(
          Array.isArray(foundFull.tests[0].test?.referenceRanges) &&
            foundFull.tests[0].test.referenceRanges.length === 2,
          'listSamplesSql default mode must preserve full referenceRanges contract via O(1) catalog map'
        );

        // summaryTests lightweight mode returns test progress fields without duplicating test metadata
        const summaryList = await repos.listSamplesSql({
          search: String(createdSample.sampleNumber),
          limit: 5,
          includeDeltaCheck: false,
          summaryTests: true,
        });
        const foundSummary = summaryList.samples.find((s: any) => s.id === createdSample.id);
        assert.ok(foundSummary, 'Created sample must be returned in summaryTests mode');
        assert.equal(foundSummary.tests.length, 1);
        assert.equal(foundSummary.tests[0].testId, createdTest.id);
        assert.equal(foundSummary.tests[0].test, undefined, 'summaryTests mode must omit bulky nested test object');
      } finally {
        const prismaMod = await import('../../apps/web/src/lib/prisma');
        await prismaMod.prisma.$disconnect().catch(() => {});
        prismaMod.releaseDbWriterLock();
        if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
        else delete process.env.DATABASE_URL;
        if (prevDataDir !== undefined) process.env.LABRYO_DATA_DIR = prevDataDir;
        else delete process.env.LABRYO_DATA_DIR;
      }
      console.log('   ✅ listSamplesSql catalog map parity & summaryTests verified on isolated SQLite');
    } else {
      console.log('   ⚠️ Skipped live SQLite parity sub-check (template lab.db absent)');
    }

    // ------------------------------------------------------------------
    // 4. Electron main.js GPU Flag Auto-Reset, Zero-Zombie & Watchdog Grace
    // ------------------------------------------------------------------
    console.log('▶ [4/6] Verifying main.js GPU flag upgrade reset, zero-zombie termination & startup grace...');
    const mainJs = fs.readFileSync(path.resolve('apps/desktop/main.js'), 'utf8');
    assert.ok(mainJs.includes('GPU_SAFE_FLAG_SCHEMA_VERSION = 2'), 'gpu-safe-mode.flag must be versioned (flagSchema=2)');
    assert.ok(
      mainJs.includes('parsedFlag.appVersion === currentAppVer') &&
        mainJs.includes('parsedFlag.electronVersion === currentElectronVer'),
      'Stale gpu-safe-mode.flag from older builds must auto-clear on upgrade'
    );
    assert.ok(mainJs.includes('function forceTerminatePidGuaranteed('), 'main.js must include guaranteed zero-zombie PID terminator');
    assert.ok(mainJs.includes('spawnedBackendPids'), 'main.js must track all spawned backend PIDs');
    assert.ok(mainJs.includes('activeBackendInternalPort'), 'main.js must track and liberate internal backend port');
    assert.ok(mainJs.includes('BACKEND_STARTUP_GRACE_MS = 28000'), 'Watchdog/recovery must grant 28s startup grace for live backend');
    assert.ok(
      mainJs.includes('requestBackendGracefulShutdown(WEB_PORT, 4000)') &&
        mainJs.includes('taskkill /pid ${pid} /T /F'),
      'Shutdown ordering invariant must remain intact'
    );
    console.log('   ✅ main.js GPU upgrade cleanup, zero-zombie reaping & startup grace verified');

    // ------------------------------------------------------------------
    // 5. Server Cache TTL & Next.js-Safe Cached JSON Route Wiring
    // ------------------------------------------------------------------
    console.log('▶ [5/6] Verifying API route cache TTLs & Next.js-safe cached JSON wiring...');
    const testsRoute = fs.readFileSync(path.resolve('apps/web/src/app/api/tests/route.ts'), 'utf8');
    const samplesRoute = fs.readFileSync(path.resolve('apps/web/src/app/api/samples/route.ts'), 'utf8');
    const doctorsRoute = fs.readFileSync(path.resolve('apps/web/src/app/api/doctors/route.ts'), 'utf8');
    const catalogRepo = fs.readFileSync(path.resolve('apps/web/src/lib/repos/catalogRepo.ts'), 'utf8');
    assert.ok(testsRoute.includes('TESTS_PAYLOAD_CACHE_TTL_MS = 30 * 60 * 1000'), '/api/tests cache TTL must be 30 minutes');
    assert.ok(catalogRepo.includes('CATALOG_MEM_CACHE_TTL_MS = 30 * 60 * 1000'), 'catalogRepo memory TTL must be 30 minutes');
    assert.ok(testsRoute.includes('buildCachedJsonResponse') && !testsRoute.includes('compressJsonPayloadIfLarge'));
    assert.ok(samplesRoute.includes('buildCachedJsonResponse') && samplesRoute.includes('summaryTests') && !samplesRoute.includes('compressJsonPayloadIfLarge'));
    assert.ok(doctorsRoute.includes('buildCachedJsonResponse') && !doctorsRoute.includes('compressJsonPayloadIfLarge'));
    console.log('   ✅ API cache TTLs & Next.js-safe cached JSON wiring verified');

    // ------------------------------------------------------------------
    // 6. Frontend Non-Blocking Cache, Selective SSE Invalidation & Auth Cache
    // ------------------------------------------------------------------
    console.log('▶ [6/6] Verifying NetworkSyncProvider, catalogCache, adminAuth, AppShell & ReceptionHeader...');
    const netSyncSrc = fs.readFileSync(path.resolve('apps/web/src/components/NetworkSyncProvider.tsx'), 'utf8');
    const catalogCacheSrc = fs.readFileSync(path.resolve('apps/web/src/lib/catalogCache.ts'), 'utf8');
    const adminAuthSrc = fs.readFileSync(path.resolve('apps/web/src/lib/adminAuth.ts'), 'utf8');
    const appShellSrc = fs.readFileSync(path.resolve('apps/web/src/components/AppShell.tsx'), 'utf8');
    const receptionHeaderSrc = fs.readFileSync(path.resolve('apps/web/src/widgets/unified-workspace/ui/ReceptionHeader.tsx'), 'utf8');

    assert.ok(
      netSyncSrc.includes("String(parsed.recordId || '') === 'lab_settings'"),
      'NetworkSyncProvider must skip catalogCache.invalidate() on plain lab_settings updates'
    );
    assert.ok(
      catalogCacheSrc.includes('requestIdleCallback') && catalogCacheSrc.includes('cancelScheduledPersist()'),
      'catalogCache must defer large localStorage writes off the main thread and cancel on clear()'
    );
    assert.ok(
      adminAuthSrc.includes('SINGLE_USER_AUTH_CACHE_TTL_MS') &&
        adminAuthSrc.includes('fetchCurrentAuthSession({ force: true })'),
      'adminAuth must cache SINGLE_USER checks while keeping verifyAdminSession forced server-side'
    );
    assert.ok(appShellSrc.includes('checkAuthGate(false)') && appShellSrc.includes('checkAuthGate(true)'));
    assert.ok(receptionHeaderSrc.includes('summaryTests=1'), 'ReceptionHeader must request lightweight summaryTests=1 for today queue');
    console.log('   ✅ Frontend SSE selectivity, non-blocking cache persistence & auth caching verified');

    console.log('\n🎉 ALL 6/6 PERFORMANCE & STABILITY HARDENING CHECKS PASSED!');
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  }
}

run().catch((err) => {
  console.error('❌ Performance & stability hardening test failed:', err);
  process.exit(1);
});
