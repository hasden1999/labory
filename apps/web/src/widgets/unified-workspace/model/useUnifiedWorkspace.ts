'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  UnifiedPatientState,
  UnifiedCartItem,
  UnifiedResultItem,
  UnifiedInvoiceState,
  UnifiedTubeBadge,
  UnifiedViewMode,
  UnifiedWorkspaceReturn,
} from './types';
import { deriveTubeBadges } from '../lib/tubeBadges';
import {
  orderCatalogByImportance,
  getMostUsedTests,
  getFavoriteTests,
  normalizeCategory,
  matchesReceptionCategory,
  RECEPTION_CATEGORIES,
} from '../lib/catalogOrdering';
import {
  computeDiscountFromNetTotal,
  computeDiscountFromPercent,
} from '../lib/discountPricing';
import { resolveQuickBundleTests } from '../lib/quickBundles';
import { catalogCache } from '../../../lib/catalogCache';
import { apiRequest } from '../../../lib/api';
import { fetchCurrentAuthSession } from '../../../lib/adminAuth';
import { normalizeRoleClient } from '../../../lib/staffRoles';
import { toLocalDayString } from '../../../lib/formatters';
import { useLab } from '../../../components/LabContext';
import { useToast } from '../../../components/Toast';
import {
  computeAgeBreakdown,
  normalizeAgeToBirthDate,
  normalizeClinicalGender,
  classifyResultRange,
  evaluatePanicFlag,
  matchPatientReferenceRange,
  isFastingGlucoseTest,
  isFastingInsulinTest,
  isHomaIrTest,
  LIPID_CATALOG_IDS,
  parseClinicalNumericValue,
  encodeManualFlagOverride,
  parseManualFlagOverride,
  computeAllDerivedTests,
  isFormulaCalculatedTest,
  hasAnyFormulaSupport,
  matchesClinicalFormulaSearch,
  resolveTubeClassificationOptionsFromSettings,
  parseSampleClinicalContext,
  type DerivedTestEntryInput,
  type ManualFlagOverride,
  type SampleClinicalContext,
} from '@lab-manager/domain';
import { toEnglishDigits } from '../../../lib/formatters';
import { evaluateQualitativeResult } from '../../../lib/qualitativeResultOptions';

const VIEW_MODE_STORAGE_KEY = 'labryo_intake_view_mode';
const FAVORITE_TESTS_STORAGE_KEY = 'labryo_favorite_test_ids';
const HIDDEN_QUICK_BUNDLES_STORAGE_KEY = 'labryo_hidden_quick_bundles';

const INITIAL_PATIENT: UnifiedPatientState = {
  id: null,
  name: '',
  phone: '',
  gender: null,
  ageYears: '',
  ageMonths: '',
  ageDays: '',
  birthDate: '',
  birthDateEstimated: true,
  doctorId: null,
  doctorName: '',
  companyName: '',
  isUrgent: false,
  notes: '',
  visitCount: 0,
  outstandingDebt: 0,
  lastTestIds: [],
};

let _cachedStaticCountsRef: any[] | null = null;
let _cachedStaticCountsValue: Record<string, number> | null = null;

export function mergeFrequenciesStable(
  prev: Record<string, number>,
  incoming?: Record<string, number> | null,
  sessionDelta?: Record<string, number> | null
): Record<string, number> {
  if (!incoming || typeof incoming !== 'object') return prev;
  const next: Record<string, number> = { ...incoming };
  if (sessionDelta && typeof sessionDelta === 'object') {
    for (const [k, delta] of Object.entries(sessionDelta)) {
      if (typeof delta === 'number' && delta > 0) {
        next[k] = (Number(next[k]) || 0) + delta;
      }
    }
  }
  const prevKeys = Object.keys(prev);
  const nextKeys = Object.keys(next);
  if (prevKeys.length === nextKeys.length) {
    let allSame = true;
    for (let i = 0; i < nextKeys.length; i++) {
      const k = nextKeys[i];
      if (prev[k] !== next[k]) {
        allSame = false;
        break;
      }
    }
    if (allSame) return prev;
  }
  return next;
}

export function useUnifiedWorkspace(): UnifiedWorkspaceReturn {
  // Silently remove old classic viewMode key from localStorage on launch
  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(VIEW_MODE_STORAGE_KEY);
      } catch (e) {}
    }
  }, []);

  // -------------------------------------------------------------
  // 2. Patient State & Bidirectional Y/M/D <-> DOB Sync
  // -------------------------------------------------------------
  const [patient, setPatient] = useState<UnifiedPatientState>(INITIAL_PATIENT);
  const [clinicalContext, setClinicalContextState] = useState<SampleClinicalContext | null>(null);
  const setClinicalContext = useCallback((ctx: SampleClinicalContext | null) => {
    setClinicalContextState(parseSampleClinicalContext(ctx));
  }, []);

  const updatePatientField = useCallback(<K extends keyof UnifiedPatientState>(field: K, value: UnifiedPatientState[K]) => {
    setPatient((prev) => ({ ...prev, [field]: value }));
  }, []);

  const syncAgeToDob = useCallback((years: number | '', months: number | '', days: number | '') => {
    const y = typeof years === 'number' ? years : 0;
    const m = typeof months === 'number' ? months : 0;
    const d = typeof days === 'number' ? days : 0;

    if (y === 0 && m === 0 && d === 0) {
      setPatient((prev) => ({
        ...prev,
        ageYears: years,
        ageMonths: months,
        ageDays: days,
      }));
      return;
    }

    const normalized = normalizeAgeToBirthDate({ years: y, months: m, days: d });
    const isoDate = toLocalDayString(normalized.birthDate);

    setPatient((prev) => ({
      ...prev,
      ageYears: years,
      ageMonths: months,
      ageDays: days,
      birthDate: isoDate,
      birthDateEstimated: true,
    }));
  }, []);

  const setAgeYears = useCallback((years: number | '') => {
    setPatient((prev) => {
      const y = typeof years === 'number' && !isNaN(years) ? years : 0;
      const m = typeof prev.ageMonths === 'number' && !isNaN(prev.ageMonths) ? prev.ageMonths : 0;
      const d = typeof prev.ageDays === 'number' && !isNaN(prev.ageDays) ? prev.ageDays : 0;
      if (y === 0 && m === 0 && d === 0) {
        return { ...prev, ageYears: years, birthDate: '', birthDateEstimated: false };
      }
      const norm = normalizeAgeToBirthDate({ years: y, months: m, days: d });
      return {
        ...prev,
        ageYears: years,
        birthDate: norm.birthDate ? toLocalDayString(norm.birthDate) : prev.birthDate,
        birthDateEstimated: true,
      };
    });
  }, []);

  const setAgeMonths = useCallback((months: number | '') => {
    setPatient((prev) => {
      const y = typeof prev.ageYears === 'number' && !isNaN(prev.ageYears) ? prev.ageYears : 0;
      const m = typeof months === 'number' && !isNaN(months) ? months : 0;
      const d = typeof prev.ageDays === 'number' && !isNaN(prev.ageDays) ? prev.ageDays : 0;
      if (y === 0 && m === 0 && d === 0) {
        return { ...prev, ageMonths: months, birthDate: '', birthDateEstimated: false };
      }
      const norm = normalizeAgeToBirthDate({ years: y, months: m, days: d });
      return {
        ...prev,
        ageMonths: months,
        birthDate: norm.birthDate ? toLocalDayString(norm.birthDate) : prev.birthDate,
        birthDateEstimated: true,
      };
    });
  }, []);

  const setAgeDays = useCallback((days: number | '') => {
    setPatient((prev) => {
      const y = typeof prev.ageYears === 'number' && !isNaN(prev.ageYears) ? prev.ageYears : 0;
      const m = typeof prev.ageMonths === 'number' && !isNaN(prev.ageMonths) ? prev.ageMonths : 0;
      const d = typeof days === 'number' && !isNaN(days) ? days : 0;
      if (y === 0 && m === 0 && d === 0) {
        return { ...prev, ageDays: days, birthDate: '', birthDateEstimated: false };
      }
      const norm = normalizeAgeToBirthDate({ years: y, months: m, days: d });
      return {
        ...prev,
        ageDays: days,
        birthDate: norm.birthDate ? toLocalDayString(norm.birthDate) : prev.birthDate,
        birthDateEstimated: true,
      };
    });
  }, []);

  const setBirthDate = useCallback((birthDate: string) => {
    if (!birthDate) {
      setPatient((prev) => ({
        ...prev,
        birthDate: '',
        birthDateEstimated: false,
      }));
      return;
    }

    const breakdown = computeAgeBreakdown(birthDate);
    setPatient((prev) => ({
      ...prev,
      birthDate,
      birthDateEstimated: false,
      ageYears: breakdown.years,
      ageMonths: breakdown.months,
      ageDays: breakdown.days,
    }));
  }, []);

  const selectExistingPatient = useCallback((p: any) => {
    if (!p) return;

    let y: number | '' = '';
    let m: number | '' = '';
    let d: number | '' = '';
    let dob = p.birthDate || '';

    if (dob) {
      const breakdown = computeAgeBreakdown(dob);
      y = breakdown.years;
      m = breakdown.months;
      d = breakdown.days;
    } else if (p.age != null && p.age !== '') {
      const parsedAge = parseInt(String(p.age), 10);
      if (!isNaN(parsedAge)) {
        y = parsedAge;
        const normalized = normalizeAgeToBirthDate({ years: parsedAge });
        dob = toLocalDayString(normalized.birthDate);
      }
    }

    setPatient({
      id: p.id || null,
      name: p.name || '',
      phone: p.phone || '',
      gender: p.gender === 'FEMALE' ? 'FEMALE' : 'MALE',
      ageYears: y,
      ageMonths: m,
      ageDays: d,
      birthDate: dob,
      birthDateEstimated: p.birthDateEstimated !== false,
      doctorId: p.referringDoctorId || p.doctorId || null,
      isUrgent: false,
      notes: p.notes || '',
      visitCount: p.visitCount || p.visitsCount || 0,
      outstandingDebt: p.outstandingDebt || 0,
      lastTestIds: p.lastTestIds || [],
      lastTestNames: p.lastTestNames || [],
      priorVisits: p.priorVisits || [],
    });

    if (p.priorVisits && Array.isArray(p.priorVisits) && p.priorVisits.length > 0) {
      setSelectedTests((prev) =>
        prev.map((t) => {
          const tCode = (t.code || '').toUpperCase().trim();
          for (const pv of p.priorVisits) {
            const match = (pv.tests || []).find(
              (x: any) =>
                x.testId === t.id ||
                (tCode && (x.code || '').toUpperCase().trim() === tCode) ||
                (x.name && t.name && x.name.toLowerCase().trim() === t.name.toLowerCase().trim()) ||
                (tCode && tCode.length > 2 && (x.name || '').toUpperCase().includes(tCode))
            );
            if (match && match.resultValue && String(match.resultValue).trim() !== '') {
              return { ...t, previousValue: String(match.resultValue), previousDate: pv.createdAt } as any;
            }
          }
          return t;
        })
      );
    }
  }, []);

  const resetPatient = useCallback(() => {
    setPatient(INITIAL_PATIENT);
    setClinicalContextState(null);
    setSelectedTests([]);
    setResults({});
    setDirectLdlOverride(null);
    setFormulaExtraInputs({});
    setCustomPaidAmount(null);
    setPaymentMethodState('CASH');
    setDiscountPercentState(0);
    setCustomDiscountAmount(null);
    setSearchQuery('');
    setActiveSampleId(null);
    setActiveSampleNumber(null);
  }, []);

  // -------------------------------------------------------------
  // 3. Catalog & Cart State (SSR-safe empty defaults; hydrated from catalogCache on mount to avoid React hydration #425/#422)
  // -------------------------------------------------------------
  const [catalogTests, setCatalogTests] = useState<any[]>([]);
  const [customPanels, setCustomPanels] = useState<any[]>([]);
  const [doctors, setDoctors] = useState<any[]>([]);
  const [userRole, setUserRole] = useState<string>('OWNER');
  const { labProfile, isServerSynced, applyServerSettingsSnapshot } = useLab();
  const toast = useToast();

  // Laboratory Favorites list (read-through cache + SQLite SoT via atomic favoriteTestOp)
  const [favoriteTestIds, setFavoriteTestIds] = useState<string[]>([]);
  // Hidden built-in quick bundles (read-through cache + SQLite Settings.extendedJson SoT)
  const [hiddenQuickBundles, setHiddenQuickBundles] = useState<string[]>([]);
  const hiddenQuickBundlesRef = useRef<string[]>([]);
  useEffect(() => {
    hiddenQuickBundlesRef.current = hiddenQuickBundles;
  }, [hiddenQuickBundles]);

  const favoriteIdsRef = useRef<string[]>(favoriteTestIds);
  const lastConfirmedFavsRef = useRef<string[]>(favoriteTestIds);
  const favSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const favSyncSeqRef = useRef<number>(0);
  const inFlightFavSyncCountRef = useRef<number>(0);
  const pendingFavOpsRef = useRef<Array<{ action: 'add' | 'remove'; testId: string; testCode?: string; seq: number }>>([]);

  useEffect(() => {
    favoriteIdsRef.current = favoriteTestIds;
  }, [favoriteTestIds]);

  const flushPendingFavoritesKeepalive = useCallback(() => {
    if (favSyncTimerRef.current) {
      clearTimeout(favSyncTimerRef.current);
      favSyncTimerRef.current = null;
    }
    const ops = pendingFavOpsRef.current;
    if (!ops || ops.length === 0) return;
    pendingFavOpsRef.current = [];
    try {
      if (typeof window !== 'undefined' && typeof fetch === 'function') {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        const deviceToken = localStorage.getItem('labryo_device_token');
        if (deviceToken) headers['x-device-token'] = deviceToken;
        const baseUrl = process.env.NEXT_PUBLIC_API_URL || '/api';
        const url = baseUrl.endsWith('/') ? `${baseUrl}settings` : `${baseUrl}/settings`;
        for (const op of ops) {
          void fetch(url, {
            method: 'PATCH',
            credentials: 'same-origin',
            headers,
            body: JSON.stringify({
              favoriteTestOp: { action: op.action, testId: op.testId, testCode: op.testCode },
            }),
            keepalive: true,
          }).catch(() => {});
        }
      }
    } catch {}
  }, []);

  // Synchronize Favorites from authoritative SQLite server settings (initial load + LAN SSE updates)
  useEffect(() => {
    if (!isServerSynced) return;
    if (pendingFavOpsRef.current.length > 0 || inFlightFavSyncCountRef.current > 0) return;
    const remoteFavs = Array.isArray(labProfile?.favoriteTestIds)
      ? Array.from(new Set(labProfile.favoriteTestIds.map((v) => String(v ?? '').trim()).filter(Boolean)))
      : [];
    lastConfirmedFavsRef.current = remoteFavs;
    const current = favoriteIdsRef.current;
    const isSame =
      current.length === remoteFavs.length &&
      current.every((val, idx) => val === remoteFavs[idx]);
    if (!isSame) {
      favoriteIdsRef.current = remoteFavs;
      setFavoriteTestIds(remoteFavs);
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(FAVORITE_TESTS_STORAGE_KEY, JSON.stringify(remoteFavs));
        } catch {}
      }
    }
  }, [isServerSynced, labProfile?.favoriteTestIds]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const handleBeforeUnload = () => {
        flushPendingFavoritesKeepalive();
      };
      window.addEventListener('pagehide', handleBeforeUnload);
      window.addEventListener('beforeunload', handleBeforeUnload);
      return () => {
        window.removeEventListener('pagehide', handleBeforeUnload);
        window.removeEventListener('beforeunload', handleBeforeUnload);
        flushPendingFavoritesKeepalive();
      };
    }
    return () => {
      flushPendingFavoritesKeepalive();
    };
  }, [flushPendingFavoritesKeepalive]);

  const favoriteIdSet = useMemo(() => {
    return new Set(favoriteTestIds.map((v) => String(v)));
  }, [favoriteTestIds]);

  const favoriteUpperSet = useMemo(() => {
    return new Set(favoriteTestIds.map((v) => String(v).toUpperCase().trim()));
  }, [favoriteTestIds]);

  const isFavoriteTest = useCallback(
    (test: any): boolean => {
      if (!test) return false;
      const id = String(test.id ?? '').trim();
      if (id && favoriteIdSet.has(id)) return true;
      const code = String(test.code ?? '').toUpperCase().trim();
      return Boolean(code && favoriteUpperSet.has(code));
    },
    [favoriteIdSet, favoriteUpperSet]
  );

  const toggleFavoriteTest = useCallback(
    (test: any): boolean => {
      if (!test || !test.id) return false;
      const id = String(test.id).trim();
      const codeUpper = String(test.code ?? '').toUpperCase().trim();
      const current = favoriteIdsRef.current;
      const exists = current.some(
        (entry) => entry === id || (Boolean(codeUpper) && entry.toUpperCase().trim() === codeUpper)
      );

      const action: 'add' | 'remove' = exists ? 'remove' : 'add';
      const next = exists
        ? current.filter(
            (entry) => entry !== id && (!codeUpper || entry.toUpperCase().trim() !== codeUpper)
          )
        : [...current, id];

      favoriteIdsRef.current = next;
      setFavoriteTestIds(next);

      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(FAVORITE_TESTS_STORAGE_KEY, JSON.stringify(next));
        } catch {}
      }

      const seq = ++favSyncSeqRef.current;
      // Coalesce repeated toggles for the same testId while preserving order for distinct tests
      pendingFavOpsRef.current = [
        ...pendingFavOpsRef.current.filter((item) => item.testId !== id),
        { action, testId: id, testCode: codeUpper || undefined, seq },
      ];

      if (favSyncTimerRef.current) {
        clearTimeout(favSyncTimerRef.current);
      }
      favSyncTimerRef.current = setTimeout(() => {
        favSyncTimerRef.current = null;
        const batch = pendingFavOpsRef.current;
        if (!batch || batch.length === 0) return;
        pendingFavOpsRef.current = [];

        inFlightFavSyncCountRef.current += 1;
        void (async () => {
          let lastServerRes: any = null;
          try {
            for (const op of batch) {
              lastServerRes = await apiRequest('/settings', 'PATCH', {
                favoriteTestOp: { action: op.action, testId: op.testId, testCode: op.testCode },
              });
            }
            if (lastServerRes && typeof lastServerRes === 'object') {
              if (Array.isArray(lastServerRes.favoriteTestIds)) {
                const confirmed: string[] = Array.from(
                  new Set(
                    lastServerRes.favoriteTestIds
                      .map((v: any) => String(v ?? '').trim())
                      .filter(Boolean)
                  )
                );
                lastConfirmedFavsRef.current = confirmed;
                if (pendingFavOpsRef.current.length === 0) {
                  favoriteIdsRef.current = confirmed;
                  setFavoriteTestIds(confirmed);
                  if (typeof window !== 'undefined') {
                    try {
                      localStorage.setItem(FAVORITE_TESTS_STORAGE_KEY, JSON.stringify(confirmed));
                    } catch {}
                  }
                }
              }
              applyServerSettingsSnapshot(lastServerRes);
            }
          } catch (err) {
            console.warn('Failed to sync favorite tests to server:', err);
            // Roll back optimistic state & localStorage to last authoritative server list
            const rollback = lastConfirmedFavsRef.current;
            favoriteIdsRef.current = rollback;
            setFavoriteTestIds(rollback);
            if (typeof window !== 'undefined') {
              try {
                localStorage.setItem(FAVORITE_TESTS_STORAGE_KEY, JSON.stringify(rollback));
              } catch {}
            }
            toast.error('تعذر حفظ المفضلة على الخادم — تمت استعادة القائمة المعتمدة');
          } finally {
            inFlightFavSyncCountRef.current = Math.max(0, inFlightFavSyncCountRef.current - 1);
          }
        })();
      }, 180);

      return !exists;
    },
    [applyServerSettingsSnapshot, toast]
  );

  // Authoritative SQLite sample frequencies (from /api/tests via catalogCache) + ephemeral in-memory session delta.
  // Never persists stale unversioned `labryo_test_frequencies` that could shadow SQLite counts across PCs.
  const sessionFreqDeltaRef = useRef<Record<string, number>>({});
  const [frequencyMap, setFrequencyMap] = useState<Record<string, number>>({});

  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem('labryo_test_frequencies');
      } catch {}
      // Hydrate read-through caches immediately after mount (avoids SSR/CSR hydration mismatch #425/#422)
      const cachedTests = catalogCache.getTests();
      if (Array.isArray(cachedTests) && cachedTests.length > 0) {
        setCatalogTests((prev) => (prev.length > 0 ? prev : cachedTests));
      }
      const cachedPanels = catalogCache.getPanels();
      if (Array.isArray(cachedPanels) && cachedPanels.length > 0) {
        setCustomPanels((prev) => (prev.length > 0 ? prev : cachedPanels));
      }
      const cachedDocs = catalogCache.getDoctors();
      if (Array.isArray(cachedDocs) && cachedDocs.length > 0) {
        setDoctors((prev) => (prev.length > 0 ? prev : cachedDocs));
      }
      const cachedFreqs = catalogCache.getFrequencies();
      if (cachedFreqs && Object.keys(cachedFreqs).length > 0) {
        setFrequencyMap((prev) => mergeFrequenciesStable(prev, cachedFreqs, sessionFreqDeltaRef.current));
      }
      try {
        const savedFavs = localStorage.getItem(FAVORITE_TESTS_STORAGE_KEY);
        if (savedFavs) {
          const parsed = JSON.parse(savedFavs);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const cleanFavs = Array.from(new Set(parsed.map((v) => String(v ?? '').trim()).filter(Boolean)));
            if (cleanFavs.length > 0 && favoriteIdsRef.current.length === 0) {
              favoriteIdsRef.current = cleanFavs;
              lastConfirmedFavsRef.current = cleanFavs;
              setFavoriteTestIds(cleanFavs);
            }
          }
        }
      } catch {}
      try {
        const savedHidden = localStorage.getItem(HIDDEN_QUICK_BUNDLES_STORAGE_KEY);
        if (savedHidden) {
          const parsed = JSON.parse(savedHidden);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const cleanHidden = Array.from(new Set(parsed.map((v) => String(v ?? '').trim().toLowerCase()).filter(Boolean)));
            if (cleanHidden.length > 0 && hiddenQuickBundlesRef.current.length === 0) {
              hiddenQuickBundlesRef.current = cleanHidden;
              setHiddenQuickBundles(cleanHidden);
            }
          }
        }
      } catch {}
    }
  }, []);

  // Synchronize hidden built-in quick bundles from authoritative SQLite server settings
  useEffect(() => {
    if (!isServerSynced) return;
    const remoteHidden = Array.isArray(labProfile?.hiddenQuickBundles)
      ? Array.from(new Set(labProfile.hiddenQuickBundles.map((v) => String(v ?? '').trim().toLowerCase()).filter(Boolean)))
      : [];
    const current = hiddenQuickBundlesRef.current;
    const isSame =
      current.length === remoteHidden.length &&
      current.every((val, idx) => val === remoteHidden[idx]);
    if (!isSame) {
      hiddenQuickBundlesRef.current = remoteHidden;
      setHiddenQuickBundles(remoteHidden);
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(HIDDEN_QUICK_BUNDLES_STORAGE_KEY, JSON.stringify(remoteHidden));
        } catch {}
      }
    }
  }, [isServerSynced, labProfile?.hiddenQuickBundles]);

  const hideQuickBundle = useCallback(
    async (bundleKey: string): Promise<void> => {
      const normalizedKey = String(bundleKey || '').trim().toLowerCase();
      if (!normalizedKey) return;
      const prev = hiddenQuickBundlesRef.current;
      const next = prev.includes(normalizedKey) ? prev : [...prev, normalizedKey];
      hiddenQuickBundlesRef.current = next;
      setHiddenQuickBundles(next);
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(HIDDEN_QUICK_BUNDLES_STORAGE_KEY, JSON.stringify(next));
        } catch {}
      }
      try {
        const res = await apiRequest('/settings', 'PATCH', { hiddenQuickBundles: next });
        if (res && typeof res === 'object') {
          if (Array.isArray(res.hiddenQuickBundles)) {
            const confirmed = Array.from(
              new Set(res.hiddenQuickBundles.map((v: any) => String(v ?? '').trim().toLowerCase()).filter(Boolean))
            ) as string[];
            hiddenQuickBundlesRef.current = confirmed;
            setHiddenQuickBundles(confirmed);
            if (typeof window !== 'undefined') {
              try {
                localStorage.setItem(HIDDEN_QUICK_BUNDLES_STORAGE_KEY, JSON.stringify(confirmed));
              } catch {}
            }
          }
          applyServerSettingsSnapshot(res);
        }
      } catch (err) {
        hiddenQuickBundlesRef.current = prev;
        setHiddenQuickBundles(prev);
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(HIDDEN_QUICK_BUNDLES_STORAGE_KEY, JSON.stringify(prev));
          } catch {}
        }
        throw err;
      }
    },
    [applyServerSettingsSnapshot]
  );

  // Track ephemeral in-session clicks in memory without shadowing SQLite server frequencies or re-sorting mid-selection
  const recordTestUsage = useCallback((testId: string, testCode?: string) => {
    if (!testId && !testCode) return;
    const delta = sessionFreqDeltaRef.current;
    if (testId) delta[testId] = (delta[testId] || 0) + 1;
    if (testCode) {
      const cUpper = testCode.toUpperCase().trim();
      delta[cUpper] = (delta[cUpper] || 0) + 1;
    }
  }, []);

  const refreshPanels = useCallback(async () => {
    try {
      const res = await catalogCache.refresh(true);
      if (res?.panels && Array.isArray(res.panels)) {
        setCustomPanels((prev) => (prev === res.panels ? prev : res.panels));
      }
      const freqs = catalogCache.getFrequencies();
      setFrequencyMap((prev) => mergeFrequenciesStable(prev, freqs, sessionFreqDeltaRef.current));
    } catch {}
  }, []);

  const updateCatalogTestPrice = useCallback(async (testId: string, newPrice: number) => {
    try {
      const res = await apiRequest(`/tests/${encodeURIComponent(testId)}`, 'PATCH', { price: newPrice });
      if (res) {
        setCatalogTests((prev) => {
          const next = prev.map((t) => (t.id === testId ? { ...t, price: newPrice } : t));
          catalogCache.update(next);
          return next;
        });
        setSelectedTests((prev) =>
          prev.map((t) => (t.id === testId ? { ...t, price: newPrice } : t))
        );
        return true;
      }
      return false;
    } catch (err: any) {
      console.error('Failed to update test price:', err);
      throw err;
    }
  }, []);

  const updateCatalogTestUnit = useCallback(async (testId: string, newUnit: string) => {
    const cleanedUnit = String(newUnit ?? '').trim();
    try {
      const res = await apiRequest(`/tests/${encodeURIComponent(testId)}`, 'PATCH', { unit: cleanedUnit });
      if (res) {
        setCatalogTests((prev) => {
          const next = prev.map((t) => (t.id === testId ? { ...t, unit: cleanedUnit } : t));
          catalogCache.update(next);
          return next;
        });
        setSelectedTests((prev) =>
          prev.map((t) => (t.id === testId ? { ...t, unit: cleanedUnit } : t))
        );
        setResults((prev) => {
          if (!prev[testId]) return prev;
          return {
            ...prev,
            [testId]: {
              ...prev[testId],
              unit: cleanedUnit,
            },
          };
        });
        return true;
      }
      return false;
    } catch (err: any) {
      console.error('Failed to update test unit:', err);
      throw err;
    }
  }, []);

  const [activeSampleId, setActiveSampleId] = useState<string | null>(null);
  const [activeSampleNumber, setActiveSampleNumber] = useState<string | number | null>(null);

  useEffect(() => {
    const syncSelectedCartMetadata = (latestTests: any[]) => {
      if (!Array.isArray(latestTests) || latestTests.length === 0) return;
      const byId = new Map<string, any>();
      for (let i = 0; i < latestTests.length; i++) {
        const t = latestTests[i];
        if (t && t.id) byId.set(String(t.id), t);
      }
      setSelectedTests((prev) => {
        if (prev.length === 0) return prev;
        let changed = false;
        const next = prev.map((item) => {
          const fresh = byId.get(String(item.id));
          if (!fresh) return item;
          const nextCategory = fresh.category || item.category || 'General';
          const nextCatEdited = Boolean(fresh.categoryUserEdited);
          const nextUserEdited = Boolean(fresh.isUserEdited);
          const nextSpecId = fresh.specialtyId ?? null;
          const nextGroupId = fresh.groupId ?? null;
          const nextSortOrder = fresh.sortOrder ?? null;
          const nextTubeType = fresh.tubeType ?? item.tubeType ?? null;
          const nextRefText = fresh.refRangeText ?? item.refRangeText;
          const nextRefLow = fresh.refRangeLow ?? item.refRangeLow;
          const nextRefHigh = fresh.refRangeHigh ?? item.refRangeHigh;
          const nextUnit = fresh.unit ?? item.unit;
          const nextRanges = fresh.referenceRanges ?? item.referenceRanges;
          if (
            item.category === nextCategory &&
            Boolean(item.categoryUserEdited) === nextCatEdited &&
            Boolean(item.isUserEdited) === nextUserEdited &&
            (item.specialtyId ?? null) === nextSpecId &&
            (item.groupId ?? null) === nextGroupId &&
            (item.sortOrder ?? null) === nextSortOrder &&
            (item.tubeType ?? null) === nextTubeType &&
            item.refRangeText === nextRefText &&
            item.refRangeLow === nextRefLow &&
            item.refRangeHigh === nextRefHigh &&
            item.unit === nextUnit &&
            item.referenceRanges === nextRanges
          ) {
            return item;
          }
          changed = true;
          return {
            ...item,
            category: nextCategory,
            categoryUserEdited: nextCatEdited,
            isUserEdited: nextUserEdited,
            specialtyId: nextSpecId,
            groupId: nextGroupId,
            sortOrder: nextSortOrder,
            tubeType: nextTubeType,
            refRangeText: nextRefText,
            refRangeLow: nextRefLow,
            refRangeHigh: nextRefHigh,
            unit: nextUnit,
            referenceRanges: nextRanges,
          };
        });
        return changed ? next : prev;
      });
    };

    // 0ms cached tests + subscribe to catalog updates
    const unsubscribe = catalogCache.subscribe(() => {
      const tests = catalogCache.getTests();
      if (Array.isArray(tests) && tests.length > 0) {
        setCatalogTests((prev) => (prev === tests ? prev : tests));
        syncSelectedCartMetadata(tests);
      }
      const panels = catalogCache.getPanels();
      if (Array.isArray(panels)) {
        setCustomPanels((prev) => (prev === panels ? prev : panels));
      }
      const freqs = catalogCache.getFrequencies();
      setFrequencyMap((prev) => mergeFrequenciesStable(prev, freqs, sessionFreqDeltaRef.current));
      const docs = catalogCache.getDoctors();
      if (Array.isArray(docs) && docs.length > 0) {
        setDoctors((prev) => (prev === docs ? prev : docs));
      }
    });

    // Background fetch respecting cache TTL + in-flight deduplication (also populates doctors)
    catalogCache.refresh().then((res) => {
      if (res?.tests && Array.isArray(res.tests) && res.tests.length > 0) {
        setCatalogTests((prev) => (prev === res.tests ? prev : res.tests));
        syncSelectedCartMetadata(res.tests);
      }
      if (res?.panels && Array.isArray(res.panels)) {
        setCustomPanels((prev) => (prev === res.panels ? prev : res.panels));
      }
      if (Array.isArray(res?.doctors) && res.doctors.length > 0) {
        setDoctors((prev) => (prev === res.doctors ? prev : res.doctors));
      }
      const freqs = catalogCache.getFrequencies();
      setFrequencyMap((prev) => mergeFrequenciesStable(prev, freqs, sessionFreqDeltaRef.current));
    }).catch(() => {});

    let authMounted = true;
    const syncAuthRole = (force = false) => {
      void fetchCurrentAuthSession({ force })
        .then((res) => {
          if (!authMounted) return;
          if (res.authMode === 'SINGLE_USER' && !res.user) {
            setUserRole('OWNER');
            return;
          }
          if (res.authenticated && res.user?.role) {
            setUserRole(normalizeRoleClient(res.user.role));
          }
        })
        .catch(() => {});
    };
    const onAuthChanged = () => syncAuthRole(true);
    syncAuthRole(false);
    window.addEventListener('labryo:auth-changed', onAuthChanged);
    window.addEventListener('labryo:setting', onAuthChanged);

    return () => {
      authMounted = false;
      window.removeEventListener('labryo:auth-changed', onAuthChanged);
      window.removeEventListener('labryo:setting', onAuthChanged);
      unsubscribe();
    };
  }, []);

  const addDoctorDirectly = useCallback((doctor: any) => {
    if (!doctor || !doctor.id) return;
    setDoctors((prev) => {
      const idx = prev.findIndex((d) => String(d.id) === String(doctor.id));
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], ...doctor };
        return next;
      }
      return [doctor, ...prev];
    });
  }, []);

  const [selectedTests, setSelectedTests] = useState<UnifiedCartItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('MOST_USED');

  // O(1) memoized lookup maps over catalogTests & selectedTests (replaces linear .find() scans per keystroke)
  const { catalogById, catalogByCode } = useMemo(() => {
    const byId = new Map<string, any>();
    const byCode = new Map<string, any>();
    for (let i = 0; i < catalogTests.length; i++) {
      const t = catalogTests[i];
      if (!t) continue;
      const idKey = String(t.id);
      const prevById = byId.get(idKey);
      if (!prevById || (prevById.active === false && t.active !== false)) {
        byId.set(idKey, t);
      }
      const codeKey = (t.code || '').toUpperCase().trim();
      if (codeKey) {
        const prevByCode = byCode.get(codeKey);
        if (!prevByCode || (prevByCode.active === false && t.active !== false)) {
          byCode.set(codeKey, t);
        }
      }
    }
    return { catalogById: byId, catalogByCode: byCode };
  }, [catalogTests]);

  const selectedById = useMemo(() => {
    const byId = new Map<string, UnifiedCartItem>();
    for (let i = 0; i < selectedTests.length; i++) {
      const t = selectedTests[i];
      if (t) byId.set(String(t.id), t);
    }
    return byId;
  }, [selectedTests]);

  // Duplicate prevention & Cart modification
  const addTestToCart = useCallback((test: any): boolean => {
    if (!test || !test.id) return false;

    const testId = String(test.id);
    const testCode = (test.code || '').toUpperCase().trim();

    // Check if already selected in current snapshot
    const alreadySelected = selectedTests.some(
      (t) => t.id === testId || (testCode && (t.code || '').toUpperCase().trim() === testCode)
    );

    if (alreadySelected) {
      return false;
    }

    const findPriorForTest = (targetTest: any): { prevVal: string | null; prevDate: string | null } => {
      let prevVal: string | null = null;
      let prevDate: string | null = null;
      const tid = String(targetTest.id);
      const tCode = (targetTest.code || '').toUpperCase().trim();
      if (patient.priorVisits && Array.isArray(patient.priorVisits)) {
        for (const pv of patient.priorVisits) {
          const match = (pv.tests || []).find(
            (x: any) =>
              x.testId === tid ||
              (tCode && (x.code || '').toUpperCase().trim() === tCode) ||
              (x.name && targetTest.name && x.name.toLowerCase().trim() === targetTest.name.toLowerCase().trim()) ||
              (tCode && tCode.length > 2 && (x.name || '').toUpperCase().includes(tCode))
          );
          if (match && match.resultValue && String(match.resultValue).trim() !== '') {
            prevVal = String(match.resultValue);
            prevDate = pv.createdAt;
            break;
          }
        }
      }
      return { prevVal, prevDate };
    };

    const buildCartItem = (
      sourceTest: any,
      overrides?: Partial<UnifiedCartItem>
    ): UnifiedCartItem => {
      const sid = String(sourceTest.id);
      const sCode = (sourceTest.code || '').toUpperCase().trim();
      const { prevVal, prevDate } = findPriorForTest(sourceTest);
      return {
        id: sid,
        name: sourceTest.name || sCode || 'Test',
        code: sourceTest.code,
        arabicName: sourceTest.arabicName,
        category: sourceTest.category || 'General',
        categoryUserEdited: Boolean(sourceTest.categoryUserEdited),
        isUserEdited: Boolean(sourceTest.isUserEdited),
        specialtyId: sourceTest.specialtyId ?? null,
        groupId: sourceTest.groupId ?? null,
        sortOrder: sourceTest.sortOrder ?? null,
        price: overrides?.price !== undefined ? overrides.price : Number(sourceTest.price) || 0,
        sampleType: sourceTest.sampleType,
        tubeType: sourceTest.tubeType ?? null,
        unit: sourceTest.unit,
        refRangeLow: sourceTest.refRangeLow,
        refRangeHigh: sourceTest.refRangeHigh,
        refRangeText: sourceTest.refRangeText,
        referenceRanges: sourceTest.referenceRanges,
        isCalculated: Boolean(sourceTest.isCalculated),
        ...(overrides?.originalPrice !== undefined ? { originalPrice: overrides.originalPrice } : {}),
        ...(overrides?.autoIncludedBy ? { autoIncludedBy: overrides.autoIncludedBy } : {}),
        ...(overrides?.panelName ? { panelName: overrides.panelName } : {}),
        ...(prevVal ? { previousValue: prevVal, previousDate: prevDate } : {}),
      } as any;
    };

    const isSelectedHoma = isHomaIrTest(test);

    // Deduplicate atomically inside functional state update, and auto-include FBS + Fasting Insulin for HOMA-IR without double pricing
    setSelectedTests((prev) => {
      const exists = prev.some(
        (t) => t.id === testId || (testCode && (t.code || '').toUpperCase().trim() === testCode)
      );
      if (exists) return prev;

      if (!isSelectedHoma) {
        return [...prev, buildCartItem(test)];
      }

      const hasFbsInCart = prev.some((t) => isFastingGlucoseTest(t));
      const hasInsulinInCart = prev.some((t) => isFastingInsulinTest(t));
      const bothDepsAlreadyPaid = hasFbsInCart && hasInsulinInCart;

      const itemsToAppend: UnifiedCartItem[] = [];

      if (!hasFbsInCart) {
        const fbsById = catalogById.get('t-fbs');
        const fbsByCode = catalogByCode.get('FBS');
        const fbsCatalog =
          (fbsById && fbsById.active !== false ? fbsById : undefined) ||
          (fbsByCode && fbsByCode.active !== false ? fbsByCode : undefined) ||
          catalogTests.find((ct) => ct.active !== false && isFastingGlucoseTest(ct));
        if (fbsCatalog) {
          itemsToAppend.push(
            buildCartItem(fbsCatalog, {
              price: 0,
              originalPrice: Number(fbsCatalog.price) || 0,
              autoIncludedBy: testId,
              panelName: 'ضمن HOMA-IR',
            })
          );
        }
      }

      if (!hasInsulinInCart) {
        const insById = catalogById.get('t-insulin');
        const insByCode = catalogByCode.get('INSULIN');
        const insulinCatalog =
          (insById && insById.active !== false ? insById : undefined) ||
          (insByCode && insByCode.active !== false ? insByCode : undefined) ||
          catalogTests.find((ct) => ct.active !== false && isFastingInsulinTest(ct));
        if (insulinCatalog) {
          itemsToAppend.push(
            buildCartItem(insulinCatalog, {
              price: 0,
              originalPrice: Number(insulinCatalog.price) || 0,
              autoIncludedBy: testId,
              panelName: 'ضمن HOMA-IR',
            })
          );
        }
      }

      // If one dependency was already in the cart and the other is auto-included, zero the existing dep's duplicate price
      // when HOMA-IR carries the single bundled price; if both were already in cart, HOMA-IR itself is added at price 0.
      let baseCart = prev;
      if (!bothDepsAlreadyPaid && (hasFbsInCart || hasInsulinInCart)) {
        baseCart = prev.map((t) => {
          if (isFastingGlucoseTest(t) || isFastingInsulinTest(t)) {
            return {
              ...t,
              originalPrice: t.originalPrice ?? t.price,
              price: 0,
              autoIncludedBy: t.autoIncludedBy || testId,
              panelName: t.panelName || 'ضمن HOMA-IR',
            };
          }
          return t;
        });
      }

      const homaItem = buildCartItem(test, {
        price: bothDepsAlreadyPaid ? 0 : Number(test.price) || 0,
        originalPrice: Number(test.price) || 0,
      });

      return [...baseCart, ...itemsToAppend, homaItem];
    });

    // Learn and track usage frequency
    recordTestUsage(testId, test.code);

    return true;
  }, [selectedTests, catalogTests, catalogById, catalogByCode, patient.priorVisits, recordTestUsage]);

  const removeTestFromCart = useCallback((testId: string) => {
    setSelectedTests((prev) => {
      const remaining = prev.filter((t) => t.id !== testId);
      // If the removed test was HOMA-IR, restore original prices on any remaining auto-included FBS/Insulin rows
      return remaining.map((t) => {
        if (t.autoIncludedBy === testId) {
          return {
            ...t,
            price: t.originalPrice !== undefined ? t.originalPrice : t.price,
            autoIncludedBy: undefined,
            panelName: t.panelName === 'ضمن HOMA-IR' ? undefined : t.panelName,
          };
        }
        return t;
      });
    });
    setResults((prev) => {
      const next = { ...prev };
      delete next[testId];
      return next;
    });
  }, []);

  const clearCart = useCallback(() => {
    setSelectedTests([]);
    setResults({});
    setDirectLdlOverride(null);
    setFormulaExtraInputs({});
    setCustomPaidAmount(null);
    setPaymentMethodState('CASH');
    const serverFreqs = catalogCache.getFrequencies();
    setFrequencyMap((prev) => mergeFrequenciesStable(prev, serverFreqs, sessionFreqDeltaRef.current));
  }, []);

  // Static category counts across catalog tests (independent of frequencyMap, cached across mounts)
  const staticCategoryCounts = useMemo(() => {
    if (_cachedStaticCountsRef === catalogTests && _cachedStaticCountsValue) {
      return _cachedStaticCountsValue;
    }

    const counts: Record<string, number> = {
      DIABETIC: 0,
      LIPID: 0,
      RENAL: 0,
      ELECTROLYTES: 0,
      LIVER: 0,
      CARDIAC: 0,
      VITAMINS: 0,
      BIOCHEMISTRY: 0,
      HEMATOLOGY: 0,
      HORMONES: 0,
      SEROLOGY: 0,
      VIROLOGY: 0,
      IMMUNOLOGY: 0,
      MOLECULAR_PCR: 0,
      URINE_STOOL: 0,
      TUMOR_MARKERS: 0,
      MICROBIOLOGY: 0,
      TOXICOLOGY: 0,
      BLOOD_BANK: 0,
      PATHOLOGY: 0,
      WELLNESS_PANELS: 0,
    };

    const subKeys = Object.keys(counts);
    catalogTests.forEach((t) => {
      for (const k of subKeys) {
        if (matchesReceptionCategory(t, k)) {
          counts[k] += 1;
        }
      }
    });

    if (catalogTests.length > 0) {
      _cachedStaticCountsRef = catalogTests;
      _cachedStaticCountsValue = counts;
    }

    return counts;
  }, [catalogTests]);

  const mostUsedTests = useMemo(() => {
    return getMostUsedTests(catalogTests, frequencyMap);
  }, [catalogTests, frequencyMap]);

  const favoriteTests = useMemo(() => {
    return getFavoriteTests(catalogTests, favoriteTestIds);
  }, [catalogTests, favoriteTestIds]);

  // Category counts across catalog tests
  const categoryCounts = useMemo(() => {
    return {
      ...staticCategoryCounts,
      MOST_USED: mostUsedTests.length,
      FAVORITES: favoriteTests.length,
    };
  }, [staticCategoryCounts, mostUsedTests, favoriteTests]);

  // Filtered Catalog
  const filteredCatalog = useMemo(() => {
    let list = catalogTests;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const searched = list.filter((t) => {
        const name = (t.name || '').toLowerCase();
        const code = (t.code || '').toLowerCase();
        const arabic = (t.arabicName || '').toLowerCase();
        return name.includes(q) || code.includes(q) || arabic.includes(q) || matchesClinicalFormulaSearch(t, q);
      });
      return orderCatalogByImportance(searched, frequencyMap, 50, selectedCategory);
    }

    if (selectedCategory === 'MOST_USED') {
      return mostUsedTests;
    }

    if (selectedCategory === 'FAVORITES') {
      return favoriteTests;
    }

    if (selectedCategory && selectedCategory !== 'ALL') {
      const catKey = selectedCategory.toUpperCase();
      list = list.filter((t) => matchesReceptionCategory(t, catKey));
    }

    // Prioritize top clinical and frequent tests at the head of the list
    return orderCatalogByImportance(list, frequencyMap, 50, selectedCategory);
  }, [catalogTests, selectedCategory, searchQuery, frequencyMap, mostUsedTests, favoriteTests]);

  // Apply Quick Bundles (O(1) code map lookups instead of linear catalog scans)
  const applyBundle = useCallback((bundleKey: string) => {
    const matchedTests = resolveQuickBundleTests(bundleKey, catalogByCode);
    if (matchedTests.length === 0) return;

    setSelectedTests((prev) => {
      const existingIds = new Set(prev.map((t) => String(t.id)));
      const existingCodes = new Set(
        prev.map((t) => (t.code || '').toUpperCase().trim()).filter(Boolean)
      );

      const toAdd: UnifiedCartItem[] = [];
      matchedTests.forEach((test) => {
        const testId = String(test.id);
        const testCode = (test.code || '').toUpperCase().trim();
        if (existingIds.has(testId) || (testCode && existingCodes.has(testCode))) {
          return;
        }
        existingIds.add(testId);
        if (testCode) existingCodes.add(testCode);

        toAdd.push({
          id: testId,
          name: test.name || testCode || 'Test',
          code: test.code,
          arabicName: test.arabicName,
          category: test.category || 'General',
          categoryUserEdited: Boolean(test.categoryUserEdited),
          isUserEdited: Boolean(test.isUserEdited),
          specialtyId: test.specialtyId ?? null,
          groupId: test.groupId ?? null,
          sortOrder: test.sortOrder ?? null,
          price: Number(test.price) || 0,
          sampleType: test.sampleType,
          tubeType: test.tubeType ?? null,
          unit: test.unit,
          refRangeLow: test.refRangeLow,
          refRangeHigh: test.refRangeHigh,
          refRangeText: test.refRangeText,
          referenceRanges: test.referenceRanges,
          isCalculated: Boolean(test.isCalculated),
        });

        recordTestUsage(testId, test.code);
      });

      return toAdd.length > 0 ? [...prev, ...toAdd] : prev;
    });
  }, [catalogByCode, recordTestUsage]);

  // Apply Diagnostic Panel / Custom Package with exact custom panel price (O(K) Map lookups)
  const applyPanel = useCallback((panel: any): number => {
    if (!panel) return 0;
    const testIds = new Set<string>(Array.isArray(panel.testIds) ? panel.testIds.map(String) : []);
    const testCodes = new Set<string>(
      Array.isArray(panel.testCodes) ? panel.testCodes.map((c: string) => c.toUpperCase().trim()) : []
    );

    if (Array.isArray(panel.items)) {
      panel.items.forEach((item: any) => {
        const tId = item.testId || item.test?.id;
        const tCode = (item.test?.code || '').toUpperCase().trim();
        if (tId) testIds.add(String(tId));
        if (tCode) testCodes.add(tCode);
      });
    }

    const matchedTests: any[] = [];
    const seenIds = new Set<string>();

    testIds.forEach((tId) => {
      const t = catalogById.get(tId);
      if (t && !seenIds.has(String(t.id))) {
        seenIds.add(String(t.id));
        matchedTests.push(t);
      }
    });
    testCodes.forEach((tCode) => {
      const t = catalogByCode.get(tCode);
      if (t && !seenIds.has(String(t.id))) {
        seenIds.add(String(t.id));
        matchedTests.push(t);
      }
    });

    if (matchedTests.length === 0) return 0;

    const hasCustomPrice = panel.price !== undefined && panel.price !== null && Number(panel.price) > 0;
    const targetPanelPrice = hasCustomPrice ? Math.round(Number(panel.price)) : 0;
    const totalCatalogPrice = matchedTests.reduce((sum, t) => sum + (Number(t.price) || 0), 0);

    // Compute distributed price for each matched test so the sum exactly equals targetPanelPrice
    const distributedPrices: number[] = [];
    if (hasCustomPrice && matchedTests.length > 0) {
      let allocatedSum = 0;
      matchedTests.forEach((test, idx) => {
        if (idx === matchedTests.length - 1) {
          distributedPrices.push(Math.max(0, targetPanelPrice - allocatedSum));
        } else {
          const share = totalCatalogPrice > 0
            ? Math.round((Number(test.price || 0) / totalCatalogPrice) * targetPanelPrice)
            : Math.floor(targetPanelPrice / matchedTests.length);
          distributedPrices.push(share);
          allocatedSum += share;
        }
      });
    }

    let addedCount = 0;
    setSelectedTests((prev) => {
      const existingIds = new Set(prev.map((t) => String(t.id)));
      const existingCodes = new Set(
        prev.map((t) => (t.code || '').toUpperCase().trim()).filter(Boolean)
      );

      // If tests already existed, update their price/panel info if this panel carries a custom price
      let nextCart = prev.map((item) => {
        const matchIdx = matchedTests.findIndex((mt) => String(mt.id) === String(item.id) || (mt.code && item.code && mt.code.toUpperCase() === item.code.toUpperCase()));
        if (matchIdx !== -1 && hasCustomPrice) {
          return {
            ...item,
            price: distributedPrices[matchIdx],
            panelId: String(panel.id),
            panelName: String(panel.name || 'باقة'),
            panelPrice: targetPanelPrice,
            originalPrice: item.originalPrice || item.price,
          };
        }
        return item;
      });

      const toAdd: UnifiedCartItem[] = [];
      matchedTests.forEach((test, idx) => {
        const testId = String(test.id);
        const testCode = (test.code || '').toUpperCase().trim();
        if (existingIds.has(testId) || (testCode && existingCodes.has(testCode))) {
          return;
        }
        existingIds.add(testId);
        if (testCode) existingCodes.add(testCode);

        const assignedPrice = hasCustomPrice ? distributedPrices[idx] : (Number(test.price) || 0);

        toAdd.push({
          id: testId,
          name: test.name || testCode || 'Test',
          code: test.code,
          arabicName: test.arabicName,
          category: test.category || 'General',
          categoryUserEdited: Boolean(test.categoryUserEdited),
          isUserEdited: Boolean(test.isUserEdited),
          specialtyId: test.specialtyId ?? null,
          groupId: test.groupId ?? null,
          sortOrder: test.sortOrder ?? null,
          price: assignedPrice,
          panelId: hasCustomPrice ? String(panel.id) : undefined,
          panelName: hasCustomPrice ? String(panel.name || 'باقة') : undefined,
          panelPrice: hasCustomPrice ? targetPanelPrice : undefined,
          originalPrice: Number(test.price) || 0,
          sampleType: test.sampleType,
          tubeType: test.tubeType ?? null,
          unit: test.unit,
          refRangeLow: test.refRangeLow,
          refRangeHigh: test.refRangeHigh,
          refRangeText: test.refRangeText,
          referenceRanges: test.referenceRanges,
          isCalculated: Boolean(test.isCalculated),
        });

        recordTestUsage(testId, test.code);
      });

      addedCount = toAdd.length;
      return toAdd.length > 0 ? [...nextCart, ...toAdd] : nextCart;
    });

    return addedCount;
  }, [catalogById, catalogByCode, recordTestUsage]);

  // -------------------------------------------------------------
  // 4. Results State, Lipid Engine & eGFR Auto-Calculations
  // -------------------------------------------------------------
  const [results, setResults] = useState<Record<string, UnifiedResultItem>>({});
  const [directLdlOverride, setDirectLdlOverride] = useState<number | null>(null);
  const [formulaExtraInputs, setFormulaExtraInputs] = useState<Record<string, Record<string, string>>>({});
  const setFormulaExtraInput = useCallback((testId: string, fieldKey: string, val: string) => {
    setFormulaExtraInputs((prev) => ({
      ...prev,
      [testId]: { ...(prev[testId] || {}), [fieldKey]: val },
    }));
    setResults((prev) => {
      const cur = prev[testId];
      if (!cur || !cur.isDirectOverride) return prev;
      return {
        ...prev,
        [testId]: { ...cur, isDirectOverride: false, isCalculated: true },
      };
    });
  }, []);

  // Sync results grid rows when cart changes
  useEffect(() => {
    setResults((prev) => {
      const next: Record<string, UnifiedResultItem> = { ...prev };

      // Ensure every test in cart has a corresponding row
      selectedTests.forEach((test) => {
        if (!next[test.id]) {
          // Resolve applicable reference range for patient
          const patientCtx = {
            gender: patient.gender,
            age: typeof patient.ageYears === 'number' ? patient.ageYears : undefined,
            ageYears: typeof patient.ageYears === 'number' ? patient.ageYears : undefined,
            ageMonths: typeof patient.ageMonths === 'number' ? patient.ageMonths : undefined,
            ageDays: typeof patient.ageDays === 'number' ? patient.ageDays : undefined,
            birthDate: patient.birthDate || undefined,
            clinicalContext,
          };

          let resolvedRangeText = test.refRangeText || '';
          if (test.referenceRanges && test.referenceRanges.length > 0) {
            const matched = matchPatientReferenceRange(test.referenceRanges, patientCtx);
            if (matched) {
              resolvedRangeText = matched.text || (matched.low != null && matched.high != null ? `${matched.low} - ${matched.high}` : resolvedRangeText);
            }
          }

          next[test.id] = {
            testId: test.id,
            testName: test.name,
            testCode: test.code,
            category: test.category,
            value: '',
            unit: test.unit || '',
            refRangeText: resolvedRangeText,
            status: 'NONE',
            arrow: '',
            isCalculated: Boolean(test.isCalculated || isFormulaCalculatedTest(test)),
            isDirectOverride: false,
            previousValue: (test as any).previousValue || null,
            previousDate: (test as any).previousDate || null,
          };
        } else if ((test as any).previousValue !== undefined && next[test.id].previousValue !== (test as any).previousValue) {
          next[test.id] = {
            ...next[test.id],
            previousValue: (test as any).previousValue || null,
            previousDate: (test as any).previousDate || null,
          };
        }
      });

      return next;
    });
  }, [selectedTests, patient.gender, patient.ageYears, patient.ageMonths, patient.ageDays, patient.birthDate, clinicalContext]);

  // Update specific result row and trigger clinical evaluations
  const resolveCalculatedStatusAndArrow = useCallback(
    (
      rawValue: string,
      testMeta: any,
      fallbackItem: Pick<UnifiedResultItem, 'testCode' | 'testName' | 'refRangeText' | 'manualFlagOverride' | 'technicianNotes'> & { unit?: string }
    ): { status: UnifiedResultItem['status']; arrow: UnifiedResultItem['arrow'] } => {
      const trimmedVal = toEnglishDigits(rawValue).trim();
      const parsedNum = parseClinicalNumericValue(trimmedVal);
      const hasNumeric = parsedNum.value !== null && !/[a-zA-Z\u0600-\u06FF]/.test(trimmedVal);
      let status: UnifiedResultItem['status'] = 'NONE';
      let arrow: UnifiedResultItem['arrow'] = '';

      const manualOverride =
        fallbackItem.manualFlagOverride && fallbackItem.manualFlagOverride !== 'AUTO'
          ? fallbackItem.manualFlagOverride
          : parseManualFlagOverride(fallbackItem.technicianNotes);

      if (trimmedVal !== '' && manualOverride === 'ABNORMAL') {
        return { status: 'HIGH' as UnifiedResultItem['status'], arrow: '↑' as UnifiedResultItem['arrow'] };
      }
      if (trimmedVal !== '' && manualOverride === 'NORMAL') {
        return { status: 'NORMAL' as UnifiedResultItem['status'], arrow: '' as UnifiedResultItem['arrow'] };
      }

      if (hasNumeric) {
        const patientCtx = {
          gender: patient.gender,
          age: typeof patient.ageYears === 'number' ? patient.ageYears : undefined,
          ageYears: typeof patient.ageYears === 'number' ? patient.ageYears : undefined,
          ageMonths: typeof patient.ageMonths === 'number' ? patient.ageMonths : undefined,
          ageDays: typeof patient.ageDays === 'number' ? patient.ageDays : undefined,
          birthDate: patient.birthDate || undefined,
          clinicalContext,
        };
        const classified = classifyResultRange(trimmedVal, testMeta || { refRangeText: fallbackItem.refRangeText }, patientCtx);
        if (classified.status === 'HIGH') {
          status = 'HIGH';
          arrow = '↑';
        } else if (classified.status === 'LOW') {
          status = 'LOW';
          arrow = '↓';
        } else if (classified.flag === 'NORMAL') {
          status = 'NORMAL';
          arrow = '';
        }

        const panic = evaluatePanicFlag(
          fallbackItem.testCode || fallbackItem.testName,
          trimmedVal,
          typeof patient.ageYears === 'number' ? patient.ageYears : undefined,
          patient.gender || undefined,
          testMeta?.unit || fallbackItem.unit || undefined
        );
        if (panic.isPanic) {
          status = 'PANIC';
          arrow = arrow || '↑';
        }
      } else if (trimmedVal !== '') {
        const qualEval = evaluateQualitativeResult(trimmedVal, testMeta || fallbackItem, {
          manualOverride,
          technicianNotes: fallbackItem.technicianNotes,
        });
        if (qualEval) {
          status = qualEval.isAbnormal ? 'HIGH' : 'NORMAL';
        }
      }

      return { status, arrow };
    },
    [patient.gender, patient.ageYears, patient.ageMonths, patient.ageDays, patient.birthDate, clinicalContext]
  );

  // Re-evaluate flags & arrows immediately whenever clinicalContext or patient demographics change
  useEffect(() => {
    setResults((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      let changed = false;
      const next = { ...prev };
      for (const testId of keys) {
        const current = next[testId];
        if (!current || !String(current.value || '').trim()) continue;
        const testMeta = catalogById.get(testId) || selectedById.get(testId);
        const { status, arrow } = resolveCalculatedStatusAndArrow(current.value, testMeta, current);
        if (current.status !== status || current.arrow !== arrow) {
          next[testId] = { ...current, status, arrow };
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [clinicalContext, resolveCalculatedStatusAndArrow, catalogById, selectedById]);

  const updateResultValue = useCallback((testId: string, rawVal: string, isOverride?: boolean) => {
    const cleanStr = toEnglishDigits(rawVal);

    setResults((prev) => {
      const current = prev[testId];
      if (!current) return prev;

      const catalogTest = catalogById.get(testId) || selectedById.get(testId);
      const hasFormula = hasAnyFormulaSupport(catalogTest || current);
      const isCalc = Boolean(catalogTest?.isCalculated || current.isCalculated || isFormulaCalculatedTest(catalogTest || current));
      const resolvedOverride =
        typeof isOverride === 'boolean'
          ? isOverride
          : isCalc || hasFormula
          ? cleanStr.trim() !== ''
          : false;

      const { status, arrow } = resolveCalculatedStatusAndArrow(cleanStr, catalogTest, current);

      const nextItem: UnifiedResultItem = {
        ...current,
        value: cleanStr,
        status,
        arrow,
        isDirectOverride: resolvedOverride,
        isCalculated: isCalc,
      };

      return {
        ...prev,
        [testId]: nextItem,
      };
    });
  }, [catalogById, selectedById, resolveCalculatedStatusAndArrow]);

  const cycleManualFlagOverride = useCallback((testId: string) => {
    setResults((prev) => {
      const current = prev[testId];
      if (!current) return prev;
      const currOverride: ManualFlagOverride =
        current.manualFlagOverride || parseManualFlagOverride(current.technicianNotes);
      const nextOverride: ManualFlagOverride =
        currOverride === 'AUTO' ? 'ABNORMAL' : currOverride === 'ABNORMAL' ? 'NORMAL' : 'AUTO';
      const nextTechNotes = encodeManualFlagOverride(nextOverride, current.technicianNotes);
      const catalogTest = catalogById.get(testId) || selectedById.get(testId);
      const updatedDraft: UnifiedResultItem = {
        ...current,
        manualFlagOverride: nextOverride,
        technicianNotes: nextTechNotes,
      };
      const { status, arrow } = resolveCalculatedStatusAndArrow(current.value, catalogTest, updatedDraft);
      return {
        ...prev,
        [testId]: {
          ...updatedDraft,
          status,
          arrow,
        },
      };
    });
  }, [catalogById, selectedById, resolveCalculatedStatusAndArrow]);

  const toggleDirectOverride = useCallback((testId: string) => {
    setResults((prev) => {
      const current = prev[testId];
      if (!current) return prev;
      const nextOverride = !current.isDirectOverride;
      return {
        ...prev,
        [testId]: {
          ...current,
          isDirectOverride: nextOverride,
          value: nextOverride ? current.value : '',
        },
      };
    });
  }, []);

  // Unified Live Clinical Auto-Calculations Engine (120+ formulas across 12 specialties — AUD-82, AUD-83)
  useEffect(() => {
    const resultValues = Object.values(results);
    if (resultValues.length === 0) return;

    const entries: DerivedTestEntryInput[] = resultValues.map((r) => {
      const testMeta = catalogById.get(r.testId) || selectedById.get(r.testId);
      const isLdlSlot =
        r.testId === LIPID_CATALOG_IDS.LDL ||
        ['LDL', 'LDL-C', 'LDLC'].includes((r.testCode || '').toUpperCase().trim());
      const useDirectLdl = isLdlSlot && directLdlOverride !== null && Number.isFinite(directLdlOverride);
      return {
        key: r.testId,
        testId: r.testId,
        testCode: testMeta?.code || r.testCode,
        testName: testMeta?.name || r.testName,
        unit: testMeta?.unit || r.unit || '',
        value: useDirectLdl ? String(directLdlOverride) : r.value,
        isCalculated: Boolean(r.isCalculated),
        isDirectOverride: Boolean(r.isDirectOverride || useDirectLdl),
        refRangeHigh: testMeta?.refRangeHigh ?? null,
        normalMaleHigh: (testMeta as any)?.normalMaleHigh ?? null,
        normalFemaleHigh: (testMeta as any)?.normalFemaleHigh ?? null,
      };
    });

    const derivedMap = computeAllDerivedTests(
      entries,
      {
        ageYears: typeof patient.ageYears === 'number' ? patient.ageYears : undefined,
        ageMonths: typeof patient.ageMonths === 'number' ? patient.ageMonths : undefined,
        ageDays: typeof patient.ageDays === 'number' ? patient.ageDays : undefined,
        birthDate: patient.birthDate || undefined,
        gender: patient.gender || 'MALE',
        clinicalContext,
      },
      formulaExtraInputs
    );

    if (derivedMap.size === 0) return;

    setResults((prev) => {
      let changed = false;
      const next = { ...prev };

      derivedMap.forEach((calc, targetId) => {
        const current = next[targetId];
        if (!current || current.isDirectOverride) return;

        const testMeta = catalogById.get(targetId) || selectedById.get(targetId);
        const shouldApplyValue =
          calc.formattedValue !== '' ||
          Boolean(calc.invalidReason) ||
          calc.hasRequiredInputsInSample;

        const nextValue = shouldApplyValue ? calc.formattedValue : current.value;
        const nextInvalidReason = calc.invalidReason;
        const nextInterpretation = calc.interpretation;
        const { status, arrow } = resolveCalculatedStatusAndArrow(nextValue, testMeta, current);
        const nextIsCalculated =
          calc.formattedValue !== '' || Boolean(calc.invalidReason)
            ? true
            : current.isCalculated;

        if (
          current.value === nextValue &&
          current.status === status &&
          current.arrow === arrow &&
          current.invalidReason === nextInvalidReason &&
          current.interpretation === nextInterpretation &&
          current.formulaKey === calc.formulaId &&
          current.hasFormulaInputsInSample === calc.hasRequiredInputsInSample &&
          current.isPurelyDerivedFromSample === calc.isPurelyDerivedFromSample &&
          current.isCalculated === nextIsCalculated
        ) {
          return;
        }

        next[targetId] = {
          ...current,
          value: nextValue,
          status,
          arrow,
          invalidReason: nextInvalidReason,
          interpretation: nextInterpretation,
          formulaKey: calc.formulaId,
          hasFormulaInputsInSample: calc.hasRequiredInputsInSample,
          isPurelyDerivedFromSample: calc.isPurelyDerivedFromSample,
          isCalculated: nextIsCalculated,
        };
        changed = true;
      });

      return changed ? next : prev;
    });
  }, [
    results,
    directLdlOverride,
    formulaExtraInputs,
    patient.ageYears,
    patient.ageMonths,
    patient.ageDays,
    patient.birthDate,
    patient.gender,
    clinicalContext,
    catalogById,
    selectedById,
    resolveCalculatedStatusAndArrow,
  ]);

  // -------------------------------------------------------------
  // 5. Invoice, Pricing & Received Amount State
  // -------------------------------------------------------------
  const [customPaidAmount, setCustomPaidAmount] = useState<number | null>(null);
  const [paymentMethod, setPaymentMethodState] = useState<'CASH' | 'DEBT' | 'CARD'>('CASH');
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const canSeePrices = useMemo(() => {
    return userRole !== 'TECHNICIAN';
  }, [userRole]);

  // Gross total: sum of prices of billable tests in cart (calculated rows have price = 0, except HOMA-IR which carries the bundled non-duplicated price)
  const grossTotal = useMemo(() => {
    return selectedTests.reduce((acc, t) => {
      if (t.isCalculated && !isHomaIrTest(t)) return acc;
      return acc + (t.price || 0);
    }, 0);
  }, [selectedTests]);

  // Discount Control State (supports both percentage presets and direct post-discount net price)
  const [discountPercentState, setDiscountPercentState] = useState<number>(0);
  const [customDiscountAmount, setCustomDiscountAmount] = useState<number | null>(null);

  const discountMode: 'PERCENT' | 'CUSTOM_NET' =
    customDiscountAmount !== null ? 'CUSTOM_NET' : 'PERCENT';

  const discountPricing = useMemo(() => {
    if (grossTotal <= 0) {
      return { netTotal: 0, discountAmount: 0, discountPercent: 0 };
    }
    if (customDiscountAmount !== null) {
      const clampedDiscount = Math.min(grossTotal, Math.max(0, Math.round(customDiscountAmount)));
      return computeDiscountFromNetTotal(grossTotal, grossTotal - clampedDiscount);
    }
    return computeDiscountFromPercent(grossTotal, discountPercentState);
  }, [grossTotal, discountPercentState, customDiscountAmount]);

  const discountAmount = discountPricing.discountAmount;
  const activeDiscountPercent = discountPricing.discountPercent;
  const netTotal = discountPricing.netTotal;

  const setDiscountPercent = useCallback((pct: number) => {
    setCustomDiscountAmount(null);
    setDiscountPercentState(Math.min(100, Math.max(0, Math.round(pct))));
  }, []);

  const setDiscountAmount = useCallback((amt: number) => {
    const clamped = Math.max(0, Math.round(amt));
    if (clamped <= 0) {
      setCustomDiscountAmount(null);
      setDiscountPercentState(0);
      return;
    }
    setCustomDiscountAmount(clamped);
  }, []);

  const setNetTotal = useCallback(
    (targetNetTotal: number) => {
      const computed = computeDiscountFromNetTotal(grossTotal, targetNetTotal);
      if (computed.discountAmount <= 0) {
        setCustomDiscountAmount(null);
        setDiscountPercentState(0);
        return;
      }
      setCustomDiscountAmount(computed.discountAmount);
      setDiscountPercentState(computed.discountPercent);
    },
    [grossTotal]
  );

  // Doctor Commission
  const doctorCommission = useMemo(() => {
    if (!patient.doctorId) return 0;
    const doc = doctors.find((d) => String(d.id) === String(patient.doctorId));
    if (!doc || !doc.commissionPercent) return 0;
    return Math.round((netTotal * Number(doc.commissionPercent)) / 100);
  }, [patient.doctorId, doctors, netTotal]);

  // Received amount defaults to full netTotal unless explicitly edited by the operator
  const paidAmount = useMemo(() => {
    if (netTotal <= 0) return 0;
    if (customPaidAmount !== null) {
      return Math.min(netTotal, Math.max(0, Math.round(customPaidAmount)));
    }
    if (paymentMethod === 'DEBT') {
      return 0;
    }
    return netTotal;
  }, [netTotal, customPaidAmount, paymentMethod]);

  const paidMode: 'FULL' | 'CUSTOM' =
    netTotal > 0 && customPaidAmount !== null && paidAmount < netTotal ? 'CUSTOM' : 'FULL';

  const setPaidAmount = useCallback(
    (amt: number) => {
      const safe = Number.isFinite(amt) ? Math.max(0, Math.round(amt)) : 0;
      if (netTotal > 0 && safe >= netTotal) {
        setCustomPaidAmount(null);
        setPaymentMethodState((prev) => (prev === 'DEBT' ? 'CASH' : prev));
        return;
      }
      setCustomPaidAmount(safe);
      if (safe === 0 && netTotal > 0) {
        setPaymentMethodState('DEBT');
      } else {
        setPaymentMethodState((prev) => (prev === 'DEBT' ? 'CASH' : prev));
      }
    },
    [netTotal]
  );

  const setPaymentMethod = useCallback((method: 'CASH' | 'DEBT' | 'CARD') => {
    setPaymentMethodState(method);
    if (method === 'DEBT') {
      setCustomPaidAmount(0);
    } else {
      setCustomPaidAmount(null);
    }
  }, []);

  const remainingBalance = useMemo(() => {
    return Math.max(0, netTotal - paidAmount);
  }, [netTotal, paidAmount]);

  const invoice: UnifiedInvoiceState = useMemo(() => {
    return {
      grossTotal,
      discountPercent: activeDiscountPercent,
      discountAmount,
      discountMode,
      netTotal,
      doctorCommission,
      paidAmount,
      paidMode,
      remainingBalance,
      paymentMethod,
      canSeePrices,
    };
  }, [
    grossTotal,
    activeDiscountPercent,
    discountAmount,
    discountMode,
    netTotal,
    doctorCommission,
    paidAmount,
    paidMode,
    remainingBalance,
    paymentMethod,
    canSeePrices,
  ]);

  // Load an existing today's sample directly into the main workspace (without leaving '/')
  const loadSampleIntoWorkspace = useCallback(
    (sample: any) => {
      if (!sample || !sample.id) return;
      const p = sample.patient || {};
      let y: number | '' = '';
      let m: number | '' = '';
      let d: number | '' = '';
      let dob = p.birthDate || '';
      if (dob) {
        const breakdown = computeAgeBreakdown(dob);
        y = breakdown.years;
        m = breakdown.months;
        d = breakdown.days;
      } else if (p.age != null && p.age !== '') {
        const parsedAge = parseInt(String(p.age), 10);
        if (!isNaN(parsedAge)) {
          y = parsedAge;
          const normalized = normalizeAgeToBirthDate({ years: parsedAge });
          dob = toLocalDayString(normalized.birthDate);
        }
      }

      const gender = normalizeClinicalGender(p.gender);
      const resolvedGender = gender === 'UNKNOWN' ? null : gender;

      setPatient({
        id: p.id || sample.patientId || null,
        name: p.name || '',
        phone: p.phone || '',
        gender: resolvedGender,
        ageYears: y,
        ageMonths: m,
        ageDays: d,
        birthDate: dob,
        birthDateEstimated: p.birthDateEstimated !== false,
        doctorId: sample.doctorId || p.referringDoctorId || p.doctorId || null,
        doctorName: sample.referringDoctorName || '',
        companyName: p.companyName || sample.companyName || '',
        isUrgent: Boolean(sample.isUrgent),
        notes: sample.notes || p.notes || '',
        visitCount: p.visitCount || 1,
        outstandingDebt: p.outstandingDebt || 0,
        lastTestIds: [],
        priorVisits: p.priorVisits || [],
      });

      const loadedClinicalContext = parseSampleClinicalContext(
        sample.clinicalContextJson ?? sample.clinicalContext
      );
      setClinicalContextState(loadedClinicalContext);

      const sampleTests = Array.isArray(sample.tests) ? sample.tests : [];
      const nextCart: UnifiedCartItem[] = [];
      const nextResults: Record<string, UnifiedResultItem> = {};

      sampleTests.forEach((st: any) => {
        const testId = String(st.testId || st.test?.id || st.id || '');
        if (!testId) return;
        const catalogMatch =
          catalogById.get(testId) ||
          (st.test?.code ? catalogByCode.get(String(st.test.code).toUpperCase().trim()) : undefined);
        const src = catalogMatch || st.test || {};
        const priceNum =
          st.price !== undefined && st.price !== null
            ? Number(st.price)
            : Number(src.price || 0);

        const cartItem: UnifiedCartItem = {
          id: testId,
          name: src.name || st.test?.name || src.code || 'Test',
          code: src.code || st.test?.code,
          arabicName: src.arabicName ?? st.test?.arabicName ?? null,
          category: src.category || st.test?.category || 'General',
          categoryUserEdited: Boolean(src.categoryUserEdited),
          isUserEdited: Boolean(src.isUserEdited),
          specialtyId: src.specialtyId ?? null,
          groupId: src.groupId ?? null,
          sortOrder: src.sortOrder ?? null,
          price: Number.isFinite(priceNum) ? priceNum : 0,
          sampleType: src.sampleType,
          tubeType: src.tubeType ?? null,
          unit: src.unit || st.test?.unit || '',
          refRangeLow: src.refRangeLow ?? st.test?.refRangeLow ?? null,
          refRangeHigh: src.refRangeHigh ?? st.test?.refRangeHigh ?? null,
          refRangeText: src.refRangeText ?? st.test?.refRangeText ?? null,
          referenceRanges: src.referenceRanges ?? st.test?.referenceRanges ?? undefined,
          isCalculated: Boolean(src.isCalculated),
        };
        nextCart.push(cartItem);

        const rawVal = st.resultValue != null ? String(st.resultValue) : '';
        const loadedTechNotes = st.technicianNotes ?? null;
        const loadedOverride = parseManualFlagOverride(loadedTechNotes);
        const classification = classifyResultRange(rawVal, cartItem as any, {
          gender: resolvedGender,
          age: typeof y === 'number' ? y : undefined,
          birthDate: dob || undefined,
          clinicalContext: loadedClinicalContext,
        });
        const qualEval = rawVal.trim()
          ? evaluateQualitativeResult(rawVal, cartItem as any, {
              manualOverride: loadedOverride,
              technicianNotes: loadedTechNotes,
            })
          : null;
        const isPanic = st.isCritical || evaluatePanicFlag(
          cartItem.code || cartItem.name,
          rawVal,
          typeof y === 'number' ? y : undefined,
          resolvedGender || undefined,
          cartItem.unit
        ).isPanic;
        const status: UnifiedResultItem['status'] = !rawVal.trim()
          ? 'NONE'
          : loadedOverride === 'ABNORMAL'
            ? 'HIGH'
            : loadedOverride === 'NORMAL'
              ? 'NORMAL'
              : isPanic
                ? 'PANIC'
                : classification.flag === 'HIGH'
                  ? 'HIGH'
                  : classification.flag === 'LOW'
                    ? 'LOW'
                    : qualEval?.isAbnormal
                      ? 'HIGH'
                      : classification.flag === 'NONE' && parseClinicalNumericValue(rawVal).isNumeric ? 'NONE' : 'NORMAL';

        nextResults[testId] = {
          testId,
          testName: cartItem.name,
          testCode: cartItem.code,
          category: cartItem.category,
          value: rawVal,
          unit: cartItem.unit || '',
          refRangeText: cartItem.refRangeText || '',
          status,
          arrow: status === 'HIGH' ? '↑' : status === 'LOW' ? '↓' : '',
          isCalculated: Boolean(st.isCalculated || cartItem.isCalculated || isFormulaCalculatedTest(cartItem)),
          isDirectOverride: Boolean(st.isDirectOverride),
          sampleTestId: st.id ? String(st.id) : undefined,
          manualFlagOverride: loadedOverride,
          technicianNotes: loadedTechNotes,
          interpretation: st.interpretation || undefined,
        };
      });

      setSelectedTests(nextCart);
      setResults(nextResults);
      setDirectLdlOverride(null);
      setFormulaExtraInputs({});
      setActiveSampleId(String(sample.id));
      setActiveSampleNumber(sample.sampleNumber ?? null);

      const sampleDiscount = Number(sample.discount || 0);
      const sampleDiscountPct = Number(sample.discountPercent || 0);
      if (sampleDiscount > 0) {
        setCustomDiscountAmount(Math.round(sampleDiscount));
        setDiscountPercentState(sampleDiscountPct);
      } else {
        setCustomDiscountAmount(null);
        setDiscountPercentState(0);
      }

      const loadedGross =
        sample.priceTotal !== undefined && sample.priceTotal !== null
          ? Math.max(0, Math.round(Number(sample.priceTotal) || 0))
          : nextCart.reduce((acc, item) => (item.isCalculated && !isHomaIrTest(item) ? acc : acc + (item.price || 0)), 0);
      const loadedNet = Math.max(0, loadedGross - Math.round(sampleDiscount));

      const method =
        sample.paymentMethod === 'DEBT' || sample.paymentMethod === 'CARD'
          ? sample.paymentMethod
          : 'CASH';
      setPaymentMethodState(method);
      if (sample.paidAmount !== undefined && sample.paidAmount !== null) {
        const loadedPaid = Math.max(0, Math.round(Number(sample.paidAmount) || 0));
        if (loadedNet > 0 && loadedPaid < loadedNet) {
          setCustomPaidAmount(loadedPaid);
        } else {
          setCustomPaidAmount(null);
        }
      } else {
        setCustomPaidAmount(method === 'DEBT' ? 0 : null);
      }
    },
    [catalogById, catalogByCode]
  );

  // Auto-restore active sample when returning from direct Reference Ranges editing (/catalog?editRanges=...)
  // or when opened live from LAN Notifications / LAN Chat (#sample click)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const loadBySampleId = (targetId: string) => {
      if (!targetId) return;
      void apiRequest(`/samples/${encodeURIComponent(targetId)}`)
        .then((fetched) => {
          if (fetched?.id) {
            loadSampleIntoWorkspace(fetched);
            window.dispatchEvent(
              new CustomEvent('labryo-bind-saved-sample', {
                detail: { sample: fetched, mode: 'EDIT' },
              })
            );
          }
        })
        .catch(() => {});
    };

    try {
      const returnSampleId = sessionStorage.getItem('labryo_return_sample_id');
      if (returnSampleId) {
        sessionStorage.removeItem('labryo_return_sample_id');
        loadBySampleId(returnSampleId);
      }
    } catch {}

    const onOpenSample = (event: Event) => {
      const detail = (event as CustomEvent<{ sampleId?: string }>)?.detail;
      if (detail?.sampleId) {
        loadBySampleId(String(detail.sampleId));
      }
    };
    window.addEventListener('labryo:open-sample-in-workspace', onOpenSample);
    return () => {
      window.removeEventListener('labryo:open-sample-in-workspace', onOpenSample);
    };
  }, [loadSampleIntoWorkspace]);

  // -------------------------------------------------------------
  // 6. Tube Badges State (synced 1:1 with Lab Barcode Tube Rules)
  // -------------------------------------------------------------
  const tubeClassificationOptions = useMemo(
    () => resolveTubeClassificationOptionsFromSettings(labProfile),
    [
      labProfile?.tubeGroupingMode,
      labProfile?.splitHormonesTube,
      labProfile?.separateEsrTube,
      labProfile?.mergeSerumCompatibleIntoGel,
      labProfile?.splitByCustomDepartment,
      labProfile?.barcodeMaxTestsPerTube,
      labProfile?.tubeSectionRules,
    ]
  );

  const tubeBadges = useMemo(() => {
    return deriveTubeBadges(selectedTests, tubeClassificationOptions);
  }, [selectedTests, tubeClassificationOptions]);

  return useMemo(() => ({
    // Patient
    patient,
    setPatient,
    updatePatientField,
    setAgeYears,
    setAgeMonths,
    setAgeDays,
    setBirthDate,
    selectExistingPatient,
    resetPatient,

    // Catalog & Cart
    catalogTests,
    selectedTests,
    addTestToCart,
    removeTestFromCart,
    clearCart,
    searchQuery,
    setSearchQuery,
    selectedCategory,
    setSelectedCategory,
    filteredCatalog,
    categoryCounts,
    frequencyMap,
    recordTestUsage,
    favoriteTestIds,
    isFavoriteTest,
    toggleFavoriteTest,
    applyBundle,
    hiddenQuickBundles,
    hideQuickBundle,
    customPanels,
    applyPanel,
    refreshPanels,
    updateCatalogTestPrice,
    updateCatalogTestUnit,
    loadSampleIntoWorkspace,
    activeSampleId,
    setActiveSampleId,
    activeSampleNumber,
    setActiveSampleNumber,

    // Results & Formulas
    results,
    clinicalContext,
    setClinicalContext,
    updateResultValue,
    cycleManualFlagOverride,
    toggleDirectOverride,
    directLdlOverride,
    setDirectLdlOverride,
    formulaExtraInputs,
    setFormulaExtraInput,

    // Invoice & Pricing (Interactive Discount)
    invoice,
    setDiscountPercent,
    setDiscountAmount,
    setNetTotal,
    setPaidAmount,
    setPaymentMethod,

    // Tube Badges
    tubeBadges,

    // Helpers
    doctors,
    addDoctorDirectly,
    userRole,
    isSaving,
    setIsSaving,
  }), [
    patient,
    updatePatientField,
    setAgeYears,
    setAgeMonths,
    setAgeDays,
    setBirthDate,
    selectExistingPatient,
    resetPatient,
    catalogTests,
    selectedTests,
    addTestToCart,
    removeTestFromCart,
    clearCart,
    searchQuery,
    selectedCategory,
    filteredCatalog,
    categoryCounts,
    frequencyMap,
    recordTestUsage,
    favoriteTestIds,
    isFavoriteTest,
    toggleFavoriteTest,
    applyBundle,
    hiddenQuickBundles,
    hideQuickBundle,
    customPanels,
    applyPanel,
    refreshPanels,
    updateCatalogTestPrice,
    updateCatalogTestUnit,
    loadSampleIntoWorkspace,
    activeSampleId,
    activeSampleNumber,
    results,
    clinicalContext,
    setClinicalContext,
    updateResultValue,
    cycleManualFlagOverride,
    toggleDirectOverride,
    directLdlOverride,
    formulaExtraInputs,
    setFormulaExtraInput,
    invoice,
    setDiscountPercent,
    setDiscountAmount,
    setNetTotal,
    setPaidAmount,
    setPaymentMethod,
    tubeBadges,
    doctors,
    addDoctorDirectly,
    userRole,
    isSaving,
  ]);
}
