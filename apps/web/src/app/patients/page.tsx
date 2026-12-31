'use client';


import React, { useEffect, useState, useMemo, Suspense, useCallback, useRef } from 'react';
import nextDynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { apiRequest, getCurrentUser } from '../../lib/api';
import {
  confirmResultClear, reconcileResults, resultTag, resultWriteOptions, staleResultMessage,
} from '../../lib/resultSafety';
import { handleArabicAutoKeyDown } from '../../lib/arabicInputMapper';
import { useToast } from '../../components/Toast';
import { useLab } from '../../components/LabContext';
import ConfirmModal, { useConfirmDialog } from '../../components/common/ConfirmModal';
import {
  Search,
  Plus,
  User,
  Phone,
  Calendar,
  Printer,
  Receipt,
  ReceiptText,
  Barcode,
  Loader2,
  FileDown,
  Share2,
  FileText,
  CreditCard,
  Trash2,
  Edit3,
  CheckCircle2,
  AlertTriangle,
  X,
  Check,
  RefreshCw,
  FlaskConical,
  FolderOpen,
  History,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  Calculator,
  Stethoscope,
} from 'lucide-react';
import { toEnglishDigits, formatEnglishDate, formatClinicalAge, formatTestDisplayName } from '../../lib/formatters';
import {
  buildDoctorResultWhatsAppMessage,
  formatReferringDoctorLabel,
  getMissingTests,
  isPlaceholderMissing,
  isValidWhatsAppPhone,
  normalizeIraqiPhone,
} from '../../lib/orderHelpers';
import {
  peekLastSavedSampleId,
  consumeLastSavedSampleId,
  resolvePatientsLogSelectedSampleId,
} from '../../widgets/unified-workspace';
const PrintPreviewModal = nextDynamic(() => import('../../components/common/PrintPreviewModal'), { ssr: false });
const BarcodePrintModal = nextDynamic(
  () => import('../../features/barcode-labels').then((m) => m.BarcodePrintModal),
  { ssr: false }
);
import {
  shareReportToWhatsApp,
  autoSendReportViaWhatsAppWeb,
  downloadReportPdf,
} from '../../lib/shareReportToWhatsApp';
import { showGentleReagentAlerts } from '../../features/inventory-management';
import { printSamplePosReceipt } from '../../features/pos-receipt';
const AddSampleTestsModal = nextDynamic(
  () => import('../../features/add-sample-tests').then((m) => m.AddSampleTestsModal),
  { ssr: false }
);
const PatientArchivedVisitsSection = nextDynamic(
  () => import('../../components/patients/PatientArchivedVisitsSection'),
  { ssr: false }
);
const ReportAmendmentsHistoryModal = nextDynamic(
  () => import('../../components/common/ReportAmendmentsHistoryModal'),
  { ssr: false }
);
import type { ReportHistorySampleSummary } from '../../components/common/ReportAmendmentsHistoryModal';
import {
  isGueTest,
  isGseTest,
  isCbcTest,
  isSfaTest,
  isCultureTest,
  isBhcgTest,
  isAmhTest,
  detectSpecializedClinicalForm,
  SpecializedClinicalFormType,
} from '../../lib/testClassifier';
import {
  classifyResultRange,
  filterRangesForPatientDisplay,
  parseClinicalNumericValue,
  parseSampleClinicalContext,
  serializeSampleClinicalContext,
  computeAllDerivedTests,
  getFormulaMetadataForTest,
  hasAnyFormulaSupport,
  isFormulaCalculatedTest,
  isGenericReferenceRangeLabel,
  normalizeStandardRangeLabelToEnglish,
  normalizeStandardRangeLineToEnglish,
  type ComputedDerivedResult,
  type DerivedTestEntryInput,
  type SampleClinicalContext,
} from '@lab-manager/domain';
import QualitativeResultInput from '../../components/common/QualitativeResultInput';
import FormulaHelperPopover from '../../components/common/FormulaHelperPopover';
import ClinicalContextBar from '../../components/common/ClinicalContextBar';
import {
  encodeManualFlagOverride,
  evaluateQualitativeResult,
  getAntibodySubfields,
  getQualitativeOptionsForTest,
  getQualitativeTestKind,
  getQualitativeVisualTokens,
  getQualitativeVisualTokensForTest,
  isHybridQualitativeNumericTest,
  parseManualFlagOverride,
  type ManualFlagOverride,
} from '../../lib/qualitativeResultOptions';

const UrineFormModal = nextDynamic(() => import('../../components/UrineFormModal'), { ssr: false });
const GseModal = nextDynamic(() => import('../../components/workstations/GseModal'), { ssr: false });
const CbcModal = nextDynamic(() => import('../../components/workstations/CbcModal'), { ssr: false });
const SemenFormModal = nextDynamic(() => import('../../components/workstations/SemenFormModal'), { ssr: false });
const MicrobiologyModal = nextDynamic(() => import('../../components/workstations/MicrobiologyModal'), { ssr: false });
const BhcgFormModal = nextDynamic(() => import('../../components/workstations/BhcgFormModal'), { ssr: false });
const AmhFormModal = nextDynamic(() => import('../../components/workstations/AmhFormModal'), { ssr: false });
const ClinicalFormWorkstationModal = nextDynamic(() => import('../../components/workstations/ClinicalFormWorkstationModal'), { ssr: false });
const CustomSimpleFormEntryModal = nextDynamic(
  () => import('../../features/custom-simple-forms').then((m) => m.CustomSimpleFormEntryModal),
  { ssr: false }
);
import {
  hasAbnormalCustomSimpleFormResult,
  hasEffectiveCustomSimpleFormResult,
  parseCustomSimpleFormResult,
  resolveCustomSimpleFormForTest,
  summarizeCustomSimpleFormResult,
  type StoredCustomSimpleFormRecord,
} from '../../lib/customSimpleForms';

type PatientSpecialModalType = 'GUE' | 'GSE' | 'CBC' | 'SFA' | 'MICROBIOLOGY' | 'BHCG' | 'AMH' | SpecializedClinicalFormType;

interface FlattenedVisit {
  sampleId: string;
  sampleNumber: string;
  sampleStatus: string;
  collectionTime: string;
  finalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  paymentStatus: string;
  patient: any;
  tests: any[];
  rawSample: any;
}

function isSpecialFormTest(code: string, name: string): PatientSpecialModalType | null {
  const dummy = { code, name };
  if (isGueTest(dummy)) return 'GUE';
  if (isGseTest(dummy)) return 'GSE';
  if (isCbcTest(dummy)) return 'CBC';
  if (isSfaTest(dummy)) return 'SFA';
  if (isCultureTest(dummy)) return 'MICROBIOLOGY';
  if (isBhcgTest(dummy)) return 'BHCG';
  if (isAmhTest(dummy)) return 'AMH';
  return detectSpecializedClinicalForm(dummy);
}

function parseRefRangeBounds(refStr: string): { low?: number; high?: number } {
  if (!refStr) return {};
  const match = refStr.match(/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)/);
  if (match) {
    return { low: parseFloat(match[1]), high: parseFloat(match[2]) };
  }
  return {};
}

interface PatientsViewSnapshot {
  filter: 'ALL' | 'TODAY' | 'PENDING' | 'DEBT';
  samples: any[];
  totalSamples: number;
  totalPages: number;
  serverStats: { todayCount: number; pendingCount: number; debtTotal: number };
  selectedSampleId: string | null;
}

let _patientsViewSnapshot: PatientsViewSnapshot | null = null;

function UnifiedPatientsResultsView({ defaultFilter = 'ALL' }: { defaultFilter?: 'ALL' | 'TODAY' | 'PENDING' | 'DEBT' }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const toast = useToast();
  const { labProfile } = useLab();
  const { confirm, confirmModal } = useConfirmDialog();
  const isMountedRef = useRef(true);
  const loadSeqRef = useRef(0);
  const isInitialMountLoadRef = useRef(true);
  const userExplicitSelectionRef = useRef(false);
  const previousSnapshotTopIdRef = useRef<string | null>(
    _patientsViewSnapshot?.samples?.[0]?.id ? String(_patientsViewSnapshot.samples[0].id) : null
  );
  const patientListContainerRef = useRef<HTMLDivElement | null>(null);
  const hasInitialSnapshotRef = useRef(
    Boolean(_patientsViewSnapshot && _patientsViewSnapshot.filter === defaultFilter && _patientsViewSnapshot.samples.length > 0)
  );
  const currency = labProfile?.currency || 'د.ع';

  useEffect(() => {
    isMountedRef.current = true;
    try {
      router.prefetch('/');
    } catch {}
    return () => {
      isMountedRef.current = false;
    };
  }, [router]);

  const initialSnap =
    _patientsViewSnapshot && _patientsViewSnapshot.filter === defaultFilter ? _patientsViewSnapshot : null;

  const [samples, setSamples] = useState<any[]>(() => initialSnap?.samples ?? []);
  const [loading, setLoading] = useState<boolean>(() => !initialSnap || initialSnap.samples.length === 0);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<'ALL' | 'TODAY' | 'PENDING' | 'DEBT'>(defaultFilter);
  const [mobileView, setMobileView] = useState<'LIST' | 'DETAIL'>('LIST');

  const [selectedSampleId, setSelectedSampleId] = useState<string | null>(() => {
    const pendingSavedId = peekLastSavedSampleId();
    if (pendingSavedId) return pendingSavedId;
    return initialSnap?.samples?.[0]?.id ?? initialSnap?.selectedSampleId ?? null;
  });
  const [editedResults, setEditedResults] = useState<Record<string, string>>({});
  const resultBase = useRef<FlattenedVisit | null>(null);
  const dirtyResults = useRef(new Set<string>());
  const dirtyContext = useRef(false);
  const editSequence = useRef(0);
  const [conflicts, setConflicts] = useState<string[]>([]);
  const [reviewTick, setReviewTick] = useState(0);
  const amendmentBase = useRef<any>(null);
  const [sampleClinicalContext, setSampleClinicalContext] = useState<SampleClinicalContext | null>(null);
  const [manualFlagOverrides, setManualFlagOverrides] = useState<Record<string, ManualFlagOverride>>({});
  const [derivedOverrides, setDerivedOverrides] = useState<Record<string, boolean>>({});
  const [derivedCalcMeta, setDerivedCalcMeta] = useState<Record<string, ComputedDerivedResult>>({});
  const [openPatientsFormulaCalcKey, setOpenPatientsFormulaCalcKey] = useState<string | null>(null);
  const [patientsFormulaInputs, setPatientsFormulaInputs] = useState<Record<string, Record<string, string>>>({});
  const [savingResults, setSavingResults] = useState(false);
  const [selectedPrintTestsBySample, setSelectedPrintTestsBySample] = useState<Record<string, Record<string, boolean>>>({});
  const [waFormat, setWaFormat] = useState<'image' | 'pdf'>('image');
  const [sendingDoctorWa, setSendingDoctorWa] = useState(false);
  const sendingDoctorWaRef = useRef(false);
  const [barcodeModalSampleId, setBarcodeModalSampleId] = useState<string | null>(null);
  const [printingPosReceiptId, setPrintingPosReceiptId] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  // Payment Modal State
  const [showPayModal, setShowPayModal] = useState(false);
  const [payModalMode, setPayModalMode] = useState<'ADD_PAYMENT' | 'SET_PAID'>('ADD_PAYMENT');
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('نقداً');
  const [printPosAfterPay, setPrintPosAfterPay] = useState<boolean>(false);
  const [paying, setPaying] = useState(false);

  // Edit Patient Modal State
  const [showEditPatientModal, setShowEditPatientModal] = useState(false);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editGender, setEditGender] = useState('ذكر');
  const [editAgeYears, setEditAgeYears] = useState('');
  const [editDoctorName, setEditDoctorName] = useState('');
  const [editCompanyName, setEditCompanyName] = useState('');

  // Delete Confirm State
  const [deleteSampleId, setDeleteSampleId] = useState<string | null>(null);
  const [deletingTestKey, setDeletingTestKey] = useState<string | null>(null);

  // Server-side Pagination & Search State
  const [page, setPage] = useState<number>(1);
  const [totalSamples, setTotalSamples] = useState<number>(() => initialSnap?.totalSamples ?? 0);
  const [totalPages, setTotalPages] = useState<number>(() => initialSnap?.totalPages ?? 1);
  const [serverStats, setServerStats] = useState<{ todayCount: number; pendingCount: number; debtTotal: number }>(() =>
    initialSnap?.serverStats ?? {
      todayCount: 0,
      pendingCount: 0,
      debtTotal: 0,
    }
  );
  const [debouncedQuery, setDebouncedQuery] = useState<string>('');
  const [activePatientVisits, setActivePatientVisits] = useState<FlattenedVisit[] | null>(null);
  const [historyTick, setHistoryTick] = useState<number>(0);

  // Print Preview Modal
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  // Specialized Form Modal
  const [specialModal, setSpecialModal] = useState<{
    type: PatientSpecialModalType;
    testId: string;
    testCode?: string;
    testName?: string;
  } | null>(null);

  const [customSimpleModal, setCustomSimpleModal] = useState<{
    testId: string;
    testName: string;
    formRecord: StoredCustomSimpleFormRecord | null;
  } | null>(null);

  // Patient Past Visits History Modal
  const [showPatientHistoryModal, setShowPatientHistoryModal] = useState(false);

  // Add Sample Tests Modal State
  const [showAddTestModal, setShowAddTestModal] = useState(false);

  // Formal Post-Print Amendment (Amend Report) Modal State
  const [amendModalOpen, setAmendModalOpen] = useState(false);
  const [amendReason, setAmendReason] = useState('');
  const [amendingReport, setAmendingReport] = useState(false);
  const [pendingAmendPayload, setPendingAmendPayload] = useState<any[] | null>(null);
  const [pendingAmendStatus, setPendingAmendStatus] = useState<string | undefined>(undefined);
  const [reportHistoryModal, setReportHistoryModal] = useState<{
    sample: ReportHistorySampleSummary;
    loading: boolean;
  } | null>(null);

  const mapSampleToVisit = useCallback((s: any): FlattenedVisit => {
    const finalAmt = Number(s.finalAmount ?? s.totalAmount ?? Math.max(0, (s.priceTotal || 0) - (s.discount || 0)));
    const paidAmt = Number(s.paidAmount ?? finalAmt);
    const remAmt = Math.max(0, Number(s.remainingAmount ?? finalAmt - paidAmt));
    return {
      sampleId: s.id,
      sampleNumber: s.sampleNumber || s.id.slice(-4),
      sampleStatus: s.status || 'PENDING',
      collectionTime: s.collectionTime || s.createdAt || new Date().toISOString(),
      finalAmount: finalAmt,
      paidAmount: paidAmt,
      remainingAmount: remAmt,
      paymentStatus: remAmt > 0 ? 'UNPAID' : 'PAID',
      patient: s.patient || { id: s.patientId, name: 'مريض غير مسمى', gender: 'ذكر', ageYears: 0, phone: '' },
      tests: Array.isArray(s.tests) ? s.tests : [],
      rawSample: s,
    };
  }, []);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed === debouncedQuery) return;
    const timer = setTimeout(() => {
      setDebouncedQuery(trimmed);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery, debouncedQuery]);

  const loadData = useCallback(async (silent?: unknown) => {
    const isSilent = silent === true;
    const seq = ++loadSeqRef.current;
    if (!isSilent) setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: '50',
        includeDeltaCheck: 'false',
      });
      if (activeFilter === 'TODAY') params.set('dateFilter', 'TODAY');
      else if (activeFilter === 'PENDING') params.set('activePendingOnly', 'true');
      else if (activeFilter === 'DEBT') params.set('unpaidOnly', 'true');
      if (debouncedQuery) params.set('query', debouncedQuery);

      const data = await apiRequest(`/samples?${params.toString()}`, 'GET', undefined, { forceRevalidate: true, signal: new AbortController().signal });
      if (!isMountedRef.current || seq !== loadSeqRef.current) return;
      if (data === null || data === undefined || (!Array.isArray(data) && !Array.isArray(data?.samples))) {
        throw new Error('استجابة غير صالحة من الخادم أثناء تحميل سجل المرضى');
      }
      let list: any[] = Array.isArray(data) ? data : data.samples;

      const qSampleId = searchParams?.get('sampleId') || searchParams?.get('sample');
      const qSampleNumber = searchParams?.get('sampleNumber');
      const pendingSavedSampleId = !qSampleId && !qSampleNumber ? consumeLastSavedSampleId() : null;
      let targetSelectId: string | null = null;

      if (qSampleId) {
        const found = list.find((s: any) => s.id === qSampleId || String(s.sampleNumber) === qSampleId);
        if (found) {
          targetSelectId = found.id;
        } else {
          const single = await apiRequest(`/samples/${encodeURIComponent(qSampleId)}`).catch(() => null);
          if (!isMountedRef.current || seq !== loadSeqRef.current) return;
          if (single?.id) {
            list = [single, ...list];
            targetSelectId = single.id;
          }
        }
      } else if (qSampleNumber) {
        const found = list.find((s: any) => String(s.sampleNumber) === qSampleNumber);
        if (found) {
          targetSelectId = found.id;
        } else {
          const searchRes = await apiRequest(`/samples?query=${encodeURIComponent(qSampleNumber)}&limit=5&page=1`).catch(() => null);
          if (!isMountedRef.current || seq !== loadSeqRef.current) return;
          const candidates = Array.isArray(searchRes) ? searchRes : (Array.isArray(searchRes?.samples) ? searchRes.samples : []);
          const exact = candidates.find((s: any) => String(s.sampleNumber) === qSampleNumber);
          if (exact?.id) {
            list = [exact, ...list];
            targetSelectId = exact.id;
          }
        }
      } else if (pendingSavedSampleId) {
        const found = list.find((s: any) => s.id === pendingSavedSampleId);
        if (found) {
          targetSelectId = found.id;
        } else {
          const single = await apiRequest(`/samples/${encodeURIComponent(pendingSavedSampleId)}`).catch(() => null);
          if (!isMountedRef.current || seq !== loadSeqRef.current) return;
          if (single?.id) {
            list = [single, ...list.filter((s: any) => s.id !== single.id)];
            targetSelectId = single.id;
          }
        }
      }

      if (!isMountedRef.current || seq !== loadSeqRef.current) return;
      const nextTotal = typeof data?.total === 'number' ? data.total : list.length;
      const nextTotalPages = typeof data?.totalPages === 'number' ? Math.max(1, data.totalPages) : 1;
      const nextStats = data?.stats
        ? {
            todayCount: Number(data.stats.todayCount || 0),
            pendingCount: Number(data.stats.pendingCount || 0),
            debtTotal: Number(data.stats.debtTotal || 0),
          }
        : null;

      // A background refresh can remove a completed sample from the pending filter.
      // Keep the current draft open until the user saves or switches visits.
      const editing = dirtyResults.current.size > 0 || dirtyContext.current;
      const draft = resultBase.current;
      if (isSilent && editing && draft) {
        targetSelectId = draft.sampleId;
        if (!list.some(s => s.id === draft.sampleId)) {
          const current = await apiRequest(`/samples/${encodeURIComponent(draft.sampleId)}`, 'GET', undefined,
            { forceRevalidate: true });
          if (!isMountedRef.current || seq !== loadSeqRef.current || resultBase.current !== draft) return;
          if (current?.id !== draft.sampleId) return;
          list = [current, ...list];
        }
      }
      setSamples(list);
      setTotalSamples(nextTotal);
      setTotalPages(nextTotalPages);
      if (nextStats) {
        setServerStats(nextStats);
      }

      const wasInitialMount = isInitialMountLoadRef.current;
      const prevSnapTopId = previousSnapshotTopIdRef.current;
      const sampleIds = list.map((s: any) => String(s.id));
      let resolvedSelectedId: string | null = null;
      setSelectedSampleId((prev) => {
        resolvedSelectedId = resolvePatientsLogSelectedSampleId({
          sampleIds,
          prevSelectedId: prev,
          explicitTargetId: targetSelectId,
          isInitialMountLoad: wasInitialMount,
          hasUserExplicitSelection: userExplicitSelectionRef.current || editing,
          page,
          hasSearchQuery: Boolean(debouncedQuery),
          previousSnapshotTopId: prevSnapTopId,
        });
        return resolvedSelectedId;
      });
      isInitialMountLoadRef.current = false;
      if (page === 1 && !debouncedQuery && list.length > 0) {
        previousSnapshotTopIdRef.current = String(list[0].id);
      }

      if (page === 1 && !debouncedQuery) {
        _patientsViewSnapshot = {
          filter: activeFilter,
          samples: list,
          totalSamples: nextTotal,
          totalPages: nextTotalPages,
          serverStats: nextStats ?? _patientsViewSnapshot?.serverStats ?? { todayCount: 0, pendingCount: 0, debtTotal: 0 },
          selectedSampleId: resolvedSelectedId ?? (list.length > 0 ? list[0].id : null),
        };
      }
      setHistoryTick((t) => t + 1);
    } catch (err: any) {
      if (!isSilent && isMountedRef.current && seq === loadSeqRef.current) {
        toast.error(err.message || 'تعذر تحميل سجل المرضى والنتائج');
      }
    } finally {
      if (!isSilent && isMountedRef.current) setLoading(false);
    }
  }, [page, activeFilter, debouncedQuery, searchParams, toast]);

  useEffect(() => {
    if (!selectedSampleId || !patientListContainerRef.current) return;
    try {
      const el = patientListContainerRef.current.querySelector(
        `[data-patient-card-sample-id="${CSS.escape(selectedSampleId)}"]`
      ) as HTMLElement | null;
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    } catch {}
  }, [selectedSampleId, samples.length]);

  useEffect(() => {
    if (hasInitialSnapshotRef.current) {
      hasInitialSnapshotRef.current = false;
      void loadData(true);
      return;
    }
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        loadData(true);
      }, 250);
    };
    window.addEventListener('labryo:sample', scheduleRefresh);
    window.addEventListener('labryo:patient', scheduleRefresh);
    window.addEventListener('labryo:result', scheduleRefresh);
    window.addEventListener('labryo:sync-reconnect', scheduleRefresh);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('labryo:sample', scheduleRefresh);
      window.removeEventListener('labryo:patient', scheduleRefresh);
      window.removeEventListener('labryo:result', scheduleRefresh);
      window.removeEventListener('labryo:sync-reconnect', scheduleRefresh);
    };
  }, [loadData]);

  const visits: FlattenedVisit[] = useMemo(() => {
    return samples.map(mapSampleToVisit);
  }, [samples, mapSampleToVisit]);

  const isCompletedStatus = (status: string) => ['COMPLETED', 'READY', 'DELIVERED'].includes(status);

  // Group visits count by patient (preferring server-computed visitCount when present)
  const patientVisitsMap = useMemo(() => {
    const map = new Map<string, number>();
    visits.forEach((v) => {
      const pId = v.patient?.id || v.rawSample?.patientId;
      const pName = (v.patient?.name || '').trim().toLowerCase();
      if (typeof v.patient?.visitCount === 'number' && pId) {
        map.set(pId, v.patient.visitCount);
      } else if (pId) {
        map.set(pId, (map.get(pId) || 0) + 1);
      }
      if (pName) map.set(`name:${pName}`, (map.get(`name:${pName}`) || 0) + 1);
    });
    return map;
  }, [visits]);

  const getPatientVisitCount = useCallback((pId?: string, pName?: string) => {
    if (pId && patientVisitsMap.has(pId)) return patientVisitsMap.get(pId)!;
    const cleanName = (pName || '').trim().toLowerCase();
    if (cleanName && patientVisitsMap.has(`name:${cleanName}`)) return patientVisitsMap.get(`name:${cleanName}`)!;
    return 1;
  }, [patientVisitsMap]);

  const stats = serverStats;

  const filteredVisits = visits;

  // Option (A): Group the right-side patient directory to show ONE card per unique patient
  // (displaying their latest visit + total visits badge; past visits remain switchable inside the detail card)
  const displayedVisits = useMemo(() => {
    const normalizeArabicName = (raw: string) =>
      String(raw || '')
        .trim()
        .replace(/[أإآء]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/ى/g, 'ي')
        .replace(/[\u064B-\u065F]/g, '')
        .replace(/\s+/g, ' ')
        .toLowerCase();
    const normalizePhoneDigits = (raw: string) => toEnglishDigits(raw).replace(/[^0-9]/g, '');

    const grouped: Array<FlattenedVisit & { _patientGroupKey: string; _groupSampleIds: string[]; _groupHasDebt: boolean; _groupVisitCount: number }> = [];
    const keyToIdx = new Map<string, number>();

    for (const v of visits) {
      const pid = String(v.patient?.id || v.rawSample?.patientId || '').trim();
      const normName = normalizeArabicName(v.patient?.name || '');
      const normPhone = normalizePhoneDigits(v.patient?.phone || '');
      // Prefer unified identity by normalizedName + phone (collapses legacy duplicate Patient rows too)
      const groupKey = normName
        ? (normPhone ? `np:${normName}|${normPhone}` : `n:${normName}`)
        : pid
          ? `id:${pid}`
          : `s:${v.sampleId}`;

      const existingIdx = keyToIdx.get(groupKey);
      if (existingIdx === undefined) {
        const baseCount = Math.max(
          1,
          Number(v.patient?.visitCount || getPatientVisitCount(pid, v.patient?.name) || 1)
        );
        keyToIdx.set(groupKey, grouped.length);
        grouped.push({
          ...v,
          _patientGroupKey: groupKey,
          _groupSampleIds: [v.sampleId],
          _groupHasDebt: v.remainingAmount > 0,
          _groupVisitCount: baseCount,
        });
      } else {
        const target = grouped[existingIdx];
        if (!target._groupSampleIds.includes(v.sampleId)) {
          target._groupSampleIds.push(v.sampleId);
        }
        if (v.remainingAmount > 0) {
          target._groupHasDebt = true;
        }
        target._groupVisitCount = Math.max(target._groupVisitCount, target._groupSampleIds.length);
      }
    }

    return grouped;
  }, [visits, getPatientVisitCount]);

  const activeVisit = useMemo(() => {
    const directMatch = visits.find((v) => v.sampleId === selectedSampleId);
    if (directMatch) return directMatch;
    if (activePatientVisits && selectedSampleId) {
      const historyMatch = activePatientVisits.find((v) => v.sampleId === selectedSampleId);
      if (historyMatch) return historyMatch;
    }
    return visits[0] || null;
  }, [visits, activePatientVisits, selectedSampleId]);

  // Historical visits may be summaries without a revision. Load a full, versioned
  // record before editing, without adding visits to the current filtered list.
  useEffect(() => {
    if (!activeVisit || activeVisit.rawSample.updatedAt !== undefined) return;
    const controller = new AbortController();
    const id = activeVisit.sampleId;
    apiRequest(`/samples/${encodeURIComponent(id)}`, 'GET', undefined, { forceRevalidate: true, signal: controller.signal })
      .then(sample => {
        if (controller.signal.aborted || !sample || sample.updatedAt === undefined || sample.id !== id) return;
        const visit = mapSampleToVisit(sample);
        setActivePatientVisits(prev => prev?.map(v => v.sampleId === id ? visit : v) ?? null);
      })
      .catch(() => { if (!controller.signal.aborted) toast.error('تعذر تحديث بيانات الزيارة السابقة'); });
    return () => controller.abort();
  }, [activeVisit?.sampleId, activeVisit?.rawSample.updatedAt, historyTick, mapSampleToVisit, toast]);

  const activePatientId = activeVisit?.patient?.id || activeVisit?.rawSample?.patientId || null;
  const activePatientKnownVisitCount = Number(
    activeVisit?.patient?.visitCount ?? activeVisit?.rawSample?.patientVisitCount ?? 0
  );

  const isActiveVisitLocked = Boolean(
    activeVisit &&
      (Boolean(labProfile?.lockReportsAfterPrint) ||
        Boolean(activeVisit.tests?.some((t: any) => t.isAutoImported))) &&
      (Number(activeVisit.rawSample?.printCount || 0) > 0 ||
        activeVisit.rawSample?.printedAt ||
        activeVisit.rawSample?.verifiedAt ||
        activeVisit.rawSample?.status === 'VERIFIED' ||
        activeVisit.rawSample?.status === 'DELIVERED')
  );
  const currentStaff = typeof window !== 'undefined' ? getCurrentUser() : null;
  const canOverridePostPrintLock =
    labProfile?.authMode !== 'MULTI_USER' ||
    currentStaff?.role === 'OWNER' ||
    currentStaff?.role === 'PATHOLOGIST';

  useEffect(() => {
    if (!activePatientId) {
      setActivePatientVisits(null);
      return;
    }
    // Skip redundant /patients/:id waterfall for single-visit patients unless the history modal is opened
    if (activePatientKnownVisitCount > 0 && activePatientKnownVisitCount <= 1 && !showPatientHistoryModal) {
      setActivePatientVisits(null);
      return;
    }
    let cancelled = false;
    apiRequest(`/patients/${encodeURIComponent(activePatientId)}`)
      .then((detail) => {
        if (cancelled) return;
        const patientSamples = Array.isArray(detail?.samples) ? detail.samples : [];
        const mapped = patientSamples
          .map((s: any) => mapSampleToVisit({ ...s, patient: s.patient || activeVisit?.patient }))
          .sort((a: FlattenedVisit, b: FlattenedVisit) => new Date(b.collectionTime).getTime() - new Date(a.collectionTime).getTime());
        setActivePatientVisits(mapped);
      })
      .catch(() => {
        if (!cancelled) setActivePatientVisits(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activePatientId, activePatientKnownVisitCount, showPatientHistoryModal, historyTick, mapSampleToVisit]);

  const currentPatientVisits = useMemo(() => {
    if (!activeVisit) return [];
    if (
      activePatientVisits &&
      activePatientVisits.length > 0 &&
      activePatientVisits.some((v) => (v.patient?.id || v.rawSample?.patientId) === activePatientId)
    ) {
      return activePatientVisits;
    }
    const pId = activeVisit.patient?.id || activeVisit.rawSample?.patientId;
    const pName = (activeVisit.patient?.name || '').trim().toLowerCase();
    return visits
      .filter((v) => {
        const vId = v.patient?.id || v.rawSample?.patientId;
        const vName = (v.patient?.name || '').trim().toLowerCase();
        return (pId && vId && pId === vId) || (pName && vName && pName === vName);
      })
      .sort((a, b) => new Date(b.collectionTime).getTime() - new Date(a.collectionTime).getTime());
  }, [activePatientVisits, activePatientId, visits, activeVisit]);

  const isTestSelectedForPrint = useCallback(
    (sampleId: string, testKey: string): boolean => {
      const sampleMap = selectedPrintTestsBySample[sampleId];
      if (!sampleMap || sampleMap[testKey] === undefined) return true; // Selected by default
      return Boolean(sampleMap[testKey]);
    },
    [selectedPrintTestsBySample]
  );

  const toggleTestForPrint = useCallback((sampleId: string, testKey: string) => {
    setSelectedPrintTestsBySample((prev) => {
      const currentMap = prev[sampleId] || {};
      const currentVal = currentMap[testKey] === undefined ? true : Boolean(currentMap[testKey]);
      return {
        ...prev,
        [sampleId]: {
          ...currentMap,
          [testKey]: !currentVal,
        },
      };
    });
  }, []);

  const toggleAllTestsForPrint = useCallback((visitTarget: FlattenedVisit, selectAll: boolean) => {
    setSelectedPrintTestsBySample((prev) => {
      const nextMap: Record<string, boolean> = {};
      (visitTarget.tests || []).forEach((st: any) => {
        const key = String(st.testId || st.id);
        nextMap[key] = selectAll;
      });
      return {
        ...prev,
        [visitTarget.sampleId]: nextMap,
      };
    });
  }, []);

  const getEffectiveValueForTest = useCallback(
    (visitTarget: FlattenedVisit | any, st: any): string => {
      const key = st.testId || st.id;
      const isCurrentActive = activeVisit && (visitTarget?.sampleId || visitTarget?.id) === activeVisit.sampleId;
      const raw =
        isCurrentActive && editedResults[key] !== undefined ? editedResults[key] : st.resultValue;
      const trimmed = raw != null ? String(raw).trim() : '';
      if (!trimmed) return '';
      if (parseCustomSimpleFormResult(trimmed) && !hasEffectiveCustomSimpleFormResult(trimmed)) {
        return '';
      }
      return trimmed;
    },
    [activeVisit, editedResults]
  );

  const resolvePrintableSelection = useCallback(
    (visitTarget: FlattenedVisit | any, respectCheckboxes = true) => {
      const visitId = visitTarget?.sampleId || visitTarget?.id;
      const visitTests = Array.isArray(visitTarget?.tests) ? visitTarget.tests : [];
      const selectedTests = respectCheckboxes
        ? visitTests.filter((st: any) => isTestSelectedForPrint(visitId, String(st.testId || st.id)))
        : visitTests;
      const completedSelected = selectedTests.filter(
        (st: any) => getEffectiveValueForTest(visitTarget, st) !== ''
      );
      const emptySelectedCount = selectedTests.length - completedSelected.length;
      const completedIds = completedSelected
        .map((st: any) => String(st.testId || st.id))
        .filter(Boolean);
      return {
        totalCount: visitTests.length,
        selectedCount: selectedTests.length,
        completedIds,
        emptySelectedCount,
      };
    },
    [isTestSelectedForPrint, getEffectiveValueForTest]
  );

  const buildPrintUrl = useCallback(
    (visitTarget: FlattenedVisit | any, overridePaperSize?: 'A4' | 'A5', explicitTestIds?: string[]) => {
      const visitId = visitTarget?.sampleId || visitTarget?.id;
      const visitTests = Array.isArray(visitTarget?.tests) ? visitTarget.tests : [];
      const allPriorHidden =
        visitTests.length > 0 && visitTests.every((t: any) => (t as any).includePrevious === false);
      const paperSize = overridePaperSize || labProfile?.paperSize || 'A4';
      const qs = new URLSearchParams({
        force: 'true',
        paperSize,
        _t: String(Date.now()),
      });
      if (allPriorHidden) {
        qs.set('hidePrevious', 'true');
      }
      if (Array.isArray(explicitTestIds) && explicitTestIds.length > 0) {
        qs.set('testIds', explicitTestIds.join(','));
      }
      return `/api/samples/${encodeURIComponent(visitId)}/print?${qs.toString()}`;
    },
    [labProfile?.paperSize]
  );

  const buildReceiptUrl = useCallback((visitTarget: FlattenedVisit | any, overridePaperSize?: 'A4' | 'A5') => {
    const visitId = visitTarget?.sampleId || visitTarget?.id;
    const paperSize = overridePaperSize || labProfile?.paperSize || 'A5';
    return `/api/samples/${encodeURIComponent(visitId)}/receipt?force=true&paperSize=${paperSize}&_t=${Date.now()}`;
  }, [labProfile?.paperSize]);

  const handlePrintReceipt = (visitTarget?: any) => {
    const target = visitTarget || activeVisit;
    if (!target) return;
    setPreviewUrl(buildReceiptUrl(target));
  };

  const handlePrintPosReceipt = async (visitTarget?: any) => {
    const target = visitTarget || activeVisit;
    const targetId = target?.sampleId || target?.id;
    if (!targetId || printingPosReceiptId) return;
    setPrintingPosReceiptId(String(targetId));
    try {
      const res = await printSamplePosReceipt({
        sampleId: String(targetId),
        labProfile,
      });
      if (res.success) {
        toast.success(`تم إرسال الفاتورة الحرارية (#${target.sampleNumber || targetId}) للطباعة`);
      } else {
        toast.error(res.error || 'تعذر طباعة الفاتورة الحرارية');
      }
    } finally {
      setPrintingPosReceiptId(null);
    }
  };

  // Global Keyboard Shortcuts (Escape: close local page modals)
  useEffect(() => {
    const handleGlobalKeys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showPayModal && !paying) {
          e.preventDefault();
          setShowPayModal(false);
        } else if (showEditPatientModal) {
          e.preventDefault();
          setShowEditPatientModal(false);
        } else if (showPatientHistoryModal) {
          e.preventDefault();
          setShowPatientHistoryModal(false);
        }
      }
    };
    window.addEventListener('keydown', handleGlobalKeys);
    return () => window.removeEventListener('keydown', handleGlobalKeys);
  }, [
    showPayModal,
    paying,
    showEditPatientModal,
    showPatientHistoryModal,
  ]);

  const handleDeleteTestFromVisit = async (visit: any, st: any) => {
    const visitId = visit?.sampleId || visit?.id;
    if (!visitId || !st) return;
    const visitTests = Array.isArray(visit.tests) ? visit.tests : [];
    const nonCalcTests = visitTests.filter((t: any) => !t.test?.isCalculated && !t.isCalculated);
    const effectiveCount = nonCalcTests.length > 0 ? nonCalcTests.length : visitTests.length;
    if (visitTests.length <= 1 || effectiveCount <= 1) {
      const confirmed = await confirm({
        title: 'حذف الزيارة بالكامل',
        message: 'هذا هو الفحص الوحيد في هذه الزيارة. هل تريد حذف الزيارة بالكامل؟',
        confirmText: 'متابعة الحذف',
        cancelText: 'إلغاء',
        variant: 'danger',
      });
      if (confirmed) {
        setDeleteSampleId(visitId);
      }
      return;
    }
    const testLabel = formatTestDisplayName(st.test?.name, st.test?.code) || st.test?.code || 'الفحص';
    const patientLabel = visit.patient?.name || '';
    const confirmed = await confirm({
      title: 'حذف فحص من الزيارة',
      message: `هل أنت متأكد من حذف فحص "${testLabel}" من زيارة المريض "${patientLabel}"؟\nسيتم تعديل المبلغ الإجمالي تلقائياً.`,
      confirmText: 'نعم، حذف الفحص',
      cancelText: 'إلغاء',
      variant: 'danger',
    });
    if (!confirmed) {
      return;
    }
    const targetKey = st.id || st.testId;
    setDeletingTestKey(targetKey);
    try {
      const data = await apiRequest(
        `/samples/${encodeURIComponent(visitId)}/tests?sampleTestId=${encodeURIComponent(st.id || st.testId || '')}`,
        'DELETE'
      );
      const updatedSample = data?.sample || (data?.id ? data : null);
      setSamples((prev) =>
        prev.map((s: any) => {
          if (s.id !== visitId) return s;
          if (updatedSample && updatedSample.id) {
            return { ...s, ...updatedSample };
          }
          return {
            ...s,
            tests: (s.tests || []).filter((t: any) => t.id !== st.id && (t.testId || t.id) !== (st.testId || st.id)),
          };
        })
      );
      setEditedResults((prev) => {
        const next = { ...prev };
        if (st.id) delete next[st.id];
        if (st.testId) delete next[st.testId];
        return next;
      });
      toast.success('تم حذف الفحص وتحديث حساب الزيارة بنجاح');
      void loadData(true);
    } catch (err: any) {
      toast.error(err.message || 'تعذر حذف الفحص من الزيارة');
    } finally {
      setDeletingTestKey(null);
    }
  };

  const handleTogglePreviousResult = async (visitId: string, sampleTestId: string, currentInclude: boolean) => {
    if (!visitId) return;
    const nextInclude = !currentInclude;
    setSamples((prev) =>
      prev.map((s: any) => {
        if (s.id !== visitId) return s;
        return {
          ...s,
          tests: (s.tests || []).map((t: any) => {
            if (sampleTestId === 'ALL' || t.id === sampleTestId || t.testId === sampleTestId) {
              return { ...t, includePrevious: nextInclude };
            }
            return t;
          }),
        };
      })
    );
    try {
      const res = await fetch(`/api/samples/${encodeURIComponent(visitId)}/tests`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sampleTestId, includePrevious: nextInclude }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData?.error || errData?.message || 'تعذر تحديث حالة النتيجة السابقة');
      }
      toast.info(
        nextInclude
          ? 'سيتم إظهار النتيجة السابقة في التقرير المطبوع'
          : 'تم إخفاء النتيجة السابقة من التقرير المطبوع (ستظهر النتيجة الحالية فقط)'
      );
    } catch (err: any) {
      toast.error(err.message || 'تعذر تحديث حالة النتيجة السابقة');
    }
  };

  const applyVisitDerivedAutoCalc = useCallback(
    (
      visitTests: any[],
      resultMap: Record<string, string>,
      overridesMap: Record<string, boolean>,
      extraInputsMap: Record<string, Record<string, string>>,
      visitPatient?: any,
      visitClinicalContext?: SampleClinicalContext | null
    ): { nextResults: Record<string, string>; metaRecord: Record<string, ComputedDerivedResult> } => {
      if (!Array.isArray(visitTests) || visitTests.length === 0) {
        return { nextResults: resultMap, metaRecord: {} };
      }

      const entries: DerivedTestEntryInput[] = visitTests.map((st: any) => {
        const stKey = st.testId || st.id;
        return {
          ...st,
          key: stKey,
          value: resultMap[stKey] !== undefined ? resultMap[stKey] : st.resultValue,
          unit: st.unit || st.test?.unit || '',
          isCalculated: Boolean(st.isCalculated || st.test?.isCalculated || isFormulaCalculatedTest(st)),
          isDirectOverride: Boolean(overridesMap[stKey]),
          refRangeHigh: st.refRangeHigh ?? st.test?.refRangeHigh ?? null,
          normalMaleHigh: st.test?.normalMaleHigh ?? null,
          normalFemaleHigh: st.test?.normalFemaleHigh ?? null,
        };
      });

      const derivedMap = computeAllDerivedTests(
        entries,
        visitPatient
          ? {
              age: visitPatient.ageYears ?? visitPatient.age,
              ageYears: visitPatient.ageYears ?? visitPatient.age,
              ageMonths: visitPatient.ageMonths,
              ageDays: visitPatient.ageDays,
              birthDate: visitPatient.birthDate || undefined,
              gender: visitPatient.gender || 'MALE',
              clinicalContext: visitClinicalContext,
            }
          : undefined,
        extraInputsMap
      );

      let nextMap: Record<string, string> | null = null;
      const metaRecord: Record<string, ComputedDerivedResult> = {};

      derivedMap.forEach((calc, stKey) => {
        metaRecord[stKey] = calc;
        if (overridesMap[stKey]) return;
        const shouldApply =
          calc.formattedValue !== '' ||
          Boolean(calc.invalidReason) ||
          calc.hasRequiredInputsInSample;
        if (!shouldApply) return;
        const computedVal = calc.formattedValue;
        if ((resultMap[stKey] ?? '') !== computedVal) {
          if (!nextMap) nextMap = { ...resultMap };
          nextMap[stKey] = computedVal;
        }
      });

      return { nextResults: nextMap || resultMap, metaRecord };
    },
    []
  );

  useEffect(() => {
    const previous = resultBase.current;
    const sameVisit = previous && previous.sampleId === activeVisit?.sampleId;
    if (!sameVisit) {
      dirtyResults.current.clear();
      dirtyContext.current = false;
      setConflicts([]);
      setOpenPatientsFormulaCalcKey(null);
      setPatientsFormulaInputs({});
      setAmendModalOpen(false);
      setSpecialModal(null);
      setCustomSimpleModal(null);
    }
    if (!activeVisit) {
      resultBase.current = null;
      setEditedResults({});
      setSampleClinicalContext(null);
      setManualFlagOverrides({});
      setDerivedOverrides({});
      setDerivedCalcMeta({});
      return;
    }
    const dirty = dirtyResults.current;
    if (sameVisit) {
      const merged = reconcileResults(previous.tests, activeVisit.tests, row => dirty.has(row.testId || row.id));
      if (dirtyContext.current && previous.rawSample.clinicalContextJson !== activeVisit.rawSample.clinicalContextJson) {
        merged.conflicts.push('السياق السريري');
      }
      setConflicts(merged.conflicts);
      if (merged.conflicts.length) return;
    }
    resultBase.current = activeVisit;
    const loadedClinicalCtx = dirtyContext.current ? sampleClinicalContext : parseSampleClinicalContext(
      activeVisit.rawSample?.clinicalContextJson ?? activeVisit.rawSample?.clinicalContext
    );
    setSampleClinicalContext(loadedClinicalCtx);
    const map: Record<string, string> = {};
    const flagMap: Record<string, ManualFlagOverride> = {};
    const overrides: Record<string, boolean> = {};
    activeVisit.tests.forEach((st: any) => {
      const key = st.testId || st.id;
      map[key] = dirty.has(key) ? editedResults[key] : st.resultValue ?? '';
      flagMap[key] = dirty.has(key) ? manualFlagOverrides[key] : parseManualFlagOverride(st.technicianNotes);
      overrides[key] = dirty.has(key) ? derivedOverrides[key] : Boolean(st.isDirectOverride);
    });
    setManualFlagOverrides(flagMap);
    setDerivedOverrides(overrides);
    const { nextResults, metaRecord } = applyVisitDerivedAutoCalc(
      activeVisit.tests,
      map,
      overrides,
      sameVisit ? patientsFormulaInputs : {},
      activeVisit.patient,
      loadedClinicalCtx
    );
    setDerivedCalcMeta(metaRecord);
    setEditedResults(nextResults);
  }, [activeVisit, applyVisitDerivedAutoCalc, reviewTick]);

  const writeOptions = () => {
    if (!activeVisit || activeVisit.rawSample.updatedAt === undefined ||
        conflicts.length || resultBase.current !== activeVisit) throw new Error(staleResultMessage);
    return resultWriteOptions(activeVisit.rawSample);
  };

  const acceptSavedResults = (saved: any, seqAtSubmit?: number) => {
    if (!saved?.id || resultBase.current?.sampleId !== saved.id) return;
    if (seqAtSubmit === undefined || seqAtSubmit === editSequence.current) {
      dirtyResults.current.clear();
      dirtyContext.current = false;
    }
    const visit = mapSampleToVisit(saved);
    resultBase.current = visit;
    setSamples(list => list.map(s => s.id === saved.id ? saved : s));
    setActivePatientVisits(list => list?.map(v => v.sampleId === saved.id ? visit : v) ?? null);
  };

  const handleSampleClinicalContextChange = (nextCtx: SampleClinicalContext | null) => {
    editSequence.current++;
    dirtyContext.current = true;
    const cleaned = parseSampleClinicalContext(nextCtx);
    setSampleClinicalContext(cleaned);
    if (activeVisit) {
      const { nextResults, metaRecord } = applyVisitDerivedAutoCalc(
        activeVisit.tests,
        editedResults,
        derivedOverrides,
        patientsFormulaInputs,
        activeVisit.patient,
        cleaned
      );
      setDerivedCalcMeta(metaRecord);
      setEditedResults(nextResults);
    }
  };

  const handleCyclePatientFlagOverride = (testKey: string) => {
    editSequence.current++;
    dirtyResults.current.add(testKey);
    setManualFlagOverrides((prev) => {
      const curr = prev[testKey] || 'AUTO';
      const next: ManualFlagOverride =
        curr === 'AUTO' ? 'ABNORMAL' : curr === 'ABNORMAL' ? 'NORMAL' : 'AUTO';
      return { ...prev, [testKey]: next };
    });
  };

  const handleResultChange = (testKey: string, val: string, manualOverride?: boolean) => {
    editSequence.current++;
    dirtyResults.current.add(testKey);
    const cleanVal = toEnglishDigits(val);
    const visitTests = activeVisit?.tests || [];
    const targetTest = visitTests.find((st: any) => (st.testId || st.id) === testKey);
    const isFormulaTarget = targetTest ? hasAnyFormulaSupport(targetTest) || Boolean(targetTest.isCalculated || targetTest.test?.isCalculated) : false;

    let nextOverrides = derivedOverrides;
    if (isFormulaTarget) {
      const resolvedOverride =
        typeof manualOverride === 'boolean' ? manualOverride : cleanVal.trim() !== '';
      nextOverrides = { ...derivedOverrides, [testKey]: resolvedOverride };
      setDerivedOverrides(nextOverrides);
    }

    const updated = { ...editedResults, [testKey]: cleanVal };
    const { nextResults, metaRecord } = applyVisitDerivedAutoCalc(
      visitTests,
      updated,
      nextOverrides,
      patientsFormulaInputs,
      activeVisit?.patient,
      sampleClinicalContext
    );
    setDerivedCalcMeta(metaRecord);
    setEditedResults(nextResults);
  };

  const handlePatientsFormulaExtraChange = (testKey: string, fieldKey: string, fieldVal: string) => {
    editSequence.current++;
    dirtyResults.current.add(testKey);
    const visitTests = activeVisit?.tests || [];
    const nextExtra: Record<string, Record<string, string>> = {
      ...patientsFormulaInputs,
      [testKey]: { ...(patientsFormulaInputs[testKey] || {}), [fieldKey]: fieldVal },
    };
    setPatientsFormulaInputs(nextExtra);

    const nextOverrides = derivedOverrides[testKey]
      ? { ...derivedOverrides, [testKey]: false }
      : derivedOverrides;
    if (nextOverrides !== derivedOverrides) {
      setDerivedOverrides(nextOverrides);
    }

    const { nextResults, metaRecord } = applyVisitDerivedAutoCalc(
      visitTests,
      editedResults,
      nextOverrides,
      nextExtra,
      activeVisit?.patient,
      sampleClinicalContext
    );
    setDerivedCalcMeta(metaRecord);
    setEditedResults(nextResults);
  };

  const buildCurrentResultsPayload = () => {
    if (!activeVisit) return { resultsPayload: [] as any[], allCompleted: false };
    const resultsPayload = activeVisit.tests.map((st: any) => {
      const key = st.testId || st.id;
      const val = editedResults[key] !== undefined ? editedResults[key] : (st.resultValue || '');
      const pCtx = {
        gender: activeVisit.patient?.gender,
        age: activeVisit.patient?.ageYears ?? activeVisit.patient?.age,
        birthDate: activeVisit.patient?.birthDate || undefined,
        clinicalContext: sampleClinicalContext,
      };
      const testObj = st.test || st;
      const manualOverride: ManualFlagOverride =
        manualFlagOverrides[key] ?? parseManualFlagOverride(st.technicianNotes);
      const nextTechnicianNotes = encodeManualFlagOverride(manualOverride, st.technicianNotes);
      const qualEval = evaluateQualitativeResult(val, testObj, {
        manualOverride,
        technicianNotes: nextTechnicianNotes,
      });
      const customSimpleAbn = hasAbnormalCustomSimpleFormResult(val);
      const isAbnormal =
        manualOverride === 'ABNORMAL'
          ? Boolean(String(val || '').trim())
          : manualOverride === 'NORMAL'
            ? false
            : customSimpleAbn
              ? true
              : qualEval
                ? qualEval.isAbnormal
                : classifyResultRange(val, testObj, pCtx).isAbnormal;
      const calcMeta = derivedCalcMeta[key];
      const hasFormula = hasAnyFormulaSupport(st) || Boolean(st.isCalculated || st.test?.isCalculated);
      return {
        sampleTestId: st.id,
        testId: st.testId || st.test?.id || st.id,
        resultValue: val,
        isAbnormal,
        ...(nextTechnicianNotes !== (st.technicianNotes ?? null) ? { technicianNotes: nextTechnicianNotes } : {}),
        ...(hasFormula
          ? {
              isCalculated:
                !Boolean(derivedOverrides[key]) &&
                Boolean(calcMeta?.formattedValue || st.isCalculated || isFormulaCalculatedTest(st)),
              isDirectOverride: Boolean(derivedOverrides[key]),
              ...(calcMeta?.interpretation ? { interpretation: calcMeta.interpretation } : {}),
            }
          : {}),
      };
    });
    const allCompleted =
      resultsPayload.length > 0 &&
      resultsPayload.every(
        (r: any) => r.resultValue !== undefined && r.resultValue !== null && String(r.resultValue).trim() !== ''
      );
    return { resultsPayload, allCompleted };
  };

  const handleOpenReportHistory = async () => {
    if (!activeVisit) return;
    const initialSummary: ReportHistorySampleSummary = {
      id: activeVisit.sampleId,
      sampleNumber: activeVisit.sampleNumber,
      patientName: activeVisit.patient?.name,
      status: activeVisit.rawSample?.status || activeVisit.sampleStatus,
      printCount: Number(activeVisit.rawSample?.printCount || 0),
      printedAt: activeVisit.rawSample?.printedAt || null,
      deliveredAt: activeVisit.rawSample?.deliveredAt || null,
      verifiedAt: activeVisit.rawSample?.verifiedAt || null,
      reportVersion: Number(activeVisit.rawSample?.reportVersion || 1),
      lastAmendmentReason: activeVisit.rawSample?.lastAmendmentReason || null,
      patientAgeSnapshot: activeVisit.rawSample?.patientAgeSnapshot || null,
      patientGenderSnapshot: activeVisit.rawSample?.patientGenderSnapshot || null,
      amendments: Array.isArray(activeVisit.rawSample?.amendments)
        ? activeVisit.rawSample.amendments
        : [],
    };
    setReportHistoryModal({ sample: initialSummary, loading: true });
    try {
      const fullSample: any = await apiRequest(`/samples/${encodeURIComponent(activeVisit.sampleId)}`);
      if (fullSample?.id) {
        setReportHistoryModal({
          loading: false,
          sample: {
            id: fullSample.id,
            sampleNumber: fullSample.sampleNumber ?? activeVisit.sampleNumber,
            patientName: fullSample.patient?.name ?? activeVisit.patient?.name,
            status: fullSample.status,
            printCount: Number(fullSample.printCount || 0),
            printedAt: fullSample.printedAt || null,
            deliveredAt: fullSample.deliveredAt || null,
            verifiedAt: fullSample.verifiedAt || null,
            reportVersion: Number(fullSample.reportVersion || 1),
            lastAmendmentReason: fullSample.lastAmendmentReason || null,
            patientAgeSnapshot: fullSample.patientAgeSnapshot || null,
            patientGenderSnapshot: fullSample.patientGenderSnapshot || null,
            amendments: Array.isArray(fullSample.amendments) ? fullSample.amendments : [],
          },
        });
      } else {
        setReportHistoryModal({ sample: initialSummary, loading: false });
      }
    } catch {
      setReportHistoryModal({ sample: initialSummary, loading: false });
    }
  };

  const handleOpenAmendModal = () => {
    if (!activeVisit) return;
    if (!canOverridePostPrintLock) {
      toast.error('التعديل الرسمي للتقارير المطبوعة يتطلب صلاحية المدير أو اختصاصي المختبر.');
      return;
    }
    const { resultsPayload, allCompleted } = buildCurrentResultsPayload();
    amendmentBase.current = activeVisit.rawSample;
    setPendingAmendPayload(resultsPayload);
    setPendingAmendStatus(allCompleted ? 'COMPLETED' : 'IN_PROGRESS');
    setAmendReason('');
    setAmendModalOpen(true);
  };

  const handleSubmitAmendReport = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeVisit) return;
    const trimmedReason = amendReason.trim();
    if (trimmedReason.length < 5) {
      toast.warning('يرجى كتابة سبب واضح للتعديل الرسمي (5 أحرف على الأقل).');
      return;
    }
    setAmendingReport(true);
    const seqAtSubmit = editSequence.current;
    try {
      const payloadToUse = pendingAmendPayload || buildCurrentResultsPayload().resultsPayload;
      if (amendmentBase.current?.id !== activeVisit.sampleId ||
          resultTag(amendmentBase.current) !== resultTag(activeVisit.rawSample)) throw new Error(staleResultMessage);
      if (!confirmResultClear(activeVisit.tests, payloadToUse)) return;
      const amendedRes: any = await apiRequest(`/samples/${activeVisit.sampleId}/amend`, 'POST', {
        reason: trimmedReason,
        results: payloadToUse,
        clinicalContextJson: serializeSampleClinicalContext(sampleClinicalContext),
        status: pendingAmendStatus,
      }, writeOptions());
      acceptSavedResults(amendedRes, seqAtSubmit);
      setAmendModalOpen(false);
      setAmendReason('');
      setPendingAmendPayload(null);
      setPendingAmendStatus(undefined);
      const rev = Number(amendedRes?.reportVersion || Number(activeVisit.rawSample?.reportVersion || 1) + 1);
      toast.success(`تم حفظ التعديل الرسمي بنجاح وتحديث رقم النسخة إلى (Rev #${rev})`, 'تعديل رسمي معتمد');
      await loadData(true);
    } catch (err: any) {
      if (err?.status === 412) void loadData(true);
      toast.error(err?.message || 'تعذر حفظ التعديل الرسمي للتقرير');
    } finally {
      setAmendingReport(false);
    }
  };

  const handleSaveResults = async () => {
    if (!activeVisit) return;
    setSavingResults(true);
    const seqAtSubmit = editSequence.current;
    const { resultsPayload, allCompleted } = buildCurrentResultsPayload();
    try {
      if (!isActiveVisitLocked && !confirmResultClear(activeVisit.tests, resultsPayload)) return;
      const savedRes: any = await apiRequest(`/samples/${activeVisit.sampleId}/results`, 'PUT', {
        results: resultsPayload,
        clinicalContextJson: serializeSampleClinicalContext(sampleClinicalContext),
        status: allCompleted ? 'COMPLETED' : 'IN_PROGRESS',
        markReady: allCompleted,
      }, writeOptions());
      acceptSavedResults(savedRes, seqAtSubmit);

      if (allCompleted) {
        activeVisit.sampleStatus = 'COMPLETED';
        if (activeVisit.rawSample) activeVisit.rawSample.status = 'COMPLETED';
      }

      toast.success(allCompleted ? 'تم حفظ كافة النتائج واعتمادها وتحديث الحالة إلى مكتمل' : 'تم حفظ نتائج التحاليل واعتمادها بنجاح', 'تم الحفظ');
      if (Array.isArray(savedRes?.reagentAlerts) && savedRes.reagentAlerts.length > 0) {
        showGentleReagentAlerts(savedRes.reagentAlerts, toast);
      }
      await loadData(true);
      const patientPhone = (activeVisit.patient?.phone || '').trim();

      if (allCompleted && labProfile?.whatsappAutoSendEnabled && patientPhone) {
        const currentLabName = labProfile?.labName || 'مختبر التحليلات الطبية';
        const caption = `مرحباً ${activeVisit.patient?.name || 'المريض'}، يسر (${currentLabName}) إرفاق نتائج تحاليلكم الطبية المعتمدة للعينة رقم (#${activeVisit.sampleNumber}). نتمنى لكم دوام الصحة والعافية.`;
        toast.info('جارٍ إرسال النتيجة تلقائياً عبر واتساب ويب المربوط...');
        autoSendReportViaWhatsAppWeb({
          sampleId: activeVisit.sampleId,
          phone: patientPhone,
          caption,
        }).then((waRes) => {
          if (waRes.ok) {
            toast.success(waRes.message, 'واتساب التلقائي');
          } else {
            toast.warning(waRes.message, 'واتساب التلقائي');
          }
        });
      }
    } catch (err: any) {
      if (err?.code === 'LOCKED_AFTER_PRINT' && canOverridePostPrintLock) {
        amendmentBase.current = activeVisit.rawSample;
        setPendingAmendPayload(resultsPayload);
        setPendingAmendStatus(allCompleted ? 'COMPLETED' : 'IN_PROGRESS');
        setAmendReason('');
        setAmendModalOpen(true);
        toast.info('التقرير مقفل بعد الطباعة — أدخل سبب التعديل الرسمي لحفظ التغييرات وتوثيقها.');
        return;
      }
      if (err?.status === 412) void loadData(true);
      toast.error(err.message || 'حدث خطأ أثناء حفظ النتائج');
    } finally {
      setSavingResults(false);
    }
  };

  const syncUnsavedActiveResults = async (options?: { skipAutoWhatsApp?: boolean }) => {
    if (!activeVisit) return;
    const hasEditedChanges = activeVisit.tests.some((st: any) => {
      const key = st.testId || st.id;
      const valChanged =
        editedResults[key] !== undefined && String(editedResults[key] ?? '') !== String(st.resultValue ?? '');
      const currentOverride = manualFlagOverrides[key] ?? parseManualFlagOverride(st.technicianNotes);
      const nextNotes = encodeManualFlagOverride(currentOverride, st.technicianNotes);
      const flagChanged = nextNotes !== (st.technicianNotes ?? null);
      return valChanged || flagChanged;
    });
    const nextCtxJson = serializeSampleClinicalContext(sampleClinicalContext);
    const savedCtxJson = serializeSampleClinicalContext(
      activeVisit.rawSample?.clinicalContextJson ?? activeVisit.rawSample?.clinicalContext
    );
    const hasContextChanges = (nextCtxJson || null) !== (savedCtxJson || null);
    const allHaveVal =
      activeVisit.tests.length > 0 &&
      activeVisit.tests.every((st: any) => getEffectiveValueForTest(activeVisit, st) !== '');

    if (conflicts.length || resultBase.current !== activeVisit) {
      toast.error(staleResultMessage);
      return false;
    }
    if (hasEditedChanges || hasContextChanges || (allHaveVal && !isActiveVisitLocked && !isCompletedStatus(activeVisit.sampleStatus))) {
      const seqAtSubmit = editSequence.current;
      const { resultsPayload } = buildCurrentResultsPayload();
      if (!isActiveVisitLocked && !confirmResultClear(activeVisit.tests, resultsPayload)) {
        return false;
      }
      try {
        const syncedRes: any = await apiRequest(`/samples/${activeVisit.sampleId}/results`, 'PUT', {
          results: resultsPayload,
          clinicalContextJson: nextCtxJson,
          status: allHaveVal ? 'COMPLETED' : 'IN_PROGRESS',
          markReady: allHaveVal,
        }, writeOptions());
        acceptSavedResults(syncedRes, seqAtSubmit);
        if (Array.isArray(syncedRes?.reagentAlerts) && syncedRes.reagentAlerts.length > 0) {
          showGentleReagentAlerts(syncedRes.reagentAlerts, toast);
        }
        if (allHaveVal) {
          activeVisit.sampleStatus = 'COMPLETED';
          if (activeVisit.rawSample) activeVisit.rawSample.status = 'COMPLETED';
        }
        loadData(true);
        const patientPhone = (activeVisit.patient?.phone || '').trim();
        if (!options?.skipAutoWhatsApp && allHaveVal && labProfile?.whatsappAutoSendEnabled && patientPhone) {
          const currentLabName = labProfile?.labName || 'مختبر التحليلات الطبية';
          const caption = `مرحباً ${activeVisit.patient?.name || 'المريض'}، يسر (${currentLabName}) إرفاق نتائج تحاليلكم الطبية المعتمدة للعينة رقم (#${activeVisit.sampleNumber}). نتمنى لكم دوام الصحة والعافية.`;
          toast.info('جارٍ إرسال النتيجة تلقائياً عبر واتساب ويب المربوط...');
          void autoSendReportViaWhatsAppWeb({
            sampleId: activeVisit.sampleId,
            phone: patientPhone,
            caption,
            paperSize: labProfile?.paperSize || 'A4',
          }).then((waRes) => {
            if (waRes.ok) {
              toast.success(waRes.message, 'واتساب التلقائي');
            } else {
              toast.warning(waRes.message, 'واتساب التلقائي');
            }
          });
        }
      } catch (err: any) {
        if (err?.status === 412) void loadData(true);
        toast.error(err?.message || 'تعذر حفظ النتائج قبل إصدار التقرير');
        return false;
      }
    }
    return true;
  };

  const handlePrintReport = async () => {
    if (!activeVisit) return;
    const selection = resolvePrintableSelection(activeVisit, true);
    if (selection.selectedCount === 0) {
      toast.warning('يرجى تأشير فحص واحد على الأقل لطباعته في التقرير.');
      return;
    }
    if (selection.completedIds.length === 0) {
      toast.warning('لا يمكن طباعة التقرير: لا توجد نتائج مدخلة للفحوصات المؤشّرة. يرجى إدخال النتيجة أولاً.');
      return;
    }
    if (!(await syncUnsavedActiveResults())) return;
    if (selection.emptySelectedCount > 0) {
      toast.info(`تم استبعاد ${selection.emptySelectedCount} فحص بدون نتيجة تلقائياً من الطباعة.`);
    }
    setPreviewUrl(buildPrintUrl(activeVisit, undefined, selection.completedIds));
  };

  const handleDownloadPdf = async () => {
    if (!activeVisit || exportingPdf) return;
    const selection = resolvePrintableSelection(activeVisit, true);
    if (selection.selectedCount === 0) {
      toast.warning('يرجى تأشير فحص واحد على الأقل لتصديره كملف PDF.');
      return;
    }
    if (selection.completedIds.length === 0) {
      toast.warning('لا يمكن تصدير PDF: لا توجد نتائج مدخلة للفحوصات المؤشّرة.');
      return;
    }
    setExportingPdf(true);
    try {
      if (!(await syncUnsavedActiveResults())) return;
      const visitTests = Array.isArray(activeVisit.tests) ? activeVisit.tests : [];
      const allPriorHidden =
        visitTests.length > 0 && visitTests.every((t: any) => (t as any).includePrevious === false);
      const res = await downloadReportPdf({
        sampleId: activeVisit.sampleId,
        sampleNumber: activeVisit.sampleNumber,
        patientName: activeVisit.patient?.name,
        paperSize: labProfile?.paperSize || 'A4',
        testIds: selection.completedIds,
        hidePrevious: allPriorHidden,
      });
      if (res.ok) {
        toast.success(res.message, 'حفظ PDF');
      } else {
        toast.error(res.message, 'تعذر حفظ PDF');
      }
    } finally {
      setExportingPdf(false);
    }
  };

  const handleSendWhatsApp = async (overrideFormat?: 'image' | 'pdf') => {
    if (!activeVisit) return;
    const activeFormat = overrideFormat || waFormat;
    const selection = resolvePrintableSelection(activeVisit, true);
    if (selection.selectedCount === 0) {
      toast.warning('يرجى تأشير فحص واحد على الأقل لإرساله عبر واتساب.');
      return;
    }
    if (selection.completedIds.length === 0) {
      toast.warning('لا يمكن الإرسال عبر واتساب: لا توجد نتائج مدخلة للفحوصات المؤشّرة.');
      return;
    }
    if (!(await syncUnsavedActiveResults({ skipAutoWhatsApp: true }))) return;
    try {
      const visitTests = Array.isArray(activeVisit.tests) ? activeVisit.tests : [];
      const allPriorHidden =
        visitTests.length > 0 && visitTests.every((t: any) => (t as any).includePrevious === false);
      toast.info(
        activeFormat === 'pdf'
          ? 'جاري تجهيز ملف PDF وإرساله عبر واتساب...'
          : 'جاري تجهيز التقرير وإرساله عبر واتساب...'
      );
      const res = await shareReportToWhatsApp({
        sampleId: activeVisit.sampleId,
        phone: activeVisit.patient?.phone || '',
        caption: `تقرير التحاليل الطبية - ${activeVisit.patient?.name || 'المريض'} (#${activeVisit.sampleNumber})`,
        format: activeFormat,
        testIds: selection.completedIds,
        paperSize: labProfile?.paperSize || 'A4',
        hidePrevious: allPriorHidden,
      });
      if (res.ok) {
        toast.success(res.message);
      } else {
        toast.warning(res.message);
      }
    } catch (err: any) {
      toast.error(err.message || 'تعذر مشاركة التقرير عبر واتساب');
    }
  };

  const activeDoctorInfo = useMemo(() => {
    if (!activeVisit) {
      return { name: '', rawPhone: '', cleanPhone: '', hasDoctor: false, hasPhone: false };
    }
    const sampleDocId = activeVisit.rawSample?.doctorId ? String(activeVisit.rawSample.doctorId) : '';
    const patientFallbackDoc =
      !sampleDocId ||
      ((activeVisit.patient as any)?.referringDoctor?.id &&
        String((activeVisit.patient as any).referringDoctor.id) === sampleDocId)
        ? (activeVisit.patient as any)?.referringDoctor || null
        : null;
    const rawDoc = activeVisit.rawSample?.doctor || patientFallbackDoc || null;
    const name = String(
      rawDoc?.name ||
        activeVisit.rawSample?.referringDoctorName ||
        (!sampleDocId ? activeVisit.patient?.referringDoctorName : '') ||
        ''
    ).trim();
    const rawPhone = String(
      activeVisit.rawSample?.doctor?.phone ||
        patientFallbackDoc?.phone ||
        ''
    ).trim();
    const cleanPhone = normalizeIraqiPhone(rawPhone);
    return {
      name,
      rawPhone,
      cleanPhone,
      hasDoctor: Boolean(activeVisit.rawSample?.doctorId || (activeVisit.patient as any)?.referringDoctorId || name),
      hasPhone: isValidWhatsAppPhone(rawPhone),
    };
  }, [activeVisit]);

  const handleSendDoctorWhatsApp = async (overrideFormat?: 'image' | 'pdf') => {
    if (!activeVisit || sendingDoctorWaRef.current) return;
    const activeFormat = overrideFormat || waFormat;

    if (!activeDoctorInfo.hasDoctor) {
      toast.warning('لا يوجد طبيب محيل مرتبط بهذه العينة.');
      return;
    }
    if (!activeDoctorInfo.hasPhone) {
      toast.warning(
        `لا يوجد رقم هاتف مسجل للطبيب (${formatReferringDoctorLabel(activeDoctorInfo.name)}) — يرجى إضافة رقمه من صفحة الأطباء.`
      );
      return;
    }

    const selection = resolvePrintableSelection(activeVisit, true);
    if (selection.selectedCount === 0) {
      toast.warning('يرجى تأشير فحص واحد على الأقل لإرساله للطبيب عبر واتساب.');
      return;
    }
    if (selection.completedIds.length === 0) {
      toast.warning('لا يمكن الإرسال للطبيب: لا توجد نتائج مدخلة للفحوصات المؤشّرة.');
      return;
    }

    const visitTests = Array.isArray(activeVisit.tests) ? activeVisit.tests : [];
    const effectiveResultMap: Record<string, { resultValue: string }> = {};
    for (const st of visitTests as any[]) {
      effectiveResultMap[st.id] = { resultValue: getEffectiveValueForTest(activeVisit, st) };
    }
    const missingTotalCount = getMissingTests(visitTests, effectiveResultMap).length;

    // Option B: direct 1-click when all tests are complete; confirm ONLY if there are incomplete tests
    if (selection.emptySelectedCount > 0 || missingTotalCount > 0) {
      const okToSendPartial = await confirm({
        title: 'توجد فحوصات غير مكتملة',
        message: `لا يزال هناك (${Math.max(selection.emptySelectedCount, missingTotalCount)}) فحص بدون نتيجة. هل تريد إرسال الفحوصات المكتملة المؤشّرة فقط (${selection.completedIds.length}) إلى واتساب ${formatReferringDoctorLabel(activeDoctorInfo.name)} (${activeDoctorInfo.rawPhone || activeDoctorInfo.cleanPhone})؟`,
        confirmText: 'نعم، إرسال المكتمل للطبيب',
        cancelText: 'إلغاء',
      });
      if (!okToSendPartial) return;
    }

    sendingDoctorWaRef.current = true;
    setSendingDoctorWa(true);
    try {
      if (!(await syncUnsavedActiveResults({ skipAutoWhatsApp: true }))) return;
      const allPriorHidden =
        visitTests.length > 0 && visitTests.every((t: any) => (t as any).includePrevious === false);
      const completedIdSet = new Set(selection.completedIds.map((id: any) => String(id)));
      const ageStr = formatClinicalAge(activeVisit.patient as any);
      const genderStr =
        activeVisit.patient?.gender === 'FEMALE' || activeVisit.patient?.gender === 'أنثى'
          ? 'أنثى'
          : activeVisit.patient?.gender === 'MALE' || activeVisit.patient?.gender === 'ذكر'
            ? 'ذكر'
            : '';
      const patientMeta = [ageStr && ageStr !== '-' ? ageStr : '', genderStr].filter(Boolean).join(' • ');
      const parsedCtx =
        sampleClinicalContext ??
        parseSampleClinicalContext(activeVisit.rawSample?.clinicalContextJson ?? null);
      const waLines = visitTests
        .filter((st: any) => completedIdSet.has(String(st.testId || st.test?.id || st.id)))
        .map((st: any) => {
          const rawVal = String(getEffectiveValueForTest(activeVisit, st) || '').trim();
          const isStructured = rawVal.startsWith('{') || rawVal.startsWith('[') || rawVal.includes('\n');
          const key = st.testId || st.id;
          let resolvedFlag: string | undefined;
          if (!isStructured && rawVal && !isPlaceholderMissing(rawVal)) {
            const testObj = st.test || st;
            const pCtx = {
              gender: activeVisit.patient?.gender,
              age: activeVisit.patient?.ageYears ?? activeVisit.patient?.age,
              birthDate: activeVisit.patient?.birthDate || undefined,
              clinicalContext: parsedCtx,
            };
            const manualOverride: ManualFlagOverride =
              manualFlagOverrides[key] ?? parseManualFlagOverride(st.technicianNotes);
            if (manualOverride === 'NORMAL') {
              resolvedFlag = undefined;
            } else {
              const evaluated = classifyResultRange(rawVal, testObj, pCtx);
              if (evaluated.flag === 'HIGH' || evaluated.flag === 'LOW') {
                const parsedNum = parseClinicalNumericValue(rawVal);
                if (
                  evaluated.flag === 'LOW' &&
                  parsedNum.isNumeric &&
                  parsedNum.value !== null &&
                  testObj?.panicLow != null &&
                  parsedNum.value <= Number(testObj.panicLow)
                ) {
                  resolvedFlag = 'PANIC_LOW';
                } else if (
                  evaluated.flag === 'HIGH' &&
                  parsedNum.isNumeric &&
                  parsedNum.value !== null &&
                  testObj?.panicHigh != null &&
                  parsedNum.value >= Number(testObj.panicHigh)
                ) {
                  resolvedFlag = 'PANIC_HIGH';
                } else {
                  resolvedFlag = evaluated.flag;
                }
              } else if (manualOverride === 'ABNORMAL') {
                resolvedFlag = 'HIGH';
              }
            }
          }
          return {
            name: st.test?.name || st.name || st.test?.code || 'Test',
            value: isStructured ? 'التفاصيل الكاملة مرفقة في التقرير المصوّر أدناه' : rawVal,
            unit: isStructured ? '' : (st.test?.unit || st.unit || ''),
            flag: resolvedFlag,
          };
        });
      const currentLabName = labProfile?.labName || 'مختبر التحليلات الطبية';
      const docLabel = formatReferringDoctorLabel(activeDoctorInfo.name);
      const caption = buildDoctorResultWhatsAppMessage({
        labName: currentLabName,
        doctorName: activeDoctorInfo.name,
        patientName: activeVisit.patient?.name || 'المريض',
        patientMeta,
        sampleNumber: activeVisit.sampleNumber,
        lines: waLines,
      });

      toast.info(
        activeFormat === 'pdf'
          ? `جاري تجهيز ملف PDF وإرساله إلى واتساب ${docLabel}...`
          : `جاري تجهيز التقرير وإرساله إلى واتساب ${docLabel}...`
      );
      const res = await shareReportToWhatsApp({
        sampleId: activeVisit.sampleId,
        phone: activeDoctorInfo.cleanPhone,
        caption,
        format: activeFormat,
        testIds: selection.completedIds,
        paperSize: labProfile?.paperSize || 'A4',
        hidePrevious: allPriorHidden,
        recipientRole: 'DOCTOR',
        doctorName: activeDoctorInfo.name || undefined,
        markDelivered: false,
      });
      if (res.ok && (res.deliveryState === 'queued' || res.deliveryState === 'opened_manual')) {
        toast.warning(res.message, 'واتساب الطبيب');
      } else if (res.ok) {
        toast.success(res.message, 'واتساب الطبيب');
      } else {
        toast.error(res.message, 'واتساب الطبيب');
      }
    } catch (err: any) {
      toast.error(err.message || 'تعذر مشاركة التقرير مع الطبيب المحيل عبر واتساب');
    } finally {
      sendingDoctorWaRef.current = false;
      setSendingDoctorWa(false);
    }
  };

  const parsePaymentInput = (raw: string): number | null => {
    const cleaned = toEnglishDigits(String(raw ?? '')).replace(/[,\s،_]/g, '').trim();
    if (!cleaned) return null;
    if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? Math.max(0, Math.round(num)) : null;
  };

  const handleOpenPayModal = () => {
    if (!activeVisit) return;
    if (activeVisit.remainingAmount > 0) {
      setPayModalMode('ADD_PAYMENT');
      setPayAmount(String(activeVisit.remainingAmount));
    } else {
      setPayModalMode('SET_PAID');
      setPayAmount(String(activeVisit.paidAmount));
    }
    setPrintPosAfterPay(Boolean(labProfile?.posReceiptAutoPrintOnSave));
    setShowPayModal(true);
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVisit) return;
    const amt = parsePaymentInput(payAmount);

    if (payModalMode === 'ADD_PAYMENT') {
      if (activeVisit.remainingAmount <= 0) {
        toast.warning('العينة مسددة بالكامل — استخدم خيار «تعديل المبلغ المستلم» لتعديل الرصيد أو تسجيل دين');
        return;
      }
      if (amt === null || amt <= 0) {
        toast.warning('يرجى إدخال مبلغ دفعة صحيح أكبر من صفر');
        return;
      }
      if (amt > activeVisit.remainingAmount) {
        toast.warning(
          `المبلغ المدخل يتجاوز المتبقي (${activeVisit.remainingAmount.toLocaleString('en-US')} ${currency})`
        );
        return;
      }
    } else {
      if (amt === null || amt < 0) {
        toast.warning('يرجى إدخال المبلغ المستلم بشكل صحيح (أو 0 للآجل الكامل)');
        return;
      }
      if (amt > activeVisit.finalAmount) {
        toast.warning(
          `المبلغ المستلم لا يمكن أن يتجاوز صافي الفاتورة (${activeVisit.finalAmount.toLocaleString('en-US')} ${currency})`
        );
        return;
      }
    }

    const paidSampleId = String(activeVisit.sampleId);
    const shouldPrintPosReceipt = printPosAfterPay;
    setPaying(true);
    try {
      if (payModalMode === 'ADD_PAYMENT') {
        await apiRequest(`/samples/${activeVisit.sampleId}/pay`, 'POST', {
          paidAmount: amt,
          payAmount: amt,
          paymentMethod: 'CASH',
          notes: 'تسديد حساب من شاشة المرضى',
        });
        toast.success('تم تسديد الدفعة وتحديث الرصيد بنجاح');
      } else {
        const nextRem = Math.max(0, activeVisit.finalAmount - amt);
        const existingMethod = String(activeVisit.rawSample?.paymentMethod || 'CASH');
        const nextMethod =
          amt === 0 && activeVisit.finalAmount > 0
            ? 'DEBT'
            : existingMethod === 'DEBT'
              ? 'CASH'
              : existingMethod;

        await apiRequest(`/samples/${activeVisit.sampleId}`, 'PATCH', {
          paidAmount: amt,
          paymentMethod: nextMethod,
        });
        if (nextRem > 0) {
          toast.success(
            `تم تحديث المبلغ المستلم وتسجيل المتبقي (${nextRem.toLocaleString('en-US')} ${currency}) في سجل الديون`
          );
        } else {
          toast.success('تم تحديث المبلغ المستلم وتسديد الحساب بالكامل');
        }
      }

      setShowPayModal(false);
      if (shouldPrintPosReceipt && paidSampleId) {
        void printSamplePosReceipt({
          sampleId: paidSampleId,
          labProfile,
        }).then((res) => {
          if (!res.success && res.error) {
            toast.warning(res.error, 'الفاتورة الحرارية');
          }
        });
      }
      await loadData();
    } catch (err: any) {
      toast.error(err.message || 'تعذر حفظ تعديل التسديد');
    } finally {
      setPaying(false);
    }
  };

  const handleOpenEditPatient = () => {
    if (!activeVisit?.patient) return;
    setEditName(activeVisit.patient.name || '');
    setEditPhone(activeVisit.patient.phone || '');
    setEditGender(activeVisit.patient.gender || 'ذكر');
    setEditAgeYears(String(activeVisit.patient.ageYears ?? activeVisit.patient.age ?? ''));
    const docName =
      activeVisit.rawSample?.referringDoctorName ||
      activeVisit.rawSample?.doctor?.name ||
      activeVisit.patient?.referringDoctorName ||
      '';
    const compName =
      activeVisit.rawSample?.companyName ||
      activeVisit.patient?.companyName ||
      '';
    setEditDoctorName(docName);
    setEditCompanyName(compName);
    setShowEditPatientModal(true);
  };

  const handleSaveEditPatient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVisit?.patient?.id) return;
    try {
      await apiRequest(`/patients/${activeVisit.patient.id}`, 'PUT', {
        name: editName.trim(),
        phone: toEnglishDigits(editPhone.trim()),
        gender: editGender,
        ageYears: Number(toEnglishDigits(editAgeYears)) || 0,
        referringDoctorName: editDoctorName.trim() || undefined,
        companyName: editCompanyName.trim() || undefined,
        sampleId: activeVisit.sampleId,
      });
      if (activeVisit.sampleId) {
        await apiRequest(`/samples/${activeVisit.sampleId}`, 'PATCH', {
          companyName: editCompanyName.trim() || null,
          referringDoctorName: editDoctorName.trim() || null,
        }).catch(() => {});
      }
      toast.success('تم تحديث بيانات المريض بنجاح');
      setShowEditPatientModal(false);
      await loadData();
    } catch (err: any) {
      toast.error(err.message || 'تعذر تحديث بيانات المريض');
    }
  };

  const handleDeleteSample = async () => {
    if (!deleteSampleId) return;
    try {
      await apiRequest(`/samples/${deleteSampleId}`, 'DELETE');
      toast.success('تم حذف السجل بنجاح');
      setDeleteSampleId(null);
      setSelectedSampleId(null);
      await loadData();
    } catch (err: any) {
      toast.error(err.message || 'تعذر حذف السجل');
    }
  };

  return (
    <div
      dir="rtl"
      style={{
        height: '100%',
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'var(--bg-primary)',
        overflow: 'hidden',
      }}
    >
      {/* 1. Compact Top Header Bar (48px - exact match to mockup & Main Screen) */}
      <header
        className="patients-header"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '8px',
          padding: '10px 16px 4px 16px',
          backgroundColor: 'var(--bg-primary)',
          flexShrink: 0,
        }}
      >
        {/* Left Action Pill Buttons */}
        <div className="patients-header-actions" style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <button
            type="button"
            onClick={() => {
              setShowEditPatientModal(false);
              setShowPayModal(false);
              setDeleteSampleId(null);
              router.push('/');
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
              boxShadow: '0 2px 5px rgba(2, 132, 199, 0.25)',
            }}
          >
            <Plus size={16} />
            <span>إضافة مريض جديد</span>
          </button>

          <button
            type="button"
            onClick={handlePrintReport}
            disabled={!activeVisit}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '7px',
              padding: '7px 16px',
              backgroundColor: '#0f766e',
              color: '#ffffff',
              border: 'none',
              borderRadius: '8px',
              fontSize: '13px',
              fontWeight: 800,
              cursor: activeVisit ? 'pointer' : 'not-allowed',
              opacity: activeVisit ? 1 : 0.5,
              boxShadow: '0 2px 5px rgba(15, 118, 110, 0.25)',
            }}
          >
            <Printer size={15} />
            <span>طباعة التقرير</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={!activeVisit || exportingPdf}
            title="حفظ التقرير الطبي كملف PDF للفحوصات المؤشّرة والمكتملة"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '7px',
              padding: '7px 14px',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-main)',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              fontSize: '13px',
              fontWeight: 800,
              cursor: activeVisit && !exportingPdf ? 'pointer' : 'not-allowed',
              opacity: activeVisit ? 1 : 0.5,
            }}
          >
            <FileDown size={15} color="#dc2626" />
            <span>{exportingPdf ? 'جاري التصدير...' : 'حفظ PDF'}</span>
          </button>

          <button
            type="button"
            onClick={() => handlePrintReceipt(activeVisit)}
            disabled={!activeVisit}
            title="طباعة وصل مالي رسمي لغرض الضمان الاجتماعي أو التأمين"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '7px',
              padding: '7px 14px',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-main)',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              fontSize: '13px',
              fontWeight: 800,
              cursor: activeVisit ? 'pointer' : 'not-allowed',
              opacity: activeVisit ? 1 : 0.5,
            }}
          >
            <Receipt size={15} color="#0284c7" />
            <span>وصل الضمان</span>
          </button>

          <button
            type="button"
            onClick={() => void handlePrintPosReceipt(activeVisit)}
            disabled={!activeVisit || Boolean(printingPosReceiptId)}
            title="طباعة فاتورة كاشير حرارية مباشرة (80mm / 58mm)"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '7px',
              padding: '7px 14px',
              backgroundColor: 'rgba(15, 118, 110, 0.08)',
              color: '#0f766e',
              border: '1px solid rgba(15, 118, 110, 0.4)',
              borderRadius: '8px',
              fontSize: '13px',
              fontWeight: 800,
              cursor: activeVisit && !printingPosReceiptId ? 'pointer' : 'not-allowed',
              opacity: activeVisit ? 1 : 0.5,
            }}
          >
            {printingPosReceiptId === String(activeVisit?.sampleId || '') ? (
              <Loader2 size={15} className="animate-spin" color="#0f766e" />
            ) : (
              <ReceiptText size={15} color="#0f766e" />
            )}
            <span>فاتورة حرارية</span>
          </button>

          <button
            type="button"
            onClick={() => activeVisit?.sampleId && setBarcodeModalSampleId(String(activeVisit.sampleId))}
            disabled={!activeVisit}
            title="عرض وطباعة ملصقات باركود الأنابيب وإدارة السحب وإعادة السحب"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '7px',
              padding: '7px 14px',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-main)',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              fontSize: '13px',
              fontWeight: 800,
              cursor: activeVisit ? 'pointer' : 'not-allowed',
              opacity: activeVisit ? 1 : 0.5,
            }}
          >
            <Barcode size={15} color="#7c3aed" />
            <span>باركود الأنابيب</span>
          </button>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <button
              type="button"
              onClick={() => handleSendWhatsApp()}
              disabled={!activeVisit}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '7px',
                padding: '7px 14px',
                backgroundColor: '#16a34a',
                color: '#ffffff',
                border: 'none',
                borderRadius: '8px',
                fontSize: '13px',
                fontWeight: 800,
                cursor: activeVisit ? 'pointer' : 'not-allowed',
                opacity: activeVisit ? 1 : 0.5,
                boxShadow: '0 2px 5px rgba(22, 163, 74, 0.25)',
              }}
            >
              <Share2 size={15} />
              <span>{waFormat === 'pdf' ? 'إرسال واتساب (PDF)' : 'إرسال واتساب'}</span>
            </button>
            <button
              type="button"
              onClick={() => setWaFormat((prev) => (prev === 'image' ? 'pdf' : 'image'))}
              title={waFormat === 'image' ? 'تبديل صيغة الإرسال إلى PDF' : 'تبديل صيغة الإرسال إلى صورة'}
              style={{
                padding: '7px 10px',
                backgroundColor: waFormat === 'pdf' ? 'rgba(220, 38, 38, 0.12)' : 'var(--bg-card)',
                color: waFormat === 'pdf' ? '#dc2626' : 'var(--text-muted)',
                border: waFormat === 'pdf' ? '1px solid rgba(220, 38, 38, 0.4)' : '1px solid var(--border-color)',
                borderRadius: '8px',
                fontSize: '11.5px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              {waFormat === 'pdf' ? 'PDF' : 'صورة'}
            </button>
            <button
              type="button"
              onClick={() => void handleSendDoctorWhatsApp()}
              disabled={!activeVisit || !activeDoctorInfo.hasPhone || sendingDoctorWa}
              title={
                !activeVisit
                  ? 'اختر زيارة مريض أولاً'
                  : !activeDoctorInfo.hasDoctor
                    ? 'لا يوجد طبيب محيل مرتبط بهذه الزيارة'
                    : !activeDoctorInfo.hasPhone
                      ? `لا يوجد رقم هاتف مسجل للطبيب (${formatReferringDoctorLabel(activeDoctorInfo.name)})`
                      : `إرسال التقرير يدوياً (${waFormat === 'pdf' ? 'PDF' : 'صورة'}) إلى واتساب ${formatReferringDoctorLabel(activeDoctorInfo.name)} (${activeDoctorInfo.rawPhone})`
              }
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '7px 13px',
                backgroundColor: activeVisit && activeDoctorInfo.hasPhone ? '#0284c7' : 'var(--bg-card)',
                color: activeVisit && activeDoctorInfo.hasPhone ? '#ffffff' : 'var(--text-dim)',
                border: activeVisit && activeDoctorInfo.hasPhone ? 'none' : '1px solid var(--border-color)',
                borderRadius: '8px',
                fontSize: '13px',
                fontWeight: 800,
                cursor: activeVisit && activeDoctorInfo.hasPhone && !sendingDoctorWa ? 'pointer' : 'not-allowed',
                opacity: activeVisit && activeDoctorInfo.hasPhone ? 1 : 0.6,
                boxShadow: activeVisit && activeDoctorInfo.hasPhone ? '0 2px 5px rgba(2, 132, 199, 0.25)' : 'none',
              }}
            >
              {sendingDoctorWa ? <Loader2 size={15} className="animate-spin" /> : <Stethoscope size={15} />}
              <span>{waFormat === 'pdf' ? 'إرسال للطبيب (PDF)' : 'إرسال للطبيب'}</span>
            </button>
          </div>
        </div>

        {/* Right Summary Pills */}
        <div className="patients-header-stats" style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '6px 14px',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '9px',
              fontSize: '12.5px',
              fontWeight: 700,
            }}
          >
            <Calendar size={15} color="#0f766e" />
            <span style={{ color: 'var(--text-muted)' }}>عينات اليوم:</span>
            <strong style={{ color: 'var(--text-main)', fontSize: '14px' }}>{stats.todayCount}</strong>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '6px 14px',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '9px',
              fontSize: '12.5px',
              fontWeight: 700,
            }}
          >
            <FlaskConical size={15} color="#0284c7" />
            <span style={{ color: 'var(--text-muted)' }}>قيد الفحص:</span>
            <strong style={{ color: '#0284c7', fontSize: '14px' }}>{stats.pendingCount}</strong>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '6px 14px',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '9px',
              fontSize: '12.5px',
              fontWeight: 700,
            }}
          >
            <CreditCard size={15} color="#dc2626" />
            <span style={{ color: 'var(--text-muted)' }}>ديون غير مسددة:</span>
            <strong style={{ color: '#dc2626', fontSize: '14px' }}>
              {stats.debtTotal.toLocaleString('en-US')} {currency}
            </strong>
          </div>

          <button
            type="button"
            onClick={loadData}
            title="تحديث السجلات"
            style={{
              width: '34px',
              height: '34px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-muted)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={15} />
          </button>
        </div>
      </header>

      {/* 2. Split Workspace Panels (Right: Master Queue | Left: Active Patient & Results Table) */}
      <div
        className="patients-split-container"
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'row',
          gap: '12px',
          padding: '10px 16px 14px 16px',
          overflow: 'hidden',
          minHeight: 0,
        }}
      >
        {/* RIGHT PANEL: Master List of Patients & Samples (~370px) */}
        <section
          className={`patients-master-panel${mobileView === 'DETAIL' && activeVisit ? ' patients-mobile-hidden' : ''}`}
          style={{
            width: '370px',
            minWidth: '370px',
            height: '100%',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '12px',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            boxShadow: 'var(--shadow-card)',
          }}
        >
          {/* Search Input & Filter Pills */}
          <div
            style={{
              padding: '12px',
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              flexShrink: 0,
            }}
          >
            <div style={{ position: 'relative' }}>
              <Search
                size={16}
                color="var(--text-muted)"
                style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث باسم المريض، الهاتف، أو رقم العينة..."
                style={{
                  width: '100%',
                  height: '38px',
                  padding: '0 12px 0 34px',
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

            {/* Filter Pills */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              {[
                { id: 'ALL', label: 'الكل' },
                { id: 'TODAY', label: 'اليوم' },
                { id: 'PENDING', label: 'قيد الفحص' },
                { id: 'DEBT', label: 'عليه دين' },
              ].map((f) => {
                const active = activeFilter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setActiveFilter(f.id as any);
                      setPage(1);
                    }}
                    style={{
                      flex: 1,
                      padding: '5px 8px',
                      borderRadius: '999px',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      border: active ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
                      backgroundColor: active ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                      color: active ? '#0f766e' : 'var(--text-muted)',
                      transition: 'all 0.12s ease',
                    }}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scrollable Cards List */}
          <div
            ref={patientListContainerRef}
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: '10px',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
            }}
          >
            {loading ? (
              <div style={{ padding: '40px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
                جاري تحميل السجلات...
              </div>
            ) : filteredVisits.length === 0 ? (
              <div style={{ padding: '40px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
                لا توجد سجلات مطابقة للبحث
              </div>
            ) : (
              <>
                {displayedVisits.map((visit) => {
                  const isSelected = Boolean(
                    activeVisit &&
                      (activeVisit.sampleId === visit.sampleId ||
                        visit._groupSampleIds.includes(activeVisit.sampleId) ||
                        (activePatientId && (visit.patient?.id || visit.rawSample?.patientId) === activePatientId))
                  );
                  const isCompleted = isCompletedStatus(visit.sampleStatus);
                  const hasDebt = visit._groupHasDebt || visit.remainingAmount > 0;
                  const patientVisitsCount = visit._groupVisitCount;
                  const testSummary = visit.tests
                    .slice(0, 4)
                    .map((t: any) => t.test?.code || t.test?.name || 'فحص')
                    .join(' , ');

                  return (
                    <div
                      key={visit._patientGroupKey}
                      data-patient-card-sample-id={visit.sampleId}
                      data-patient-selected={isSelected ? 'true' : 'false'}
                      onClick={() => {
                        userExplicitSelectionRef.current = true;
                        setSelectedSampleId(visit.sampleId);
                        setMobileView('DETAIL');
                      }}
                      style={{
                        padding: '11px 12px',
                        borderRadius: '10px',
                        border: isSelected ? '2px solid #0f766e' : '1px solid var(--border-color)',
                        backgroundColor: isSelected ? 'rgba(15, 118, 110, 0.06)' : 'var(--bg-card)',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        transition: 'all 0.12s ease',
                      }}
                    >
                      {/* Patient Info (Right side in RTL) */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                        <div
                          style={{
                            width: '36px',
                            height: '36px',
                            borderRadius: '999px',
                            backgroundColor: isSelected ? '#0f766e' : 'var(--bg-input)',
                            color: isSelected ? '#ffffff' : 'var(--text-muted)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                            fontWeight: 800,
                            fontSize: '13px',
                          }}
                        >
                          <User size={17} />
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span
                              style={{
                                fontSize: '13.5px',
                                fontWeight: 800,
                                color: 'var(--text-main)',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {visit.patient?.name || 'مريض'}
                            </span>
                            <span
                              style={{
                                fontSize: '11px',
                                fontWeight: 800,
                                padding: '1px 7px',
                                borderRadius: '999px',
                                backgroundColor: 'rgba(15, 118, 110, 0.12)',
                                color: '#0f766e',
                                flexShrink: 0,
                              }}
                            >
                              #{visit.sampleNumber}
                            </span>
                            <span
                              style={{
                                fontSize: '10px',
                                fontWeight: 800,
                                padding: '1px 6px',
                                borderRadius: '999px',
                                backgroundColor: patientVisitsCount > 1 ? 'rgba(15, 118, 110, 0.12)' : 'var(--bg-input)',
                                color: patientVisitsCount > 1 ? '#0f766e' : 'var(--text-muted)',
                                border: '1px solid var(--border-color)',
                                flexShrink: 0,
                              }}
                            >
                              {patientVisitsCount} {patientVisitsCount === 1 ? 'زيارة' : 'زيارات'}
                            </span>
                          </div>
                          <div
                            style={{
                              fontSize: '11.5px',
                              color: 'var(--text-muted)',
                              fontWeight: 600,
                              marginTop: '3px',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {testSummary || 'بدون فحوصات'}
                          </div>
                        </div>
                      </div>

                      {/* Status Badges (Left side in RTL) */}
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px', flexShrink: 0 }}>
                        <span
                          style={{
                            fontSize: '11px',
                            fontWeight: 800,
                            padding: '2px 9px',
                            borderRadius: '999px',
                            backgroundColor: isCompleted ? '#dcfce7' : '#e0f2fe',
                            color: isCompleted ? '#15803d' : '#0369a1',
                          }}
                        >
                          {isCompleted ? 'مكتمل' : 'قيد الفحص'}
                        </span>
                        {hasDebt && (
                          <span
                            style={{
                              fontSize: '10.5px',
                              fontWeight: 800,
                              padding: '2px 8px',
                              borderRadius: '999px',
                              backgroundColor: '#fee2e2',
                              color: '#b91c1c',
                            }}
                          >
                            غير مسدد
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
                {(totalPages > 1 || totalSamples > 0) && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      padding: '8px 6px 4px 6px',
                      borderTop: '1px solid var(--border-subtle)',
                      marginTop: '4px',
                    }}
                  >
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '5px 10px',
                        borderRadius: '8px',
                        border: '1px solid var(--border-color)',
                        backgroundColor: 'var(--bg-input)',
                        color: page <= 1 ? 'var(--text-muted)' : 'var(--text-main)',
                        opacity: page <= 1 ? 0.5 : 1,
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: page <= 1 ? 'not-allowed' : 'pointer',
                      }}
                    >
                      <ChevronRight size={14} />
                      <span>السابق</span>
                    </button>

                    <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)' }}>
                      صفحة {page} من {totalPages} • ({totalSamples})
                    </span>

                    <button
                      type="button"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '5px 10px',
                        borderRadius: '8px',
                        border: '1px solid var(--border-color)',
                        backgroundColor: 'var(--bg-input)',
                        color: page >= totalPages ? 'var(--text-muted)' : 'var(--text-main)',
                        opacity: page >= totalPages ? 0.5 : 1,
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: page >= totalPages ? 'not-allowed' : 'pointer',
                      }}
                    >
                      <span>التالي</span>
                      <ChevronLeft size={14} />
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </section>

        {/* LEFT PANEL: Selected Patient Info + Editable Results Table + Bottom Action Bar */}
        <section
          className={`patients-detail-panel${mobileView === 'LIST' && activeVisit ? ' patients-mobile-hidden' : ''}`}
          style={{
            flex: 1,
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            overflow: 'hidden',
            minWidth: 0,
          }}
        >
          {activeVisit && (
            <button
              type="button"
              className="mobile-only-flex"
              onClick={() => setMobileView('LIST')}
              style={{
                display: 'none',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                padding: '8px 14px',
                borderRadius: '10px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-card)',
                color: '#0f766e',
                fontSize: '13px',
                fontWeight: 800,
                cursor: 'pointer',
                flexShrink: 0,
              }}
            >
              <ChevronRight size={16} />
              <span>العودة لقائمة المرضى والعينات</span>
            </button>
          )}
          {!activeVisit ? (
            <div
              style={{
                flex: 1,
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
                borderRadius: '12px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--text-muted)',
                gap: '10px',
              }}
            >
              <FileText size={40} strokeWidth={1.5} />
              <div style={{ fontSize: '15px', fontWeight: 800 }}>اختر مريضاً من القائمة على اليمين لعرض وتعديل نتائجه</div>
            </div>
          ) : (
            <>
              {/* Top Patient Card (Matching Mockup) */}
              <div
                className="patients-visit-card-header"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '12px',
                  padding: '12px 18px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexShrink: 0,
                  boxShadow: 'var(--shadow-card)',
                }}
              >
                {/* Right: Avatar + Name + Age + Phone */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: '46px',
                      height: '46px',
                      borderRadius: '999px',
                      backgroundColor: 'var(--bg-input)',
                      border: '1px solid var(--border-color)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#0f766e',
                    }}
                  >
                    <User size={24} />
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 900, color: 'var(--text-main)' }}>
                        {activeVisit.patient?.name}
                      </h2>
                      <span
                        style={{
                          fontSize: '12px',
                          fontWeight: 800,
                          padding: '2px 9px',
                          borderRadius: '999px',
                          backgroundColor: 'rgba(15, 118, 110, 0.12)',
                          color: '#0f766e',
                        }}
                      >
                        عينة #{activeVisit.sampleNumber}
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowPatientHistoryModal(true)}
                        title="عرض ملف المريض وسجل الزيارات السابقة والتحاليل"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          fontSize: '11.5px',
                          fontWeight: 800,
                          padding: '2px 10px',
                          borderRadius: '999px',
                          backgroundColor: currentPatientVisits.length > 1 ? '#0f766e' : 'var(--bg-input)',
                          color: currentPatientVisits.length > 1 ? '#ffffff' : 'var(--text-main)',
                          border: '1px solid var(--border-color)',
                          cursor: 'pointer',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        <FolderOpen size={13} />
                        <span>ملف المريض ({currentPatientVisits.length} {currentPatientVisits.length === 1 ? 'زيارة' : 'زيارات'})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowAddTestModal(true)}
                        title="إضافة فحص جديد لهذه الزيارة"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          fontSize: '11.5px',
                          fontWeight: 800,
                          padding: '3px 11px',
                          borderRadius: '999px',
                          backgroundColor: '#0284c7',
                          color: '#ffffff',
                          border: 'none',
                          cursor: 'pointer',
                          boxShadow: '0 1px 4px rgba(2, 132, 199, 0.25)',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        <Plus size={13} />
                        <span>➕ إضافة فحص</span>
                      </button>
                      {(() => {
                        const hasAnyPrior = (activeVisit.tests || []).some((t: any) => {
                          if (Boolean(t.previousValue)) return true;
                          if (isCbcTest(t) && currentPatientVisits.length > 1) return true;
                          if (currentPatientVisits.length > 1) {
                            const tCode = (t.test?.code || t.code || '').toUpperCase().trim();
                            const tName = (t.test?.name || t.name || '').toLowerCase().trim();
                            const curTime = new Date(activeVisit.collectionTime).getTime();
                            for (const pv of currentPatientVisits) {
                              if (pv.sampleId === activeVisit.sampleId) continue;
                              if (new Date(pv.collectionTime).getTime() >= curTime) continue;
                              const pt = (pv.tests || []).find(
                                (x: any) =>
                                  x.testId === (t.testId || t.id) ||
                                  (tCode && (x.test?.code || x.code || '').toUpperCase().trim() === tCode) ||
                                  (tName && (x.test?.name || x.name || '').toLowerCase().trim() === tName)
                              );
                              if (pt && pt.resultValue && String(pt.resultValue).trim() !== '') return true;
                            }
                          }
                          return false;
                        });
                        const allPriorHidden =
                          (activeVisit.tests || []).length > 0 &&
                          (activeVisit.tests || []).every((t: any) => (t as any).includePrevious === false);
                        if (!hasAnyPrior) return null;
                        return (
                          <button
                            type="button"
                            onClick={() => handleTogglePreviousResult(activeVisit.sampleId, 'ALL', !allPriorHidden)}
                            title={
                              allPriorHidden
                                ? 'اضغط لإظهار النتائج السابقة في التقرير المطبوع'
                                : 'اضغط لإخفاء النتائج السابقة من التقرير المطبوع'
                            }
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              fontSize: '11.5px',
                              fontWeight: 800,
                              padding: '3px 11px',
                              borderRadius: '999px',
                              backgroundColor: allPriorHidden ? 'rgba(239, 68, 68, 0.1)' : '#eff6ff',
                              color: allPriorHidden ? '#dc2626' : '#1d4ed8',
                              border: allPriorHidden ? '1px solid rgba(239, 68, 68, 0.35)' : '1px solid #bfdbfe',
                              cursor: 'pointer',
                              transition: 'all 0.15s ease',
                            }}
                          >
                            <span>
                              {allPriorHidden ? '📊 النتيجة السابقة: مخفية (الحالية فقط)' : '📊 النتيجة السابقة: ظاهرة'}
                            </span>
                          </button>
                        );
                      })()}
                      <button
                        type="button"
                        onClick={handleOpenEditPatient}
                        title="تعديل بيانات المريض"
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: 'var(--text-muted)',
                          cursor: 'pointer',
                          padding: '4px',
                        }}
                      >
                        <Edit3 size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteSampleId(activeVisit.sampleId)}
                        title="حذف العينة"
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: '#ef4444',
                          cursor: 'pointer',
                          padding: '4px',
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '12px',
                        fontSize: '12.5px',
                        color: 'var(--text-muted)',
                        fontWeight: 600,
                        marginTop: '4px',
                      }}
                    >
                      <span>
                        العمر:{' '}
                        {(() => {
                          const resolvedYears = activeVisit.patient?.ageYears ?? activeVisit.patient?.age;
                          const formatted = formatClinicalAge({
                            ageYears: resolvedYears,
                            ageMonths: activeVisit.patient?.ageMonths,
                            ageDays: activeVisit.patient?.ageDays,
                            birthDate: activeVisit.patient?.birthDate,
                          });
                          return formatted && formatted !== '-'
                            ? formatted
                            : resolvedYears != null
                              ? `${resolvedYears} سنة`
                              : '-';
                        })()}
                      </span>
                      <span>•</span>
                      <span>الجنس: {activeVisit.patient?.gender || 'ذكر'}</span>
                      {activeVisit.patient?.phone && (
                        <>
                          <span>•</span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            <Phone size={12} />
                            {activeVisit.patient.phone}
                          </span>
                        </>
                      )}
                      <span>•</span>
                      <span>التاريخ: {formatEnglishDate(activeVisit.collectionTime)}</span>
                    </div>
                  </div>
                </div>

                {/* Left: Financial Status Badge */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div
                    onClick={handleOpenPayModal}
                    title="انقر لتسديد المتبقي أو تعديل المبلغ المستلم"
                    style={{
                      padding: '8px 14px',
                      borderRadius: '10px',
                      backgroundColor: activeVisit.remainingAmount > 0 ? '#fef2f2' : '#f0fdf4',
                      border: activeVisit.remainingAmount > 0 ? '1px solid #fecaca' : '1px solid #bbf7d0',
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    <div
                      style={{
                        fontSize: '11px',
                        fontWeight: 700,
                        color: activeVisit.remainingAmount > 0 ? '#991b1b' : '#166534',
                      }}
                    >
                      {activeVisit.remainingAmount > 0 ? 'المتبقي غير المسدد' : 'الحالة المالية'}
                    </div>
                    <div
                      style={{
                        fontSize: '14px',
                        fontWeight: 900,
                        color: activeVisit.remainingAmount > 0 ? '#dc2626' : '#15803d',
                      }}
                    >
                      {activeVisit.remainingAmount > 0
                        ? `${activeVisit.remainingAmount.toLocaleString('en-US')} ${currency}`
                        : `مسدد بالكامل (${activeVisit.finalAmount.toLocaleString('en-US')} ${currency})`}
                    </div>
                  </div>
                </div>
              </div>

              {currentPatientVisits.length > 1 && (
                <div
                  dir="rtl"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '10px',
                    padding: '6px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    overflowX: 'auto',
                    flexShrink: 0,
                  }}
                >
                  <span style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-muted)', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <History size={13} color="#0f766e" />
                    <span>زيارات المريض ({currentPatientVisits.length}):</span>
                  </span>
                  {currentPatientVisits.map((pv) => {
                    const isCurrent = pv.sampleId === activeVisit.sampleId;
                    return (
                      <button
                        key={pv.sampleId}
                        type="button"
                        onClick={() => setSelectedSampleId(pv.sampleId)}
                        style={{
                          padding: '3px 10px',
                          borderRadius: '999px',
                          fontSize: '11.5px',
                          fontWeight: 800,
                          whiteSpace: 'nowrap',
                          cursor: 'pointer',
                          border: isCurrent ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
                          backgroundColor: isCurrent ? '#0f766e' : 'var(--bg-input)',
                          color: isCurrent ? '#ffffff' : 'var(--text-main)',
                          transition: 'all 0.12s ease',
                        }}
                      >
                        عينة #{pv.sampleNumber} • {formatEnglishDate(pv.collectionTime)}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Middle Results Table Card + Bottom Sticky Action Bar */}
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
                  minHeight: 0,
                }}
              >
                {/* Table Header Title */}
                <div
                  style={{
                    padding: '10px 16px',
                    borderBottom: '1px solid var(--border-subtle)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '8px',
                    flexShrink: 0,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '14px', fontWeight: 800, color: 'var(--text-main)' }}>
                      النتائج ({activeVisit.tests.length} فحوصات)
                    </span>
                    {(() => {
                      const sel = resolvePrintableSelection(activeVisit, true);
                      return (
                        <span
                          style={{
                            fontSize: '11.5px',
                            fontWeight: 700,
                            padding: '2px 9px',
                            borderRadius: '999px',
                            backgroundColor: 'rgba(15, 118, 110, 0.1)',
                            color: '#0f766e',
                          }}
                        >
                          محدّد للطباعة: {sel.selectedCount}/{sel.totalCount} (جاهز بنتيجة: {sel.completedIds.length})
                        </span>
                      );
                    })()}
                    {conflicts.length > 0 && (
                      <button type="button" role="alert" style={{ color: '#991b1b', background: '#fef2f2', padding: 8 }}
                        onClick={async () => {
                          const discard = await confirm({
                            title: 'مراجعة تغييرات متعارضة',
                            message: 'هل تريد تحميل النسخة المحفوظة والتخلي عن التعديلات المحلية لهذه الزيارة؟',
                            confirmText: 'تحميل المحفوظ', cancelText: 'الاحتفاظ بمسودتي', variant: 'danger',
                          });
                          if (!discard) return;
                          dirtyResults.current.clear();
                          dirtyContext.current = false;
                          setPatientsFormulaInputs({});
                          setReviewTick(n => n + 1);
                        }}>
                        تعارض في {conflicts.join('، ')} • الحفظ متوقف • عرض المحفوظ
                      </button>
                    )}
                    {isActiveVisitLocked && (
                      <>
                        <span
                          title="التقرير مقفول سريرياً بعد الطباعة أو الاعتماد؛ يمكنك إضافة فحوصات إلحاقية أو استخدام التعديل الرسمي (Amend)"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '3px 10px',
                            borderRadius: '999px',
                            backgroundColor: 'rgba(217, 119, 6, 0.14)',
                            border: '1px solid rgba(217, 119, 6, 0.35)',
                            color: '#b45309',
                            fontSize: '11.5px',
                            fontWeight: 800,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          🔒 مقفولة بعد الطباعة
                          {Number(activeVisit.rawSample?.reportVersion || 1) > 1
                            ? ` (Rev #${Number(activeVisit.rawSample.reportVersion)})`
                            : ''}
                        </span>
                        {canOverridePostPrintLock && (
                          <button
                            type="button"
                            onClick={handleOpenAmendModal}
                            title="تعديل رسمي للتقرير المطبوع مع ذكر السبب وتحديث رقم النسخة"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '3px 10px',
                              borderRadius: '999px',
                              backgroundColor: 'rgba(15, 118, 110, 0.12)',
                              border: '1px solid rgba(15, 118, 110, 0.35)',
                              color: '#0f766e',
                              fontSize: '11.5px',
                              fontWeight: 800,
                              cursor: 'pointer',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            🔓 تعديل رسمي (Amend)
                          </button>
                        )}
                      </>
                    )}
                    {(Number(activeVisit.rawSample?.printCount || 0) > 0 ||
                      Boolean(activeVisit.rawSample?.printedAt) ||
                      Number(activeVisit.rawSample?.reportVersion || 1) > 1 ||
                      Boolean(activeVisit.rawSample?.deliveredAt)) && (
                      <button
                        type="button"
                        onClick={() => void handleOpenReportHistory()}
                        title="عرض تاريخ نسخ وتعديلات التقرير الطبي وعدد الطبعات والتسليم"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          padding: '3px 10px',
                          borderRadius: '999px',
                          backgroundColor: 'rgba(2, 132, 199, 0.1)',
                          border: '1px solid rgba(2, 132, 199, 0.32)',
                          color: '#0284c7',
                          fontSize: '11.5px',
                          fontWeight: 800,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <History size={12} />
                        <span>
                          سجل النسخ
                          {Number(activeVisit.rawSample?.reportVersion || 1) > 1
                            ? ` (Rev #${Number(activeVisit.rawSample.reportVersion)})`
                            : ''}
                        </span>
                      </button>
                    )}
                  </div>
                  <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600 }}>
                    ارفع العلامة عن أي فحص لاستبعاده من الطباعة (الفحوصات بدون نتيجة لا تُطبع)
                  </span>
                </div>

                {/* Smart Clinical Context Bar (only renders when visit includes conditional/hormonal tests) */}
                {activeVisit.tests.length > 0 && (
                  <div style={{ padding: '6px 14px 2px', flexShrink: 0 }}>
                    <ClinicalContextBar
                      tests={activeVisit.tests.map((st: any) => st.test || st)}
                      patient={{
                        gender: activeVisit.patient?.gender,
                        ageYears: activeVisit.patient?.ageYears ?? activeVisit.patient?.age,
                        ageMonths: activeVisit.patient?.ageMonths,
                        ageDays: activeVisit.patient?.ageDays,
                        birthDate: activeVisit.patient?.birthDate || undefined,
                      }}
                      value={sampleClinicalContext}
                      onChange={handleSampleClinicalContextChange}
                      disabled={isActiveVisitLocked && !canOverridePostPrintLock}
                      compact
                    />
                  </div>
                )}

                {/* Scrollable LTR Results Table */}
                <div className="table-wrapper patients-results-table-wrap" style={{ flex: 1, minHeight: '160px', overflowY: 'auto', padding: '0 12px' }} dir="ltr">
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13.5px' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)', fontSize: '12px' }}>
                        <th style={{ textAlign: 'left', padding: '10px 8px', fontWeight: 700 }}>Test Name</th>
                        <th style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 700, width: '220px' }}>Result</th>
                        <th style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 700 }}>Units</th>
                        <th style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 700 }}>Reference Range</th>
                        <th style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 700, width: '175px' }}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                            <span>Status</span>
                            {(() => {
                              const allChecked =
                                activeVisit.tests.length > 0 &&
                                activeVisit.tests.every((st: any) =>
                                  isTestSelectedForPrint(activeVisit.sampleId, String(st.testId || st.id))
                                );
                              return (
                                <label
                                  title={allChecked ? 'إلغاء تحديد الكل للطباعة' : 'تحديد كل الفحوصات للطباعة'}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    cursor: 'pointer',
                                    fontSize: '11px',
                                    fontWeight: 800,
                                    color: '#0f766e',
                                  }}
                                >
                                  <input
                                    type="checkbox"
                                    checked={allChecked}
                                    onChange={(e) => toggleAllTestsForPrint(activeVisit, e.target.checked)}
                                    style={{
                                      width: '15px',
                                      height: '15px',
                                      accentColor: '#0f766e',
                                      cursor: 'pointer',
                                    }}
                                  />
                                  <span>طباعة</span>
                                </label>
                              );
                            })()}
                          </div>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {(() => {
                        const renderVisitTestRow = (st: any) => {
                          const key = st.testId || st.id;
                          const code = st.test?.code || '';
                          const name = st.test?.name || code || 'Test';
                          const displayName = formatTestDisplayName(st.test?.name, code) || code || 'Test';
                          const unit = st.unit || st.test?.unit || '-';
                          const pCtx = {
                            gender: activeVisit.patient?.gender,
                            age: activeVisit.patient?.ageYears ?? activeVisit.patient?.age,
                            birthDate: activeVisit.patient?.birthDate || undefined,
                            clinicalContext: sampleClinicalContext,
                          };
                          const rRangesArr = Array.isArray(st.test?.referenceRanges)
                            ? filterRangesForPatientDisplay(st.test.referenceRanges, pCtx)
                            : [];
                          const resolvedRef = (st as any).resolvedRef;
                          const formattedRangesArr =
                            rRangesArr.length > 0
                              ? rRangesArr
                                  .map((r: any) => {
                                    const hasLow = r.low !== null && r.low !== undefined && String(r.low).trim() !== '';
                                    const hasHigh = r.high !== null && r.high !== undefined && String(r.high).trim() !== '';
                                    const txt =
                                      hasLow && hasHigh
                                        ? `${r.low} - ${r.high}`
                                        : hasLow
                                          ? `>= ${r.low}`
                                          : hasHigh
                                            ? `<= ${r.high}`
                                            : r.text || r.rangeText || '';
                                    if (!txt) return '';
                                    const engLbl = normalizeStandardRangeLabelToEnglish(r.label);
                                    return engLbl && !isGenericReferenceRangeLabel(engLbl) ? `${engLbl}: ${txt}` : txt;
                                  })
                                  .filter(Boolean)
                                  .join('\n')
                              : '';

                          const val = editedResults[key] !== undefined ? editedResults[key] : (st.resultValue || '');
                          const specialType = isSpecialFormTest(code, name);
                          const customSimpleRecord = !specialType
                            ? resolveCustomSimpleFormForTest({ ...st, id: key, code, name, resultValue: val }, labProfile)
                            : null;
                          const isCustomSimpleForm = Boolean(
                            !specialType && (customSimpleRecord || parseCustomSimpleFormResult(val))
                          );
                          const isCustomSimpleCompleted =
                            isCustomSimpleForm && hasEffectiveCustomSimpleFormResult(val);
                          const customSimpleSummary = isCustomSimpleCompleted
                            ? summarizeCustomSimpleFormResult(val, customSimpleRecord?.activeDefinition)
                            : '';

                          // Determine status badge via shared domain + qualitative classifiers
                          const testObj = st.test || { id: key, code, name, unit, refRangeText: st.test?.refRangeText || st.referenceRange || '-' };
                          const classification = classifyResultRange(val, testObj, pCtx);

                          const refRange =
                            (classification.appliedConditionLabel && classification.matchedRangeText
                              ? `${classification.appliedConditionLabel}: ${classification.matchedRangeText}`
                              : '') ||
                            (rRangesArr.length > 0
                              ? (rRangesArr.length === 1 || (resolvedRef?.matched && !classification.requiresClinicalContext)) &&
                                resolvedRef?.rangeText &&
                                resolvedRef.rangeText !== '-'
                                ? resolvedRef.rangeText
                                : formattedRangesArr
                              : '') ||
                            (resolvedRef?.rangeText && resolvedRef.rangeText !== '-' ? resolvedRef.rangeText : '') ||
                            (st.test?.refRangeLow != null &&
                            st.test?.refRangeHigh != null &&
                            String(st.test.refRangeLow).trim() !== '' &&
                            String(st.test.refRangeHigh).trim() !== ''
                              ? `${st.test.refRangeLow} - ${st.test.refRangeHigh}`
                              : '') ||
                            st.test?.refRangeText ||
                            st.test?.referenceRange ||
                            st.referenceRange ||
                            '-';

                          const trimmedVal = String(val || '').trim();
                          const manualOverride: ManualFlagOverride =
                            manualFlagOverrides[key] ?? parseManualFlagOverride(st.technicianNotes);
                          const antibodySubfields = !specialType ? (getAntibodySubfields(testObj) || undefined) : undefined;
                          const qualOptions = !specialType ? getQualitativeOptionsForTest(testObj) : null;
                          const qualKind = getQualitativeTestKind(testObj);
                          const isHybridQual = isHybridQualitativeNumericTest(testObj);
                          const qualEval = trimmedVal
                            ? evaluateQualitativeResult(val, testObj, {
                                manualOverride,
                                technicianNotes: st.technicianNotes,
                              })
                            : null;
                          const qualVisualTokens = qualOptions && qualEval ? qualEval.visualTokens : undefined;

                          let statusLabel = 'قيد الفحص';
                          let statusBg = '#f1f5f9';
                          let statusColor = '#64748b';

                          if (trimmedVal) {
                            if (isCustomSimpleForm) {
                              if (!isCustomSimpleCompleted) {
                                statusLabel = 'قيد الفحص';
                                statusBg = '#f1f5f9';
                                statusColor = '#64748b';
                              } else if (manualOverride === 'ABNORMAL') {
                                statusLabel = 'غير طبيعي (يدوي)';
                                statusBg = '#fee2e2';
                                statusColor = '#dc2626';
                              } else if (manualOverride === 'NORMAL') {
                                statusLabel = 'طبيعي (يدوي)';
                                statusBg = '#dcfce7';
                                statusColor = '#15803d';
                              } else if (hasAbnormalCustomSimpleFormResult(val, customSimpleRecord?.activeDefinition)) {
                                statusLabel = 'غير طبيعي (Abnormal)';
                                statusBg = '#fee2e2';
                                statusColor = '#dc2626';
                              } else {
                                statusLabel = 'Normal';
                                statusBg = '#dcfce7';
                                statusColor = '#15803d';
                              }
                            } else if (manualOverride === 'ABNORMAL') {
                              statusLabel = 'غير طبيعي (يدوي)';
                              statusBg = '#fee2e2';
                              statusColor = '#dc2626';
                            } else if (manualOverride === 'NORMAL') {
                              statusLabel = 'طبيعي (يدوي)';
                              statusBg = '#dcfce7';
                              statusColor = '#15803d';
                            } else if (!specialType && !qualOptions && parseClinicalNumericValue(trimmedVal).isNumeric && classification.flag === 'NONE') {
                              statusLabel = classification.requiresClinicalContext ? 'اختر السياق السريري' : 'لا يوجد مدى محدد';
                              if (classification.requiresClinicalContext) {
                                statusBg = '#fef3c7';
                                statusColor = '#b45309';
                              }
                            } else if (qualEval) {
                              if (qualEval.statusLabel) {
                                statusLabel = qualEval.statusLabel;
                                statusBg =
                                  qualEval.visualTokens.backgroundColor !== 'var(--bg-input)'
                                    ? qualEval.visualTokens.backgroundColor
                                    : '#dcfce7';
                                statusColor =
                                  qualEval.visualTokens.color !== 'var(--text-main)'
                                    ? qualEval.visualTokens.color
                                    : '#15803d';
                              } else if (qualEval.isAbnormal) {
                                statusLabel = 'Positive (غير طبيعي)';
                                statusBg = '#fee2e2';
                                statusColor = '#dc2626';
                              } else {
                                statusLabel = 'Normal';
                                statusBg = '#dcfce7';
                                statusColor = '#15803d';
                              }
                            } else {
                              statusLabel = classification.flag === 'HIGH' ? 'High ↑' : classification.flag === 'LOW' ? 'Low ↓' : 'Normal';
                              statusBg = classification.flag === 'HIGH' ? '#fee2e2' : classification.flag === 'LOW' ? '#e0f2fe' : '#dcfce7';
                              statusColor = classification.flag === 'HIGH' ? '#dc2626' : classification.flag === 'LOW' ? '#0284c7' : '#15803d';
                            }
                          }

                          return (
                            <tr key={key} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                              <td style={{ padding: '10px 8px', fontWeight: 700, color: 'var(--text-main)' }}>
                                <div>{displayName}</div>
                                {(() => {
                                  let displayPriorVal = st.previousValue;
                                  let displayPriorDate = st.previousDate;
                                  if (!displayPriorVal && currentPatientVisits.length > 1) {
                                    const curSampleCreated = new Date(activeVisit.collectionTime).getTime();
                                    for (const pv of currentPatientVisits) {
                                      if (pv.sampleId === activeVisit.sampleId) continue;
                                      if (new Date(pv.collectionTime).getTime() >= curSampleCreated) continue;
                                      const pt = (pv.tests || []).find((x: any) =>
                                        x.testId === (st.testId || st.id) ||
                                        (code && (x.test?.code || x.code || '').toUpperCase().trim() === code.toUpperCase().trim()) ||
                                        (name && (x.test?.name || x.name || '').toLowerCase().trim() === name.toLowerCase().trim())
                                      );
                                      if (pt && pt.resultValue && String(pt.resultValue).trim() !== '') {
                                        displayPriorVal = String(pt.resultValue);
                                        displayPriorDate = pv.collectionTime;
                                        break;
                                      }
                                    }
                                  }
                                  if (!displayPriorVal) return null;
                                  const isPrevHidden = (st as any).includePrevious === false;
                                  const formattedPriorVal = String(displayPriorVal).trim().startsWith('{')
                                    ? 'نتيجة سابقة مسجلة'
                                    : displayPriorVal;
                                  return (
                                    <div
                                      dir="rtl"
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '5px',
                                        marginTop: '3px',
                                        flexWrap: 'wrap',
                                      }}
                                    >
                                      <span
                                        style={{
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          gap: '4px',
                                          fontSize: '10.5px',
                                          padding: '1px 6px',
                                          borderRadius: '4px',
                                          backgroundColor: isPrevHidden ? 'rgba(148, 163, 184, 0.15)' : '#eff6ff',
                                          color: isPrevHidden ? '#64748b' : '#1d4ed8',
                                          fontWeight: 700,
                                          opacity: isPrevHidden ? 0.75 : 1,
                                        }}
                                      >
                                        <span style={{ textDecoration: isPrevHidden ? 'line-through' : 'none' }}>
                                          📊 السابق: {formattedPriorVal}{' '}
                                          {displayPriorDate ? `(${formatEnglishDate(displayPriorDate)})` : ''}
                                        </span>
                                        {isPrevHidden && (
                                          <span style={{ fontSize: '10px', color: '#dc2626', fontWeight: 800 }}>
                                            (مخفية من الطباعة)
                                          </span>
                                        )}
                                      </span>
                                      {!isPrevHidden ? (
                                        <button
                                          type="button"
                                          title="إخفاء النتيجة السابقة من التقرير المطبوع"
                                          onClick={() => handleTogglePreviousResult(activeVisit.sampleId, st.id || key, true)}
                                          style={{
                                            border: '1px solid #bfdbfe',
                                            backgroundColor: '#eff6ff',
                                            color: '#dc2626',
                                            borderRadius: '4px',
                                            padding: '0px 5px',
                                            fontSize: '10px',
                                            fontWeight: 800,
                                            cursor: 'pointer',
                                            lineHeight: '16px',
                                          }}
                                        >
                                          ✕
                                        </button>
                                      ) : (
                                        <button
                                          type="button"
                                          title="إعادة إظهار النتيجة السابقة في التقرير"
                                          onClick={() => handleTogglePreviousResult(activeVisit.sampleId, st.id || key, false)}
                                          style={{
                                            border: '1px solid var(--border-color)',
                                            backgroundColor: 'var(--bg-input)',
                                            color: '#0f766e',
                                            borderRadius: '4px',
                                            padding: '0px 6px',
                                            fontSize: '10px',
                                            fontWeight: 800,
                                            cursor: 'pointer',
                                            lineHeight: '16px',
                                          }}
                                        >
                                          👁️ إظهار
                                        </button>
                                      )}
                                    </div>
                                  );
                                })()}
                              </td>

                              <td style={{ padding: '8px', textAlign: 'center' }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                                  {!specialType && !isCustomSimpleForm && qualOptions ? (
                                    <QualitativeResultInput
                                      key={`${activeVisit.sampleId}-${key}`}
                                      value={val}
                                      onChange={(nextVal) => handleResultChange(key, nextVal)}
                                      options={qualOptions}
                                      kind={qualKind}
                                      test={testObj}
                                      isHybrid={isHybridQual}
                                      subfields={antibodySubfields}
                                      visualTokens={qualVisualTokens}
                                      placeholder={isHybridQual ? 'رقم أو نتيجة...' : 'أدخل النتيجة...'}
                                      overrideColors={
                                        manualOverride === 'ABNORMAL'
                                          ? { color: '#dc2626', borderColor: '#ef4444', backgroundColor: 'rgba(239, 68, 68, 0.08)' }
                                          : manualOverride === 'NORMAL'
                                            ? { color: '#10b981', borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-input)' }
                                            : trimmedVal !== '' && Number.isFinite(Number(trimmedVal))
                                              ? {
                                                  color: statusLabel === 'High ↑' ? '#dc2626' : statusLabel === 'Low ↓' ? '#0284c7' : 'var(--text-main)',
                                                  borderColor: statusLabel === 'High ↑' ? '#dc2626' : statusLabel === 'Low ↓' ? '#0284c7' : 'var(--border-color)',
                                                  backgroundColor: 'var(--bg-input)',
                                                }
                                              : undefined
                                      }
                                    />
                                  ) : (
                                  (() => {
                                    const formulaMeta = !specialType ? getFormulaMetadataForTest(st) : null;
                                    const calcMeta = derivedCalcMeta[key];
                                    const isCalcRow = Boolean(
                                      !specialType &&
                                      (st.isCalculated ||
                                        st.test?.isCalculated ||
                                        (formulaMeta && !formulaMeta.bidirectional) ||
                                        Boolean(calcMeta?.formattedValue))
                                    );
                                    const isManualDerived = Boolean(derivedOverrides[key]);
                                    const showFormulaCalcBtn = Boolean(
                                      formulaMeta &&
                                      (!formulaMeta.bidirectional ||
                                        ['LDL', 'INR', 'FREE_TESTO', 'CRCL_24H', 'FLC_RATIO', 'LIGHTS', 'DRVVT_RATIO', 'APCR'].includes(
                                          formulaMeta.formulaId
                                        )) &&
                                      (!calcMeta?.hasRequiredInputsInSample || calcMeta?.isPurelyDerivedFromSample === false)
                                    );
                                    const pHelper = patientsFormulaInputs[key] || {};
                                    const calcTooltip = formulaMeta
                                      ? `${formulaMeta.arabicLabel} (${formulaMeta.expression})${calcMeta?.interpretation ? ` — ${calcMeta.interpretation}` : ''}`
                                      : 'محسوب تلقائياً (اكتب قيمة مباشرة للتعديل اليدوي)';

                                    return (
                                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                          {isCustomSimpleForm ? (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setCustomSimpleModal({
                                                  testId: key,
                                                  testName: name,
                                                  formRecord: customSimpleRecord,
                                                })
                                              }
                                              title={customSimpleSummary || 'انقر لفتح وعرض تفاصيل الفورمة المخصصة'}
                                              style={{
                                                minWidth: '150px',
                                                maxWidth: '220px',
                                                height: '34px',
                                                padding: '0 10px',
                                                borderRadius: '7px',
                                                border: isCustomSimpleCompleted
                                                  ? '1px solid rgba(15, 118, 110, 0.4)'
                                                  : '1px solid rgba(2, 132, 199, 0.4)',
                                                backgroundColor: isCustomSimpleCompleted
                                                  ? 'rgba(15, 118, 110, 0.1)'
                                                  : 'rgba(2, 132, 199, 0.08)',
                                                color: isCustomSimpleCompleted ? '#0f766e' : '#0284c7',
                                                fontWeight: 800,
                                                fontSize: '11.5px',
                                                cursor: 'pointer',
                                                whiteSpace: 'nowrap',
                                                overflow: 'hidden',
                                                textOverflow: 'ellipsis',
                                              }}
                                            >
                                              {isCustomSimpleCompleted ? (customSimpleSummary || 'فورمة مخصصة ✓') : 'ملء الفورمة المخصصة'}
                                            </button>
                                          ) : specialType && trimmedVal.startsWith('{') ? (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setSpecialModal({ type: specialType, testId: key, testCode: code, testName: name })
                                              }
                                              title="انقر لفتح وعرض تفاصيل الفورمة المدخلة"
                                              style={{
                                                width: '120px',
                                                height: '34px',
                                                padding: '0 8px',
                                                borderRadius: '7px',
                                                border: '1px solid rgba(15, 118, 110, 0.35)',
                                                backgroundColor: 'rgba(15, 118, 110, 0.1)',
                                                color: '#0f766e',
                                                fontWeight: 800,
                                                fontSize: '11.5px',
                                                cursor: 'pointer',
                                                whiteSpace: 'nowrap',
                                                overflow: 'hidden',
                                                textOverflow: 'ellipsis',
                                              }}
                                            >
                                              مُدخل بالفورمة ✓
                                            </button>
                                          ) : (
                                          <input
                                            type="text"
                                            value={val}
                                            onChange={(e) => handleResultChange(key, e.target.value)}
                                            placeholder={isCalcRow ? 'Auto' : 'أدخل النتيجة...'}
                                            style={{
                                              width: specialType ? '120px' : isCalcRow ? '120px' : '160px',
                                              height: '34px',
                                              padding: '0 10px',
                                              borderRadius: '7px',
                                              border: '1px solid var(--border-color)',
                                              backgroundColor: isCalcRow && !isManualDerived ? 'var(--bg-card-subtle)' : 'var(--bg-input)',
                                              color: statusLabel === 'High ↑' ? '#dc2626' : statusLabel === 'Low ↓' ? '#0284c7' : 'var(--text-main)',
                                              fontWeight: 800,
                                              fontSize: '13.5px',
                                              textAlign: 'center',
                                              outline: 'none',
                                            }}
                                          />
                                          )}
                                          {isCalcRow && !isManualDerived && trimmedVal !== '' && (
                                            <span
                                              style={{
                                                fontSize: '10px',
                                                fontWeight: 700,
                                                color: '#0d9488',
                                                backgroundColor: 'rgba(13, 148, 136, 0.12)',
                                                border: '1px solid rgba(13, 148, 136, 0.3)',
                                                padding: '2px 6px',
                                                borderRadius: '4px',
                                                whiteSpace: 'nowrap',
                                              }}
                                              title={calcTooltip}
                                            >
                                              تلقائي
                                            </span>
                                          )}
                                          {isCalcRow && isManualDerived && (
                                            <button
                                              type="button"
                                              onClick={() => handleResultChange(key, '', false)}
                                              style={{
                                                fontSize: '10px',
                                                fontWeight: 700,
                                                color: '#d97706',
                                                backgroundColor: 'rgba(217, 119, 6, 0.12)',
                                                border: '1px solid rgba(217, 119, 6, 0.35)',
                                                padding: '2px 6px',
                                                borderRadius: '4px',
                                                cursor: 'pointer',
                                                whiteSpace: 'nowrap',
                                              }}
                                              title="العودة للحساب التلقائي"
                                            >
                                              يدوي
                                            </button>
                                          )}
                                          {showFormulaCalcBtn && formulaMeta && (
                                            <button
                                              type="button"
                                              onClick={() => setOpenPatientsFormulaCalcKey((prev) => (prev === key ? null : key))}
                                              title={`حاسبة ${formulaMeta.arabicLabel} (${formulaMeta.expression})`}
                                              style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                height: '28px',
                                                width: '28px',
                                                borderRadius: '6px',
                                                border: '1px solid rgba(13, 148, 136, 0.35)',
                                                backgroundColor: openPatientsFormulaCalcKey === key ? '#0d9488' : 'rgba(13, 148, 136, 0.1)',
                                                color: openPatientsFormulaCalcKey === key ? '#ffffff' : '#0f766e',
                                                cursor: 'pointer',
                                                flexShrink: 0,
                                              }}
                                            >
                                              <Calculator size={14} />
                                            </button>
                                          )}
                                        </div>
                                        {calcMeta?.invalidReason && openPatientsFormulaCalcKey !== key && (
                                          <span style={{ fontSize: '10px', color: '#dc2626', fontWeight: 600, maxWidth: '240px' }}>
                                            {calcMeta.invalidReason}
                                          </span>
                                        )}
                                        {showFormulaCalcBtn && formulaMeta && openPatientsFormulaCalcKey === key && (
                                          <FormulaHelperPopover
                                            meta={formulaMeta}
                                            values={pHelper}
                                            onChange={(fieldKey, fieldVal) =>
                                              handlePatientsFormulaExtraChange(key, fieldKey, fieldVal)
                                            }
                                            interpretation={calcMeta?.interpretation}
                                            invalidReason={calcMeta?.invalidReason}
                                          />
                                        )}
                                      </div>
                                    );
                                  })()
                                  )}
                                  {!specialType && trimmedVal !== '' && (qualOptions || !Number.isFinite(Number(trimmedVal)) || manualOverride !== 'AUTO') && (
                                    <button
                                      type="button"
                                      onClick={() => handleCyclePatientFlagOverride(key)}
                                      title={
                                        manualOverride === 'ABNORMAL'
                                          ? 'تجاوز يدوي: غير طبيعي (أحمر) — انقر للتحويل إلى طبيعي'
                                          : manualOverride === 'NORMAL'
                                            ? 'تجاوز يدوي: طبيعي — انقر للعودة للتلقائي'
                                            : 'تغيير تلوين النتيجة يدوياً (تلقائي ← غير طبيعي ← طبيعي)'
                                      }
                                      style={{
                                        height: '26px',
                                        minWidth: '26px',
                                        padding: '0 5px',
                                        borderRadius: '6px',
                                        border:
                                          manualOverride === 'ABNORMAL'
                                            ? '1px solid #ef4444'
                                            : manualOverride === 'NORMAL'
                                              ? '1px solid #10b981'
                                              : '1px solid var(--border-color)',
                                        backgroundColor:
                                          manualOverride === 'ABNORMAL'
                                            ? 'rgba(239, 68, 68, 0.14)'
                                            : manualOverride === 'NORMAL'
                                              ? 'rgba(16, 185, 129, 0.14)'
                                              : 'transparent',
                                        color:
                                          manualOverride === 'ABNORMAL'
                                            ? '#dc2626'
                                            : manualOverride === 'NORMAL'
                                              ? '#10b981'
                                              : 'var(--text-muted)',
                                        fontSize: '11px',
                                        fontWeight: 800,
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        flexShrink: 0,
                                        opacity: manualOverride === 'AUTO' ? 0.65 : 1,
                                      }}
                                    >
                                      {manualOverride === 'ABNORMAL' ? '⚑' : manualOverride === 'NORMAL' ? '●' : '⚐'}
                                    </button>
                                  )}
                                  {specialType && (
                                    <button
                                      type="button"
                                      onClick={() => setSpecialModal({ type: specialType, testId: key, testCode: code, testName: name })}
                                      style={{
                                        padding: '6px 12px',
                                        borderRadius: '7px',
                                        backgroundColor: specialType === 'CBC' && val.includes('CBC') ? '#0284c7' : '#0f766e',
                                        color: '#ffffff',
                                        border: 'none',
                                        fontSize: '11px',
                                        fontWeight: 800,
                                        cursor: 'pointer',
                                        whiteSpace: 'nowrap',
                                        boxShadow: specialType === 'CBC' && val.includes('CBC') ? '0 1px 3px rgba(2, 132, 199, 0.4)' : 'none',
                                      }}
                                    >
                                      {specialType === 'CBC'
                                        ? (val.includes('CBC') ? 'عرض CBC (21 فحص)' : 'فورمة CBC')
                                        : 'الفورمة'}
                                    </button>
                                  )}
                                </div>
                              </td>

                              <td style={{ padding: '10px 8px', textAlign: 'center', color: 'var(--text-muted)', fontWeight: 600 }}>
                                {unit}
                              </td>

                              <td style={{ padding: '10px 8px', textAlign: 'center', color: 'var(--text-muted)', fontWeight: 600 }}>
                                {(() => {
                                  const lines = String(refRange || '-')
                                    .split(/\r?\n|\||;/)
                                    .map((s) => normalizeStandardRangeLineToEnglish(s.trim()))
                                    .filter(Boolean);
                                  if (lines.length <= 1) {
                                    return <span dir="ltr">{lines[0] || refRange}</span>;
                                  }
                                  return (
                                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px' }}>
                                      {lines.map((ln, lIdx) => (
                                        <span key={lIdx} dir="ltr" style={{ fontSize: '11.5px', fontWeight: 700 }}>
                                          {ln}
                                        </span>
                                      ))}
                                    </div>
                                  );
                                })()}
                              </td>

                              <td style={{ padding: '10px 8px', textAlign: 'center' }}>
                                <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                                  <span
                                    style={{
                                      display: 'inline-block',
                                      padding: '3px 10px',
                                      borderRadius: '999px',
                                      fontSize: '11.5px',
                                      fontWeight: 800,
                                      backgroundColor: statusBg,
                                      color: statusColor,
                                    }}
                                  >
                                    {statusLabel}
                                  </span>
                                  {(() => {
                                    const isCheckedForPrint = isTestSelectedForPrint(activeVisit.sampleId, String(key));
                                    return (
                                      <input
                                        type="checkbox"
                                        checked={isCheckedForPrint}
                                        onChange={() => toggleTestForPrint(activeVisit.sampleId, String(key))}
                                        aria-label={`تضمين الفحص ${displayName} في الطباعة`}
                                        title={
                                          !trimmedVal
                                            ? 'مؤشّر للطباعة (لن يُطبع حتى يتم إدخال نتيجته)'
                                            : isCheckedForPrint
                                              ? 'مؤشّر للطباعة — ارفع العلامة لاستبعاده من التقرير'
                                              : 'مستبعد من الطباعة — أعد التأشير لتضمينه في التقرير'
                                        }
                                        style={{
                                          width: '17px',
                                          height: '17px',
                                          accentColor: '#0f766e',
                                          cursor: 'pointer',
                                          flexShrink: 0,
                                          margin: '0 2px',
                                          opacity: trimmedVal ? 1 : 0.65,
                                        }}
                                      />
                                    );
                                  })()}
                                  <button
                                    type="button"
                                    title="حذف هذا الفحص من الزيارة"
                                    disabled={deletingTestKey === (st.id || key) || deletingTestKey === st.id}
                                    onClick={() => handleDeleteTestFromVisit(activeVisit, st)}
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      width: '26px',
                                      height: '26px',
                                      borderRadius: '6px',
                                      border: '1px solid rgba(239, 68, 68, 0.25)',
                                      backgroundColor: 'rgba(239, 68, 68, 0.06)',
                                      color: '#ef4444',
                                      cursor: deletingTestKey === (st.id || key) || deletingTestKey === st.id ? 'wait' : 'pointer',
                                      opacity: deletingTestKey === (st.id || key) || deletingTestKey === st.id ? 0.5 : 1,
                                      padding: 0,
                                      flexShrink: 0,
                                      transition: 'all 0.15s ease',
                                    }}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        };

                        return (activeVisit.tests || []).map((st: any) => renderVisitTestRow(st));
                      })()}
                    </tbody>
                  </table>
                </div>

                {/* Sticky Bottom Action Bar directly under results field */}
                <div
                  dir="rtl"
                  className="patients-results-action-bar"
                  style={{
                    padding: '10px 16px',
                    borderTop: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-card)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '10px',
                    flexShrink: 0,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={handleSaveResults}
                      disabled={savingResults}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '7px',
                        minHeight: '38px',
                        padding: '8px 20px',
                        borderRadius: '8px',
                        border: 'none',
                        backgroundColor: '#0f766e',
                        color: '#ffffff',
                        fontSize: '13.5px',
                        fontWeight: 800,
                        cursor: savingResults ? 'wait' : 'pointer',
                        boxShadow: '0 2px 6px rgba(15, 118, 110, 0.25)',
                      }}
                    >
                      <Check size={16} />
                      <span>{savingResults ? 'جاري الحفظ...' : 'حفظ النتائج'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handlePrintReport}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '7px',
                        minHeight: '38px',
                        padding: '8px 20px',
                        borderRadius: '8px',
                        border: 'none',
                        backgroundColor: '#1e293b',
                        color: '#ffffff',
                        fontSize: '13.5px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        boxShadow: '0 2px 6px rgba(30, 41, 59, 0.2)',
                      }}
                    >
                      <Printer size={15} />
                      <span>طباعة التقرير النهائي</span>
                    </button>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={handleDownloadPdf}
                    disabled={exportingPdf}
                    title="حفظ التقرير كملف PDF"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '7px',
                      minHeight: '38px',
                      padding: '8px 14px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '13px',
                      fontWeight: 800,
                      cursor: exportingPdf ? 'wait' : 'pointer',
                    }}
                  >
                    <FileDown size={15} color="#dc2626" />
                    <span>{exportingPdf ? 'جاري التصدير...' : 'حفظ PDF'}</span>
                  </button>

                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                    <button
                      type="button"
                      onClick={() => handleSendWhatsApp()}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '7px',
                        minHeight: '38px',
                        padding: '8px 14px',
                        borderRadius: '8px',
                        border: '1px solid var(--border-color)',
                        backgroundColor: 'var(--bg-input)',
                        color: 'var(--text-main)',
                        fontSize: '13px',
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      <Share2 size={15} color="#16a34a" />
                      <span>{waFormat === 'pdf' ? 'واتساب PDF' : 'واتساب'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setWaFormat((prev) => (prev === 'image' ? 'pdf' : 'image'))}
                      title={waFormat === 'image' ? 'تبديل الإرسال إلى PDF' : 'تبديل الإرسال إلى صورة'}
                      style={{
                        minHeight: '38px',
                        padding: '0 9px',
                        borderRadius: '8px',
                        border: waFormat === 'pdf' ? '1px solid rgba(220, 38, 38, 0.4)' : '1px solid var(--border-color)',
                        backgroundColor: waFormat === 'pdf' ? 'rgba(220, 38, 38, 0.1)' : 'var(--bg-input)',
                        color: waFormat === 'pdf' ? '#dc2626' : 'var(--text-muted)',
                        fontSize: '11.5px',
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      {waFormat === 'pdf' ? 'PDF' : 'صورة'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSendDoctorWhatsApp()}
                      disabled={!activeDoctorInfo.hasPhone || sendingDoctorWa}
                      title={
                        !activeDoctorInfo.hasDoctor
                          ? 'لا يوجد طبيب محيل مرتبط بهذه الزيارة'
                          : !activeDoctorInfo.hasPhone
                            ? `لا يوجد رقم هاتف مسجل للطبيب (${formatReferringDoctorLabel(activeDoctorInfo.name)})`
                            : `إرسال التقرير يدوياً إلى واتساب ${formatReferringDoctorLabel(activeDoctorInfo.name)} (${activeDoctorInfo.rawPhone})`
                      }
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        minHeight: '38px',
                        padding: '8px 13px',
                        borderRadius: '8px',
                        border: activeDoctorInfo.hasPhone
                          ? '1px solid rgba(2, 132, 199, 0.45)'
                          : '1px solid var(--border-color)',
                        backgroundColor: activeDoctorInfo.hasPhone
                          ? 'rgba(2, 132, 199, 0.1)'
                          : 'var(--bg-input)',
                        color: activeDoctorInfo.hasPhone ? '#0284c7' : 'var(--text-dim)',
                        fontSize: '13px',
                        fontWeight: 800,
                        cursor: activeDoctorInfo.hasPhone && !sendingDoctorWa ? 'pointer' : 'not-allowed',
                      }}
                    >
                      {sendingDoctorWa ? <Loader2 size={15} className="animate-spin" /> : <Stethoscope size={15} />}
                      <span>{waFormat === 'pdf' ? 'واتساب الطبيب PDF' : 'واتساب الطبيب'}</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleOpenPayModal}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '7px',
                      minHeight: '38px',
                      padding: '8px 16px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '13px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    <CreditCard size={15} color="#0284c7" />
                    <span>تسديد الحساب</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handlePrintReceipt(activeVisit)}
                    title="طباعة وصل مالي رسمي لغرض الضمان الاجتماعي أو التأمين"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '7px',
                      minHeight: '38px',
                      padding: '8px 16px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '13px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    <Receipt size={15} color="#0284c7" />
                    <span>وصل الضمان</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handlePrintPosReceipt(activeVisit)}
                    disabled={Boolean(printingPosReceiptId)}
                    title="طباعة فاتورة كاشير حرارية مباشرة (80mm / 58mm)"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '7px',
                      minHeight: '38px',
                      padding: '8px 16px',
                      borderRadius: '8px',
                      border: '1px solid rgba(15, 118, 110, 0.4)',
                      backgroundColor: 'rgba(15, 118, 110, 0.08)',
                      color: '#0f766e',
                      fontSize: '13px',
                      fontWeight: 800,
                      cursor: printingPosReceiptId ? 'wait' : 'pointer',
                    }}
                  >
                    {printingPosReceiptId === String(activeVisit?.sampleId || '') ? (
                      <Loader2 size={15} className="animate-spin" color="#0f766e" />
                    ) : (
                      <ReceiptText size={15} color="#0f766e" />
                    )}
                    <span>فاتورة حرارية</span>
                  </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      {/* Quick Payment / Received Amount Adjustment Modal */}
      {showPayModal && activeVisit && (() => {
        const parsedPreview = parsePaymentInput(payAmount);
        const previewRemaining =
          parsedPreview === null
            ? activeVisit.remainingAmount
            : payModalMode === 'ADD_PAYMENT'
              ? Math.max(0, activeVisit.remainingAmount - parsedPreview)
              : Math.max(0, activeVisit.finalAmount - Math.min(activeVisit.finalAmount, parsedPreview));
        const hasDebtNow = activeVisit.remainingAmount > 0;
        return (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              backgroundColor: 'rgba(15, 23, 42, 0.55)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 100,
            }}
          >
            <form
              onSubmit={handleConfirmPayment}
              style={{
                width: '430px',
                maxWidth: '94vw',
                backgroundColor: 'var(--bg-card)',
                borderRadius: '14px',
                border: '1px solid var(--border-color)',
                padding: '20px',
                display: 'flex',
                flexDirection: 'column',
                gap: '14px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900 }}>
                  {payModalMode === 'ADD_PAYMENT'
                    ? `تسديد حساب العينة #${activeVisit.sampleNumber}`
                    : `تعديل المبلغ المستلم للعينة #${activeVisit.sampleNumber}`}
                </h3>
                <button type="button" onClick={() => setShowPayModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}>
                  <X size={18} />
                </button>
              </div>

              <div style={{ fontSize: '13px', color: 'var(--text-muted)', fontWeight: 600 }}>
                المريض: <strong style={{ color: 'var(--text-main)' }}>{activeVisit.patient?.name}</strong>
              </div>

              {/* Financial Summary Strip */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: '8px',
                  backgroundColor: 'var(--bg-card-subtle)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '10px',
                  padding: '10px',
                }}
              >
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 700 }}>الصافي</div>
                  <div style={{ fontSize: '13.5px', fontWeight: 900, color: 'var(--text-main)', direction: 'ltr', unicodeBidi: 'isolate' }}>
                    {activeVisit.finalAmount.toLocaleString('en-US')}
                  </div>
                </div>
                <div style={{ textAlign: 'center', borderRight: '1px solid var(--border-color)', borderLeft: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 700 }}>المستلم حالياً</div>
                  <div style={{ fontSize: '13.5px', fontWeight: 900, color: '#0f766e', direction: 'ltr', unicodeBidi: 'isolate' }}>
                    {activeVisit.paidAmount.toLocaleString('en-US')}
                  </div>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 700 }}>المتبقي (الدين)</div>
                  <div style={{ fontSize: '13.5px', fontWeight: 900, color: hasDebtNow ? '#dc2626' : '#15803d', direction: 'ltr', unicodeBidi: 'isolate' }}>
                    {activeVisit.remainingAmount.toLocaleString('en-US')}
                  </div>
                </div>
              </div>

              {/* Mode Switcher */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '6px',
                  backgroundColor: 'var(--bg-card-subtle)',
                  padding: '4px',
                  borderRadius: '9px',
                  border: '1px solid var(--border-color)',
                }}
              >
                <button
                  type="button"
                  disabled={!hasDebtNow}
                  title={!hasDebtNow ? 'العينة مسددة بالكامل — استخدم «تعديل المبلغ المستلم» لتسجيل دين أو تعديل المبلغ' : 'قبض دفعة إضافية لتقليص الدين المتبقي'}
                  onClick={() => {
                    setPayModalMode('ADD_PAYMENT');
                    setPayAmount(String(activeVisit.remainingAmount));
                  }}
                  style={{
                    padding: '7px 10px',
                    borderRadius: '7px',
                    border: 'none',
                    fontSize: '12.5px',
                    fontWeight: 800,
                    cursor: hasDebtNow ? 'pointer' : 'not-allowed',
                    opacity: hasDebtNow ? 1 : 0.45,
                    backgroundColor: payModalMode === 'ADD_PAYMENT' ? '#0f766e' : 'transparent',
                    color: payModalMode === 'ADD_PAYMENT' ? '#ffffff' : 'var(--text-muted)',
                  }}
                >
                  قبض دفعة على الدين
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPayModalMode('SET_PAID');
                    setPayAmount(String(activeVisit.paidAmount));
                  }}
                  style={{
                    padding: '7px 10px',
                    borderRadius: '7px',
                    border: 'none',
                    fontSize: '12.5px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    backgroundColor: payModalMode === 'SET_PAID' ? '#0f766e' : 'transparent',
                    color: payModalMode === 'SET_PAID' ? '#ffffff' : 'var(--text-muted)',
                  }}
                >
                  تعديل المبلغ المستلم
                </button>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '6px' }}>
                  {payModalMode === 'ADD_PAYMENT'
                    ? `مبلغ الدفعة المستلمة الآن (${currency})`
                    : `إجمالي المبلغ المستلم من الزبون (${currency}) — اكتب 0 للآجل الكامل`}
                </label>
                <input
                  type="text"
                  lang="en"
                  inputMode="numeric"
                  value={payAmount}
                  onFocus={(e) => requestAnimationFrame(() => e.target.select())}
                  onChange={(e) => setPayAmount(toEnglishDigits(e.target.value))}
                  style={{
                    width: '100%',
                    height: '38px',
                    padding: '0 12px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    fontSize: '14px',
                    fontWeight: 800,
                    direction: 'ltr',
                    textAlign: 'center',
                    boxSizing: 'border-box',
                  }}
                />
                <div
                  style={{
                    marginTop: '7px',
                    fontSize: '12px',
                    fontWeight: 700,
                    color: previewRemaining > 0 ? '#dc2626' : '#15803d',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <span>المتبقي (الدين) بعد الحفظ:</span>
                  <strong style={{ direction: 'ltr', unicodeBidi: 'isolate' }}>
                    {previewRemaining.toLocaleString('en-US')} {currency}
                  </strong>
                </div>
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '8px 10px',
                  borderRadius: '8px',
                  border: `1px solid ${
                    printPosAfterPay ? 'rgba(15, 118, 110, 0.45)' : 'var(--border-color)'
                  }`,
                  backgroundColor: printPosAfterPay
                    ? 'rgba(15, 118, 110, 0.08)'
                    : 'var(--bg-card-subtle)',
                  cursor: 'pointer',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  color: 'var(--text-main)',
                }}
              >
                <input
                  type="checkbox"
                  checked={printPosAfterPay}
                  onChange={(e) => setPrintPosAfterPay(e.target.checked)}
                />
                <ReceiptText size={14} color="#0f766e" />
                <span>طباعة فاتورة حرارية بعد القبض</span>
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => setShowPayModal(false)}
                  style={{
                    padding: '8px 16px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    background: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={paying}
                  style={{
                    padding: '8px 20px',
                    borderRadius: '8px',
                    border: 'none',
                    background: '#0f766e',
                    color: '#ffffff',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  {paying
                    ? 'جاري الحفظ...'
                    : payModalMode === 'ADD_PAYMENT'
                      ? 'تأكيد التسديد'
                      : 'حفظ المبلغ المستلم'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Quick Edit Patient Modal */}
      {showEditPatientModal && activeVisit && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 100,
          }}
        >
          <form
            onSubmit={handleSaveEditPatient}
            style={{
              width: '420px',
              backgroundColor: 'var(--bg-card)',
              borderRadius: '14px',
              border: '1px solid var(--border-color)',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900 }}>تعديل بيانات المريض</h3>
              <button type="button" onClick={() => setShowEditPatientModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>الاسم الكامل</label>
              <input
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                onKeyDown={(e) => handleArabicAutoKeyDown(e)}
                style={{ width: '100%', height: '36px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', boxSizing: 'border-box' }}
              />
            </div>
            <div style={{ display: 'flex', gap: '10px' }}>
              <div style={{ flex: 1 }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>العمر (سنة)</label>
                <input
                  type="text"
                  value={editAgeYears}
                  onChange={(e) => setEditAgeYears(e.target.value)}
                  style={{ width: '100%', height: '36px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', boxSizing: 'border-box' }}
                />
              </div>
              <div style={{ flex: 1 }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>الجنس</label>
                <select
                  value={editGender}
                  onChange={(e) => setEditGender(e.target.value)}
                  style={{ width: '100%', height: '36px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', boxSizing: 'border-box' }}
                >
                  <option value="ذكر">ذكر</option>
                  <option value="أنثى">أنثى</option>
                </select>
              </div>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>رقم الهاتف</label>
              <input
                type="text"
                value={editPhone}
                onChange={(e) => setEditPhone(e.target.value)}
                style={{ width: '100%', height: '36px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', boxSizing: 'border-box' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>الطبيب المحول</label>
              <input
                type="text"
                placeholder="مثال: د. أحمد التميمي أو ذاتي..."
                value={editDoctorName}
                onChange={(e) => setEditDoctorName(e.target.value)}
                onKeyDown={(e) => handleArabicAutoKeyDown(e)}
                style={{ width: '100%', height: '36px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', boxSizing: 'border-box' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>الشركة أو جهة الضمان (اختياري)</label>
              <input
                type="text"
                placeholder="مثال: شركة نفط البصرة..."
                value={editCompanyName}
                onChange={(e) => setEditCompanyName(e.target.value)}
                onKeyDown={(e) => handleArabicAutoKeyDown(e)}
                style={{ width: '100%', height: '36px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', boxSizing: 'border-box' }}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
              <button type="button" onClick={() => setShowEditPatientModal(false)} style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid var(--border-color)', cursor: 'pointer' }}>
                إلغاء
              </button>
              <button type="submit" style={{ padding: '8px 20px', borderRadius: '8px', border: 'none', background: '#0f766e', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>
                حفظ التعديلات
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Print Preview Modal */}
      {previewUrl && (
        <PrintPreviewModal
          previewUrl={previewUrl}
          onClose={() => setPreviewUrl(null)}
          onChangeUrl={setPreviewUrl}
          defaultPaperSize={labProfile?.paperSize || 'A4'}
          zIndex={110}
        />
      )}

      {/* Tube Barcode & Phlebotomy Modal */}
      {barcodeModalSampleId && (
        <BarcodePrintModal
          isOpen={true}
          sampleId={barcodeModalSampleId}
          labProfile={labProfile}
          onClose={() => setBarcodeModalSampleId(null)}
          onNotify={(type, msg) => {
            if (type === 'success') toast.success(msg);
            else if (type === 'error') toast.error(msg);
            else if (type === 'warning') toast.warning(msg);
            else toast.info(msg);
          }}
        />
      )}

      {/* Specialized Workstation Modals */}
      {specialModal?.type === 'GUE' && activeVisit && (
        <UrineFormModal
          isOpen={true}
          onClose={() => setSpecialModal(null)}
          patientName={activeVisit.patient?.name || ''}
          sampleNumber={activeVisit.sampleNumber}
          initialData={editedResults[specialModal.testId] || ''}
          onApply={(val: string) => {
            handleResultChange(specialModal.testId, val);
            setSpecialModal(null);
          }}
        />
      )}
      {specialModal?.type === 'GSE' && activeVisit && (
        <GseModal
          isOpen={true}
          onClose={() => setSpecialModal(null)}
          sample={activeVisit.rawSample}
          initialValue={editedResults[specialModal.testId] || ''}
          onSave={(val: string) => {
            handleResultChange(specialModal.testId, val);
            setSpecialModal(null);
          }}
        />
      )}
      {specialModal?.type === 'CBC' && activeVisit && (
        <CbcModal
          isOpen={true}
          onClose={() => setSpecialModal(null)}
          sample={activeVisit.rawSample}
          initialValue={editedResults[specialModal.testId] || ''}
          onSave={(val: string) => {
            handleResultChange(specialModal.testId, val);
            setSpecialModal(null);
          }}
        />
      )}
      {specialModal?.type === 'SFA' && activeVisit && (
        <SemenFormModal
          isOpen={true}
          onClose={() => setSpecialModal(null)}
          patientName={activeVisit.patient?.name || ''}
          sampleNumber={activeVisit.sampleNumber}
          initialData={editedResults[specialModal.testId] || ''}
          onApply={(val: string) => {
            handleResultChange(specialModal.testId, val);
            setSpecialModal(null);
          }}
        />
      )}
      {specialModal?.type === 'MICROBIOLOGY' && activeVisit && (
        <MicrobiologyModal
          isOpen={true}
          onClose={() => setSpecialModal(null)}
          sample={activeVisit.rawSample}
          initialValue={editedResults[specialModal.testId] || ''}
          onSave={(val: string) => {
            handleResultChange(specialModal.testId, val);
            setSpecialModal(null);
          }}
        />
      )}
      {specialModal?.type === 'BHCG' && activeVisit && (
        <BhcgFormModal
          isOpen={true}
          onClose={() => setSpecialModal(null)}
          patientName={activeVisit.patient?.name || ''}
          patientAge={activeVisit.patient?.age || ''}
          initialData={editedResults[specialModal.testId] || ''}
          onApply={(val: string) => {
            handleResultChange(specialModal.testId, val);
            setSpecialModal(null);
          }}
        />
      )}
      {specialModal?.type === 'AMH' && activeVisit && (
        <AmhFormModal
          isOpen={true}
          onClose={() => setSpecialModal(null)}
          patientName={activeVisit.patient?.name || ''}
          patientAge={activeVisit.patient?.age || ''}
          initialData={editedResults[specialModal.testId] || ''}
          onApply={(val: string) => {
            handleResultChange(specialModal.testId, val);
            setSpecialModal(null);
          }}
        />
      )}
      {specialModal && ['BLOOD_FILM', 'BODY_FLUID', 'STONE_ANALYSIS', 'COAG_PROFILE', 'OGTT_CURVE', 'HVS_SWAB'].includes(specialModal.type) && activeVisit && (
        <ClinicalFormWorkstationModal
          isOpen={true}
          onClose={() => setSpecialModal(null)}
          formType={specialModal.type as SpecializedClinicalFormType}
          patientName={activeVisit.patient?.name || ''}
          patientGender={activeVisit.patient?.gender}
          patientAgeYears={activeVisit.patient?.ageYears ?? activeVisit.patient?.age}
          clinicalContext={sampleClinicalContext}
          sampleId={activeVisit.sampleNumber || activeVisit.sampleId}
          testCode={specialModal.testCode}
          testName={specialModal.testName}
          initialJsonValue={editedResults[specialModal.testId] || ''}
          onSave={(jsonString: string) => {
            handleResultChange(specialModal.testId, jsonString);
            setSpecialModal(null);
          }}
        />
      )}
      {customSimpleModal && activeVisit && (
        <CustomSimpleFormEntryModal
          isOpen={true}
          onClose={() => setCustomSimpleModal(null)}
          formRecord={customSimpleModal.formRecord}
          patientName={activeVisit.patient?.name || ''}
          testName={customSimpleModal.testName}
          initialJsonValue={editedResults[customSimpleModal.testId] || ''}
          primaryColor={labProfile?.primaryColor}
          paperSize={labProfile?.paperSize === 'A5' ? 'A5' : 'A4'}
          onSave={(jsonString: string) => {
            handleResultChange(customSimpleModal.testId, jsonString);
            setCustomSimpleModal(null);
          }}
        />
      )}

      {/* Patient Profile & Past Visits Modal */}
      {showPatientHistoryModal && activeVisit && (
        <div
          dir="rtl"
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 120,
            padding: '20px',
            backdropFilter: 'blur(3px)',
          }}
          onClick={() => setShowPatientHistoryModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '16px',
              width: '100%',
              maxWidth: '680px',
              maxHeight: '88vh',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.35)',
              overflow: 'hidden',
            }}
          >
            {/* Header */}
            <div
              style={{
                padding: '16px 20px',
                borderBottom: '1px solid var(--border-color)',
                backgroundColor: 'rgba(15, 118, 110, 0.08)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div
                  style={{
                    width: '38px',
                    height: '38px',
                    borderRadius: '999px',
                    backgroundColor: '#0f766e',
                    color: '#ffffff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <FolderOpen size={20} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900, color: 'var(--text-main)' }}>
                    ملف المريض: {activeVisit.patient?.name}
                  </h3>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
                    إجمالي الزيارات المسجلة: <strong>{currentPatientVisits.length}</strong> {currentPatientVisits.length === 1 ? 'زيارة' : 'زيارات'}
                    {activeVisit.patient?.phone ? ` • هاتف: ${activeVisit.patient.phone}` : ''}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPatientHistoryModal(false)}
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

            {/* Visits List */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {currentPatientVisits.map((visitItem) => {
                const isCurrent = visitItem.sampleId === activeVisit.sampleId;
                const isCompleted = isCompletedStatus(visitItem.sampleStatus);
                return (
                  <div
                    key={visitItem.sampleId}
                    style={{
                      border: isCurrent ? '2px solid #0f766e' : '1px solid var(--border-color)',
                      backgroundColor: isCurrent ? 'rgba(15, 118, 110, 0.04)' : 'var(--bg-input)',
                      borderRadius: '12px',
                      padding: '14px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                    }}
                  >
                    {/* Top Row: Sample #, Date, Status Badges */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontWeight: 900, fontSize: '14px', color: '#0f766e' }}>
                          عينة #{visitItem.sampleNumber}
                        </span>
                        {isCurrent && (
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 800,
                              padding: '2px 8px',
                              borderRadius: '999px',
                              backgroundColor: '#0f766e',
                              color: '#ffffff',
                            }}
                          >
                            الزيارة الحالية
                          </span>
                        )}
                        <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600 }}>
                          تاريخ: {formatEnglishDate(visitItem.collectionTime)}
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span
                          style={{
                            fontSize: '11px',
                            fontWeight: 800,
                            padding: '2px 8px',
                            borderRadius: '999px',
                            backgroundColor: isCompleted ? '#dcfce7' : '#e0f2fe',
                            color: isCompleted ? '#15803d' : '#0369a1',
                          }}
                        >
                          {isCompleted ? 'مكتمل' : 'قيد الفحص'}
                        </span>
                        <span
                          style={{
                            fontSize: '11px',
                            fontWeight: 800,
                            padding: '2px 8px',
                            borderRadius: '999px',
                            backgroundColor: visitItem.remainingAmount > 0 ? '#fee2e2' : '#f0fdf4',
                            color: visitItem.remainingAmount > 0 ? '#dc2626' : '#15803d',
                          }}
                        >
                          {visitItem.remainingAmount > 0 ? `متبقي: ${visitItem.remainingAmount.toLocaleString('en-US')} ${currency}` : 'مسدد'}
                        </span>
                      </div>
                    </div>

                    {/* Middle: Tests & Results Table / Badges */}
                    <div style={{ backgroundColor: 'var(--bg-card)', borderRadius: '8px', padding: '8px 12px', border: '1px solid var(--border-subtle)' }}>
                      <div style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-muted)', marginBottom: '6px' }}>
                        الفحوصات ونتائجها:
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '6px' }}>
                        {visitItem.tests.map((t: any, tIdx: number) => {
                          const tName = formatTestDisplayName(t.test?.name || t.name, t.test?.code || t.code) || t.test?.code || t.code || 'تحليل';
                          const tVal = t.resultValue;
                          const tUnit = t.unit || t.test?.unit || '';
                          return (
                            <div
                              key={tIdx}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                fontSize: '12px',
                                padding: '4px 8px',
                                borderRadius: '6px',
                                backgroundColor: 'var(--bg-input)',
                                border: '1px solid var(--border-subtle)',
                              }}
                            >
                              <span style={{ fontWeight: 700, color: 'var(--text-main)' }}>{tName}:</span>
                              <span
                                style={{
                                  fontWeight: 800,
                                  color: tVal ? (t.isAbnormal ? '#dc2626' : '#0f766e') : 'var(--text-muted)',
                                }}
                                dir="ltr"
                              >
                                {tVal ? `${tVal} ${tUnit}`.trim() : 'قيد الفحص'}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Bottom: Action buttons */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px' }}>
                      {!isCurrent && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSampleId(visitItem.sampleId);
                            setShowPatientHistoryModal(false);
                            toast.info(`تم الانتقال إلى العينة #${visitItem.sampleNumber}`);
                          }}
                          style={{
                            padding: '5px 12px',
                            borderRadius: '6px',
                            border: '1px solid var(--border-color)',
                            backgroundColor: 'var(--bg-card)',
                            color: 'var(--text-main)',
                            fontSize: '11.5px',
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          الانتقال لهذه العينة
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewUrl(buildReceiptUrl(visitItem));
                          setShowPatientHistoryModal(false);
                        }}
                        style={{
                          padding: '5px 12px',
                          borderRadius: '6px',
                          border: '1px solid var(--border-color)',
                          backgroundColor: 'var(--bg-card)',
                          color: 'var(--text-main)',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        <Receipt size={13} color="#0284c7" />
                        <span>وصل ضمان</span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(printingPosReceiptId)}
                        onClick={() => void handlePrintPosReceipt(visitItem)}
                        title="طباعة فاتورة كاشير حرارية مباشرة لهذه العينة"
                        style={{
                          padding: '5px 12px',
                          borderRadius: '6px',
                          border: '1px solid rgba(15, 118, 110, 0.4)',
                          backgroundColor: 'rgba(15, 118, 110, 0.08)',
                          color: '#0f766e',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          cursor: printingPosReceiptId ? 'wait' : 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        {printingPosReceiptId === String(visitItem.sampleId) ? (
                          <Loader2 size={13} className="animate-spin" color="#0f766e" />
                        ) : (
                          <ReceiptText size={13} color="#0f766e" />
                        )}
                        <span>فاتورة حرارية</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const sel = resolvePrintableSelection(visitItem, false);
                          if (sel.completedIds.length === 0) {
                            toast.warning('لا يمكن طباعة هذه العينة: لا توجد نتائج مدخلة فيها بعد.');
                            return;
                          }
                          setPreviewUrl(buildPrintUrl(visitItem, undefined, sel.completedIds));
                          setShowPatientHistoryModal(false);
                        }}
                        style={{
                          padding: '5px 12px',
                          borderRadius: '6px',
                          border: 'none',
                          backgroundColor: '#1e293b',
                          color: '#ffffff',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        <Printer size={13} />
                        <span>طباعة تقرير هذه العينة</span>
                      </button>
                    </div>
                  </div>
                );
              })}

              <PatientArchivedVisitsSection
                patientId={activePatientId}
                paperSize={labProfile?.paperSize || 'A4'}
                onPreviewPrint={(url) => {
                  setPreviewUrl(url);
                  setShowPatientHistoryModal(false);
                }}
              />
            </div>
          </div>
        </div>
      )}

      {activeVisit && showAddTestModal && (
        <AddSampleTestsModal
          isOpen={showAddTestModal}
          onClose={() => setShowAddTestModal(false)}
          sampleId={activeVisit.sampleId}
          sampleNumber={activeVisit.sampleNumber}
          patientName={activeVisit.patient?.name || 'مريض'}
          existingTestIds={activeVisit.tests.map((t: any) => t.testId || t.test?.id || t.id).filter(Boolean)}
          currency={currency}
          isSampleLocked={isActiveVisitLocked}
          canAddOnAfterPrint={canOverridePostPrintLock}
          onSuccess={async (updatedSample, addedCount, paymentMode) => {
            if (updatedSample && updatedSample.id) {
              setSamples((prev) =>
                prev.map((s: any) => (s.id === updatedSample.id ? { ...s, ...updatedSample } : s))
              );
              if (Array.isArray(updatedSample.tests)) {
                setEditedResults((prev) => {
                  const next = { ...prev };
                  updatedSample.tests.forEach((st: any) => {
                    const key = st.testId || st.id;
                    if (next[key] === undefined) {
                      next[key] = st.resultValue ?? '';
                    }
                  });
                  return next;
                });
              }
            }
            const modeText = paymentMode === 'CASH' ? 'تم قبض المبلغ نقداً' : 'تمت إضافة المبلغ للمتبقي (الذمة)';
            toast.success(`تمت إضافة (${addedCount}) فحص جديد للزيارة بنجاح • ${modeText}`);
            void loadData(true);
          }}
        />
      )}

      {reportHistoryModal && (
        <ReportAmendmentsHistoryModal
          sample={reportHistoryModal.sample}
          loading={reportHistoryModal.loading}
          onClose={() => setReportHistoryModal(null)}
        />
      )}

      {amendModalOpen && activeVisit && (
        <div
          dir="rtl"
          onClick={() => !amendingReport && setAmendModalOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 140,
            padding: '20px',
            backdropFilter: 'blur(3px)',
          }}
        >
          <form
            onSubmit={handleSubmitAmendReport}
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: 'var(--bg-card, #ffffff)',
              border: '1px solid var(--border-color, #e2e8f0)',
              borderRadius: '16px',
              width: '100%',
              maxWidth: '520px',
              boxShadow: '0 24px 48px -12px rgba(15, 23, 42, 0.35)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                padding: '16px 20px',
                borderBottom: '1px solid var(--border-color)',
                backgroundColor: 'rgba(217, 119, 6, 0.1)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                  🔓 تعديل رسمي لتقرير مطبوع (Amend Report)
                </h3>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '3px', fontWeight: 600 }}>
                  العينة #{activeVisit.sampleNumber} • النسخة الحالية: Rev #{Number(activeVisit.rawSample?.reportVersion || 1)}
                </div>
              </div>
              <button
                type="button"
                disabled={amendingReport}
                onClick={() => setAmendModalOpen(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', padding: '4px' }}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div
                style={{
                  fontSize: '12.5px',
                  color: 'var(--text-muted)',
                  backgroundColor: 'var(--bg-input)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '10px',
                  padding: '10px 12px',
                  lineHeight: 1.6,
                  fontWeight: 600,
                }}
              >
                سيتم حفظ التعديلات الحالية مع الاحتفاظ بالنسخة السابقة في سجل التعديلات (Audit Trail) ورفع رقم الإصدار تلقائياً.
                يمكنك أيضاً تعطيل القفل التلقائي بالكامل من <strong>الإعدادات › الكادر والصلاحيات</strong>.
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)', marginBottom: '6px' }}>
                  سبب التعديل الرسمي (مطلوب — 5 أحرف على الأقل):
                </label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' }}>
                  {[
                    'تصحيح خطأ إدخال رقمي',
                    'إعادة فحص العينة للتأكيد',
                    'تحديث القيمة بعد المراجعة السريرية',
                    'تعديل بناءً على طلب الطبيب المعالج',
                  ].map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setAmendReason(chip)}
                      style={{
                        padding: '4px 10px',
                        borderRadius: '999px',
                        border: amendReason === chip ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
                        backgroundColor: amendReason === chip ? 'rgba(15, 118, 110, 0.12)' : 'var(--bg-input)',
                        color: amendReason === chip ? '#0f766e' : 'var(--text-main)',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {chip}
                    </button>
                  ))}
                </div>
                <textarea
                  value={amendReason}
                  onChange={(e) => setAmendReason(e.target.value)}
                  rows={3}
                  placeholder="اكتب سبب التعديل الرسمي هنا..."
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '10px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '13px',
                    fontFamily: 'inherit',
                    resize: 'vertical',
                  }}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
                <button
                  type="button"
                  disabled={amendingReport}
                  onClick={() => setAmendModalOpen(false)}
                  style={{
                    padding: '9px 16px',
                    borderRadius: '9px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'transparent',
                    color: 'var(--text-main)',
                    fontSize: '13px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={amendingReport || amendReason.trim().length < 5}
                  style={{
                    padding: '9px 20px',
                    borderRadius: '9px',
                    border: 'none',
                    backgroundColor: amendReason.trim().length < 5 ? '#94a3b8' : '#0f766e',
                    color: '#ffffff',
                    fontSize: '13px',
                    fontWeight: 800,
                    cursor: amendingReport || amendReason.trim().length < 5 ? 'not-allowed' : 'pointer',
                  }}
                >
                  {amendingReport ? 'جاري اعتماد التعديل...' : 'حفظ واعتماد التعديل الرسمي'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal
        isOpen={Boolean(deleteSampleId)}
        title="حذف السجل والعينة"
        message="هل أنت متأكد من حذف هذه العينة نهائياً؟"
        confirmText="نعم، حذف"
        cancelText="إلغاء"
        variant="danger"
        onConfirm={handleDeleteSample}
        onCancel={() => setDeleteSampleId(null)}
      />
      {confirmModal}
    </div>
  );
}

export default function PatientsPage() {
  return (
    <Suspense fallback={<div style={{ padding: '32px', textAlign: 'center' }}>جاري تحميل سجل المرضى والنتائج...</div>}>
      <UnifiedPatientsResultsView defaultFilter="ALL" />
    </Suspense>
  );
}
