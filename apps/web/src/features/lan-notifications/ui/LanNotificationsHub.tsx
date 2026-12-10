'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bell,
  BellOff,
  CheckCheck,
  Volume2,
  VolumeX,
  X,
  SlidersHorizontal,
  AlertTriangle,
  CheckCircle2,
  Info,
  Trash2,
  ExternalLink,
} from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { getWorkstationId } from '../../../lib/printHelper';
import {
  classifyNetworkEventToNotification,
  isDuplicateNotification,
  loadWorkstationNotificationPrefs,
  MAX_STORED_NOTIFICATIONS,
  NOTIFICATION_CATEGORY_META,
  saveWorkstationNotificationPrefs,
} from '../lib/notificationHelpers';
import { playNotificationChime } from '../lib/notificationSound';
import type {
  LanNotificationCategory,
  LanNotificationItem,
  RawSseEventLike,
  WorkstationNotificationPrefs,
} from '../model/types';

function formatNotifTime(ts: number): string {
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

export default function LanNotificationsHub() {
  const router = useRouter();
  const pathname = usePathname();
  const [prefs, setPrefs] = useState<WorkstationNotificationPrefs>(() =>
    loadWorkstationNotificationPrefs()
  );
  const [items, setItems] = useState<LanNotificationItem[]>([]);
  const [activeToasts, setActiveToasts] = useState<LanNotificationItem[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);

  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const updatePrefs = useCallback(
    (updater: (prev: WorkstationNotificationPrefs) => WorkstationNotificationPrefs) => {
      setPrefs((prev) => {
        const next = updater(prev);
        saveWorkstationNotificationPrefs(next);
        return next;
      });
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    const t = toastTimersRef.current.get(id);
    if (t) {
      clearTimeout(t);
      toastTimersRef.current.delete(id);
    }
    setActiveToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const openSampleFromNotification = useCallback(
    (item: LanNotificationItem) => {
      setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, read: true } : x)));
      dismissToast(item.id);
      setPanelOpen(false);
      if (!item.sampleId) return;
      try {
        if (pathname === '/') {
          window.dispatchEvent(
            new CustomEvent('labryo:open-sample-in-workspace', {
              detail: { sampleId: item.sampleId },
            })
          );
        } else {
          sessionStorage.setItem('labryo_return_sample_id', item.sampleId);
          router.push('/');
        }
      } catch {}
    },
    [dismissToast, pathname, router]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const enrichPatientNameIfPossible = (notif: LanNotificationItem) => {
      if (!notif.sampleId || notif.patientName) return;
      // Only fetch when sampleId looks like a real sample id or number (authenticated API call — keeps SSE Zero-PHI)
      void apiRequest(`/samples/${encodeURIComponent(notif.sampleId)}?includeDeltaCheck=false`)
        .then((sample) => {
          const pName = String(sample?.patient?.name || '').trim();
          const sNum = sample?.sampleNumber;
          if (!pName && sNum === undefined) return;
          const patchItem = (x: LanNotificationItem): LanNotificationItem => {
            if (x.id !== notif.id) return x;
            return {
              ...x,
              patientName: pName || x.patientName,
              sampleNumber: x.sampleNumber ?? sNum,
              body: pName ? `${pName} — ${x.body}` : x.body,
            };
          };
          setItems((prev) => prev.map(patchItem));
          setActiveToasts((prev) => prev.map(patchItem));
        })
        .catch(() => {});
    };

    const onLanEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<RawSseEventLike>)?.detail;
      if (!detail) return;
      const localWsId = getWorkstationId();
      const currentPrefs = prefsRef.current;
      const classified = classifyNetworkEventToNotification(detail, localWsId, currentPrefs);
      if (!classified) return;
      if (isDuplicateNotification(classified, itemsRef.current)) return;

      setItems((prev) => [classified, ...prev].slice(0, MAX_STORED_NOTIFICATIONS));
      setActiveToasts((prev) => [classified, ...prev].slice(0, 4));

      if (currentPrefs.soundEnabled) {
        playNotificationChime(
          classified.severity === 'urgent'
            ? 'urgent'
            : classified.severity === 'success'
              ? 'success'
              : 'normal'
        );
      }

      // Auto-dismiss non-urgent toasts after 7.5s; keep urgent/panic visible until acknowledged
      if (classified.severity !== 'urgent') {
        const timer = setTimeout(() => {
          toastTimersRef.current.delete(classified.id);
          setActiveToasts((prev) => prev.filter((t) => t.id !== classified.id));
        }, 7500);
        toastTimersRef.current.set(classified.id, timer);
      }

      // Desktop native notification when window is minimized/backgrounded
      if (
        currentPrefs.desktopNativeEnabled &&
        typeof document !== 'undefined' &&
        document.hidden &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        try {
          new Notification(classified.title, {
            body: classified.body,
            tag: classified.id,
          });
        } catch {}
      }

      enrichPatientNameIfPossible(classified);
    };

    window.addEventListener('labryo:event', onLanEvent);
    return () => {
      window.removeEventListener('labryo:event', onLanEvent);
      for (const timer of Array.from(toastTimersRef.current.values())) {
        clearTimeout(timer);
      }
      toastTimersRef.current.clear();
    };
  }, []);

  const unreadCount = useMemo(() => items.filter((i) => !i.read).length, [items]);

  const markAllRead = () => {
    setItems((prev) => prev.map((x) => ({ ...x, read: true })));
  };

  const clearAll = () => {
    setItems([]);
    setActiveToasts([]);
  };

  const requestDesktopPermissionIfNeeded = () => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      void Notification.requestPermission().catch(() => {});
    }
  };

  const getSeverityStyles = (severity: LanNotificationItem['severity']) => {
    if (severity === 'urgent') {
      return {
        border: '#dc2626',
        bg: 'rgba(127, 29, 29, 0.96)',
        accent: '#fca5a5',
        Icon: AlertTriangle,
      };
    }
    if (severity === 'success') {
      return {
        border: '#059669',
        bg: 'rgba(6, 78, 59, 0.96)',
        accent: '#6ee7b7',
        Icon: CheckCircle2,
      };
    }
    if (severity === 'warning') {
      return {
        border: '#d97706',
        bg: 'rgba(120, 53, 15, 0.96)',
        accent: '#fcd34d',
        Icon: AlertTriangle,
      };
    }
    return {
      border: '#0284c7',
      bg: 'rgba(15, 23, 42, 0.96)',
      accent: '#7dd3fc',
      Icon: Info,
    };
  };

  return (
    <>
      {/* 1. Floating LAN Live Notification Toasts (Top-Left, non-blocking) */}
      {activeToasts.length > 0 && (
        <div
          dir="rtl"
          aria-live="polite"
          style={{
            position: 'fixed',
            top: '56px',
            left: '14px',
            zIndex: 9400,
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            width: '340px',
            maxWidth: 'calc(100vw - 28px)',
            pointerEvents: 'none',
          }}
        >
          {activeToasts.map((item) => {
            const st = getSeverityStyles(item.severity);
            const SevIcon = st.Icon;
            return (
              <div
                key={item.id}
                style={{
                  pointerEvents: 'auto',
                  background: st.bg,
                  color: '#ffffff',
                  border: `1.5px solid ${st.border}`,
                  borderRadius: '11px',
                  padding: '10px 12px',
                  boxShadow: '0 10px 28px rgba(0,0,0,0.38)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '5px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '12.5px', fontWeight: 900 }}>
                    <SevIcon size={15} color={st.accent} style={{ flexShrink: 0 }} />
                    <span>{item.title}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => dismissToast(item.id)}
                    aria-label="إغلاق التنبيه"
                    style={{
                      background: 'rgba(255,255,255,0.12)',
                      border: 'none',
                      color: '#fff',
                      borderRadius: '6px',
                      width: '22px',
                      height: '22px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    <X size={13} />
                  </button>
                </div>
                <div style={{ fontSize: '11.5px', color: 'rgba(255,255,255,0.9)', lineHeight: 1.45 }}>
                  {item.body}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '2px' }}>
                  <span style={{ fontSize: '10px', color: 'rgba(255,255,255,0.65)', fontFamily: 'monospace' }}>
                    {formatNotifTime(item.timestamp)}
                  </span>
                  {item.sampleId && (
                    <button
                      type="button"
                      onClick={() => openSampleFromNotification(item)}
                      style={{
                        background: 'rgba(255,255,255,0.18)',
                        color: '#fff',
                        border: 'none',
                        borderRadius: '6px',
                        padding: '3px 9px',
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
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 2. Bell Trigger Button inside shared AppShell dock */}
      <div style={{ position: 'relative' }}>
        <button
          type="button"
          onClick={() => {
            setPanelOpen((prev) => !prev);
            requestDesktopPermissionIfNeeded();
          }}
          title={prefs.enabled ? 'تنبيهات الحاسبات المتصلة بالشبكة' : 'التنبيهات الشبكية مكتومة'}
          aria-label="تنبيهات الحاسبات المتصلة"
          style={{
            width: '40px',
            height: '40px',
            borderRadius: '12px',
            border: `1px solid ${unreadCount > 0 ? '#0284c7' : 'var(--border-color)'}`,
            backgroundColor: panelOpen ? '#0284c7' : 'var(--bg-card)',
            color: panelOpen ? '#ffffff' : prefs.enabled ? 'var(--text-main)' : 'var(--text-muted)',
            boxShadow: '0 6px 18px rgba(15, 23, 42, 0.2)',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            position: 'relative',
          }}
        >
          {prefs.enabled ? <Bell size={18} /> : <BellOff size={18} />}
          {unreadCount > 0 && (
            <span
              style={{
                position: 'absolute',
                top: '-5px',
                right: '-5px',
                minWidth: '18px',
                height: '18px',
                padding: '0 4px',
                borderRadius: '999px',
                backgroundColor: '#dc2626',
                color: '#ffffff',
                fontSize: '10px',
                fontWeight: 900,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontFamily: 'monospace',
                boxShadow: '0 2px 6px rgba(220,38,38,0.5)',
              }}
            >
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </button>

        {/* Popover Drawer */}
        {panelOpen && (
          <div
            dir="rtl"
            style={{
              position: 'fixed',
              bottom: '122px',
              left: '14px',
              width: '370px',
              maxWidth: 'calc(100vw - 28px)',
              maxHeight: '72vh',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '14px',
              boxShadow: '0 20px 50px rgba(0, 0, 0, 0.35)',
              zIndex: 9300,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
          >
            {/* Header */}
            <div
              style={{
                padding: '11px 14px',
                borderBottom: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-card-subtle)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                <Bell size={16} color="#0284c7" />
                <span style={{ fontSize: '13.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                  تنبيهات الشبكة الفورية
                </span>
                {unreadCount > 0 && (
                  <span
                    style={{
                      fontSize: '10.5px',
                      fontWeight: 800,
                      padding: '1px 7px',
                      borderRadius: '999px',
                      backgroundColor: 'rgba(2, 132, 199, 0.14)',
                      color: '#0284c7',
                    }}
                  >
                    {unreadCount} جديد
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <button
                  type="button"
                  onClick={() => updatePrefs((p) => ({ ...p, soundEnabled: !p.soundEnabled }))}
                  title={prefs.soundEnabled ? 'كتم صوت التنبيه' : 'تفعيل صوت التنبيه'}
                  style={{
                    width: '28px',
                    height: '28px',
                    borderRadius: '7px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: prefs.soundEnabled ? '#0f766e' : 'var(--text-muted)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                  }}
                >
                  {prefs.soundEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
                </button>
                <button
                  type="button"
                  onClick={() => setShowPrefs((prev) => !prev)}
                  title="تخصيص تنبيهات هذه الحاسبة"
                  style={{
                    width: '28px',
                    height: '28px',
                    borderRadius: '7px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: showPrefs ? '#0284c7' : 'var(--bg-input)',
                    color: showPrefs ? '#fff' : 'var(--text-main)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                  }}
                >
                  <SlidersHorizontal size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => setPanelOpen(false)}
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

            {/* Per-workstation Preferences Section */}
            {showPrefs ? (
              <div style={{ padding: '12px 14px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-muted)' }}>
                  تخصيص التنبيهات لهذه الحاسبة فقط:
                </div>

                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', fontWeight: 800, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={prefs.enabled}
                    onChange={(e) => updatePrefs((p) => ({ ...p, enabled: e.target.checked }))}
                  />
                  <span>تفعيل نظام التنبيهات الفورية على هذه الحاسبة</span>
                </label>

                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={prefs.suppressSelf}
                    onChange={(e) => updatePrefs((p) => ({ ...p, suppressSelf: e.target.checked }))}
                  />
                  <span>عدم إظهار التنبيه للإجراءات التي أنفّذها من نفس هذه الحاسبة</span>
                </label>

                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={prefs.desktopNativeEnabled}
                    onChange={(e) => {
                      updatePrefs((p) => ({ ...p, desktopNativeEnabled: e.target.checked }));
                      if (e.target.checked) requestDesktopPermissionIfNeeded();
                    }}
                  />
                  <span>إرسال إشعار سطح المكتب (ويندوز) عند تصغير النافذة</span>
                </label>

                <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-muted)' }}>
                    أنواع التنبيهات المفعّلة:
                  </div>
                  {(Object.keys(NOTIFICATION_CATEGORY_META) as LanNotificationCategory[]).map((cat) => (
                    <label
                      key={cat}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '8px',
                        padding: '6px 8px',
                        borderRadius: '8px',
                        border: '1px solid var(--border-color)',
                        backgroundColor: prefs.categories[cat] ? 'rgba(2, 132, 199, 0.08)' : 'var(--bg-input)',
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={prefs.categories[cat]}
                        onChange={(e) =>
                          updatePrefs((p) => ({
                            ...p,
                            categories: { ...p.categories, [cat]: e.target.checked },
                          }))
                        }
                        style={{ marginTop: '2px' }}
                      />
                      <div>
                        <div style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-main)' }}>
                          {NOTIFICATION_CATEGORY_META[cat].labelAr}
                        </div>
                        <div style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                          {NOTIFICATION_CATEGORY_META[cat].shortDescAr}
                        </div>
                      </div>
                    </label>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {items.length > 0 && (
                  <div
                    style={{
                      padding: '6px 12px',
                      borderBottom: '1px solid var(--border-color)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: '11px',
                    }}
                  >
                    <button
                      type="button"
                      onClick={markAllRead}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: '#0284c7',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      <CheckCheck size={13} />
                      <span>تعيين الكل كمقروء</span>
                    </button>
                    <button
                      type="button"
                      onClick={clearAll}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'var(--text-muted)',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      <Trash2 size={12} />
                      <span>مسح السجل</span>
                    </button>
                  </div>
                )}

                <div style={{ overflowY: 'auto', maxHeight: '420px', padding: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {items.length === 0 ? (
                    <div style={{ padding: '28px 14px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '12px' }}>
                      لا توجد تنبيهات واردة حتى الآن. ستظهر هنا فور تسجيل مريض جديد أو اكتمال نتيجة من أي حاسبة متصلة.
                    </div>
                  ) : (
                    items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => openSampleFromNotification(item)}
                        style={{
                          textAlign: 'right',
                          width: '100%',
                          padding: '9px 10px',
                          borderRadius: '9px',
                          border: `1px solid ${item.read ? 'var(--border-color)' : item.severity === 'urgent' ? 'rgba(220,38,38,0.55)' : 'rgba(2,132,199,0.4)'}`,
                          backgroundColor: item.read
                            ? 'var(--bg-input)'
                            : item.severity === 'urgent'
                              ? 'rgba(220,38,38,0.08)'
                              : 'rgba(2,132,199,0.08)',
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '3px',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                          <span style={{ fontSize: '12px', fontWeight: 900, color: 'var(--text-main)' }}>
                            {item.title}
                          </span>
                          <span style={{ fontSize: '10px', color: 'var(--text-muted)', fontFamily: 'monospace', flexShrink: 0 }}>
                            {formatNotifTime(item.timestamp)}
                          </span>
                        </div>
                        <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', lineHeight: 1.4 }}>
                          {item.body}
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </>
  );
}
