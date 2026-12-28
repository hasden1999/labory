'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import {
  ClipboardList,
  Search,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ChevronRight,
  ChevronLeft,
  Filter,
  User,
  Clock,
  Globe,
  X,
  Download,
  Calendar,
  FileCheck2,
  History,
  Printer,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { fetchCurrentAuthSession } from '../../lib/adminAuth';
import { formatEnglishDateTime } from '../../lib/formatters';
import { buildArabicCsv } from '../../lib/csvExport';
import type { ReportHistorySampleSummary } from '../../components/common/ReportAmendmentsHistoryModal';

const ReportAmendmentsHistoryModal = dynamic(
  () => import('../../components/common/ReportAmendmentsHistoryModal'),
  { ssr: false }
);
const PrintPreviewModal = dynamic(
  () => import('../../components/common/PrintPreviewModal'),
  { ssr: false }
);

interface AuditLogRecord {
  id: string;
  action: string;
  entity: string;
  entityId: string;
  details: string | null;
  userId: string | null;
  userName: string | null;
  ipAddress: string | null;
  createdAt: string;
}

interface ChainIntegrityResult {
  valid: boolean;
  totalRows: number;
  chainedRows: number;
  legacyUnchainedRows: number;
  firstBrokenId: string | null;
  firstBrokenReason: string | null;
}

interface IssuedReportRecord {
  id: string;
  sampleNumber: number;
  status: string;
  createdAt: string;
  printedAt: string | null;
  printCount: number;
  deliveredAt: string | null;
  verifiedAt: string | null;
  reportVersion: number;
  lastAmendmentReason: string | null;
  patientAgeSnapshot?: string | null;
  patientGenderSnapshot?: string | null;
  patient?: { id?: string; name?: string | null; phone?: string | null } | null;
  amendments?: Array<{
    id: string;
    version: number;
    reason: string;
    previousSnapshotJson?: string | null;
    changesJson?: string | null;
    amendedById?: string | null;
    amendedByName?: string | null;
    createdAt: string;
  }>;
}

const PAGE_LIMIT = 50;

const ACTION_OPTIONS = [
  { value: 'ALL', label: 'كافة الإجراءات' },
  { value: 'AMEND', label: 'تعديل تقرير رسمي (AMEND)' },
  { value: 'REPORT_PRINTED', label: 'طباعة تقرير (REPORT_PRINTED)' },
  { value: 'REPORT_DELIVERED', label: 'تسليم تقرير (REPORT_DELIVERED)' },
  { value: 'DEVICE_FORCE_OVERWRITE', label: 'استبدال إجباري من جهاز (FORCE_OVERWRITE)' },
  { value: 'DEVICE_RESULT_APPLIED', label: 'تطبيق نتيجة جهاز (DEVICE_APPLIED)' },
  { value: 'LOGIN', label: 'تسجيل دخول (LOGIN)' },
  { value: 'LOGIN_FAILED', label: 'محاولة دخول فاشلة (LOGIN_FAILED)' },
  { value: 'LOGOUT', label: 'تسجيل خروج (LOGOUT)' },
  { value: 'CREATE', label: 'إنشاء (CREATE)' },
  { value: 'UPDATE', label: 'تعديل (UPDATE)' },
  { value: 'DELETE', label: 'حذف (DELETE)' },
  { value: 'STATUS_CHANGE', label: 'تغيير حالة (STATUS_CHANGE)' },
  { value: 'PAYMENT', label: 'دفعة مالية (PAYMENT)' },
  { value: 'RESTORE', label: 'استعادة (RESTORE)' },
];

const ENTITY_OPTIONS = [
  { value: 'ALL', label: 'كافة الأقسام' },
  { value: 'SAMPLE', label: 'العينات والتقارير (SAMPLE)' },
  { value: 'RESULT', label: 'النتائج (RESULT)' },
  { value: 'PATIENT', label: 'المرضى (PATIENT)' },
  { value: 'AUTH', label: 'المصادقة والجلسات (AUTH)' },
  { value: 'STAFF', label: 'الموظفون (STAFF)' },
  { value: 'SETTINGS', label: 'الإعدادات والأمان (SETTINGS)' },
  { value: 'FINANCIAL', label: 'المالية (FINANCIAL)' },
  { value: 'DEBT', label: 'الديون (DEBT)' },
  { value: 'INVENTORY', label: 'المخزون (INVENTORY)' },
  { value: 'DEVICE', label: 'الأجهزة (DEVICE)' },
  { value: 'BACKUP', label: 'النسخ الاحتياطي (BACKUP)' },
];

const SETTING_KEY_LABELS_AR: Record<string, string> = {
  authMode: 'وضع الدخول',
  lockReportsAfterPrint: 'قفل التقارير بعد الطباعة',
  labName: 'اسم المختبر',
  labSubtitle: 'الوصف الفرعي',
  doctorName: 'اسم المشرف',
  reportTemplate: 'قالب التقرير',
  paperSize: 'حجم الورق',
  whatsappAutoSendEnabled: 'واتساب التلقائي',
  currency: 'العملة',
};

function getActionStyle(action: string): { bg: string; color: string; border: string } {
  const upper = (action || '').toUpperCase();
  if (
    upper === 'LOGIN_FAILED' ||
    upper.includes('DELETE') ||
    upper.includes('REVOKE') ||
    upper === 'DEVICE_FORCE_OVERWRITE'
  ) {
    return {
      bg: 'rgba(239, 68, 68, 0.14)',
      color: '#ef4444',
      border: 'rgba(239, 68, 68, 0.32)',
    };
  }
  if (upper === 'AMEND') {
    return {
      bg: 'rgba(217, 119, 6, 0.15)',
      color: '#b45309',
      border: 'rgba(217, 119, 6, 0.36)',
    };
  }
  if (upper === 'REPORT_PRINTED' || upper === 'REPORT_DELIVERED') {
    return {
      bg: 'rgba(124, 58, 237, 0.14)',
      color: '#7c3aed',
      border: 'rgba(124, 58, 237, 0.32)',
    };
  }
  if (upper === 'LOGIN' || upper === 'LOGOUT') {
    return {
      bg: 'rgba(16, 185, 129, 0.14)',
      color: '#10b981',
      border: 'rgba(16, 185, 129, 0.3)',
    };
  }
  if (upper.includes('CREATE')) {
    return {
      bg: 'rgba(13, 148, 136, 0.14)',
      color: '#0d9488',
      border: 'rgba(13, 148, 136, 0.3)',
    };
  }
  if (upper.includes('UPDATE') || upper.includes('STATUS') || upper.includes('PAYMENT') || upper.includes('DEVICE')) {
    return {
      bg: 'rgba(59, 130, 246, 0.14)',
      color: '#3b82f6',
      border: 'rgba(59, 130, 246, 0.3)',
    };
  }
  return {
    bg: 'var(--bg-input)',
    color: 'var(--text-muted)',
    border: 'var(--border-color)',
  };
}

function formatReadableAuditValue(val: unknown): string {
  if (val === null || val === undefined || val === '') return '—';
  if (typeof val === 'boolean') return val ? 'مفعّل' : 'معطّل';
  if (val === 'MULTI_USER') return 'متعدد الموظفين';
  if (val === 'SINGLE_USER') return 'مختبر فردي';
  return String(val);
}

interface ParsedAuditDetailsView {
  summary: string;
  chips: string[];
  plainCsvText: string;
}

function parseAuditDetailsForDisplay(raw: string | null): ParsedAuditDetailsView {
  if (!raw || !raw.trim()) {
    return { summary: '—', chips: [], plainCsvText: '' };
  }
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{')) {
    return { summary: trimmed, chips: [], plainCsvText: trimmed };
  }
  try {
    const obj = JSON.parse(trimmed) as Record<string, any>;
    const summary =
      typeof obj.summary === 'string' && obj.summary.trim()
        ? obj.summary.trim()
        : typeof obj.reason === 'string' && obj.reason.trim()
          ? obj.reason.trim()
          : trimmed;
    const chips: string[] = [];

    if (Array.isArray(obj.changes) && obj.changes.length > 0) {
      for (const ch of obj.changes.slice(0, 6)) {
        const label = ch.code || ch.name || ch.testId || 'تحليل';
        const oldV = formatReadableAuditValue(ch.oldValue);
        const newV = formatReadableAuditValue(ch.newValue);
        chips.push(`${label}: ${oldV} ← ${newV}`);
      }
      if (obj.changes.length > 6) {
        chips.push(`+${obj.changes.length - 6} تغييرات أخرى`);
      }
    } else if (obj.oldData && obj.newData && typeof obj.newData === 'object') {
      const keys = Object.keys(obj.newData);
      for (const k of keys.slice(0, 5)) {
        const label = SETTING_KEY_LABELS_AR[k] || k;
        const oldV = formatReadableAuditValue(obj.oldData?.[k]);
        const newV = formatReadableAuditValue(obj.newData?.[k]);
        chips.push(`${label}: ${oldV} ← ${newV}`);
      }
      if (keys.length > 5) {
        chips.push(`+${keys.length - 5} حقول أخرى`);
      }
    } else if (obj.newData && typeof obj.newData === 'object') {
      for (const [k, v] of Object.entries(obj.newData).slice(0, 4)) {
        chips.push(`${SETTING_KEY_LABELS_AR[k] || k}: ${formatReadableAuditValue(v)}`);
      }
    }

    if (obj.reportVersion && Number(obj.reportVersion) > 1 && !summary.includes(`#${obj.reportVersion}`)) {
      chips.unshift(`إصدار Rev #${obj.reportVersion}`);
    }
    if (obj.customReportDate) {
      chips.push(`تاريخ الطباعة المخصّص: ${obj.customReportDate}`);
    }

    const plainCsvText = chips.length > 0 ? `${summary} | ${chips.join(' ؛ ')}` : summary;
    return { summary, chips, plainCsvText };
  } catch {
    return { summary: trimmed, chips: [], plainCsvText: trimmed };
  }
}

interface AuditLogsViewSnapshot {
  authMode: 'SINGLE_USER' | 'MULTI_USER';
  isOwnerAllowed: boolean;
  logs: AuditLogRecord[];
  total: number;
}

let _auditLogsViewSnapshot: AuditLogsViewSnapshot | null = null;

export default function AuditLogsPage() {
  const [authChecked, setAuthChecked] = useState(() => _auditLogsViewSnapshot !== null);
  const [isOwnerAllowed, setIsOwnerAllowed] = useState(() => _auditLogsViewSnapshot?.isOwnerAllowed ?? true);
  const [authMode, setAuthMode] = useState<'SINGLE_USER' | 'MULTI_USER'>(
    () => _auditLogsViewSnapshot?.authMode ?? 'SINGLE_USER'
  );

  const [activeTab, setActiveTab] = useState<'AUDIT' | 'REPORTS'>('AUDIT');

  // Audit logs state
  const [logs, setLogs] = useState<AuditLogRecord[]>(() => _auditLogsViewSnapshot?.logs ?? []);
  const [total, setTotal] = useState(() => _auditLogsViewSnapshot?.total ?? 0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(() => _auditLogsViewSnapshot === null);
  const [error, setError] = useState<string | null>(null);
  const [windowDays, setWindowDays] = useState<number | null>(30);

  const [actionFilter, setActionFilter] = useState('ALL');
  const [entityFilter, setEntityFilter] = useState('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [showAllDates, setShowAllDates] = useState(false);

  // Chain verification state
  const [verifyingChain, setVerifyingChain] = useState(false);
  const [chainResult, setChainResult] = useState<ChainIntegrityResult | null>(null);

  // Issued & Amended Reports tab state
  const [reports, setReports] = useState<IssuedReportRecord[]>([]);
  const [reportsTotal, setReportsTotal] = useState(0);
  const [reportsPage, setReportsPage] = useState(1);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [reportsError, setReportsError] = useState<string | null>(null);
  const [reportFilter, setReportFilter] = useState<'ALL' | 'AMENDED' | 'PRINTED' | 'DELIVERED'>('ALL');
  const [reportStats, setReportStats] = useState({ totalIssued: 0, totalAmended: 0, totalDelivered: 0 });
  const [selectedHistorySample, setSelectedHistorySample] = useState<ReportHistorySampleSummary | null>(null);
  const [previewPrintUrl, setPreviewPrintUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchCurrentAuthSession()
      .then((res) => {
        if (!active) return;
        setAuthMode(res.authMode);
        if (res.authMode === 'MULTI_USER') {
          setIsOwnerAllowed(Boolean(res.authenticated && res.user?.role === 'OWNER'));
        } else if (res.user?.deviceRole) {
          setIsOwnerAllowed(res.user.role === 'OWNER');
        } else {
          setIsOwnerAllowed(true);
        }
      })
      .finally(() => {
        if (active) setAuthChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const loadLogs = useCallback(
    async (silent = false) => {
      if (!authChecked || !isOwnerAllowed) return;
      if (!silent) setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        params.set('limit', String(PAGE_LIMIT));
        params.set('offset', String((page - 1) * PAGE_LIMIT));
        if (actionFilter !== 'ALL') params.set('action', actionFilter);
        if (entityFilter !== 'ALL') params.set('entity', entityFilter);
        if (appliedQuery.trim()) params.set('query', appliedQuery.trim());
        if (startDate.trim()) params.set('startDate', startDate.trim());
        if (endDate.trim()) params.set('endDate', endDate.trim());
        if (showAllDates) params.set('all', '1');

        const res = await apiRequest<{
          logs?: AuditLogRecord[];
          total?: number;
          windowDays?: number | null;
        }>(`/audit-logs?${params.toString()}`, 'GET');

        const nextLogs = Array.isArray(res?.logs) ? res.logs : [];
        const nextTotal = typeof res?.total === 'number' ? res.total : 0;
        setLogs(nextLogs);
        setTotal(nextTotal);
        setWindowDays(res?.windowDays ?? null);
        if (
          page === 1 &&
          actionFilter === 'ALL' &&
          entityFilter === 'ALL' &&
          !appliedQuery.trim() &&
          !startDate &&
          !endDate &&
          !showAllDates
        ) {
          _auditLogsViewSnapshot = {
            authMode,
            isOwnerAllowed,
            logs: nextLogs,
            total: nextTotal,
          };
        }
      } catch (err: any) {
        if (!silent) setError(err?.message || 'تعذر تحميل سجل التدقيق');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [authChecked, isOwnerAllowed, authMode, page, actionFilter, entityFilter, appliedQuery, startDate, endDate, showAllDates]
  );

  const loadIssuedReports = useCallback(async () => {
    if (!authChecked || !isOwnerAllowed) return;
    setReportsLoading(true);
    setReportsError(null);
    try {
      const params = new URLSearchParams();
      params.set('view', 'reports');
      params.set('reportFilter', reportFilter);
      params.set('limit', String(PAGE_LIMIT));
      params.set('offset', String((reportsPage - 1) * PAGE_LIMIT));
      if (appliedQuery.trim()) params.set('query', appliedQuery.trim());
      if (startDate.trim()) params.set('startDate', startDate.trim());
      if (endDate.trim()) params.set('endDate', endDate.trim());
      if (showAllDates) params.set('all', '1');

      const res = await apiRequest<{
        reports?: IssuedReportRecord[];
        total?: number;
        stats?: { totalIssued: number; totalAmended: number; totalDelivered: number };
      }>(`/audit-logs?${params.toString()}`, 'GET');

      setReports(Array.isArray(res?.reports) ? res.reports : []);
      setReportsTotal(typeof res?.total === 'number' ? res.total : 0);
      if (res?.stats) {
        setReportStats(res.stats);
      }
    } catch (err: any) {
      setReportsError(err?.message || 'تعذر تحميل سجل التقارير الصادرة');
    } finally {
      setReportsLoading(false);
    }
  }, [authChecked, isOwnerAllowed, reportFilter, reportsPage, appliedQuery, startDate, endDate, showAllDates]);

  useEffect(() => {
    if (activeTab !== 'AUDIT') return;
    const isInitialDefaultWithSnap =
      _auditLogsViewSnapshot !== null &&
      page === 1 &&
      actionFilter === 'ALL' &&
      entityFilter === 'ALL' &&
      !appliedQuery.trim() &&
      !startDate &&
      !endDate &&
      !showAllDates;
    void loadLogs(isInitialDefaultWithSnap);
  }, [activeTab, loadLogs, page, actionFilter, entityFilter, appliedQuery, startDate, endDate, showAllDates]);

  useEffect(() => {
    if (activeTab !== 'REPORTS') return;
    void loadIssuedReports();
  }, [activeTab, loadIssuedReports]);

  const handleVerifyChain = async () => {
    if (verifyingChain) return;
    setVerifyingChain(true);
    try {
      const res = await apiRequest<{ chainIntegrity?: ChainIntegrityResult }>(
        '/audit-logs?verifyChain=1&limit=1',
        'GET'
      );
      if (res?.chainIntegrity) {
        setChainResult(res.chainIntegrity);
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر التحقق من سلامة السلسلة التشفيرية');
    } finally {
      setVerifyingChain(false);
    }
  };

  const handleExportCsv = () => {
    if (activeTab === 'AUDIT') {
      const headers = ['التوقيت', 'الإجراء', 'القسم', 'المعرّف', 'التفاصيل', 'المستخدم', 'العنوان (IP)'];
      const rows = logs.map((log) => {
        const parsed = parseAuditDetailsForDisplay(log.details);
        return [
          formatEnglishDateTime(log.createdAt),
          log.action,
          log.entity,
          log.entityId || '',
          parsed.plainCsvText,
          log.userName || 'النظام',
          log.ipAddress || '127.0.0.1',
        ];
      });
      const csv = buildArabicCsv(headers, rows);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `labryo-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else {
      const headers = [
        'رقم العينة',
        'اسم المريض',
        'الحالة',
        'الإصدار',
        'عدد الطبعات',
        'أول طباعة',
        'التسليم',
        'آخر سبب تعديل',
      ];
      const rows = reports.map((r) => [
        `#${r.sampleNumber}`,
        r.patient?.name || '',
        r.status,
        `Rev #${r.reportVersion}`,
        r.printCount,
        r.printedAt ? formatEnglishDateTime(r.printedAt) : '—',
        r.deliveredAt ? formatEnglishDateTime(r.deliveredAt) : '—',
        r.lastAmendmentReason || '—',
      ]);
      const csv = buildArabicCsv(headers, rows);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `labryo-issued-reports-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  };

  const totalPages = Math.max(1, Math.ceil((activeTab === 'AUDIT' ? total : reportsTotal) / PAGE_LIMIT));
  const currentPage = activeTab === 'AUDIT' ? page : reportsPage;

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setReportsPage(1);
    setAppliedQuery(searchInput.trim());
  };

  const handleResetFilters = () => {
    setActionFilter('ALL');
    setEntityFilter('ALL');
    setReportFilter('ALL');
    setSearchInput('');
    setAppliedQuery('');
    setStartDate('');
    setEndDate('');
    setShowAllDates(false);
    setPage(1);
    setReportsPage(1);
  };

  if (authChecked && !isOwnerAllowed) {
    return (
      <div
        dir="rtl"
        style={{
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
          backgroundColor: 'var(--bg-primary)',
        }}
      >
        <div
          style={{
            maxWidth: '440px',
            width: '100%',
            padding: '28px 24px',
            borderRadius: '16px',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          <div
            style={{
              width: '54px',
              height: '54px',
              borderRadius: '14px',
              backgroundColor: 'rgba(239, 68, 68, 0.14)',
              color: '#ef4444',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <ShieldAlert size={28} />
          </div>
          <h1 style={{ margin: 0, fontSize: '18px', fontWeight: 900, color: 'var(--text-main)' }}>
            وصول مخصص لمدير المختبر فقط
          </h1>
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-muted)', lineHeight: 1.6 }}>
            عرض سجل التدقيق والعمليات الحساسة متاح فقط لحساب مدير المختبر (OWNER) في وضع تعدد الموظفين.
          </p>
          <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
            <Link href="/login" className="btn-primary" style={{ textDecoration: 'none', padding: '8px 16px', fontSize: '12.5px' }}>
              تسجيل الدخول كمدير
            </Link>
            <Link href="/" className="btn-secondary" style={{ textDecoration: 'none', padding: '8px 16px', fontSize: '12.5px' }}>
              العودة للرئيسية
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const hasActiveFilters = Boolean(
    actionFilter !== 'ALL' ||
      entityFilter !== 'ALL' ||
      reportFilter !== 'ALL' ||
      appliedQuery ||
      startDate ||
      endDate ||
      showAllDates
  );

  return (
    <div
      dir="rtl"
      style={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'var(--bg-primary)',
        color: 'var(--text-main)',
        overflow: 'hidden',
      }}
    >
      {/* Top Header */}
      <div
        style={{
          padding: '14px 20px',
          borderBottom: '1px solid var(--border-color)',
          backgroundColor: 'var(--bg-card)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            style={{
              width: '40px',
              height: '40px',
              borderRadius: '11px',
              background: 'linear-gradient(135deg, #0f766e 0%, #0d9488 100%)',
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <ClipboardList size={20} />
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: '16.5px', fontWeight: 900, color: 'var(--text-main)' }}>
              سجل التدقيق والرقابة وسجل التقارير الصادرة
            </h1>
            <p style={{ margin: '2px 0 0 0', fontSize: '12px', color: 'var(--text-muted)' }}>
              متابعة تسجيل الدخول، تعديلات النتائج والإعدادات، وسجل الطباعة والتقارير المنقّحة — الوضع:{' '}
              <strong>{authMode === 'MULTI_USER' ? 'متعدد الموظفين' : 'مختبر فردي'}</strong>
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => void handleVerifyChain()}
            disabled={verifyingChain}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '7px 12px',
              borderRadius: '8px',
              border: '1px solid rgba(15, 118, 110, 0.35)',
              backgroundColor: 'rgba(15, 118, 110, 0.1)',
              color: '#0f766e',
              fontSize: '12px',
              fontWeight: 800,
              cursor: verifyingChain ? 'wait' : 'pointer',
            }}
          >
            <ShieldCheck size={14} />
            <span>{verifyingChain ? 'جارٍ فحص السلسلة...' : 'فحص سلامة السلسلة التشفيرية'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={(activeTab === 'AUDIT' ? logs.length : reports.length) === 0}
            className="btn-secondary"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '7px 12px',
              fontSize: '12px',
              fontWeight: 800,
            }}
          >
            <Download size={14} />
            <span>تصدير CSV</span>
          </button>

          <button
            type="button"
            onClick={() => (activeTab === 'AUDIT' ? void loadLogs() : void loadIssuedReports())}
            disabled={loading || reportsLoading}
            className="btn-secondary"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '7px 12px',
              fontSize: '12px',
              fontWeight: 700,
            }}
          >
            <RefreshCw size={14} className={loading || reportsLoading ? 'animate-spin' : ''} />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      {/* Mode Switch Tabs + Integrity Result Banner */}
      <div
        style={{
          padding: '10px 20px',
          borderBottom: '1px solid var(--border-subtle)',
          backgroundColor: 'var(--bg-card)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          flexWrap: 'wrap',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            type="button"
            onClick={() => setActiveTab('AUDIT')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '7px 14px',
              borderRadius: '9px',
              border: activeTab === 'AUDIT' ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
              backgroundColor: activeTab === 'AUDIT' ? '#0f766e' : 'var(--bg-input)',
              color: activeTab === 'AUDIT' ? '#ffffff' : 'var(--text-main)',
              fontSize: '12.5px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            <ClipboardList size={15} />
            <span>سجل التدقيق والرقابة ({total})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('REPORTS')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '7px 14px',
              borderRadius: '9px',
              border: activeTab === 'REPORTS' ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
              backgroundColor: activeTab === 'REPORTS' ? '#0f766e' : 'var(--bg-input)',
              color: activeTab === 'REPORTS' ? '#ffffff' : 'var(--text-main)',
              fontSize: '12.5px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            <FileCheck2 size={15} />
            <span>سجل التقارير الصادرة والمنقّحة</span>
          </button>
        </div>

        {chainResult && (
          <div
            role="status"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '6px 12px',
              borderRadius: '8px',
              backgroundColor: chainResult.valid ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.14)',
              border: chainResult.valid ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid rgba(239, 68, 68, 0.4)',
              color: chainResult.valid ? '#047857' : '#dc2626',
              fontSize: '12px',
              fontWeight: 800,
            }}
          >
            {chainResult.valid ? <ShieldCheck size={15} /> : <ShieldAlert size={15} />}
            <span>
              {chainResult.valid
                ? `السلسلة التشفيرية سليمة 100% — (${chainResult.chainedRows} سجل موثّق بـ SHA-256)`
                : `تحذير أمني: كسر في السلسلة عند السجل ${chainResult.firstBrokenId || 'غير معروف'} (${chainResult.firstBrokenReason || 'TAMPERED'})`}
            </span>
            <button
              type="button"
              onClick={() => setChainResult(null)}
              aria-label="إغلاق نتيجة الفحص"
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', padding: '0 2px' }}
            >
              <X size={13} />
            </button>
          </div>
        )}
      </div>

      {/* Filters Toolbar */}
      <div
        style={{
          padding: '10px 20px',
          borderBottom: '1px solid var(--border-subtle)',
          backgroundColor: 'var(--bg-card)',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          flexWrap: 'wrap',
          flexShrink: 0,
        }}
      >
        <form
          onSubmit={handleSearchSubmit}
          style={{ flex: '1 1 230px', display: 'flex', alignItems: 'center', gap: '6px' }}
        >
          <div style={{ position: 'relative', flex: 1 }}>
            <Search
              size={15}
              style={{
                position: 'absolute',
                right: '10px',
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-muted)',
              }}
            />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={
                activeTab === 'AUDIT'
                  ? 'ابحث في التفاصيل، اسم الموظف، أو معرّف السجل...'
                  : 'ابحث باسم المريض، رقم العينة، أو سبب التعديل...'
              }
              className="input-control"
              style={{ paddingRight: '32px', minHeight: '34px', fontSize: '12px' }}
            />
          </div>
          <button
            type="submit"
            className="btn-primary"
            style={{ minHeight: '34px', padding: '0 13px', fontSize: '12px', fontWeight: 800 }}
          >
            بحث
          </button>
        </form>

        {activeTab === 'AUDIT' ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <Filter size={14} color="var(--text-muted)" />
            <select
              aria-label="تصفية حسب الإجراء"
              value={actionFilter}
              onChange={(e) => {
                setActionFilter(e.target.value);
                setPage(1);
              }}
              className="input-control"
              style={{ width: 'auto', minHeight: '34px', fontSize: '12px', padding: '5px 8px' }}
            >
              {ACTION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <select
              aria-label="تصفية حسب القسم"
              value={entityFilter}
              onChange={(e) => {
                setEntityFilter(e.target.value);
                setPage(1);
              }}
              className="input-control"
              style={{ width: 'auto', minHeight: '34px', fontSize: '12px', padding: '5px 8px' }}
            >
              {ENTITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            {(
              [
                { id: 'ALL', label: 'الكل' },
                { id: 'AMENDED', label: 'المنقّحة فقط (Rev #2+)' },
                { id: 'PRINTED', label: 'المطبوعة' },
                { id: 'DELIVERED', label: 'المسلّمة' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setReportFilter(f.id);
                  setReportsPage(1);
                }}
                style={{
                  padding: '6px 11px',
                  borderRadius: '8px',
                  border: reportFilter === f.id ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
                  backgroundColor: reportFilter === f.id ? 'rgba(15, 118, 110, 0.14)' : 'var(--bg-input)',
                  color: reportFilter === f.id ? '#0f766e' : 'var(--text-main)',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}

        {/* Date range + Show All Dates */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
          <Calendar size={14} color="var(--text-muted)" />
          <input
            type="date"
            aria-label="من تاريخ"
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value);
              setShowAllDates(false);
              setPage(1);
              setReportsPage(1);
            }}
            className="input-control"
            style={{ width: 'auto', minHeight: '34px', fontSize: '11.5px', padding: '4px 8px' }}
          />
          <span style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>إلى</span>
          <input
            type="date"
            aria-label="إلى تاريخ"
            value={endDate}
            onChange={(e) => {
              setEndDate(e.target.value);
              setShowAllDates(false);
              setPage(1);
              setReportsPage(1);
            }}
            className="input-control"
            style={{ width: 'auto', minHeight: '34px', fontSize: '11.5px', padding: '4px 8px' }}
          />
          <button
            type="button"
            onClick={() => {
              setShowAllDates((prev) => !prev);
              setStartDate('');
              setEndDate('');
              setPage(1);
              setReportsPage(1);
            }}
            style={{
              minHeight: '34px',
              padding: '0 10px',
              borderRadius: '8px',
              border: showAllDates ? '1.5px solid #0284c7' : '1px solid var(--border-color)',
              backgroundColor: showAllDates ? 'rgba(2, 132, 199, 0.12)' : 'var(--bg-input)',
              color: showAllDates ? '#0284c7' : 'var(--text-muted)',
              fontSize: '11.5px',
              fontWeight: 800,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            {showAllDates ? '✓ كل التواريخ' : `آخر ${windowDays || 30} يوماً (عرض الكل)`}
          </button>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="btn-secondary"
              style={{
                minHeight: '34px',
                padding: '0 10px',
                fontSize: '11.5px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              <X size={13} />
              <span>مسح</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Scrollable Area */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '14px 20px' }}>
        {(activeTab === 'AUDIT' ? error : reportsError) && (
          <div
            style={{
              marginBottom: '12px',
              padding: '10px 14px',
              borderRadius: '10px',
              backgroundColor: 'rgba(239, 68, 68, 0.12)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              color: '#ef4444',
              fontSize: '12.5px',
              fontWeight: 700,
            }}
          >
            {activeTab === 'AUDIT' ? error : reportsError}
          </div>
        )}

        {activeTab === 'REPORTS' && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: '10px',
              marginBottom: '12px',
            }}
          >
            <div style={{ padding: '12px 14px', borderRadius: '11px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)' }}>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 700 }}>إجمالي التقارير الصادرة</div>
              <div style={{ fontSize: '20px', fontWeight: 900, color: '#0f766e', marginTop: '2px' }}>{reportStats.totalIssued}</div>
            </div>
            <div style={{ padding: '12px 14px', borderRadius: '11px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)' }}>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 700 }}>التقارير المنقّحة (Rev #2+)</div>
              <div style={{ fontSize: '20px', fontWeight: 900, color: '#b45309', marginTop: '2px' }}>{reportStats.totalAmended}</div>
            </div>
            <div style={{ padding: '12px 14px', borderRadius: '11px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)' }}>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 700 }}>التقارير المسلّمة / المرسلة</div>
              <div style={{ fontSize: '20px', fontWeight: 900, color: '#0284c7', marginTop: '2px' }}>{reportStats.totalDelivered}</div>
            </div>
          </div>
        )}

        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '12px',
            overflow: 'hidden',
          }}
        >
          <div style={{ overflowX: 'auto' }}>
            {activeTab === 'AUDIT' ? (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                <thead>
                  <tr
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderBottom: '1px solid var(--border-color)',
                      color: 'var(--text-muted)',
                    }}
                  >
                    <th style={{ textAlign: 'right', padding: '11px 14px', fontWeight: 800, whiteSpace: 'nowrap' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <Clock size={13} /> التوقيت
                      </span>
                    </th>
                    <th style={{ textAlign: 'right', padding: '11px 14px', fontWeight: 800, whiteSpace: 'nowrap' }}>
                      الإجراء
                    </th>
                    <th style={{ textAlign: 'right', padding: '11px 14px', fontWeight: 800, whiteSpace: 'nowrap' }}>
                      القسم
                    </th>
                    <th style={{ textAlign: 'right', padding: '11px 14px', fontWeight: 800 }}>
                      التفاصيل والفروقات
                    </th>
                    <th style={{ textAlign: 'right', padding: '11px 14px', fontWeight: 800, whiteSpace: 'nowrap' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <User size={13} /> المستخدم
                      </span>
                    </th>
                    <th style={{ textAlign: 'right', padding: '11px 14px', fontWeight: 800, whiteSpace: 'nowrap' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <Globe size={13} /> العنوان (IP)
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {logs.length > 0 ? (
                    logs.map((log) => {
                      const badge = getActionStyle(log.action);
                      const parsedDetails = parseAuditDetailsForDisplay(log.details);
                      return (
                        <tr
                          key={log.id}
                          style={{
                            borderBottom: '1px solid var(--border-subtle)',
                          }}
                        >
                          <td
                            style={{
                              padding: '10px 14px',
                              color: 'var(--text-muted)',
                              fontFamily: 'monospace',
                              fontSize: '11.5px',
                              whiteSpace: 'nowrap',
                              direction: 'ltr',
                              textAlign: 'right',
                            }}
                          >
                            {formatEnglishDateTime(log.createdAt)}
                          </td>
                          <td style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>
                            <span
                              style={{
                                display: 'inline-block',
                                padding: '3px 8px',
                                borderRadius: '6px',
                                fontSize: '11px',
                                fontWeight: 800,
                                backgroundColor: badge.bg,
                                color: badge.color,
                                border: `1px solid ${badge.border}`,
                              }}
                            >
                              {log.action}
                            </span>
                          </td>
                          <td style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>
                            <div style={{ fontWeight: 800, color: 'var(--text-main)' }}>{log.entity}</div>
                            {log.entityId && (
                              <div
                                style={{
                                  fontSize: '10.5px',
                                  color: 'var(--text-muted)',
                                  fontFamily: 'monospace',
                                  maxWidth: '140px',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                }}
                                title={log.entityId}
                              >
                                {log.entityId}
                              </div>
                            )}
                          </td>
                          <td
                            style={{
                              padding: '10px 14px',
                              color: 'var(--text-main)',
                              lineHeight: 1.5,
                              maxWidth: '480px',
                              wordBreak: 'break-word',
                            }}
                          >
                            <div style={{ fontWeight: 700 }}>{parsedDetails.summary}</div>
                            {parsedDetails.chips.length > 0 && (
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '5px' }}>
                                {parsedDetails.chips.map((chip, idx) => (
                                  <span
                                    key={`${log.id}-ch-${idx}`}
                                    style={{
                                      display: 'inline-block',
                                      padding: '2px 7px',
                                      borderRadius: '6px',
                                      backgroundColor: 'var(--bg-input)',
                                      border: '1px solid var(--border-color)',
                                      fontSize: '11px',
                                      fontWeight: 700,
                                      color: 'var(--text-muted)',
                                    }}
                                  >
                                    {chip}
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '10px 14px', fontWeight: 700, color: 'var(--text-main)', whiteSpace: 'nowrap' }}>
                            {log.userName || 'النظام'}
                          </td>
                          <td
                            style={{
                              padding: '10px 14px',
                              color: 'var(--text-muted)',
                              fontFamily: 'monospace',
                              fontSize: '11.5px',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {log.ipAddress || '127.0.0.1'}
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td
                        colSpan={6}
                        style={{
                          padding: '44px 16px',
                          textAlign: 'center',
                          color: 'var(--text-muted)',
                          fontSize: '13px',
                        }}
                      >
                        {loading ? 'جاري تحميل سجلات التدقيق...' : 'لا توجد سجلات تدقيق مطابقة للمعايير المختارة'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                <thead>
                  <tr
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderBottom: '1px solid var(--border-color)',
                      color: 'var(--text-muted)',
                    }}
                  >
                    <th style={{ textAlign: 'right', padding: '11px 14px', fontWeight: 800 }}>العينة</th>
                    <th style={{ textAlign: 'right', padding: '11px 14px', fontWeight: 800 }}>المريض</th>
                    <th style={{ textAlign: 'right', padding: '11px 14px', fontWeight: 800 }}>الإصدار</th>
                    <th style={{ textAlign: 'right', padding: '11px 14px', fontWeight: 800 }}>الطباعة</th>
                    <th style={{ textAlign: 'right', padding: '11px 14px', fontWeight: 800 }}>التسليم / الحالة</th>
                    <th style={{ textAlign: 'right', padding: '11px 14px', fontWeight: 800 }}>آخر سبب تعديل</th>
                    <th style={{ textAlign: 'center', padding: '11px 14px', fontWeight: 800 }}>الإجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {reports.length > 0 ? (
                    reports.map((rep) => (
                      <tr key={rep.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <td style={{ padding: '10px 14px', fontWeight: 900, fontFamily: 'monospace', whiteSpace: 'nowrap' }}>
                          #{rep.sampleNumber}
                        </td>
                        <td style={{ padding: '10px 14px', fontWeight: 800 }}>
                          {rep.patient?.name || '—'}
                        </td>
                        <td style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>
                          <span
                            style={{
                              display: 'inline-block',
                              padding: '3px 9px',
                              borderRadius: '999px',
                              fontSize: '11px',
                              fontWeight: 900,
                              backgroundColor:
                                rep.reportVersion > 1
                                  ? 'rgba(217, 119, 6, 0.16)'
                                  : 'rgba(15, 118, 110, 0.12)',
                              color: rep.reportVersion > 1 ? '#b45309' : '#0f766e',
                              border:
                                rep.reportVersion > 1
                                  ? '1px solid rgba(217, 119, 6, 0.36)'
                                  : '1px solid rgba(15, 118, 110, 0.3)',
                            }}
                          >
                            Rev #{rep.reportVersion}
                          </span>
                        </td>
                        <td style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>
                          <div style={{ fontWeight: 800 }}>{rep.printCount} طبعة</div>
                          {rep.printedAt && (
                            <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                              {formatEnglishDateTime(rep.printedAt)}
                            </div>
                          )}
                        </td>
                        <td style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>
                          <div style={{ fontWeight: 700, color: rep.deliveredAt ? '#0284c7' : 'var(--text-main)' }}>
                            {rep.deliveredAt ? 'مسلّم' : rep.status}
                          </div>
                          {rep.deliveredAt && (
                            <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                              {formatEnglishDateTime(rep.deliveredAt)}
                            </div>
                          )}
                        </td>
                        <td style={{ padding: '10px 14px', color: 'var(--text-muted)', maxWidth: '300px' }}>
                          {rep.lastAmendmentReason || '—'}
                        </td>
                        <td style={{ padding: '10px 14px', whiteSpace: 'nowrap', textAlign: 'center' }}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedHistorySample({
                                  id: rep.id,
                                  sampleNumber: rep.sampleNumber,
                                  patientName: rep.patient?.name,
                                  status: rep.status,
                                  printCount: rep.printCount,
                                  printedAt: rep.printedAt,
                                  deliveredAt: rep.deliveredAt,
                                  verifiedAt: rep.verifiedAt,
                                  reportVersion: rep.reportVersion,
                                  lastAmendmentReason: rep.lastAmendmentReason,
                                  patientAgeSnapshot: rep.patientAgeSnapshot,
                                  patientGenderSnapshot: rep.patientGenderSnapshot,
                                  amendments: rep.amendments || [],
                                })
                              }
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                padding: '5px 9px',
                                borderRadius: '7px',
                                border: '1px solid rgba(217, 119, 6, 0.35)',
                                backgroundColor: 'rgba(217, 119, 6, 0.1)',
                                color: '#b45309',
                                fontSize: '11.5px',
                                fontWeight: 800,
                                cursor: 'pointer',
                              }}
                            >
                              <History size={13} />
                              <span>السجل ({(rep.amendments || []).length})</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewPrintUrl(`/api/samples/${encodeURIComponent(rep.id)}/print?preview=1`)
                              }
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                padding: '5px 9px',
                                borderRadius: '7px',
                                border: '1px solid var(--border-color)',
                                backgroundColor: 'var(--bg-input)',
                                color: 'var(--text-main)',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                cursor: 'pointer',
                              }}
                            >
                              <Printer size={13} />
                              <span>معاينة</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td
                        colSpan={7}
                        style={{
                          padding: '44px 16px',
                          textAlign: 'center',
                          color: 'var(--text-muted)',
                          fontSize: '13px',
                        }}
                      >
                        {reportsLoading ? 'جاري تحميل سجل التقارير...' : 'لا توجد تقارير صادرة مطابقة للفلاتر المختارة'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      {/* Pagination Footer */}
      <div
        style={{
          padding: '10px 20px',
          borderTop: '1px solid var(--border-color)',
          backgroundColor: 'var(--bg-card)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexShrink: 0,
        }}
      >
        <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600 }}>
          الصفحة <strong style={{ color: 'var(--text-main)' }}>{currentPage}</strong> من{' '}
          <strong style={{ color: 'var(--text-main)' }}>{totalPages}</strong> (عرض{' '}
          {activeTab === 'AUDIT' ? logs.length : reports.length} من {activeTab === 'AUDIT' ? total : reportsTotal})
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            type="button"
            disabled={currentPage <= 1 || loading || reportsLoading}
            onClick={() =>
              activeTab === 'AUDIT'
                ? setPage((p) => Math.max(1, p - 1))
                : setReportsPage((p) => Math.max(1, p - 1))
            }
            className="btn-secondary"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '6px 12px',
              fontSize: '12px',
              fontWeight: 700,
              opacity: currentPage <= 1 || loading || reportsLoading ? 0.5 : 1,
            }}
          >
            <ChevronRight size={14} />
            <span>السابق</span>
          </button>
          <button
            type="button"
            disabled={currentPage >= totalPages || loading || reportsLoading}
            onClick={() =>
              activeTab === 'AUDIT'
                ? setPage((p) => Math.min(totalPages, p + 1))
                : setReportsPage((p) => Math.min(totalPages, p + 1))
            }
            className="btn-secondary"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '6px 12px',
              fontSize: '12px',
              fontWeight: 700,
              opacity: currentPage >= totalPages || loading || reportsLoading ? 0.5 : 1,
            }}
          >
            <span>التالي</span>
            <ChevronLeft size={14} />
          </button>
        </div>
      </div>

      {selectedHistorySample && (
        <ReportAmendmentsHistoryModal
          sample={selectedHistorySample}
          onClose={() => setSelectedHistorySample(null)}
          onPreviewPrint={(sampleId) => {
            setSelectedHistorySample(null);
            setPreviewPrintUrl(`/api/samples/${encodeURIComponent(sampleId)}/print?preview=1`);
          }}
        />
      )}

      {previewPrintUrl && (
        <PrintPreviewModal
          previewUrl={previewPrintUrl}
          onClose={() => setPreviewPrintUrl(null)}
          onChangeUrl={setPreviewPrintUrl}
        />
      )}
    </div>
  );
}
