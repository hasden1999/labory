'use client';

import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import dynamicImport from 'next/dynamic';
import { apiRequest } from '../../lib/api';
import { useToast } from '../Toast';
import { useLab } from '../LabContext';
import ConfirmModal from '../ConfirmModal';
import {
  Layers,
  Search,
  Plus,
  X,
  Trash2,
  RefreshCw,
  AlertTriangle,
  Wrench,
  Calculator,
  FileJson,
} from 'lucide-react';
import { toEnglishDigits, formatTestDisplayName } from '../../lib/formatters';
import {
  DETAILED_ENGLISH_SECTIONS,
  TUBE_TYPE_OPTIONS,
  classifyTestToTubeSpec,
  resolveTubeClassificationOptionsFromSettings,
  normalizeSectionToEnglish,
  isGenericReferenceRangeLabel,
  normalizeStandardRangeLabelToEnglish,
  hasAnyFormulaSupport,
  matchesClinicalFormulaSearch,
} from '@lab-manager/domain';
import { resolveDisplayCategorySection, matchesLegacySectionSearch } from '../../lib/sectionDisplay';
import { catalogCache } from '../../lib/catalogCache';
import { parseMultiSegmentRefRangeText } from '../../lib/refRangeTextParser';
import {
  isCbcTest,
  isAmhTest,
  isBhcgTest,
  isGueTest,
  isSfaTest,
  detectSpecializedClinicalForm,
} from '../../lib/testClassifier';
import {
  hasSpecializedRangeCustomization,
  type SpecializedFormRangeKey,
} from '../../lib/specializedFormRanges';
import type { ReferenceRangeItem } from './ReferenceRangesEditor';
import { listCustomSimpleFormsFromSettings } from '../../lib/customSimpleForms';

const CustomSimpleFormPackModal = dynamicImport(
  () => import('../../features/custom-simple-forms').then((m) => m.CustomSimpleFormPackModal),
  { ssr: false }
);

const ReferenceRangesEditor = dynamicImport(() => import('./ReferenceRangesEditor'), {
  ssr: false,
  loading: () => (
    <div style={{ padding: '30px', textAlign: 'center', color: 'var(--text-muted)' }}>
      جاري تحميل محرر المعدلات الطبيعية والشرائح...
    </div>
  ),
});

const SpecializedRangeCustomizerModal = dynamicImport(
  () => import('../workstations/SpecializedRangeCustomizerModal'),
  { ssr: false }
);

const CalculatedTestsPanel = dynamicImport(() => import('./CalculatedTestsPanel'), {
  ssr: false,
  loading: () => (
    <div
      style={{
        flex: 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '40px',
        color: 'var(--text-muted)',
        fontWeight: 700,
      }}
    >
      جاري تحميل قسم الفحوصات الحاسبية والمعادلات...
    </div>
  ),
});

interface SpecializedRangeGuidance {
  kind: 'CBC' | 'CUSTOMIZABLE';
  formKey?: SpecializedFormRangeKey;
  titleAr: string;
  supportsCatalogFallback: boolean;
}

function detectSpecializedRangeGuidance(test: any): SpecializedRangeGuidance | null {
  if (!test) return null;
  if (isCbcTest(test)) {
    return {
      kind: 'CBC',
      titleAr: 'صورة الدم الكاملة (CBC)',
      supportsCatalogFallback: false,
    };
  }
  if (isAmhTest(test)) {
    return {
      kind: 'CUSTOMIZABLE',
      formKey: 'amh',
      titleAr: 'هرمون مخزون المبيض (AMH)',
      supportsCatalogFallback: true,
    };
  }
  if (isBhcgTest(test)) {
    return {
      kind: 'CUSTOMIZABLE',
      formKey: 'bhcg',
      titleAr: 'هرمون الحمل الرقمي (Total β-HCG)',
      supportsCatalogFallback: true,
    };
  }
  if (isGueTest(test)) {
    return {
      kind: 'CUSTOMIZABLE',
      formKey: 'gue',
      titleAr: 'فحص الإدرار العام (G.U.E)',
      supportsCatalogFallback: false,
    };
  }
  if (isSfaTest(test)) {
    return {
      kind: 'CUSTOMIZABLE',
      formKey: 'sfa',
      titleAr: 'فحص السائل المنوي (S.F.A)',
      supportsCatalogFallback: false,
    };
  }
  const clinicalForm = detectSpecializedClinicalForm(test);
  if (clinicalForm === 'COAG_PROFILE') {
    return {
      kind: 'CUSTOMIZABLE',
      formKey: 'coag',
      titleAr: 'ملف التخثر (Coagulation Profile)',
      supportsCatalogFallback: false,
    };
  }
  if (clinicalForm === 'OGTT_CURVE') {
    return {
      kind: 'CUSTOMIZABLE',
      formKey: 'ogtt',
      titleAr: 'منحنى تحمل السكر (OGTT Curve)',
      supportsCatalogFallback: false,
    };
  }
  if (clinicalForm === 'HVS_SWAB') {
    return {
      kind: 'CUSTOMIZABLE',
      formKey: 'hvs',
      titleAr: 'المسحة المهبلية (H.V.Swab)',
      supportsCatalogFallback: false,
    };
  }
  return null;
}

export interface CatalogManagerViewProps {
  embedded?: boolean;
}

export default function CatalogManagerView({ embedded = false }: CatalogManagerViewProps) {
  const router = useRouter();
  const toast = useToast();
  const { labProfile, applyServerSettingsSnapshot } = useLab();
  const currency = labProfile?.currency || 'د.ع';
  const [showCustomFormPackModal, setShowCustomFormPackModal] = useState(false);
  const customSimpleFormsCount = useMemo(
    () => listCustomSimpleFormsFromSettings(labProfile).length,
    [labProfile]
  );

  const [returnToPath, setReturnToPath] = useState<string | null>(null);
  const autoOpenedRangesRef = useRef<string | null>(null);
  const [showToolsPanel, setShowToolsPanel] = useState(false);
  const [showCalculatedView, setShowCalculatedView] = useState(false);
  const [runningCatalogTool, setRunningCatalogTool] = useState<'normalize' | 'ranges' | null>(null);
  const [specializedCustomizerKey, setSpecializedCustomizerKey] = useState<SpecializedFormRangeKey | null>(null);

  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    confirmText?: string;
    type?: 'danger' | 'warning' | 'info' | 'success';
    onConfirm: () => void | Promise<void>;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  // Catalog State (SSR-safe empty default; hydrated from catalogCache on mount to prevent React hydration #425/#422)
  const [tests, setTests] = useState<any[]>([]);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [debouncedCatalogSearch, setDebouncedCatalogSearch] = useState('');
  const [catalogCategory, setCatalogCategory] = useState('ALL');
  const [catalogPage, setCatalogPage] = useState(1);
  const CATALOG_PAGE_SIZE = 50;
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [editingTestId, setEditingTestId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editRefRange, setEditRefRange] = useState('');
  const [editUnit, setEditUnit] = useState('');
  const [editTubeType, setEditTubeType] = useState('');
  const [deletingTestId, setDeletingTestId] = useState<string | null>(null);

  // Add Test Modal
  const [showAddTestModal, setShowAddTestModal] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState<string>('Clinical Chemistry & Diabetes');
  const [newTubeType, setNewTubeType] = useState<string>('');
  const [newPrice, setNewPrice] = useState('10000');
  const [newUnit, setNewUnit] = useState('mg/dL');
  const [newRef, setNewRef] = useState('');
  const [newRanges, setNewRanges] = useState<ReferenceRangeItem[]>([]);
  const [newCriticalLow, setNewCriticalLow] = useState('');
  const [newCriticalHigh, setNewCriticalHigh] = useState('');
  const [showNewRangesEditor, setShowNewRangesEditor] = useState(false);
  const [addingTest, setAddingTest] = useState(false);
  const [addDuplicateConflict, setAddDuplicateConflict] = useState<{
    message: string;
    conflictType: 'name' | 'code' | 'both';
    existingTest?: any;
  } | null>(null);

  // Reference Ranges Editor Modal State
  const [rangesModalTest, setRangesModalTest] = useState<any | null>(null);
  const [activeRanges, setActiveRanges] = useState<ReferenceRangeItem[]>([]);
  const [activeCriticalLow, setActiveCriticalLow] = useState<string>('');
  const [activeCriticalHigh, setActiveCriticalHigh] = useState<string>('');
  const [savingRanges, setSavingRanges] = useState<boolean>(false);

  const resetAddTestForm = useCallback(() => {
    setNewCode('');
    setNewName('');
    setNewCategory('Clinical Chemistry & Diabetes');
    setNewTubeType('');
    setNewPrice('10000');
    setNewUnit('mg/dL');
    setNewRef('');
    setNewRanges([]);
    setNewCriticalLow('');
    setNewCriticalHigh('');
    setShowNewRangesEditor(false);
    setAddDuplicateConflict(null);
  }, []);

  useEffect(() => {
    if (!catalogSearch.trim()) {
      setDebouncedCatalogSearch('');
      setCatalogPage(1);
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedCatalogSearch(catalogSearch);
      setCatalogPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [catalogSearch]);

  const loadCatalog = useCallback(
    async (silent = false, forceRevalidate = false) => {
      const hasCachedRows = Array.isArray(catalogCache.getTests()) && catalogCache.getTests()!.length > 0;
      if (!silent && !hasCachedRows) {
        setLoadingCatalog(true);
      }
      try {
        const res = await apiRequest(
          '/tests',
          'GET',
          undefined,
          forceRevalidate ? { forceRevalidate: true } : undefined
        );
        const list = Array.isArray(res)
          ? res
          : res?.tests && Array.isArray(res.tests)
            ? res.tests
            : null;
        if (!list) {
          throw new Error('استجابة غير صالحة من الخادم أثناء تحميل دليل التحاليل');
        }
        setTests(list);
        if (list.length > 0) {
          catalogCache.update(list);
        }
      } catch (err: any) {
        if (!silent) {
          toast.error(err.message || 'تعذر تحميل دليل التحاليل');
        }
      } finally {
        setLoadingCatalog(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    const cached = catalogCache.getTests();
    if (Array.isArray(cached) && cached.length > 0) {
      setTests((prev) => (prev.length > 0 ? prev : cached));
    }
    void loadCatalog();
  }, [loadCatalog]);

  const handleOpenRangesModal = useCallback((test: any) => {
    setRangesModalTest(test);
    let initialRanges: ReferenceRangeItem[] = [];
    const fallbackText = String(test.refRangeText || test.referenceRange || test.normalRange || '').trim();
    const parsedMultiSegments = parseMultiSegmentRefRangeText(fallbackText, test.unit || null);

    if (Array.isArray(test.referenceRanges) && test.referenceRanges.length > 0) {
      initialRanges = JSON.parse(JSON.stringify(test.referenceRanges)).map((r: ReferenceRangeItem) => ({
        ...r,
        label:
          normalizeStandardRangeLabelToEnglish(r.label) ||
          (r.sex === 'M' ? 'Male' : r.sex === 'F' ? 'Female' : 'General'),
      }));
    } else if (parsedMultiSegments && parsedMultiSegments.length >= 2) {
      initialRanges = parsedMultiSegments;
    } else if (
      test.normalMaleLow != null ||
      test.normalMaleHigh != null ||
      test.normalFemaleLow != null ||
      test.normalFemaleHigh != null
    ) {
      const timestamp = Date.now();
      initialRanges = [
        {
          id: `rr_m_${timestamp}`,
          label: 'Male',
          sex: 'M',
          ageMin: 18,
          ageMax: null,
          ageUnit: 'years',
          low: test.normalMaleLow != null ? Number(test.normalMaleLow) : null,
          high: test.normalMaleHigh != null ? Number(test.normalMaleHigh) : null,
          unit: test.unit || null,
          isUserEdited: true,
          sortOrder: 0,
        },
        {
          id: `rr_f_${timestamp + 1}`,
          label: 'Female',
          sex: 'F',
          ageMin: 18,
          ageMax: null,
          ageUnit: 'years',
          low: test.normalFemaleLow != null ? Number(test.normalFemaleLow) : null,
          high: test.normalFemaleHigh != null ? Number(test.normalFemaleHigh) : null,
          unit: test.unit || null,
          isUserEdited: true,
          sortOrder: 1,
        },
      ];
    } else if (test.refRangeLow != null || test.refRangeHigh != null) {
      initialRanges = [
        {
          id: `rr_all_${Date.now()}`,
          label: 'General',
          sex: 'any',
          ageMin: 0,
          ageMax: null,
          ageUnit: 'years',
          low: test.refRangeLow != null ? Number(test.refRangeLow) : null,
          high: test.refRangeHigh != null ? Number(test.refRangeHigh) : null,
          unit: test.unit || null,
          isUserEdited: true,
          sortOrder: 0,
        },
      ];
    } else {
      const match = fallbackText.match(/^([0-9.]+)\s*-\s*([0-9.]+)$/);
      if (match) {
        initialRanges = [
          {
            id: `rr_all_${Date.now()}`,
            label: 'General',
            sex: 'any',
            ageMin: 0,
            ageMax: null,
            ageUnit: 'years',
            low: parseFloat(match[1]),
            high: parseFloat(match[2]),
            unit: test.unit || null,
            isUserEdited: true,
            sortOrder: 0,
          },
        ];
      } else {
        initialRanges = [
          {
            id: `rr_all_${Date.now()}`,
            label: 'General',
            sex: 'any',
            ageMin: 0,
            ageMax: null,
            ageUnit: 'years',
            low: null,
            high: null,
            text: fallbackText || null,
            valueType: fallbackText ? 'text' : 'numeric',
            unit: test.unit || null,
            isUserEdited: true,
            sortOrder: 0,
          },
        ];
      }
    }
    setActiveRanges(initialRanges);
    setActiveCriticalLow(test.criticalLow != null ? String(test.criticalLow) : '');
    setActiveCriticalHigh(test.criticalHigh != null ? String(test.criticalHigh) : '');
  }, []);

  // Deep-link support: /catalog?editRanges=<testId>&returnTo=/ opens the Reference Ranges editor directly for that test
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const editRangesId = params.get('editRanges')?.trim();
    const ret = params.get('returnTo')?.trim();
    if (ret && ret.startsWith('/')) {
      setReturnToPath(ret);
    }
    if (!editRangesId || autoOpenedRangesRef.current === editRangesId) return;

    const localMatch = tests.find(
      (t) => String(t.id) === editRangesId || String(t.code || '').toUpperCase() === editRangesId.toUpperCase()
    );
    if (localMatch) {
      autoOpenedRangesRef.current = editRangesId;
      handleOpenRangesModal(localMatch);
      return;
    }

    autoOpenedRangesRef.current = editRangesId;
    void apiRequest(`/tests/${encodeURIComponent(editRangesId)}`)
      .then((fetched) => {
        if (fetched?.id) {
          handleOpenRangesModal(fetched);
        }
      })
      .catch(() => {
        autoOpenedRangesRef.current = null;
      });
  }, [tests, handleOpenRangesModal]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    tests.forEach((t) => {
      const raw = String(t.category || '').trim();
      if (raw) set.add(raw);
    });
    return ['ALL', ...Array.from(set)];
  }, [tests]);

  const calculatedTestsCount = useMemo(
    () => tests.filter((t) => hasAnyFormulaSupport(t)).length,
    [tests]
  );

  const availableCategoryOptions = useMemo(() => {
    const set = new Set<string>(DETAILED_ENGLISH_SECTIONS);
    tests.forEach((t) => {
      const displayCat = resolveDisplayCategorySection(t);
      if (displayCat) set.add(displayCat);
    });
    if (editCategory && editCategory.trim()) set.add(editCategory.trim());
    return Array.from(set);
  }, [tests, editCategory]);

  const filteredTests = useMemo(() => {
    const q = debouncedCatalogSearch.toLowerCase().trim();
    return tests.filter((t) => {
      const rawCat = String(t.category || '').trim();
      const engCat = normalizeSectionToEnglish(t.category);
      const displayCat = resolveDisplayCategorySection(t);
      if (
        catalogCategory !== 'ALL' &&
        rawCat !== catalogCategory &&
        engCat !== catalogCategory &&
        displayCat !== catalogCategory
      ) {
        return false;
      }
      if (!q) return true;
      return (
        (t.name || '').toLowerCase().includes(q) ||
        (t.arabicName || '').toLowerCase().includes(q) ||
        (t.code || '').toLowerCase().includes(q) ||
        engCat.toLowerCase().includes(q) ||
        displayCat.toLowerCase().includes(q) ||
        rawCat.toLowerCase().includes(q) ||
        matchesLegacySectionSearch(t, q) ||
        matchesClinicalFormulaSearch(t, q)
      );
    });
  }, [tests, debouncedCatalogSearch, catalogCategory]);

  const totalCatalogPages = Math.max(1, Math.ceil(filteredTests.length / CATALOG_PAGE_SIZE));
  const safeCatalogPage = Math.min(catalogPage, totalCatalogPages);

  const paginatedTests = useMemo(() => {
    const startIdx = (safeCatalogPage - 1) * CATALOG_PAGE_SIZE;
    return filteredTests.slice(startIdx, startIdx + CATALOG_PAGE_SIZE);
  }, [filteredTests, safeCatalogPage, CATALOG_PAGE_SIZE]);

  const handleStartEditTest = (t: any) => {
    setEditingTestId(t.id);
    setEditName(t.name || '');
    setEditCategory(String(t.category || '').trim() || 'Clinical Chemistry & Diabetes');
    setEditPrice(String(t.price ?? 0));
    setEditRefRange(t.referenceRange || t.refRangeText || t.normalRange || '');
    setEditUnit(t.unit || '');
    setEditTubeType(t.tubeType || '');
  };

  const handleSaveRangesModal = async () => {
    if (!rangesModalTest) return;
    setSavingRanges(true);
    try {
      const normalizedRanges: ReferenceRangeItem[] = activeRanges.map((r, idx) => {
        const isText = r.valueType === 'text' || (Boolean(r.text) && r.low == null && r.high == null);
        let syncedText = r.text ?? null;
        if (!isText && (r.low != null || r.high != null)) {
          syncedText =
            r.low != null && r.high != null
              ? `${r.low} - ${r.high}`
              : r.low != null
                ? `>= ${r.low}`
                : `<= ${r.high}`;
        }
        const normalizedLabel =
          normalizeStandardRangeLabelToEnglish(r.label) ||
          (r.sex === 'M' ? 'Male' : r.sex === 'F' ? 'Female' : 'General');
        return {
          ...r,
          label: normalizedLabel,
          text: syncedText,
          isUserEdited: true,
          sortOrder: r.sortOrder ?? idx,
        };
      });

      const maleRow = normalizedRanges.find(
        (r) =>
          r.sex === 'M' ||
          /^(?:m|male)$/i.test(String(r.label || '').trim()) ||
          r.label?.includes('رجال') ||
          r.label?.includes('ذكر')
      );
      const femaleRow = normalizedRanges.find(
        (r) =>
          r.sex === 'F' ||
          /^(?:f|female)$/i.test(String(r.label || '').trim()) ||
          r.label?.includes('نساء') ||
          r.label?.includes('أنثى')
      );
      const generalRow =
        normalizedRanges.find((r) => r.sex === 'any' || isGenericReferenceRangeLabel(r.label)) ||
        normalizedRanges[0];

      const formatRowVal = (r: ReferenceRangeItem) =>
        r.low != null && r.high != null
          ? `${r.low} - ${r.high}`
          : r.low != null
            ? `>= ${r.low}`
            : r.high != null
              ? `<= ${r.high}`
              : r.text || '';

      let summaryText = '';
      if (maleRow && femaleRow && normalizedRanges.length === 2) {
        const mStr = formatRowVal(maleRow);
        const fStr = formatRowVal(femaleRow);
        summaryText = `M: ${mStr} | F: ${fStr}`;
      } else if (normalizedRanges.length > 1) {
        summaryText = normalizedRanges
          .map((r) => {
            const v = formatRowVal(r);
            if (!v) return '';
            return r.label && !isGenericReferenceRangeLabel(r.label) ? `${r.label}: ${v}` : v;
          })
          .filter(Boolean)
          .join(' | ');
      } else if (generalRow) {
        summaryText = formatRowVal(generalRow);
      }

      const payload = {
        ...rangesModalTest,
        referenceRanges: normalizedRanges,
        criticalLow: activeCriticalLow !== '' ? Number(toEnglishDigits(activeCriticalLow)) : null,
        criticalHigh: activeCriticalHigh !== '' ? Number(toEnglishDigits(activeCriticalHigh)) : null,
        normalMaleLow: maleRow && maleRow.low != null ? Number(maleRow.low) : null,
        normalMaleHigh: maleRow && maleRow.high != null ? Number(maleRow.high) : null,
        normalFemaleLow: femaleRow && femaleRow.low != null ? Number(femaleRow.low) : null,
        normalFemaleHigh: femaleRow && femaleRow.high != null ? Number(femaleRow.high) : null,
        refRangeLow: generalRow && generalRow.low != null ? Number(generalRow.low) : null,
        refRangeHigh: generalRow && generalRow.high != null ? Number(generalRow.high) : null,
        refRangeText: summaryText,
        referenceRange: summaryText,
        normalRange: summaryText,
        isUserEdited: true,
      };

      await apiRequest(`/tests/${rangesModalTest.id}`, 'PUT', payload);
      toast.success(`تم حفظ المعدلات المرجعية الطبيعية لفحص (${rangesModalTest.name || rangesModalTest.code}) بنجاح`);

      setTests((prev) => {
        const nextList = prev.map((t) => (t.id === rangesModalTest.id ? { ...t, ...payload } : t));
        catalogCache.update(nextList);
        return nextList;
      });
      setRangesModalTest(null);
      if (returnToPath) {
        const dest = returnToPath;
        setReturnToPath(null);
        router.push(dest);
      }
    } catch (err: any) {
      toast.error(err.message || 'تعذر حفظ المعدلات الطبيعية');
    } finally {
      setSavingRanges(false);
    }
  };

  const handleSaveEditTest = async (t: any) => {
    const trimmedName = editName.trim();
    if (!trimmedName) {
      toast.warning('يرجى إدخال اسم التحليل');
      return;
    }
    try {
      const cleanRef = toEnglishDigits(editRefRange || '').trim();
      const prevRef = toEnglishDigits(t.refRangeText || t.referenceRange || t.normalRange || '').trim();
      let syncedRanges = Array.isArray(t.referenceRanges) ? [...t.referenceRanges] : [];
      let nextLow = t.refRangeLow ?? null;
      let nextHigh = t.refRangeHigh ?? null;

      const parseSingleNumericRange = (raw: string): { low: number | null; high: number | null; isNumeric: boolean } => {
        const clean = toEnglishDigits(raw).trim();
        const twoSided = clean.match(/^(-?\d+(?:\.\d+)?)\s*[-–—]\s*(-?\d+(?:\.\d+)?)$/);
        if (twoSided) {
          return { low: Number(twoSided[1]), high: Number(twoSided[2]), isNumeric: true };
        }
        const upperOnly = clean.match(/^(?:<=|<|≤|up\s*to)\s*(-?\d+(?:\.\d+)?)$/i);
        if (upperOnly) {
          return { low: null, high: Number(upperOnly[1]), isNumeric: true };
        }
        const lowerOnly = clean.match(/^(?:>=|>|≥)\s*(-?\d+(?:\.\d+)?)$/i);
        if (lowerOnly) {
          return { low: Number(lowerOnly[1]), high: null, isNumeric: true };
        }
        return { low: null, high: null, isNumeric: false };
      };

      if (cleanRef !== prevRef) {
        if (!cleanRef) {
          syncedRanges = [];
          nextLow = null;
          nextHigh = null;
        } else if (/[|\n;]/.test(cleanRef)) {
          const segments = cleanRef
            .split(/[|\n;]/)
            .map((s) => s.trim())
            .filter(Boolean);
          syncedRanges = segments.map((seg, idx) => {
            let label = `Category ${idx + 1}`;
            let sex: 'any' | 'M' | 'F' = 'any';
            let valPart = seg;
            if (seg.includes(':')) {
              const colonIdx = seg.indexOf(':');
              const rawLbl = seg.slice(0, colonIdx).trim();
              valPart = seg.slice(colonIdx + 1).trim();
              const upperLbl = rawLbl.toUpperCase();
              if (upperLbl === 'M' || upperLbl === 'MALE' || rawLbl.includes('رجال') || rawLbl.includes('ذكر') || rawLbl.includes('ذكور')) {
                sex = 'M';
                label = 'Male';
              } else if (upperLbl === 'F' || upperLbl === 'FEMALE' || rawLbl.includes('نساء') || rawLbl.includes('أنثى') || rawLbl.includes('إناث') || rawLbl.includes('اناث')) {
                sex = 'F';
                label = 'Female';
              } else {
                label = normalizeStandardRangeLabelToEnglish(rawLbl) || `Category ${idx + 1}`;
              }
            }
            const parsedSeg = parseSingleNumericRange(valPart);
            return {
              id: `inline-${t.id || Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
              label,
              sex,
              ageUnit: 'years' as const,
              ageMin: 0,
              ageMax: null,
              low: parsedSeg.low,
              high: parsedSeg.high,
              text: valPart,
              valueType: parsedSeg.isNumeric ? ('numeric' as const) : ('text' as const),
              isUserEdited: true,
              sortOrder: idx,
            };
          });
          nextLow = syncedRanges[0]?.low ?? null;
          nextHigh = syncedRanges[0]?.high ?? null;
        } else {
          const parsedOne = parseSingleNumericRange(cleanRef);
          nextLow = parsedOne.low;
          nextHigh = parsedOne.high;
          syncedRanges = [
            {
              id: syncedRanges[0]?.id || `inline-${t.id || Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              label: 'General',
              sex: 'any',
              ageUnit: 'years',
              ageMin: 0,
              ageMax: null,
              low: parsedOne.low,
              high: parsedOne.high,
              text: cleanRef,
              valueType: parsedOne.isNumeric ? 'numeric' : 'text',
              isUserEdited: true,
              sortOrder: 0,
            },
          ];
        }
      }

      const prevCategory = String(t.category || '').trim();
      const nextCategory = editCategory.trim() || prevCategory || 'General';
      const categoryChanged = Boolean(nextCategory && nextCategory !== prevCategory);
      const payload = {
        ...t,
        name: trimmedName,
        category: nextCategory,
        categoryUserEdited: categoryChanged ? true : Boolean(t.categoryUserEdited),
        price: Number(toEnglishDigits(editPrice)) || 0,
        referenceRange: cleanRef,
        refRangeText: cleanRef,
        normalRange: cleanRef,
        refRangeLow: nextLow,
        refRangeHigh: nextHigh,
        referenceRanges: syncedRanges,
        unit: editUnit,
        tubeType: editTubeType ? editTubeType : null,
        isUserEdited: true,
      };
      await apiRequest(`/tests/${t.id}`, 'PUT', payload);
      toast.success(`تم تحديث التحليل (${t.code || trimmedName}) بنجاح`);
      setEditingTestId(null);
      setTests((prev) => {
        const nextList = prev.map((item) => (item.id === t.id ? { ...item, ...payload } : item));
        catalogCache.update(nextList);
        return nextList;
      });
      void loadCatalog(true, true);
    } catch (err: any) {
      toast.error(err.message || 'تعذر حفظ تعديل التحليل');
    }
  };

  const executeDeleteTest = async (t: any) => {
    setDeletingTestId(t.id);
    try {
      await apiRequest(`/tests/${t.id}`, 'DELETE');
      toast.success(`تم حذف التحليل (${t.name}) بنجاح`);
      setTests((prev) => {
        const nextList = prev.filter((item) => item.id !== t.id);
        catalogCache.update(nextList);
        return nextList;
      });
      if (editingTestId === t.id) {
        setEditingTestId(null);
      }
    } catch (err: any) {
      toast.error(err.message || 'تعذر حذف التحليل');
    } finally {
      setDeletingTestId(null);
    }
  };

  const handleDeleteTest = (t: any) => {
    const confirmMsg = `هل أنت متأكد من أرشفة (إلغاء تفعيل) التحليل "${formatTestDisplayName(t.name, t.code)}" (${t.code || 'بدون كود'}) وإخفائه من قائمة الكتالوج؟\n\nهذا الإجراء يقوم بحذف ناعم (Soft-Delete) فقط؛ ستبقى جميع العينات والنتائج التاريخية المحفوظة سابقاً سليمة دون أي تأثر.`;
    setConfirmDialog({
      isOpen: true,
      title: 'أرشفة وحذف تحليل من الكتالوج',
      message: confirmMsg,
      confirmText: 'نعم، أرشف التحليل',
      type: 'danger',
      onConfirm: async () => {
        setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
        await executeDeleteTest(t);
      },
    });
  };

  const handleAddNewTest = async (e?: React.FormEvent, force = false) => {
    if (e) e.preventDefault();
    const trimmedName = newName.trim();
    const trimmedCode = toEnglishDigits(newCode).trim().toUpperCase();
    if (!trimmedName || !trimmedCode) {
      toast.warning('يرجى إدخال اسم وكود التحليل');
      return;
    }

    setAddingTest(true);
    setAddDuplicateConflict(null);
    try {
      const cleanNewRef = toEnglishDigits(newRef).trim();
      const cleanPrice = Number(toEnglishDigits(newPrice)) || 0;
      const cleanCritLow = newCriticalLow.trim() !== '' ? Number(toEnglishDigits(newCriticalLow)) : null;
      const cleanCritHigh = newCriticalHigh.trim() !== '' ? Number(toEnglishDigits(newCriticalHigh)) : null;

      const formatRangeVal = (r: ReferenceRangeItem) =>
        r.low != null && r.high != null
          ? `${r.low} - ${r.high}`
          : r.low != null
            ? `>= ${r.low}`
            : r.high != null
              ? `<= ${r.high}`
              : r.text || '';

      const baseTimestamp = Date.now();
      let normalizedNewRanges: ReferenceRangeItem[] = [];

      if (newRanges.length > 0) {
        normalizedNewRanges = newRanges.map((r, idx) => {
          const isText = r.valueType === 'text' || (Boolean(r.text) && r.low == null && r.high == null);
          let syncedText = r.text ? toEnglishDigits(r.text).trim() : null;
          if (!isText && (r.low != null || r.high != null)) {
            syncedText = formatRangeVal(r) || null;
          }
          const uniqueId =
            !r.id || r.id === 'new_r_1' || r.id.startsWith('new_r_')
              ? `rr-${baseTimestamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`
              : r.id;
          const normalizedLabel =
            normalizeStandardRangeLabelToEnglish(r.label) ||
            (r.sex === 'M' ? 'Male' : r.sex === 'F' ? 'Female' : 'General');
          return {
            ...r,
            id: uniqueId,
            label: normalizedLabel,
            text: syncedText,
            unit: r.unit || newUnit.trim() || null,
            isUserEdited: true,
            sortOrder: r.sortOrder ?? idx,
          };
        });
      } else if (cleanNewRef) {
        let parsedLow: number | null = null;
        let parsedHigh: number | null = null;
        let isNumeric = false;
        const twoSided = cleanNewRef.match(/^(-?\d+(?:\.\d+)?)\s*[-–—]\s*(-?\d+(?:\.\d+)?)$/);
        const upperOnly = cleanNewRef.match(/^(?:<=|<|≤|up\s*to)\s*(-?\d+(?:\.\d+)?)$/i);
        const lowerOnly = cleanNewRef.match(/^(?:>=|>|≥)\s*(-?\d+(?:\.\d+)?)$/i);
        if (twoSided) {
          parsedLow = Number(twoSided[1]);
          parsedHigh = Number(twoSided[2]);
          isNumeric = true;
        } else if (upperOnly) {
          parsedHigh = Number(upperOnly[1]);
          isNumeric = true;
        } else if (lowerOnly) {
          parsedLow = Number(lowerOnly[1]);
          isNumeric = true;
        }
        normalizedNewRanges = [
          {
            id: `rr-${baseTimestamp}-0-${Math.random().toString(36).slice(2, 6)}`,
            label: 'General',
            sex: 'any',
            ageMin: 0,
            ageMax: null,
            ageUnit: 'years',
            low: parsedLow,
            high: parsedHigh,
            text: cleanNewRef,
            valueType: isNumeric ? 'numeric' : 'text',
            unit: newUnit.trim() || null,
            isUserEdited: true,
            sortOrder: 0,
          },
        ];
      }

      const maleRow = normalizedNewRanges.find(
        (r) =>
          r.sex === 'M' ||
          /^(?:m|male)$/i.test(String(r.label || '').trim()) ||
          r.label?.includes('رجال') ||
          r.label?.includes('ذكر')
      );
      const femaleRow = normalizedNewRanges.find(
        (r) =>
          r.sex === 'F' ||
          /^(?:f|female)$/i.test(String(r.label || '').trim()) ||
          r.label?.includes('نساء') ||
          r.label?.includes('أنثى')
      );
      const generalRow =
        normalizedNewRanges.find((r) => r.sex === 'any' || isGenericReferenceRangeLabel(r.label)) ||
        normalizedNewRanges[0];

      let summaryText = cleanNewRef;
      if (normalizedNewRanges.length > 0 && !summaryText) {
        if (maleRow && femaleRow && normalizedNewRanges.length === 2) {
          summaryText = `M: ${formatRangeVal(maleRow)} | F: ${formatRangeVal(femaleRow)}`;
        } else if (normalizedNewRanges.length > 1) {
          summaryText = normalizedNewRanges
            .map((r) => {
              const v = formatRangeVal(r);
              if (!v) return '';
              return r.label && !isGenericReferenceRangeLabel(r.label) ? `${r.label}: ${v}` : v;
            })
            .filter(Boolean)
            .join(' | ');
        } else if (generalRow) {
          summaryText = formatRangeVal(generalRow);
        }
      }

      const rawNewCategory = String(newCategory || '').trim() || 'Clinical Chemistry & Diabetes';

      await apiRequest('/tests', 'POST', {
        code: trimmedCode,
        name: trimmedName,
        category: rawNewCategory,
        tubeType: newTubeType ? newTubeType : null,
        categoryUserEdited: true,
        isUserEdited: true,
        price: cleanPrice,
        unit: newUnit.trim(),
        referenceRange: summaryText || cleanNewRef,
        refRangeText: summaryText || cleanNewRef,
        normalRange: summaryText || cleanNewRef,
        referenceRanges: normalizedNewRanges,
        criticalLow: Number.isFinite(cleanCritLow as number) ? cleanCritLow : null,
        criticalHigh: Number.isFinite(cleanCritHigh as number) ? cleanCritHigh : null,
        normalMaleLow: maleRow && maleRow.low != null ? Number(maleRow.low) : null,
        normalMaleHigh: maleRow && maleRow.high != null ? Number(maleRow.high) : null,
        normalFemaleLow: femaleRow && femaleRow.low != null ? Number(femaleRow.low) : null,
        normalFemaleHigh: femaleRow && femaleRow.high != null ? Number(femaleRow.high) : null,
        refRangeLow: generalRow && generalRow.low != null ? Number(generalRow.low) : null,
        refRangeHigh: generalRow && generalRow.high != null ? Number(generalRow.high) : null,
        active: true,
        ...(force ? { force: true } : {}),
      });
      toast.success('تمت إضافة التحليل الجديد إلى الكتالوج بنجاح');
      setShowAddTestModal(false);
      resetAddTestForm();
      await loadCatalog(false, true);
    } catch (err: any) {
      if (err?.status === 409 || err?.isDuplicate) {
        const existing = err?.existingTest;
        let conflictType: 'name' | 'code' | 'both' =
          err?.conflictType === 'name' || err?.conflictType === 'code' || err?.conflictType === 'both'
            ? err.conflictType
            : 'both';
        if (err?.conflictType !== 'name' && err?.conflictType !== 'code' && err?.conflictType !== 'both' && existing) {
          const normInputName = trimmedName.toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]/g, '').trim();
          const normExistingName = String(existing.name || '')
            .toLowerCase()
            .replace(/[^a-z0-9\u0600-\u06FF]/g, '')
            .trim();
          const nameMatches = Boolean(normInputName && normInputName === normExistingName);
          const codeMatches = Boolean(
            trimmedCode && existing.code && String(existing.code).trim().toUpperCase() === trimmedCode
          );
          conflictType = nameMatches && codeMatches ? 'both' : nameMatches ? 'name' : codeMatches ? 'code' : 'both';
        }
        const existingLabel = existing
          ? `"${formatTestDisplayName(existing.name, existing.code)}" (${existing.code || 'بدون كود'})`
          : '';
        const conflictReason =
          conflictType === 'both'
            ? `يوجد تحليل مسجل مسبقاً بنفس الاسم والكود ${existingLabel}`
            : conflictType === 'code'
              ? `الكود (${trimmedCode}) مستخدم مسبقاً للتحليل ${existingLabel}`
              : `اسم التحليل (${trimmedName}) مسجل مسبقاً في الدليل ${existingLabel}`;
        setAddDuplicateConflict({
          message: err?.message && !existing ? err.message : conflictReason,
          conflictType,
          existingTest: existing,
        });
      } else {
        toast.error(err?.message || 'تعذر إضافة التحليل');
      }
    } finally {
      setAddingTest(false);
    }
  };

  const handleOptInNormalizeSections = async () => {
    setRunningCatalogTool('normalize');
    try {
      const previewRes = await apiRequest('/tests/normalize-sections', 'POST', { dryRun: true });
      const count = Number(previewRes?.normalizedCategories || 0);
      const skipped = Number(previewRes?.skippedLockedCount || 0);
      if (count === 0) {
        toast.info(
          skipped > 0
            ? `جميع الأقسام غير المقفولة موحدة مسبقاً (تم تخطي ${skipped} فحصاً مخصصاً).`
            : 'جميع أقسام الفحوصات موحدة بالإنجليزية مسبقاً.'
        );
        return;
      }
      const samples = Array.isArray(previewRes?.preview)
        ? previewRes.preview
            .slice(0, 5)
            .map((item: any) => `• ${item.name}: ${item.from} ← ${item.to}`)
            .join('\n')
        : '';
      setConfirmDialog({
        isOpen: true,
        title: 'توحيد أسماء الأقسام للإنجليزية (اختياري)',
        message: `سيتم توحيد قسم ${count} فحصاً إلى الأسماء الإنجليزية القياسية، مع الحفاظ التام على ${skipped} فحصاً مخصصاً.${samples ? '\n\nأمثلة:\n' + samples : ''}`,
        confirmText: `نعم، وحّد ${count} فحصاً`,
        type: 'info',
        onConfirm: async () => {
          setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
          setRunningCatalogTool('normalize');
          try {
            const applyRes = await apiRequest('/tests/normalize-sections', 'POST', { dryRun: false });
            toast.success(`تم توحيد ${Number(applyRes?.normalizedCategories || 0)} فحصاً بنجاح وحفظ نسخة أمان الإعدادات.`);
            await catalogCache.invalidate();
            await loadCatalog(false, true);
          } catch (err: any) {
            toast.error(err?.message || 'تعذر توحيد أسماء الأقسام');
          } finally {
            setRunningCatalogTool(null);
          }
        },
      });
    } catch (err: any) {
      toast.error(err?.message || 'تعذر معاينة توحيد الأقسام');
    } finally {
      setRunningCatalogTool(null);
    }
  };

  const handleOptInRefreshRanges = async () => {
    setRunningCatalogTool('ranges');
    try {
      const previewRes = await apiRequest('/tests/refresh-ranges', 'POST', { dryRun: true });
      const count = Number(previewRes?.updatedTestsCount || 0);
      const skipped = Number(previewRes?.skippedLockedCount || 0);
      if (count === 0) {
        toast.info(`جميع المعدلات الطبيعية غير المعدّلة محدثة مسبقاً (تمت حماية ${skipped} فحصاً معدّلاً من قبلك).`);
        return;
      }
      const samples = Array.isArray(previewRes?.preview)
        ? previewRes.preview
            .slice(0, 5)
            .map((item: any) => `• ${item.name} (${item.code || item.testId})`)
            .join('\n')
        : '';
      setConfirmDialog({
        isOpen: true,
        title: 'تحديث المعدلات الطبيعية الافتراضية (اختياري)',
        message: `سيتم تحديث المعدلات الافتراضية لـ ${count} فحصاً غير معدّل يدوياً، مع الحفاظ الكامل على ${skipped} فحصاً مخصصاً من قبلك والأسعار الحالية.${samples ? '\n\nأمثلة:\n' + samples : ''}`,
        confirmText: `نعم، حدّث ${count} فحصاً`,
        type: 'warning',
        onConfirm: async () => {
          setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
          setRunningCatalogTool('ranges');
          try {
            const applyRes = await apiRequest('/tests/refresh-ranges', 'POST', { dryRun: false });
            toast.success(`تم تحديث المعدلات الافتراضية لـ ${Number(applyRes?.updatedTestsCount || 0)} فحصاً بنجاح.`);
            await catalogCache.invalidate();
            await loadCatalog(false, true);
          } catch (err: any) {
            toast.error(err?.message || 'تعذر تحديث المعدلات الطبيعية');
          } finally {
            setRunningCatalogTool(null);
          }
        },
      });
    } catch (err: any) {
      toast.error(err?.message || 'تعذر معاينة تحديث المعدلات الطبيعية');
    } finally {
      setRunningCatalogTool(null);
    }
  };

  return (
    <div
      dir="rtl"
      style={{
        height: embedded ? 'auto' : '100%',
        minHeight: embedded ? '640px' : 0,
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: embedded ? 'transparent' : 'var(--bg-primary)',
        overflow: embedded ? 'visible' : 'hidden',
      }}
    >
      {/* Top Header Bar */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: embedded ? '0 0 10px 0' : '10px 16px 8px 16px',
          backgroundColor: embedded ? 'transparent' : 'var(--bg-primary)',
          flexShrink: 0,
          flexWrap: 'wrap',
          gap: '10px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              width: '36px',
              height: '36px',
              borderRadius: '10px',
              backgroundColor: 'rgba(15, 118, 110, 0.14)',
              color: '#0f766e',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Layers size={19} />
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: '16.5px', fontWeight: 900, color: 'var(--text-main)' }}>
              التحاليل والأسعار ({tests.length || 322})
            </h1>
            <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
              تعديل أسعار الفحوصات، المعدلات المرجعية والشرائح، وتخصيص أنبوب السحب لكل فحص
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => {
              setShowCalculatedView((prev) => {
                const next = !prev;
                if (next) setShowToolsPanel(false);
                return next;
              });
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '7px 13px',
              borderRadius: '8px',
              border: showCalculatedView ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
              backgroundColor: showCalculatedView ? 'rgba(15, 118, 110, 0.12)' : 'var(--bg-card)',
              color: showCalculatedView ? '#0f766e' : 'var(--text-main)',
              fontSize: '12.5px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            <Calculator size={14} />
            <span>الفحوصات الحاسبية</span>
            {calculatedTestsCount > 0 && (
              <span
                dir="ltr"
                style={{
                  padding: '1px 6px',
                  borderRadius: '999px',
                  backgroundColor: showCalculatedView ? '#0f766e' : 'rgba(15, 118, 110, 0.12)',
                  color: showCalculatedView ? '#ffffff' : '#0f766e',
                  fontSize: '11px',
                  fontWeight: 900,
                }}
              >
                {calculatedTestsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setShowToolsPanel((prev) => {
                const next = !prev;
                if (next) setShowCalculatedView(false);
                return next;
              });
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '7px 13px',
              borderRadius: '8px',
              border: showToolsPanel ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
              backgroundColor: showToolsPanel ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-card)',
              color: showToolsPanel ? '#0f766e' : 'var(--text-main)',
              fontSize: '12.5px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            <Wrench size={14} />
            <span>أدوات تحديث الدليل</span>
          </button>

          <button
            type="button"
            onClick={() => setShowCustomFormPackModal(true)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '7px 13px',
              borderRadius: '8px',
              border: '1px solid rgba(15, 118, 110, 0.42)',
              backgroundColor: 'rgba(15, 118, 110, 0.08)',
              color: '#0f766e',
              fontSize: '12.5px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            <FileJson size={14} />
            <span>فحوصات JSON مخصصة</span>
            {customSimpleFormsCount > 0 && (
              <span
                dir="ltr"
                style={{
                  padding: '1px 6px',
                  borderRadius: '999px',
                  backgroundColor: '#0f766e',
                  color: '#ffffff',
                  fontSize: '11px',
                  fontWeight: 900,
                }}
              >
                {customSimpleFormsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              resetAddTestForm();
              setShowAddTestModal(true);
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '7px',
              padding: '7px 16px',
              backgroundColor: '#0284c7',
              color: '#ffffff',
              border: 'none',
              borderRadius: '8px',
              fontSize: '13px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            <Plus size={16} />
            <span>إضافة تحليل جديد</span>
          </button>
        </div>
      </header>

      {/* Collapsible Opt-In Catalog Maintenance Tools */}
      {showToolsPanel && (
        <div
          style={{
            margin: embedded ? '0 0 10px 0' : '0 16px 8px 16px',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '10px',
            padding: '12px 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '10px',
            flexShrink: 0,
          }}
        >
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600 }}>
            <b style={{ color: 'var(--text-main)' }}>أدوات تحديث الدليل الاختيارية:</b> لا يغيّر التحديث التلقائي أي قسم أو معدل طبيعي معدّل يدوياً — يمكنك المعاينة والتطبيق هنا.
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              disabled={runningCatalogTool !== null}
              onClick={handleOptInNormalizeSections}
              style={{
                padding: '7px 12px',
                borderRadius: '8px',
                border: '1px solid rgba(15, 118, 110, 0.35)',
                backgroundColor: 'rgba(15, 118, 110, 0.08)',
                color: '#0f766e',
                fontSize: '12px',
                fontWeight: 800,
                cursor: runningCatalogTool ? 'wait' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <Layers size={13} />
              <span>{runningCatalogTool === 'normalize' ? 'جاري المعاينة...' : 'توحيد أسماء الأقسام للإنجليزية (معاينة)'}</span>
            </button>
            <button
              type="button"
              disabled={runningCatalogTool !== null}
              onClick={handleOptInRefreshRanges}
              style={{
                padding: '7px 12px',
                borderRadius: '8px',
                border: '1px solid rgba(2, 132, 199, 0.35)',
                backgroundColor: 'rgba(2, 132, 199, 0.08)',
                color: '#0284c7',
                fontSize: '12px',
                fontWeight: 800,
                cursor: runningCatalogTool ? 'wait' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <RefreshCw size={13} />
              <span>{runningCatalogTool === 'ranges' ? 'جاري المعاينة...' : 'تحديث المعدلات الافتراضية (غير المعدّلة فقط)'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Catalog Workspace Card (or Full Calculated Tests View) */}
      <div
        style={{
          flex: 1,
          padding: embedded ? '0' : '4px 16px 14px 16px',
          display: 'flex',
          flexDirection: 'column',
          overflow: embedded ? 'visible' : 'hidden',
          minHeight: 0,
        }}
      >
        {showCalculatedView ? (
          <CalculatedTestsPanel
            tests={tests}
            currency={currency}
            embedded={embedded}
            onClose={() => setShowCalculatedView(false)}
            onOpenRanges={handleOpenRangesModal}
            onLocateInCatalog={(test) => {
              const query = String(test?.code || test?.name || '').trim();
              setShowCalculatedView(false);
              setCatalogCategory('ALL');
              setCatalogSearch(query);
              setDebouncedCatalogSearch(query);
              setCatalogPage(1);
            }}
          />
        ) : (
        <div
          style={{
            flex: 1,
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '12px',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            boxShadow: 'var(--shadow-card)',
            minHeight: embedded ? '560px' : 0,
          }}
        >
          {/* Filter & Search Bar */}
          <div
            style={{
              padding: '12px 16px',
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', overflowX: 'auto', maxWidth: 'calc(100% - 300px)', scrollbarWidth: 'thin' }}>
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setCatalogCategory(cat);
                    setCatalogPage(1);
                  }}
                  style={{
                    padding: '5px 12px',
                    borderRadius: '999px',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    border: catalogCategory === cat ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
                    backgroundColor: catalogCategory === cat ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                    color: catalogCategory === cat ? '#0f766e' : 'var(--text-muted)',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {cat === 'ALL' ? 'كل التخصصات' : cat}
                </button>
              ))}
            </div>

            <div style={{ position: 'relative', width: '280px', flexShrink: 0 }}>
              <Search
                size={15}
                color="var(--text-muted)"
                style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
              />
              <input
                type="text"
                value={catalogSearch}
                onChange={(e) => setCatalogSearch(e.target.value)}
                placeholder="ابحث باسم التحليل أو الكود..."
                style={{
                  width: '100%',
                  height: '36px',
                  padding: '0 12px 0 32px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontSize: '13px',
                  fontWeight: 600,
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
            </div>
          </div>

          {/* Scrollable Catalog Table */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '0 14px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)', fontSize: '12px' }}>
                  <th style={{ textAlign: 'right', padding: '10px 8px', fontWeight: 700 }}>الكود</th>
                  <th style={{ textAlign: 'right', padding: '10px 8px', fontWeight: 700 }}>اسم التحليل</th>
                  <th style={{ textAlign: 'right', padding: '10px 8px', fontWeight: 700 }}>القسم</th>
                  <th style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 700 }}>الأنبوب</th>
                  <th style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 700 }}>الوحدة</th>
                  <th style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 700 }}>المعدل الطبيعي</th>
                  <th style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 700 }}>السعر ({currency})</th>
                  <th style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 700, width: '180px' }}>تعديل سريع</th>
                </tr>
              </thead>
              <tbody>
                {loadingCatalog ? (
                  <tr>
                    <td colSpan={8} style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
                      جاري تحميل دليل التحاليل...
                    </td>
                  </tr>
                ) : paginatedTests.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)', fontWeight: 700 }}>
                      لا توجد تحاليل مطابقة للبحث الحالي
                    </td>
                  </tr>
                ) : (
                  paginatedTests.map((t) => {
                    const isEditing = editingTestId === t.id;
                    const hasMultiRanges = Array.isArray(t.referenceRanges) && t.referenceRanges.length > 1;
                    const hasMfRanges = !hasMultiRanges && (t.normalMaleLow != null || t.normalFemaleLow != null);
                    return (
                      <tr key={t.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <td style={{ padding: '9px 8px', fontWeight: 900, color: '#0f766e' }}>{t.code}</td>
                        <td style={{ padding: '9px 8px', fontWeight: 800, color: 'var(--text-main)' }}>
                          {isEditing ? (
                            <input
                              type="text"
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              placeholder="اسم التحليل..."
                              style={{
                                width: '100%',
                                minWidth: '130px',
                                height: '30px',
                                padding: '0 8px',
                                borderRadius: '6px',
                                border: '1.5px solid #0f766e',
                                fontSize: '13px',
                                fontWeight: 800,
                                color: 'var(--text-main)',
                                backgroundColor: 'var(--bg-input)',
                              }}
                            />
                          ) : (
                            formatTestDisplayName(t.name, t.code)
                          )}
                        </td>
                        <td style={{ padding: '9px 8px', color: 'var(--text-muted)', fontWeight: 600 }}>
                          {isEditing ? (
                            <select
                              value={editCategory}
                              onChange={(e) => setEditCategory(e.target.value)}
                              aria-label="تغيير قسم الفحص"
                              dir="ltr"
                              style={{
                                width: '100%',
                                minWidth: '175px',
                                height: '30px',
                                padding: '0 6px',
                                borderRadius: '6px',
                                border: '1.5px solid #0f766e',
                                fontSize: '12px',
                                fontWeight: 700,
                                color: 'var(--text-main)',
                                backgroundColor: 'var(--bg-input)',
                              }}
                            >
                              {availableCategoryOptions.map((catOpt) => (
                                <option key={catOpt} value={catOpt}>
                                  {catOpt}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span dir="auto" style={{ unicodeBidi: 'isolate' }}>
                              {t.category || 'General'}
                            </span>
                          )}
                        </td>
                        <td style={{ padding: '9px 8px', textAlign: 'center' }}>
                          {isEditing ? (
                            <select
                              value={editTubeType}
                              onChange={(e) => setEditTubeType(e.target.value)}
                              aria-label="تخصيص نوع الأنبوب"
                              style={{
                                minWidth: '140px',
                                height: '36px',
                                padding: '0 8px',
                                borderRadius: '6px',
                                border: '1.5px solid #7c3aed',
                                fontSize: '12px',
                                fontWeight: 700,
                                lineHeight: '1.35',
                                color: 'var(--text-main)',
                                backgroundColor: 'var(--bg-input)',
                              }}
                            >
                              <option value="">تلقائي (حسب الفحص)</option>
                              {TUBE_TYPE_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.labelAr}
                                </option>
                              ))}
                            </select>
                          ) : (
                            (() => {
                              const spec = classifyTestToTubeSpec(
                                {
                                  testId: t.id,
                                  code: t.code,
                                  name: t.name,
                                  category: t.category,
                                  sampleType: t.sampleType,
                                  tubeType: t.tubeType,
                                  categoryUserEdited: Boolean(t.categoryUserEdited),
                                },
                                resolveTubeClassificationOptionsFromSettings(labProfile)
                              );
                              return (
                                <span
                                  title={t.tubeType ? `مخصص يدوياً: ${spec.definition.labelAr}` : `تلقائي: ${spec.definition.labelAr}`}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    padding: '2px 8px',
                                    borderRadius: '999px',
                                    fontSize: '11px',
                                    fontWeight: 800,
                                    backgroundColor: spec.definition.bgTint,
                                    color: spec.definition.colorHex,
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  <span
                                    style={{
                                      width: '7px',
                                      height: '7px',
                                      borderRadius: '50%',
                                      backgroundColor: spec.definition.colorHex,
                                    }}
                                  />
                                  <span>{spec.definition.shortTagAr}</span>
                                </span>
                              );
                            })()
                          )}
                        </td>
                        <td style={{ padding: '9px 8px', textAlign: 'center' }} dir="ltr">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editUnit}
                              onChange={(e) => setEditUnit(e.target.value)}
                              style={{ width: '90px', height: '30px', textAlign: 'center', borderRadius: '6px', border: '1px solid var(--border-color)' }}
                            />
                          ) : (
                            t.unit || '-'
                          )}
                        </td>
                        <td style={{ padding: '9px 8px', textAlign: 'center' }}>
                          {isEditing ? (
                            <input
                              type="text"
                              value={editRefRange}
                              onChange={(e) => setEditRefRange(e.target.value)}
                              style={{ width: '160px', height: '30px', textAlign: 'center', borderRadius: '6px', border: '1px solid var(--border-color)' }}
                              dir="ltr"
                            />
                          ) : hasMultiRanges ? (
                            <button
                              type="button"
                              onClick={() => handleOpenRangesModal(t)}
                              title="انقر لتعديل شرائح المعدل الطبيعي (رجال / نساء / أطفال)"
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                padding: '3px 9px',
                                borderRadius: '999px',
                                border: '1px solid rgba(15, 118, 110, 0.35)',
                                backgroundColor: 'rgba(15, 118, 110, 0.08)',
                                color: '#0f766e',
                                fontSize: '11px',
                                fontWeight: 800,
                                cursor: 'pointer',
                              }}
                            >
                              <span>🎯 مخصص ({t.referenceRanges.length} فئات)</span>
                            </button>
                          ) : hasMfRanges ? (
                            <button
                              type="button"
                              onClick={() => handleOpenRangesModal(t)}
                              title="انقر لتعديل شرائح المعدل الطبيعي (رجال / نساء / أطفال)"
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                padding: '3px 9px',
                                borderRadius: '999px',
                                border: '1px solid rgba(15, 118, 110, 0.35)',
                                backgroundColor: 'rgba(15, 118, 110, 0.08)',
                                color: '#0f766e',
                                fontSize: '11px',
                                fontWeight: 800,
                                cursor: 'pointer',
                              }}
                            >
                              <span>🎯 رجال / نساء</span>
                            </button>
                          ) : (
                            <span style={{ fontSize: '12px', fontWeight: 600 }} dir="ltr">
                              {(() => {
                                const raw = String(t.referenceRange || t.refRangeText || t.normalRange || '').trim();
                                if (raw && raw.toLowerCase() !== 'normal') return raw;
                                if (t.refRangeLow != null && t.refRangeHigh != null) return `${t.refRangeLow} - ${t.refRangeHigh}`;
                                return '—';
                              })()}
                            </span>
                          )}
                        </td>
                        <td style={{ padding: '9px 8px', textAlign: 'center', fontWeight: 900 }}>
                          {isEditing ? (
                            <input
                              type="text"
                              lang="en"
                              dir="ltr"
                              value={editPrice}
                              onChange={(e) => setEditPrice(toEnglishDigits(e.target.value))}
                              style={{ width: '100px', height: '30px', textAlign: 'center', borderRadius: '6px', border: '1.5px solid #0f766e', fontWeight: 800 }}
                            />
                          ) : (
                            `${Number(t.price || 0).toLocaleString('en-US')} ${currency}`
                          )}
                        </td>
                        <td style={{ padding: '9px 8px', textAlign: 'center' }}>
                          {isEditing ? (
                            <div style={{ display: 'inline-flex', gap: '6px' }}>
                              <button
                                type="button"
                                onClick={() => handleSaveEditTest(t)}
                                style={{ padding: '4px 10px', borderRadius: '6px', border: 'none', background: '#0f766e', color: '#fff', fontWeight: 800, cursor: 'pointer' }}
                              >
                                حفظ
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingTestId(null)}
                                style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--bg-input)', cursor: 'pointer' }}
                              >
                                ✕
                              </button>
                            </div>
                          ) : (
                            <div style={{ display: 'inline-flex', gap: '5px', alignItems: 'center', justifyContent: 'center' }}>
                              <button
                                type="button"
                                onClick={() => handleOpenRangesModal(t)}
                                title="تخصيص المعدلات الطبيعية (رجال / نساء / أطفال)"
                                style={{
                                  padding: '4px 8px',
                                  borderRadius: '6px',
                                  border: '1px solid rgba(15, 118, 110, 0.35)',
                                  backgroundColor: 'rgba(15, 118, 110, 0.08)',
                                  color: '#0f766e',
                                  fontSize: '11.5px',
                                  fontWeight: 800,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '3px',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                <span>🎯 النسب</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleStartEditTest(t)}
                                style={{
                                  padding: '4px 9px',
                                  borderRadius: '6px',
                                  border: '1px solid var(--border-color)',
                                  backgroundColor: 'var(--bg-input)',
                                  color: 'var(--text-main)',
                                  fontSize: '11.5px',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                تعديل
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteTest(t)}
                                disabled={deletingTestId === t.id}
                                title="حذف هذا التحليل من الكتالوج"
                                style={{
                                  padding: '4px 7px',
                                  borderRadius: '6px',
                                  border: '1px solid rgba(220, 38, 38, 0.35)',
                                  backgroundColor: 'rgba(220, 38, 38, 0.08)',
                                  color: '#dc2626',
                                  fontSize: '11.5px',
                                  fontWeight: 700,
                                  cursor: deletingTestId === t.id ? 'not-allowed' : 'pointer',
                                  whiteSpace: 'nowrap',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  opacity: deletingTestId === t.id ? 0.5 : 1,
                                }}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer Bar (50 tests per page to keep DOM lightweight) */}
          {!loadingCatalog && filteredTests.length > 0 && (
            <div
              style={{
                padding: '10px 16px',
                borderTop: '1px solid var(--border-subtle)',
                backgroundColor: 'var(--bg-surface)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                flexShrink: 0,
                fontSize: '12.5px',
                fontWeight: 700,
              }}
            >
              <div style={{ color: 'var(--text-muted)' }}>
                عرض{' '}
                <b style={{ color: 'var(--text-main)' }}>
                  {(safeCatalogPage - 1) * CATALOG_PAGE_SIZE + 1}
                </b>
                {' – '}
                <b style={{ color: 'var(--text-main)' }}>
                  {Math.min(safeCatalogPage * CATALOG_PAGE_SIZE, filteredTests.length)}
                </b>{' '}
                من أصل <b style={{ color: '#0f766e' }}>{filteredTests.length}</b> تحليل
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <button
                  type="button"
                  disabled={safeCatalogPage <= 1}
                  onClick={() => setCatalogPage(1)}
                  style={{
                    padding: '5px 10px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: safeCatalogPage <= 1 ? 'var(--text-muted)' : 'var(--text-main)',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: safeCatalogPage <= 1 ? 'not-allowed' : 'pointer',
                    opacity: safeCatalogPage <= 1 ? 0.5 : 1,
                  }}
                >
                  الأولى
                </button>
                <button
                  type="button"
                  disabled={safeCatalogPage <= 1}
                  onClick={() => setCatalogPage((p) => Math.max(1, p - 1))}
                  style={{
                    padding: '5px 12px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: safeCatalogPage <= 1 ? 'var(--text-muted)' : 'var(--text-main)',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: safeCatalogPage <= 1 ? 'not-allowed' : 'pointer',
                    opacity: safeCatalogPage <= 1 ? 0.5 : 1,
                  }}
                >
                  السابق
                </button>
                <span
                  style={{
                    padding: '5px 12px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(15, 118, 110, 0.1)',
                    color: '#0f766e',
                    fontSize: '12px',
                    fontWeight: 900,
                  }}
                >
                  صفحة {safeCatalogPage} من {totalCatalogPages}
                </span>
                <button
                  type="button"
                  disabled={safeCatalogPage >= totalCatalogPages}
                  onClick={() => setCatalogPage((p) => Math.min(totalCatalogPages, p + 1))}
                  style={{
                    padding: '5px 12px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: safeCatalogPage >= totalCatalogPages ? 'var(--text-muted)' : 'var(--text-main)',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: safeCatalogPage >= totalCatalogPages ? 'not-allowed' : 'pointer',
                    opacity: safeCatalogPage >= totalCatalogPages ? 0.5 : 1,
                  }}
                >
                  التالي
                </button>
                <button
                  type="button"
                  disabled={safeCatalogPage >= totalCatalogPages}
                  onClick={() => setCatalogPage(totalCatalogPages)}
                  style={{
                    padding: '5px 10px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: safeCatalogPage >= totalCatalogPages ? 'var(--text-muted)' : 'var(--text-main)',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: safeCatalogPage >= totalCatalogPages ? 'not-allowed' : 'pointer',
                    opacity: safeCatalogPage >= totalCatalogPages ? 0.5 : 1,
                  }}
                >
                  الأخيرة
                </button>
              </div>
            </div>
          )}
        </div>
        )}
      </div>

      {/* Add Test Modal */}
      {showAddTestModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 100,
            padding: '20px',
            backdropFilter: 'blur(3px)',
          }}
        >
          <form
            onSubmit={(e) => void handleAddNewTest(e, false)}
            style={{
              width: showNewRangesEditor ? '880px' : '460px',
              maxWidth: '95vw',
              maxHeight: '90vh',
              backgroundColor: 'var(--bg-card)',
              borderRadius: '14px',
              border: '1px solid var(--border-color)',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              overflowY: 'auto',
              boxShadow: '0 20px 45px rgba(0,0,0,0.3)',
              transition: 'width 0.2s ease',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900 }}>إضافة تحليل جديد للدليل</h3>
              <button
                type="button"
                onClick={() => {
                  setShowAddTestModal(false);
                  resetAddTestForm();
                }}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
              >
                <X size={18} />
              </button>
            </div>

            {addDuplicateConflict && (
              <div
                role="alert"
                style={{
                  padding: '11px 13px',
                  borderRadius: '10px',
                  backgroundColor: '#fef2f2',
                  border: '1.5px solid #ef4444',
                  color: '#991b1b',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                  <AlertTriangle size={18} color="#dc2626" style={{ flexShrink: 0, marginTop: '2px' }} />
                  <div style={{ flex: 1, fontSize: '12.5px', lineHeight: 1.55 }}>
                    <div style={{ fontWeight: 900, color: '#b91c1c' }}>
                      {addDuplicateConflict.conflictType === 'code'
                        ? 'تعارض في كود التحليل (Code)'
                        : addDuplicateConflict.conflictType === 'name'
                          ? 'تعارض في اسم التحليل (Name)'
                          : 'تعارض في الاسم والكود معاً'}
                    </div>
                    <div style={{ fontWeight: 700, marginTop: '2px' }}>{addDuplicateConflict.message}</div>
                    <div style={{ fontSize: '11.5px', color: '#7f1d1d', marginTop: '3px' }}>
                      يرجى تعديل{' '}
                      {addDuplicateConflict.conflictType === 'code'
                        ? 'الكود المختصر'
                        : addDuplicateConflict.conflictType === 'name'
                          ? 'الاسم العلمي'
                          : 'الاسم أو الكود'}{' '}
                      المُحدد باللون الأحمر أدناه، أو المتابعة بالضغط على «إضافة رغم التكرار».
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                  <button
                    type="button"
                    disabled={addingTest}
                    onClick={() => void handleAddNewTest(undefined, true)}
                    style={{
                      padding: '5px 12px',
                      borderRadius: '7px',
                      border: '1px solid #dc2626',
                      backgroundColor: '#ffffff',
                      color: '#b91c1c',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: addingTest ? 'wait' : 'pointer',
                    }}
                  >
                    {addingTest ? 'جاري الإضافة...' : 'إضافة رغم التكرار'}
                  </button>
                </div>
              </div>
            )}

            <div style={{ display: 'flex', gap: '10px' }}>
              <div style={{ width: '130px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>الكود المختصر</label>
                <input
                  type="text"
                  lang="en"
                  dir="ltr"
                  value={newCode}
                  onChange={(e) => {
                    setNewCode(toEnglishDigits(e.target.value));
                    if (addDuplicateConflict) setAddDuplicateConflict(null);
                  }}
                  placeholder="GLU"
                  style={{
                    width: '100%',
                    height: '36px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border:
                      addDuplicateConflict &&
                      (addDuplicateConflict.conflictType === 'code' || addDuplicateConflict.conflictType === 'both')
                        ? '2px solid #dc2626'
                        : '1px solid var(--border-color)',
                    backgroundColor:
                      addDuplicateConflict &&
                      (addDuplicateConflict.conflictType === 'code' || addDuplicateConflict.conflictType === 'both')
                        ? '#fef2f2'
                        : 'var(--bg-input)',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
              <div style={{ flex: 1 }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>الاسم العلمي</label>
                <input
                  type="text"
                  dir="ltr"
                  value={newName}
                  onChange={(e) => {
                    setNewName(e.target.value);
                    if (addDuplicateConflict) setAddDuplicateConflict(null);
                  }}
                  placeholder="Fasting Blood Sugar"
                  style={{
                    width: '100%',
                    height: '36px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border:
                      addDuplicateConflict &&
                      (addDuplicateConflict.conflictType === 'name' || addDuplicateConflict.conflictType === 'both')
                        ? '2px solid #dc2626'
                        : '1px solid var(--border-color)',
                    backgroundColor:
                      addDuplicateConflict &&
                      (addDuplicateConflict.conflictType === 'name' || addDuplicateConflict.conflictType === 'both')
                        ? '#fef2f2'
                        : 'var(--bg-input)',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>القسم / التخصص (Section)</label>
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                dir="ltr"
                style={{
                  width: '100%',
                  height: '36px',
                  padding: '0 10px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontWeight: 700,
                  boxSizing: 'border-box',
                }}
              >
                {availableCategoryOptions.map((catOpt) => (
                  <option key={catOpt} value={catOpt}>
                    {catOpt}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>
                نوع أنبوب السحب (اختياري — الباركود)
              </label>
              <select
                value={newTubeType}
                onChange={(e) => setNewTubeType(e.target.value)}
                aria-label="نوع أنبوب السحب للتحليل الجديد"
                style={{
                  width: '100%',
                  height: '40px',
                  padding: '0 10px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  lineHeight: '1.35',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  boxSizing: 'border-box',
                }}
              >
                <option value="">تلقائي (حسب تصنيف الفحص السريري)</option>
                {TUBE_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.labelAr}
                  </option>
                ))}
              </select>
            </div>
            <div style={{ display: 'flex', gap: '10px' }}>
              <div style={{ flex: 1 }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>السعر ({currency})</label>
                <input
                  type="text"
                  lang="en"
                  dir="ltr"
                  value={newPrice}
                  onChange={(e) => setNewPrice(toEnglishDigits(e.target.value))}
                  style={{ width: '100%', height: '36px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', boxSizing: 'border-box' }}
                />
              </div>
              <div style={{ flex: 1 }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>الوحدة</label>
                <input
                  type="text"
                  dir="ltr"
                  value={newUnit}
                  onChange={(e) => setNewUnit(e.target.value)}
                  style={{ width: '100%', height: '36px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', boxSizing: 'border-box' }}
                />
              </div>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>المعدل الطبيعي العام (Reference Range)</label>
              <input
                type="text"
                lang="en"
                dir="ltr"
                value={newRef}
                onChange={(e) => setNewRef(toEnglishDigits(e.target.value))}
                placeholder="70 - 110"
                style={{ width: '100%', height: '36px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', boxSizing: 'border-box' }}
              />
            </div>

            {/* Multi-tier ranges option */}
            <div style={{ padding: '10px 12px', borderRadius: '8px', border: '1px dashed var(--border-color)', background: 'var(--bg-input)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                <div>
                  <span style={{ fontSize: '12px', fontWeight: 800 }}>تخصيص المعدل الطبيعي (رجال / نساء / أطفال):</span>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    {newRanges.length > 0
                      ? `✓ تم تخصيص (${newRanges.length}) فئات مخصصة للنسب`
                      : 'يمكنك تركها عامة أو النقر لتحديد نسب دقيقة لكل فئة وعمر'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (newRanges.length === 0) {
                      setNewRanges([
                        {
                          id: `rr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                          label: 'General',
                          sex: 'any',
                          ageMin: 0,
                          ageMax: null,
                          ageUnit: 'years',
                          low: null,
                          high: null,
                          text: toEnglishDigits(newRef).trim() || null,
                          unit: newUnit.trim() || null,
                          isUserEdited: true,
                          sortOrder: 0,
                        },
                      ]);
                    }
                    setShowNewRangesEditor(!showNewRangesEditor);
                  }}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '6px',
                    border: '1px solid #0f766e',
                    background: showNewRangesEditor ? '#0f766e' : 'rgba(15, 118, 110, 0.1)',
                    color: showNewRangesEditor ? '#fff' : '#0f766e',
                    fontSize: '11.5px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  {showNewRangesEditor ? 'إخفاء المحرر المتقدم ▲' : '🎯 تخصيص الشرائح والأعمار ▼'}
                </button>
              </div>

              {showNewRangesEditor && (
                <div style={{ marginTop: '12px', borderTop: '1px solid var(--border-color)', paddingTop: '10px' }}>
                  <ReferenceRangesEditor
                    testCode={newCode || undefined}
                    testName={newName || newCode || 'فحص جديد'}
                    unit={newUnit}
                    ranges={newRanges}
                    onChange={setNewRanges}
                    criticalLow={newCriticalLow}
                    criticalHigh={newCriticalHigh}
                    onCriticalChange={(low, high) => {
                      setNewCriticalLow(low);
                      setNewCriticalHigh(high);
                    }}
                  />
                </div>
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
              <button
                type="button"
                onClick={() => {
                  setShowAddTestModal(false);
                  resetAddTestForm();
                }}
                style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid var(--border-color)', cursor: 'pointer' }}
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={addingTest}
                style={{
                  padding: '8px 20px',
                  borderRadius: '8px',
                  border: 'none',
                  background: '#0f766e',
                  color: '#fff',
                  fontWeight: 800,
                  cursor: addingTest ? 'wait' : 'pointer',
                  opacity: addingTest ? 0.7 : 1,
                }}
              >
                {addingTest ? 'جاري الحفظ...' : 'حفظ التحليل'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Multi-Tier Reference Ranges Editor Modal for Existing Tests */}
      {rangesModalTest && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '20px',
            backdropFilter: 'blur(4px)',
          }}
        >
          <div
            style={{
              width: '920px',
              maxWidth: '95vw',
              maxHeight: '90vh',
              backgroundColor: 'var(--bg-card)',
              borderRadius: '16px',
              border: '1px solid var(--border-color)',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 20px 50px rgba(0,0,0,0.35)',
              overflow: 'hidden',
            }}
          >
            {/* Modal Header */}
            <div
              style={{
                padding: '16px 20px',
                borderBottom: '1px solid var(--border-color)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                background: 'var(--bg-surface)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div
                  style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: '10px',
                    backgroundColor: 'rgba(15, 118, 110, 0.12)',
                    color: '#0f766e',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 900,
                    fontSize: '18px',
                  }}
                >
                  🎯
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 900 }}>
                    تخصيص المعدلات الطبيعية والشرائح (رجال / نساء / أطفال)
                  </h3>
                  <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                    الفحص: <b style={{ color: 'var(--text-main)' }}>{formatTestDisplayName(rangesModalTest.name, rangesModalTest.code)}</b> ({rangesModalTest.code || 'بدون كود'}) — الوحدة:{' '}
                    <b style={{ color: 'var(--text-main)' }} dir="ltr">{rangesModalTest.unit || 'بدون وحدة'}</b>
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setRangesModalTest(null);
                  if (returnToPath) {
                    const dest = returnToPath;
                    setReturnToPath(null);
                    router.push(dest);
                  }
                }}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  padding: '6px',
                  borderRadius: '6px',
                }}
              >
                <X size={20} />
              </button>
            </div>

            {/* Modal Body: Scrollable ReferenceRangesEditor */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px' }}>
              {(() => {
                const specializedGuidance = detectSpecializedRangeGuidance(rangesModalTest);
                if (!specializedGuidance) return null;
                const isAlreadyCustomized =
                  specializedGuidance.formKey
                    ? hasSpecializedRangeCustomization(labProfile, specializedGuidance.formKey)
                    : false;
                return (
                  <div
                    dir="rtl"
                    style={{
                      marginBottom: '14px',
                      padding: '12px 14px',
                      borderRadius: '10px',
                      border: '1px solid rgba(245, 158, 11, 0.45)',
                      background: 'rgba(245, 158, 11, 0.1)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '12px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', flex: '1 1 360px' }}>
                      <AlertTriangle size={18} color="#d97706" style={{ flexShrink: 0, marginTop: '2px' }} />
                      <div style={{ fontSize: '12.5px', lineHeight: 1.6, color: 'var(--text-main)' }}>
                        <div style={{ fontWeight: 900, color: '#b45309', marginBottom: '2px' }}>
                          تنبيه: فحص {specializedGuidance.titleAr} يستخدم نموذج طباعة متخصص
                        </div>
                        {specializedGuidance.kind === 'CBC' ? (
                          <div>
                            يتم التحكم بالنورملات التي تظهر في الطباعة لهذا الفحص من داخل نافذة إدخال نتائج{' '}
                            <b dir="ltr">CBC</b> عبر زر <b>«تخصيص النورملات»</b> (جدول الشرائح العمرية والجنسية).
                          </div>
                        ) : (
                          <div>
                            يمكنك التحكم المباشر والكامل بكل النورملات التي تظهر في التقرير المطبوع (مثل{' '}
                            <b dir="ltr">CBC</b>) عبر زر <b>«تخصيص النورملات»</b> داخل نافذة الفحص أو مباشرة من الزر المقابل.
                            {specializedGuidance.supportsCatalogFallback && (
                              <span style={{ display: 'block', marginTop: '3px', color: 'var(--text-muted)', fontSize: '11.5px' }}>
                                {isAlreadyCustomized
                                  ? '✓ يوجد حالياً تخصيص محفوظ داخل نافذة «تخصيص النورملات» وهو المعتمد في الطباعة (يتقدم على شرائح الدليل أدناه).'
                                  : '💡 ملاحظة: أي شرائح تقوم بحفظها هنا في الدليل ستظهر تلقائياً في الطباعة أيضاً ما لم تقم بتفعيل تخصيص منفصل من «تخصيص النورملات».'}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    {specializedGuidance.kind === 'CUSTOMIZABLE' && specializedGuidance.formKey && (
                      <button
                        type="button"
                        onClick={() => setSpecializedCustomizerKey(specializedGuidance.formKey!)}
                        style={{
                          padding: '8px 14px',
                          borderRadius: '8px',
                          border: '1px solid #d97706',
                          background: '#f59e0b',
                          color: '#ffffff',
                          fontWeight: 800,
                          fontSize: '12px',
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          boxShadow: '0 2px 6px rgba(217, 119, 6, 0.25)',
                        }}
                      >
                        <Wrench size={14} />
                        <span>
                          {isAlreadyCustomized
                            ? 'تعديل نورملات الطباعة المخصصة ✓'
                            : 'تخصيص نورملات الطباعة (مثل CBC)'}
                        </span>
                      </button>
                    )}
                  </div>
                );
              })()}
              <ReferenceRangesEditor
                testCode={rangesModalTest.code || undefined}
                testName={formatTestDisplayName(rangesModalTest.name, rangesModalTest.code) || rangesModalTest.code}
                unit={rangesModalTest.unit || ''}
                ranges={activeRanges}
                onChange={setActiveRanges}
                criticalLow={activeCriticalLow}
                criticalHigh={activeCriticalHigh}
                onCriticalChange={(low, high) => {
                  setActiveCriticalLow(low);
                  setActiveCriticalHigh(high);
                }}
              />
            </div>

            {/* Modal Footer */}
            <div
              style={{
                padding: '14px 20px',
                borderTop: '1px solid var(--border-color)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                background: 'var(--bg-surface)',
                gap: '12px',
              }}
            >
              <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                💡 يتم تطبيق هذه النسب تلقائياً في شاشة إدخال النتائج وتقارير الطباعة بحسب جنس وعمر كل مريض.
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => {
                    setRangesModalTest(null);
                    if (returnToPath) {
                      const dest = returnToPath;
                      setReturnToPath(null);
                      router.push(dest);
                    }
                  }}
                  style={{
                    padding: '8px 16px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    cursor: 'pointer',
                    fontWeight: 700,
                  }}
                >
                  {returnToPath ? 'العودة للنتائج' : 'إلغاء'}
                </button>
                <button
                  type="button"
                  onClick={handleSaveRangesModal}
                  disabled={savingRanges}
                  style={{
                    padding: '8px 24px',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: '#0f766e',
                    color: '#ffffff',
                    cursor: 'pointer',
                    fontWeight: 800,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  {savingRanges ? 'جاري الحفظ...' : 'حفظ المعدلات الطبيعية'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={confirmDialog.isOpen}
        title={confirmDialog.title}
        message={confirmDialog.message}
        confirmText={confirmDialog.confirmText}
        cancelText="إلغاء"
        type={confirmDialog.type || 'warning'}
        onConfirm={() => {
          void confirmDialog.onConfirm();
        }}
        onCancel={() => setConfirmDialog((prev) => ({ ...prev, isOpen: false }))}
      />

      {specializedCustomizerKey && (
        <SpecializedRangeCustomizerModal
          isOpen={Boolean(specializedCustomizerKey)}
          formKey={specializedCustomizerKey}
          onClose={() => setSpecializedCustomizerKey(null)}
        />
      )}

      {showCustomFormPackModal && (
        <CustomSimpleFormPackModal
          isOpen={showCustomFormPackModal}
          labProfile={labProfile}
          catalogTests={tests}
          onClose={() => setShowCustomFormPackModal(false)}
          onRefreshCatalogAndSettings={async (savedSettings) => {
            if (savedSettings) {
              applyServerSettingsSnapshot(savedSettings);
            }
            catalogCache.clear?.();
            await loadCatalog(true, true);
          }}
          onNotify={(type, msg, title) => {
            if (type === 'error') toast.error(msg, title);
            else if (type === 'warning') toast.warning(msg, title);
            else if (type === 'info') toast.info(msg, title);
            else toast.success(msg, title);
          }}
        />
      )}
    </div>
  );
}
