'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  ClipboardCheck,
  X,
  CheckCircle2,
  Send,
  ExternalLink,
  RefreshCw,
  Loader2,
  AlertTriangle,
} from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { useLab } from '../../../components/LabContext';
import { useToast } from '../../../components/Toast';
import {
  resolveSupervisorContacts,
  shareSampleDirectToSupervisor,
  updateSampleReviewAction,
} from '../lib/supervisorShareHelpers';
import type { SupervisorReviewQueueItemDto } from '../model/types';

function formatShortTime(ts?: number): string {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return '';
  }
}

export default function SupervisorReviewInboxHub() {
  const router = useRouter();
  const pathname = usePathname();
  const { labProfile } = useLab();
  const toast = useToast();

  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<SupervisorReviewQueueItemDto[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [filter, setFilter] = useState<'PENDING' | 'ALL' | 'REVIEWED'>('PENDING');
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [noteBySample, setNoteBySample] = useState<Record<string, string>>({});

  const fetchReviews = useCallback(async (silent = true) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiRequest('/samples/reviews?status=ALL&limit=60', 'GET', undefined, {
        forceRevalidate: true,
      });
      if (res && Array.isArray(res.items)) {
        setItems(res.items);
        setPendingCount(Number(res.pendingCount || 0));
      }
    } catch {
      // ignore transient errors
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const initTimer = setTimeout(() => {
      void fetchReviews(true);
    }, 2200);
    const onReviewEvent = () => {
      void fetchReviews(true);
    };
    window.addEventListener('labryo:review', onReviewEvent);
    window.addEventListener('labryo:sync-reconnect', onReviewEvent);
    return () => {
      clearTimeout(initTimer);
      window.removeEventListener('labryo:review', onReviewEvent);
      window.removeEventListener('labryo:sync-reconnect', onReviewEvent);
    };
  }, [fetchReviews]);

  const filteredItems = useMemo(() => {
    if (filter === 'PENDING') {
      return items.filter((i) => i.status === 'REQUESTED' || i.status === 'SHARED_WHATSAPP');
    }
    if (filter === 'REVIEWED') {
      return items.filter((i) => i.status === 'REVIEWED');
    }
    return items;
  }, [items, filter]);

  const openSample = useCallback(
    (sampleId: string) => {
      setOpen(false);
      try {
        if (pathname === '/') {
          window.dispatchEvent(
            new CustomEvent('labryo:open-sample-in-workspace', {
              detail: { sampleId },
            })
          );
        } else {
          sessionStorage.setItem('labryo_return_sample_id', sampleId);
          router.push('/');
        }
      } catch {}
    },
    [pathname, router]
  );

  const handleMarkReviewed = async (item: SupervisorReviewQueueItemDto) => {
    setBusyId(item.sampleId);
    try {
      const note = (noteBySample[item.sampleId] || '').trim();
      await updateSampleReviewAction(item.sampleId, {
        action: 'MARK_REVIEWED',
        supervisorNote: note || undefined,
      });
      toast.success(`تم تسجيل إتمام مراجعة العينة #${item.sampleNumber || ''} ✓`);
      await fetchReviews(true);
    } catch (err: any) {
      toast.error(err?.message || 'تعذر تسجيل المراجعة');
    } finally {
      setBusyId(null);
    }
  };

  const handleDirectShareToSupervisor = async (item: SupervisorReviewQueueItemDto) => {
    const contacts = resolveSupervisorContacts(labProfile);
    const preferred = contacts.find((c) => Boolean(c.phone));
    const targetPhone = item.supervisorPhone || preferred?.phone || '';
    if (!targetPhone) {
      toast.warning('يرجى إضافة رقم واتساب المشرف من إعدادات تصميم الفورمة أو نافذة مراجعة العينة أولاً');
      return;
    }
    setBusyId(item.sampleId);
    try {
      const { shareResult } = await shareSampleDirectToSupervisor({
        sampleId: item.sampleId,
        sampleNumber: item.sampleNumber,
        supervisorName: item.supervisorName || preferred?.name,
        supervisorPhone: targetPhone,
        labName: labProfile?.labName,
        patientName: item.patient?.name,
        abnormalTests: item.abnormalTests,
        hasCritical: item.hasCritical,
        technicianNote: item.technicianNote,
        paperSize: (labProfile?.paperSize as 'A4' | 'A5') || 'A4',
      });
      if (shareResult.ok) {
        toast.success(`تمت مشاركة العينة #${item.sampleNumber || ''} مباشرةً لواتساب المشرف`);
        await fetchReviews(true);
      } else {
        toast.error(shareResult.message);
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div style={{ position: 'relative' }}>
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void fetchReviews(false);
        }}
        title="قائمة مراجعة المشرف للنتائج (مرنة بدون قفل التسليم)"
        aria-label="قائمة مراجعة المشرف"
        style={{
          width: '40px',
          height: '40px',
          borderRadius: '12px',
          border: `1px solid ${pendingCount > 0 ? '#d97706' : 'var(--border-color)'}`,
          backgroundColor: open ? '#d97706' : 'var(--bg-card)',
          color: open ? '#ffffff' : pendingCount > 0 ? '#d97706' : 'var(--text-main)',
          boxShadow: '0 6px 18px rgba(15, 23, 42, 0.2)',
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative',
        }}
      >
        <ClipboardCheck size={18} />
        {pendingCount > 0 && (
          <span
            style={{
              position: 'absolute',
              top: '-5px',
              right: '-5px',
              minWidth: '18px',
              height: '18px',
              padding: '0 4px',
              borderRadius: '999px',
              backgroundColor: '#d97706',
              color: '#ffffff',
              fontSize: '10px',
              fontWeight: 900,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontFamily: 'monospace',
              boxShadow: '0 2px 6px rgba(217,119,6,0.5)',
            }}
          >
            {pendingCount > 99 ? '99+' : pendingCount}
          </span>
        )}
      </button>

      {open && (
        <div
          dir="rtl"
          style={{
            position: 'fixed',
            bottom: '122px',
            left: '14px',
            width: '400px',
            maxWidth: 'calc(100vw - 28px)',
            maxHeight: '76vh',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '14px',
            boxShadow: '0 22px 54px rgba(0, 0, 0, 0.38)',
            zIndex: 9330,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          {/* Header */}
          <div
            style={{
              padding: '10px 13px',
              borderBottom: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-card-subtle)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <ClipboardCheck size={17} color="#d97706" />
              <div>
                <div style={{ fontSize: '13px', fontWeight: 900, color: 'var(--text-main)' }}>
                  مراجعات المشرف ({pendingCount} بانتظار المراجعة)
                </div>
                <div style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                  مراجعة استشارية مرنة — التسليم متاح دائماً بلا قفل
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
              <button
                type="button"
                onClick={() => void fetchReviews(false)}
                title="تحديث القائمة"
                style={{
                  width: '28px',
                  height: '28px',
                  borderRadius: '7px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
              >
                <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="إغلاق"
                style={{
                  width: '28px',
                  height: '28px',
                  borderRadius: '7px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-muted)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {/* Filter Tabs */}
          <div
            style={{
              padding: '7px 10px',
              borderBottom: '1px solid var(--border-color)',
              display: 'flex',
              gap: '6px',
            }}
          >
            {[
              { id: 'PENDING' as const, label: `بانتظار المراجعة (${pendingCount})` },
              { id: 'REVIEWED' as const, label: 'تمت المراجعة' },
              { id: 'ALL' as const, label: 'الكل' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                style={{
                  padding: '4px 10px',
                  borderRadius: '999px',
                  border: `1px solid ${filter === tab.id ? '#d97706' : 'var(--border-color)'}`,
                  backgroundColor: filter === tab.id ? 'rgba(217, 119, 6, 0.14)' : 'var(--bg-input)',
                  color: filter === tab.id ? '#b45309' : 'var(--text-muted)',
                  fontSize: '11px',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* List */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '9px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {loading && items.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '26px', color: 'var(--text-muted)', fontSize: '12px' }}>
                <Loader2 size={18} className="animate-spin" style={{ margin: '0 auto 5px' }} />
                <span>جارٍ التحميل...</span>
              </div>
            ) : filteredItems.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '28px 14px', color: 'var(--text-muted)', fontSize: '12px', lineHeight: 1.6 }}>
                لا توجد عينات في هذا القسم حالياً. يمكنك إرسال أي نتيجة للمراجعة من زر <strong>«مراجعة المشرف»</strong> في الشاشة الرئيسية.
              </div>
            ) : (
              filteredItems.map((item) => {
                const isBusy = busyId === item.sampleId;
                return (
                  <div
                    key={item.sampleId}
                    style={{
                      padding: '10px',
                      borderRadius: '10px',
                      border: `1px solid ${item.hasCritical ? 'rgba(220, 38, 38, 0.45)' : 'var(--border-color)'}`,
                      backgroundColor: 'var(--bg-input)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '6px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                        <span style={{ fontSize: '12.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                          #{item.sampleNumber} — {item.patient?.name || 'مريض'}
                        </span>
                        {item.hasCritical && (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px',
                              padding: '1px 6px',
                              borderRadius: '999px',
                              backgroundColor: 'rgba(220,38,38,0.14)',
                              color: '#dc2626',
                              fontSize: '10px',
                              fontWeight: 900,
                            }}
                          >
                            <AlertTriangle size={10} />
                            <span>حرج</span>
                          </span>
                        )}
                      </div>
                      <span style={{ fontSize: '10px', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                        {formatShortTime(item.updatedAt)}
                      </span>
                    </div>

                    {Array.isArray(item.abnormalTests) && item.abnormalTests.length > 0 && (
                      <div style={{ fontSize: '11px', color: '#dc2626', fontWeight: 700 }}>
                        فحوصات غير طبيعية: {item.abnormalTests.slice(0, 8).join('، ')}
                      </div>
                    )}

                    {item.technicianNote && (
                      <div style={{ fontSize: '11.5px', color: 'var(--text-main)', backgroundColor: 'var(--bg-card)', padding: '5px 8px', borderRadius: '7px' }}>
                        <strong>ملاحظة الفني:</strong> {item.technicianNote}
                      </div>
                    )}

                    {item.supervisorNote && (
                      <div style={{ fontSize: '11.5px', color: '#047857', backgroundColor: 'rgba(5,150,105,0.1)', padding: '5px 8px', borderRadius: '7px' }}>
                        <strong>رأي المشرف:</strong> {item.supervisorNote}
                      </div>
                    )}

                    {item.status !== 'REVIEWED' && (
                      <input
                        type="text"
                        value={noteBySample[item.sampleId] || ''}
                        onChange={(e) =>
                          setNoteBySample((prev) => ({ ...prev, [item.sampleId]: e.target.value }))
                        }
                        placeholder="أضف ملاحظة للموظف (اختياري)..."
                        style={{
                          height: '30px',
                          padding: '0 8px',
                          borderRadius: '7px',
                          border: '1px solid var(--border-color)',
                          backgroundColor: 'var(--bg-card)',
                          color: 'var(--text-main)',
                          fontSize: '11.5px',
                        }}
                      />
                    )}

                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => openSample(item.sampleId)}
                        style={{
                          height: '28px',
                          padding: '0 9px',
                          borderRadius: '7px',
                          border: '1px solid var(--border-color)',
                          backgroundColor: 'var(--bg-card)',
                          color: 'var(--text-main)',
                          fontSize: '11px',
                          fontWeight: 800,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        <ExternalLink size={11} />
                        <span>فتح العينة</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDirectShareToSupervisor(item)}
                        style={{
                          height: '28px',
                          padding: '0 9px',
                          borderRadius: '7px',
                          border: '1px solid rgba(22,163,74,0.4)',
                          backgroundColor: 'rgba(22,163,74,0.12)',
                          color: '#15803d',
                          fontSize: '11px',
                          fontWeight: 800,
                          cursor: isBusy ? 'wait' : 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        <Send size={11} />
                        <span>واتساب المشرف</span>
                      </button>

                      {item.status !== 'REVIEWED' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleMarkReviewed(item)}
                          style={{
                            height: '28px',
                            padding: '0 10px',
                            borderRadius: '7px',
                            border: 'none',
                            backgroundColor: '#0f766e',
                            color: '#ffffff',
                            fontSize: '11px',
                            fontWeight: 800,
                            cursor: isBusy ? 'wait' : 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          {isBusy ? <Loader2 size={11} className="animate-spin" /> : <CheckCircle2 size={11} />}
                          <span>تمت المراجعة ✓</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
