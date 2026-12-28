'use client';


import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { usePathname } from 'next/navigation';
import dynamicImport from 'next/dynamic';
import { apiRequest } from '../../lib/api';
import { useToast } from '../../components/Toast';
import { useLab } from '../../components/LabContext';
import {
  Plus,
  Wallet,
  CreditCard,
  Receipt,
  ReceiptText,
  DoorOpen,
  Stethoscope,
  Search,
  Trash2,
  X,
  RefreshCw,
  ArrowUpRight,
  ArrowDownRight,
  Check,
  Printer,
  ChevronLeft,
  ChevronRight,
  Clock,
  TrendingUp,
  Download,
} from 'lucide-react';
import { toEnglishDigits, formatEnglishDate, formatEnglishDateTime, toLocalDayString } from '../../lib/formatters';
import { downloadArabicCsv } from '../../lib/csvExport';
import { formatDoctorDisplayName } from '../../lib/doctorCommissionReport';
import { fetchCurrentAuthSession } from '../../lib/adminAuth';
import { normalizeRoleClient, type StaffRole } from '../../lib/staffRoles';
import { openConfiguredCashDrawer, printSamplePosReceipt } from '../../features/pos-receipt';

const PrintPreviewModal = dynamicImport(
  () => import('../../components/common/PrintPreviewModal'),
  { ssr: false }
);

const ShiftsAndProfitabilityPanel = dynamicImport(
  () => import('../../components/financials/ShiftsAndProfitabilityPanel'),
  { ssr: false }
);

const DoctorCommissionsPanel = dynamicImport(
  () => import('../../components/financials/DoctorCommissionsPanel'),
  { ssr: false }
);

const PosReceiptSettingsPanel = dynamicImport(
  () => import('../../features/pos-receipt').then((m) => m.PosReceiptSettingsPanel),
  { ssr: false }
);

interface FinancialsViewSnapshot {
  ownerScope: boolean;
  timeframe: 'today' | 'week' | 'month' | 'all';
  leftFilter: 'ALL' | 'INCOME' | 'EXPENSE';
  summaryData: {
    income: number;
    expense: number;
    net: number;
    totalDebt: number;
    totalDiscounts: number;
  };
  ledgerRows: any[];
  ledgerTotal: number;
  ledgerTotalPages: number;
  unpaidList: any[];
  unpaidTotal: number;
  unpaidTotalPages: number;
  doctors: any[];
  doctorsLoaded: boolean;
}

let _financialsViewSnapshot: FinancialsViewSnapshot | null = null;

function UnifiedFinancialsView({
  initialRightTab = 'DEBTS',
  initialLeftFilter = 'ALL',
  initialSection = 'OVERVIEW',
}: {
  initialRightTab?: 'DEBTS' | 'DOCTORS';
  initialLeftFilter?: 'ALL' | 'INCOME' | 'EXPENSE';
  initialSection?: 'OVERVIEW' | 'DOCTORS' | 'SHIFTS' | 'PROFITABILITY' | 'POS_PRINTER';
}) {
  const toast = useToast();
  const { labProfile, updateLabProfile } = useLab();
  const currency = labProfile?.currency || 'د.ع';

  const [authResolved, setAuthResolved] = useState(false);
  const [authMode, setAuthMode] = useState<'SINGLE_USER' | 'MULTI_USER'>('SINGLE_USER');
  const [staffRole, setStaffRole] = useState<StaffRole>('OWNER');
  const [isRestrictedLanDevice, setIsRestrictedLanDevice] = useState(false);

  const enforceRoleScope = authMode === 'MULTI_USER' || isRestrictedLanDevice;
  const canViewOwnerFinancials = !enforceRoleScope || staffRole === 'OWNER';
  const canViewDoctorCommissions =
    !enforceRoleScope || staffRole === 'OWNER' || staffRole === 'ACCOUNTANT';
  const canAddDoctor =
    !enforceRoleScope ||
    staffRole === 'OWNER' ||
    staffRole === 'PATHOLOGIST' ||
    staffRole === 'RECEPTION';

  const initialSnap =
    _financialsViewSnapshot &&
    _financialsViewSnapshot.ownerScope === canViewOwnerFinancials &&
    _financialsViewSnapshot.leftFilter === initialLeftFilter
      ? _financialsViewSnapshot
      : null;

  const [activeSection, setActiveSection] = useState<
    'OVERVIEW' | 'DOCTORS' | 'SHIFTS' | 'PROFITABILITY' | 'POS_PRINTER'
  >(initialSection);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let active = true;
    const syncAuth = (force = false) => {
      void fetchCurrentAuthSession({ force }).then((res) => {
        if (!active) return;
        const nextMode = res.authMode;
        const nextRole: StaffRole = res.user?.role ? normalizeRoleClient(res.user.role) : 'OWNER';
        const nextRestrictedDevice =
          nextMode === 'SINGLE_USER' &&
          Boolean(res.user?.deviceRole) &&
          res.user?.role !== 'OWNER';
        setAuthMode(nextMode);
        setStaffRole(nextRole);
        setIsRestrictedLanDevice(nextRestrictedDevice);
        setAuthResolved(true);
        const nextIsOwner = (nextMode !== 'MULTI_USER' && !nextRestrictedDevice) || nextRole === 'OWNER';
        if (_financialsViewSnapshot && _financialsViewSnapshot.ownerScope !== nextIsOwner) {
          _financialsViewSnapshot = null;
        }
      });
    };
    const onAuthChanged = () => syncAuth(true);
    syncAuth(false);
    window.addEventListener('labryo:auth-changed', onAuthChanged);
    window.addEventListener('labryo:setting', onAuthChanged);
    return () => {
      active = false;
      window.removeEventListener('labryo:auth-changed', onAuthChanged);
      window.removeEventListener('labryo:setting', onAuthChanged);
    };
  }, []);

  useEffect(() => {
    if (!authResolved) return;
    if (!canViewOwnerFinancials && activeSection === 'PROFITABILITY') {
      setActiveSection('SHIFTS');
    } else if (!canViewDoctorCommissions && activeSection === 'DOCTORS') {
      setActiveSection('OVERVIEW');
    }
  }, [authResolved, canViewOwnerFinancials, canViewDoctorCommissions, activeSection]);
  const [focusedCommissionDoctorId, setFocusedCommissionDoctorId] = useState<string | null>(null);
  const [timeframe, setTimeframe] = useState<'today' | 'week' | 'month' | 'all'>(
    () => initialSnap?.timeframe ?? 'month'
  );
  const [rightTab, setRightTab] = useState<'DEBTS' | 'DOCTORS'>(initialRightTab);
  const [leftFilter, setLeftFilter] = useState<'ALL' | 'INCOME' | 'EXPENSE'>(initialLeftFilter);
  const [exportingLedger, setExportingLedger] = useState(false);
  const [exportingDebts, setExportingDebts] = useState(false);

  const [summaryData, setSummaryData] = useState<{
    income: number;
    expense: number;
    net: number;
    totalDebt: number;
    totalDiscounts: number;
  }>(
    () =>
      initialSnap?.summaryData ?? {
        income: 0,
        expense: 0,
        net: 0,
        totalDebt: 0,
        totalDiscounts: 0,
      }
  );
  const [ledgerRows, setLedgerRows] = useState<any[]>(() => initialSnap?.ledgerRows ?? []);
  const [ledgerPage, setLedgerPage] = useState(1);
  const [ledgerTotal, setLedgerTotal] = useState(() => initialSnap?.ledgerTotal ?? 0);
  const [ledgerTotalPages, setLedgerTotalPages] = useState(() => initialSnap?.ledgerTotalPages ?? 1);

  const [unpaidList, setUnpaidList] = useState<any[]>(() => initialSnap?.unpaidList ?? []);
  const [debtPage, setDebtPage] = useState(1);
  const [unpaidTotal, setUnpaidTotal] = useState(() => initialSnap?.unpaidTotal ?? 0);
  const [unpaidTotalPages, setUnpaidTotalPages] = useState(() => initialSnap?.unpaidTotalPages ?? 1);

  const [doctors, setDoctors] = useState<any[]>(() => initialSnap?.doctors ?? []);
  const [loading, setLoading] = useState(() => initialSnap === null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [rightSearch, setRightSearch] = useState('');
  const [debouncedRightSearch, setDebouncedRightSearch] = useState('');
  const [leftSearch, setLeftSearch] = useState('');
  const [debouncedLeftSearch, setDebouncedLeftSearch] = useState('');

  // Expense Modal
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [expDesc, setExpDesc] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expCategory, setExpCategory] = useState('مصاريف تشغيلية');
  const [savingExpense, setSavingExpense] = useState(false);

  // Doctor Modal
  const [showDoctorModal, setShowDoctorModal] = useState(false);
  const [docName, setDocName] = useState('');
  const [docSpecialty, setDocSpecialty] = useState('طب عام');
  const [docPhone, setDocPhone] = useState('');
  const [docCommission, setDocCommission] = useState('15');
  const [savingDoctor, setSavingDoctor] = useState(false);

  // Quick Debt Pay Modal
  const [payingSample, setPayingSample] = useState<any | null>(null);
  const [payAmountInput, setPayAmountInput] = useState('');
  const [printPosAfterDebtPay, setPrintPosAfterDebtPay] = useState(false);
  const [savingPay, setSavingPay] = useState(false);
  const [openingDrawer, setOpeningDrawer] = useState(false);

  // Social Security Receipt Preview Modal
  const [previewReceiptUrl, setPreviewReceiptUrl] = useState<string | null>(null);

  const handleOpenReceipt = (sampleId: string) => {
    const paperSize = labProfile?.paperSize || 'A5';
    setPreviewReceiptUrl(`/api/samples/${sampleId}/receipt?force=true&paperSize=${paperSize}&_t=${Date.now()}`);
  };

  const handleOpenCashDrawer = async () => {
    if (openingDrawer) return;
    setOpeningDrawer(true);
    try {
      const res = await openConfiguredCashDrawer({ labProfile });
      if (res.success) {
        toast.success('تم إرسال أمر فتح درج النقود بنجاح');
      } else if (res.mode === 'unsupported') {
        toast.warning('فتح درج النقود يتطلب تشغيل البرنامج عبر تطبيق سطح المكتب المرتبط بطابعة الكاشير');
      } else {
        toast.error(res.error || 'تعذر فتح درج النقود — تحقق من ربط طابعة الكاشير');
      }
    } finally {
      setOpeningDrawer(false);
    }
  };

  useEffect(() => {
    const trimmed = leftSearch.trim();
    if (trimmed === debouncedLeftSearch) return;
    const timer = setTimeout(() => {
      setDebouncedLeftSearch(trimmed);
      setLedgerPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [leftSearch, debouncedLeftSearch]);

  useEffect(() => {
    const trimmed = rightSearch.trim();
    if (trimmed === debouncedRightSearch) return;
    const timer = setTimeout(() => {
      setDebouncedRightSearch(trimmed);
      setDebtPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [rightSearch, debouncedRightSearch]);

  const loadSummary = useCallback(async (silent?: unknown) => {
    if (!authResolved || !canViewOwnerFinancials) return;
    const isSilent = silent === true;
    try {
      const sumRes = await apiRequest(`/financials/summary?timeframe=${encodeURIComponent(timeframe)}`);
      if (sumRes) {
        const nextSummary = {
          income: Number(sumRes.income ?? sumRes.totalPaid ?? 0),
          expense: Number(sumRes.expense ?? sumRes.totalExpenses ?? 0),
          net: Number(sumRes.net ?? Number(sumRes.income || 0) - Number(sumRes.expense || 0)),
          totalDebt: Number(sumRes.totalDebt ?? 0),
          totalDiscounts: Number(sumRes.totalDiscounts ?? 0),
        };
        setSummaryData(nextSummary);
        _financialsViewSnapshot = {
          ownerScope: canViewOwnerFinancials,
          timeframe,
          leftFilter: _financialsViewSnapshot?.leftFilter ?? initialLeftFilter,
          summaryData: nextSummary,
          ledgerRows: _financialsViewSnapshot?.ledgerRows ?? [],
          ledgerTotal: _financialsViewSnapshot?.ledgerTotal ?? 0,
          ledgerTotalPages: _financialsViewSnapshot?.ledgerTotalPages ?? 1,
          unpaidList: _financialsViewSnapshot?.unpaidList ?? [],
          unpaidTotal: _financialsViewSnapshot?.unpaidTotal ?? 0,
          unpaidTotalPages: _financialsViewSnapshot?.unpaidTotalPages ?? 1,
          doctors: _financialsViewSnapshot?.doctors ?? [],
          doctorsLoaded: _financialsViewSnapshot?.doctorsLoaded ?? false,
        };
      }
    } catch (err: any) {
      const msg = err?.message || 'تعذر الاتصال بخادم الحسابات والمالية';
      setLoadError(msg);
      if (!isSilent) {
        toast.error(msg);
      }
    }
  }, [authResolved, canViewOwnerFinancials, timeframe, toast, initialLeftFilter]);

  const loadLedger = useCallback(async (silent?: unknown) => {
    if (!authResolved) return;
    const isSilent = silent === true;
    if (!isSilent) {
      setLoading(true);
      setLoadError(null);
    }
    try {
      let mappedLedger: any[] = [];
      let nextTotal = 0;
      let nextTotalPages = 1;

      if (canViewOwnerFinancials) {
        const ledgerParams = new URLSearchParams({
          timeframe,
          type: leftFilter,
          page: String(ledgerPage),
          limit: '50',
        });
        if (debouncedLeftSearch) {
          ledgerParams.set('query', debouncedLeftSearch);
        }

        const ledgerRes = await apiRequest(`/financials/ledger?${ledgerParams.toString()}`);
        setLoadError(null);

        const rawItems = Array.isArray(ledgerRes?.items)
          ? ledgerRes.items
          : Array.isArray(ledgerRes?.transactions)
            ? ledgerRes.transactions
            : Array.isArray(ledgerRes)
              ? ledgerRes
              : [];
        mappedLedger = rawItems.map((item: any) => {
          const isSample = item.source === 'SAMPLE';
          const rawId = isSample
            ? String(item.sampleId || String(item.id || '').replace(/^smp-/, ''))
            : String(item.id || '');
          const sampleNum = item.sampleNumber ? `#${item.sampleNumber}` : '';
          return {
            id: String(item.id),
            rawId,
            source: String(item.source || ''),
            sampleId: item.sampleId ?? null,
            type: item.type === 'INCOME' ? 'INCOME' : 'EXPENSE',
            title: isSample
              ? item.patientName || 'مراجع مختبر'
              : item.description || item.category || 'حركة مالية',
            subtitle: isSample
              ? item.description || `عينة ${sampleNum}`
              : item.patientName
                ? `${item.category || 'عام'} • ${item.patientName}`
                : item.category || 'مصاريف عامة',
            category: item.category || (item.type === 'INCOME' ? 'فحوصات مخبرية' : 'مصاريف تشغيلية'),
            amount: Number(item.amount || 0),
            date: item.createdAt || new Date().toISOString(),
          };
        });
        nextTotal = typeof ledgerRes?.total === 'number' ? ledgerRes.total : mappedLedger.length;
        nextTotalPages = typeof ledgerRes?.totalPages === 'number' ? Math.max(1, ledgerRes.totalPages) : 1;
      } else {
        // Non-OWNER billing/accounting roles (ACCOUNTANT / RECEPTION) view permitted petty-cash expenses without calling OWNER-only /financials/ledger
        const expParams = new URLSearchParams({
          paged: '1',
          timeframe,
          page: String(ledgerPage),
          limit: '50',
        });
        if (debouncedLeftSearch) {
          expParams.set('query', debouncedLeftSearch);
        }
        const expRes = await apiRequest(`/expenses?${expParams.toString()}`);
        setLoadError(null);
        const rawExpenses = Array.isArray(expRes?.expenses)
          ? expRes.expenses
          : Array.isArray(expRes)
            ? expRes
            : [];
        mappedLedger = rawExpenses.map((item: any) => ({
          id: String(item.id),
          rawId: String(item.id),
          source: 'EXPENSE',
          sampleId: null,
          type: 'EXPENSE' as const,
          title: item.description || item.category || 'مصروف تشغيلي',
          subtitle: item.staffName ? `${item.category || 'مصاريف تشغيلية'} • ${item.staffName}` : item.category || 'مصاريف تشغيلية',
          category: item.category || 'مصاريف تشغيلية',
          amount: Number(item.amount || 0),
          date: item.date || item.createdAt || new Date().toISOString(),
        }));
        nextTotal = typeof expRes?.total === 'number' ? expRes.total : mappedLedger.length;
        nextTotalPages = typeof expRes?.totalPages === 'number' ? Math.max(1, expRes.totalPages) : 1;
      }

      setLedgerRows(mappedLedger);
      setLedgerTotal(nextTotal);
      setLedgerTotalPages(nextTotalPages);
      if (ledgerPage === 1 && !debouncedLeftSearch) {
        _financialsViewSnapshot = {
          ownerScope: canViewOwnerFinancials,
          timeframe,
          leftFilter,
          summaryData: _financialsViewSnapshot?.summaryData ?? summaryData,
          ledgerRows: mappedLedger,
          ledgerTotal: nextTotal,
          ledgerTotalPages: nextTotalPages,
          unpaidList: _financialsViewSnapshot?.unpaidList ?? unpaidList,
          unpaidTotal: _financialsViewSnapshot?.unpaidTotal ?? unpaidTotal,
          unpaidTotalPages: _financialsViewSnapshot?.unpaidTotalPages ?? unpaidTotalPages,
          doctors: _financialsViewSnapshot?.doctors ?? doctors,
          doctorsLoaded: _financialsViewSnapshot?.doctorsLoaded ?? false,
        };
      }
    } catch (err: any) {
      const msg = err?.message || 'تعذر تحميل البيانات المالية';
      setLoadError(msg);
      if (!isSilent) {
        toast.error(msg);
      }
    } finally {
      if (!isSilent) setLoading(false);
    }
  }, [authResolved, canViewOwnerFinancials, timeframe, leftFilter, ledgerPage, debouncedLeftSearch, toast]);

  const loadDebts = useCallback(async (silent?: unknown) => {
    const isSilent = silent === true;
    try {
      const debtParams = new URLSearchParams({
        unpaidOnly: 'true',
        includeDeltaCheck: 'false',
        lite: '1',
        page: String(debtPage),
        limit: '50',
      });
      if (debouncedRightSearch) {
        debtParams.set('query', debouncedRightSearch);
      }
      const debtRes = await apiRequest(`/samples?${debtParams.toString()}`);
      const rawDebts = Array.isArray(debtRes?.samples)
        ? debtRes.samples
        : Array.isArray(debtRes)
          ? debtRes
          : [];
      const mappedDebts = rawDebts
        .map((s: any) => {
          const finalAmt = Number(s.finalAmount ?? s.totalAmount ?? Math.max(0, (s.priceTotal || 0) - (s.discount || 0)));
          const paidAmt = Number(s.paidAmount ?? finalAmt);
          const rem = Math.max(0, Number(s.remainingAmount ?? finalAmt - paidAmt));
          return { ...s, remainingCalc: rem, finalCalc: finalAmt, paidCalc: paidAmt };
        })
        .filter((s: any) => s.remainingCalc > 0);
      const nextUnpaidTotal = typeof debtRes?.total === 'number' ? debtRes.total : mappedDebts.length;
      const nextUnpaidPages = typeof debtRes?.totalPages === 'number' ? Math.max(1, debtRes.totalPages) : 1;
      setUnpaidList(mappedDebts);
      setUnpaidTotal(nextUnpaidTotal);
      setUnpaidTotalPages(nextUnpaidPages);
      if (debtPage === 1 && !debouncedRightSearch) {
        _financialsViewSnapshot = {
          ownerScope: canViewOwnerFinancials,
          timeframe: _financialsViewSnapshot?.timeframe ?? timeframe,
          leftFilter: _financialsViewSnapshot?.leftFilter ?? leftFilter,
          summaryData: _financialsViewSnapshot?.summaryData ?? summaryData,
          ledgerRows: _financialsViewSnapshot?.ledgerRows ?? ledgerRows,
          ledgerTotal: _financialsViewSnapshot?.ledgerTotal ?? ledgerTotal,
          ledgerTotalPages: _financialsViewSnapshot?.ledgerTotalPages ?? ledgerTotalPages,
          unpaidList: mappedDebts,
          unpaidTotal: nextUnpaidTotal,
          unpaidTotalPages: nextUnpaidPages,
          doctors: _financialsViewSnapshot?.doctors ?? doctors,
          doctorsLoaded: _financialsViewSnapshot?.doctorsLoaded ?? false,
        };
      }
    } catch (err: any) {
      if (!isSilent) {
        setLoadError((prev) => prev || err?.message || 'تعذر تحميل قائمة الديون');
      }
    }
  }, [debtPage, debouncedRightSearch]);

  const loadDoctors = useCallback(async () => {
    try {
      const doctorsRes = await apiRequest('/doctors');
      const nextDoctors = Array.isArray(doctorsRes) ? doctorsRes : [];
      setDoctors(nextDoctors);
      if (_financialsViewSnapshot) {
        _financialsViewSnapshot.doctors = nextDoctors;
        _financialsViewSnapshot.doctorsLoaded = true;
      }
    } catch {}
  }, []);

  const loadAll = useCallback(async (silent?: unknown) => {
    const isSilent = silent === true;
    if (!isSilent) {
      setLoadError(null);
    }
    const tasks: Array<Promise<unknown>> = [
      loadSummary(isSilent),
      loadLedger(isSilent),
      loadDebts(isSilent),
    ];
    if (rightTab === 'DOCTORS') {
      tasks.push(loadDoctors());
    }
    await Promise.allSettled(tasks);
  }, [loadSummary, loadLedger, loadDebts, loadDoctors, rightTab]);

  // Independent effects so ledger pagination/search/filter ONLY refetches /api/financials/ledger
  useEffect(() => {
    void loadSummary(_financialsViewSnapshot !== null);
  }, [loadSummary]);

  useEffect(() => {
    const useSilent =
      _financialsViewSnapshot !== null &&
      _financialsViewSnapshot.timeframe === timeframe &&
      _financialsViewSnapshot.leftFilter === leftFilter &&
      ledgerPage === 1 &&
      !debouncedLeftSearch;
    void loadLedger(useSilent);
  }, [loadLedger, timeframe, leftFilter, ledgerPage, debouncedLeftSearch]);

  useEffect(() => {
    void loadDebts(_financialsViewSnapshot !== null);
  }, [loadDebts]);

  // Load heavy doctor referral statistics ONLY when the Referring Doctors tab is active
  useEffect(() => {
    if (rightTab === 'DOCTORS') {
      void loadDoctors();
    }
  }, [rightTab, loadDoctors]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        loadAll(true);
      }, 250);
    };
    window.addEventListener('labryo:financial', scheduleRefresh);
    window.addEventListener('labryo:sample', scheduleRefresh);
    window.addEventListener('labryo:sync-reconnect', scheduleRefresh);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('labryo:financial', scheduleRefresh);
      window.removeEventListener('labryo:sample', scheduleRefresh);
      window.removeEventListener('labryo:sync-reconnect', scheduleRefresh);
    };
  }, [loadAll]);

  const summary = summaryData;
  const unpaidSamples = unpaidList;

  // Filtered Doctors List
  const filteredDoctors = useMemo(() => {
    const q = rightSearch.toLowerCase().trim();
    return doctors.filter((d) => {
      if (!q) return true;
      return (d.name || '').toLowerCase().includes(q) || (d.specialty || '').toLowerCase().includes(q);
    });
  }, [doctors, rightSearch]);

  const filteredLedger = ledgerRows;

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(toEnglishDigits(expAmount));
    if (!expDesc.trim() || !amt || amt <= 0) {
      toast.warning('يرجى إدخال وصف المصروف والمبلغ');
      return;
    }
    setSavingExpense(true);
    try {
      await apiRequest('/expenses', 'POST', {
        description: expDesc.trim(),
        amount: amt,
        category: expCategory,
        date: toLocalDayString(),
      });
      toast.success('تم تسجيل المصروف بنجاح');
      setShowExpenseModal(false);
      setExpDesc('');
      setExpAmount('');
      await Promise.allSettled([loadSummary(true), loadLedger(true)]);
    } catch (err: any) {
      toast.error(err.message || 'تعذر حفظ المصروف');
    } finally {
      setSavingExpense(false);
    }
  };

  const handleDeleteExpense = async (id: string) => {
    try {
      await apiRequest(`/expenses/${id}`, 'DELETE');
      toast.success('تم حذف المصروف');
      await Promise.allSettled([loadSummary(true), loadLedger(true)]);
    } catch (err: any) {
      toast.error(err.message || 'تعذر حذف المصروف');
    }
  };

  const handleSaveDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docName.trim()) {
      toast.warning('يرجى إدخال اسم الطبيب');
      return;
    }
    setSavingDoctor(true);
    try {
      await apiRequest('/doctors', 'POST', {
        name: docName.trim(),
        specialty: docSpecialty.trim(),
        phone: toEnglishDigits(docPhone.trim()),
        commissionPercent: Number(toEnglishDigits(docCommission)) || 0,
      });
      toast.success('تمت إضافة الطبيب المحيل بنجاح');
      setShowDoctorModal(false);
      setDocName('');
      setDocPhone('');
      await loadDoctors();
    } catch (err: any) {
      toast.error(err.message || 'تعذر حفظ الطبيب');
    } finally {
      setSavingDoctor(false);
    }
  };

  const handleDeleteDoctor = async (id: string) => {
    try {
      await apiRequest(`/doctors/${id}`, 'DELETE');
      toast.success('تم حذف الطبيب');
      await loadDoctors();
    } catch (err: any) {
      toast.error(err.message || 'تعذر حذف الطبيب');
    }
  };

  const handleConfirmDebtPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingSample) return;
    const amt = Number(toEnglishDigits(payAmountInput));
    if (!amt || amt <= 0) {
      toast.warning('يرجى إدخال مبلغ صحيح');
      return;
    }
    const paidSampleId = String(payingSample.id);
    const shouldPrintPos = printPosAfterDebtPay;
    setSavingPay(true);
    try {
      const newPaid = Number(payingSample.paidCalc || 0) + amt;
      const newRem = Math.max(0, Number(payingSample.remainingCalc || 0) - amt);

      // 1. Try dedicated payment route first (/pay)
      try {
        await apiRequest(`/samples/${payingSample.id}/pay`, 'POST', {
          paidAmount: amt,
          payAmount: amt,
          paymentMethod: 'CASH',
          notes: 'تسديد دين من شاشة المالية',
        });
      } catch (payErr) {
        // 2. Fallback to sample PATCH if /pay is unavailable
        await apiRequest(`/samples/${payingSample.id}`, 'PATCH', {
          paidAmount: newPaid,
          remainingAmount: newRem,
          paymentStatus: newRem <= 0 ? 'PAID' : 'PARTIAL',
        });
      }

      toast.success('تم تسديد الدين وتحديث الصندوق بنجاح');
      setPayingSample(null);
      if (shouldPrintPos && paidSampleId) {
        void printSamplePosReceipt({
          sampleId: paidSampleId,
          labProfile,
        }).then((res) => {
          if (!res.success && res.error) {
            toast.warning(res.error, 'الفاتورة الحرارية');
          }
        });
      }
      await Promise.allSettled([loadSummary(true), loadLedger(true), loadDebts(true)]);
    } catch (err: any) {
      toast.error(err.message || 'تعذر تسديد الدين');
    } finally {
      setSavingPay(false);
    }
  };

  const handleExportLedgerCsv = async () => {
    setExportingLedger(true);
    try {
      let rowsToExport = filteredLedger;
      if (ledgerTotal > filteredLedger.length) {
        try {
          if (canViewOwnerFinancials) {
            const exportParams = new URLSearchParams({
              timeframe,
              type: leftFilter,
              page: '1',
              limit: '200',
            });
            if (debouncedLeftSearch) {
              exportParams.set('query', debouncedLeftSearch);
            }
            const exportRes = await apiRequest(`/financials/ledger?${exportParams.toString()}`);
            const rawItems = Array.isArray(exportRes?.items)
              ? exportRes.items
              : Array.isArray(exportRes?.transactions)
                ? exportRes.transactions
                : [];
            if (rawItems.length > 0) {
              rowsToExport = rawItems.map((item: any) => {
                const isSample = item.source === 'SAMPLE';
                const sampleNum = item.sampleNumber ? `#${item.sampleNumber}` : '';
                return {
                  id: String(item.id),
                  type: item.type === 'INCOME' ? 'INCOME' : 'EXPENSE',
                  title: isSample
                    ? item.patientName || 'مراجع مختبر'
                    : item.description || item.category || 'حركة مالية',
                  subtitle: isSample
                    ? item.description || `عينة ${sampleNum}`
                    : item.patientName
                      ? `${item.category || 'عام'} • ${item.patientName}`
                      : item.category || 'مصاريف عامة',
                  category: item.category || (item.type === 'INCOME' ? 'فحوصات مخبرية' : 'مصاريف تشغيلية'),
                  amount: Number(item.amount || 0),
                  date: item.createdAt || new Date().toISOString(),
                };
              });
            }
          } else {
            const expParams = new URLSearchParams({ paged: '1', timeframe, page: '1', limit: '200' });
            if (debouncedLeftSearch) expParams.set('query', debouncedLeftSearch);
            const expRes = await apiRequest(`/expenses?${expParams.toString()}`);
            const rawExpenses = Array.isArray(expRes?.expenses) ? expRes.expenses : [];
            if (rawExpenses.length > 0) {
              rowsToExport = rawExpenses.map((item: any) => ({
                id: String(item.id),
                type: 'EXPENSE',
                title: item.description || item.category || 'مصروف تشغيلي',
                subtitle: item.staffName ? `${item.category || 'مصاريف تشغيلية'} • ${item.staffName}` : item.category || 'مصاريف تشغيلية',
                category: item.category || 'مصاريف تشغيلية',
                amount: Number(item.amount || 0),
                date: item.date || item.createdAt || new Date().toISOString(),
              }));
            }
          }
        } catch {}
      }

      if (rowsToExport.length === 0) {
        toast.warning('لا توجد حركات مالية للتصدير');
        return;
      }

      const headers = [
        'البيان / المراجع',
        'التفاصيل',
        'التصنيف',
        'النوع',
        'التاريخ والوقت',
        `المبلغ (${currency})`,
      ];
      const csvRows = rowsToExport.map((item) => [
        item.title,
        item.subtitle,
        item.category,
        item.type === 'INCOME' ? 'مقبوضات' : 'مصروف',
        formatEnglishDateTime(item.date),
        item.type === 'INCOME' ? Number(item.amount || 0) : -Math.abs(Number(item.amount || 0)),
      ]);
      const todayIso = formatEnglishDate(new Date(), 'ISO');
      const ok = downloadArabicCsv(`سجل_الصندوق_والمصاريف_${timeframe}_${todayIso}.csv`, headers, csvRows);
      if (ok) {
        toast.success(`تم تصدير ${rowsToExport.length} حركة مالية إلى ملف Excel (CSV)`);
      }
    } finally {
      setExportingLedger(false);
    }
  };

  const handleExportDebtsCsv = async () => {
    setExportingDebts(true);
    try {
      let debtsToExport = unpaidSamples;
      if (unpaidTotal > unpaidSamples.length) {
        try {
          const exportParams = new URLSearchParams({
            unpaidOnly: 'true',
            page: '1',
            limit: '200',
          });
          if (debouncedRightSearch) {
            exportParams.set('query', debouncedRightSearch);
          }
          const debtRes = await apiRequest(`/samples?${exportParams.toString()}`);
          const rawDebts = Array.isArray(debtRes?.samples)
            ? debtRes.samples
            : Array.isArray(debtRes)
              ? debtRes
              : [];
          if (rawDebts.length > 0) {
            debtsToExport = rawDebts
              .map((s: any) => {
                const finalAmt = Number(s.finalAmount ?? s.totalAmount ?? Math.max(0, (s.priceTotal || 0) - (s.discount || 0)));
                const paidAmt = Number(s.paidAmount ?? finalAmt);
                const rem = Math.max(0, Number(s.remainingAmount ?? finalAmt - paidAmt));
                return { ...s, remainingCalc: rem, finalCalc: finalAmt, paidCalc: paidAmt };
              })
              .filter((s: any) => s.remainingCalc > 0);
          }
        } catch {}
      }

      if (debtsToExport.length === 0) {
        toast.warning('لا توجد ديون متبقية للتصدير');
        return;
      }

      const headers = [
        'اسم المريض',
        'رقم الهاتف',
        'رقم العينة',
        'تاريخ الزيارة',
        `إجمالي الفاتورة (${currency})`,
        `المدفوع (${currency})`,
        `المتبقي (${currency})`,
      ];
      const csvRows = debtsToExport.map((s) => [
        s.patient?.name || 'مريض',
        s.patient?.phone || '',
        s.sampleNumber != null ? `#${s.sampleNumber}` : '',
        formatEnglishDateTime(s.createdAt),
        Number(s.finalCalc || 0),
        Number(s.paidCalc || 0),
        Number(s.remainingCalc || 0),
      ]);
      const todayIso = formatEnglishDate(new Date(), 'ISO');
      const ok = downloadArabicCsv(`ديون_المرضى_${todayIso}.csv`, headers, csvRows);
      if (ok) {
        toast.success(`تم تصدير ${debtsToExport.length} ذمة مالية إلى ملف Excel (CSV)`);
      }
    } finally {
      setExportingDebts(false);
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
      {/* 1. Compact Top Header Bar (48px) */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '10px 16px 4px 16px',
          backgroundColor: 'var(--bg-primary)',
          flexShrink: 0,
        }}
      >
        {/* Left Action Pill Buttons */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <button
            type="button"
            onClick={() => setShowExpenseModal(true)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '7px',
              padding: '7px 16px',
              backgroundColor: '#ea580c',
              color: '#ffffff',
              border: 'none',
              borderRadius: '8px',
              fontSize: '13px',
              fontWeight: 800,
              cursor: 'pointer',
              boxShadow: '0 2px 5px rgba(234, 88, 12, 0.25)',
            }}
          >
            <Plus size={16} />
            <span>تسجيل مصروف</span>
          </button>

          {canAddDoctor && (
          <button
            type="button"
            onClick={() => {
              setRightTab('DOCTORS');
              setShowDoctorModal(true);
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
            <Stethoscope size={15} />
            <span>إضافة طبيب محيل</span>
          </button>
          )}

          {labProfile?.posReceiptCashDrawerEnabled && (
            <button
              type="button"
              onClick={() => void handleOpenCashDrawer()}
              disabled={openingDrawer}
              title="إرسال نبضة فتح درج النقود المربوط بطابعة الكاشير"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '7px 13px',
                backgroundColor: 'rgba(217, 119, 6, 0.12)',
                color: '#b45309',
                border: '1px solid rgba(217, 119, 6, 0.45)',
                borderRadius: '8px',
                fontSize: '12.5px',
                fontWeight: 800,
                cursor: openingDrawer ? 'wait' : 'pointer',
              }}
            >
              <DoorOpen size={15} />
              <span>{openingDrawer ? 'جاري الفتح...' : 'فتح الدرج'}</span>
            </button>
          )}

          {/* Quick Timeframe Switcher */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              padding: '2px',
            }}
          >
            {[
              { id: 'today', label: 'اليوم' },
              { id: 'week', label: 'الأسبوع' },
              { id: 'month', label: 'الشهر' },
              { id: 'all', label: 'الكل' },
            ].map((tf) => (
              <button
                key={tf.id}
                type="button"
                onClick={() => {
                  setTimeframe(tf.id as any);
                  setLedgerPage(1);
                }}
                style={{
                  padding: '5px 11px',
                  borderRadius: '6px',
                  border: 'none',
                  fontSize: '12px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  backgroundColor: timeframe === tf.id ? '#0f766e' : 'transparent',
                  color: timeframe === tf.id ? '#ffffff' : 'var(--text-muted)',
                }}
              >
                {tf.label}
              </button>
            ))}
          </div>
        </div>

        {/* Right Financial Summary Pills (OWNER only — matches RBAC /api/financials/summary) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          {canViewOwnerFinancials && (
            <>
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
            <ArrowUpRight size={15} color="#16a34a" />
            <span style={{ color: 'var(--text-muted)' }}>المقبوضات:</span>
            <strong style={{ color: '#16a34a', fontSize: '14px' }}>
              {summary.income.toLocaleString('en-US')} {currency}
            </strong>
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
            <ArrowDownRight size={15} color="#dc2626" />
            <span style={{ color: 'var(--text-muted)' }}>المصاريف:</span>
            <strong style={{ color: '#dc2626', fontSize: '14px' }}>
              {summary.expense.toLocaleString('en-US')} {currency}
            </strong>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '6px 14px',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid #0f766e',
              borderRadius: '9px',
              fontSize: '12.5px',
              fontWeight: 700,
            }}
          >
            <Wallet size={15} color="#0f766e" />
            <span style={{ color: 'var(--text-muted)' }}>صافي الصندوق:</span>
            <strong style={{ color: '#0f766e', fontSize: '14px' }}>
              {summary.net.toLocaleString('en-US')} {currency}
            </strong>
          </div>

          {summary.totalDiscounts > 0 && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '6px 14px',
                backgroundColor: 'var(--bg-card)',
                border: '1px solid rgba(245, 158, 11, 0.4)',
                borderRadius: '9px',
                fontSize: '12.5px',
                fontWeight: 700,
              }}
            >
              <span style={{ color: '#f59e0b', fontSize: '13px', fontWeight: 900 }}>%</span>
              <span style={{ color: 'var(--text-muted)' }}>التخفيضات الممنوحة:</span>
              <strong style={{ color: '#f59e0b', fontSize: '14px' }}>
                {summary.totalDiscounts.toLocaleString('en-US')} {currency}
              </strong>
            </div>
          )}
            </>
          )}

          <button
            type="button"
            onClick={loadAll}
            title="تحديث الحسابات"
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

      {/* 1.5 Sub-Navigation Tabs: Overview | Cash Drawer Shifts & Z-Report | Test Profitability */}
      <nav
        aria-label="أقسام الحسابات والمالية"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '6px 16px 2px 16px',
          flexShrink: 0,
        }}
      >
        {[
          {
            id: 'OVERVIEW' as const,
            label: canViewOwnerFinancials ? 'الملخص والصندوق' : 'الديون والمصاريف',
            icon: Wallet,
            visible: true,
          },
          { id: 'DOCTORS' as const, label: 'نسب الأطباء', icon: Stethoscope, visible: canViewDoctorCommissions },
          { id: 'SHIFTS' as const, label: 'الشفتات و Z-Report', icon: Clock, visible: true },
          { id: 'PROFITABILITY' as const, label: 'ربحية التحاليل', icon: TrendingUp, visible: canViewOwnerFinancials },
          { id: 'POS_PRINTER' as const, label: 'طابعة الفواتير', icon: ReceiptText, visible: true },
        ]
          .filter((tab) => tab.visible)
          .map((tab) => {
          const Icon = tab.icon;
          const isActive = activeSection === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSection(tab.id)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px',
                padding: '7px 14px',
                borderRadius: '9px',
                border: isActive ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
                backgroundColor: isActive ? '#0f766e' : 'var(--bg-card)',
                color: isActive ? '#ffffff' : 'var(--text-main)',
                fontSize: '12.5px',
                fontWeight: 800,
                cursor: 'pointer',
                boxShadow: isActive ? '0 2px 6px rgba(15, 118, 110, 0.25)' : 'none',
              }}
            >
              <Icon size={15} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {loadError && activeSection === 'OVERVIEW' && (
        <div
          style={{
            margin: '6px 16px 0 16px',
            padding: '10px 14px',
            borderRadius: '8px',
            backgroundColor: 'rgba(220, 38, 38, 0.1)',
            border: '1px solid rgba(220, 38, 38, 0.35)',
            color: '#b91c1c',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            fontSize: '12.5px',
            fontWeight: 700,
            flexShrink: 0,
          }}
        >
          <span>تعذر جلب البيانات المالية من الخادم: {loadError}</span>
          <button
            type="button"
            onClick={() => loadAll()}
            style={{
              padding: '5px 12px',
              borderRadius: '6px',
              border: 'none',
              backgroundColor: '#dc2626',
              color: '#ffffff',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <RefreshCw size={13} />
            <span>إعادة المحاولة</span>
          </button>
        </div>
      )}

      {/* 2. Section Content: Overview | Lazy Doctor Commissions | Lazy Shifts & Z-Report | Lazy Test Profitability | Lazy POS Printer Settings */}
      {activeSection === 'DOCTORS' ? (
        <DoctorCommissionsPanel
          initialDoctorId={focusedCommissionDoctorId}
          onFinancialChanged={() => void loadAll(true)}
        />
      ) : activeSection === 'POS_PRINTER' ? (
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '12px 16px 20px 16px',
            minHeight: 0,
          }}
        >
          <PosReceiptSettingsPanel
            labProfile={labProfile}
            updateLabProfile={updateLabProfile}
            onNotify={(type, msg) => {
              if (type === 'success') toast.success(msg);
              else if (type === 'error') toast.error(msg);
              else if (type === 'warning') toast.warning(msg);
              else toast.info(msg);
            }}
          />
        </div>
      ) : activeSection !== 'OVERVIEW' ? (
        <ShiftsAndProfitabilityPanel
          mode={activeSection}
          onShiftChanged={() => void loadAll(true)}
        />
      ) : (
      <div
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
        {/* RIGHT PANEL: Debts & Referring Doctors (~390px) */}
        <section
          style={{
            width: '390px',
            minWidth: '390px',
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
          {/* Top Switcher: Debts vs Doctors */}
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
            <div style={{ display: 'flex', gap: '6px' }}>
              <button
                type="button"
                onClick={() => setRightTab('DEBTS')}
                style={{
                  flex: 1,
                  padding: '8px 10px',
                  borderRadius: '8px',
                  border: rightTab === 'DEBTS' ? '1.5px solid #dc2626' : '1px solid var(--border-color)',
                  backgroundColor: rightTab === 'DEBTS' ? 'rgba(220, 38, 38, 0.08)' : 'var(--bg-input)',
                  color: rightTab === 'DEBTS' ? '#dc2626' : 'var(--text-muted)',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                }}
              >
                <CreditCard size={15} />
                <span>ديون المرضى ({unpaidTotal})</span>
              </button>

              <button
                type="button"
                onClick={() => setRightTab('DOCTORS')}
                style={{
                  flex: 1,
                  padding: '8px 10px',
                  borderRadius: '8px',
                  border: rightTab === 'DOCTORS' ? '1.5px solid #0284c7' : '1px solid var(--border-color)',
                  backgroundColor: rightTab === 'DOCTORS' ? 'rgba(2, 132, 199, 0.08)' : 'var(--bg-input)',
                  color: rightTab === 'DOCTORS' ? '#0284c7' : 'var(--text-muted)',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                }}
              >
                <Stethoscope size={15} />
                <span>الأطباء المحيلون ({doctors.length})</span>
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <div style={{ position: 'relative', flex: 1 }}>
                <Search
                  size={15}
                  color="var(--text-muted)"
                  style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }}
                />
                <input
                  type="text"
                  value={rightSearch}
                  onChange={(e) => setRightSearch(e.target.value)}
                  placeholder={rightTab === 'DEBTS' ? 'بحث عن مريض مديون...' : 'بحث عن طبيب محيل...'}
                  style={{
                    width: '100%',
                    height: '36px',
                    padding: '0 12px 0 32px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    outline: 'none',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
              {rightTab === 'DEBTS' && (
                <button
                  type="button"
                  onClick={() => void handleExportDebtsCsv()}
                  disabled={exportingDebts || unpaidSamples.length === 0}
                  title="تصدير قائمة الديون إلى Excel (CSV)"
                  style={{
                    height: '36px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border: '1px solid #0f766e',
                    backgroundColor: unpaidSamples.length === 0 ? 'var(--bg-input)' : 'rgba(15, 118, 110, 0.08)',
                    color: unpaidSamples.length === 0 ? 'var(--text-muted)' : '#0f766e',
                    fontSize: '11.5px',
                    fontWeight: 800,
                    cursor: exportingDebts || unpaidSamples.length === 0 ? 'not-allowed' : 'pointer',
                    opacity: unpaidSamples.length === 0 ? 0.55 : 1,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    flexShrink: 0,
                  }}
                >
                  <Download size={13} />
                  <span>تصدير Excel</span>
                </button>
              )}
            </div>
          </div>

          {/* Scrollable List inside Right Panel */}
          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: '10px',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
            }}
          >
            {rightTab === 'DEBTS' ? (
              <>
              {unpaidSamples.length === 0 ? (
                <div style={{ padding: '40px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
                  🎉 لا توجد ديون متبقية على المرضى
                </div>
              ) : (
                unpaidSamples.map((s) => (
                  <div
                    key={s.id}
                    style={{
                      padding: '11px 12px',
                      borderRadius: '10px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-card)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ fontSize: '13.5px', fontWeight: 800, color: 'var(--text-main)' }}>
                          {s.patient?.name || 'مريض'}
                        </span>
                        <span
                          style={{
                            fontSize: '11px',
                            fontWeight: 800,
                            padding: '1px 6px',
                            borderRadius: '999px',
                            backgroundColor: 'var(--bg-input)',
                            color: 'var(--text-muted)',
                          }}
                        >
                          #{s.sampleNumber}
                        </span>
                      </div>
                      <div style={{ fontSize: '12px', color: '#dc2626', fontWeight: 800, marginTop: '3px' }}>
                        المتبقي: {s.remainingCalc.toLocaleString('en-US')} {currency}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setPayingSample(s);
                        setPayAmountInput(String(s.remainingCalc));
                        setPrintPosAfterDebtPay(Boolean(labProfile?.posReceiptAutoPrintOnSave));
                      }}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '8px',
                        border: 'none',
                        backgroundColor: '#0f766e',
                        color: '#ffffff',
                        fontSize: '12px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        flexShrink: 0,
                      }}
                    >
                      تسديد 💳
                    </button>
                  </div>
                ))
              )}
              {unpaidTotalPages > 1 && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '6px',
                    paddingTop: '6px',
                    borderTop: '1px solid var(--border-subtle)',
                  }}
                >
                  <button
                    type="button"
                    disabled={debtPage <= 1}
                    onClick={() => setDebtPage((p) => Math.max(1, p - 1))}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '4px 9px',
                      borderRadius: '7px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: debtPage <= 1 ? 'var(--text-muted)' : 'var(--text-main)',
                      opacity: debtPage <= 1 ? 0.5 : 1,
                      fontSize: '11.5px',
                      fontWeight: 700,
                      cursor: debtPage <= 1 ? 'not-allowed' : 'pointer',
                    }}
                  >
                    <ChevronRight size={13} />
                    <span>السابق</span>
                  </button>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)' }}>
                    {debtPage} / {unpaidTotalPages}
                  </span>
                  <button
                    type="button"
                    disabled={debtPage >= unpaidTotalPages}
                    onClick={() => setDebtPage((p) => Math.min(unpaidTotalPages, p + 1))}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '4px 9px',
                      borderRadius: '7px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: debtPage >= unpaidTotalPages ? 'var(--text-muted)' : 'var(--text-main)',
                      opacity: debtPage >= unpaidTotalPages ? 0.5 : 1,
                      fontSize: '11.5px',
                      fontWeight: 700,
                      cursor: debtPage >= unpaidTotalPages ? 'not-allowed' : 'pointer',
                    }}
                  >
                    <span>التالي</span>
                    <ChevronLeft size={13} />
                  </button>
                </div>
              )}
            </>
            ) : filteredDoctors.length === 0 ? (
              <div style={{ padding: '40px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
                لا يوجد أطباء مسجلون حالياً
              </div>
            ) : (
              filteredDoctors.map((doc) => (
                <div
                  key={doc.id}
                  style={{
                    padding: '11px 12px',
                    borderRadius: '10px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-card)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                  }}
                >
                  <div>
                    <div style={{ fontSize: '13.5px', fontWeight: 800, color: 'var(--text-main)' }}>
                      {formatDoctorDisplayName(doc.name)}
                    </div>
                    <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600, marginTop: '2px' }}>
                      {doc.specialty || 'طب عام'} • العمولة: {doc.commissionPercent ?? doc.commissionRate ?? 0}%
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                    <button
                      type="button"
                      onClick={() => {
                        setFocusedCommissionDoctorId(doc.id);
                        setActiveSection('DOCTORS');
                      }}
                      style={{
                        padding: '4px 9px',
                        borderRadius: '7px',
                        border: '1px solid #0284c7',
                        backgroundColor: 'rgba(2, 132, 199, 0.08)',
                        color: '#0284c7',
                        fontSize: '11px',
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      تقرير النسبة
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteDoctor(doc.id)}
                      title="حذف الطبيب"
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: '#ef4444',
                        cursor: 'pointer',
                        padding: '4px',
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* LEFT PANEL: Daily Cash Box & Expenses Ledger (Flexible) */}
        <section
          style={{
            flex: 1,
            height: '100%',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '12px',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            boxShadow: 'var(--shadow-card)',
            minWidth: 0,
          }}
        >
          {/* Top Filter Bar inside Left Panel */}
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
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '14.5px', fontWeight: 900, color: 'var(--text-main)', marginLeft: '8px' }}>
                {canViewOwnerFinancials ? 'سجل حركات الصندوق والمصاريف' : 'سجل المصاريف والنثريات'}
              </span>
              {canViewOwnerFinancials &&
                [
                  { id: 'ALL', label: 'كل الحركات' },
                  { id: 'INCOME', label: 'المقبوضات فقط' },
                  { id: 'EXPENSE', label: 'المصاريف فقط' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setLeftFilter(f.id as any);
                      setLedgerPage(1);
                    }}
                    style={{
                      padding: '5px 12px',
                      borderRadius: '999px',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      border: leftFilter === f.id ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
                      backgroundColor: leftFilter === f.id ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                      color: leftFilter === f.id ? '#0f766e' : 'var(--text-muted)',
                    }}
                  >
                    {f.label}
                  </button>
                ))}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <div style={{ position: 'relative', width: '220px' }}>
                <Search
                  size={15}
                  color="var(--text-muted)"
                  style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
                />
                <input
                  type="text"
                  value={leftSearch}
                  onChange={(e) => setLeftSearch(e.target.value)}
                  placeholder="بحث في الحركات والمصاريف..."
                  style={{
                    width: '100%',
                    height: '34px',
                    padding: '0 10px 0 30px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    outline: 'none',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
              <button
                type="button"
                onClick={() => void handleExportLedgerCsv()}
                disabled={exportingLedger || filteredLedger.length === 0}
                title="تصدير سجل الصندوق إلى ملف Excel (CSV)"
                style={{
                  height: '34px',
                  padding: '0 12px',
                  borderRadius: '8px',
                  border: '1px solid #0f766e',
                  backgroundColor: filteredLedger.length === 0 ? 'var(--bg-input)' : 'rgba(15, 118, 110, 0.08)',
                  color: filteredLedger.length === 0 ? 'var(--text-muted)' : '#0f766e',
                  fontSize: '12px',
                  fontWeight: 800,
                  cursor: exportingLedger || filteredLedger.length === 0 ? 'not-allowed' : 'pointer',
                  opacity: filteredLedger.length === 0 ? 0.55 : 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                <Download size={14} />
                <span>{exportingLedger ? 'جاري التصدير...' : 'تصدير Excel (CSV)'}</span>
              </button>
            </div>
          </div>

          {/* Scrollable Table */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '0 14px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)', fontSize: '12px' }}>
                  <th style={{ textAlign: 'right', padding: '10px 8px', fontWeight: 700 }}>البيان / المراجع</th>
                  <th style={{ textAlign: 'right', padding: '10px 8px', fontWeight: 700 }}>التصنيف</th>
                  <th style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 700 }}>النوع</th>
                  <th style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 700 }}>التاريخ</th>
                  <th style={{ textAlign: 'left', padding: '10px 8px', fontWeight: 700 }}>المبلغ</th>
                  <th style={{ textAlign: 'center', padding: '10px 8px', width: '50px' }}></th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={6} style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
                      جاري تحميل حركات الصندوق...
                    </td>
                  </tr>
                ) : filteredLedger.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
                      لا توجد حركات مالية مطابقة
                    </td>
                  </tr>
                ) : (
                  filteredLedger.map((item) => {
                    const isIncome = item.type === 'INCOME';
                    return (
                      <tr key={item.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <td style={{ padding: '10px 8px' }}>
                          <div style={{ fontWeight: 800, color: 'var(--text-main)' }}>{item.title}</div>
                          <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>{item.subtitle}</div>
                        </td>
                        <td style={{ padding: '10px 8px', color: 'var(--text-muted)', fontWeight: 600 }}>{item.category}</td>
                        <td style={{ padding: '10px 8px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                          <span
                            style={{
                              display: 'inline-block',
                              whiteSpace: 'nowrap',
                              padding: '3px 10px',
                              borderRadius: '999px',
                              fontSize: '11px',
                              fontWeight: 800,
                              backgroundColor: isIncome ? '#dcfce7' : '#fee2e2',
                              color: isIncome ? '#15803d' : '#b91c1c',
                            }}
                          >
                            {isIncome ? 'مقبوضات +' : 'مصروف -'}
                          </span>
                        </td>
                        <td style={{ padding: '10px 8px', textAlign: 'center', color: 'var(--text-muted)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                          {formatEnglishDate(item.date)}
                        </td>
                        <td
                          style={{
                            padding: '10px 8px',
                            textAlign: 'left',
                            fontWeight: 900,
                            fontSize: '14px',
                            whiteSpace: 'nowrap',
                            color: isIncome ? '#15803d' : '#dc2626',
                          }}
                        >
                          {isIncome ? '+' : '-'} {item.amount.toLocaleString('en-US')} {currency}
                        </td>
                        <td style={{ padding: '10px 8px', textAlign: 'center' }}>
                          {isIncome ? (
                            item.sampleId || item.source === 'SAMPLE' ? (
                              <button
                                type="button"
                                onClick={() => handleOpenReceipt(item.sampleId || item.rawId)}
                                title="طباعة وصل الضمان الاجتماعي"
                                style={{
                                  background: 'none',
                                  border: 'none',
                                  color: '#0284c7',
                                  cursor: 'pointer',
                                  padding: '4px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  borderRadius: '4px',
                                }}
                              >
                                <Receipt size={16} />
                              </button>
                            ) : null
                          ) : item.source === 'EXPENSE' && canViewOwnerFinancials ? (
                            <button
                              type="button"
                              onClick={() => handleDeleteExpense(item.rawId)}
                              title="حذف المصروف"
                              style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer' }}
                            >
                              <Trash2 size={15} />
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {(ledgerTotalPages > 1 || ledgerTotal > 0) && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 16px',
                borderTop: '1px solid var(--border-subtle)',
                flexShrink: 0,
              }}
            >
              <button
                type="button"
                disabled={ledgerPage <= 1}
                onClick={() => setLedgerPage((p) => Math.max(1, p - 1))}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '5px 12px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: ledgerPage <= 1 ? 'var(--text-muted)' : 'var(--text-main)',
                  opacity: ledgerPage <= 1 ? 0.5 : 1,
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: ledgerPage <= 1 ? 'not-allowed' : 'pointer',
                }}
              >
                <ChevronRight size={14} />
                <span>السابق</span>
              </button>

              <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)' }}>
                صفحة {ledgerPage} من {ledgerTotalPages} • إجمالي الحركات: {ledgerTotal}
              </span>

              <button
                type="button"
                disabled={ledgerPage >= ledgerTotalPages}
                onClick={() => setLedgerPage((p) => Math.min(ledgerTotalPages, p + 1))}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '5px 12px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: ledgerPage >= ledgerTotalPages ? 'var(--text-muted)' : 'var(--text-main)',
                  opacity: ledgerPage >= ledgerTotalPages ? 0.5 : 1,
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: ledgerPage >= ledgerTotalPages ? 'not-allowed' : 'pointer',
                }}
              >
                <span>التالي</span>
                <ChevronLeft size={14} />
              </button>
            </div>
          )}
        </section>
      </div>
      )}

      {/* Add Expense Modal */}
      {showExpenseModal && (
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
            onSubmit={handleSaveExpense}
            style={{
              width: '400px',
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
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900 }}>تسجيل مصروف جديد</h3>
              <button type="button" onClick={() => setShowExpenseModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>بيان المصروف</label>
              <input
                type="text"
                value={expDesc}
                onChange={(e) => setExpDesc(e.target.value)}
                placeholder="مثال: شراء مستلزمات، فاتورة كهرباء..."
                style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', boxSizing: 'border-box' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>المبلغ ({currency})</label>
              <input
                type="text"
                value={expAmount}
                onChange={(e) => setExpAmount(e.target.value)}
                placeholder="25000"
                style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', boxSizing: 'border-box' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>التصنيف</label>
              <select
                value={expCategory}
                onChange={(e) => setExpCategory(e.target.value)}
                style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', boxSizing: 'border-box' }}
              >
                <option value="مصاريف تشغيلية">مصاريف تشغيلية</option>
                <option value="شراء كواشف ومستلزمات">شراء كواشف ومستلزمات</option>
                <option value="رواتب وأجور">رواتب وأجور</option>
                <option value="صيانة وخدمات">صيانة وخدمات</option>
              </select>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
              <button type="button" onClick={() => setShowExpenseModal(false)} style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid var(--border-color)', cursor: 'pointer' }}>
                إلغاء
              </button>
              <button type="submit" disabled={savingExpense} style={{ padding: '8px 20px', borderRadius: '8px', border: 'none', background: '#ea580c', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>
                {savingExpense ? 'جاري الحفظ...' : 'حفظ المصروف'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Referring Doctor Modal */}
      {showDoctorModal && (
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
            onSubmit={handleSaveDoctor}
            style={{
              width: '400px',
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
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900 }}>إضافة طبيب محيل</h3>
              <button type="button" onClick={() => setShowDoctorModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>اسم الطبيب</label>
              <input
                type="text"
                value={docName}
                onChange={(e) => setDocName(e.target.value)}
                placeholder="مثال: أحمد العبيدي"
                style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', boxSizing: 'border-box' }}
              />
            </div>
            <div style={{ display: 'flex', gap: '10px' }}>
              <div style={{ flex: 1 }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>التخصص</label>
                <input
                  type="text"
                  value={docSpecialty}
                  onChange={(e) => setDocSpecialty(e.target.value)}
                  style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', boxSizing: 'border-box' }}
                />
              </div>
              <div style={{ width: '110px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>نسبة العمولة %</label>
                <input
                  type="text"
                  value={docCommission}
                  onChange={(e) => setDocCommission(e.target.value)}
                  style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', boxSizing: 'border-box' }}
                />
              </div>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>رقم الهاتف</label>
              <input
                type="text"
                value={docPhone}
                onChange={(e) => setDocPhone(e.target.value)}
                placeholder="0770..."
                style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', boxSizing: 'border-box' }}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
              <button type="button" onClick={() => setShowDoctorModal(false)} style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid var(--border-color)', cursor: 'pointer' }}>
                إلغاء
              </button>
              <button type="submit" disabled={savingDoctor} style={{ padding: '8px 20px', borderRadius: '8px', border: 'none', background: '#0284c7', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>
                {savingDoctor ? 'جاري الحفظ...' : 'حفظ الطبيب'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quick Debt Pay Modal */}
      {payingSample && (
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
            onSubmit={handleConfirmDebtPayment}
            style={{
              width: '380px',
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
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900 }}>تسديد دين المريض</h3>
              <button type="button" onClick={() => setPayingSample(null)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>
            <div style={{ fontSize: '13px', color: 'var(--text-muted)', fontWeight: 600 }}>
              المريض: <strong style={{ color: 'var(--text-main)' }}>{payingSample.patient?.name}</strong> | المتبقي:{' '}
              <strong style={{ color: '#dc2626' }}>
                {payingSample.remainingCalc.toLocaleString('en-US')} {currency}
              </strong>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>المبلغ المستلم ({currency})</label>
              <input
                type="text"
                value={payAmountInput}
                onChange={(e) => setPayAmountInput(e.target.value)}
                style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border-color)', fontWeight: 800, boxSizing: 'border-box' }}
              />
            </div>
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '8px 10px',
                borderRadius: '8px',
                border: `1px solid ${
                  printPosAfterDebtPay ? 'rgba(15, 118, 110, 0.45)' : 'var(--border-color)'
                }`,
                backgroundColor: printPosAfterDebtPay
                  ? 'rgba(15, 118, 110, 0.08)'
                  : 'var(--bg-input)',
                cursor: 'pointer',
                fontSize: '12.5px',
                fontWeight: 700,
                color: 'var(--text-main)',
              }}
            >
              <input
                type="checkbox"
                checked={printPosAfterDebtPay}
                onChange={(e) => setPrintPosAfterDebtPay(e.target.checked)}
              />
              <ReceiptText size={14} color="#0f766e" />
              <span>طباعة فاتورة حرارية بعد القبض</span>
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
              <button type="button" onClick={() => setPayingSample(null)} style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid var(--border-color)', cursor: 'pointer' }}>
                إلغاء
              </button>
              <button type="submit" disabled={savingPay} style={{ padding: '8px 20px', borderRadius: '8px', border: 'none', background: '#0f766e', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>
                {savingPay ? 'جاري التسديد...' : 'تأكيد القبض'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Social Security Receipt Preview Modal (lazy-loaded only when opened) */}
      {previewReceiptUrl && (
        <PrintPreviewModal
          previewUrl={previewReceiptUrl}
          onClose={() => setPreviewReceiptUrl(null)}
          onChangeUrl={setPreviewReceiptUrl}
          defaultPaperSize={labProfile?.paperSize || 'A5'}
          zIndex={110}
        />
      )}
    </div>
  );
}

export default function FinancialsPage() {
  const pathname = usePathname();
  const isDoctorsRoute = Boolean(pathname?.startsWith('/doctors'));
  const initialRightTab = isDoctorsRoute ? 'DOCTORS' : 'DEBTS';
  const initialLeftFilter = pathname?.startsWith('/expenses') ? 'EXPENSE' : 'ALL';
  const initialSection = isDoctorsRoute ? 'DOCTORS' : 'OVERVIEW';
  return (
    <UnifiedFinancialsView
      initialRightTab={initialRightTab}
      initialLeftFilter={initialLeftFilter}
      initialSection={initialSection}
    />
  );
}
