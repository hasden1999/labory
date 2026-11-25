import type { TestItem, PanelItem } from './catalogData';
import { apiRequest } from './api';

export interface DoctorItem {
  id: string;
  name: string;
  phone?: string;
  clinic?: string;
  specialty?: string;
  commissionPercent: number;
}

const CATALOG_SYNC_VERSION = '2026-11-16-v241-modern-reference-ranges';

let cachedTests: TestItem[] = [];
let cachedPanels: PanelItem[] = [];
let cachedDoctors: DoctorItem[] = [];
let cachedFrequencies: Record<string, number> = {};
let lastFetchTime = 0;
let inFlightRefresh: Promise<{ tests: TestItem[]; panels: PanelItem[]; doctors: DoctorItem[] }> | null = null;
let fallbackSeedPromise: Promise<void> | null = null;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CATALOG_VERSION_STORAGE_KEY = 'labryo_catalog_version';

const subscribers = new Set<() => void>();

function notifySubscribers() {
  subscribers.forEach((cb) => {
    try { cb(); } catch {}
  });
}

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

if (typeof window !== 'undefined') {
  try {
    const cachedVersion = localStorage.getItem(CATALOG_VERSION_STORAGE_KEY);
    if (cachedVersion !== CATALOG_SYNC_VERSION) {
      localStorage.removeItem('labryo_cached_tests');
      localStorage.removeItem('labryo_cached_panels');
      localStorage.removeItem('labryo_cached_doctors');
      localStorage.removeItem('labryo_cached_frequencies');
    } else {
      const rawTests = localStorage.getItem('labryo_cached_tests');
      const rawPanels = localStorage.getItem('labryo_cached_panels');
      const rawDoctors = localStorage.getItem('labryo_cached_doctors');
      const rawFrequencies = localStorage.getItem('labryo_cached_frequencies');
      if (rawTests) {
        const parsed = JSON.parse(rawTests);
        if (Array.isArray(parsed) && parsed.length > 0) {
          cachedTests = parsed;
        }
      }
      if (rawPanels) cachedPanels = JSON.parse(rawPanels);
      if (rawDoctors) cachedDoctors = JSON.parse(rawDoctors);
      if (rawFrequencies) cachedFrequencies = JSON.parse(rawFrequencies);
    }
    if (cachedTests.length === 0) {
      void ensureFallbackCatalogSeeded();
    }
  } catch {}

  window.addEventListener('storage', (event) => {
    try {
      let changed = false;
      if (event.key === 'labryo_cached_tests' && event.newValue) {
        cachedTests = JSON.parse(event.newValue);
        changed = true;
      }
      if (event.key === 'labryo_cached_panels' && event.newValue) {
        cachedPanels = JSON.parse(event.newValue);
        changed = true;
      }
      if (event.key === 'labryo_cached_doctors' && event.newValue) {
        cachedDoctors = JSON.parse(event.newValue);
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
      catalogCache.refresh();
    }
  });
}

export const catalogCache = {
  getTests(): TestItem[] { return cachedTests; },
  getPanels(): PanelItem[] { return cachedPanels; },
  getDoctors(): DoctorItem[] { return cachedDoctors; },
  getFrequencies(): Record<string, number> { return cachedFrequencies; },
  isStale(): boolean { return Date.now() - lastFetchTime > CACHE_TTL_MS; },
  subscribe(callback: () => void): () => void {
    subscribers.add(callback);
    return () => { subscribers.delete(callback); };
  },
  invalidate(): Promise<{ tests: TestItem[]; panels: PanelItem[]; doctors: DoctorItem[] }> {
    lastFetchTime = 0;
    return this.refresh(true);
  },
  async refresh(force = false): Promise<{ tests: TestItem[]; panels: PanelItem[]; doctors: DoctorItem[] }> {
    if (!force && !catalogCache.isStale() && cachedTests.length > 0) {
      return { tests: cachedTests, panels: cachedPanels, doctors: cachedDoctors };
    }
    if (inFlightRefresh) {
      return inFlightRefresh;
    }
    inFlightRefresh = (async () => {
      try {
        const [testsRes, doctorsRes] = await Promise.all([apiRequest('/tests'), apiRequest('/doctors')]);
        if (testsRes?.tests && Array.isArray(testsRes.tests) && testsRes.tests.length > 0) cachedTests = testsRes.tests;
        if (testsRes?.panels && Array.isArray(testsRes.panels) && testsRes.panels.length > 0) cachedPanels = testsRes.panels;
        if (doctorsRes && Array.isArray(doctorsRes) && doctorsRes.length > 0) cachedDoctors = doctorsRes;
        if (testsRes?.frequencies && typeof testsRes.frequencies === 'object') cachedFrequencies = testsRes.frequencies;
        lastFetchTime = Date.now();
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(CATALOG_VERSION_STORAGE_KEY, CATALOG_SYNC_VERSION);
            localStorage.setItem('labryo_cached_tests', JSON.stringify(cachedTests));
            localStorage.setItem('labryo_cached_panels', JSON.stringify(cachedPanels));
            localStorage.setItem('labryo_cached_doctors', JSON.stringify(cachedDoctors));
            localStorage.setItem('labryo_cached_frequencies', JSON.stringify(cachedFrequencies));
          } catch {}
        }
        notifySubscribers();
      } catch (err) {
        console.warn('[CatalogCache] Background refresh failed, using cached catalog:', err);
      }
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
    if (tests && Array.isArray(tests)) cachedTests = tests;
    if (panels && Array.isArray(panels)) cachedPanels = panels;
    if (doctors && Array.isArray(doctors)) cachedDoctors = doctors;
    lastFetchTime = Date.now();
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(CATALOG_VERSION_STORAGE_KEY, CATALOG_SYNC_VERSION);
        if (tests) localStorage.setItem('labryo_cached_tests', JSON.stringify(tests));
        if (panels) localStorage.setItem('labryo_cached_panels', JSON.stringify(panels));
        if (doctors) localStorage.setItem('labryo_cached_doctors', JSON.stringify(doctors));
      } catch {}
    }
    notifySubscribers();
  },
  clear() {
    lastFetchTime = 0;
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(CATALOG_VERSION_STORAGE_KEY);
        localStorage.removeItem('labryo_cached_tests');
        localStorage.removeItem('labryo_cached_panels');
      } catch {}
    }
  },
};