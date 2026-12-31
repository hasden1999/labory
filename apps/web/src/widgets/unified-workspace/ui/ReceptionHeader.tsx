'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  FileText,
  UserPlus,
  Printer,
  Users,
  Download,
  Menu,
  ChevronDown,
  Send,
  RefreshCw,
} from 'lucide-react';
import { UnifiedWorkspaceReturn } from '../model/types';
import { useToast } from '../../../components/Toast';
import { apiRequest } from '../../../lib/api';
import {
  flushIntakeBeforeNavigation,
  hasPendingIntakeChanges,
  hasRegisteredIntakeFlush,
} from '../lib/intakeAutoSave';
import {
  lookupTubeByBarcode,
  useBarcodeScanner,
} from '../../../features/barcode-labels';

interface ReceptionHeaderProps {
  workspace: UnifiedWorkspaceReturn;
}

interface TodaySampleSummary {
  id: string;
  sampleNumber?: string | number;
  createdAt?: string;
  status?: string;
  patient?: any;
  tests?: any[];
  discount?: number;
  discountPercent?: number;
  paidAmount?: number;
  paymentMethod?: string;
  notes?: string | null;
  doctorId?: string | null;
  isUrgent?: boolean;
}

function getTodaySampleProgress(sample: TodaySampleSummary): {
  total: number;
  done: number;
  isReady: boolean;
} {
  const list = Array.isArray(sample?.tests) ? sample.tests : [];
  const total = list.length;
  const done = list.filter((st: any) => {
    const v = st?.resultValue;
    return v !== undefined && v !== null && String(v).trim() !== '';
  }).length;
  return { total, done, isReady: total > 0 && done === total };
}

function formatTodayTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
}

export default function ReceptionHeader({ workspace }: ReceptionHeaderProps) {
  return (
    <HeaderContent
      activeSampleId={workspace.activeSampleId}
      loadSampleIntoWorkspace={workspace.loadSampleIntoWorkspace}
    />
  );
}

const HeaderContent = React.memo(function HeaderContent({
  activeSampleId,
  loadSampleIntoWorkspace,
}: Pick<UnifiedWorkspaceReturn, 'activeSampleId' | 'loadSampleIntoWorkspace'>) {
  const router = useRouter();
  const toast = useToast();
  const [isClientBrowser, setIsClientBrowser] = useState(false);
  const isNavigatingRef = useRef(false);

  // Today's Patients Smart Field state
  const [todaySamples, setTodaySamples] = useState<TodaySampleSummary[]>([]);
  const [loadingToday, setLoadingToday] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [todayQuery, setTodayQuery] = useState('');
  const [todayFilter, setTodayFilter] = useState<'ALL' | 'PENDING' | 'READY'>('ALL');
  const [loadingSampleId, setLoadingSampleId] = useState<string | null>(null);
  const comboWrapRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const loadTodaySamples = useCallback(async (silent = true) => {
    if (!silent) setLoadingToday(true);
    try {
      const res = await apiRequest('/samples?dateFilter=today&includeDeltaCheck=false&summaryTests=1&page=1&limit=100');
      const rows = Array.isArray(res?.samples)
        ? res.samples
        : Array.isArray(res)
          ? res
          : [];
      setTodaySamples(rows);
    } catch (err) {
      if (!silent) {
        console.warn('[ReceptionHeader] Failed to load today patients:', err);
      }
    } finally {
      if (!silent) setLoadingToday(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const isElectron = Boolean((window as any).electronDesktop);
      const isStandalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        Boolean((window.navigator as any).standalone);
      const isRemoteHost =
        window.location.hostname !== 'localhost' &&
        window.location.hostname !== '127.0.0.1';
      if (!isElectron && (!isStandalone || isRemoteHost)) {
        setIsClientBrowser(true);
      }
    }
    try {
      router.prefetch('/patients');
    } catch {}
    void loadTodaySamples(true);
  }, [router, loadTodaySamples]);

  // Keep Today's Patients list fresh on save, LAN SSE sample/result events, or SSE reconnect
  useEffect(() => {
    let sseDebounce: ReturnType<typeof setTimeout> | null = null;
    const refreshToday = () => {
      if (sseDebounce) {
        clearTimeout(sseDebounce);
        sseDebounce = null;
      }
      void loadTodaySamples(true);
    };
    const refreshTodayDebounced = () => {
      if (sseDebounce) clearTimeout(sseDebounce);
      sseDebounce = setTimeout(() => {
        sseDebounce = null;
        void loadTodaySamples(true);
      }, 350);
    };
    window.addEventListener('labryo-sample-saved', refreshToday);
    window.addEventListener('labryo:sync-reconnect', refreshToday);
    window.addEventListener('labryo:sample', refreshTodayDebounced);
    window.addEventListener('labryo:result', refreshTodayDebounced);
    return () => {
      if (sseDebounce) clearTimeout(sseDebounce);
      window.removeEventListener('labryo-sample-saved', refreshToday);
      window.removeEventListener('labryo:sync-reconnect', refreshToday);
      window.removeEventListener('labryo:sample', refreshTodayDebounced);
      window.removeEventListener('labryo:result', refreshTodayDebounced);
    };
  }, [loadTodaySamples]);

  // Opening by keyboard or mouse should refresh once, even if focus and click both fire.
  useEffect(() => {
    if (!dropdownOpen) return;
    void loadTodaySamples(true);
    const onDocClick = (e: MouseEvent) => {
      if (comboWrapRef.current && !comboWrapRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
        setTodayQuery('');
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [dropdownOpen, loadTodaySamples]);

  const handleSelectTodaySample = useCallback(
    async (sampleSummary: TodaySampleSummary, mode: 'EDIT' | 'PRINT' | 'WHATSAPP' = 'EDIT') => {
      if (!sampleSummary?.id || loadingSampleId) return;
      setDropdownOpen(false);
      setTodayQuery('');
      setLoadingSampleId(sampleSummary.id);
      try {
        // Flush any unsaved changes on the previously active patient first
        if (
          activeSampleId !== sampleSummary.id &&
          hasRegisteredIntakeFlush() &&
          hasPendingIntakeChanges()
        ) {
          await flushIntakeBeforeNavigation();
        }

        // Fetch full sample details to ensure latest tests & results are loaded
        let fullSample = sampleSummary;
        try {
          const fetched = await apiRequest(`/samples/${encodeURIComponent(sampleSummary.id)}`);
          if (fetched?.id) fullSample = fetched;
        } catch {
          // Fall back to summary payload if single fetch fails
        }

        loadSampleIntoWorkspace?.(fullSample);
        window.dispatchEvent(
          new CustomEvent('labryo-bind-saved-sample', {
            detail: { sample: fullSample, mode },
          })
        );

        const patientName = fullSample.patient?.name || 'المريض';
        const sampleNo = fullSample.sampleNumber || fullSample.id;
        if (mode === 'EDIT') {
          toast.success(`تم فتح فحوصات (#${sampleNo} ${patientName}) لإدخال النتائج`);
          setTimeout(() => {
            const resultInputs = Array.from(
              document.querySelectorAll<HTMLInputElement>('input[data-shift-nav="result"]')
            );
            const firstEmpty = resultInputs.find((inp) => !inp.value.trim()) || resultInputs[0];
            if (firstEmpty) {
              firstEmpty.focus();
              firstEmpty.select();
            }
          }, 90);
        }
      } catch (err: any) {
        toast.error(err?.message || 'تعذر فتح بيانات المريض');
      } finally {
        setLoadingSampleId(null);
      }
    },
    [loadingSampleId, activeSampleId, loadSampleIntoWorkspace, toast]
  );

  // Global USB Barcode Scanner listener on the main workspace ('/') -> instantly loads scanned tube's sample
  useBarcodeScanner({
    enabled: !dropdownOpen,
    onScan: useCallback(
      async (scannedCode: string) => {
        try {
          const found = await lookupTubeByBarcode(scannedCode);
          if (found?.sample?.id) {
            await handleSelectTodaySample(
              {
                id: found.sample.id,
                sampleNumber: found.sample.sampleNumber,
                patient: found.sample.patient,
              },
              'EDIT'
            );
            if (found.tube) {
              toast.info(`باركود ${found.tube.barcode} — ${found.tube.tubeLabel} (${found.tube.departmentName})`);
            }
          }
        } catch {
          toast.warning(`لم يتم العثور على عينة مطابقة للباركود (${scannedCode})`);
        }
      },
      [handleSelectTodaySample, toast]
    ),
  });

  const filteredTodaySamples = useMemo(() => {
    if (!dropdownOpen) return [];
    const q = todayQuery.trim().toLowerCase();
    if (!q && todayFilter === 'ALL') return todaySamples;
    return todaySamples.filter((s) => {
      if (todayFilter !== 'ALL' && getTodaySampleProgress(s).isReady !== (todayFilter === 'READY')) return false;
      if (!q) return true;
      const pName = String(s.patient?.name || '').toLowerCase();
      const pPhone = String(s.patient?.phone || '').toLowerCase();
      const sNum = String(s.sampleNumber || s.id || '').toLowerCase();
      return pName.includes(q) || pPhone.includes(q) || sNum.includes(q);
    });
  }, [dropdownOpen, todaySamples, todayQuery, todayFilter]);

  const activeTodaySample = useMemo(() => {
    if (!activeSampleId) return null;
    return todaySamples.find((s) => s.id === activeSampleId) || null;
  }, [todaySamples, activeSampleId]);

  const activeDisplayLabel = useMemo(() => {
    if (dropdownOpen) return todayQuery;
    if (activeTodaySample) {
      const prog = getTodaySampleProgress(activeTodaySample);
      return `#${activeTodaySample.sampleNumber || ''} ${activeTodaySample.patient?.name || ''} (${prog.done}/${prog.total})`;
    }
    return '';
  }, [dropdownOpen, todayQuery, activeTodaySample]);

  const handleSendReports = () => {
    window.dispatchEvent(new CustomEvent('labryo-action', { detail: { action: 'whatsapp' } }));
  };

  const handleNewPatient = () => {
    window.dispatchEvent(new CustomEvent('labryo-action', { detail: { action: 'new-patient' } }));
  };

  const handlePrintReport = () => {
    window.dispatchEvent(new CustomEvent('labryo-action', { detail: { action: 'print' } }));
  };

  const navigateWithAutoSave = async (targetPath: string) => {
    if (!hasRegisteredIntakeFlush() || !hasPendingIntakeChanges()) {
      router.push(targetPath);
      return;
    }
    if (isNavigatingRef.current) return;
    isNavigatingRef.current = true;
    try {
      await flushIntakeBeforeNavigation();
    } finally {
      isNavigatingRef.current = false;
      router.push(targetPath);
    }
  };

  const handlePatientLog = () => {
    void navigateWithAutoSave('/patients');
  };

  return (
    <header
      dir="rtl"
      className="reception-header"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '10px',
        padding: '8px 82px 4px 14px',
        backgroundColor: 'var(--bg-primary)',
        flexShrink: 0,
        userSelect: 'none',
        boxSizing: 'border-box',
        position: 'relative',
        zIndex: 40,
        transition: 'background-color 0.15s ease',
      }}
    >
      {/* 1. Right Area: Today's Patients Smart Field + Quick Switch Chips (Replaces removed top static text) */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          flex: 1,
          minWidth: 0,
        }}
      >
        <button
          type="button"
          className="mobile-only-flex"
          onClick={() => window.dispatchEvent(new CustomEvent('labryo:toggle-mobile-nav'))}
          aria-label="فتح قائمة التنقل"
          style={{
            display: 'none',
            minWidth: '38px',
            minHeight: '38px',
            borderRadius: '8px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-card)',
            color: 'var(--text-main)',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          <Menu size={18} />
        </button>

        {/* Searchable Today's Patients Combobox */}
        <div
          ref={comboWrapRef}
          style={{
            position: 'relative',
            width: 'clamp(240px, 24vw, 330px)',
            flexShrink: 0,
          }}
        >
          <div
            onClick={() => {
              setDropdownOpen(true);
              searchInputRef.current?.focus();
            }}
            style={{
              width: '100%',
              height: '36px',
              backgroundColor: 'var(--bg-card)',
              border: '1.5px solid #0d9488',
              borderRadius: '9px',
              padding: '0 9px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '7px',
              cursor: 'pointer',
              boxShadow: '0 2px 6px rgba(13, 148, 136, 0.09)',
              boxSizing: 'border-box',
            }}
          >
            <span
              style={{
                backgroundColor: 'rgba(13, 148, 136, 0.14)',
                color: 'var(--accent-teal)',
                fontSize: '11px',
                fontWeight: 900,
                padding: '2px 7px',
                borderRadius: '6px',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              مرضى اليوم ({todaySamples.length})
            </span>
            <input
              ref={searchInputRef}
              type="text"
              value={activeDisplayLabel}
              onFocus={() => {
                setDropdownOpen(true);
                setTodayQuery('');
              }}
              onChange={(e) => {
                setTodayQuery(e.target.value);
                setDropdownOpen(true);
              }}
              placeholder="اختر مريض اليوم لكتابة نتيجته..."
              aria-label="حقل أسماء مرضى اليوم"
              style={{
                flex: 1,
                minWidth: 0,
                border: 'none',
                outline: 'none',
                background: 'transparent',
                color: 'var(--text-main)',
                fontSize: '12.5px',
                fontWeight: 700,
              }}
            />
            <ChevronDown size={14} color="var(--text-muted)" style={{ flexShrink: 0 }} />
          </div>

          {dropdownOpen && (
            <div
              style={{
                position: 'absolute',
                top: 'calc(100% + 6px)',
                right: 0,
                width: '450px',
                maxWidth: '92vw',
                backgroundColor: 'var(--bg-card)',
                border: '1.5px solid var(--border-color)',
                borderRadius: '12px',
                boxShadow: '0 16px 38px rgba(15, 23, 42, 0.24)',
                zIndex: 999,
                overflow: 'hidden',
              }}
            >
              {/* Filter bar inside dropdown */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '6px',
                  padding: '8px 10px',
                  backgroundColor: 'var(--bg-card-subtle)',
                  borderBottom: '1px solid var(--border-color)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  {(
                    [
                      { id: 'ALL', label: 'الكل' },
                      { id: 'PENDING', label: 'بانتظار النتيجة' },
                      { id: 'READY', label: 'مكتمل للإرسال' },
                    ] as const
                  ).map((f) => {
                    const isAct = todayFilter === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setTodayFilter(f.id)}
                        style={{
                          padding: '3.5px 9px',
                          borderRadius: '6px',
                          border: isAct ? '1px solid #0f766e' : '1px solid var(--border-color)',
                          backgroundColor: isAct ? '#0f766e' : 'var(--bg-card)',
                          color: isAct ? '#ffffff' : 'var(--text-muted)',
                          fontSize: '11px',
                          fontWeight: 800,
                          cursor: 'pointer',
                        }}
                      >
                        {f.label}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => void loadTodaySamples(false)}
                  title="تحديث قائمة مرضى اليوم"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '3.5px 8px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-card)',
                    color: 'var(--text-muted)',
                    fontSize: '11px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  <RefreshCw size={12} className={loadingToday ? 'animate-spin' : ''} />
                  <span>تحديث</span>
                </button>
              </div>

              {/* Today's patients list */}
              <div style={{ maxHeight: '320px', overflowY: 'auto' }}>
                {filteredTodaySamples.length === 0 ? (
                  <div
                    style={{
                      padding: '22px 14px',
                      textAlign: 'center',
                      fontSize: '12.5px',
                      color: 'var(--text-muted)',
                    }}
                  >
                    {todaySamples.length === 0
                      ? 'لا يوجد مرضى مسجلون اليوم بعد'
                      : 'لا توجد نتائج مطابقة للبحث في مرضى اليوم'}
                  </div>
                ) : (
                  filteredTodaySamples.map((s) => {
                    const prog = getTodaySampleProgress(s);
                    const isAct = activeSampleId === s.id;
                    const statusColor = prog.isReady
                      ? '#059669'
                      : prog.done > 0
                        ? '#d97706'
                        : '#2563eb';
                    const statusBg = prog.isReady
                      ? 'rgba(16, 185, 129, 0.14)'
                      : prog.done > 0
                        ? 'rgba(245, 158, 11, 0.16)'
                        : 'rgba(37, 99, 235, 0.12)';
                    const statusTxt = prog.isReady
                      ? `✓ مكتمل (${prog.done}/${prog.total})`
                      : prog.done > 0
                        ? `قيد الإدخال (${prog.done}/${prog.total})`
                        : `جديد (0/${prog.total})`;

                    return (
                      <div
                        key={s.id}
                        onClick={() => void handleSelectTodaySample(s, 'EDIT')}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          padding: '9px 12px',
                          borderBottom: '1px solid var(--border-subtle)',
                          backgroundColor: isAct ? 'rgba(13, 148, 136, 0.12)' : 'transparent',
                          borderRight: isAct ? '3px solid #0d9488' : '3px solid transparent',
                          cursor: 'pointer',
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <span
                              dir="ltr"
                              style={{
                                fontSize: '11.5px',
                                fontWeight: 900,
                                color: 'var(--accent-teal)',
                              }}
                            >
                              #{s.sampleNumber || s.id.slice(0, 6)}
                            </span>
                            <span
                              style={{
                                fontSize: '13px',
                                fontWeight: 800,
                                color: 'var(--text-main)',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                maxWidth: '170px',
                              }}
                            >
                              {s.patient?.name || 'مريض'}
                            </span>
                            <span
                              style={{
                                fontSize: '10.5px',
                                fontWeight: 800,
                                padding: '1.5px 7px',
                                borderRadius: '99px',
                                backgroundColor: statusBg,
                                color: statusColor,
                              }}
                            >
                              {statusTxt}
                            </span>
                          </div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                            {formatTodayTime(s.createdAt)}
                            {s.patient?.phone ? ` • ${s.patient.phone}` : ''}
                          </div>
                        </div>

                        <div
                          style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => void handleSelectTodaySample(s, 'WHATSAPP')}
                            title="إرسال تقرير المريض عبر واتساب مباشرة"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '4px 8px',
                              borderRadius: '6px',
                              border: '1px solid rgba(22, 163, 74, 0.35)',
                              backgroundColor: 'rgba(22, 163, 74, 0.12)',
                              color: '#15803d',
                              fontSize: '11px',
                              fontWeight: 800,
                              cursor: 'pointer',
                            }}
                          >
                            <Send size={11} />
                            <span>إرسال</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSelectTodaySample(s, 'PRINT')}
                            title="معاينة وطباعة تقرير المريض مباشرة"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              padding: '4px 7px',
                              borderRadius: '6px',
                              border: '1px solid var(--border-color)',
                              backgroundColor: 'var(--bg-input)',
                              color: 'var(--text-main)',
                              cursor: 'pointer',
                            }}
                          >
                            <Printer size={12} />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {/* Quick 1-click Today's Patients chips right beside the field */}
        <div
          className="desktop-only-flex"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '5px',
            overflowX: 'auto',
            minWidth: 0,
            flex: 1,
            scrollbarWidth: 'none',
          }}
        >
          {todaySamples.slice(0, 6).map((s) => {
            const prog = getTodaySampleProgress(s);
            const isAct = activeSampleId === s.id;
            const shortName = String(s.patient?.name || 'مريض').split(' ').slice(0, 2).join(' ');
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => void handleSelectTodaySample(s, 'EDIT')}
                title={`فتح المريض #${s.sampleNumber || ''} (${s.patient?.name || ''}) لكتابة نتيجته أو إرسال تقريره`}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  height: '32px',
                  padding: '0 9px',
                  borderRadius: '8px',
                  border: isAct ? '1px solid #0f766e' : '1px solid var(--border-color)',
                  backgroundColor: isAct ? '#0f766e' : 'var(--bg-card)',
                  color: isAct ? '#ffffff' : 'var(--text-main)',
                  fontSize: '11.5px',
                  fontWeight: isAct ? 800 : 700,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                  transition: 'all 0.12s ease',
                }}
              >
                <span dir="ltr" style={{ fontWeight: 900, opacity: 0.85 }}>
                  #{s.sampleNumber || ''}
                </span>
                <span>{shortName}</span>
                <span dir="ltr" style={{ fontSize: '10.5px', opacity: 0.8 }}>
                  ({prog.done}/{prog.total})
                </span>
                {prog.isReady && (
                  <span
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleSelectTodaySample(s, 'WHATSAPP');
                    }}
                    title="مكتمل — اضغط لإرسال التقرير عبر واتساب"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      padding: '1px 4px',
                      borderRadius: '4px',
                      backgroundColor: isAct ? 'rgba(255,255,255,0.22)' : 'rgba(22, 163, 74, 0.15)',
                      color: isAct ? '#ffffff' : '#16a34a',
                      fontSize: '10px',
                      fontWeight: 900,
                    }}
                  >
                    ✓
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Left Actions Group (Preserved Quick Action Buttons) */}
      <div
        className="reception-header-actions"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          flexShrink: 0,
        }}
      >
        {isClientBrowser && (
          <button
            type="button"
            onClick={() => void navigateWithAutoSave('/connect?install=1')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '5px',
              padding: '6px 11px',
              background: 'linear-gradient(135deg, #0284c7 0%, #06b6d4 100%)',
              color: '#ffffff',
              border: 'none',
              borderRadius: '8px',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
            title="تثبيت أيقونة البرنامج على هذا الجهاز"
          >
            <Download size={13} />
            <span>تثبيت</span>
          </button>
        )}

        <button
          type="button"
          onClick={handleSendReports}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '7px 13px',
            backgroundColor: '#0f766e',
            color: '#ffffff',
            border: 'none',
            borderRadius: '8px',
            fontSize: '13px',
            fontWeight: 700,
            cursor: 'pointer',
            boxShadow: '0 2px 5px rgba(15, 118, 110, 0.25)',
          }}
        >
          <FileText size={15} />
          <span>ارسال تقارير</span>
        </button>

        <button
          type="button"
          onClick={handleNewPatient}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '7px 13px',
            backgroundColor: '#0284c7',
            color: '#ffffff',
            border: 'none',
            borderRadius: '8px',
            fontSize: '13px',
            fontWeight: 700,
            cursor: 'pointer',
            boxShadow: '0 2px 5px rgba(2, 132, 199, 0.25)',
          }}
        >
          <UserPlus size={15} />
          <span>اضافة مريض</span>
        </button>

        <button
          type="button"
          onClick={handlePrintReport}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '7px 13px',
            backgroundColor: '#7c3aed',
            color: '#ffffff',
            border: 'none',
            borderRadius: '8px',
            fontSize: '13px',
            fontWeight: 700,
            cursor: 'pointer',
            boxShadow: '0 2px 5px rgba(124, 58, 237, 0.25)',
          }}
        >
          <Printer size={15} />
          <span>طباعه تقرير</span>
        </button>

        <button
          type="button"
          onClick={handlePatientLog}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '7px 13px',
            backgroundColor: '#334155',
            color: '#ffffff',
            border: 'none',
            borderRadius: '8px',
            fontSize: '13px',
            fontWeight: 700,
            cursor: 'pointer',
            boxShadow: '0 2px 5px rgba(30, 41, 59, 0.25)',
          }}
        >
          <Users size={15} />
          <span>سجل المرضى</span>
        </button>
      </div>
    </header>
  );
});
