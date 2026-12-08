import type { TestItem, PanelItem } from './catalogData';
import { CATALOG_SYNC_VERSION } from '@lab-manager/domain';
import { APP_RUNTIME_VERSION } from './appVersion';
import { getObservedServerBootId, registerInMemoryCacheClearer } from './versionHandshake';
import { apiRequest } from './api';

export interface DoctorItem {
  id: string;
  name: string;
  phone?: string;
  clinic?: string;
  specialty?: string;
  commissionPercent: number;
}

const CATALOG_CACHE_EPOCH = `${APP_RUNTIME_VERSION}:${CATALOG_SYNC_VERSION}`;
const CATALOG_VERSION_STORAGE_KEY = 'labryo_catalog_version';
const SERVER_CATALOG_VERSION_KEY = 'labryo_server_catalog_version';
const CACHE_TTL_MS = 10 * 60 * 1000;

let cachedTests: TestItem[] = [];
let cachedPanels: PanelItem[] = [];
let cachedDoctors: DoctorItem[] = [];
let cachedFrequencies: Record<string, number> = {};
let lastFetchTime = 0;
let inFlightRefresh: Promise<{ tests: TestItem[]; panels: PanelItem[]; doctors: DoctorItem[] }> | null = null;
let fallbackSeedPromise: Promise<void> | null = null;
let hasHydratedFromStorage = false;

let lastSavedVersion = '';
let lastServerCatalogVersion = '';
let lastSavedTestsSig = '';
let lastSavedPanelsSig = '';
let lastSavedDoctorsSig = '';
let lastSavedFreqsSig = '';

interface PendingPersistOpts {
  tests?: boolean;
  panels?: boolean;
  doctors?: boolean;
  frequencies?: boolean;
  forceTestsWrite?: boolean;
}
let pendingPersistOpts: PendingPersistOpts | null = null;
let pendingPersistHandle: number | ReturnType<typeof setTimeout> | null = null;
let pendingPersistUsesIdle = false;

function cancelScheduledPersist() {
  if (pendingPersistHandle !== null) {
    try {
      if (pendingPersistUsesIdle && typeof window !== 'undefined' && typeof (window as any).cancelIdleCallback === 'function') {
        (window as any).cancelIdleCallback(pendingPersistHandle);
      } else {
        clearTimeout(pendingPersistHandle as ReturnType<typeof setTimeout>);
      }
    } catch {}
    pendingPersistHandle = null;
    pendingPersistUsesIdle = false;
  }
  pendingPersistOpts = null;
}

const subscribers = new Set<() => void>();

function notifySubscribers() {
  subscribers.forEach((cb) => {
    try {
      cb();
    } catch {}
  });
}

// Fast FNV-1a 32-bit string hash helper (avoids allocating ~1 MB JSON strings just to check equality)
function fnv1aUpdate(hash: number, str: string): number {
  let h = hash;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function computeTestsSignature(tests: TestItem[]): string {
  if (!Array.isArray(tests) || tests.length === 0) return '0:0';
  let h = 2166136261;
  for (let i = 0; i < tests.length; i++) {
    const t: any = tests[i];
    if (!t) continue;
    h = fnv1aUpdate(h, String(t.id ?? ''));
    h = fnv1aUpdate(h, '|');
    h = fnv1aUpdate(h, String(t.code ?? ''));
    h = fnv1aUpdate(h, '|');
    h = fnv1aUpdate(h, String(t.name ?? ''));
    h = fnv1aUpdate(h, '|');
    h = fnv1aUpdate(h, String(t.arabicName ?? ''));
    h = fnv1aUpdate(h, '|');
    h = fnv1aUpdate(h, String(t.category ?? ''));
    h = fnv1aUpdate(h, '|');
    h = fnv1aUpdate(h, String(t.price ?? ''));
    h = fnv1aUpdate(h, '|');
    h = fnv1aUpdate(h, String(t.unit ?? ''));
    h = fnv1aUpdate(h, '|');
    h = fnv1aUpdate(h, String(t.refRangeText ?? t.referenceRange ?? ''));
    h = fnv1aUpdate(h, '|');
    h = fnv1aUpdate(h, String(t.refRangeLow ?? ''));
    h = fnv1aUpdate(h, ':');
    h = fnv1aUpdate(h, String(t.refRangeHigh ?? ''));
    h = fnv1aUpdate(h, '|');
    h = fnv1aUpdate(h, String(t.criticalLow ?? ''));
    h = fnv1aUpdate(h, ':');
    h = fnv1aUpdate(h, String(t.criticalHigh ?? ''));
    h = fnv1aUpdate(h, '|');
    h = fnv1aUpdate(h, String(t.active ?? ''));
    h = fnv1aUpdate(h, '|');
    h = fnv1aUpdate(h, String(t.updatedAt ?? ''));
    h = fnv1aUpdate(h, '|');
    h = fnv1aUpdate(h, String(t.categoryUserEdited ?? ''));
    h = fnv1aUpdate(h, '|');
    h = fnv1aUpdate(h, String(t.isUserEdited ?? ''));
    h = fnv1aUpdate(h, '|');
    h = fnv1aUpdate(h, String(t.specialtyId ?? ''));
    h = fnv1aUpdate(h, '|');
    h = fnv1aUpdate(h, String(t.groupId ?? ''));
    h = fnv1aUpdate(h, '|');
    h = fnv1aUpdate(h, String(t.sortOrder ?? ''));
    h = fnv1aUpdate(h, '|');
    h = fnv1aUpdate(h, String(t.tubeType ?? ''));
    h = fnv1aUpdate(h, '|');
    h = fnv1aUpdate(h, String(t.normalMaleLow ?? ''));
    h = fnv1aUpdate(h, ':');
    h = fnv1aUpdate(h, String(t.normalMaleHigh ?? ''));
    h = fnv1aUpdate(h, '|');
    h = fnv1aUpdate(h, String(t.normalFemaleLow ?? ''));
    h = fnv1aUpdate(h, ':');
    h = fnv1aUpdate(h, String(t.normalFemaleHigh ?? ''));
    if (Array.isArray(t.referenceRanges) && t.referenceRanges.length > 0) {
      h = fnv1aUpdate(h, '#');
      h = fnv1aUpdate(h, String(t.referenceRanges.length));
      for (let j = 0; j < t.referenceRanges.length; j++) {
        const r = t.referenceRanges[j];
        if (!r) continue;
        h = fnv1aUpdate(
          h,
          `${r.id ?? ''}:${r.label ?? ''}:${r.sex ?? ''}:${r.ageMin ?? ''}-${r.ageMax ?? ''}:${r.ageUnit ?? ''}:${r.low ?? ''}-${r.high ?? ''}:${r.text ?? ''}:${r.unit ?? ''}:${r.note ?? ''}:${r.isUserEdited ?? ''}:${r.sortOrder ?? ''};`
        );
      }
    }
    h = fnv1aUpdate(h, '\n');
  }
  return `${tests.length}:${h.toString(16)}`;
}

function computePanelsSignature(panels: PanelItem[]): string {
  if (!Array.isArray(panels) || panels.length === 0) return '0:0';
  let h = 2166136261;
  for (let i = 0; i < panels.length; i++) {
    const p: any = panels[i];
    if (!p) continue;
    const rawIds: string[] = Array.isArray(p.testIds) && p.testIds.length > 0
      ? p.testIds.map((id: any) => String(id ?? ''))
      : Array.isArray(p.items)
        ? p.items.map((it: any) => String(it?.testId ?? it?.test?.id ?? ''))
        : [];
    const sortedIds = rawIds.filter(Boolean).sort().join(',');
    h = fnv1aUpdate(
      h,
      `${p.id ?? ''}|${p.name ?? ''}|${p.description ?? ''}|${p.price ?? ''}|${sortedIds}|${p.updatedAt ?? ''}\n`
    );
  }
  return `${panels.length}:${h.toString(16)}`;
}

function computeDoctorsSignature(doctors: DoctorItem[]): string {
  if (!Array.isArray(doctors) || doctors.length === 0) return '0:0';
  let h = 2166136261;
  for (let i = 0; i < doctors.length; i++) {
    const d: any = doctors[i];
    if (!d) continue;
    h = fnv1aUpdate(
      h,
      `${d.id ?? ''}|${d.name ?? ''}|${d.phone ?? ''}|${d.clinic ?? ''}|${d.specialty ?? ''}|${d.commissionPercent ?? d.commissionRate ?? ''}\n`
    );
  }
  return `${doctors.length}:${h.toString(16)}`;
}

function computeFrequenciesSignature(freqs: Record<string, number>): string {
  if (!freqs || typeof freqs !== 'object') return '0:0';
  const keys = Object.keys(freqs).sort();
  if (keys.length === 0) return '0:0';
  let h = 2166136261;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    h = fnv1aUpdate(h, `${k}=${freqs[k]};`);
  }
  return `${keys.length}:${h.toString(16)}`;
}

function ensureHydratedFromStorage() {
  if (hasHydratedFromStorage || typeof window === 'undefined') return;
  hasHydratedFromStorage = true;
  try {
    const cachedVersion = localStorage.getItem(CATALOG_VERSION_STORAGE_KEY);
    if (cachedVersion !== CATALOG_CACHE_EPOCH) {
      localStorage.removeItem('labryo_cached_tests');
      localStorage.removeItem('labryo_cached_panels');
      localStorage.removeItem('labryo_cached_doctors');
      localStorage.removeItem('labryo_cached_frequencies');
      localStorage.removeItem('labryo_test_frequencies');
      localStorage.removeItem(SERVER_CATALOG_VERSION_KEY);
      lastSavedVersion = '';
      lastServerCatalogVersion = '';
      lastSavedTestsSig = '';
      lastSavedPanelsSig = '';
      lastSavedDoctorsSig = '';
      lastSavedFreqsSig = '';
      return;
    }

    lastSavedVersion = cachedVersion;
    lastServerCatalogVersion = localStorage.getItem(SERVER_CATALOG_VERSION_KEY) || '';
    const rawTests = localStorage.getItem('labryo_cached_tests');
    const rawPanels = localStorage.getItem('labryo_cached_panels');
    const rawDoctors = localStorage.getItem('labryo_cached_doctors');
    const rawFrequencies = localStorage.getItem('labryo_cached_frequencies');

    if (rawTests) {
      const parsed = JSON.parse(rawTests);
      if (Array.isArray(parsed) && parsed.length > 0) {
        cachedTests = parsed;
        lastSavedTestsSig = computeTestsSignature(cachedTests);
      }
    }
    if (rawPanels) {
      const parsed = JSON.parse(rawPanels);
      if (Array.isArray(parsed)) {
        cachedPanels = parsed;
        lastSavedPanelsSig = computePanelsSignature(cachedPanels);
      }
    }
    if (rawDoctors) {
      const parsed = JSON.parse(rawDoctors);
      if (Array.isArray(parsed)) {
        cachedDoctors = parsed;
        lastSavedDoctorsSig = computeDoctorsSignature(cachedDoctors);
      }
    }
    if (rawFrequencies) {
      const parsed = JSON.parse(rawFrequencies);
      if (parsed && typeof parsed === 'object') {
        cachedFrequencies = parsed;
        lastSavedFreqsSig = computeFrequenciesSignature(cachedFrequencies);
      }
    }
  } catch {}
}

function flushPersistToLocalStorageNow(opts: PendingPersistOpts) {
  if (typeof window === 'undefined') return;
  try {
    let wroteAny = false;
    if (opts.tests) {
      const sig = computeTestsSignature(cachedTests);
      if (opts.forceTestsWrite || sig !== lastSavedTestsSig || lastSavedVersion !== CATALOG_CACHE_EPOCH) {
        localStorage.setItem('labryo_cached_tests', JSON.stringify(cachedTests));
        lastSavedTestsSig = sig;
        wroteAny = true;
      }
    }
    if (opts.panels) {
      const sig = computePanelsSignature(cachedPanels);
      if (sig !== lastSavedPanelsSig || lastSavedVersion !== CATALOG_CACHE_EPOCH) {
        localStorage.setItem('labryo_cached_panels', JSON.stringify(cachedPanels));
        lastSavedPanelsSig = sig;
        wroteAny = true;
      }
    }
    if (opts.doctors) {
      const sig = computeDoctorsSignature(cachedDoctors);
      if (sig !== lastSavedDoctorsSig || lastSavedVersion !== CATALOG_CACHE_EPOCH) {
        localStorage.setItem('labryo_cached_doctors', JSON.stringify(cachedDoctors));
        lastSavedDoctorsSig = sig;
        wroteAny = true;
      }
    }
    if (opts.frequencies) {
      const sig = computeFrequenciesSignature(cachedFrequencies);
      if (sig !== lastSavedFreqsSig || lastSavedVersion !== CATALOG_CACHE_EPOCH) {
        localStorage.setItem('labryo_cached_frequencies', JSON.stringify(cachedFrequencies));
        lastSavedFreqsSig = sig;
        wroteAny = true;
      }
    }
    if (wroteAny && lastSavedVersion !== CATALOG_CACHE_EPOCH) {
      localStorage.setItem(CATALOG_VERSION_STORAGE_KEY, CATALOG_CACHE_EPOCH);
      lastSavedVersion = CATALOG_CACHE_EPOCH;
    }
  } catch {}
}

function persistChangedToLocalStorage(opts: PendingPersistOpts) {
  if (typeof window === 'undefined') return;
  // Defer synchronous ~1.7 MB JSON.stringify + localStorage.setItem to an idle slice
  // so clicking, typing, or navigating never stutters on the main thread.
  pendingPersistOpts = {
    tests: Boolean(pendingPersistOpts?.tests || opts.tests),
    panels: Boolean(pendingPersistOpts?.panels || opts.panels),
    doctors: Boolean(pendingPersistOpts?.doctors || opts.doctors),
    frequencies: Boolean(pendingPersistOpts?.frequencies || opts.frequencies),
    forceTestsWrite: Boolean(pendingPersistOpts?.forceTestsWrite || opts.forceTestsWrite),
  };
  if (pendingPersistHandle !== null) return;
  const runFlush = () => {
    const batch = pendingPersistOpts;
    pendingPersistHandle = null;
    pendingPersistUsesIdle = false;
    pendingPersistOpts = null;
    if (batch) {
      flushPersistToLocalStorageNow(batch);
    }
  };
  if (typeof (window as any).requestIdleCallback === 'function') {
    pendingPersistUsesIdle = true;
    pendingPersistHandle = (window as any).requestIdleCallback(runFlush, { timeout: 1200 });
  } else {
    // Non-browser / headless test environments without requestIdleCallback flush synchronously
    runFlush();
  }
}

// Lazily loads the 673 KB fallback catalog chunk ONLY if /api/tests fails or returns empty
function ensureFallbackCatalogSeeded(): Promise<void> {
  if (cachedTests.length > 0) return Promise.resolve();
  if (fallbackSeedPromise) return fallbackSeedPromise;
  fallbackSeedPromise = import('./catalogData')
    .then((mod) => {
      let updated = false;
      if (cachedTests.length === 0 && Array.isArray(mod.INITIAL_TESTS_CATALOG)) {
        cachedTests = [...mod.INITIAL_TESTS_CATALOG];
        updated = true;
      }
      if (cachedPanels.length === 0 && Array.isArray(mod.INITIAL_PANELS)) {
        cachedPanels = [...mod.INITIAL_PANELS];
        updated = true;
      }
      if (cachedDoctors.length === 0 && Array.isArray(mod.INITIAL_DOCTORS)) {
        cachedDoctors = [...mod.INITIAL_DOCTORS];
        updated = true;
      }
      if (updated) {
        notifySubscribers();
      }
    })
    .catch(() => {})
    .finally(() => {
      fallbackSeedPromise = null;
    });
  return fallbackSeedPromise;
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event) => {
    try {
      let changed = false;
      if (event.key === 'labryo_cached_tests' && event.newValue) {
        cachedTests = JSON.parse(event.newValue);
        lastSavedTestsSig = computeTestsSignature(cachedTests);
        changed = true;
      }
      if (event.key === 'labryo_cached_panels' && event.newValue) {
        cachedPanels = JSON.parse(event.newValue);
        lastSavedPanelsSig = computePanelsSignature(cachedPanels);
        changed = true;
      }
      if (event.key === 'labryo_cached_doctors' && event.newValue) {
        cachedDoctors = JSON.parse(event.newValue);
        lastSavedDoctorsSig = computeDoctorsSignature(cachedDoctors);
        changed = true;
      }
      if (changed) {
        lastFetchTime = Date.now();
        notifySubscribers();
      }
    } catch {}
  });

  window.addEventListener('focus', () => {
    if (catalogCache.isStale()) {
      void catalogCache.refresh();
    }
  });
}

export const catalogCache = {
  getTests(): TestItem[] {
    ensureHydratedFromStorage();
    return cachedTests;
  },
  getPanels(): PanelItem[] {
    ensureHydratedFromStorage();
    return cachedPanels;
  },
  getDoctors(): DoctorItem[] {
    ensureHydratedFromStorage();
    return cachedDoctors;
  },
  getFrequencies(): Record<string, number> {
    ensureHydratedFromStorage();
    return cachedFrequencies;
  },
  isStale(): boolean {
    return Date.now() - lastFetchTime > CACHE_TTL_MS;
  },
  subscribe(callback: () => void): () => void {
    subscribers.add(callback);
    return () => {
      subscribers.delete(callback);
    };
  },
  invalidate(): Promise<{ tests: TestItem[]; panels: PanelItem[]; doctors: DoctorItem[] }> {
    lastFetchTime = 0;
    return this.refresh(true);
  },
  async refresh(force = false): Promise<{ tests: TestItem[]; panels: PanelItem[]; doctors: DoctorItem[] }> {
    ensureHydratedFromStorage();
    if (!force && !catalogCache.isStale() && cachedTests.length > 0) {
      return { tests: cachedTests, panels: cachedPanels, doctors: cachedDoctors };
    }
    if (inFlightRefresh) {
      return inFlightRefresh;
    }
    inFlightRefresh = (async () => {
      const reqOpts = force ? { forceRevalidate: true } : undefined;
      let testsChanged = false;
      let panelsChanged = false;
      let doctorsChanged = false;
      let freqsChanged = false;
      let testsFetchFailed = false;

      const [testsOutcome, doctorsOutcome] = await Promise.allSettled([
        apiRequest('/tests', 'GET', undefined, reqOpts),
        apiRequest('/doctors?lite=1', 'GET', undefined, reqOpts),
      ]);

      let serverVersionChanged = false;
      let incomingServerVersion = '';

      if (testsOutcome.status === 'fulfilled') {
        const testsRes = testsOutcome.value;
        const hasValidTestsPayload = Boolean(
          testsRes && typeof testsRes === 'object' && Array.isArray(testsRes.tests)
        );
        if (!hasValidTestsPayload) {
          testsFetchFailed = true;
          console.warn('[CatalogCache] Background /tests returned invalid or null payload');
        } else {
          if (testsRes?.catalogVersion !== undefined && testsRes?.catalogVersion !== null) {
            const bootPrefix = getObservedServerBootId() || 'boot0';
            incomingServerVersion = `${bootPrefix}:${String(testsRes.catalogVersion)}`;
            if (incomingServerVersion !== lastServerCatalogVersion) {
              serverVersionChanged = true;
            }
          }
          if (testsRes.tests.length > 0) {
            const nextSig = computeTestsSignature(testsRes.tests);
            if (serverVersionChanged || nextSig !== lastSavedTestsSig || cachedTests.length === 0) {
              cachedTests = testsRes.tests;
              testsChanged = true;
            }
          }
          if (testsRes?.panels && Array.isArray(testsRes.panels)) {
            const nextSig = computePanelsSignature(testsRes.panels);
            if (serverVersionChanged || nextSig !== lastSavedPanelsSig || (testsRes.panels.length > 0 && cachedPanels.length === 0)) {
              cachedPanels = testsRes.panels;
              panelsChanged = true;
            }
          }
          if (testsRes?.frequencies && typeof testsRes.frequencies === 'object') {
            const nextSig = computeFrequenciesSignature(testsRes.frequencies);
            if (nextSig !== lastSavedFreqsSig) {
              cachedFrequencies = testsRes.frequencies;
              freqsChanged = true;
            }
          }
        }
      } else {
        testsFetchFailed = true;
        console.warn('[CatalogCache] Background /tests refresh failed:', testsOutcome.reason);
      }

      if (doctorsOutcome.status === 'fulfilled') {
        const rawDoctors = doctorsOutcome.value;
        const doctorsList = Array.isArray(rawDoctors)
          ? rawDoctors
          : Array.isArray(rawDoctors?.doctors)
            ? rawDoctors.doctors
            : null;
        if (doctorsList) {
          const nextSig = computeDoctorsSignature(doctorsList);
          if (nextSig !== lastSavedDoctorsSig || (doctorsList.length > 0 && cachedDoctors.length === 0)) {
            cachedDoctors = doctorsList;
            doctorsChanged = true;
          }
        }
      } else {
        console.warn('[CatalogCache] Background /doctors?lite=1 refresh failed:', doctorsOutcome.reason);
      }

      if (!testsFetchFailed) {
        lastFetchTime = Date.now();
        if (incomingServerVersion) {
          lastServerCatalogVersion = incomingServerVersion;
          if (typeof window !== 'undefined') {
            try {
              localStorage.setItem(SERVER_CATALOG_VERSION_KEY, incomingServerVersion);
            } catch {}
          }
        }
        persistChangedToLocalStorage({
          tests: testsChanged,
          panels: panelsChanged,
          doctors: doctorsChanged,
          frequencies: freqsChanged,
          forceTestsWrite: serverVersionChanged,
        });
        if (testsChanged || panelsChanged || doctorsChanged || freqsChanged) {
          notifySubscribers();
        }
      } else if (doctorsChanged) {
        persistChangedToLocalStorage({ doctors: true });
        notifySubscribers();
      }

      // Only dynamically import the 673 KB static fallback chunk if /api/tests failed (or returned empty)
      // and we still have zero tests in cache.
      if (cachedTests.length === 0) {
        await ensureFallbackCatalogSeeded();
      }

      return { tests: cachedTests, panels: cachedPanels, doctors: cachedDoctors };
    })().finally(() => {
      inFlightRefresh = null;
    });
    return inFlightRefresh;
  },
  update(tests?: TestItem[], panels?: PanelItem[], doctors?: DoctorItem[]) {
    ensureHydratedFromStorage();
    let changed = false;
    if (tests && Array.isArray(tests)) {
      cachedTests = tests;
      changed = true;
    }
    if (panels && Array.isArray(panels)) {
      cachedPanels = panels;
      changed = true;
    }
    if (doctors && Array.isArray(doctors)) {
      cachedDoctors = doctors;
      changed = true;
    }
    if (!changed) return;
    lastFetchTime = Date.now();
    persistChangedToLocalStorage({
      tests: Boolean(tests),
      panels: Boolean(panels),
      doctors: Boolean(doctors),
    });
    notifySubscribers();
  },
  clear() {
    cancelScheduledPersist();
    cachedTests = [];
    cachedPanels = [];
    cachedDoctors = [];
    cachedFrequencies = {};
    lastFetchTime = 0;
    hasHydratedFromStorage = false;
    lastSavedVersion = '';
    lastServerCatalogVersion = '';
    lastSavedTestsSig = '';
    lastSavedPanelsSig = '';
    lastSavedDoctorsSig = '';
    lastSavedFreqsSig = '';
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(CATALOG_VERSION_STORAGE_KEY);
        localStorage.removeItem(SERVER_CATALOG_VERSION_KEY);
        localStorage.removeItem('labryo_cached_tests');
        localStorage.removeItem('labryo_cached_panels');
        localStorage.removeItem('labryo_cached_doctors');
        localStorage.removeItem('labryo_cached_frequencies');
        localStorage.removeItem('labryo_test_frequencies');
      } catch {}
    }
  },
};

registerInMemoryCacheClearer(() => {
  catalogCache.clear();
});
