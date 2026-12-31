'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Inbox,
  Phone,
  RefreshCw,
  Send,
  Stethoscope,
  Trash2,
  User,
  X,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { useToast } from '../Toast';
import { formatEnglishDateTime, toEnglishDigits } from '../../lib/formatters';
import { formatReferringDoctorLabel } from '../../lib/orderHelpers';
import { shareReportToWhatsApp } from '../../lib/shareReportToWhatsApp';

export type OutboxJobStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'SENT'
  | 'FAILED'
  | 'DEAD_LETTER'
  | 'CANCELLED';

export interface OutboxJobItem {
  id: string;
  channel: string;
  status: OutboxJobStatus;
  phone: string;
  patientName: string | null;
  recipientRole?: 'PATIENT' | 'DOCTOR';
  doctorName?: string | null;
  sampleId: string | null;
  sampleNumber: number | string | null;
  hasMedia: boolean;
  mediaCount: number;
  mediaFileNames: string[];
  captionPreview: string | null;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  nextRetryAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface OutboxCounts {
  pending: number;
  processing: number;
  sent: number;
  failed: number;
  deadLetter: number;
  cancelled: number;
  total: number;
}

export interface WhatsAppOutboxPanelProps {
  waConnected?: boolean;
}

type FilterKey = 'ALL' | 'PENDING,PROCESSING' | 'SENT' | 'FAILED,DEAD_LETTER' | 'CANCELLED';

function toLatinDigits(input: string): string {
  return toEnglishDigits(input);
}

function formatWaMePhone(phone: string): string {
  let clean = toLatinDigits(phone).replace(/[^0-9]/g, '');
  if (!clean) return '';
  if (clean.startsWith('00')) {
    clean = clean.slice(2);
  }
  if (clean.startsWith('07') && clean.length === 11) {
    clean = '964' + clean.slice(1);
  } else if (clean.startsWith('7') && clean.length === 10) {
    clean = '964' + clean;
  }
  return clean;
}

export function translateOutboxErrorToArabic(rawError: string | null | undefined): string {
  if (!rawError || !rawError.trim()) return '—';
  const trimmed = rawError.trim();
  const lower = trimmed.toLowerCase();

  // Preserve clear Arabic error messages already emitted by the backend
  if (/[\u0600-\u06FF]/.test(trimmed)) {
    return trimmed;
  }

  if (lower.includes('440') || lower.includes('conflict')) {
    return 'تعارض في جلسة واتساب ويب (440) — يرجى إغلاق الجلسة الأخرى أو استخدام المشاركة المباشرة.';
  }
  if (
    lower.includes('not connected') ||
    lower.includes('connection closed') ||
    lower.includes('socket') ||
    lower.includes('disconnected')
  ) {
    return 'جلسة واتساب ويب غير متصلة حالياً — اربط الحساب أو استخدم «مشاركة مباشرة».';
  }
  if (lower.includes('timed out') || lower.includes('timeout') || lower.includes('etimedout')) {
    return 'انتهت مهلة الاتصال بخوادم واتساب — أعد المحاولة بعد التحقق من الإنترنت.';
  }
  if (
    lower.includes('bad-request') ||
    lower.includes('not-acceptable') ||
    lower.includes('item-not-found')
  ) {
    return 'رفض خادم واتساب طلب الإرسال مؤقتاً (bad-request) رغم أن الرقم قد يكون صحيحاً — جرّب «إعادة إرسال» أو «مشاركة مباشرة» أو أعد ربط الباركود من الأعلى.';
  }
  if (
    lower.includes('not on whatsapp') ||
    lower.includes('unregistered') ||
    lower.includes('invalid phone') ||
    lower.includes('invalid jid') ||
    lower.includes('not-authorized') ||
    lower.includes('jid')
  ) {
    return 'رقم الهاتف غير صالح أو غير مسجل في واتساب — استخدم «تعديل الرقم وإرسال».';
  }
  if (
    lower.includes('enotfound') ||
    lower.includes('econnrefused') ||
    lower.includes('econnreset') ||
    lower.includes('network')
  ) {
    return 'تعذر الوصول إلى الإنترنت أو خوادم واتساب مؤقتاً.';
  }
  if (lower.includes('malformed') || lower.includes('zero media')) {
    return 'بيانات مهمة الإرسال غير مكتملة؛ يرجى إعادة الإرسال من صفحة المريض.';
  }
  if (lower.includes('exceeded max retry') || lower.includes('stale processing')) {
    return 'تجاوزت المهمة الحد الأقصى لمحاولات الإرسال التلقائي.';
  }

  return `تعذر الإرسال: ${trimmed}`;
}

function formatDateTimeAr(iso: string): string {
  try {
    const formatted = formatEnglishDateTime(iso, {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    return formatted === '-' ? '' : formatted;
  } catch {
    return '';
  }
}

export default function WhatsAppOutboxPanel({ waConnected = false }: WhatsAppOutboxPanelProps) {
  const toast = useToast();
  const [jobs, setJobs] = useState<OutboxJobItem[]>([]);
  const [counts, setCounts] = useState<OutboxCounts>({
    pending: 0,
    processing: 0,
    sent: 0,
    failed: 0,
    deadLetter: 0,
    cancelled: 0,
    total: 0,
  });
  const [total, setTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState<FilterKey>('ALL');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const [editPhoneValue, setEditPhoneValue] = useState('');

  const fetchOutbox = useCallback(
    async (silent = false) => {
      if (!silent) {
        setRefreshing(true);
      }
      try {
        const params = new URLSearchParams();
        if (statusFilter !== 'ALL') {
          params.set('status', statusFilter);
        }
        params.set('limit', '50');
        params.set('offset', '0');

        const res = await fetch(`/api/whatsapp/outbox?${params.toString()}`, {
          cache: 'no-store',
          credentials: 'same-origin',
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data?.message || 'تعذر تحميل صندوق صادر واتساب.');
        }

        setJobs(Array.isArray(data?.jobs) ? data.jobs : []);
        if (data?.counts) {
          setCounts({
            pending: Number(data.counts.pending || 0),
            processing: Number(data.counts.processing || 0),
            sent: Number(data.counts.sent || 0),
            failed: Number(data.counts.failed || 0),
            deadLetter: Number(data.counts.deadLetter || 0),
            cancelled: Number(data.counts.cancelled || 0),
            total: Number(data.counts.total || 0),
          });
        }
        setTotal(Number(data?.total ?? 0));
        setLoadError(null);
      } catch (err: any) {
        setLoadError(err?.message || 'تعذر جلب بيانات صندوق الصادر.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [statusFilter]
  );

  useEffect(() => {
    fetchOutbox(false);
  }, [fetchOutbox]);

  // Light background refresh ONLY when there are active in-flight/queued jobs
  useEffect(() => {
    const activeCount = counts.pending + counts.processing;
    if (activeCount <= 0) return;
    const timer = setInterval(() => {
      fetchOutbox(true);
    }, 10000);
    return () => clearInterval(timer);
  }, [counts.pending, counts.processing, fetchOutbox]);

  const handleRetryJob = async (jobId: string, overridePhone?: string) => {
    setBusyJobId(jobId);
    try {
      const payload: { phone?: string } = {};
      if (overridePhone !== undefined) {
        const cleanInput = toLatinDigits(overridePhone).trim();
        const digitsOnly = cleanInput.replace(/[^0-9]/g, '');
        if (!digitsOnly || digitsOnly.length < 8 || digitsOnly.length > 15) {
          toast.warning('يرجى إدخال رقم هاتف صحيح (من 8 إلى 15 رقماً).');
          setBusyJobId(null);
          return;
        }
        payload.phone = cleanInput;
      }

      const res = await fetch(`/api/whatsapp/outbox/${encodeURIComponent(jobId)}/retry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        throw new Error(data?.message || 'تعذر جدولة إعادة الإرسال.');
      }

      toast.success(
        data?.message ||
          (overridePhone ? 'تم تحديث الرقم وجدولة إعادة الإرسال فوراً ✓' : 'تمت جدولة إعادة الإرسال فوراً ✓')
      );
      setEditingJobId(null);
      setEditPhoneValue('');
      await fetchOutbox(true);
    } catch (err: any) {
      toast.error(err?.message || 'تعذر إعادة إرسال المهمة.');
    } finally {
      setBusyJobId(null);
    }
  };

  const handleCancelJob = async (jobId: string) => {
    setBusyJobId(jobId);
    try {
      const res = await fetch(`/api/whatsapp/outbox/${encodeURIComponent(jobId)}/retry`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        throw new Error(data?.message || 'تعذر إلغاء المهمة.');
      }
      toast.info(data?.message || 'تم إلغاء المهمة وحذف ملفاتها المؤقتة.');
      if (editingJobId === jobId) {
        setEditingJobId(null);
        setEditPhoneValue('');
      }
      await fetchOutbox(true);
    } catch (err: any) {
      toast.error(err?.message || 'تعذر إلغاء المهمة.');
    } finally {
      setBusyJobId(null);
    }
  };

  const handleDirectShareJob = async (job: OutboxJobItem) => {
    if (!job.sampleId) return;
    setBusyJobId(job.id);
    try {
      toast.info('جاري تجهيز صور التقرير وفتح واتساب سطح المكتب...');
      const caption =
        job.captionPreview ||
        `تقرير التحاليل الطبية - ${job.patientName || 'المريض'}${job.sampleNumber != null ? ` (#${job.sampleNumber})` : ''}`;
      const isDoctorJob = job.recipientRole === 'DOCTOR';
      const res = await shareReportToWhatsApp({
        sampleId: job.sampleId,
        phone: job.phone,
        caption,
        bypassWhatsAppWeb: true,
        ...(isDoctorJob
          ? {
              recipientRole: 'DOCTOR' as const,
              doctorName: job.doctorName || undefined,
              markDelivered: false,
            }
          : {}),
      });
      if (res.ok) {
        toast.success(res.message);
      } else {
        toast.error(res.message || 'تعذر فتح المشاركة المباشرة مع صور التقرير.');
      }
    } catch (err: any) {
      toast.error(err?.message || 'تعذر فتح المشاركة المباشرة عبر واتساب.');
    } finally {
      setBusyJobId(null);
    }
  };

  const inProgressCount = counts.pending + counts.processing;
  const failedOrStoppedCount = counts.failed + counts.deadLetter;

  const kpiCards: Array<{
    key: FilterKey;
    label: string;
    value: number;
    color: string;
    bg: string;
    border: string;
    icon: LucideIcon;
  }> = [
    {
      key: 'PENDING,PROCESSING',
      label: 'قيد الإرسال',
      value: inProgressCount,
      color: '#b45309',
      bg: 'rgba(217, 119, 6, 0.1)',
      border: 'rgba(217, 119, 6, 0.35)',
      icon: Clock,
    },
    {
      key: 'SENT',
      label: 'تم الإرسال',
      value: counts.sent,
      color: '#15803d',
      bg: 'rgba(22, 163, 74, 0.1)',
      border: 'rgba(22, 163, 74, 0.35)',
      icon: CheckCircle2,
    },
    {
      key: 'FAILED,DEAD_LETTER',
      label: 'فشل / متوقف',
      value: failedOrStoppedCount,
      color: '#dc2626',
      bg: 'rgba(220, 38, 38, 0.1)',
      border: 'rgba(220, 38, 38, 0.35)',
      icon: AlertTriangle,
    },
    {
      key: 'ALL',
      label: 'الإجمالي',
      value: counts.total,
      color: '#0f766e',
      bg: 'rgba(15, 118, 110, 0.1)',
      border: 'rgba(15, 118, 110, 0.35)',
      icon: Inbox,
    },
  ];

  const renderStatusBadge = (status: OutboxJobStatus) => {
    switch (status) {
      case 'SENT':
        return (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '3px 9px',
              borderRadius: '999px',
              backgroundColor: '#dcfce7',
              color: '#15803d',
              fontSize: '11.5px',
              fontWeight: 800,
              whiteSpace: 'nowrap',
            }}
          >
            <CheckCircle2 size={12} />
            <span>تم الإرسال</span>
          </span>
        );
      case 'PROCESSING':
        return (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '3px 9px',
              borderRadius: '999px',
              backgroundColor: '#dbeafe',
              color: '#1d4ed8',
              fontSize: '11.5px',
              fontWeight: 800,
              whiteSpace: 'nowrap',
            }}
          >
            <RefreshCw size={12} className="animate-spin" />
            <span>جاري الإرسال</span>
          </span>
        );
      case 'PENDING':
        return (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '3px 9px',
              borderRadius: '999px',
              backgroundColor: '#fef3c7',
              color: '#b45309',
              fontSize: '11.5px',
              fontWeight: 800,
              whiteSpace: 'nowrap',
            }}
          >
            <Clock size={12} />
            <span>قيد الانتظار</span>
          </span>
        );
      case 'FAILED':
      case 'DEAD_LETTER':
        return (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '3px 9px',
              borderRadius: '999px',
              backgroundColor: '#fee2e2',
              color: '#dc2626',
              fontSize: '11.5px',
              fontWeight: 800,
              whiteSpace: 'nowrap',
            }}
          >
            <XCircle size={12} />
            <span>{status === 'DEAD_LETTER' ? 'متوقف (فشل نهائي)' : 'فشل مؤقت'}</span>
          </span>
        );
      case 'CANCELLED':
        return (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '3px 9px',
              borderRadius: '999px',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-muted)',
              fontSize: '11.5px',
              fontWeight: 800,
              whiteSpace: 'nowrap',
            }}
          >
            <X size={12} />
            <span>ملغي</span>
          </span>
        );
      default:
        return null;
    }
  };

  return (
    <section
      dir="rtl"
      aria-label="مراقب صندوق صادر واتساب"
      style={{
        backgroundColor: 'var(--bg-card)',
        border: '1px solid var(--border-color)',
        borderRadius: '16px',
        padding: '20px',
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
        boxShadow: 'var(--shadow-card)',
      }}
    >
      {/* Header Row */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
        }}
      >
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
              flexShrink: 0,
            }}
          >
            <Inbox size={20} />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900, color: 'var(--text-main)' }}>
              مراقب صندوق صادر واتساب (WhatsApp Outbox)
            </h3>
            <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600, marginTop: '2px' }}>
              متابعة التقارير المرسلة أو المتعثرة، إعادة الإرسال بنقرة واحدة، أو تصحيح رقم الهاتف وإعادة الإرسال فوراً
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <select
            aria-label="تصفية حالة صندوق الصادر"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as FilterKey)}
            style={{
              height: '34px',
              padding: '0 10px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-main)',
              fontSize: '12.5px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <option value="ALL">كل الحالات ({counts.total})</option>
            <option value="PENDING,PROCESSING">قيد الإرسال ({inProgressCount})</option>
            <option value="SENT">تم الإرسال ({counts.sent})</option>
            <option value="FAILED,DEAD_LETTER">فشل / متوقف ({failedOrStoppedCount})</option>
            <option value="CANCELLED">ملغي ({counts.cancelled})</option>
          </select>

          <button
            type="button"
            onClick={() => fetchOutbox(false)}
            disabled={refreshing}
            style={{
              height: '34px',
              padding: '0 12px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-main)',
              fontSize: '12.5px',
              fontWeight: 800,
              cursor: refreshing ? 'wait' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
            <span>{refreshing ? 'جاري التحديث...' : 'تحديث'}</span>
          </button>
        </div>
      </div>

      {/* 4 Summary KPI Pills */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: '10px',
        }}
      >
        {kpiCards.map((kpi) => {
          const Icon = kpi.icon;
          const isSelected = statusFilter === kpi.key;
          return (
            <button
              key={kpi.key}
              type="button"
              onClick={() => setStatusFilter(kpi.key)}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '11px 14px',
                borderRadius: '11px',
                backgroundColor: kpi.bg,
                border: isSelected ? `2px solid ${kpi.color}` : `1px solid ${kpi.border}`,
                cursor: 'pointer',
                textAlign: 'right',
                transition: 'border-color 0.15s ease',
              }}
            >
              <div>
                <div style={{ fontSize: '12px', fontWeight: 800, color: kpi.color }}>{kpi.label}</div>
                <div
                  style={{
                    fontSize: '20px',
                    fontWeight: 900,
                    color: 'var(--text-main)',
                    marginTop: '2px',
                    lineHeight: 1.1,
                  }}
                >
                  {kpi.value}
                </div>
              </div>
              <Icon size={20} color={kpi.color} />
            </button>
          );
        })}
      </div>

      {/* Offline Fallback Notice */}
      {!waConnected && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: '10px',
            backgroundColor: 'rgba(217, 119, 6, 0.08)',
            border: '1px solid rgba(217, 119, 6, 0.35)',
            color: '#92400e',
            fontSize: '12.5px',
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            lineHeight: 1.5,
          }}
        >
          <AlertTriangle size={16} color="#d97706" style={{ flexShrink: 0 }} />
          <span>
            جلسة واتساب ويب غير متصلة حالياً؛ ستبقى المهام الجديدة بالانتظار حتى إعادة الربط، ويمكنك استخدام زر{' '}
            <b>«مشاركة مباشرة»</b> لفتح محادثة المريض في واتساب مع إرفاق صور التقرير الطبي فوراً.
          </span>
        </div>
      )}

      {/* Error State */}
      {loadError && (
        <div
          style={{
            padding: '12px 14px',
            borderRadius: '10px',
            backgroundColor: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#b91c1c',
            fontSize: '12.5px',
            fontWeight: 700,
          }}
        >
          {loadError}
        </div>
      )}

      {/* Jobs Table */}
      <div
        style={{
          border: '1px solid var(--border-color)',
          borderRadius: '12px',
          overflowX: 'auto',
        }}
      >
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
          <thead>
            <tr
              style={{
                backgroundColor: 'var(--bg-input)',
                borderBottom: '1px solid var(--border-color)',
                color: 'var(--text-muted)',
                fontSize: '11.5px',
              }}
            >
              <th style={{ textAlign: 'right', padding: '10px 12px', fontWeight: 800 }}>المستلم والعينة</th>
              <th style={{ textAlign: 'right', padding: '10px 12px', fontWeight: 800 }}>رقم الهاتف</th>
              <th style={{ textAlign: 'center', padding: '10px 10px', fontWeight: 800 }}>الحالة</th>
              <th style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 800 }}>المحاولات</th>
              <th style={{ textAlign: 'right', padding: '10px 12px', fontWeight: 800 }}>سبب الخطأ / التفاصيل</th>
              <th style={{ textAlign: 'center', padding: '10px 12px', fontWeight: 800 }}>الإجراءات</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} style={{ padding: '28px', textAlign: 'center', color: 'var(--text-muted)', fontWeight: 700 }}>
                  جاري تحميل سجل صندوق الصادر...
                </td>
              </tr>
            ) : jobs.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ padding: '28px', textAlign: 'center', color: 'var(--text-muted)', fontWeight: 700 }}>
                  لا توجد مهام إرسال في صندوق الصادر ضمن هذه التصفية حالياً.
                </td>
              </tr>
            ) : (
              jobs.map((job) => {
                const isBusy = busyJobId === job.id;
                const isEditingPhone = editingJobId === job.id;
                const canRetry = job.status === 'FAILED' || job.status === 'DEAD_LETTER';
                const canCancel =
                  job.status === 'PENDING' || job.status === 'FAILED' || job.status === 'DEAD_LETTER';
                const waDigits = formatWaMePhone(job.phone);
                const waFallbackHref = waDigits
                  ? `https://wa.me/${waDigits}${
                      job.captionPreview ? `?text=${encodeURIComponent(job.captionPreview)}` : ''
                    }`
                  : null;
                const showDirectShare =
                  Boolean(waFallbackHref) && (!waConnected || canRetry || job.status === 'PENDING');
                const translatedErr = translateOutboxErrorToArabic(job.lastError);

                return (
                  <tr
                    key={job.id}
                    style={{
                      borderBottom: '1px solid var(--border-subtle)',
                      backgroundColor:
                        job.status === 'DEAD_LETTER' || job.status === 'FAILED'
                          ? 'rgba(220, 38, 38, 0.03)'
                          : 'transparent',
                    }}
                  >
                    {/* Recipient (Patient or Referring Doctor) & Sample Info */}
                    <td style={{ padding: '10px 12px', verticalAlign: 'middle' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        {job.recipientRole === 'DOCTOR' ? (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px',
                              padding: '1.5px 7px',
                              borderRadius: '999px',
                              backgroundColor: 'rgba(2, 132, 199, 0.14)',
                              color: '#0284c7',
                              fontSize: '10.5px',
                              fontWeight: 900,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            <Stethoscope size={11} />
                            <span>طبيب محيل</span>
                          </span>
                        ) : job.channel === 'WHATSAPP_RESULT' ? (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px',
                              padding: '1.5px 7px',
                              borderRadius: '999px',
                              backgroundColor: 'rgba(22, 163, 74, 0.12)',
                              color: '#15803d',
                              fontSize: '10.5px',
                              fontWeight: 800,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            <User size={11} />
                            <span>مريض</span>
                          </span>
                        ) : null}
                        <span style={{ fontWeight: 800, color: 'var(--text-main)', fontSize: '13px' }}>
                          {job.recipientRole === 'DOCTOR'
                            ? formatReferringDoctorLabel(job.doctorName)
                            : job.patientName || 'مريض غير محدد'}
                        </span>
                      </div>
                      {job.recipientRole === 'DOCTOR' && job.patientName && (
                        <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 700, marginTop: '2px' }}>
                          المريض: {job.patientName}
                        </div>
                      )}
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          flexWrap: 'wrap',
                          marginTop: '3px',
                          fontSize: '11px',
                          color: 'var(--text-muted)',
                          fontWeight: 700,
                        }}
                      >
                        {job.sampleNumber != null && (
                          <span
                            style={{
                              padding: '1px 6px',
                              borderRadius: '5px',
                              backgroundColor: 'rgba(15, 118, 110, 0.1)',
                              color: '#0f766e',
                              fontWeight: 800,
                            }}
                          >
                            عينة #{job.sampleNumber}
                          </span>
                        )}
                        {job.hasMedia && (
                          <span>
                            {job.mediaCount > 1 ? `📎 ${job.mediaCount} مرفقات` : '📎 مرفق تقرير'}
                          </span>
                        )}
                        <span>• {formatDateTimeAr(job.createdAt)}</span>
                      </div>
                    </td>

                    {/* Phone Number / Inline Phone Editor */}
                    <td style={{ padding: '10px 12px', verticalAlign: 'middle', minWidth: '175px' }}>
                      {isEditingPhone ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <input
                            type="tel"
                            dir="ltr"
                            value={editPhoneValue}
                            onChange={(e) => setEditPhoneValue(e.target.value)}
                            placeholder="0770xxxxxxx"
                            aria-label="تعديل رقم الهاتف"
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleRetryJob(job.id, editPhoneValue);
                              } else if (e.key === 'Escape') {
                                setEditingJobId(null);
                                setEditPhoneValue('');
                              }
                            }}
                            style={{
                              width: '132px',
                              height: '30px',
                              padding: '0 8px',
                              borderRadius: '6px',
                              border: '1.5px solid #0284c7',
                              backgroundColor: 'var(--bg-card)',
                              color: 'var(--text-main)',
                              fontSize: '12px',
                              fontWeight: 800,
                            }}
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRetryJob(job.id, editPhoneValue)}
                            title="حفظ الرقم وإعادة الإرسال فوراً"
                            style={{
                              height: '30px',
                              padding: '0 8px',
                              borderRadius: '6px',
                              border: 'none',
                              backgroundColor: '#16a34a',
                              color: '#ffffff',
                              fontSize: '11.5px',
                              fontWeight: 800,
                              cursor: isBusy ? 'wait' : 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px',
                            }}
                          >
                            <Check size={13} />
                            <span>إرسال</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingJobId(null);
                              setEditPhoneValue('');
                            }}
                            title="إلغاء التعديل"
                            style={{
                              height: '30px',
                              padding: '0 6px',
                              borderRadius: '6px',
                              border: '1px solid var(--border-color)',
                              backgroundColor: 'var(--bg-input)',
                              color: 'var(--text-muted)',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                            }}
                          >
                            <X size={13} />
                          </button>
                        </div>
                      ) : (
                        <span
                          dir="ltr"
                          style={{
                            unicodeBidi: 'isolate',
                            fontWeight: 800,
                            color: 'var(--text-main)',
                            fontFamily: 'monospace',
                            fontSize: '12.5px',
                          }}
                        >
                          {job.phone || '—'}
                        </span>
                      )}
                    </td>

                    {/* Status Badge */}
                    <td style={{ padding: '10px 10px', textAlign: 'center', verticalAlign: 'middle' }}>
                      {renderStatusBadge(job.status)}
                    </td>

                    {/* Attempts Counter (e.g. 2/5) */}
                    <td
                      style={{
                        padding: '10px 8px',
                        textAlign: 'center',
                        verticalAlign: 'middle',
                        fontWeight: 800,
                        color:
                          job.attempts >= job.maxAttempts && job.status !== 'SENT'
                            ? '#dc2626'
                            : 'var(--text-main)',
                      }}
                    >
                      <span dir="ltr" style={{ unicodeBidi: 'isolate' }}>
                        {job.attempts}/{job.maxAttempts}
                      </span>
                    </td>

                    {/* Error Reason */}
                    <td
                      style={{
                        padding: '10px 12px',
                        verticalAlign: 'middle',
                        maxWidth: '280px',
                        fontSize: '11.5px',
                        lineHeight: 1.45,
                        color:
                          job.lastError && job.status !== 'SENT'
                            ? '#b91c1c'
                            : 'var(--text-muted)',
                        fontWeight: job.lastError && job.status !== 'SENT' ? 700 : 600,
                      }}
                      title={job.lastError || undefined}
                    >
                      {job.status === 'SENT' ? 'تم التسليم بنجاح ✓' : translatedErr}
                    </td>

                    {/* Action Buttons */}
                    <td style={{ padding: '10px 12px', verticalAlign: 'middle', textAlign: 'center' }}>
                      <div
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '6px',
                          flexWrap: 'wrap',
                        }}
                      >
                        {canRetry && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleRetryJob(job.id)}
                              style={{
                                padding: '5px 10px',
                                borderRadius: '7px',
                                border: 'none',
                                backgroundColor: '#16a34a',
                                color: '#ffffff',
                                fontSize: '11.5px',
                                fontWeight: 800,
                                cursor: isBusy ? 'wait' : 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              <Send size={12} />
                              <span>إعادة إرسال</span>
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setEditingJobId(job.id);
                                setEditPhoneValue(job.phone || '');
                              }}
                              style={{
                                padding: '5px 10px',
                                borderRadius: '7px',
                                border: '1px solid #0284c7',
                                backgroundColor: 'rgba(2, 132, 199, 0.08)',
                                color: '#0284c7',
                                fontSize: '11.5px',
                                fontWeight: 800,
                                cursor: isBusy ? 'wait' : 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              <Phone size={12} />
                              <span>تعديل الرقم وإرسال</span>
                            </button>
                          </>
                        )}

                        {showDirectShare && job.sampleId ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDirectShareJob(job)}
                            style={{
                              padding: '5px 10px',
                              borderRadius: '7px',
                              border: !waConnected ? '1px solid #16a34a' : '1px solid var(--border-color)',
                              backgroundColor: !waConnected ? '#f0fdf4' : 'var(--bg-input)',
                              color: !waConnected ? '#15803d' : 'var(--text-main)',
                              fontSize: '11.5px',
                              fontWeight: 800,
                              cursor: isBusy ? 'wait' : 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              whiteSpace: 'nowrap',
                            }}
                            title={
                              job.recipientRole === 'DOCTOR'
                                ? 'فتح محادثة الطبيب المحيل في واتساب سطح المكتب مع إرفاق صور التقرير'
                                : 'فتح محادثة المريض في واتساب سطح المكتب مع إرفاق صور التقرير'
                            }
                          >
                            <ExternalLink size={12} />
                            <span>مشاركة مباشرة</span>
                          </button>
                        ) : showDirectShare && waFallbackHref ? (
                          <a
                            href={waFallbackHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{
                              padding: '5px 10px',
                              borderRadius: '7px',
                              border: !waConnected ? '1px solid #16a34a' : '1px solid var(--border-color)',
                              backgroundColor: !waConnected ? '#f0fdf4' : 'var(--bg-input)',
                              color: !waConnected ? '#15803d' : 'var(--text-main)',
                              fontSize: '11.5px',
                              fontWeight: 800,
                              textDecoration: 'none',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            <ExternalLink size={12} />
                            <span>مشاركة مباشرة</span>
                          </a>
                        ) : null}

                        {canCancel && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleCancelJob(job.id)}
                            title="إلغاء المهمة وحذف الملفات المؤقتة"
                            style={{
                              padding: '5px 7px',
                              borderRadius: '7px',
                              border: '1px solid rgba(220, 38, 38, 0.3)',
                              backgroundColor: 'rgba(220, 38, 38, 0.06)',
                              color: '#dc2626',
                              cursor: isBusy ? 'wait' : 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {total > jobs.length && (
        <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', textAlign: 'left', fontWeight: 700 }}>
          عرض أحدث {jobs.length} من أصل {total} مهمة
        </div>
      )}
    </section>
  );
}
