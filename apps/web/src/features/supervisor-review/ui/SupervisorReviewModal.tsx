'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  UserCheck,
  Send,
  Bell,
  CheckCircle2,
  Loader2,
  Info,
  Save,
} from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import {
  resolveSupervisorContacts,
  shareSampleDirectToSupervisor,
  updateSampleReviewAction,
} from '../lib/supervisorShareHelpers';
import type { SupervisorReviewRecordDto } from '../model/types';

export interface SupervisorReviewModalProps {
  isOpen: boolean;
  sampleId: string | null;
  sampleNumber?: number | string;
  patientName?: string;
  patientAgeSex?: string;
  abnormalTests?: string[];
  hasCritical?: boolean;
  labProfile?: any;
  onUpdateLabProfile?: (patch: Record<string, any>) => Promise<any> | void;
  onClose: () => void;
  onNotify?: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

export default function SupervisorReviewModal({
  isOpen,
  sampleId,
  sampleNumber,
  patientName,
  patientAgeSex,
  abnormalTests = [],
  hasCritical = false,
  labProfile,
  onUpdateLabProfile,
  onClose,
  onNotify,
}: SupervisorReviewModalProps) {
  const contacts = useMemo(() => resolveSupervisorContacts(labProfile), [labProfile]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [phoneInput, setPhoneInput] = useState('');
  const [techNote, setTechNote] = useState('');
  const [supNote, setSupNote] = useState('');
  const [currentReview, setCurrentReview] = useState<SupervisorReviewRecordDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [savingPhone, setSavingPhone] = useState(false);

  useEffect(() => {
    if (!isOpen || !sampleId) return;
    const firstWithPhoneIdx = contacts.findIndex((c) => Boolean(c.phone));
    const idx = firstWithPhoneIdx >= 0 ? firstWithPhoneIdx : 0;
    setSelectedIdx(idx);
    setPhoneInput(contacts[idx]?.phone || '');

    let active = true;
    setLoading(true);
    void apiRequest(`/samples/${encodeURIComponent(sampleId)}/review`, 'GET', undefined, {
      forceRevalidate: true,
    })
      .then((res) => {
        if (!active) return;
        const rev = (res?.review as SupervisorReviewRecordDto) || null;
        setCurrentReview(rev);
        setTechNote(rev?.technicianNote || '');
        setSupNote(rev?.supervisorNote || '');
        if (rev?.supervisorPhone && !contacts[idx]?.phone) {
          setPhoneInput(rev.supervisorPhone);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, sampleId, contacts]);

  if (!isOpen || !sampleId) return null;

  const selectedSup = contacts[selectedIdx];
  const resolvedSupName = selectedSup?.name || labProfile?.doctorName || 'المشرف الفني';

  const handleSaveSupervisorPhone = async () => {
    const clean = phoneInput.trim();
    if (!clean || !onUpdateLabProfile) return;
    setSavingPhone(true);
    try {
      const existing = resolveSupervisorContacts(labProfile);
      let nextSupervisors: Array<{ name: string; title: string; phone?: string }>;
      if (existing.length > 0) {
        nextSupervisors = existing.map((item, i) =>
          i === selectedIdx ? { name: item.name, title: item.title, phone: clean } : item
        );
      } else {
        nextSupervisors = [
          {
            name: labProfile?.doctorName || 'مدير المختبر / المشرف',
            title: labProfile?.doctorTitle || 'مشرف المختبر',
            phone: clean,
          },
        ];
      }
      await onUpdateLabProfile({ supervisors: nextSupervisors });
      onNotify?.('success', 'تم حفظ رقم واتساب المشرف بنجاح');
    } catch (err: any) {
      onNotify?.('error', err?.message || 'تعذر حفظ رقم المشرف');
    } finally {
      setSavingPhone(false);
    }
  };

  const handleDirectWhatsAppShare = async () => {
    const targetPhone = phoneInput.trim();
    if (!targetPhone) {
      onNotify?.('warning', 'يرجى إدخال رقم واتساب المشرف أولاً للمشاركة المباشرة');
      return;
    }
    setBusyAction('WHATSAPP');
    try {
      const { shareResult, review } = await shareSampleDirectToSupervisor({
        sampleId,
        sampleNumber,
        supervisorName: resolvedSupName,
        supervisorPhone: targetPhone,
        labName: labProfile?.labName,
        patientName,
        patientAgeSex,
        abnormalTests,
        hasCritical,
        technicianNote: techNote,
        paperSize: labProfile?.paperSize || 'A4',
      });
      if (review) setCurrentReview(review);
      if (shareResult.ok) {
        onNotify?.('success', `تمت مشاركة التقرير مباشرةً مع المشرف (${resolvedSupName}) عبر واتساب`);
      } else {
        onNotify?.('error', shareResult.message || 'تعذر فتح المشاركة المباشرة عبر واتساب');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleInternalRequest = async () => {
    setBusyAction('REQUEST');
    try {
      const res = await updateSampleReviewAction(sampleId, {
        action: 'REQUEST',
        supervisorName: resolvedSupName,
        supervisorPhone: phoneInput.trim() || undefined,
        technicianNote: techNote,
      });
      setCurrentReview(res.review);
      onNotify?.('info', `تم إرسال العينة #${sampleNumber || ''} إلى قائمة مراجعة المشرف وتنبيه الحاسبات المتصلة`);
    } catch (err: any) {
      onNotify?.('error', err?.message || 'تعذر تسجيل طلب المراجعة');
    } finally {
      setBusyAction(null);
    }
  };

  const handleMarkReviewed = async () => {
    setBusyAction('REVIEWED');
    try {
      const res = await updateSampleReviewAction(sampleId, {
        action: 'MARK_REVIEWED',
        supervisorName: resolvedSupName,
        supervisorNote: supNote,
      });
      setCurrentReview(res.review);
      onNotify?.('success', `تم تسجيل إتمام مراجعة المشرف للعينة #${sampleNumber || ''} بنجاح ✓`);
    } catch (err: any) {
      onNotify?.('error', err?.message || 'تعذر تسجيل المراجعة');
    } finally {
      setBusyAction(null);
    }
  };

  const statusBadge =
    currentReview?.status === 'REVIEWED'
      ? { label: 'تمت مراجعة المشرف ✓', bg: 'rgba(5, 150, 105, 0.14)', color: '#059669' }
      : currentReview?.status === 'SHARED_WHATSAPP'
        ? { label: 'تمت المشاركة مع المشرف عبر واتساب 📤', bg: 'rgba(2, 132, 199, 0.14)', color: '#0284c7' }
        : currentReview?.status === 'REQUESTED'
          ? { label: 'في قائمة مراجعة المشرف 🟠', bg: 'rgba(217, 119, 6, 0.14)', color: '#d97706' }
          : null;

  return (
    <div
      dir="rtl"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(2, 6, 23, 0.7)',
        backdropFilter: 'blur(4px)',
        zIndex: 9550,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '520px',
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '14px',
          boxShadow: '0 24px 60px rgba(0,0,0,0.45)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '13px 16px',
            borderBottom: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-card-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
            <div
              style={{
                width: '34px',
                height: '34px',
                borderRadius: '9px',
                backgroundColor: 'rgba(217, 119, 6, 0.14)',
                color: '#d97706',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <UserCheck size={18} />
            </div>
            <div>
              <div style={{ fontSize: '14px', fontWeight: 900, color: 'var(--text-main)' }}>
                مراجعة المشرف — العينة {sampleNumber ? `#${sampleNumber}` : ''}
              </div>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                {patientName || 'المريض'}{patientAgeSex ? ` · ${patientAgeSex}` : ''}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            style={{
              width: '30px',
              height: '30px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-muted)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '11px' }}>
          {/* Non-blocking reassurance notice */}
          <div
            style={{
              padding: '8px 10px',
              borderRadius: '9px',
              backgroundColor: 'rgba(15, 118, 110, 0.08)',
              border: '1px solid rgba(15, 118, 110, 0.25)',
              display: 'flex',
              alignItems: 'center',
              gap: '7px',
              fontSize: '11.5px',
              color: 'var(--text-main)',
              lineHeight: 1.45,
            }}
          >
            <Info size={15} color="#0f766e" style={{ flexShrink: 0 }} />
            <span>
              مراجعة المشرف <strong>مرنة بالكامل</strong>: لا تقفل الطباعة ولا تمنع إرسال أو تسليم النتيجة للمريض، وتستخدم المشاركة المباشرة لواتساب المشرف دون اعتبار العينة مسلّمة للمريض.
            </span>
          </div>

          {statusBadge && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' }}>
              <span
                style={{
                  padding: '4px 10px',
                  borderRadius: '999px',
                  backgroundColor: statusBadge.bg,
                  color: statusBadge.color,
                  fontSize: '11.5px',
                  fontWeight: 800,
                }}
              >
                {statusBadge.label}
              </span>
              {currentReview?.reviewedBy && (
                <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  بواسطة: <strong>{currentReview.reviewedBy}</strong>
                </span>
              )}
            </div>
          )}

          {loading ? (
            <div style={{ padding: '14px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '12px' }}>
              <Loader2 size={16} className="animate-spin" style={{ margin: '0 auto 4px' }} />
              <span>جارٍ تحميل حالة المراجعة...</span>
            </div>
          ) : (
            <>
              {/* Supervisor picker & WhatsApp phone */}
              <div style={{ display: 'grid', gridTemplateColumns: contacts.length > 1 ? '1fr 1fr' : '1fr', gap: '8px' }}>
                {contacts.length > 1 && (
                  <div>
                    <label style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-muted)', display: 'block', marginBottom: '4px' }}>
                      اختر المشرف
                    </label>
                    <select
                      value={selectedIdx}
                      onChange={(e) => {
                        const idx = Number(e.target.value);
                        setSelectedIdx(idx);
                        setPhoneInput(contacts[idx]?.phone || '');
                      }}
                      style={{
                        width: '100%',
                        height: '36px',
                        padding: '0 8px',
                        borderRadius: '8px',
                        border: '1px solid var(--border-color)',
                        backgroundColor: 'var(--bg-input)',
                        color: 'var(--text-main)',
                        fontSize: '12px',
                        fontWeight: 700,
                      }}
                    >
                      {contacts.map((c, i) => (
                        <option key={`${c.name}_${i}`} value={i}>
                          {c.name} {c.phone ? `(${c.phone})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-muted)', display: 'block', marginBottom: '4px' }}>
                    رقم واتساب المشرف ({resolvedSupName})
                  </label>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <input
                      type="text"
                      dir="ltr"
                      lang="en"
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(e.target.value)}
                      placeholder="0770xxxxxxx"
                      style={{
                        flex: 1,
                        height: '36px',
                        padding: '0 10px',
                        borderRadius: '8px',
                        border: '1px solid var(--border-color)',
                        backgroundColor: 'var(--bg-input)',
                        color: 'var(--text-main)',
                        fontSize: '12.5px',
                        fontFamily: 'monospace',
                        fontWeight: 700,
                      }}
                    />
                    {onUpdateLabProfile && phoneInput.trim() && phoneInput.trim() !== (selectedSup?.phone || '') && (
                      <button
                        type="button"
                        disabled={savingPhone}
                        onClick={handleSaveSupervisorPhone}
                        title="حفظ الرقم كرقم واتساب المشرف في الإعدادات"
                        style={{
                          height: '36px',
                          padding: '0 10px',
                          borderRadius: '8px',
                          border: '1px solid var(--border-color)',
                          backgroundColor: 'var(--bg-input)',
                          color: '#0f766e',
                          fontSize: '11px',
                          fontWeight: 800,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        <Save size={13} />
                        <span>حفظ الرقم</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Technician optional note */}
              <div>
                <label style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-muted)', display: 'block', marginBottom: '4px' }}>
                  ملاحظة أو استفسار للمشرف (اختياري)
                </label>
                <input
                  type="text"
                  value={techNote}
                  onChange={(e) => setTechNote(e.target.value)}
                  placeholder="مثال: يرجى ملاحظة ارتفاع البوتاسيوم أو نسبة الصفائح"
                  style={{
                    width: '100%',
                    height: '36px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '12px',
                  }}
                />
              </div>

              {/* Primary Share & Internal Request Actions */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginTop: '2px' }}>
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={handleDirectWhatsAppShare}
                  style={{
                    height: '40px',
                    borderRadius: '9px',
                    border: 'none',
                    backgroundColor: '#16a34a',
                    color: '#ffffff',
                    fontSize: '12.5px',
                    fontWeight: 800,
                    cursor: busyAction ? 'wait' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                  }}
                >
                  {busyAction === 'WHATSAPP' ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                  <span>مشاركة مباشرة لواتساب المشرف</span>
                </button>

                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={handleInternalRequest}
                  style={{
                    height: '40px',
                    borderRadius: '9px',
                    border: '1px solid rgba(217, 119, 6, 0.45)',
                    backgroundColor: 'rgba(217, 119, 6, 0.12)',
                    color: '#b45309',
                    fontSize: '12.5px',
                    fontWeight: 800,
                    cursor: busyAction ? 'wait' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                  }}
                >
                  {busyAction === 'REQUEST' ? <Loader2 size={15} className="animate-spin" /> : <Bell size={15} />}
                  <span>إرسال لمراجعة المشرف بالبرنامج</span>
                </button>
              </div>

              {/* Supervisor Feedback / Mark Reviewed section */}
              <div
                style={{
                  borderTop: '1px solid var(--border-color)',
                  paddingTop: '10px',
                  marginTop: '2px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '7px',
                }}
              >
                <label style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-muted)' }}>
                  رأي المشرف / توثيق المراجعة (للمشرف أو بعد رده على واتساب):
                </label>
                <div style={{ display: 'flex', gap: '7px' }}>
                  <input
                    type="text"
                    value={supNote}
                    onChange={(e) => setSupNote(e.target.value)}
                    placeholder="ملاحظة المشرف (اختياري)..."
                    style={{
                      flex: 1,
                      height: '36px',
                      padding: '0 10px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)',
                      color: 'var(--text-main)',
                      fontSize: '12px',
                    }}
                  />
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={handleMarkReviewed}
                    style={{
                      height: '36px',
                      padding: '0 13px',
                      borderRadius: '8px',
                      border: 'none',
                      backgroundColor: '#0f766e',
                      color: '#ffffff',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: busyAction ? 'wait' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {busyAction === 'REVIEWED' ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                    <span>تمت المراجعة ✓</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
