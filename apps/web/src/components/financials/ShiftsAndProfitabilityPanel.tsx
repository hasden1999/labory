'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Banknote,
  Calculator,
  CheckCircle2,
  Clock,
  Download,
  Lock,
  PlayCircle,
  Printer,
  RefreshCw,
  Search,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { apiRequest, getCurrentUser } from '../../lib/api';
import {
  buildShiftZReportHtml,
  classifyShiftVariance,
  downloadArabicCsv,
  formatCashierLabel,
  formatShiftDurationArabic,
  type ShiftZReportInput,
} from '../../lib/csvExport';
import { formatEnglishDate, formatEnglishDateTime, toEnglishDigits } from '../../lib/formatters';
import { normalizeSectionToEnglish } from '@lab-manager/domain';
import { useLab } from '../LabContext';
import { useToast } from '../Toast';

export interface ShiftsAndProfitabilityPanelProps {
  mode?: 'SHIFTS' | 'PROFITABILITY';
  onShiftChanged?: () => void;
}

interface ShiftRecord extends ShiftZReportInput {
  id: string;
  shiftNumber: number;
  openedById: string;
  closedById: string | null;
  openedAt: string | null;
  closedAt: string | null;
  startingCash: number;
  cashSales?: number;
  electronicSales?: number;
  expenses?: number;
  expectedCash: number | null;
  actualCash: number | null;
  discrepancy: number | null;
  status: string;
  notes: string | null;
  createdAt?: string | null;
}

interface TestProfitabilityRow {
  testId: string;
  code: string | null;
  name: string;
  category: string;
  count: number;
  totalRevenue: number;
  totalCost: number;
  netProfit: number;
  marginPercent: number;
}

type ProfitabilityTimeframe = 'today' | 'week' | 'month' | 'year' | 'all';
type SortField = 'name' | 'count' | 'totalRevenue' | 'totalCost' | 'netProfit' | 'marginPercent';
type SortDir = 'asc' | 'desc';

const PROFITABILITY_TIMEFRAMES: Array<{ id: ProfitabilityTimeframe; label: string }> = [
  { id: 'today', label: 'اليوم' },
  { id: 'week', label: 'الأسبوع' },
  { id: 'month', label: 'الشهر' },
  { id: 'year', label: 'السنة' },
  { id: 'all', label: 'الكل' },
];

const OPENING_FLOAT_PRESETS = [0, 50000, 100000, 250000];

function parseNumericInput(raw: string): number {
  const cleaned = toEnglishDigits(raw).replace(/[,\s]/g, '').trim();
  if (!cleaned) return Number.NaN;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function getMarginBadgeStyle(marginPercent: number): {
  bg: string;
  color: string;
  border: string;
} {
  if (marginPercent >= 60) {
    return { bg: '#dcfce7', color: '#15803d', border: '#86efac' };
  }
  if (marginPercent >= 30) {
    return { bg: '#e0f2fe', color: '#0369a1', border: '#7dd3fc' };
  }
  if (marginPercent > 0) {
    return { bg: '#fef3c7', color: '#b45309', border: '#fcd34d' };
  }
  return { bg: '#fee2e2', color: '#b91c1c', border: '#fca5a5' };
}

export default function ShiftsAndProfitabilityPanel({
  mode = 'SHIFTS',
  onShiftChanged,
}: ShiftsAndProfitabilityPanelProps) {
  const toast = useToast();
  const { labProfile } = useLab();
  const currency = labProfile?.currency || 'د.ع';

  // ==================== SHIFTS STATE ====================
  const [currentShift, setCurrentShift] = useState<ShiftRecord | null>(null);
  const [shiftHistory, setShiftHistory] = useState<ShiftRecord[]>([]);
  const [shiftsLoading, setShiftsLoading] = useState(true);
  const [shiftsError, setShiftsError] = useState<string | null>(null);
  const [, setClockTick] = useState(0);

  // Open Shift form state
  const [startingCashInput, setStartingCashInput] = useState('0');
  const [cashierNameInput, setCashierNameInput] = useState(() => {
    const user = getCurrentUser();
    return user?.name ? String(user.name) : '';
  });
  const [openNotesInput, setOpenNotesInput] = useState('');
  const [openingShift, setOpeningShift] = useState(false);

  // Close Shift modal state
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [actualCashInput, setActualCashInput] = useState('');
  const [closedByInput, setClosedByInput] = useState('');
  const [closeNotesInput, setCloseNotesInput] = useState('');
  const [closingShift, setClosingShift] = useState(false);

  // Recently closed shift banner + Z-Report preview modal
  const [justClosedShift, setJustClosedShift] = useState<ShiftRecord | null>(null);
  const [zReportShift, setZReportShift] = useState<ShiftRecord | null>(null);
  const zReportIframeRef = useRef<HTMLIFrameElement | null>(null);

  // ==================== PROFITABILITY STATE ====================
  const [profTimeframe, setProfTimeframe] = useState<ProfitabilityTimeframe>('month');
  const [profRows, setProfRows] = useState<TestProfitabilityRow[]>([]);
  const [profLoading, setProfLoading] = useState(false);
  const [profError, setProfError] = useState<string | null>(null);
  const [profSearch, setProfSearch] = useState('');
  const [sortField, setSortField] = useState<SortField>('totalRevenue');
  const [sortDir, setSortDir] = useState<SortDir>('desc');

  // ==================== LOADERS ====================
  const loadShifts = useCallback(
    async (silent = false) => {
      if (!silent) {
        setShiftsLoading(true);
        setShiftsError(null);
      }
      try {
        const [curRes, histRes] = await Promise.all([
          apiRequest<ShiftRecord | null>('/financials/shifts/current', 'GET', undefined, {
            forceRevalidate: true,
          }),
          apiRequest<ShiftRecord[]>('/financials/shifts/history?limit=100', 'GET', undefined, {
            forceRevalidate: true,
          }),
        ]);
        setCurrentShift(curRes && curRes.id ? curRes : null);
        setShiftHistory(Array.isArray(histRes) ? histRes : []);
        setShiftsError(null);
      } catch (err: any) {
        const msg = err?.message || 'تعذر جلب بيانات الشفتات من الخادم';
        setShiftsError(msg);
        if (!silent) toast.error(msg);
      } finally {
        if (!silent) setShiftsLoading(false);
      }
    },
    [toast]
  );

  const loadProfitability = useCallback(
    async (silent = false) => {
      if (!silent) {
        setProfLoading(true);
        setProfError(null);
      }
      try {
        const res = await apiRequest<TestProfitabilityRow[]>(
          `/financials/test-profitability?timeframe=${encodeURIComponent(profTimeframe)}`,
          'GET',
          undefined,
          { forceRevalidate: true }
        );
        setProfRows(Array.isArray(res) ? res : []);
        setProfError(null);
      } catch (err: any) {
        const msg = err?.message || 'تعذر حساب تحليل ربحية التحاليل';
        setProfError(msg);
        if (!silent) toast.error(msg);
      } finally {
        if (!silent) setProfLoading(false);
      }
    },
    [profTimeframe, toast]
  );

  useEffect(() => {
    if (mode === 'SHIFTS') {
      void loadShifts(false);
    } else {
      void loadProfitability(false);
    }
  }, [mode, loadShifts, loadProfitability]);

  // Live duration refresh every 30s while a shift is open
  useEffect(() => {
    if (mode !== 'SHIFTS' || !currentShift) return;
    const interval = setInterval(() => setClockTick((t) => t + 1), 30000);
    return () => clearInterval(interval);
  }, [mode, currentShift]);

  // Live sync events from LAN / other tabs
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const handleSync = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (mode === 'SHIFTS') {
          void loadShifts(true);
        } else {
          void loadProfitability(true);
        }
      }, 300);
    };
    window.addEventListener('labryo:financial', handleSync);
    window.addEventListener('labryo:sample', handleSync);
    window.addEventListener('labryo:sync-reconnect', handleSync);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('labryo:financial', handleSync);
      window.removeEventListener('labryo:sample', handleSync);
      window.removeEventListener('labryo:sync-reconnect', handleSync);
    };
  }, [mode, loadShifts, loadProfitability]);

  // ==================== SHIFT ACTIONS ====================
  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedStarting = startingCashInput.trim() === '' ? 0 : parseNumericInput(startingCashInput);
    if (!Number.isFinite(parsedStarting) || parsedStarting < 0) {
      toast.warning('يرجى إدخال رصيد افتتاحي صحيح (0 أو أكبر)');
      return;
    }

    setOpeningShift(true);
    try {
      await apiRequest('/financials/shifts/open', 'POST', {
        startingCash: parsedStarting,
        openedById: cashierNameInput.trim() || undefined,
        notes: openNotesInput.trim() || undefined,
      });
      toast.success('تم فتح شفت جديد بنجاح');
      setOpenNotesInput('');
      setJustClosedShift(null);
      await loadShifts(false);
      onShiftChanged?.();
    } catch (err: any) {
      toast.error(err?.message || 'تعذر فتح الشفت');
    } finally {
      setOpeningShift(false);
    }
  };

  const openCloseShiftModal = () => {
    if (!currentShift) return;
    const user = getCurrentUser();
    setActualCashInput(String(Math.max(0, Number(currentShift.expectedCash ?? 0))));
    setClosedByInput(
      user?.name
        ? String(user.name)
        : currentShift.openedById && currentShift.openedById !== 'single_operator'
          ? currentShift.openedById
          : ''
    );
    setCloseNotesInput(currentShift.notes || '');
    setShowCloseModal(true);
  };

  const liveCloseVariance = useMemo(() => {
    if (!currentShift) return null;
    const parsedActual = parseNumericInput(actualCashInput);
    if (!Number.isFinite(parsedActual) || parsedActual < 0) return null;
    const expected = Number(currentShift.expectedCash ?? 0);
    return classifyShiftVariance(parsedActual - expected, currency);
  }, [actualCashInput, currentShift, currency]);

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentShift) return;

    const parsedActual = parseNumericInput(actualCashInput);
    if (!Number.isFinite(parsedActual) || parsedActual < 0) {
      toast.warning('يرجى إدخال قيمة الجرد النقدي الفعلي بشكل صحيح');
      return;
    }

    setClosingShift(true);
    try {
      const closedRes = await apiRequest<ShiftRecord>('/financials/shifts/close', 'POST', {
        shiftId: currentShift.id,
        actualCash: parsedActual,
        closedById: closedByInput.trim() || undefined,
        notes: closeNotesInput.trim(),
      });

      // Preserve the live shift breakdown captured right before closing so instant Z-Report displays full details
      const enrichedClosed: ShiftRecord = {
        ...closedRes,
        cashSales: currentShift.cashSales,
        electronicSales: currentShift.electronicSales,
        expenses: currentShift.expenses,
      };
      setJustClosedShift(enrichedClosed);
      setShowCloseModal(false);
      toast.success(`تم إغلاق الشفت #${enrichedClosed.shiftNumber} بنجاح`);
      await loadShifts(false);
      onShiftChanged?.();
    } catch (err: any) {
      toast.error(err?.message || 'تعذر إغلاق الشفت');
    } finally {
      setClosingShift(false);
    }
  };

  const closedShifts = useMemo(
    () => shiftHistory.filter((s) => String(s.status || '').toUpperCase() === 'CLOSED'),
    [shiftHistory]
  );

  const zReportHtml = useMemo(() => {
    if (!zReportShift) return '';
    return buildShiftZReportHtml(zReportShift, {
      labName: labProfile?.labName,
      labSubtitle: labProfile?.labSubtitle,
      address: labProfile?.address,
      phone: labProfile?.phone,
      currency,
      doctorName: labProfile?.doctorName,
    });
  }, [zReportShift, labProfile, currency]);

  const handlePrintZReport = () => {
    try {
      const cw = zReportIframeRef.current?.contentWindow;
      if (cw) {
        cw.focus();
        cw.print();
      } else {
        toast.error('تعذر تجهيز نافذة الطباعة لتقرير Z-Report');
      }
    } catch (err: any) {
      toast.error(err?.message || 'تعذر تشغيل الطباعة');
    }
  };

  const handleExportShiftsCsv = () => {
    if (closedShifts.length === 0) {
      toast.warning('لا توجد شفتات مغلقة للتصدير');
      return;
    }
    const headers = [
      'رقم الشفت',
      'معرّف الشفت',
      'الكاشير (الفتح)',
      'مُغلق الشفت',
      'وقت الفتح',
      'وقت الإغلاق',
      `الرصيد الافتتاحي (${currency})`,
      `المتوقع في الدرج (${currency})`,
      `الجرد الفعلي (${currency})`,
      `الفارق (${currency})`,
      'حالة المطابقة',
      'الملاحظات',
    ];
    const rows = closedShifts.map((s) => {
      const variance = classifyShiftVariance(s.discrepancy, currency);
      return [
        s.shiftNumber,
        s.id,
        formatCashierLabel(s.openedById),
        formatCashierLabel(s.closedById || s.openedById),
        formatEnglishDateTime(s.openedAt),
        formatEnglishDateTime(s.closedAt),
        Number(s.startingCash || 0),
        Number(s.expectedCash || 0),
        Number(s.actualCash || 0),
        Number(s.discrepancy || 0),
        variance.label,
        s.notes || '',
      ];
    });
    const todayIso = formatEnglishDate(new Date(), 'ISO');
    const ok = downloadArabicCsv(`سجل_الشفتات_${todayIso}.csv`, headers, rows);
    if (ok) {
      toast.success(`تم تصدير ${closedShifts.length} شفت إلى ملف Excel (CSV) بنجاح`);
    }
  };

  // ==================== PROFITABILITY COMPUTATIONS ====================
  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir(field === 'name' ? 'asc' : 'desc');
    }
  };

  const filteredAndSortedProf = useMemo(() => {
    const q = profSearch.trim().toLowerCase();
    const filtered = q
      ? profRows.filter(
          (r) =>
            r.name.toLowerCase().includes(q) ||
            (r.code || '').toLowerCase().includes(q) ||
            normalizeSectionToEnglish(r.category).toLowerCase().includes(q) ||
            (r.category || '').toLowerCase().includes(q)
        )
      : profRows;

    const dirMultiplier = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sortField === 'name') {
        return a.name.localeCompare(b.name, 'ar') * dirMultiplier;
      }
      return (Number(a[sortField] || 0) - Number(b[sortField] || 0)) * dirMultiplier;
    });
  }, [profRows, profSearch, sortField, sortDir]);

  const profKpis = useMemo(() => {
    let totalCount = 0;
    let totalRevenue = 0;
    let totalCost = 0;
    for (const row of filteredAndSortedProf) {
      totalCount += Number(row.count || 0);
      totalRevenue += Number(row.totalRevenue || 0);
      totalCost += Number(row.totalCost || 0);
    }
    const totalNetProfit = totalRevenue - totalCost;
    const avgMarginPercent =
      totalRevenue > 0 ? Math.round((totalNetProfit / totalRevenue) * 100) : 0;
    return {
      testsVariety: filteredAndSortedProf.length,
      totalCount,
      totalRevenue,
      totalCost,
      totalNetProfit,
      avgMarginPercent,
    };
  }, [filteredAndSortedProf]);

  const handleExportProfitabilityCsv = () => {
    if (filteredAndSortedProf.length === 0) {
      toast.warning('لا توجد بيانات ربحية للتصدير');
      return;
    }
    const headers = [
      'رمز التحليل',
      'اسم التحليل',
      'القسم / التصنيف',
      'عدد المرات',
      `إجمالي الإيرادات (${currency})`,
      `التكلفة التقديرية / الكواشف (${currency})`,
      `صافي الربح (${currency})`,
      'هامش الربح %',
    ];
    const rows = filteredAndSortedProf.map((r) => [
      r.code || '',
      r.name,
      normalizeSectionToEnglish(r.category),
      Number(r.count || 0),
      Number(r.totalRevenue || 0),
      Number(r.totalCost || 0),
      Number(r.netProfit || 0),
      `${Number(r.marginPercent || 0)}%`,
    ]);
    const todayIso = formatEnglishDate(new Date(), 'ISO');
    const ok = downloadArabicCsv(`ربحية_التحاليل_${profTimeframe}_${todayIso}.csv`, headers, rows);
    if (ok) {
      toast.success(`تم تصدير ربحية ${filteredAndSortedProf.length} تحليل إلى Excel (CSV)`);
    }
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowUpDown size={13} style={{ opacity: 0.45 }} />;
    }
    return sortDir === 'asc' ? <ArrowUp size={13} color="#0f766e" /> : <ArrowDown size={13} color="#0f766e" />;
  };

  // ==================== RENDER: SHIFTS & Z-REPORT ====================
  if (mode === 'SHIFTS') {
    const justClosedVariance = justClosedShift
      ? classifyShiftVariance(justClosedShift.discrepancy, currency)
      : null;

    return (
      <div
        dir="rtl"
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          padding: '10px 16px 18px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
        }}
      >
        {shiftsError && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: '10px',
              backgroundColor: 'rgba(220, 38, 38, 0.1)',
              border: '1px solid rgba(220, 38, 38, 0.35)',
              color: '#b91c1c',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              fontSize: '12.5px',
              fontWeight: 700,
            }}
          >
            <span>{shiftsError}</span>
            <button
              type="button"
              onClick={() => void loadShifts(false)}
              style={{
                padding: '5px 12px',
                borderRadius: '7px',
                border: 'none',
                backgroundColor: '#dc2626',
                color: '#ffffff',
                fontSize: '12px',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <RefreshCw size={13} />
              <span>إعادة المحاولة</span>
            </button>
          </div>
        )}

        {/* Instant Post-Close Z-Report Banner */}
        {justClosedShift && justClosedVariance && (
          <div
            style={{
              padding: '14px 16px',
              borderRadius: '12px',
              backgroundColor: justClosedVariance.badgeBg,
              border: `1.5px solid ${justClosedVariance.badgeBorder}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <CheckCircle2 size={22} color={justClosedVariance.badgeColor} />
              <div>
                <div style={{ fontSize: '14px', fontWeight: 900, color: justClosedVariance.badgeColor }}>
                  تم إغلاق الشفت #{justClosedShift.shiftNumber} ومطابقة الدرج — النتيجة:{' '}
                  {justClosedVariance.label} ({justClosedVariance.formattedSigned})
                </div>
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#334155', marginTop: '2px' }}>
                  المتوقع: {Number(justClosedShift.expectedCash || 0).toLocaleString('en-US')} {currency} • الجرد الفعلي:{' '}
                  {Number(justClosedShift.actualCash || 0).toLocaleString('en-US')} {currency}
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <button
                type="button"
                onClick={() => setZReportShift(justClosedShift)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '7px',
                  padding: '8px 16px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#0f766e',
                  color: '#ffffff',
                  fontSize: '13px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  boxShadow: '0 2px 6px rgba(15, 118, 110, 0.25)',
                }}
              >
                <Printer size={15} />
                <span>طباعة تقرير Z-Report</span>
              </button>
              <button
                type="button"
                onClick={() => setJustClosedShift(null)}
                title="إخفاء"
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '8px',
                  border: '1px solid rgba(15, 23, 42, 0.15)',
                  backgroundColor: '#ffffff',
                  color: '#475569',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
              >
                <X size={15} />
              </button>
            </div>
          </div>
        )}

        {/* Active Shift Status OR Open New Shift Card */}
        <section
          style={{
            backgroundColor: 'var(--bg-card)',
            border: currentShift ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
            borderRadius: '14px',
            padding: '16px 18px',
            boxShadow: 'var(--shadow-card)',
          }}
        >
          {shiftsLoading ? (
            <div style={{ padding: '26px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px', fontWeight: 700 }}>
              جاري تحميل حالة شفت الصندوق...
            </div>
          ) : currentShift ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {/* Active Shift Header */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '12px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '5px 12px',
                      borderRadius: '999px',
                      backgroundColor: '#dcfce7',
                      color: '#15803d',
                      border: '1px solid #86efac',
                      fontSize: '12.5px',
                      fontWeight: 900,
                    }}
                  >
                    <Clock size={14} />
                    <span>شفت مفتوح #{currentShift.shiftNumber}</span>
                  </span>
                  <span style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-main)' }}>
                    الكاشير: {formatCashierLabel(currentShift.openedById)}
                  </span>
                  <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)' }}>
                    • وقت الفتح: <span dir="ltr">{formatEnglishDateTime(currentShift.openedAt)}</span>
                  </span>
                  <span
                    style={{
                      fontSize: '12px',
                      fontWeight: 800,
                      color: '#0f766e',
                      backgroundColor: 'rgba(15, 118, 110, 0.1)',
                      padding: '3px 10px',
                      borderRadius: '999px',
                    }}
                  >
                    مدة الشفت: {formatShiftDurationArabic(currentShift.openedAt)}
                  </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => void loadShifts(false)}
                    title="تحديث الرصيد الحي"
                    style={{
                      padding: '7px 11px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                  >
                    <RefreshCw size={14} />
                    <span>تحديث</span>
                  </button>
                  <button
                    type="button"
                    onClick={openCloseShiftModal}
                    style={{
                      padding: '8px 18px',
                      borderRadius: '9px',
                      border: 'none',
                      backgroundColor: '#dc2626',
                      color: '#ffffff',
                      fontSize: '13px',
                      fontWeight: 900,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '7px',
                      boxShadow: '0 2px 6px rgba(220, 38, 38, 0.28)',
                    }}
                  >
                    <Lock size={15} />
                    <span>إغلاق الشفت ومطابقة الدرج</span>
                  </button>
                </div>
              </div>

              {/* Active Shift KPI Cards */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
                  gap: '10px',
                }}
              >
                <div
                  style={{
                    padding: '12px 14px',
                    borderRadius: '10px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                  }}
                >
                  <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)' }}>
                    الرصيد الافتتاحي (العهدة)
                  </div>
                  <div style={{ fontSize: '18px', fontWeight: 900, color: 'var(--text-main)', marginTop: '4px' }}>
                    {Number(currentShift.startingCash || 0).toLocaleString('en-US')} {currency}
                  </div>
                </div>

                <div
                  style={{
                    padding: '12px 14px',
                    borderRadius: '10px',
                    border: '1px solid rgba(22, 163, 74, 0.3)',
                    backgroundColor: 'rgba(22, 163, 74, 0.06)',
                  }}
                >
                  <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#15803d' }}>
                    المقبوضات النقدية (خلال الشفت)
                  </div>
                  <div style={{ fontSize: '18px', fontWeight: 900, color: '#15803d', marginTop: '4px' }}>
                    + {Number(currentShift.cashSales || 0).toLocaleString('en-US')} {currency}
                  </div>
                </div>

                <div
                  style={{
                    padding: '12px 14px',
                    borderRadius: '10px',
                    border: '1px solid rgba(220, 38, 38, 0.3)',
                    backgroundColor: 'rgba(220, 38, 38, 0.06)',
                  }}
                >
                  <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#b91c1c' }}>
                    المصاريف النقدية (خلال الشفت)
                  </div>
                  <div style={{ fontSize: '18px', fontWeight: 900, color: '#dc2626', marginTop: '4px' }}>
                    - {Number(currentShift.expenses || 0).toLocaleString('en-US')} {currency}
                  </div>
                </div>

                <div
                  style={{
                    padding: '12px 14px',
                    borderRadius: '10px',
                    border: '1.5px solid #0f766e',
                    backgroundColor: 'rgba(15, 118, 110, 0.08)',
                  }}
                >
                  <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#0f766e' }}>
                    الرصيد المتوقع في الدرج الآن
                  </div>
                  <div style={{ fontSize: '20px', fontWeight: 900, color: '#0f766e', marginTop: '4px' }}>
                    {Number(currentShift.expectedCash || 0).toLocaleString('en-US')} {currency}
                  </div>
                </div>
              </div>

              {(Number(currentShift.electronicSales || 0) > 0 || currentShift.notes) && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '10px',
                    padding: '8px 12px',
                    borderRadius: '8px',
                    backgroundColor: 'var(--bg-input)',
                    fontSize: '12px',
                    color: 'var(--text-muted)',
                    fontWeight: 700,
                  }}
                >
                  {Number(currentShift.electronicSales || 0) > 0 && (
                    <span>
                      💳 المقبوضات الإلكترونية / البطاقات خلال الشفت:{' '}
                      <strong style={{ color: '#0284c7' }}>
                        {Number(currentShift.electronicSales || 0).toLocaleString('en-US')} {currency}
                      </strong>{' '}
                      (خارج النقد الفعلي للدرج)
                    </span>
                  )}
                  {currentShift.notes && <span>📝 ملاحظة: {currentShift.notes}</span>}
                </div>
              )}
            </div>
          ) : (
            /* Open New Shift Form */
            <form onSubmit={handleOpenShift} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div
                    style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: '10px',
                      backgroundColor: 'rgba(15, 118, 110, 0.12)',
                      color: '#0f766e',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <PlayCircle size={22} />
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                      فتح شفت جديد (إدارة درج الصندوق)
                    </h3>
                    <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600, marginTop: '2px' }}>
                      لا يوجد شفت مفتوح حالياً. أدخل الرصيد الافتتاحي (العهدة) لبدء تتبّع النقدية وإصدار تقرير Z-Report عند الإغلاق.
                    </div>
                  </div>
                </div>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: '12px',
                  alignItems: 'end',
                }}
              >
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '5px', color: 'var(--text-main)' }}>
                    الرصيد الافتتاحي في الدرج ({currency})
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={startingCashInput}
                    onChange={(e) => setStartingCashInput(e.target.value)}
                    placeholder="0"
                    style={{
                      width: '100%',
                      height: '38px',
                      padding: '0 12px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '14px',
                      fontWeight: 800,
                      boxSizing: 'border-box',
                    }}
                  />
                  <div style={{ display: 'flex', gap: '6px', marginTop: '6px', flexWrap: 'wrap' }}>
                    {OPENING_FLOAT_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setStartingCashInput(String(preset))}
                        style={{
                          padding: '2px 8px',
                          borderRadius: '6px',
                          border: '1px solid var(--border-color)',
                          backgroundColor: 'var(--bg-card)',
                          color: 'var(--text-muted)',
                          fontSize: '11px',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {preset.toLocaleString('en-US')}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '5px', color: 'var(--text-main)' }}>
                    اسم الكاشير / المستلم (اختياري)
                  </label>
                  <input
                    type="text"
                    value={cashierNameInput}
                    onChange={(e) => setCashierNameInput(e.target.value)}
                    placeholder="مثال: أحمد علي"
                    style={{
                      width: '100%',
                      height: '38px',
                      padding: '0 12px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '13px',
                      fontWeight: 600,
                      boxSizing: 'border-box',
                    }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '5px', color: 'var(--text-main)' }}>
                    ملاحظات فتح الشفت (اختياري)
                  </label>
                  <input
                    type="text"
                    value={openNotesInput}
                    onChange={(e) => setOpenNotesInput(e.target.value)}
                    placeholder="مثال: شفت صباحي، فكة نقدية..."
                    style={{
                      width: '100%',
                      height: '38px',
                      padding: '0 12px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '13px',
                      fontWeight: 600,
                      boxSizing: 'border-box',
                    }}
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="submit"
                    disabled={openingShift}
                    style={{
                      height: '38px',
                      padding: '0 22px',
                      borderRadius: '9px',
                      border: 'none',
                      backgroundColor: '#0f766e',
                      color: '#ffffff',
                      fontSize: '13.5px',
                      fontWeight: 900,
                      cursor: openingShift ? 'wait' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '7px',
                      boxShadow: '0 2px 6px rgba(15, 118, 110, 0.28)',
                      width: '100%',
                      justifyContent: 'center',
                    }}
                  >
                    <PlayCircle size={16} />
                    <span>{openingShift ? 'جاري فتح الشفت...' : 'فتح شفت جديد'}</span>
                  </button>
                </div>
              </div>
            </form>
          )}
        </section>

        {/* Past Closed Shifts History Table */}
        <section
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '14px',
            boxShadow: 'var(--shadow-card)',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              padding: '12px 16px',
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Banknote size={18} color="#0f766e" />
              <h3 style={{ margin: 0, fontSize: '14.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                سجل الشفتات المغلقة وتقارير Z-Report ({closedShifts.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={handleExportShiftsCsv}
              disabled={closedShifts.length === 0}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 13px',
                borderRadius: '8px',
                border: '1px solid #0f766e',
                backgroundColor: closedShifts.length === 0 ? 'var(--bg-input)' : 'rgba(15, 118, 110, 0.08)',
                color: closedShifts.length === 0 ? 'var(--text-muted)' : '#0f766e',
                fontSize: '12px',
                fontWeight: 800,
                cursor: closedShifts.length === 0 ? 'not-allowed' : 'pointer',
                opacity: closedShifts.length === 0 ? 0.55 : 1,
              }}
            >
              <Download size={14} />
              <span>تصدير Excel (CSV)</span>
            </button>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)', backgroundColor: 'var(--bg-input)' }}>
                  <th style={{ textAlign: 'right', padding: '10px 12px', fontWeight: 800 }}>الشفت</th>
                  <th style={{ textAlign: 'right', padding: '10px 10px', fontWeight: 800 }}>الكاشير</th>
                  <th style={{ textAlign: 'center', padding: '10px 10px', fontWeight: 800 }}>الفتح / الإغلاق</th>
                  <th style={{ textAlign: 'left', padding: '10px 10px', fontWeight: 800 }}>الافتتاحي</th>
                  <th style={{ textAlign: 'left', padding: '10px 10px', fontWeight: 800 }}>المتوقع</th>
                  <th style={{ textAlign: 'left', padding: '10px 10px', fontWeight: 800 }}>الجرد الفعلي</th>
                  <th style={{ textAlign: 'center', padding: '10px 10px', fontWeight: 800 }}>المطابقة / الفارق</th>
                  <th style={{ textAlign: 'right', padding: '10px 10px', fontWeight: 800 }}>الملاحظات</th>
                  <th style={{ textAlign: 'center', padding: '10px 12px', fontWeight: 800 }}>Z-Report</th>
                </tr>
              </thead>
              <tbody>
                {shiftsLoading ? (
                  <tr>
                    <td colSpan={9} style={{ padding: '32px', textAlign: 'center', color: 'var(--text-muted)' }}>
                      جاري تحميل سجل الشفتات...
                    </td>
                  </tr>
                ) : closedShifts.length === 0 ? (
                  <tr>
                    <td colSpan={9} style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)', fontWeight: 600 }}>
                      لا توجد شفتات مغلقة بعد. عند إغلاق أي شفت سيظهر هنا مع زر طباعة Z-Report.
                    </td>
                  </tr>
                ) : (
                  closedShifts.map((shift) => {
                    const variance = classifyShiftVariance(shift.discrepancy, currency);
                    return (
                      <tr key={shift.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <td style={{ padding: '10px 12px', fontWeight: 900, color: 'var(--text-main)' }}>
                          #{shift.shiftNumber}
                        </td>
                        <td style={{ padding: '10px 10px' }}>
                          <div style={{ fontWeight: 800, color: 'var(--text-main)' }}>
                            {formatCashierLabel(shift.openedById)}
                          </div>
                          {shift.closedById && shift.closedById !== shift.openedById && (
                            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                              أُغلق بواسطة: {formatCashierLabel(shift.closedById)}
                            </div>
                          )}
                        </td>
                        <td style={{ padding: '10px 10px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '11.5px' }}>
                          <div dir="ltr">{formatEnglishDateTime(shift.openedAt)}</div>
                          <div dir="ltr" style={{ fontWeight: 700, color: 'var(--text-main)' }}>
                            {formatEnglishDateTime(shift.closedAt)}
                          </div>
                        </td>
                        <td style={{ padding: '10px 10px', textAlign: 'left', fontWeight: 700 }}>
                          {Number(shift.startingCash || 0).toLocaleString('en-US')} {currency}
                        </td>
                        <td style={{ padding: '10px 10px', textAlign: 'left', fontWeight: 800, color: '#0f766e' }}>
                          {Number(shift.expectedCash || 0).toLocaleString('en-US')} {currency}
                        </td>
                        <td style={{ padding: '10px 10px', textAlign: 'left', fontWeight: 900, color: 'var(--text-main)' }}>
                          {Number(shift.actualCash || 0).toLocaleString('en-US')} {currency}
                        </td>
                        <td style={{ padding: '10px 10px', textAlign: 'center' }}>
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                              padding: '3px 10px',
                              borderRadius: '999px',
                              backgroundColor: variance.badgeBg,
                              color: variance.badgeColor,
                              border: `1px solid ${variance.badgeBorder}`,
                              fontSize: '11.5px',
                              fontWeight: 900,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            <span>{variance.label}</span>
                            <span dir="ltr">({variance.formattedSigned})</span>
                          </span>
                        </td>
                        <td
                          style={{
                            padding: '10px 10px',
                            color: 'var(--text-muted)',
                            maxWidth: '180px',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={shift.notes || ''}
                        >
                          {shift.notes || '—'}
                        </td>
                        <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                          <button
                            type="button"
                            onClick={() => setZReportShift(shift)}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '5px 11px',
                              borderRadius: '7px',
                              border: '1px solid #0284c7',
                              backgroundColor: 'rgba(2, 132, 199, 0.08)',
                              color: '#0284c7',
                              fontSize: '11.5px',
                              fontWeight: 800,
                              cursor: 'pointer',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            <Printer size={13} />
                            <span>طباعة Z-Report</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Close Shift & Cash Reconciliation Modal */}
        {showCloseModal && currentShift && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              backgroundColor: 'rgba(15, 23, 42, 0.6)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 120,
              padding: '16px',
            }}
          >
            <form
              onSubmit={handleCloseShift}
              style={{
                width: '470px',
                maxWidth: '100%',
                backgroundColor: 'var(--bg-card)',
                borderRadius: '14px',
                border: '1px solid var(--border-color)',
                padding: '20px',
                display: 'flex',
                flexDirection: 'column',
                gap: '13px',
                boxShadow: '0 20px 50px rgba(15, 23, 42, 0.35)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Calculator size={19} color="#dc2626" />
                  <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900, color: 'var(--text-main)' }}>
                    إغلاق الشفت #{currentShift.shiftNumber} ومطابقة الدرج
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCloseModal(false)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
                >
                  <X size={18} />
                </button>
              </div>

              {/* Expected Drawer Summary */}
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: '10px',
                  backgroundColor: 'var(--bg-input)',
                  border: '1px solid var(--border-color)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                  fontSize: '12.5px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)', fontWeight: 700 }}>الرصيد الافتتاحي:</span>
                  <strong>{Number(currentShift.startingCash || 0).toLocaleString('en-US')} {currency}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#15803d', fontWeight: 700 }}>+ المقبوضات النقدية:</span>
                  <strong style={{ color: '#15803d' }}>+ {Number(currentShift.cashSales || 0).toLocaleString('en-US')} {currency}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#dc2626', fontWeight: 700 }}>- المصاريف النقدية:</span>
                  <strong style={{ color: '#dc2626' }}>- {Number(currentShift.expenses || 0).toLocaleString('en-US')} {currency}</strong>
                </div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    borderTop: '1px dashed var(--border-color)',
                    paddingTop: '7px',
                    marginTop: '2px',
                    fontSize: '14px',
                  }}
                >
                  <span style={{ color: '#0f766e', fontWeight: 900 }}>الرصيد المتوقع في الدرج:</span>
                  <strong style={{ color: '#0f766e' }}>
                    {Number(currentShift.expectedCash || 0).toLocaleString('en-US')} {currency}
                  </strong>
                </div>
              </div>

              {/* Counted Physical Cash */}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '5px' }}>
                  <label style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)' }}>
                    الجرد النقدي الفعلي المعدود ({currency})
                  </label>
                  <button
                    type="button"
                    onClick={() => setActualCashInput(String(Math.max(0, Number(currentShift.expectedCash || 0))))}
                    style={{
                      padding: '2px 8px',
                      borderRadius: '6px',
                      border: '1px solid #0f766e',
                      backgroundColor: 'rgba(15, 118, 110, 0.08)',
                      color: '#0f766e',
                      fontSize: '11px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    مطابقة تامة ({Number(currentShift.expectedCash || 0).toLocaleString('en-US')})
                  </button>
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  autoFocus
                  value={actualCashInput}
                  onChange={(e) => setActualCashInput(e.target.value)}
                  placeholder="أدخل المبلغ الفعلي الموجود بالدرج..."
                  style={{
                    width: '100%',
                    height: '42px',
                    padding: '0 12px',
                    borderRadius: '9px',
                    border: '1.5px solid #0f766e',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '16px',
                    fontWeight: 900,
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              {/* Live Variance Preview */}
              {liveCloseVariance ? (
                <div
                  style={{
                    padding: '10px 14px',
                    borderRadius: '10px',
                    backgroundColor: liveCloseVariance.badgeBg,
                    border: `1.5px solid ${liveCloseVariance.badgeBorder}`,
                    color: liveCloseVariance.badgeColor,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontWeight: 900,
                    fontSize: '13.5px',
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    {liveCloseVariance.status === 'MATCHED' ? (
                      <CheckCircle2 size={17} />
                    ) : (
                      <AlertTriangle size={17} />
                    )}
                    <span>المعاينة الفورية للمطابقة: {liveCloseVariance.label}</span>
                  </span>
                  <span dir="ltr" style={{ fontSize: '15px' }}>
                    {liveCloseVariance.formattedSigned}
                  </span>
                </div>
              ) : (
                <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600 }}>
                  أدخل مبلغ الجرد الفعلي لمعاينة الفارق (`مطابق` / `عجز` / `زيادة`) فوراً.
                </div>
              )}

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>
                  اسم المُغلق / الكاشير (اختياري)
                </label>
                <input
                  type="text"
                  value={closedByInput}
                  onChange={(e) => setClosedByInput(e.target.value)}
                  placeholder="اسم المسؤول عن الإغلاق"
                  style={{
                    width: '100%',
                    height: '36px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>
                  ملاحظات الإغلاق (اختياري)
                </label>
                <textarea
                  rows={2}
                  value={closeNotesInput}
                  onChange={(e) => setCloseNotesInput(e.target.value)}
                  placeholder="سبب أي عجز أو زيادة أو ملاحظات التسليم..."
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontFamily: 'inherit',
                    fontSize: '12.5px',
                    resize: 'vertical',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
                <button
                  type="button"
                  onClick={() => setShowCloseModal(false)}
                  style={{
                    padding: '8px 16px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={closingShift || !liveCloseVariance}
                  style={{
                    padding: '8px 20px',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: '#dc2626',
                    color: '#ffffff',
                    fontWeight: 900,
                    cursor: closingShift || !liveCloseVariance ? 'not-allowed' : 'pointer',
                    opacity: closingShift || !liveCloseVariance ? 0.6 : 1,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <Lock size={15} />
                  <span>{closingShift ? 'جاري الإغلاق...' : 'تأكيد إغلاق الشفت'}</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Printable Z-Report Preview Modal */}
        {zReportShift && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              backgroundColor: 'rgba(15, 23, 42, 0.65)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 130,
              padding: '16px',
            }}
          >
            <div
              style={{
                width: '760px',
                maxWidth: '96vw',
                height: '88vh',
                backgroundColor: 'var(--bg-card)',
                borderRadius: '14px',
                border: '1px solid var(--border-color)',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                boxShadow: '0 24px 60px rgba(15, 23, 42, 0.45)',
              }}
            >
              <div
                style={{
                  padding: '12px 16px',
                  borderBottom: '1px solid var(--border-color)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Printer size={18} color="#0f766e" />
                  <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 900, color: 'var(--text-main)' }}>
                    معاينة وطباعة تقرير Z-Report — الشفت #{zReportShift.shiftNumber}
                  </h3>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={handlePrintZReport}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '7px 16px',
                      borderRadius: '8px',
                      border: 'none',
                      backgroundColor: '#0f766e',
                      color: '#ffffff',
                      fontSize: '13px',
                      fontWeight: 900,
                      cursor: 'pointer',
                    }}
                  >
                    <Printer size={15} />
                    <span>طباعة التقرير</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setZReportShift(null)}
                    style={{
                      padding: '7px 12px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    إغلاق
                  </button>
                </div>
              </div>
              <iframe
                ref={zReportIframeRef}
                title={`تقرير Z-Report الشفت #${zReportShift.shiftNumber}`}
                srcDoc={zReportHtml}
                sandbox="allow-same-origin allow-modals"
                style={{
                  flex: 1,
                  width: '100%',
                  border: 'none',
                  backgroundColor: '#f8fafc',
                }}
              />
            </div>
          </div>
        )}
      </div>
    );
  }

  // ==================== RENDER: TEST PROFITABILITY ====================
  return (
    <div
      dir="rtl"
      style={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        padding: '10px 16px 14px 16px',
        overflow: 'hidden',
      }}
    >
      {/* Top Controls Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
            <TrendingUp size={19} color="#0f766e" />
            <h2 style={{ margin: 0, fontSize: '15px', fontWeight: 900, color: 'var(--text-main)' }}>
              تحليل ربحية التحاليل وتكلفة الكواشف
            </h2>
          </div>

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
            {PROFITABILITY_TIMEFRAMES.map((tf) => (
              <button
                key={tf.id}
                type="button"
                onClick={() => setProfTimeframe(tf.id)}
                style={{
                  padding: '5px 11px',
                  borderRadius: '6px',
                  border: 'none',
                  fontSize: '12px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  backgroundColor: profTimeframe === tf.id ? '#0f766e' : 'transparent',
                  color: profTimeframe === tf.id ? '#ffffff' : 'var(--text-muted)',
                }}
              >
                {tf.label}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', width: '230px' }}>
            <Search
              size={14}
              color="var(--text-muted)"
              style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
            />
            <input
              type="text"
              value={profSearch}
              onChange={(e) => setProfSearch(e.target.value)}
              placeholder="بحث باسم التحليل أو الرمز..."
              style={{
                width: '100%',
                height: '34px',
                padding: '0 10px 0 30px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-card)',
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
            onClick={handleExportProfitabilityCsv}
            disabled={filteredAndSortedProf.length === 0}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              height: '34px',
              padding: '0 13px',
              borderRadius: '8px',
              border: '1px solid #0f766e',
              backgroundColor: filteredAndSortedProf.length === 0 ? 'var(--bg-input)' : 'rgba(15, 118, 110, 0.08)',
              color: filteredAndSortedProf.length === 0 ? 'var(--text-muted)' : '#0f766e',
              fontSize: '12px',
              fontWeight: 800,
              cursor: filteredAndSortedProf.length === 0 ? 'not-allowed' : 'pointer',
              opacity: filteredAndSortedProf.length === 0 ? 0.55 : 1,
            }}
          >
            <Download size={14} />
            <span>تصدير Excel (CSV)</span>
          </button>

          <button
            type="button"
            onClick={() => void loadProfitability(false)}
            title="تحديث تحليل الربحية"
            style={{
              width: '34px',
              height: '34px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-muted)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {profError && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: '9px',
            backgroundColor: 'rgba(220, 38, 38, 0.1)',
            border: '1px solid rgba(220, 38, 38, 0.35)',
            color: '#b91c1c',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '12.5px',
            fontWeight: 700,
            flexShrink: 0,
          }}
        >
          <span>{profError}</span>
          <button
            type="button"
            onClick={() => void loadProfitability(false)}
            style={{
              padding: '4px 12px',
              borderRadius: '6px',
              border: 'none',
              backgroundColor: '#dc2626',
              color: '#ffffff',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {/* Summary KPI Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
          gap: '10px',
          flexShrink: 0,
        }}
      >
        <div
          style={{
            padding: '11px 14px',
            borderRadius: '11px',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
          }}
        >
          <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)' }}>
            عدد الفحوصات المنفذة
          </div>
          <div style={{ fontSize: '18px', fontWeight: 900, color: 'var(--text-main)', marginTop: '3px' }}>
            {profKpis.totalCount.toLocaleString('en-US')}{' '}
            <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)' }}>
              ({profKpis.testsVariety} تحليل)
            </span>
          </div>
        </div>

        <div
          style={{
            padding: '11px 14px',
            borderRadius: '11px',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
          }}
        >
          <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)' }}>
            إجمالي الإيرادات
          </div>
          <div style={{ fontSize: '18px', fontWeight: 900, color: '#0284c7', marginTop: '3px' }}>
            {profKpis.totalRevenue.toLocaleString('en-US')} {currency}
          </div>
        </div>

        <div
          style={{
            padding: '11px 14px',
            borderRadius: '11px',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
          }}
        >
          <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)' }}>
            تكلفة الكواشف والتقدير
          </div>
          <div style={{ fontSize: '18px', fontWeight: 900, color: '#ea580c', marginTop: '3px' }}>
            {profKpis.totalCost.toLocaleString('en-US')} {currency}
          </div>
        </div>

        <div
          style={{
            padding: '11px 14px',
            borderRadius: '11px',
            backgroundColor: 'var(--bg-card)',
            border: '1.5px solid #0f766e',
          }}
        >
          <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#0f766e', display: 'flex', alignItems: 'center', gap: '5px' }}>
            <Wallet size={13} />
            <span>صافي الربح التقديري</span>
          </div>
          <div style={{ fontSize: '18px', fontWeight: 900, color: profKpis.totalNetProfit >= 0 ? '#15803d' : '#dc2626', marginTop: '3px' }}>
            {profKpis.totalNetProfit.toLocaleString('en-US')} {currency}
          </div>
        </div>

        <div
          style={{
            padding: '11px 14px',
            borderRadius: '11px',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
          }}
        >
          <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)' }}>
            متوسط هامش الربح
          </div>
          <div style={{ fontSize: '18px', fontWeight: 900, color: '#0f766e', marginTop: '3px' }}>
            {profKpis.avgMarginPercent}%
          </div>
        </div>
      </div>

      {/* Sortable Profitability Table */}
      <section
        style={{
          flex: 1,
          minHeight: 0,
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '12px',
          boxShadow: 'var(--shadow-card)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div style={{ flex: 1, overflowY: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
            <thead style={{ position: 'sticky', top: 0, backgroundColor: 'var(--bg-card)', zIndex: 2 }}>
              <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)', fontSize: '12px' }}>
                <th style={{ textAlign: 'right', padding: '11px 14px' }}>
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'inherit',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: 0,
                    }}
                  >
                    <span>التحليل / القسم</span>
                    {renderSortIcon('name')}
                  </button>
                </th>
                <th style={{ textAlign: 'center', padding: '11px 10px' }}>
                  <button
                    type="button"
                    onClick={() => toggleSort('count')}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'inherit',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: 0,
                    }}
                  >
                    <span>العدد</span>
                    {renderSortIcon('count')}
                  </button>
                </th>
                <th style={{ textAlign: 'left', padding: '11px 10px' }}>
                  <button
                    type="button"
                    onClick={() => toggleSort('totalRevenue')}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'inherit',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: 0,
                    }}
                  >
                    <span>إجمالي الإيرادات</span>
                    {renderSortIcon('totalRevenue')}
                  </button>
                </th>
                <th style={{ textAlign: 'left', padding: '11px 10px' }}>
                  <button
                    type="button"
                    onClick={() => toggleSort('totalCost')}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'inherit',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: 0,
                    }}
                  >
                    <span>تكلفة الكواشف</span>
                    {renderSortIcon('totalCost')}
                  </button>
                </th>
                <th style={{ textAlign: 'left', padding: '11px 10px' }}>
                  <button
                    type="button"
                    onClick={() => toggleSort('netProfit')}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'inherit',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: 0,
                    }}
                  >
                    <span>صافي الربح</span>
                    {renderSortIcon('netProfit')}
                  </button>
                </th>
                <th style={{ textAlign: 'center', padding: '11px 14px' }}>
                  <button
                    type="button"
                    onClick={() => toggleSort('marginPercent')}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'inherit',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: 0,
                    }}
                  >
                    <span>هامش الربح %</span>
                    {renderSortIcon('marginPercent')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {profLoading ? (
                <tr>
                  <td colSpan={6} style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)', fontWeight: 700 }}>
                    جاري حساب تحليل ربحية التحاليل...
                  </td>
                </tr>
              ) : filteredAndSortedProf.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)', fontWeight: 600 }}>
                    لا توجد فحوصات مسجلة ضمن الفترة المحددة
                  </td>
                </tr>
              ) : (
                filteredAndSortedProf.map((row) => {
                  const badge = getMarginBadgeStyle(row.marginPercent);
                  return (
                    <tr key={row.testId} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                      <td style={{ padding: '10px 14px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 800, color: 'var(--text-main)' }}>{row.name}</span>
                          {row.code && (
                            <span
                              dir="ltr"
                              style={{
                                fontSize: '11px',
                                fontWeight: 800,
                                padding: '1px 7px',
                                borderRadius: '6px',
                                backgroundColor: 'var(--bg-input)',
                                color: 'var(--text-muted)',
                              }}
                            >
                              {row.code}
                            </span>
                          )}
                        </div>
                        <div dir="ltr" style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '2px', textAlign: 'right' }}>
                          {normalizeSectionToEnglish(row.category)}
                        </div>
                      </td>
                      <td style={{ padding: '10px 10px', textAlign: 'center', fontWeight: 800, color: 'var(--text-main)' }}>
                        {Number(row.count || 0).toLocaleString('en-US')}
                      </td>
                      <td style={{ padding: '10px 10px', textAlign: 'left', fontWeight: 800, color: '#0284c7' }}>
                        {Number(row.totalRevenue || 0).toLocaleString('en-US')} {currency}
                      </td>
                      <td style={{ padding: '10px 10px', textAlign: 'left', fontWeight: 700, color: '#ea580c' }}>
                        {Number(row.totalCost || 0).toLocaleString('en-US')} {currency}
                      </td>
                      <td
                        style={{
                          padding: '10px 10px',
                          textAlign: 'left',
                          fontWeight: 900,
                          color: row.netProfit >= 0 ? '#15803d' : '#dc2626',
                        }}
                      >
                        {Number(row.netProfit || 0).toLocaleString('en-US')} {currency}
                      </td>
                      <td style={{ padding: '10px 14px', textAlign: 'center' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            minWidth: '54px',
                            padding: '3px 10px',
                            borderRadius: '999px',
                            backgroundColor: badge.bg,
                            color: badge.color,
                            border: `1px solid ${badge.border}`,
                            fontSize: '12px',
                            fontWeight: 900,
                          }}
                        >
                          {row.marginPercent}%
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
