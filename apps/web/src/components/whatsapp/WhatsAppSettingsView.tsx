'use client';

import React, { useEffect, useState, useCallback, useRef } from 'react';
import dynamicImport from 'next/dynamic';
import { RefreshCw, MessageCircle } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { useToast } from '../Toast';
import { useLab } from '../LabContext';

const WhatsAppOutboxPanel = dynamicImport(() => import('./WhatsAppOutboxPanel'), {
  ssr: false,
  loading: () => (
    <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px', fontWeight: 700 }}>
      جاري تحميل مراقب صندوق صادر واتساب...
    </div>
  ),
});

export default function WhatsAppSettingsView() {
  const toast = useToast();
  const { labProfile, applyServerSettingsSnapshot } = useLab();

  const [waStatus, setWaStatus] = useState<{
    connected: boolean;
    status: 'DISCONNECTED' | 'PAIRING' | 'RECONNECTING' | 'CONNECTED';
    user?: string;
    userName?: string;
    qrDataUrl?: string;
    hasSavedSession?: boolean;
    lastError?: string;
  }>({
    connected: false,
    status: 'DISCONNECTED',
  });
  const waStatusRef = useRef(waStatus);
  waStatusRef.current = waStatus;
  const [waLoading, setWaLoading] = useState(false);
  const [waAutoSend, setWaAutoSend] = useState<boolean>(Boolean(labProfile?.whatsappAutoSendEnabled));
  const wasActivelyScanningQrRef = useRef<boolean>(false);
  const hasNotifiedWaConnectRef = useRef<boolean>(false);

  const pendingSettingsPatchRef = useRef<Record<string, any>>({});
  const settingsSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSettingsWaitersRef = useRef<Array<{ resolve: () => void; reject: (err: any) => void }>>([]);

  useEffect(() => {
    if (labProfile?.whatsappAutoSendEnabled !== undefined) {
      setWaAutoSend(Boolean(labProfile.whatsappAutoSendEnabled));
    }
  }, [labProfile?.whatsappAutoSendEnabled]);

  const queueSettingsPatchSave = useCallback(
    (patch: Record<string, any>) => {
      pendingSettingsPatchRef.current = {
        ...pendingSettingsPatchRef.current,
        ...patch,
      };
      if (settingsSaveTimerRef.current) {
        clearTimeout(settingsSaveTimerRef.current);
      }
      return new Promise<void>((resolve, reject) => {
        pendingSettingsWaitersRef.current.push({ resolve, reject });
        settingsSaveTimerRef.current = setTimeout(async () => {
          settingsSaveTimerRef.current = null;
          const payload = { ...pendingSettingsPatchRef.current };
          const waiters = pendingSettingsWaitersRef.current.splice(0);
          pendingSettingsPatchRef.current = {};
          try {
            const saved = await apiRequest('/settings', 'POST', payload);
            if (saved && typeof saved === 'object') {
              applyServerSettingsSnapshot(saved);
            }
            waiters.forEach((w) => w.resolve());
          } catch (err) {
            waiters.forEach((w) => w.reject(err));
          }
        }, 250);
      });
    },
    [applyServerSettingsSnapshot]
  );

  useEffect(() => {
    return () => {
      if (settingsSaveTimerRef.current) {
        clearTimeout(settingsSaveTimerRef.current);
        settingsSaveTimerRef.current = null;
      }
      const payload = { ...pendingSettingsPatchRef.current };
      pendingSettingsPatchRef.current = {};
      if (Object.keys(payload).length > 0 && typeof fetch === 'function') {
        fetch('/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          credentials: 'same-origin',
          keepalive: true,
        }).catch(() => {});
      }
    };
  }, []);

  const broadcastWaStatus = (
    connected: boolean,
    status?: 'DISCONNECTED' | 'PAIRING' | 'RECONNECTING' | 'CONNECTED'
  ) => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('labryo:whatsapp-status', {
          detail: {
            connected,
            status: status || (connected ? 'CONNECTED' : 'DISCONNECTED'),
            _fromSettingsView: true,
          },
        })
      );
    }
  };

  const fetchWaStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/whatsapp/status', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const nowConnected = Boolean(data?.connected);
      const resolvedStatus: 'DISCONNECTED' | 'PAIRING' | 'RECONNECTING' | 'CONNECTED' =
        data?.status === 'PAIRING' ||
        data?.status === 'RECONNECTING' ||
        data?.status === 'CONNECTED' ||
        data?.status === 'DISCONNECTED'
          ? data.status
          : nowConnected
            ? 'CONNECTED'
            : 'DISCONNECTED';
      broadcastWaStatus(nowConnected, resolvedStatus);
      setWaStatus((prev) => {
        const wasConnected = prev.connected;
        const qrPresent = Boolean(data?.qrDataUrl || data?.qr);

        if (!nowConnected && qrPresent) {
          wasActivelyScanningQrRef.current = true;
        }

        if (
          !wasConnected &&
          nowConnected &&
          wasActivelyScanningQrRef.current &&
          !hasNotifiedWaConnectRef.current
        ) {
          hasNotifiedWaConnectRef.current = true;
          wasActivelyScanningQrRef.current = false;
          toast.success('تم ربط حساب واتساب ويب بنجاح وحفظ الجلسة دائماً ✓');
        }
        return {
          connected: nowConnected,
          status: resolvedStatus,
          user: data?.user,
          userName: data?.userName,
          qrDataUrl: data?.qrDataUrl || data?.qr,
          hasSavedSession: Boolean(data?.hasSavedSession),
          lastError: nowConnected || qrPresent ? undefined : data?.lastError || undefined,
        };
      });
    } catch {}
  }, [toast]);

  // Read passive WhatsApp status on mount — NEVER auto-trigger POST /api/whatsapp/connect (Baileys)!
  useEffect(() => {
    void fetchWaStatus();
  }, [fetchWaStatus]);

  // Subscribe to SSE-dispatched WhatsApp status transitions for immediate UI updates
  useEffect(() => {
    const onExternalWaStatus = (e: Event) => {
      const detail = (
        e as CustomEvent<{
          connected?: boolean;
          status?: string;
          reconnecting?: boolean;
          user?: string;
          userName?: string;
          hasSavedSession?: boolean;
          lastError?: string;
          _fromSettingsView?: boolean;
        }>
      )?.detail;
      if (!detail || detail._fromSettingsView) return;

      const prev = waStatusRef.current;
      const nextConnected =
        typeof detail.connected === 'boolean' ? detail.connected : prev.connected;
      const nextStatus: 'DISCONNECTED' | 'PAIRING' | 'RECONNECTING' | 'CONNECTED' =
        detail.status === 'PAIRING' ||
        detail.status === 'RECONNECTING' ||
        detail.status === 'CONNECTED' ||
        detail.status === 'DISCONNECTED'
          ? detail.status
          : detail.reconnecting
            ? 'RECONNECTING'
            : nextConnected
              ? 'CONNECTED'
              : 'DISCONNECTED';

      if (
        !prev.connected &&
        nextConnected &&
        wasActivelyScanningQrRef.current &&
        !hasNotifiedWaConnectRef.current
      ) {
        hasNotifiedWaConnectRef.current = true;
        wasActivelyScanningQrRef.current = false;
        toast.success('تم ربط حساب واتساب ويب بنجاح وحفظ الجلسة دائماً ✓');
      }

      setWaStatus((cur) => ({
        ...cur,
        connected: nextConnected,
        status: nextStatus,
        ...(detail.user !== undefined ? { user: detail.user } : {}),
        ...(detail.userName !== undefined ? { userName: detail.userName } : {}),
        ...(detail.hasSavedSession !== undefined
          ? { hasSavedSession: Boolean(detail.hasSavedSession) }
          : {}),
        ...(nextConnected
          ? { qrDataUrl: undefined, lastError: undefined }
          : detail.lastError !== undefined
            ? { lastError: detail.lastError || undefined }
            : {}),
      }));

      const connectedFlipped = nextConnected !== prev.connected;
      const reconnectingStarted =
        nextStatus === 'RECONNECTING' && prev.status !== 'RECONNECTING';
      if (connectedFlipped || reconnectingStarted) {
        void fetchWaStatus();
      }
    };

    window.addEventListener('labryo:whatsapp-status', onExternalWaStatus);
    return () => window.removeEventListener('labryo:whatsapp-status', onExternalWaStatus);
  }, [fetchWaStatus, toast]);

  // Poll WhatsApp status while actively pairing QR, auto-reconnecting, or connected on this page
  useEffect(() => {
    const isActivelyPairing = waStatus.status === 'PAIRING';
    const isReconnecting = waStatus.status === 'RECONNECTING';
    const isConnected = waStatus.connected;
    if (!isActivelyPairing && !isReconnecting && !isConnected) return;
    const intervalMs = isActivelyPairing ? 2500 : isReconnecting ? 4000 : 12000;
    const timer = setInterval(() => {
      void fetchWaStatus();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [waStatus.status, waStatus.connected, fetchWaStatus]);

  const handleConnectWhatsApp = async (forceRestart = false, silent = false) => {
    setWaLoading(true);
    try {
      const res = await fetch('/api/whatsapp/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceRestart }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errMsg = data?.lastError || data?.message || 'تعذر بدء جلسة ربط واتساب ويب';
        broadcastWaStatus(false, 'DISCONNECTED');
        setWaStatus((prev) => ({
          ...prev,
          connected: false,
          status: 'DISCONNECTED',
          qrDataUrl: undefined,
          lastError: errMsg,
        }));
        if (!silent) {
          toast.error(errMsg);
        }
        return;
      }
      const qrUrl = data?.qrDataUrl || data?.qr;
      const nowConnected = Boolean(data?.connected);
      const nextStatus: 'DISCONNECTED' | 'PAIRING' | 'RECONNECTING' | 'CONNECTED' =
        data?.status === 'PAIRING' ||
        data?.status === 'RECONNECTING' ||
        data?.status === 'CONNECTED' ||
        data?.status === 'DISCONNECTED'
          ? data.status
          : nowConnected
            ? 'CONNECTED'
            : 'PAIRING';
      broadcastWaStatus(nowConnected, nextStatus);
      if (!nowConnected && qrUrl) {
        wasActivelyScanningQrRef.current = true;
        hasNotifiedWaConnectRef.current = false;
      }
      setWaStatus({
        connected: nowConnected,
        status: nextStatus,
        user: data?.user,
        userName: data?.userName,
        qrDataUrl: qrUrl,
        hasSavedSession: Boolean(data?.hasSavedSession),
        lastError: nowConnected || qrUrl ? undefined : data?.lastError || undefined,
      });
      if (!silent) {
        if (nowConnected) {
          toast.success('حساب واتساب ويب متصل ونشط بالفعل ✓');
        } else if (qrUrl) {
          toast.info('تم توليد الباركود (QR) — امسحه من تطبيق واتساب في هاتفك للربط');
        } else if (data?.lastError) {
          toast.error(data.lastError);
        } else {
          toast.info('جاري تجهيز اتصال واتساب، سيظهر الرمز خلال ثوانٍ معدودة...');
        }
      }
    } catch (err: any) {
      if (!silent) {
        toast.error(err?.message || 'تعذر بدء جلسة ربط واتساب ويب');
      }
    } finally {
      setWaLoading(false);
    }
  };

  const handleLogoutWhatsApp = async () => {
    setWaLoading(true);
    try {
      await fetch('/api/whatsapp/logout', { method: 'POST' });
      wasActivelyScanningQrRef.current = false;
      hasNotifiedWaConnectRef.current = false;
      broadcastWaStatus(false, 'DISCONNECTED');
      setWaStatus({
        connected: false,
        status: 'DISCONNECTED',
        user: undefined,
        userName: undefined,
        qrDataUrl: undefined,
        hasSavedSession: false,
      });
      toast.info('تم فصل حساب واتساب ومسح الجلسة المحفوظة');
    } catch (err: any) {
      toast.error(err?.message || 'تعذر فصل حساب واتساب');
    } finally {
      setWaLoading(false);
    }
  };

  const handleToggleWaAutoSend = async (nextVal: boolean) => {
    setWaAutoSend(nextVal);
    try {
      await queueSettingsPatchSave({ whatsappAutoSendEnabled: nextVal });
      if (nextVal) {
        toast.success('تم تفعيل الإرسال التلقائي للنتائج عبر واتساب فور اكتمالها وحفظها ✓');
      } else {
        toast.info('تم إيقاف الإرسال التلقائي عبر واتساب');
      }
    } catch (err: any) {
      setWaAutoSend(!nextVal);
      toast.error(err?.message || 'تعذر حفظ إعداد الإرسال التلقائي');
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
      {/* Top Page Header */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '10px 16px 8px 16px',
          backgroundColor: 'var(--bg-primary)',
          flexShrink: 0,
          flexWrap: 'wrap',
          gap: '10px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              width: '36px',
              height: '36px',
              borderRadius: '10px',
              backgroundColor: 'rgba(22, 163, 74, 0.14)',
              color: '#16a34a',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <MessageCircle size={19} />
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: '16.5px', fontWeight: 900, color: 'var(--text-main)' }}>
              ربط الواتساب وإرسال النتائج
            </h1>
            <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
              ربط حساب واتساب المختبر بالباركود (QR)، الإرسال التلقائي، ومتابعة صندوق الصادر
            </div>
          </div>
        </div>

        <span
          style={{
            padding: '6px 14px',
            borderRadius: '999px',
            backgroundColor: waStatus.connected
              ? '#dcfce7'
              : waStatus.status === 'PAIRING' || waStatus.status === 'RECONNECTING'
                ? '#fef3c7'
                : 'var(--bg-card)',
            border: waStatus.connected
              ? '1px solid #86efac'
              : waStatus.status === 'RECONNECTING'
                ? '1px solid #fcd34d'
                : '1px solid var(--border-color)',
            color: waStatus.connected
              ? '#15803d'
              : waStatus.status === 'PAIRING' || waStatus.status === 'RECONNECTING'
                ? '#b45309'
                : 'var(--text-muted)',
            fontSize: '12.5px',
            fontWeight: 900,
          }}
        >
          {waStatus.connected
            ? '✓ متصل ومحفوظ دائماً'
            : waStatus.status === 'RECONNECTING'
              ? '⏳ جاري استعادة الاتصال تلقائياً...'
              : waStatus.status === 'PAIRING'
                ? '⏳ بانتظار مسح الباركود من هاتفك...'
                : 'غير مرتبط'}
        </span>
      </header>

      {/* Scrollable Workspace */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '8px 16px 20px 16px',
          minHeight: 0,
        }}
      >
        <div
          style={{
            maxWidth: '1040px',
            width: '100%',
            margin: '4px auto',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
          }}
        >
          <div
            style={{
              width: '100%',
              backgroundColor: 'var(--bg-card)',
              border: '2px solid #16a34a',
              borderRadius: '16px',
              padding: '24px',
              display: 'flex',
              flexDirection: 'column',
              gap: '20px',
              boxShadow: '0 8px 28px rgba(22, 163, 74, 0.12)',
              boxSizing: 'border-box',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <div
                  style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: '12px',
                    backgroundColor: '#dcfce7',
                    color: '#15803d',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '24px',
                  }}
                >
                  💬
                </div>
                <div>
                  <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 900, color: 'var(--text-main)' }}>
                    ربط حساب واتساب ويب بالباركود (QR Code) والإرسال التلقائي
                  </h2>
                  <div style={{ fontSize: '13px', color: 'var(--text-muted)', fontWeight: 600, marginTop: '3px' }}>
                    اربط رقم المختبر لمرة واحدة عبر مسح الباركود، وسيبقى الحساب محفوظاً لإرسال النتائج تلقائياً بعد حفظها
                  </div>
                </div>
              </div>
            </div>

            {/* Auto-Send Toggle Switch */}
            <div
              style={{
                padding: '16px 18px',
                borderRadius: '12px',
                backgroundColor: waAutoSend ? 'rgba(22, 163, 74, 0.08)' : 'var(--bg-input)',
                border: waAutoSend ? '1.5px solid rgba(22, 163, 74, 0.4)' : '1px solid var(--border-color)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '16px',
              }}
            >
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: '15px', fontWeight: 900, color: 'var(--text-main)' }}>
                  تفعيل الإرسال التلقائي عبر واتساب بعد حفظ النتيجة
                </div>
                <div style={{ fontSize: '12.5px', color: 'var(--text-muted)', marginTop: '4px', lineHeight: 1.5 }}>
                  بمجرد اكتمال إدخال نتائج الفحوصات للمريض والضغط على زر <b>حفظ النتيجة</b>، سيقوم البرنامج تلقائياً بتجهيز صورة التقرير الطبي وإرسالها فوراً إلى رقم واتساب المريض دون أي خطوة إضافية.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={waAutoSend}
                onClick={() => handleToggleWaAutoSend(!waAutoSend)}
                style={{
                  width: '56px',
                  height: '30px',
                  borderRadius: '999px',
                  border: 'none',
                  backgroundColor: waAutoSend ? '#16a34a' : '#94a3b8',
                  position: 'relative',
                  cursor: 'pointer',
                  transition: 'background-color 0.2s ease',
                  flexShrink: 0,
                  padding: 0,
                }}
              >
                <span
                  style={{
                    position: 'absolute',
                    top: '3px',
                    left: waAutoSend ? '29px' : '3px',
                    width: '24px',
                    height: '24px',
                    borderRadius: '50%',
                    backgroundColor: '#ffffff',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.25)',
                    transition: 'left 0.2s ease',
                  }}
                />
              </button>
            </div>

            {/* QR Barcode Display or Connected Account Box */}
            {waStatus.connected ? (
              <div
                style={{
                  padding: '20px',
                  borderRadius: '12px',
                  backgroundColor: '#f0fdf4',
                  border: '1.5px solid #86efac',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '16px',
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <div style={{ fontSize: '16px', fontWeight: 900, color: '#166534' }}>
                    ✓ حساب واتساب المختبر مرتبط ونشط الآن (الجلسة محفوظة تلقائياً)
                  </div>
                  <div style={{ fontSize: '13.5px', color: '#15803d', fontWeight: 700, marginTop: '6px' }}>
                    الرقم المرتبط:{' '}
                    <span dir="ltr" style={{ unicodeBidi: 'isolate', fontWeight: 900 }}>
                      +{waStatus.user || 'متصل'}
                    </span>
                    {waStatus.userName ? ` (${waStatus.userName})` : ''}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleLogoutWhatsApp}
                  disabled={waLoading}
                  style={{
                    padding: '10px 18px',
                    borderRadius: '8px',
                    border: '1px solid #fca5a5',
                    backgroundColor: '#fef2f2',
                    color: '#dc2626',
                    fontSize: '13px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  {waLoading ? 'جاري الفصل...' : 'إلغاء الربط / تغيير رقم الواتساب'}
                </button>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {!waStatus.qrDataUrl && waStatus.lastError && (
                  <div
                    role="alert"
                    style={{
                      padding: '12px 14px',
                      borderRadius: '10px',
                      border: '1px solid #fecaca',
                      backgroundColor: '#fef2f2',
                      color: '#991b1b',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      lineHeight: 1.6,
                    }}
                  >
                    ⚠️ {waStatus.lastError}
                  </div>
                )}

                <div
                  style={{
                    padding: '20px',
                    borderRadius: '12px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '28px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div
                    style={{
                      width: '250px',
                      height: '250px',
                      padding: '12px',
                      backgroundColor: '#ffffff',
                      borderRadius: '14px',
                      border: '3px solid #16a34a',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      boxShadow: '0 4px 14px rgba(0,0,0,0.06)',
                    }}
                  >
                    {waStatus.qrDataUrl ? (
                      <img
                        src={waStatus.qrDataUrl}
                        alt="WhatsApp Web QR Code"
                        style={{ width: '226px', height: '226px', display: 'block' }}
                      />
                    ) : (
                      <div style={{ textAlign: 'center', color: '#475569', padding: '16px', fontSize: '13px', fontWeight: 700 }}>
                        {waStatus.status === 'RECONNECTING'
                          ? '⏳ جاري استعادة الاتصال تلقائياً بالجلسة المحفوظة...'
                          : waLoading || waStatus.status === 'PAIRING'
                            ? '⏳ جاري الاتصال وتوليد رمز الباركود (QR)... يرجى الانتظار ثوانٍ معدودة'
                            : 'اضغط زر توليد الباركود بالأسفل'}
                      </div>
                    )}
                  </div>

                  <div style={{ flex: 1, minWidth: '240px', fontSize: '14px', lineHeight: 1.9 }}>
                    <div style={{ fontWeight: 900, fontSize: '16px', color: '#15803d', marginBottom: '8px' }}>
                      خطوات ربط واتساب المختبر بالباركود:
                    </div>
                    <div>1. افتح تطبيق <b>واتساب (WhatsApp)</b> في هاتف المختبر.</div>
                    <div>2. اضغط على القائمة <b>(⋮)</b> أو <b>الإعدادات</b> ثم اختر <b>الأجهزة المرتبطة (Linked Devices)</b>.</div>
                    <div>3. اضغط على <b>ربط جهاز (Link a Device)</b> ووجّه الكاميرا نحو هذا الباركود.</div>
                    <div style={{ fontSize: '12.5px', color: 'var(--text-muted)', marginTop: '8px', fontWeight: 700 }}>
                      🔒 بمجرد المسح سيتم حفظ الجلسة داخل البرنامج تلقائياً ولن تحتاج لمسح الباركود مرة أخرى.
                    </div>

                    <div style={{ marginTop: '14px' }}>
                      <button
                        type="button"
                        onClick={() => handleConnectWhatsApp(Boolean(waStatus.qrDataUrl))}
                        disabled={waLoading}
                        style={{
                          padding: '10px 18px',
                          borderRadius: '8px',
                          border: 'none',
                          backgroundColor: '#16a34a',
                          color: '#ffffff',
                          fontSize: '13px',
                          fontWeight: 800,
                          cursor: waLoading ? 'wait' : 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '8px',
                        }}
                      >
                        <RefreshCw size={15} className={waLoading ? 'animate-spin' : ''} />
                        <span>
                          {waLoading
                            ? 'جاري توليد الباركود...'
                            : waStatus.qrDataUrl
                              ? 'تحديث / إعادة توليد الباركود (QR)'
                              : 'اتصال واتساب (توليد الباركود QR)'}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* WhatsApp Outbox Monitor Panel (Lazy Loaded) */}
          <WhatsAppOutboxPanel waConnected={waStatus.connected} />
        </div>
      </div>
    </div>
  );
}
