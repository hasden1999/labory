/**
 * Unit & contract regression tests for Wave 2A Frontend Runtime Performance,
 * Bundle Splitting, api.ts Caching/ETag, Service Worker hygiene & Settings Auth-Mode UI.
 *
 * Run with: npx tsx tests/unit/phase2FrontendPerf.test.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..', '..');

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

class MemoryStorage {
  private map = new Map<string, string>();
  public setCalls: Array<{ key: string; bytes: number }> = [];

  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }

  setItem(key: string, value: string): void {
    this.setCalls.push({ key, bytes: String(value).length });
    this.map.set(key, String(value));
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }
}

function makeResponse(opts: {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}): Response {
  const status = opts.status ?? 200;
  const headerMap = new Map<string, string>();
  for (const [k, v] of Object.entries(opts.headers || {})) {
    headerMap.set(k.toLowerCase(), v);
  }
  const hasJson = opts.body !== undefined && status !== 304 && !headerMap.has('content-type');
  if (hasJson) {
    headerMap.set('content-type', 'application/json; charset=utf-8');
  }
  const rawText =
    status === 304 || opts.body === undefined
      ? ''
      : typeof opts.body === 'string'
        ? opts.body
        : JSON.stringify(opts.body);

  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name: string) {
        return headerMap.get(name.toLowerCase()) ?? null;
      },
    },
    async text() {
      return rawText;
    },
    async json() {
      return JSON.parse(rawText);
    },
  } as unknown as Response;
}

async function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`  [PASS] ${name}`);
  };

  console.log('🧪 Running Wave 2A Frontend Performance & Caching Unit Tests...\n');

  const prevWindow = (globalThis as any).window;
  const prevLocalStorage = (globalThis as any).localStorage;
  const prevFetch = globalThis.fetch;

  const storage = new MemoryStorage();
  const winListeners = new Map<string, Set<(...args: any[]) => void>>();

  (globalThis as any).localStorage = storage;
  (globalThis as any).window = {
    location: { origin: 'http://127.0.0.1:8080', hostname: '127.0.0.1' },
    addEventListener(evt: string, fn: (...args: any[]) => void) {
      if (!winListeners.has(evt)) winListeners.set(evt, new Set());
      winListeners.get(evt)!.add(fn);
    },
    removeEventListener(evt: string, fn: (...args: any[]) => void) {
      winListeners.get(evt)?.delete(fn);
    },
  };

  try {
    const apiMod = await import('../../apps/web/src/lib/api');
    const { apiRequest, invalidateApiCache } = apiMod;

    // -------------------------------------------------------------------------
    // 1. _apiInflight concurrent GET deduplication
    // -------------------------------------------------------------------------
    invalidateApiCache();
    let inflightFetchCount = 0;
    let releaseDeferred!: () => void;
    const deferred = new Promise<void>((resolve) => {
      releaseDeferred = resolve;
    });

    globalThis.fetch = (async () => {
      inflightFetchCount += 1;
      await deferred;
      return makeResponse({
        status: 200,
        body: { tests: [{ id: 't-glu', code: 'FBS', name: 'Glucose', price: 5000 }], panels: [] },
        headers: { ETag: 'W/"tests-1-dedup"' },
      });
    }) as typeof fetch;

    const p1 = apiRequest('/tests');
    const p2 = apiRequest('/tests');
    const p3 = apiRequest('/tests');
    releaseDeferred();
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    assert.equal(inflightFetchCount, 1, '3 concurrent GET /tests calls must share ONE network request');
    assert.deepEqual(r1, r2);
    assert.deepEqual(r2, r3);
    pass('api.ts deduplicates concurrent identical GET requests via _apiInflight');

    // -------------------------------------------------------------------------
    // 2. ETag / 304 Not Modified revalidation (without cache: 'no-store')
    // -------------------------------------------------------------------------
    const capturedRequests: Array<{ url: string; init: RequestInit | undefined }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedRequests.push({ url: String(input), init });
      const reqHeaders = (init?.headers || {}) as Record<string, string>;
      if (reqHeaders['If-None-Match'] === 'W/"tests-1-dedup"') {
        return makeResponse({
          status: 304,
          headers: { ETag: 'W/"tests-1-dedup"' },
        });
      }
      return makeResponse({
        status: 200,
        body: { tests: [{ id: 'unexpected' }], panels: [] },
      });
    }) as typeof fetch;

    const revalidated = await apiRequest('/tests', 'GET', undefined, { forceRevalidate: true });
    assert.equal(capturedRequests.length, 1, 'forceRevalidate must issue conditional request');
    assert.equal(capturedRequests[0].init?.cache, 'no-cache', 'GET must use cache: no-cache (not no-store) for ETag support');
    assert.equal(
      ((capturedRequests[0].init?.headers || {}) as Record<string, string>)['If-None-Match'],
      'W/"tests-1-dedup"',
      'GET revalidation must send cached ETag in If-None-Match header'
    );
    assert.equal(revalidated.tests[0].id, 't-glu', '304 Not Modified must return cached response body without re-parsing');
    pass('api.ts supports ETag / If-None-Match + 304 Not Modified and avoids cache: no-store on GET');

    // -------------------------------------------------------------------------
    // 3. Smart prefix cache invalidation (keeps /tests warm across /samples mutations)
    // -------------------------------------------------------------------------
    invalidateApiCache();
    const fetchLog: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method || 'GET';
      const url = String(input);
      fetchLog.push(`${method} ${url}`);
      return makeResponse({ status: 200, body: { ok: true, url, seq: fetchLog.length } });
    }) as typeof fetch;

    // Warm GET caches
    await apiRequest('/tests');
    await apiRequest('/settings');
    await apiRequest('/samples?page=1');
    await apiRequest('/financials/summary?timeframe=month');
    await apiRequest('/patients/search?q=ali');
    fetchLog.length = 0;

    // Mutate /samples -> must invalidate /samples, /patients, /financials, while keeping /tests & /settings WARM!
    await apiRequest('/samples', 'POST', { patientName: 'Ali' });
    fetchLog.length = 0;

    await apiRequest('/tests');
    await apiRequest('/settings');
    assert.equal(fetchLog.length, 0, '/tests and /settings must stay cached after POST /samples');

    await apiRequest('/samples?page=1');
    await apiRequest('/financials/summary?timeframe=month');
    await apiRequest('/patients/search?q=ali');
    assert.equal(fetchLog.length, 3, '/samples, /financials, and /patients must be invalidated by POST /samples');

    // Mutate /tests -> invalidates /tests while keeping /settings warm
    fetchLog.length = 0;
    await apiRequest('/tests/t-1', 'PUT', { price: 8000 });
    fetchLog.length = 0;
    await apiRequest('/settings');
    assert.equal(fetchLog.length, 0, '/settings must stay cached after PUT /tests/t-1');
    await apiRequest('/tests');
    assert.equal(fetchLog.length, 1, '/tests must be invalidated after PUT /tests/t-1');

    // Unknown mutation route -> clears non-static keys while keeping /tests warm!
    await apiRequest('/custom-other', 'GET');
    fetchLog.length = 0;
    await apiRequest('/custom-other', 'POST', { a: 1 });
    fetchLog.length = 0;
    await apiRequest('/tests');
    assert.equal(fetchLog.length, 0, 'Fallback mutation invalidation must keep /tests warm');
    await apiRequest('/custom-other');
    assert.equal(fetchLog.length, 1, 'Fallback mutation invalidation must clear non-static keys');
    pass('api.ts applies targeted prefix invalidation and keeps /tests warm across sample/unknown mutations');

    // -------------------------------------------------------------------------
    // 4. Real server/auth error propagation (ZERO silent fake zero-revenue fallbacks)
    // -------------------------------------------------------------------------
    invalidateApiCache();
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/financials/summary')) {
        return makeResponse({ status: 500, body: { message: 'Database locked' } });
      }
      if (url.includes('/reports/dashboard')) {
        return makeResponse({ status: 401, body: { message: 'Unauthorized' } });
      }
      if (url.includes('/settings')) {
        return makeResponse({ status: 403, body: { message: 'Forbidden' } });
      }
      return makeResponse({ status: 500, body: { message: 'Server error' } });
    }) as typeof fetch;

    await assert.rejects(
      () => apiRequest('/financials/summary?timeframe=month'),
      (err: any) => err?.status === 500 && String(err?.message).includes('Database locked'),
      'HTTP 500 on /financials/summary must propagate instead of faking 0 revenue'
    );
    await assert.rejects(
      () => apiRequest('/reports/dashboard'),
      (err: any) => err?.status === 401,
      'HTTP 401 on /reports/dashboard must propagate instead of faking 0 dashboard'
    );
    await assert.rejects(
      () => apiRequest('/settings'),
      (err: any) => err?.status === 403,
      'HTTP 403 on /settings must propagate instead of returning blank DEFAULT_SETTINGS'
    );

    const apiSrc = readSource('apps/web/src/lib/api.ts');
    assert.ok(!apiSrc.includes('getCurrentUser_unused'), 'Dead getCurrentUser_unused() must be removed');
    assert.ok(!apiSrc.includes('SWR_MAX_STALE_MS'), 'Unused SWR_MAX_STALE_MS must be removed');
    assert.ok(!apiSrc.includes('handleClientFallback'), 'Silent zero-data handleClientFallback() must be removed');
    pass('api.ts propagates HTTP 500/401/403 cleanly (no fake zero revenue) and removes dead code');

    // -------------------------------------------------------------------------
    // 5. Service Worker hygiene (no fetch-doubling listener, keeps install/activate)
    // -------------------------------------------------------------------------
    const swSrc = readSource('apps/web/public/sw.js');
    assert.ok(swSrc.includes("addEventListener('install'"), 'sw.js must preserve install lifecycle');
    assert.ok(swSrc.includes('skipWaiting()'), 'sw.js must call skipWaiting()');
    assert.ok(swSrc.includes("addEventListener('activate'"), 'sw.js must preserve activate lifecycle');
    assert.ok(swSrc.includes('clients.claim()'), 'sw.js must call clients.claim()');
    assert.ok(!swSrc.includes("addEventListener('fetch'"), 'sw.js must NOT register a fetch interceptor');
    assert.ok(!swSrc.includes('fetch(event.request)'), 'sw.js must NOT double/intercept requests');

    const layoutSrc = readSource('apps/web/src/app/layout.tsx');
    assert.ok(layoutSrc.includes("register('/sw.js'"), 'layout.tsx must register /sw.js for PWA & SW upgrade');
    pass('sw.js removes fetch-doubling interceptor while preserving valid PWA install/activate lifecycle');

    // -------------------------------------------------------------------------
    // 6. catalogCache.ts: /api/doctors?lite=1, lazy fallback, skip redundant localStorage writes
    // -------------------------------------------------------------------------
    const catalogCacheSrc = readSource('apps/web/src/lib/catalogCache.ts');
    assert.ok(
      catalogCacheSrc.includes("apiRequest('/doctors?lite=1'"),
      'catalogCache.ts must fetch lightweight /doctors?lite=1'
    );
    assert.ok(
      !catalogCacheSrc.includes("apiRequest('/doctors')"),
      'catalogCache.ts must NOT call heavy /doctors endpoint without ?lite=1'
    );
    assert.ok(
      !catalogCacheSrc.includes('void ensureFallbackCatalogSeeded()'),
      'catalogCache.ts must NOT eagerly import 673 KB catalogData at module load time'
    );

    const { catalogCache } = await import('../../apps/web/src/lib/catalogCache');
    catalogCache.clear();
    invalidateApiCache();
    storage.clear();
    storage.setCalls.length = 0;

    const requestedCatalogUrls: string[] = [];
    const sampleServerTests = [
      { id: 't-1', code: 'FBS', name: 'Fasting Blood Sugar', category: 'Biochemistry', price: 5000, unit: 'mg/dL' },
      { id: 't-2', code: 'CBC', name: 'Complete Blood Count', category: 'Hematology', price: 10000, unit: '' },
    ];
    const sampleServerDoctors = [{ id: 'd-1', name: 'Dr. Test', commissionPercent: 10 }];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedCatalogUrls.push(url);
      if (url.includes('/tests')) {
        return makeResponse({
          status: 200,
          body: { tests: sampleServerTests, panels: [], frequencies: { FBS: 12 } },
        });
      }
      if (url.includes('/doctors?lite=1')) {
        return makeResponse({ status: 200, body: sampleServerDoctors });
      }
      return makeResponse({ status: 404, body: { message: 'Not found' } });
    }) as typeof fetch;

    const firstRefresh = await catalogCache.refresh(true);
    assert.ok(
      requestedCatalogUrls.some((u) => u.includes('/doctors?lite=1')),
      'catalogCache.refresh() must request /api/doctors?lite=1'
    );
    assert.equal(firstRefresh.tests.length, 2, 'Clean first boot must load tests from /api/tests without eager fallback');
    assert.equal(firstRefresh.doctors.length, 1);

    // Repeat refresh with identical payload -> must skip redundant JSON.stringify + localStorage.setItem!
    const writesAfterFirst = storage.setCalls.length;
    assert.ok(writesAfterFirst > 0, 'First refresh should persist catalog to localStorage');
    storage.setCalls.length = 0;

    await catalogCache.refresh(true);
    assert.equal(
      storage.setCalls.length,
      0,
      `Identical catalog refresh must skip redundant localStorage writes (got ${storage.setCalls.length})`
    );

    // Now simulate /api/tests failing on an empty cache -> must lazily fall back to ./catalogData!
    catalogCache.clear();
    invalidateApiCache();
    storage.clear();
    globalThis.fetch = (async () => makeResponse({ status: 500, body: { message: 'DB offline' } })) as typeof fetch;
    const fallbackRes = await catalogCache.refresh(true);
    assert.ok(
      fallbackRes.tests.length > 100,
      `Failed /api/tests on empty cache must lazily load fallback catalogData (got ${fallbackRes.tests.length})`
    );
    pass('catalogCache.ts uses /doctors?lite=1, skips redundant localStorage writes, and lazily imports catalogData only on failure');

    // -------------------------------------------------------------------------
    // 7. LabContext, NetworkSyncProvider, UnifiedWorkspace, Financials, PrintPreview, Providers & Settings contracts
    // -------------------------------------------------------------------------
    const labCtxSrc = readSource('apps/web/src/components/LabContext.tsx');
    assert.ok(labCtxSrc.includes("authMode?: 'SINGLE_USER' | 'MULTI_USER'"), 'LabProfile must include authMode');
    assert.ok(labCtxSrc.includes("authMode: 'SINGLE_USER'"), 'DEFAULT_LAB_PROFILE must default authMode to SINGLE_USER');
    assert.ok(labCtxSrc.includes('areValuesDeepEqual'), 'LabContext must compare remote profile deeply before setLabProfile/localStorage writes');

    const netSyncSrc = readSource('apps/web/src/components/NetworkSyncProvider.tsx');
    assert.ok(netSyncSrc.includes('useMemo<NetworkSyncContextType>'), 'NetworkSyncProvider must memoize context value with useMemo');
    assert.ok(!netSyncSrc.includes('setLastEventId'), 'NetworkSyncProvider must NOT store rapidly changing lastEventId in React state');

    const hookSrc = readSource('apps/web/src/widgets/unified-workspace/model/useUnifiedWorkspace.ts');
    assert.ok(hookSrc.includes('catalogById') && hookSrc.includes('catalogByCode'), 'useUnifiedWorkspace must build memoized catalogById & catalogByCode Maps');
    assert.ok(hookSrc.includes('catalogById.get(testId)'), 'updateResultValue must use O(1) catalogById.get lookup');
    assert.ok(hookSrc.includes('catalogById.get(targetId)'), 'auto-calc effect must use O(1) catalogById.get lookup');
    assert.ok(!hookSrc.includes('catalogTests.find((t) => t.id === testId)'), 'Linear catalogTests.find in updateResultValue must be removed');
    assert.ok(!hookSrc.includes('catalogTests.find((t) => t.id === targetId)'), 'Linear catalogTests.find in auto-calc must be removed');
    assert.ok(
      !hookSrc.includes("localStorage.setItem('labryo_test_frequencies'") && hookSrc.includes('sessionFreqDeltaRef'),
      'frequencyMap must be server-authoritative with zero localStorage shadowing writes (Wave 4A)'
    );

    const wsSrc = readSource('apps/web/src/widgets/unified-workspace/ui/UnifiedWorkspace.tsx');
    assert.ok(wsSrc.includes('if (!activeSpecialModal) return null;'), 'UnifiedWorkspace must defer syntheticSample until a modal is open');

    const finSrc = readSource('apps/web/src/app/financials/page.tsx');
    assert.ok(finSrc.includes("import('../../components/common/PrintPreviewModal')"), 'financials/page.tsx must lazy-load PrintPreviewModal');
    assert.ok(finSrc.includes('const loadLedger = useCallback') && finSrc.includes('const loadSummary = useCallback') && finSrc.includes('const loadDebts = useCallback') && finSrc.includes('const loadDoctors = useCallback'), 'financials/page.tsx must split loadAll into independent targeted loaders');

    const printModalSrc = readSource('apps/web/src/components/common/PrintPreviewModal.tsx');
    assert.ok(printModalSrc.includes('}, [isModalOpen]);'), 'PrintPreviewModal must key getDesktopPrinters() on modal open, not on every previewUrl/paperSize toggle');
    assert.ok(printModalSrc.includes('_cachedDesktopPrinters'), 'PrintPreviewModal must cache desktop printers');

    const providersSrc = readSource('apps/web/src/components/Providers.tsx');
    assert.ok(providersSrc.includes("dynamic(() => import('./LabOnboardingModal'), { ssr: false })"), 'Providers must lazy-load LabOnboardingModal');
    assert.ok(providersSrc.includes("dynamic(() => import('./FirstRunGuidedTour'), { ssr: false })"), 'Providers must lazy-load FirstRunGuidedTour');
    assert.ok(providersSrc.includes('<LabOnboardingModal />') && providersSrc.includes('<FirstRunGuidedTour />'), 'Providers must keep mounting onboarding and tour');

    const settingsSrc = readSource('apps/web/src/app/settings/page.tsx');
    const systemSrc = readSource('apps/web/src/components/settings/SystemSettingsView.tsx');
    const waSrc = readSource('apps/web/src/components/whatsapp/WhatsAppSettingsView.tsx');
    assert.ok(settingsSrc.includes("import('../../components/workspace/PaperDesignerV2')"), 'settings/page.tsx must lazy-load PaperDesignerV2');
    assert.ok(systemSrc.includes("import('../network/NetworkSettingsPanel')"), 'SystemSettingsView.tsx must lazy-load NetworkSettingsPanel');
    assert.ok(!waSrc.includes('handleConnectWhatsApp(false, true)'), 'WhatsAppSettingsView.tsx must NOT silently auto-connect Baileys on mount');
    assert.ok(waSrc.includes('اتصال واتساب'), 'WhatsAppSettingsView.tsx must provide explicit اتصال واتساب connect button');
    assert.ok(systemSrc.includes('وضع الدخول وصلاحيات الموظفين'), 'SystemSettingsView.tsx must render Auth Mode card');
    assert.ok(systemSrc.includes('مختبر فردي (دخول سريع تلقائي)'), 'Auth Mode card must include SINGLE_USER Arabic option');
    assert.ok(systemSrc.includes('متعدد الموظفين (تسجيل دخول وصلاحيات PIN)'), 'Auth Mode card must include MULTI_USER Arabic option');
    assert.ok(systemSrc.includes("updateLabProfile({ authMode: nextMode })"), 'Auth Mode card must persist via updateLabProfile({ authMode })');

    pass('All Wave 2A runtime smoothness, bundle-splitting, PrintPreviewModal, and Settings Auth-Mode contracts verified');

    console.log(`\n✅ phase2FrontendPerf.test.ts: All ${passed}/${passed} checks passed!`);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = prevWindow;
    if (prevLocalStorage === undefined) delete (globalThis as any).localStorage;
    else (globalThis as any).localStorage = prevLocalStorage;
  }
}

runTests().catch((err) => {
  console.error('\n❌ phase2FrontendPerf.test.ts failed:', err);
  process.exit(1);
});
