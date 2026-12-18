'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Banknote,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  Eye,
  FileDown,
  FileText,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Send,
  Stethoscope,
  Trash2,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { downloadArabicCsv } from '../../lib/csvExport';
import {
  ARABIC_MONTH_NAMES,
  buildDoctorCommissionReportHtml,
  buildDoctorWhatsAppMessage,
  formatDoctorDisplayName,
  formatYmdLocal,
  normalizeDoctorWhatsAppPhone,
  type DoctorCommissionPeriod,
  type DoctorCommissionReportData,
  type DoctorCommissionSummaryRow,
  type DoctorReportDetailMode,
  type DoctorReportPeriodType,
} from '../../lib/doctorCommissionReport';
import { formatEnglishDate, formatEnglishDateTime, toEnglishDigits } from '../../lib/formatters';
import { useLab } from '../LabContext';
import { useToast } from '../Toast';

const PrintPreviewModal = dynamic(() => import('../common/PrintPreviewModal'), { ssr: false });

export interface DoctorCommissionsPanelProps {
  initialDoctorId?: string | null;
  onFinancialChanged?: () => void;
}

interface DoctorsCommissionSummaryPayload {
  period: DoctorCommissionPeriod;
  totals: {
    doctorCount: number;
    activeDoctorCount: number;
    doctorsWithActivityCount: number;
    periodSampleCount: number;
    periodGrossTotal: number;
    periodDiscountTotal: number;
    periodNetRevenue: number;
    periodPaidRevenue: number;
    periodCommission: number;
    periodPayoutTotal: number;
    periodNetDue: number;
    allTimeCommission: number;
    allTimePayoutTotal: number;
    allTimeRemainingBalance: number;
  };
  doctors: DoctorCommissionSummaryRow[];
}

interface RenderedReportPage {
  pageIndex: number;
  pageNumber: number;
  totalPages: number;
  dataUrl: string;
  fileName: string;
}

function triggerDataUrlDownload(dataUrl: string, fileName: string): void {
  if (typeof document === 'undefined') return;
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export default function DoctorCommissionsPanel({
  initialDoctorId = null,
  onFinancialChanged,
}: DoctorCommissionsPanelProps) {
  const toast = useToast();
  const { labProfile } = useLab();
  const currency = labProfile?.currency || 'د.ع';

  const nowRef = useMemo(() => new Date(), []);

  // ==================== PERIOD FILTER STATE ====================
  const [periodType, setPeriodType] = useState<DoctorReportPeriodType>('month');
  const [weekOffset, setWeekOffset] = useState<number>(0);
  const [selectedYear, setSelectedYear] = useState<number>(() => nowRef.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(() => nowRef.getMonth() + 1);
  const [customStartDate, setCustomStartDate] = useState<string>(() => {
    const first = new Date(nowRef.getFullYear(), nowRef.getMonth(), 1);
    return formatYmdLocal(first);
  });
  const [customEndDate, setCustomEndDate] = useState<string>(() => formatYmdLocal(nowRef));

  // ==================== DIRECTORY & REPORT STATE ====================
  const [summaryData, setSummaryData] = useState<DoctorsCommissionSummaryPayload | null>(null);
  const [loadingList, setLoadingList] = useState<boolean>(true);
  const [listError, setListError] = useState<string | null>(null);
  const [doctorSearch, setDoctorSearch] = useState<string>('');
  const [onlyWithActivity, setOnlyWithActivity] = useState<boolean>(false);

  const [selectedDoctorId, setSelectedDoctorId] = useState<string | null>(initialDoctorId);
  const [detailMode, setDetailMode] = useState<DoctorReportDetailMode>('detailed');
  const [detailTab, setDetailTab] = useState<'SAMPLES' | 'PAYOUTS' | 'PREVIEW'>('SAMPLES');

  const [doctorReport, setDoctorReport] = useState<DoctorCommissionReportData | null>(null);
  const [doctorDefaultWaMsg, setDoctorDefaultWaMsg] = useState<string>('');
  const [loadingReport, setLoadingReport] = useState<boolean>(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [downloadingImage, setDownloadingImage] = useState<boolean>(false);
  const [downloadingPdf, setDownloadingPdf] = useState<boolean>(false);
  const [doctorPrintPreviewUrl, setDoctorPrintPreviewUrl] = useState<string | null>(null);

  const previewIframeRef = useRef<HTMLIFrameElement | null>(null);

  // ==================== ADD / EDIT DOCTOR MODAL ====================
  const [doctorModalOpen, setDoctorModalOpen] = useState(false);
  const [editingDoctor, setEditingDoctor] = useState<DoctorCommissionSummaryRow | null>(null);
  const [formName, setFormName] = useState('');
  const [formSpecialty, setFormSpecialty] = useState('');
  const [formClinic, setFormClinic] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formCommission, setFormCommission] = useState('15');
  const [formActive, setFormActive] = useState(true);
  const [savingDoctor, setSavingDoctor] = useState(false);

  // ==================== PAYOUT MODAL ====================
  const [payoutModalOpen, setPayoutModalOpen] = useState(false);
  const [payoutTargetDoctor, setPayoutTargetDoctor] = useState<DoctorCommissionSummaryRow | null>(null);
  const [payoutAmountInput, setPayoutAmountInput] = useState('');
  const [payoutMethod, setPayoutMethod] = useState('نقداً');
  const [payoutNotes, setPayoutNotes] = useState('');
  const [savingPayout, setSavingPayout] = useState(false);
  const [confirmVoidTxId, setConfirmVoidTxId] = useState<string | null>(null);
  const [voidingTxId, setVoidingTxId] = useState<string | null>(null);

  // ==================== WHATSAPP SEND MODAL ====================
  const [waModalOpen, setWaModalOpen] = useState(false);
  const [waDoctorId, setWaDoctorId] = useState<string>('');
  const [waPhoneInput, setWaPhoneInput] = useState<string>('');
  const [waSavePhoneIfMissing, setWaSavePhoneIfMissing] = useState<boolean>(true);
  const [waDetailMode, setWaDetailMode] = useState<DoctorReportDetailMode>('detailed');
  const [waMessageText, setWaMessageText] = useState<string>('');
  const [waReportData, setWaReportData] = useState<DoctorCommissionReportData | null>(null);
  const [waLoadingReport, setWaLoadingReport] = useState<boolean>(false);
  const [waStatus, setWaStatus] = useState<{ connected: boolean; user?: string; userName?: string } | null>(null);
  const [waPreviewPages, setWaPreviewPages] = useState<RenderedReportPage[]>([]);
  const [waLoadingPreview, setWaLoadingPreview] = useState<boolean>(false);
  const [waSending, setWaSending] = useState<boolean>(false);

  useEffect(() => {
    if (initialDoctorId) {
      setSelectedDoctorId(initialDoctorId);
    }
  }, [initialDoctorId]);

  const buildPeriodQueryParams = useCallback(
    (extra?: Record<string, string | undefined>) => {
      const params = new URLSearchParams();
      params.set('period', periodType);
      if (periodType === 'week') {
        params.set('weekOffset', String(weekOffset));
      } else if (periodType === 'month') {
        params.set('year', String(selectedYear));
        params.set('month', String(selectedMonth));
      } else if (periodType === 'custom') {
        if (customStartDate) params.set('startDate', customStartDate);
        if (customEndDate) params.set('endDate', customEndDate);
      }
      if (extra) {
        for (const [k, v] of Object.entries(extra)) {
          if (v !== undefined && v !== '') params.set(k, v);
        }
      }
      return params;
    },
    [periodType, weekOffset, selectedYear, selectedMonth, customStartDate, customEndDate]
  );

  const loadDoctorsSummary = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoadingList(true);
        setListError(null);
      }
      try {
        const qs = buildPeriodQueryParams();
        const res = await apiRequest<DoctorsCommissionSummaryPayload>(
          `/doctors/commissions?${qs.toString()}`,
          'GET',
          undefined,
          { forceRevalidate: true }
        );
        setSummaryData(res);
        setListError(null);
        setSelectedDoctorId((prev) => {
          if (prev && res.doctors.some((d) => d.id === prev)) return prev;
          return res.doctors[0]?.id ?? null;
        });
      } catch (err: any) {
        const msg = err?.message || 'تعذر تحميل بيانات نسب الأطباء';
        setListError(msg);
        if (!silent) toast.error(msg);
      } finally {
        if (!silent) setLoadingList(false);
      }
    },
    [buildPeriodQueryParams, toast]
  );

  const loadDoctorReport = useCallback(
    async (docId: string | null, mode: DoctorReportDetailMode, silent = false) => {
      if (!docId) {
        setDoctorReport(null);
        setDoctorDefaultWaMsg('');
        return;
      }
      if (!silent) {
        setLoadingReport(true);
        setReportError(null);
      }
      try {
        const qs = buildPeriodQueryParams({ detail: mode, format: 'json' });
        const res = await apiRequest<{
          report: DoctorCommissionReportData;
          whatsappMessage: string;
        }>(`/doctors/${encodeURIComponent(docId)}/report?${qs.toString()}`, 'GET', undefined, {
          forceRevalidate: true,
        });
        setDoctorReport(res.report);
        setDoctorDefaultWaMsg(res.whatsappMessage || '');
        setReportError(null);
      } catch (err: any) {
        const msg = err?.message || 'تعذر تحميل كشف حساب الطبيب';
        setReportError(msg);
        if (!silent) toast.error(msg);
      } finally {
        if (!silent) setLoadingReport(false);
      }
    },
    [buildPeriodQueryParams, toast]
  );

  useEffect(() => {
    void loadDoctorsSummary(false);
  }, [loadDoctorsSummary]);

  useEffect(() => {
    void loadDoctorReport(selectedDoctorId, detailMode, false);
  }, [selectedDoctorId, detailMode, loadDoctorReport]);

  // Live LAN / SSE refresh when samples or financial transactions change
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onRefresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void loadDoctorsSummary(true);
        if (selectedDoctorId) {
          void loadDoctorReport(selectedDoctorId, detailMode, true);
        }
      }, 300);
    };
    window.addEventListener('labryo:financial', onRefresh);
    window.addEventListener('labryo:sample', onRefresh);
    window.addEventListener('labryo:setting', onRefresh);
    window.addEventListener('labryo:sync-reconnect', onRefresh);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('labryo:financial', onRefresh);
      window.removeEventListener('labryo:sample', onRefresh);
      window.removeEventListener('labryo:setting', onRefresh);
      window.removeEventListener('labryo:sync-reconnect', onRefresh);
    };
  }, [loadDoctorsSummary, loadDoctorReport, selectedDoctorId, detailMode]);

  // Close open modals on Escape key
  useEffect(() => {
    if (!doctorModalOpen && !payoutModalOpen && !waModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (waModalOpen && !waSending) setWaModalOpen(false);
        else if (payoutModalOpen && !savingPayout) setPayoutModalOpen(false);
        else if (doctorModalOpen && !savingDoctor) setDoctorModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [doctorModalOpen, payoutModalOpen, waModalOpen, waSending, savingPayout, savingDoctor]);

  const doctors = summaryData?.doctors ?? [];
  const periodInfo = summaryData?.period ?? null;
  const totals = summaryData?.totals ?? null;

  const filteredDoctors = useMemo(() => {
    const q = doctorSearch.trim().toLowerCase();
    return doctors.filter((d) => {
      if (onlyWithActivity && d.periodSampleCount === 0 && d.allTimeRemainingBalance <= 0) {
        return false;
      }
      if (!q) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        (d.specialty || '').toLowerCase().includes(q) ||
        (d.clinic || '').toLowerCase().includes(q) ||
        (d.phone || '').toLowerCase().includes(q)
      );
    });
  }, [doctors, doctorSearch, onlyWithActivity]);

  const selectedDoctorSummary = useMemo(
    () => doctors.find((d) => d.id === selectedDoctorId) ?? null,
    [doctors, selectedDoctorId]
  );

  const reportPreviewHtml = useMemo(() => {
    if (!doctorReport) return '';
    return buildDoctorCommissionReportHtml(doctorReport);
  }, [doctorReport]);

  // ==================== PERIOD NAVIGATION ====================
  const stepMonth = (delta: number) => {
    let nextMonth = selectedMonth + delta;
    let nextYear = selectedYear;
    if (nextMonth < 1) {
      nextMonth = 12;
      nextYear -= 1;
    } else if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    }
    setSelectedYear(nextYear);
    setSelectedMonth(nextMonth);
  };

  const yearOptions = useMemo(() => {
    const cur = nowRef.getFullYear();
    return [cur - 3, cur - 2, cur - 1, cur, cur + 1];
  }, [nowRef]);

  // ==================== DOCTOR CRUD MODAL ====================
  const openAddDoctorModal = () => {
    setEditingDoctor(null);
    setFormName('');
    setFormSpecialty('طب عام');
    setFormClinic('');
    setFormPhone('');
    setFormCommission('15');
    setFormActive(true);
    setDoctorModalOpen(true);
  };

  const openEditDoctorModal = (doc: DoctorCommissionSummaryRow) => {
    setEditingDoctor(doc);
    setFormName(doc.name || '');
    setFormSpecialty(doc.specialty || '');
    setFormClinic(doc.clinic || '');
    setFormPhone(doc.phone || '');
    setFormCommission(String(Number(doc.commissionPercent || 0)));
    setFormActive(doc.isActive !== false);
    setDoctorModalOpen(true);
  };

  const handleSaveDoctorForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = formName.trim();
    if (!cleanName) {
      toast.warning('يرجى إدخال اسم الطبيب');
      return;
    }
    const pct = Number(toEnglishDigits(formCommission).replace(/[^\d.]/g, ''));
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      toast.warning('يرجى إدخال نسبة مئوية صحيحة بين 0 و 100');
      return;
    }

    setSavingDoctor(true);
    try {
      const payload = {
        name: cleanName,
        specialty: formSpecialty.trim() || 'طب عام',
        clinic: formClinic.trim(),
        clinicAddress: formClinic.trim(),
        phone: toEnglishDigits(formPhone.trim()),
        commissionPercent: pct,
        isActive: formActive,
      };
      if (editingDoctor) {
        await apiRequest(`/doctors/${encodeURIComponent(editingDoctor.id)}`, 'PATCH', payload);
        toast.success(`تم تحديث بيانات ${formatDoctorDisplayName(cleanName)} بنجاح`);
      } else {
        const created = await apiRequest<any>('/doctors', 'POST', payload);
        toast.success(`تمت إضافة ${formatDoctorDisplayName(cleanName)} بنجاح`);
        if (created?.id) {
          setSelectedDoctorId(created.id);
        }
      }
      setDoctorModalOpen(false);
      await loadDoctorsSummary(true);
      if (editingDoctor && editingDoctor.id === selectedDoctorId) {
        await loadDoctorReport(editingDoctor.id, detailMode, true);
      }
    } catch (err: any) {
      toast.error(err?.message || 'تعذر حفظ بيانات الطبيب');
    } finally {
      setSavingDoctor(false);
    }
  };

  // ==================== PAYOUT MODAL & VOID ====================
  const openPayoutModal = (doc: DoctorCommissionSummaryRow) => {
    setPayoutTargetDoctor(doc);
    const suggested =
      doc.periodNetDue > 0
        ? doc.periodNetDue
        : doc.allTimeRemainingBalance > 0
          ? doc.allTimeRemainingBalance
          : doc.periodCommission;
    setPayoutAmountInput(suggested > 0 ? String(Math.round(suggested)) : '');
    setPayoutMethod('نقداً');
    setPayoutNotes(periodInfo ? `تسوية ${periodInfo.shortTitleAr} — ${periodInfo.labelAr}` : '');
    setPayoutModalOpen(true);
  };

  const handleConfirmPayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payoutTargetDoctor) return;
    const amt = Number(toEnglishDigits(payoutAmountInput).replace(/[,\s]/g, ''));
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.warning('يرجى إدخال مبلغ صرف صحيح أكبر من صفر');
      return;
    }

    setSavingPayout(true);
    try {
      const res = await apiRequest<any>(
        `/doctors/${encodeURIComponent(payoutTargetDoctor.id)}/payouts`,
        'POST',
        {
          amount: amt,
          paymentMethod: payoutMethod,
          notes: payoutNotes.trim() || undefined,
          periodLabel: periodInfo?.labelAr,
        }
      );
      const voucher = res?.payout?.voucherNumber ? ` (سند #${res.payout.voucherNumber})` : '';
      toast.success(
        `تم صرف ${amt.toLocaleString('en-US')} ${currency} للطبيب ${formatDoctorDisplayName(payoutTargetDoctor.name)}${voucher} ✓`
      );
      setPayoutModalOpen(false);
      await loadDoctorsSummary(true);
      if (payoutTargetDoctor.id === selectedDoctorId) {
        await loadDoctorReport(payoutTargetDoctor.id, detailMode, true);
      }
      onFinancialChanged?.();
    } catch (err: any) {
      toast.error(err?.message || 'تعذر تسجيل سند صرف النسبة');
    } finally {
      setSavingPayout(false);
    }
  };

  const handleVoidPayout = async (transactionId: string) => {
    if (!selectedDoctorId) return;
    setVoidingTxId(transactionId);
    try {
      await apiRequest(
        `/doctors/${encodeURIComponent(selectedDoctorId)}/payouts?transactionId=${encodeURIComponent(transactionId)}`,
        'DELETE'
      );
      toast.success('تم إلغاء سند الصرف وتحديث الرصيد والصندوق');
      setConfirmVoidTxId(null);
      await loadDoctorsSummary(true);
      await loadDoctorReport(selectedDoctorId, detailMode, true);
      onFinancialChanged?.();
    } catch (err: any) {
      toast.error(err?.message || 'تعذر إلغاء سند الصرف');
    } finally {
      setVoidingTxId(null);
    }
  };

  // ==================== PRINT / DOWNLOAD IMAGE / DOWNLOAD PDF / CSV ====================
  const handlePrintDoctorReport = () => {
    if (!selectedDoctorId || !doctorReport) {
      toast.warning('لا يوجد تقرير جاهز للطباعة');
      return;
    }
    const qs = buildPeriodQueryParams({
      detail: detailMode,
      format: 'html',
      paperSize: 'A4',
      _t: String(Date.now()),
    });
    setDoctorPrintPreviewUrl(`/api/doctors/${encodeURIComponent(selectedDoctorId)}/report?${qs.toString()}`);
  };

  const handleDownloadReportImages = async (docId: string, mode: DoctorReportDetailMode) => {
    setDownloadingImage(true);
    try {
      const qs = buildPeriodQueryParams({ detail: mode, format: 'images', imageFormat: 'png' });
      const res = await fetch(`/api/doctors/${encodeURIComponent(docId)}/report?${qs.toString()}`, {
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(data?.pages) || data.pages.length === 0) {
        throw new Error(data?.message || 'تعذر توليد صورة التقرير');
      }
      for (const page of data.pages as RenderedReportPage[]) {
        triggerDataUrlDownload(page.dataUrl, page.fileName);
      }
      toast.success(
        data.pages.length > 1
          ? `تم حفظ ${data.pages.length} صور عالية الدقة للتقرير بنجاح ✓`
          : `تم حفظ صورة التقرير عالية الدقة (${data.pages[0].fileName}) بنجاح ✓`
      );
    } catch (err: any) {
      toast.error(err?.message || 'فشل تحميل صورة التقرير');
    } finally {
      setDownloadingImage(false);
    }
  };

  const handleDownloadReportPdf = async (docId: string, mode: DoctorReportDetailMode) => {
    setDownloadingPdf(true);
    try {
      const qs = buildPeriodQueryParams({ detail: mode, format: 'pdf', download: '1' });
      const res = await fetch(`/api/doctors/${encodeURIComponent(docId)}/report?${qs.toString()}`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData?.message || 'تعذر توليد ملف PDF للتقرير');
      }
      const blob = await res.blob();
      const safeName = (doctorReport?.doctor.name || 'طبيب').replace(/[\\/:*?"<>|\s]+/g, '_');
      const slug = doctorReport?.period.fileSlug || 'report';
      const fileName = `تقرير_نسبة_${safeName}_${slug}.pdf`;
      const objectUrl = URL.createObjectURL(blob);
      try {
        const a = document.createElement('a');
        a.href = objectUrl;
        a.download = fileName;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } finally {
        setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
      }
      toast.success(`تم حفظ ملف PDF (${fileName}) بنجاح ✓`);
    } catch (err: any) {
      toast.error(err?.message || 'تعذر تحميل ملف PDF');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleExportAllDoctorsCsv = () => {
    if (filteredDoctors.length === 0) {
      toast.warning('لا توجد بيانات أطباء للتصدير');
      return;
    }
    const headers = [
      'اسم الطبيب',
      'التخصص',
      'العيادة',
      'رقم الهاتف',
      'نسبة العمولة %',
      'حالات الفترة',
      `صافي تحاليل الفترة (${currency})`,
      `مستحق النسبة للفترة (${currency})`,
      `المدفوع خلال الفترة (${currency})`,
      `إجمالي المستحق الكلي (${currency})`,
      `إجمالي المدفوع الكلي (${currency})`,
      `الرصيد المتبقي الكلي (${currency})`,
    ];
    const rows = filteredDoctors.map((d) => [
      formatDoctorDisplayName(d.name),
      d.specialty || '',
      d.clinic || '',
      d.phone || '',
      `${Number(d.commissionPercent || 0)}%`,
      d.periodSampleCount,
      d.periodNetRevenue,
      d.periodCommission,
      d.periodPayoutTotal,
      d.allTimeCommission,
      d.allTimePayoutTotal,
      d.allTimeRemainingBalance,
    ]);
    const slug = periodInfo?.fileSlug || formatEnglishDate(new Date(), 'ISO');
    const ok = downloadArabicCsv(`نسب_الأطباء_${slug}.csv`, headers, rows);
    if (ok) {
      toast.success(`تم تصدير تقرير ${filteredDoctors.length} طبيب إلى ملف Excel (CSV)`);
    }
  };

  const handleExportSingleDoctorSamplesCsv = () => {
    if (!doctorReport || doctorReport.samples.length === 0) {
      toast.warning('لا توجد حالات محالة في هذه الفترة للتصدير');
      return;
    }
    const headers = [
      'رقم العينة',
      'التاريخ',
      'اسم المريض',
      'التحاليل',
      `الإجمالي (${currency})`,
      `الخصم (${currency})`,
      `صافي الفاتورة (${currency})`,
      `نسبة الطبيب (${currency})`,
    ];
    const rows = doctorReport.samples.map((s) => [
      `#${s.sampleNumber}`,
      formatEnglishDateTime(s.createdAt),
      s.patientName,
      s.testsSummary,
      s.priceTotal,
      s.discount,
      s.netTotal,
      s.doctorCommission,
    ]);
    const safeName = doctorReport.doctor.name.replace(/[\\/:*?"<>|\s]+/g, '_');
    const ok = downloadArabicCsv(
      `كشف_نسبة_${safeName}_${doctorReport.period.fileSlug}.csv`,
      headers,
      rows
    );
    if (ok) {
      toast.success(`تم تصدير ${doctorReport.samples.length} حالة إلى ملف Excel (CSV)`);
    }
  };

  // ==================== WHATSAPP SEND MODAL LOGIC ====================
  const loadWhatsAppModalContext = useCallback(
    async (docId: string, mode: DoctorReportDetailMode) => {
      if (!docId) return;
      setWaLoadingReport(true);
      setWaPreviewPages([]);
      try {
        const qs = buildPeriodQueryParams({ detail: mode, format: 'json' });
        const [reportRes, statusRes] = await Promise.all([
          apiRequest<{ report: DoctorCommissionReportData; whatsappMessage: string }>(
            `/doctors/${encodeURIComponent(docId)}/report?${qs.toString()}`,
            'GET',
            undefined,
            { forceRevalidate: true }
          ),
          fetch('/api/whatsapp/status', { cache: 'no-store' })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null),
        ]);
        setWaReportData(reportRes.report);
        setWaMessageText(reportRes.whatsappMessage || buildDoctorWhatsAppMessage(reportRes.report));
        setWaPhoneInput(reportRes.report.doctor.phone || '');
        if (statusRes) {
          setWaStatus({
            connected: Boolean(statusRes.connected),
            user: statusRes.user,
            userName: statusRes.userName,
          });
        }
      } catch (err: any) {
        toast.error(err?.message || 'تعذر تجهيز بيانات تقرير واتساب للطبيب');
      } finally {
        setWaLoadingReport(false);
      }
    },
    [buildPeriodQueryParams, toast]
  );

  const openWhatsAppModal = (targetDocId?: string | null) => {
    const resolvedId = targetDocId || selectedDoctorId || doctors[0]?.id || '';
    if (!resolvedId) {
      toast.warning('يرجى إضافة طبيب أولاً قبل إرسال التقرير');
      return;
    }
    setWaDoctorId(resolvedId);
    setWaDetailMode(detailMode);
    setWaModalOpen(true);
    void loadWhatsAppModalContext(resolvedId, detailMode);
  };

  const handlePreviewWhatsAppImages = async () => {
    if (!waDoctorId) return;
    setWaLoadingPreview(true);
    try {
      const qs = buildPeriodQueryParams({ detail: waDetailMode, format: 'images', imageFormat: 'png' });
      const res = await fetch(`/api/doctors/${encodeURIComponent(waDoctorId)}/report?${qs.toString()}`, {
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(data?.pages) || data.pages.length === 0) {
        throw new Error(data?.message || 'تعذر توليد معاينة صور التقرير');
      }
      setWaPreviewPages(data.pages);
    } catch (err: any) {
      toast.error(err?.message || 'تعذر توليد صورة المعاينة');
    } finally {
      setWaLoadingPreview(false);
    }
  };

  const handleSendDoctorReportWhatsApp = async () => {
    if (!waDoctorId) return;
    const cleanPhone = normalizeDoctorWhatsAppPhone(waPhoneInput);
    if (!cleanPhone) {
      toast.warning('يرجى إدخال رقم واتساب صالح للطبيب (مثال: 07701234567)');
      return;
    }

    setWaSending(true);
    try {
      // Save phone back to doctor profile if missing and checkbox enabled
      if (
        waSavePhoneIfMissing &&
        waReportData &&
        !String(waReportData.doctor.phone || '').trim() &&
        waPhoneInput.trim()
      ) {
        try {
          await apiRequest(`/doctors/${encodeURIComponent(waDoctorId)}`, 'PATCH', {
            phone: toEnglishDigits(waPhoneInput.trim()),
          });
          void loadDoctorsSummary(true);
        } catch {}
      }

      const periodBody = {
        period: periodType,
        ...(periodType === 'week' ? { weekOffset } : {}),
        ...(periodType === 'month' ? { year: selectedYear, month: selectedMonth } : {}),
        ...(periodType === 'custom' ? { startDate: customStartDate, endDate: customEndDate } : {}),
        detailMode: waDetailMode,
        phone: cleanPhone,
        customMessage: waMessageText.trim(),
        imageFormat: 'png',
      };

      // Priority 0: Linked WhatsApp Web session -> direct silent send via server Outbox/Baileys
      if (waStatus?.connected) {
        const res = await fetch(`/api/doctors/${encodeURIComponent(waDoctorId)}/whatsapp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...periodBody, mode: 'whatsapp_web' }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && (data?.delivered || data?.queued)) {
          toast.success(data.message || 'تم إرسال تقرير الطبيب عبر واتساب بنجاح ✓');
          setWaModalOpen(false);
          return;
        }
        throw new Error(data?.message || 'تعذر الإرسال عبر واتساب ويب');
      }

      // Priority 1: Inside Electron Desktop app -> render HD PNGs and pass to native electronDesktop.shareToWhatsApp
      const bridge = typeof window !== 'undefined' ? (window as any).electronDesktop : undefined;
      if (bridge?.shareToWhatsApp) {
        let pages = waPreviewPages;
        if (pages.length === 0) {
          const qs = buildPeriodQueryParams({ detail: waDetailMode, format: 'images', imageFormat: 'png' });
          const imgRes = await fetch(`/api/doctors/${encodeURIComponent(waDoctorId)}/report?${qs.toString()}`, {
            cache: 'no-store',
          });
          const imgData = await imgRes.json().catch(() => ({}));
          if (!imgRes.ok || !Array.isArray(imgData?.pages) || imgData.pages.length === 0) {
            throw new Error(imgData?.message || 'تعذر توليد صورة التقرير');
          }
          pages = imgData.pages;
          setWaPreviewPages(pages);
        }
        const imagesBase64 = pages.map((p) => p.dataUrl);
        const shareRes = await bridge.shareToWhatsApp({
          phone: cleanPhone,
          imagesBase64,
          imageBase64: imagesBase64[0],
          caption: waMessageText.trim(),
        });
        if (shareRes?.success) {
          toast.success(
            imagesBase64.length > 1
              ? `تم فتح محادثة الطبيب في واتساب وإرفاق ${imagesBase64.length} صور للتقرير مع الملخص — اضغط إرسال ✓`
              : 'تم فتح محادثة الطبيب في واتساب وإرفاق صورة التقرير مع الملخص — اضغط إرسال ✓'
          );
          setWaModalOpen(false);
          return;
        }
      }

      // Priority 2: Server auto-dispatch (Windows host auto-paste OR LAN fallback with HD images + waLink)
      const res = await fetch(`/api/doctors/${encodeURIComponent(waDoctorId)}/whatsapp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...periodBody, mode: 'auto' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || 'تعذر إرسال التقرير عبر واتساب');
      }

      if (data.mode === 'fallback') {
        if (Array.isArray(data.pages) && data.pages.length > 0) {
          setWaPreviewPages(data.pages);
          for (const page of data.pages as RenderedReportPage[]) {
            triggerDataUrlDownload(page.dataUrl, page.fileName);
          }
        }
        if (data.waLink) {
          window.open(data.waLink, '_blank', 'noopener,noreferrer');
        }
        toast.success(
          'تم حفظ صورة التقرير عالية الدقة وفتح محادثة الطبيب في واتساب — أرفق الصورة واضغط إرسال ✓'
        );
      } else {
        toast.success(data.message || 'تم إرسال تقرير الطبيب عبر واتساب بنجاح ✓');
        setWaModalOpen(false);
      }
    } catch (err: any) {
      toast.error(err?.message || 'تعذر إرسال تقرير الطبيب عبر واتساب');
    } finally {
      setWaSending(false);
    }
  };

  const handleOpenTextOnlyWhatsApp = () => {
    const cleanPhone = normalizeDoctorWhatsAppPhone(waPhoneInput);
    if (!cleanPhone) {
      toast.warning('يرجى إدخال رقم واتساب صالح أولاً');
      return;
    }
    const url = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(waMessageText.trim())}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleCopyMessageText = async () => {
    try {
      await navigator.clipboard.writeText(waMessageText);
      toast.success('تم نسخ ملخص التقرير إلى الحافظة ✓');
    } catch {
      toast.error('تعذر النسخ التلقائي — يمكنك التحديد والنسخ يدوياً');
    }
  };

  return (
    <div
      dir="rtl"
      style={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        padding: '8px 16px 14px 16px',
        overflow: 'hidden',
      }}
    >
      {/* 1. Top Control Strip: Period Type + Period Navigation + Global Actions */}
      <section
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '12px',
          padding: '10px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px',
          flexShrink: 0,
          boxShadow: 'var(--shadow-card)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          {/* Period Mode Segmented Switch */}
          <div
            role="group"
            aria-label="نوع فترة التقرير"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              backgroundColor: 'var(--bg-input)',
              border: '1px solid var(--border-color)',
              borderRadius: '9px',
              padding: '2px',
            }}
          >
            {(
              [
                { id: 'week', label: 'تقرير أسبوعي' },
                { id: 'month', label: 'تقرير شهري' },
                { id: 'custom', label: 'فترة مخصصة' },
                { id: 'all', label: 'الكل (تراكمي)' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPeriodType(opt.id)}
                style={{
                  padding: '6px 12px',
                  borderRadius: '7px',
                  border: 'none',
                  fontSize: '12px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  backgroundColor: periodType === opt.id ? '#0f766e' : 'transparent',
                  color: periodType === opt.id ? '#ffffff' : 'var(--text-muted)',
                  transition: 'all 0.12s ease',
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Interactive Period Navigator */}
          {periodType === 'week' && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <button
                type="button"
                onClick={() => setWeekOffset((w) => w - 1)}
                title="الأسبوع السابق"
                style={{
                  height: '32px',
                  padding: '0 9px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '3px',
                }}
              >
                <ChevronRight size={14} />
                <span>السابق</span>
              </button>
              <span
                style={{
                  padding: '5px 11px',
                  borderRadius: '8px',
                  backgroundColor: 'rgba(15, 118, 110, 0.08)',
                  border: '1px solid rgba(15, 118, 110, 0.28)',
                  color: '#0f766e',
                  fontSize: '12px',
                  fontWeight: 800,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <Calendar size={13} />
                <span>{periodInfo?.labelAr || 'الأسبوع الحالي'}</span>
              </span>
              <button
                type="button"
                disabled={weekOffset >= 0}
                onClick={() => setWeekOffset((w) => Math.min(0, w + 1))}
                title="الأسبوع التالي"
                style={{
                  height: '32px',
                  padding: '0 9px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: weekOffset >= 0 ? 'var(--text-muted)' : 'var(--text-main)',
                  opacity: weekOffset >= 0 ? 0.45 : 1,
                  fontSize: '11.5px',
                  fontWeight: 800,
                  cursor: weekOffset >= 0 ? 'not-allowed' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '3px',
                }}
              >
                <span>التالي</span>
                <ChevronLeft size={14} />
              </button>
              {weekOffset !== 0 && (
                <button
                  type="button"
                  onClick={() => setWeekOffset(0)}
                  style={{
                    height: '32px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border: '1px solid #0284c7',
                    backgroundColor: 'rgba(2, 132, 199, 0.08)',
                    color: '#0284c7',
                    fontSize: '11.5px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  الأسبوع الحالي
                </button>
              )}
            </div>
          )}

          {periodType === 'month' && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <button
                type="button"
                onClick={() => stepMonth(-1)}
                title="الشهر السابق"
                style={{
                  height: '32px',
                  padding: '0 8px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                }}
              >
                <ChevronRight size={15} />
              </button>
              <select
                aria-label="اختيار الشهر"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(Number(e.target.value))}
                style={{
                  height: '32px',
                  padding: '0 10px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontSize: '12px',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                {ARABIC_MONTH_NAMES.map((name, idx) => (
                  <option key={idx + 1} value={idx + 1}>
                    {idx + 1} - {name}
                  </option>
                ))}
              </select>
              <select
                aria-label="اختيار السنة"
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                style={{
                  height: '32px',
                  padding: '0 10px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontSize: '12px',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => stepMonth(1)}
                title="الشهر التالي"
                style={{
                  height: '32px',
                  padding: '0 8px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                }}
              >
                <ChevronLeft size={15} />
              </button>
            </div>
          )}

          {periodType === 'custom' && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700 }}>
              <span style={{ color: 'var(--text-muted)' }}>من:</span>
              <input
                type="date"
                aria-label="تاريخ البداية"
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                style={{
                  height: '32px',
                  padding: '0 8px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontSize: '12px',
                  fontWeight: 700,
                }}
              />
              <span style={{ color: 'var(--text-muted)' }}>إلى:</span>
              <input
                type="date"
                aria-label="تاريخ النهاية"
                value={customEndDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
                style={{
                  height: '32px',
                  padding: '0 8px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontSize: '12px',
                  fontWeight: 700,
                }}
              />
            </div>
          )}
        </div>

        {/* Global Action Buttons */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '7px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={openAddDoctorModal}
            style={{
              height: '34px',
              padding: '0 12px',
              borderRadius: '8px',
              border: 'none',
              backgroundColor: '#0284c7',
              color: '#ffffff',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
            }}
          >
            <Plus size={14} />
            <span>إضافة طبيب</span>
          </button>

          <button
            type="button"
            onClick={() => openWhatsAppModal(selectedDoctorId)}
            disabled={doctors.length === 0}
            style={{
              height: '34px',
              padding: '0 13px',
              borderRadius: '8px',
              border: 'none',
              backgroundColor: doctors.length === 0 ? 'var(--bg-input)' : '#16a34a',
              color: doctors.length === 0 ? 'var(--text-muted)' : '#ffffff',
              fontSize: '12px',
              fontWeight: 800,
              cursor: doctors.length === 0 ? 'not-allowed' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              boxShadow: doctors.length > 0 ? '0 2px 6px rgba(22, 163, 74, 0.25)' : 'none',
            }}
          >
            <MessageCircle size={14} />
            <span>إرسال تقرير لطبيب عبر واتساب</span>
          </button>

          <button
            type="button"
            onClick={handleExportAllDoctorsCsv}
            disabled={filteredDoctors.length === 0}
            style={{
              height: '34px',
              padding: '0 11px',
              borderRadius: '8px',
              border: '1px solid #0f766e',
              backgroundColor: 'rgba(15, 118, 110, 0.08)',
              color: '#0f766e',
              fontSize: '12px',
              fontWeight: 800,
              cursor: filteredDoctors.length === 0 ? 'not-allowed' : 'pointer',
              opacity: filteredDoctors.length === 0 ? 0.5 : 1,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
            }}
          >
            <Download size={14} />
            <span>تصدير Excel</span>
          </button>

          <button
            type="button"
            onClick={() => {
              void loadDoctorsSummary(false);
              if (selectedDoctorId) void loadDoctorReport(selectedDoctorId, detailMode, false);
            }}
            title="تحديث التقارير"
            style={{
              width: '34px',
              height: '34px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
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
      </section>

      {listError && (
        <div
          style={{
            padding: '9px 14px',
            borderRadius: '9px',
            backgroundColor: 'rgba(220, 38, 38, 0.1)',
            border: '1px solid rgba(220, 38, 38, 0.3)',
            color: '#b91c1c',
            fontSize: '12.5px',
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexShrink: 0,
          }}
        >
          <span>{listError}</span>
          <button
            type="button"
            onClick={() => void loadDoctorsSummary(false)}
            style={{
              padding: '4px 10px',
              borderRadius: '6px',
              border: 'none',
              backgroundColor: '#dc2626',
              color: '#fff',
              fontSize: '11.5px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {/* 2. Summary KPI Strip across all doctors */}
      <section
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          gap: '10px',
          flexShrink: 0,
        }}
      >
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '11px',
            padding: '10px 14px',
          }}
        >
          <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)' }}>
            إجمالي الحالات المحالة (للفترة)
          </div>
          <div style={{ fontSize: '20px', fontWeight: 900, color: 'var(--text-main)', marginTop: '3px' }}>
            {(totals?.periodSampleCount ?? 0).toLocaleString('en-US')}{' '}
            <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)' }}>
              حالة • {totals?.doctorsWithActivityCount ?? 0} طبيب نشط
            </span>
          </div>
        </div>

        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '11px',
            padding: '10px 14px',
          }}
        >
          <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)' }}>
            صافي التحاليل المحالة (بعد الخصم)
          </div>
          <div style={{ fontSize: '20px', fontWeight: 900, color: '#0284c7', marginTop: '3px' }}>
            {(totals?.periodNetRevenue ?? 0).toLocaleString('en-US')} {currency}
          </div>
        </div>

        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1.5px solid rgba(15, 118, 110, 0.45)',
            borderRadius: '11px',
            padding: '10px 14px',
          }}
        >
          <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#0f766e' }}>
            إجمالي نسب الأطباء للفترة
          </div>
          <div style={{ fontSize: '20px', fontWeight: 900, color: '#0f766e', marginTop: '3px' }}>
            {(totals?.periodCommission ?? 0).toLocaleString('en-US')} {currency}
          </div>
          <div style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--text-muted)', marginTop: '1px' }}>
            المصروف خلال الفترة: {(totals?.periodPayoutTotal ?? 0).toLocaleString('en-US')} {currency}
          </div>
        </div>

        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border:
              (totals?.allTimeRemainingBalance ?? 0) > 0
                ? '1.5px solid rgba(234, 88, 12, 0.45)'
                : '1px solid rgba(22, 163, 74, 0.4)',
            borderRadius: '11px',
            padding: '10px 14px',
          }}
        >
          <div
            style={{
              fontSize: '11.5px',
              fontWeight: 700,
              color: (totals?.allTimeRemainingBalance ?? 0) > 0 ? '#c2410c' : '#15803d',
            }}
          >
            إجمالي المتبقي للأطباء (تراكمي)
          </div>
          <div
            style={{
              fontSize: '20px',
              fontWeight: 900,
              color: (totals?.allTimeRemainingBalance ?? 0) > 0 ? '#ea580c' : '#16a34a',
              marginTop: '3px',
            }}
          >
            {(totals?.allTimeRemainingBalance ?? 0).toLocaleString('en-US')} {currency}
          </div>
          <div style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--text-muted)', marginTop: '1px' }}>
            إجمالي المصروف الكلي: {(totals?.allTimePayoutTotal ?? 0).toLocaleString('en-US')} {currency}
          </div>
        </div>
      </section>

      {/* 3. Main Split Workspace: Right Doctors List + Left Selected Doctor Report */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          gap: '12px',
          overflow: 'hidden',
        }}
      >
        {/* RIGHT PANE: Doctors Directory */}
        <aside
          aria-label="قائمة الأطباء المحيلين"
          style={{
            width: '360px',
            minWidth: '330px',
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
          <div
            style={{
              padding: '10px 12px',
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: '13.5px', fontWeight: 900, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Stethoscope size={15} color="#0284c7" />
                <span>الأطباء ({filteredDoctors.length})</span>
              </span>
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  fontSize: '11px',
                  fontWeight: 700,
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={onlyWithActivity}
                  onChange={(e) => setOnlyWithActivity(e.target.checked)}
                />
                <span>ذوو النشاط/المستحقات فقط</span>
              </label>
            </div>

            <div style={{ position: 'relative' }}>
              <Search
                size={14}
                color="var(--text-muted)"
                style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
              />
              <input
                type="text"
                value={doctorSearch}
                onChange={(e) => setDoctorSearch(e.target.value)}
                placeholder="بحث باسم الطبيب أو التخصص أو الهاتف..."
                style={{
                  width: '100%',
                  height: '34px',
                  padding: '0 10px 0 30px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontSize: '12px',
                  fontWeight: 600,
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
            </div>
          </div>

          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: '8px',
              display: 'flex',
              flexDirection: 'column',
              gap: '7px',
            }}
          >
            {loadingList ? (
              <div style={{ padding: '32px 12px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '12.5px' }}>
                جاري تحميل قائمة الأطباء...
              </div>
            ) : filteredDoctors.length === 0 ? (
              <div style={{ padding: '32px 12px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '12.5px' }}>
                لا يوجد أطباء مطابقون للبحث
              </div>
            ) : (
              filteredDoctors.map((doc) => {
                const isSelected = doc.id === selectedDoctorId;
                return (
                  <div
                    key={doc.id}
                    onClick={() => setSelectedDoctorId(doc.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedDoctorId(doc.id);
                      }
                    }}
                    style={{
                      padding: '10px 11px',
                      borderRadius: '10px',
                      border: isSelected ? '1.8px solid #0f766e' : '1px solid var(--border-color)',
                      backgroundColor: isSelected ? 'rgba(15, 118, 110, 0.08)' : 'var(--bg-card)',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '6px',
                      transition: 'border-color 0.12s ease, background-color 0.12s ease',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <span style={{ fontSize: '13.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                            {formatDoctorDisplayName(doc.name)}
                          </span>
                          <span
                            style={{
                              fontSize: '10.5px',
                              fontWeight: 900,
                              padding: '1px 7px',
                              borderRadius: '999px',
                              backgroundColor: 'rgba(2, 132, 199, 0.12)',
                              color: '#0284c7',
                            }}
                          >
                            {Number(doc.commissionPercent || 0)}%
                          </span>
                          {!doc.isActive && (
                            <span
                              style={{
                                fontSize: '10px',
                                fontWeight: 800,
                                padding: '1px 6px',
                                borderRadius: '999px',
                                backgroundColor: '#fee2e2',
                                color: '#b91c1c',
                              }}
                            >
                              معطّل
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600, marginTop: '2px' }}>
                          {[doc.specialty, doc.clinic].filter(Boolean).join(' • ') || 'طب عام'}
                          {doc.phone ? (
                            <>
                              {' • '}
                              <span dir="ltr">{doc.phone}</span>
                            </>
                          ) : null}
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '3px', flexShrink: 0 }}>
                        <button
                          type="button"
                          title="إرسال التقرير عبر واتساب"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedDoctorId(doc.id);
                            openWhatsAppModal(doc.id);
                          }}
                          style={{
                            width: '28px',
                            height: '28px',
                            borderRadius: '7px',
                            border: '1px solid rgba(22, 163, 74, 0.35)',
                            backgroundColor: 'rgba(22, 163, 74, 0.1)',
                            color: '#16a34a',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                          }}
                        >
                          <MessageCircle size={13} />
                        </button>
                        <button
                          type="button"
                          title="صرف نسبة الطبيب"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedDoctorId(doc.id);
                            openPayoutModal(doc);
                          }}
                          style={{
                            width: '28px',
                            height: '28px',
                            borderRadius: '7px',
                            border: '1px solid rgba(15, 118, 110, 0.35)',
                            backgroundColor: 'rgba(15, 118, 110, 0.1)',
                            color: '#0f766e',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                          }}
                        >
                          <Banknote size={13} />
                        </button>
                        <button
                          type="button"
                          title="تعديل بيانات ونسبة الطبيب"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditDoctorModal(doc);
                          }}
                          style={{
                            width: '28px',
                            height: '28px',
                            borderRadius: '7px',
                            border: '1px solid var(--border-color)',
                            backgroundColor: 'var(--bg-input)',
                            color: 'var(--text-muted)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                          }}
                        >
                          <Edit3 size={13} />
                        </button>
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        paddingTop: '5px',
                        borderTop: '1px dashed var(--border-subtle)',
                        fontSize: '11.5px',
                      }}
                    >
                      <span style={{ color: 'var(--text-muted)', fontWeight: 700 }}>
                        الفترة: <strong style={{ color: 'var(--text-main)' }}>{doc.periodSampleCount}</strong> حالة •{' '}
                        <strong style={{ color: '#0f766e' }}>
                          {doc.periodCommission.toLocaleString('en-US')} {currency}
                        </strong>
                      </span>
                      {doc.allTimeRemainingBalance > 0 ? (
                        <span
                          style={{
                            fontSize: '10.5px',
                            fontWeight: 800,
                            padding: '1px 7px',
                            borderRadius: '999px',
                            backgroundColor: '#fff7ed',
                            border: '1px solid #fdba74',
                            color: '#c2410c',
                          }}
                        >
                          متبقي: {doc.allTimeRemainingBalance.toLocaleString('en-US')}
                        </span>
                      ) : doc.allTimeCommission > 0 ? (
                        <span
                          style={{
                            fontSize: '10.5px',
                            fontWeight: 800,
                            padding: '1px 7px',
                            borderRadius: '999px',
                            backgroundColor: '#dcfce7',
                            color: '#15803d',
                          }}
                        >
                          مسدّد ✓
                        </span>
                      ) : null}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* LEFT PANE: Selected Doctor Report & Statement */}
        <section
          aria-label="تقرير وكشف حساب الطبيب المحدد"
          style={{
            flex: 1,
            minWidth: 0,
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
          {!selectedDoctorId ? (
            <div
              style={{
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '12px',
                padding: '32px',
                color: 'var(--text-muted)',
              }}
            >
              <Stethoscope size={36} opacity={0.45} />
              <div style={{ fontSize: '14px', fontWeight: 800 }}>
                اختر طبيباً من القائمة لعرض تقريره الأسبوعي أو الشهري وإرساله عبر واتساب
              </div>
              <button
                type="button"
                onClick={openAddDoctorModal}
                style={{
                  padding: '8px 16px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#0284c7',
                  color: '#fff',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <Plus size={15} />
                <span>إضافة طبيب محيل جديد</span>
              </button>
            </div>
          ) : loadingReport && !doctorReport ? (
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', color: 'var(--text-muted)', fontWeight: 700 }}>
              <Loader2 size={18} className="animate-spin" />
              <span>جاري تحميل تقرير نسبة الطبيب...</span>
            </div>
          ) : reportError ? (
            <div style={{ padding: '28px', textAlign: 'center', color: '#b91c1c', fontWeight: 700 }}>
              {reportError}
            </div>
          ) : doctorReport ? (
            <>
              {/* Doctor Report Header & Action Buttons */}
              <div
                style={{
                  padding: '12px 16px',
                  borderBottom: '1px solid var(--border-subtle)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '10px',
                  flexShrink: 0,
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 900, color: 'var(--text-main)' }}>
                      {formatDoctorDisplayName(doctorReport.doctor.name)}
                    </h2>
                    <span
                      style={{
                        padding: '2px 9px',
                        borderRadius: '999px',
                        backgroundColor: 'rgba(15, 118, 110, 0.12)',
                        color: '#0f766e',
                        fontSize: '12px',
                        fontWeight: 900,
                      }}
                    >
                      النسبة: {Number(doctorReport.doctor.commissionPercent || 0)}%
                    </span>
                    <span
                      style={{
                        padding: '2px 9px',
                        borderRadius: '999px',
                        backgroundColor: 'var(--bg-input)',
                        border: '1px solid var(--border-color)',
                        color: 'var(--text-muted)',
                        fontSize: '11.5px',
                        fontWeight: 700,
                      }}
                    >
                      {doctorReport.period.labelAr}
                    </span>
                  </div>
                  <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600, marginTop: '3px' }}>
                    {[doctorReport.doctor.specialty, doctorReport.doctor.clinic].filter(Boolean).join(' • ') || 'طب عام'}
                    {' • '}
                    هاتف الواتساب:{' '}
                    <strong dir="ltr" style={{ color: doctorReport.doctor.phone ? 'var(--text-main)' : '#dc2626' }}>
                      {doctorReport.doctor.phone || 'غير مسجل'}
                    </strong>
                  </div>
                </div>

                {/* Doctor Action Toolbar */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => openWhatsAppModal(doctorReport.doctor.id)}
                    style={{
                      height: '34px',
                      padding: '0 13px',
                      borderRadius: '8px',
                      border: 'none',
                      backgroundColor: '#16a34a',
                      color: '#ffffff',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      boxShadow: '0 2px 6px rgba(22, 163, 74, 0.25)',
                    }}
                  >
                    <Send size={13} />
                    <span>إرسال عبر واتساب</span>
                  </button>

                  {selectedDoctorSummary && (
                    <button
                      type="button"
                      onClick={() => openPayoutModal(selectedDoctorSummary)}
                      style={{
                        height: '34px',
                        padding: '0 12px',
                        borderRadius: '8px',
                        border: 'none',
                        backgroundColor: '#0f766e',
                        color: '#ffffff',
                        fontSize: '12px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                      }}
                    >
                      <Banknote size={14} />
                      <span>صرف مستحقات</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handlePrintDoctorReport}
                    title="طباعة كشف الحساب"
                    style={{
                      height: '34px',
                      padding: '0 10px',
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
                    <Printer size={14} />
                    <span>طباعة</span>
                  </button>

                  <button
                    type="button"
                    disabled={downloadingImage}
                    onClick={() => void handleDownloadReportImages(doctorReport.doctor.id, detailMode)}
                    title="حفظ صورة التقرير عالية الدقة (PNG)"
                    style={{
                      height: '34px',
                      padding: '0 10px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: downloadingImage ? 'wait' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                  >
                    {downloadingImage ? <Loader2 size={14} className="animate-spin" /> : <ImageIcon size={14} />}
                    <span>صورة PNG</span>
                  </button>

                  <button
                    type="button"
                    disabled={downloadingPdf}
                    onClick={() => void handleDownloadReportPdf(doctorReport.doctor.id, detailMode)}
                    title="حفظ ملف PDF"
                    style={{
                      height: '34px',
                      padding: '0 10px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: downloadingPdf ? 'wait' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                  >
                    {downloadingPdf ? <Loader2 size={14} className="animate-spin" /> : <FileDown size={14} />}
                    <span>PDF</span>
                  </button>
                </div>
              </div>

              {/* Selected Doctor KPI Mini-Row */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                  gap: '8px',
                  padding: '10px 16px',
                  borderBottom: '1px solid var(--border-subtle)',
                  backgroundColor: 'var(--bg-input)',
                  flexShrink: 0,
                }}
              >
                <div style={{ padding: '8px 10px', borderRadius: '8px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)' }}>حالات الفترة</div>
                  <div style={{ fontSize: '16px', fontWeight: 900, color: 'var(--text-main)', marginTop: '2px' }}>
                    {doctorReport.periodSummary.sampleCount.toLocaleString('en-US')}
                  </div>
                </div>
                <div style={{ padding: '8px 10px', borderRadius: '8px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)' }}>صافي تحاليل الفترة</div>
                  <div style={{ fontSize: '16px', fontWeight: 900, color: '#0284c7', marginTop: '2px' }}>
                    {doctorReport.periodSummary.netRevenue.toLocaleString('en-US')} {currency}
                  </div>
                </div>
                <div style={{ padding: '8px 10px', borderRadius: '8px', backgroundColor: 'rgba(15, 118, 110, 0.08)', border: '1px solid rgba(15, 118, 110, 0.35)' }}>
                  <div style={{ fontSize: '11px', fontWeight: 700, color: '#0f766e' }}>مستحق النسبة (للفترة)</div>
                  <div style={{ fontSize: '16px', fontWeight: 900, color: '#0f766e', marginTop: '2px' }}>
                    {doctorReport.periodSummary.commissionTotal.toLocaleString('en-US')} {currency}
                  </div>
                </div>
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: '8px',
                    backgroundColor:
                      doctorReport.allTimeSummary.remainingBalance > 0
                        ? 'rgba(234, 88, 12, 0.08)'
                        : 'rgba(22, 163, 74, 0.08)',
                    border:
                      doctorReport.allTimeSummary.remainingBalance > 0
                        ? '1px solid rgba(234, 88, 12, 0.35)'
                        : '1px solid rgba(22, 163, 74, 0.35)',
                  }}
                >
                  <div
                    style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      color: doctorReport.allTimeSummary.remainingBalance > 0 ? '#c2410c' : '#15803d',
                    }}
                  >
                    الرصيد المتبقي الكلي
                  </div>
                  <div
                    style={{
                      fontSize: '16px',
                      fontWeight: 900,
                      color: doctorReport.allTimeSummary.remainingBalance > 0 ? '#ea580c' : '#16a34a',
                      marginTop: '2px',
                    }}
                  >
                    {doctorReport.allTimeSummary.remainingBalance.toLocaleString('en-US')} {currency}
                  </div>
                </div>
              </div>

              {/* Sub-Tabs & Detail Mode Bar */}
              <div
                style={{
                  padding: '8px 16px',
                  borderBottom: '1px solid var(--border-subtle)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '8px',
                  flexShrink: 0,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  {(
                    [
                      { id: 'SAMPLES' as const, label: `الحالات المحالة (${doctorReport.samples.length})`, icon: FileText },
                      { id: 'PAYOUTS' as const, label: `سندات الصرف (${doctorReport.payouts.length})`, icon: Wallet },
                      { id: 'PREVIEW' as const, label: 'معاينة التقرير الرسمي', icon: Eye },
                    ]
                  ).map((t) => {
                    const Icon = t.icon;
                    const active = detailTab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setDetailTab(t.id)}
                        style={{
                          padding: '5px 12px',
                          borderRadius: '999px',
                          border: active ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
                          backgroundColor: active ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                          color: active ? '#0f766e' : 'var(--text-muted)',
                          fontSize: '12px',
                          fontWeight: 800,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                        }}
                      >
                        <Icon size={13} />
                        <span>{t.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  {/* Report Detail Mode Toggle */}
                  <div
                    role="group"
                    aria-label="نمط تفاصيل التقرير"
                    style={{
                      display: 'inline-flex',
                      backgroundColor: 'var(--bg-input)',
                      border: '1px solid var(--border-color)',
                      borderRadius: '8px',
                      padding: '2px',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setDetailMode('detailed')}
                      style={{
                        padding: '4px 9px',
                        borderRadius: '6px',
                        border: 'none',
                        fontSize: '11px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        backgroundColor: detailMode === 'detailed' ? '#0284c7' : 'transparent',
                        color: detailMode === 'detailed' ? '#ffffff' : 'var(--text-muted)',
                      }}
                    >
                      كشف مفصّل بالمرضى
                    </button>
                    <button
                      type="button"
                      onClick={() => setDetailMode('summary')}
                      style={{
                        padding: '4px 9px',
                        borderRadius: '6px',
                        border: 'none',
                        fontSize: '11px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        backgroundColor: detailMode === 'summary' ? '#0284c7' : 'transparent',
                        color: detailMode === 'summary' ? '#ffffff' : 'var(--text-muted)',
                      }}
                    >
                      ملخص إجمالي فقط
                    </button>
                  </div>

                  {detailTab === 'SAMPLES' && doctorReport.samples.length > 0 && (
                    <button
                      type="button"
                      onClick={handleExportSingleDoctorSamplesCsv}
                      style={{
                        height: '29px',
                        padding: '0 9px',
                        borderRadius: '7px',
                        border: '1px solid var(--border-color)',
                        backgroundColor: 'var(--bg-input)',
                        color: 'var(--text-main)',
                        fontSize: '11px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      <Download size={12} />
                      <span>CSV</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Tab Content Body */}
              {detailTab === 'PREVIEW' ? (
                <div style={{ flex: 1, minHeight: 0, backgroundColor: '#e2e8f0', padding: '10px', overflow: 'hidden' }}>
                  <iframe
                    ref={previewIframeRef}
                    title="معاينة كشف حساب الطبيب"
                    srcDoc={reportPreviewHtml}
                    style={{
                      width: '100%',
                      height: '100%',
                      border: '1px solid var(--border-color)',
                      borderRadius: '8px',
                      backgroundColor: '#ffffff',
                    }}
                  />
                </div>
              ) : detailTab === 'PAYOUTS' ? (
                <div style={{ flex: 1, overflowY: 'auto', padding: '10px 16px' }}>
                  {doctorReport.payouts.length === 0 ? (
                    <div style={{ padding: '44px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px', fontWeight: 700 }}>
                      لا توجد سندات صرف مسجّلة لهذا الطبيب خلال هذه الفترة.
                    </div>
                  ) : (
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                      <thead>
                        <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)', fontSize: '11.5px' }}>
                          <th style={{ textAlign: 'center', padding: '8px 6px' }}>رقم السند</th>
                          <th style={{ textAlign: 'center', padding: '8px 6px' }}>التاريخ</th>
                          <th style={{ textAlign: 'center', padding: '8px 6px' }}>طريقة الدفع</th>
                          <th style={{ textAlign: 'right', padding: '8px 6px' }}>البيان / الملاحظات</th>
                          <th style={{ textAlign: 'left', padding: '8px 6px' }}>المبلغ المصروف</th>
                          <th style={{ textAlign: 'center', padding: '8px 6px', width: '95px' }}>إجراء</th>
                        </tr>
                      </thead>
                      <tbody>
                        {doctorReport.payouts.map((p) => (
                          <tr key={p.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                            <td style={{ padding: '9px 6px', textAlign: 'center', fontWeight: 800 }} dir="ltr">
                              {p.voucherNumber ? `#${p.voucherNumber}` : '—'}
                            </td>
                            <td style={{ padding: '9px 6px', textAlign: 'center', color: 'var(--text-muted)', fontWeight: 600 }} dir="ltr">
                              {formatEnglishDateTime(p.createdAt)}
                            </td>
                            <td style={{ padding: '9px 6px', textAlign: 'center', fontWeight: 700 }}>
                              {p.paymentMethod}
                            </td>
                            <td style={{ padding: '9px 6px' }}>
                              <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>{p.description}</div>
                              {p.notes && (
                                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{p.notes}</div>
                              )}
                            </td>
                            <td style={{ padding: '9px 6px', textAlign: 'left', fontWeight: 900, color: '#15803d' }} dir="ltr">
                              {p.amount.toLocaleString('en-US')} {currency}
                            </td>
                            <td style={{ padding: '9px 6px', textAlign: 'center' }}>
                              {confirmVoidTxId === p.id ? (
                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                  <button
                                    type="button"
                                    disabled={voidingTxId === p.id}
                                    onClick={() => void handleVoidPayout(p.id)}
                                    style={{
                                      padding: '3px 7px',
                                      borderRadius: '6px',
                                      border: 'none',
                                      backgroundColor: '#dc2626',
                                      color: '#fff',
                                      fontSize: '10.5px',
                                      fontWeight: 800,
                                      cursor: 'pointer',
                                    }}
                                  >
                                    تأكيد
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmVoidTxId(null)}
                                    style={{
                                      padding: '3px 6px',
                                      borderRadius: '6px',
                                      border: '1px solid var(--border-color)',
                                      backgroundColor: 'var(--bg-input)',
                                      color: 'var(--text-muted)',
                                      fontSize: '10.5px',
                                      fontWeight: 700,
                                      cursor: 'pointer',
                                    }}
                                  >
                                    تراجع
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  title="إلغاء سند الصرف"
                                  onClick={() => setConfirmVoidTxId(p.id)}
                                  style={{
                                    background: 'none',
                                    border: 'none',
                                    color: '#ef4444',
                                    cursor: 'pointer',
                                    padding: '4px',
                                  }}
                                >
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              ) : (
                <div style={{ flex: 1, overflowY: 'auto', padding: '0 16px 12px 16px' }}>
                  {doctorReport.samples.length === 0 ? (
                    <div style={{ padding: '44px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px', fontWeight: 700 }}>
                      لا توجد حالات محالة لهذا الطبيب خلال الفترة المحددة ({doctorReport.period.labelAr}).
                    </div>
                  ) : (
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                      <thead>
                        <tr
                          style={{
                            position: 'sticky',
                            top: 0,
                            backgroundColor: 'var(--bg-card)',
                            borderBottom: '1.5px solid var(--border-color)',
                            color: 'var(--text-muted)',
                            fontSize: '11.5px',
                            zIndex: 2,
                          }}
                        >
                          <th style={{ textAlign: 'center', padding: '10px 6px', width: '36px' }}>#</th>
                          <th style={{ textAlign: 'center', padding: '10px 6px', width: '74px' }}>العينة</th>
                          <th style={{ textAlign: 'center', padding: '10px 6px', width: '92px' }}>التاريخ</th>
                          <th style={{ textAlign: 'right', padding: '10px 6px' }}>اسم المريض</th>
                          <th style={{ textAlign: 'right', padding: '10px 6px' }}>التحاليل</th>
                          <th style={{ textAlign: 'left', padding: '10px 6px', width: '112px' }}>صافي الفاتورة</th>
                          <th style={{ textAlign: 'left', padding: '10px 6px', width: '112px' }}>نسبة الطبيب</th>
                        </tr>
                      </thead>
                      <tbody>
                        {doctorReport.samples.map((s, idx) => (
                          <tr key={s.sampleId} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                            <td style={{ padding: '8px 6px', textAlign: 'center', color: 'var(--text-muted)', fontWeight: 700 }}>
                              {idx + 1}
                            </td>
                            <td style={{ padding: '8px 6px', textAlign: 'center', fontWeight: 800, color: '#0284c7' }} dir="ltr">
                              #{s.sampleNumber}
                            </td>
                            <td style={{ padding: '8px 6px', textAlign: 'center', color: 'var(--text-muted)', fontWeight: 600 }} dir="ltr">
                              {formatEnglishDate(s.createdAt)}
                            </td>
                            <td style={{ padding: '8px 6px', fontWeight: 800, color: 'var(--text-main)' }}>
                              {s.patientName}
                            </td>
                            <td style={{ padding: '8px 6px', color: 'var(--text-muted)', fontSize: '11.5px' }}>
                              {s.testsSummary || `${s.testCount} فحص`}
                            </td>
                            <td style={{ padding: '8px 6px', textAlign: 'left', fontWeight: 800 }} dir="ltr">
                              {s.netTotal.toLocaleString('en-US')} {currency}
                            </td>
                            <td style={{ padding: '8px 6px', textAlign: 'left', fontWeight: 900, color: '#0f766e' }} dir="ltr">
                              {s.doctorCommission.toLocaleString('en-US')} {currency}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr
                          style={{
                            borderTop: '2px solid #0f766e',
                            backgroundColor: 'rgba(15, 118, 110, 0.08)',
                            fontWeight: 900,
                          }}
                        >
                          <td colSpan={5} style={{ padding: '10px 8px', textAlign: 'right', color: 'var(--text-main)' }}>
                            إجمالي الفترة ({doctorReport.periodSummary.sampleCount} حالة)
                          </td>
                          <td style={{ padding: '10px 6px', textAlign: 'left' }} dir="ltr">
                            {doctorReport.periodSummary.netRevenue.toLocaleString('en-US')} {currency}
                          </td>
                          <td style={{ padding: '10px 6px', textAlign: 'left', color: '#0f766e', fontSize: '13.5px' }} dir="ltr">
                            {doctorReport.periodSummary.commissionTotal.toLocaleString('en-US')} {currency}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  )}
                </div>
              )}
            </>
          ) : null}
        </section>
      </div>

      {/* ==================== MODAL 1: ADD / EDIT DOCTOR ==================== */}
      {doctorModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="doctor-form-modal-title"
          onClick={() => !savingDoctor && setDoctorModalOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.55)',
            backdropFilter: 'blur(3px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 120,
            padding: '16px',
          }}
        >
          <form
            onSubmit={handleSaveDoctorForm}
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '430px',
              backgroundColor: 'var(--bg-card)',
              borderRadius: '14px',
              border: '1px solid var(--border-color)',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              boxShadow: '0 20px 45px rgba(0, 0, 0, 0.3)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 id="doctor-form-modal-title" style={{ margin: 0, fontSize: '15.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                {editingDoctor ? 'تعديل بيانات ونسبة الطبيب' : 'إضافة طبيب محيل جديد'}
              </h3>
              <button
                type="button"
                onClick={() => setDoctorModalOpen(false)}
                aria-label="إغلاق"
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
              >
                <X size={18} />
              </button>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>
                اسم الطبيب *
              </label>
              <input
                type="text"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="مثال: أحمد العبيدي"
                required
                autoFocus
                style={{
                  width: '100%',
                  height: '38px',
                  padding: '0 10px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>
                  التخصص
                </label>
                <input
                  type="text"
                  value={formSpecialty}
                  onChange={(e) => setFormSpecialty(e.target.value)}
                  placeholder="باطنية / نسائية / أطفال..."
                  style={{
                    width: '100%',
                    height: '38px',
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
                  نسبة العمولة %
                </label>
                <input
                  type="text"
                  value={formCommission}
                  onChange={(e) => setFormCommission(toEnglishDigits(e.target.value))}
                  placeholder="15"
                  style={{
                    width: '100%',
                    height: '38px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontWeight: 800,
                    textAlign: 'center',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>
                  رقم هاتف الواتساب
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={formPhone}
                  onChange={(e) => setFormPhone(toEnglishDigits(e.target.value))}
                  placeholder="07701234567"
                  style={{
                    width: '100%',
                    height: '38px',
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
                  العيادة / العنوان
                </label>
                <input
                  type="text"
                  value={formClinic}
                  onChange={(e) => setFormClinic(e.target.value)}
                  placeholder="عيادة / مجمع..."
                  style={{
                    width: '100%',
                    height: '38px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
            </div>

            {editingDoctor && (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={formActive}
                  onChange={(e) => setFormActive(e.target.checked)}
                />
                <span>الطبيب مفعّل في قوائم اختيار الاستقبال</span>
              </label>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
              <button
                type="button"
                onClick={() => setDoctorModalOpen(false)}
                style={{
                  padding: '8px 14px',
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
                disabled={savingDoctor}
                style={{
                  padding: '8px 20px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#0284c7',
                  color: '#ffffff',
                  fontWeight: 800,
                  cursor: savingDoctor ? 'wait' : 'pointer',
                }}
              >
                {savingDoctor ? 'جاري الحفظ...' : editingDoctor ? 'حفظ التعديلات' : 'إضافة الطبيب'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL 2: RECORD COMMISSION PAYOUT ==================== */}
      {payoutModalOpen && payoutTargetDoctor && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="payout-modal-title"
          onClick={() => !savingPayout && setPayoutModalOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.55)',
            backdropFilter: 'blur(3px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 120,
            padding: '16px',
          }}
        >
          <form
            onSubmit={handleConfirmPayout}
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '440px',
              backgroundColor: 'var(--bg-card)',
              borderRadius: '14px',
              border: '1px solid var(--border-color)',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              boxShadow: '0 20px 45px rgba(0, 0, 0, 0.3)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 id="payout-modal-title" style={{ margin: 0, fontSize: '15.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                صرف / تسديد نسبة {formatDoctorDisplayName(payoutTargetDoctor.name)}
              </h3>
              <button
                type="button"
                onClick={() => setPayoutModalOpen(false)}
                aria-label="إغلاق"
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
              >
                <X size={18} />
              </button>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: '8px',
                padding: '10px',
                borderRadius: '10px',
                backgroundColor: 'var(--bg-input)',
                border: '1px solid var(--border-color)',
                fontSize: '12px',
              }}
            >
              <div>
                <div style={{ color: 'var(--text-muted)', fontWeight: 700 }}>مستحق الفترة المحددة</div>
                <div style={{ fontSize: '15px', fontWeight: 900, color: '#0f766e', marginTop: '2px' }}>
                  {payoutTargetDoctor.periodNetDue.toLocaleString('en-US')} {currency}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)', fontWeight: 700 }}>الرصيد المتبقي الكلي</div>
                <div style={{ fontSize: '15px', fontWeight: 900, color: '#ea580c', marginTop: '2px' }}>
                  {payoutTargetDoctor.allTimeRemainingBalance.toLocaleString('en-US')} {currency}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {payoutTargetDoctor.periodNetDue > 0 && (
                <button
                  type="button"
                  onClick={() => setPayoutAmountInput(String(Math.round(payoutTargetDoctor.periodNetDue)))}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '7px',
                    border: '1px solid #0f766e',
                    backgroundColor: 'rgba(15, 118, 110, 0.08)',
                    color: '#0f766e',
                    fontSize: '11px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  تعبئة مستحق الفترة ({payoutTargetDoctor.periodNetDue.toLocaleString('en-US')})
                </button>
              )}
              {payoutTargetDoctor.allTimeRemainingBalance > 0 && (
                <button
                  type="button"
                  onClick={() => setPayoutAmountInput(String(Math.round(payoutTargetDoctor.allTimeRemainingBalance)))}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '7px',
                    border: '1px solid #ea580c',
                    backgroundColor: 'rgba(234, 88, 12, 0.08)',
                    color: '#c2410c',
                    fontSize: '11px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  تصفير الرصيد الكلي ({payoutTargetDoctor.allTimeRemainingBalance.toLocaleString('en-US')})
                </button>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>
                  المبلغ المصروف ({currency}) *
                </label>
                <input
                  type="text"
                  value={payoutAmountInput}
                  onChange={(e) => setPayoutAmountInput(toEnglishDigits(e.target.value))}
                  placeholder="50000"
                  required
                  autoFocus
                  style={{
                    width: '100%',
                    height: '38px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontWeight: 900,
                    fontSize: '15px',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>
                  طريقة الدفع
                </label>
                <select
                  value={payoutMethod}
                  onChange={(e) => setPayoutMethod(e.target.value)}
                  style={{
                    width: '100%',
                    height: '38px',
                    padding: '0 8px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontWeight: 700,
                    boxSizing: 'border-box',
                  }}
                >
                  <option value="نقداً">نقداً</option>
                  <option value="زين كاش">زين كاش</option>
                  <option value="تحويل بنكي">تحويل بنكي</option>
                  <option value="بطاقة">بطاقة</option>
                </select>
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>
                الملاحظات / تفاصيل التسوية
              </label>
              <input
                type="text"
                value={payoutNotes}
                onChange={(e) => setPayoutNotes(e.target.value)}
                placeholder="مثال: تسوية عمولة الأسبوع / الشهر..."
                style={{
                  width: '100%',
                  height: '38px',
                  padding: '0 10px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
              سيُقيّد المبلغ تلقائياً كسند صرف عمولة في سجل حركات الصندوق ويُخصم من رصيد الطبيب المتبقي.
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
              <button
                type="button"
                onClick={() => setPayoutModalOpen(false)}
                style={{
                  padding: '8px 14px',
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
                disabled={savingPayout}
                style={{
                  padding: '8px 20px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#0f766e',
                  color: '#ffffff',
                  fontWeight: 800,
                  cursor: savingPayout ? 'wait' : 'pointer',
                }}
              >
                {savingPayout ? 'جاري التسجيل...' : 'تأكيد الصرف وإصدار السند'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL 3: SEND REPORT VIA WHATSAPP ==================== */}
      {waModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="wa-doctor-modal-title"
          onClick={() => !waSending && setWaModalOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.6)',
            backdropFilter: 'blur(3px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 130,
            padding: '16px',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '640px',
              maxHeight: '90vh',
              backgroundColor: 'var(--bg-card)',
              borderRadius: '14px',
              border: '1px solid var(--border-color)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              boxShadow: '0 24px 55px rgba(0, 0, 0, 0.35)',
            }}
          >
            {/* Header */}
            <div
              style={{
                padding: '14px 18px',
                borderBottom: '1px solid var(--border-color)',
                backgroundColor: 'rgba(22, 163, 74, 0.08)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <MessageCircle size={19} color="#16a34a" />
                <div>
                  <h3 id="wa-doctor-modal-title" style={{ margin: 0, fontSize: '15px', fontWeight: 900, color: 'var(--text-main)' }}>
                    إرسال تقرير النسبة عبر واتساب (صورة عالية الدقة + ملخص نصي)
                  </h3>
                  <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 700, marginTop: '2px' }}>
                    الفترة: {periodInfo?.labelAr || '—'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !waSending && setWaModalOpen(false)}
                aria-label="إغلاق"
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
              >
                <X size={18} />
              </button>
            </div>

            {/* Body */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {/* WhatsApp Status Banner */}
              <div
                style={{
                  padding: '8px 12px',
                  borderRadius: '9px',
                  border: waStatus?.connected ? '1px solid #86efac' : '1px solid #fde68a',
                  backgroundColor: waStatus?.connected ? 'rgba(22, 163, 74, 0.08)' : 'rgba(245, 158, 11, 0.1)',
                  color: waStatus?.connected ? '#15803d' : '#92400e',
                  fontSize: '12px',
                  fontWeight: 800,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '7px',
                }}
              >
                {waStatus?.connected ? <Wifi size={15} /> : <WifiOff size={15} />}
                <span>
                  {waStatus?.connected
                    ? `جلسة واتساب ويب متصلة${waStatus.userName ? ` (${waStatus.userName})` : ''} — سيتم إرسال صورة التقرير والملخص تلقائياً في الخلفية ✓`
                    : 'واتساب ويب غير متصل حالياً — سيتم إرفاق صورة التقرير عالية الدقة عبر واتساب سطح المكتب / المشاركة المباشرة.'}
                </span>
              </div>

              {/* Pick ANY Doctor + WhatsApp Phone Number */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
                    اختر الطبيب المستلم *
                  </label>
                  <select
                    aria-label="اختيار الطبيب لإرسال التقرير"
                    value={waDoctorId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setWaDoctorId(nextId);
                      void loadWhatsAppModalContext(nextId, waDetailMode);
                    }}
                    style={{
                      width: '100%',
                      height: '38px',
                      padding: '0 10px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '13px',
                      fontWeight: 800,
                      boxSizing: 'border-box',
                    }}
                  >
                    {doctors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {formatDoctorDisplayName(d.name)} ({d.periodSampleCount} حالة — {d.periodCommission.toLocaleString('en-US')} {currency})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
                    رقم واتساب الطبيب *
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={waPhoneInput}
                    onChange={(e) => setWaPhoneInput(toEnglishDigits(e.target.value))}
                    placeholder="07701234567"
                    style={{
                      width: '100%',
                      height: '38px',
                      padding: '0 10px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '13.5px',
                      fontWeight: 800,
                      boxSizing: 'border-box',
                    }}
                  />
                </div>
              </div>

              {waReportData && !String(waReportData.doctor.phone || '').trim() && waPhoneInput.trim() && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '11.5px', fontWeight: 700, color: '#0284c7', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={waSavePhoneIfMissing}
                    onChange={(e) => setWaSavePhoneIfMissing(e.target.checked)}
                  />
                  <span>حفظ هذا الرقم تلقائياً في ملف الطبيب للمرات القادمة</span>
                </label>
              )}

              {/* Detail Mode + Quick Stats Preview */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '8px',
                  padding: '9px 12px',
                  borderRadius: '9px',
                  backgroundColor: 'var(--bg-input)',
                  border: '1px solid var(--border-color)',
                }}
              >
                <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-main)' }}>
                  {waLoadingReport ? (
                    'جاري احتساب التقرير...'
                  ) : waReportData ? (
                    <>
                      الحالات: <strong>{waReportData.periodSummary.sampleCount}</strong> • مستحق الفترة:{' '}
                      <strong style={{ color: '#0f766e' }}>
                        {waReportData.periodSummary.commissionTotal.toLocaleString('en-US')} {currency}
                      </strong>{' '}
                      • المتبقي الكلي:{' '}
                      <strong style={{ color: '#ea580c' }}>
                        {waReportData.allTimeSummary.remainingBalance.toLocaleString('en-US')} {currency}
                      </strong>
                    </>
                  ) : null}
                </div>

                <div style={{ display: 'inline-flex', gap: '4px' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setWaDetailMode('detailed');
                      void loadWhatsAppModalContext(waDoctorId, 'detailed');
                    }}
                    style={{
                      padding: '4px 9px',
                      borderRadius: '6px',
                      border: waDetailMode === 'detailed' ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
                      backgroundColor: waDetailMode === 'detailed' ? 'rgba(15, 118, 110, 0.12)' : 'var(--bg-card)',
                      color: waDetailMode === 'detailed' ? '#0f766e' : 'var(--text-muted)',
                      fontSize: '11px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    صورة مفصّلة بالمرضى
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setWaDetailMode('summary');
                      void loadWhatsAppModalContext(waDoctorId, 'summary');
                    }}
                    style={{
                      padding: '4px 9px',
                      borderRadius: '6px',
                      border: waDetailMode === 'summary' ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
                      backgroundColor: waDetailMode === 'summary' ? 'rgba(15, 118, 110, 0.12)' : 'var(--bg-card)',
                      color: waDetailMode === 'summary' ? '#0f766e' : 'var(--text-muted)',
                      fontSize: '11px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    صورة ملخص إجمالي
                  </button>
                </div>
              </div>

              {/* Editable Arabic Summary Message */}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                  <label style={{ fontSize: '12px', fontWeight: 800 }}>
                    نص الرسالة المرافقة لصورة التقرير (قابل للتعديل)
                  </label>
                  <div style={{ display: 'inline-flex', gap: '6px' }}>
                    <button
                      type="button"
                      onClick={() => void handleCopyMessageText()}
                      style={{
                        padding: '2px 8px',
                        borderRadius: '6px',
                        border: '1px solid var(--border-color)',
                        backgroundColor: 'var(--bg-input)',
                        color: 'var(--text-muted)',
                        fontSize: '11px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      <Copy size={11} />
                      <span>نسخ النص</span>
                    </button>
                    {waReportData && (
                      <button
                        type="button"
                        onClick={() => setWaMessageText(buildDoctorWhatsAppMessage(waReportData))}
                        style={{
                          padding: '2px 8px',
                          borderRadius: '6px',
                          border: '1px solid var(--border-color)',
                          backgroundColor: 'var(--bg-input)',
                          color: 'var(--text-muted)',
                          fontSize: '11px',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        إعادة التوليد
                      </button>
                    )}
                  </div>
                </div>
                <textarea
                  rows={7}
                  value={waMessageText}
                  onChange={(e) => setWaMessageText(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px',
                    borderRadius: '9px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    lineHeight: 1.55,
                    resize: 'vertical',
                    boxSizing: 'border-box',
                    fontFamily: 'inherit',
                  }}
                />
              </div>

              {/* Optional HD Image Preview before sending */}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                  <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)' }}>
                    معاينة صورة التقرير عالية الدقة (PNG)
                  </span>
                  <button
                    type="button"
                    disabled={waLoadingPreview || !waDoctorId}
                    onClick={() => void handlePreviewWhatsAppImages()}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '7px',
                      border: '1px solid #0284c7',
                      backgroundColor: 'rgba(2, 132, 199, 0.08)',
                      color: '#0284c7',
                      fontSize: '11.5px',
                      fontWeight: 800,
                      cursor: waLoadingPreview ? 'wait' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                  >
                    {waLoadingPreview ? <Loader2 size={12} className="animate-spin" /> : <Eye size={12} />}
                    <span>{waPreviewPages.length > 0 ? 'تحديث المعاينة' : 'توليد معاينة الصورة'}</span>
                  </button>
                </div>

                {waPreviewPages.length > 0 && (
                  <div
                    style={{
                      display: 'flex',
                      gap: '10px',
                      overflowX: 'auto',
                      padding: '8px',
                      borderRadius: '9px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                    }}
                  >
                    {waPreviewPages.map((p) => (
                      <div
                        key={p.pageIndex}
                        style={{
                          flexShrink: 0,
                          width: waPreviewPages.length === 1 ? 'min(100%, 480px)' : '340px',
                          margin: waPreviewPages.length === 1 ? '0 auto' : undefined,
                        }}
                      >
                        <img
                          src={p.dataUrl}
                          alt={`صفحة ${p.pageNumber}`}
                          style={{
                            width: '100%',
                            borderRadius: '6px',
                            border: '1px solid var(--border-color)',
                            display: 'block',
                          }}
                        />
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '4px', fontSize: '11px', color: 'var(--text-muted)', fontWeight: 700 }}>
                          <span>صفحة {p.pageNumber} من {p.totalPages}</span>
                          <button
                            type="button"
                            onClick={() => triggerDataUrlDownload(p.dataUrl, p.fileName)}
                            style={{ background: 'none', border: 'none', color: '#0284c7', cursor: 'pointer', fontSize: '11px', fontWeight: 800 }}
                          >
                            تحميل PNG
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div
              style={{
                padding: '12px 18px',
                borderTop: '1px solid var(--border-color)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px',
                backgroundColor: 'var(--bg-input)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <button
                  type="button"
                  onClick={handleOpenTextOnlyWhatsApp}
                  style={{
                    padding: '7px 11px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-card)',
                    color: 'var(--text-main)',
                    fontSize: '11.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  فتح واتساب (نص فقط)
                </button>
                <button
                  type="button"
                  disabled={downloadingImage || !waDoctorId}
                  onClick={() => void handleDownloadReportImages(waDoctorId, waDetailMode)}
                  style={{
                    padding: '7px 11px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-card)',
                    color: 'var(--text-main)',
                    fontSize: '11.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  <ImageIcon size={13} />
                  <span>حفظ الصورة</span>
                </button>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <button
                  type="button"
                  disabled={waSending}
                  onClick={() => setWaModalOpen(false)}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-card)',
                    color: 'var(--text-main)',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  إغلاق
                </button>
                <button
                  type="button"
                  disabled={waSending || waLoadingReport || !waDoctorId}
                  onClick={() => void handleSendDoctorReportWhatsApp()}
                  style={{
                    padding: '8px 18px',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: '#16a34a',
                    color: '#ffffff',
                    fontSize: '13px',
                    fontWeight: 900,
                    cursor: waSending ? 'wait' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '7px',
                    boxShadow: '0 2px 8px rgba(22, 163, 74, 0.3)',
                  }}
                >
                  {waSending ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                  <span>{waSending ? 'جاري التجهيز والإرسال...' : 'إرسال صورة التقرير + الملخص عبر واتساب'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Unified Print Preview Modal for Doctor Commission Reports (avoids 0x0 hidden iframe distortion) */}
      <PrintPreviewModal
        previewUrl={doctorPrintPreviewUrl}
        onClose={() => setDoctorPrintPreviewUrl(null)}
        onChangeUrl={setDoctorPrintPreviewUrl}
        defaultPaperSize="A4"
      />
    </div>
  );
}
