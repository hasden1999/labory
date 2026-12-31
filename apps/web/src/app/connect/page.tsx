'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useLab } from '../../components/LabContext';
import { formatSupervisorsInline, resolveLabSupervisors } from '../../lib/supervisors';
import {
  Wifi,
  Smartphone,
  Monitor,
  Apple,
  Download,
  Copy,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  ShieldCheck,
  Zap,
  ArrowRight,
  Clock,
  Laptop,
  Building2,
  MoreVertical,
  Share,
  PlusSquare,
  X,
} from 'lucide-react';

export default function ConnectPage() {
  const { labProfile } = useLab();
  const [serverInfo, setServerInfo] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [deviceToken, setDeviceToken] = useState<string | null>(null);
  const [pairingStatus, setPairingStatus] = useState<'IDLE' | 'REQUESTING' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED'>('IDLE');
  const [pairCode, setPairCode] = useState<string>('');
  const [requestId, setRequestId] = useState<string>('');
  const [deviceName, setDeviceName] = useState<string>('');
  const [installPromptEvent, setInstallPromptEvent] = useState<any>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [showInstallGuideModal, setShowInstallGuideModal] = useState(false);
  const [activeTab, setActiveTab] = useState<'WINDOWS' | 'ANDROID' | 'IOS'>('WINDOWS');
  const [pingLatency, setPingLatency] = useState<number | null>(null);
  const [pinging, setPinging] = useState(false);
  const [originUrl, setOriginUrl] = useState<string>('');
  const [enterLabNotice, setEnterLabNotice] = useState<string>('');
  const [isThinClientDesktop, setIsThinClientDesktop] = useState<boolean>(false);
  const [isVerifiedLoopback, setIsVerifiedLoopback] = useState<boolean>(false);
  const [thinClientAvailability, setThinClientAvailability] = useState<{
    available: boolean;
    onlineAvailable?: boolean;
    localAvailable?: boolean;
    modern: {
      fileName: string;
      sizeMb: string;
      version: string;
      downloadUrl: string;
      onlineDownloadUrl?: string | null;
      localDownloadUrl?: string | null;
      source?: 'remote' | 'local';
    } | null;
    win7: {
      fileName: string;
      sizeMb: string;
      version: string;
      downloadUrl: string;
      onlineDownloadUrl?: string | null;
      localDownloadUrl?: string | null;
      source?: 'remote' | 'local';
    } | null;
    win7Ia32: {
      fileName: string;
      sizeMb: string;
      version: string;
      downloadUrl: string;
      onlineDownloadUrl?: string | null;
      localDownloadUrl?: string | null;
      source?: 'remote' | 'local';
    } | null;
  } | null>(null);
  const [isLegacyWindows, setIsLegacyWindows] = useState<boolean>(false);
  const pairingCardRef = useRef<HTMLDivElement | null>(null);

  const isLocalHostBrowser = () => {
    if (typeof window === 'undefined') return false;
    const h = window.location.hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
  };

  const persistApprovedToken = (token: string, device?: any) => {
    setDeviceToken(token);
    setPairingStatus('APPROVED');
    setEnterLabNotice('');
    try {
      localStorage.setItem('labryo_device_token', token);
      localStorage.removeItem('labryo_pending_request_id');
      localStorage.removeItem('labryo_pending_pair_code');
    } catch {}
    document.cookie = `labryo_device_token=${token}; path=/; max-age=31536000; SameSite=Lax`;
    if (device) {
      window.dispatchEvent(new CustomEvent('labryo:device-paired', { detail: device }));
    }
  };

  // 1. Initial Device & Token Check + Auto-Pairing / Pending Request on LAN
  useEffect(() => {
    if (typeof window === 'undefined') return;

    setOriginUrl(window.location.origin);

    const ua = navigator.userAgent.toLowerCase();
    const isTouchDevice = (navigator.maxTouchPoints || 0) > 0;
    let detectedPlatform: 'windows' | 'android' | 'ios' | 'other' = 'other';
    if (ua.includes('iphone') || ua.includes('ipad') || ua.includes('ipod') || (ua.includes('macintosh') && isTouchDevice)) {
      setActiveTab('IOS');
      detectedPlatform = 'ios';
    } else if (ua.includes('android') || (isTouchDevice && !ua.includes('windows'))) {
      setActiveTab('ANDROID');
      detectedPlatform = 'android';
    } else {
      setActiveTab('WINDOWS');
      detectedPlatform = 'windows';
      if (/windows nt 6\.[123]/i.test(ua)) {
        setIsLegacyWindows(true);
      }
    }

    const defaultName =
      detectedPlatform === 'windows'
        ? 'كمبيوتر ويندوز فرعي'
        : detectedPlatform === 'android'
        ? 'هاتف أندرويد'
        : ua.includes('ipad') || (ua.includes('macintosh') && isTouchDevice)
        ? 'جهاز آيباد'
        : detectedPlatform === 'ios'
        ? 'هاتف آيفون'
        : 'جهاز فرعي بالشبكة';
    setDeviceName(defaultName);

    // Check if URL has ?install=1
    if (window.location.search.includes('install=1')) {
      setShowInstallGuideModal(true);
    }

    // Verify server-side loopback or existing device token (localStorage / HttpOnly cookie),
    // resume pending request, or create a pairing request.
    const initPairing = async () => {
      const stored = localStorage.getItem('labryo_device_token');
      try {
        const vRes = await fetch('/api/network/pair', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'verify', ...(stored ? { token: stored } : {}) }),
        });
        const vData = await vRes.json().catch(() => null);
        if (vRes.ok && vData?.valid) {
          if (vData?.isLoopback && isLocalHostBrowser()) {
            setIsVerifiedLoopback(true);
            setPairingStatus('APPROVED');
            try {
              localStorage.removeItem('labryo_device_token');
              localStorage.removeItem('labryo_pending_request_id');
              localStorage.removeItem('labryo_pending_pair_code');
            } catch {}
            return;
          }
          const activeToken = vData?.device?.token || stored;
          if (activeToken) {
            persistApprovedToken(activeToken, vData?.device);
            return;
          }
        }
        if (stored && vRes.ok && vData?.valid === false) {
          localStorage.removeItem('labryo_device_token');
        }
      } catch {}

      // Check if this browser already has an active pending pairing request
      const savedReqId = localStorage.getItem('labryo_pending_request_id');
      const savedCode = localStorage.getItem('labryo_pending_pair_code') || '';
      if (savedReqId) {
        try {
          const cRes = await fetch('/api/network/pair', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'check', requestId: savedReqId }),
          });
          const cData = await cRes.json();
          if (cData?.status === 'APPROVED' && cData?.device?.token) {
            persistApprovedToken(cData.device.token, cData.device);
            return;
          }
          if (cData?.status === 'PENDING' && savedCode) {
            setRequestId(savedReqId);
            setPairCode(savedCode);
            setPairingStatus('PENDING');
            return;
          }
        } catch {}
        localStorage.removeItem('labryo_pending_request_id');
        localStorage.removeItem('labryo_pending_pair_code');
      }

      // Try automatic LAN pairing if enabled, otherwise immediately open a pending request for admin approval
      try {
        setPairingStatus('REQUESTING');
        const res = await fetch('/api/network/pair', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'auto_pair',
            name: defaultName,
            platform: detectedPlatform,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.success && data?.device?.token) {
            persistApprovedToken(data.device.token, data.device);
            return;
          }
        }

        // Fallback: automatically create a manual pairing request so the 6-digit code appears on the main PC right away
        const reqRes = await fetch('/api/network/pair', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'request',
            name: defaultName,
            platform: detectedPlatform,
          }),
        });
        const reqData = await reqRes.json();
        if (reqData?.success && reqData?.requestId) {
          setPairCode(reqData.code);
          setRequestId(reqData.requestId);
          setPairingStatus('PENDING');
          try {
            localStorage.setItem('labryo_pending_request_id', reqData.requestId);
            localStorage.setItem('labryo_pending_pair_code', reqData.code);
          } catch {}
        } else {
          setPairingStatus('IDLE');
        }
      } catch {
        setPairingStatus('IDLE');
      }
    };

    initPairing();

    // Listen for PWA beforeinstallprompt
    const handleBeforeInstall = (e: any) => {
      e.preventDefault();
      setInstallPromptEvent(e);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);

    // Check if running in standalone mode (already installed) or inside Labryo Electron Thin Client
    if (window.matchMedia('(display-mode: standalone)').matches || (window.navigator as any).standalone) {
      setIsInstalled(true);
    }

    const desktopLanClient = (window as any).electronDesktop?.lanClient;
    if (desktopLanClient && typeof desktopLanClient.getState === 'function') {
      desktopLanClient
        .getState()
        .then((st: any) => {
          if (st && st.success && st.isLanClientMode) {
            setIsThinClientDesktop(true);
            setIsInstalled(true);
          }
        })
        .catch(() => {});
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
    };
  }, []);

  // 2. Load Server Info
  const fetchServerStatus = async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/network/status', { cache: 'no-store' });
      const data = await res.json();
      if (data.success) {
        setServerInfo(data);
      }
    } catch (e) {
      console.error('Failed to load server info:', e);
    } finally {
      setLoading(false);
    }
  };

  // Decoupled from web-only server releases: always fall back to the latest verified published Thin Client
  // before live GitHub metadata hydrates (live /api/network/shortcut?format=thin_client_status overrides this).
  const fallbackThinClientVersion = '2.5.6';
  const defaultOnlineModernUrl = `https://github.com/hasden1999/lab-releases/releases/download/v${fallbackThinClientVersion}/Labryo.LIMS.Client.Setup.${fallbackThinClientVersion}.exe`;
  const defaultOnlineWin7Url = `https://github.com/hasden1999/lab-releases/releases/download/v${fallbackThinClientVersion}/Labryo.LIMS.Client.Win7-x64.Setup.${fallbackThinClientVersion}.exe`;

  const resolvedModernDownloadUrl =
    thinClientAvailability?.modern?.onlineDownloadUrl ||
    thinClientAvailability?.modern?.downloadUrl ||
    defaultOnlineModernUrl;
  const resolvedWin7DownloadUrl =
    thinClientAvailability?.win7?.onlineDownloadUrl ||
    thinClientAvailability?.win7?.downloadUrl ||
    defaultOnlineWin7Url;
  const resolvedPrimaryWindowsDownloadUrl = isLegacyWindows
    ? resolvedWin7DownloadUrl
    : resolvedModernDownloadUrl;
  const resolvedPrimaryWindowsFileName = isLegacyWindows
    ? thinClientAvailability?.win7?.fileName || `Labryo.LIMS.Client.Win7-x64.Setup.${fallbackThinClientVersion}.exe`
    : thinClientAvailability?.modern?.fileName || `Labryo.LIMS.Client.Setup.${fallbackThinClientVersion}.exe`;
  const resolvedLocalOfflineUrl =
    (isLegacyWindows
      ? thinClientAvailability?.win7?.localDownloadUrl || thinClientAvailability?.modern?.localDownloadUrl
      : thinClientAvailability?.modern?.localDownloadUrl || thinClientAvailability?.win7?.localDownloadUrl) || null;

  const openDownloadSafely = (targetHref: string) => {
    if (!targetHref) return;
    const isExternalHttpUrl =
      /^https?:\/\//i.test(targetHref) &&
      (typeof window === 'undefined' || !targetHref.startsWith(window.location.origin));
    const desktopBridge = typeof window !== 'undefined' ? (window as any).electronDesktop : null;
    if (isExternalHttpUrl && desktopBridge && typeof desktopBridge.openExternal === 'function') {
      desktopBridge.openExternal(targetHref);
      return;
    }
    const a = document.createElement('a');
    a.href = targetHref;
    if (isExternalHttpUrl) {
      a.target = '_blank';
    }
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleExternalAnchorClick = (e: React.MouseEvent<HTMLAnchorElement>, targetHref: string) => {
    const isExternalHttpUrl =
      /^https?:\/\//i.test(targetHref) &&
      (typeof window === 'undefined' || !targetHref.startsWith(window.location.origin));
    const desktopBridge = typeof window !== 'undefined' ? (window as any).electronDesktop : null;
    if (isExternalHttpUrl && desktopBridge && typeof desktopBridge.openExternal === 'function') {
      e.preventDefault();
      desktopBridge.openExternal(targetHref);
    }
  };

  useEffect(() => {
    fetchServerStatus();
    fetch('/api/network/shortcut?format=thin_client_status', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && d.success) {
          setThinClientAvailability({
            available: Boolean(d.available),
            onlineAvailable: Boolean(d.onlineAvailable),
            localAvailable: Boolean(d.localAvailable),
            modern: d.modern || null,
            win7: d.win7 || null,
            win7Ia32: d.win7Ia32 || null,
          });
        }
      })
      .catch(() => {});
  }, []);

  // 3. Pairing Request Flow (Manual Fallback)
  const handleStartPairing = async () => {
    try {
      setPairingStatus('REQUESTING');
      setEnterLabNotice('');
      const ua = navigator.userAgent.toLowerCase();
      const isTouchDevice = (navigator.maxTouchPoints || 0) > 0;
      const platform =
        ua.includes('iphone') || ua.includes('ipad') || ua.includes('ipod') || (ua.includes('macintosh') && isTouchDevice)
          ? 'ios'
          : ua.includes('android') || (isTouchDevice && !ua.includes('windows'))
          ? 'android'
          : ua.includes('windows')
          ? 'windows'
          : 'other';

      // Try auto_pair first (only succeeds if server explicitly enabled LABRYO_ALLOW_AUTO_PAIR=1)
      const autoRes = await fetch('/api/network/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'auto_pair',
          name: deviceName || 'جهاز عميل جديد',
          platform,
        }),
      });
      if (autoRes.ok) {
        const autoData = await autoRes.json();
        if (autoData?.success && autoData?.device?.token) {
          persistApprovedToken(autoData.device.token, autoData.device);
          return;
        }
      }

      const res = await fetch('/api/network/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'request',
          name: deviceName || 'جهاز عميل جديد',
          platform,
        }),
      });

      const data = await res.json();
      if (data.success) {
        setPairCode(data.code);
        setRequestId(data.requestId);
        setPairingStatus('PENDING');
        try {
          localStorage.setItem('labryo_pending_request_id', data.requestId);
          localStorage.setItem('labryo_pending_pair_code', data.code);
        } catch {}
      } else {
        setPairingStatus('IDLE');
      }
    } catch {
      setPairingStatus('IDLE');
    }
  };

  // 4. Poll Pairing Request Status
  useEffect(() => {
    if (pairingStatus !== 'PENDING' || !requestId) return;

    const interval = setInterval(async () => {
      try {
        const res = await fetch('/api/network/pair', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'check',
            requestId,
          }),
        });
        const data = await res.json();
        if (data.status === 'APPROVED' && data.device) {
          persistApprovedToken(data.device.token, data.device);
          clearInterval(interval);
        } else if (data.status === 'REJECTED') {
          setPairingStatus('REJECTED');
          try {
            localStorage.removeItem('labryo_pending_request_id');
            localStorage.removeItem('labryo_pending_pair_code');
          } catch {}
          clearInterval(interval);
        } else if (data.status === 'EXPIRED') {
          setPairingStatus('EXPIRED');
          try {
            localStorage.removeItem('labryo_pending_request_id');
            localStorage.removeItem('labryo_pending_pair_code');
          } catch {}
          clearInterval(interval);
        }
      } catch {}
    }, 2500);

    return () => clearInterval(interval);
  }, [pairingStatus, requestId]);

  // 5. Enter Lab Screen cleanly (full browser navigation avoids Next.js RSC prefetch cache redirect loop)
  const handleEnterLab = async () => {
    if (isLocalHostBrowser() && isVerifiedLoopback) {
      window.location.assign('/');
      return;
    }

    const activeToken = deviceToken || localStorage.getItem('labryo_device_token');
    if (pairingStatus === 'APPROVED' && activeToken) {
      document.cookie = `labryo_device_token=${activeToken}; path=/; max-age=31536000; SameSite=Lax`;
      window.location.assign('/');
      return;
    }

    // Not yet approved: give immediate feedback, ensure a pending request exists, and scroll to pairing card
    setShowInstallGuideModal(false);
    if (pairingStatus === 'PENDING') {
      setEnterLabNotice(
        `بانتظار اعتماد هذا الجهاز من الحاسبة الرئيسية: افتح (الشبكة والنسخ الاحتياطي ← ربط جهاز جديد) واضغط «قبول واعتماد» للرمز ${pairCode}.`
      );
    } else {
      setEnterLabNotice('يجب إتمام ربط هذا الجهاز واعتماده من الحاسبة الرئيسية أولاً قبل فتح شاشة المختبر.');
      await handleStartPairing();
    }
    pairingCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  // 6. Trigger Direct Internet Download on Windows or PWA Install / Visual Guide on Mobile
  const handleInstallAction = async () => {
    if (activeTab === 'WINDOWS') {
      // Strictly download the dedicated standalone Electron Thin Client directly from GitHub Releases
      const targetHref = resolvedPrimaryWindowsDownloadUrl;
      if (targetHref) {
        openDownloadSafely(targetHref);
      }
      setShowInstallGuideModal(true);
      return;
    }

    if (installPromptEvent) {
      try {
        await installPromptEvent.prompt();
        const { outcome } = await installPromptEvent.userChoice;
        if (outcome === 'accepted') {
          setIsInstalled(true);
          setInstallPromptEvent(null);
          return;
        }
      } catch {
        // Fall through to visual guide if native prompt fails on LAN HTTP
      }
    }

    setShowInstallGuideModal(true);
  };

  // 6. Test Ping Latency
  const handlePingTest = async () => {
    try {
      setPinging(true);
      const t0 = performance.now();
      const res = await fetch('/api/network/status', {
        method: 'GET',
        cache: 'no-store',
        headers: {
          ...(deviceToken ? { 'x-device-token': deviceToken } : {}),
        },
      });
      const t1 = performance.now();
      if (!res.ok) throw new Error('Ping failed');
      await res.json();
      setPingLatency(Math.round(t1 - t0));
    } catch {
      setPingLatency(-1);
    } finally {
      setPinging(false);
    }
  };

  const copyUrl = (url: string) => {
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const lanUrl = serverInfo?.lanUrl || originUrl || 'http://192.168.1.100:8080';
  const serverLabName =
    serverInfo?.labIdentity?.labName ||
    labProfile?.labName ||
    'المختبر المركزي (الحاسبة الرئيسية)';
  const serverSupervisors = resolveLabSupervisors(
    serverInfo?.labIdentity?.supervisors?.length || serverInfo?.labIdentity?.doctorName
      ? serverInfo?.labIdentity
      : labProfile
  );
  const serverDoctorName =
    formatSupervisorsInline(serverSupervisors) ||
    serverInfo?.labIdentity?.doctorName ||
    labProfile?.doctorName ||
    '';
  const serverPhone =
    serverInfo?.labIdentity?.phone ||
    labProfile?.phone ||
    '';

  return (
    <div
      dir="rtl"
      style={{
        minHeight: '100vh',
        background: 'linear-gradient(180deg, #0f172a 0%, #090d16 100%)',
        color: '#f8fafc',
        padding: '20px 14px',
        fontFamily: 'inherit',
      }}
    >
      <div style={{ maxWidth: '920px', margin: '0 auto' }}>
        {/* Top Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '12px',
            background: 'rgba(30, 41, 59, 0.75)',
            backdropFilter: 'blur(12px)',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            borderRadius: '16px',
            padding: '16px 20px',
            marginBottom: '18px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div
              style={{
                width: '46px',
                height: '46px',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, #0284c7 0%, #06b6d4 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 4px 14px rgba(6, 182, 212, 0.35)',
                flexShrink: 0,
              }}
            >
              <Wifi size={24} color="#fff" />
            </div>
            <div>
              <h1 style={{ margin: 0, fontSize: '17px', fontWeight: 900, color: '#fff' }}>
                بوابة ربط الأجهزة بالشبكة المحلية (Labryo LAN Connect)
              </h1>
              <p style={{ margin: '2px 0 0 0', fontSize: '12px', color: '#94a3b8' }}>
                هذا الجهاز يعمل كواجهة متصلة مباشرة بقاعدة بيانات السيرفر المركزي (الحاسبة الرئيسية)
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {!isInstalled && (
              <button
                type="button"
                onClick={handleInstallAction}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  background: 'linear-gradient(135deg, #0284c7 0%, #06b6d4 100%)',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '8px',
                  padding: '9px 14px',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(6, 182, 212, 0.35)',
                }}
              >
                <Download size={15} />
                <span>تثبيت أيقونة البرنامج على الجهاز</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleEnterLab}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                background: pairingStatus === 'APPROVED' ? '#10b981' : '#f59e0b',
                color: '#fff',
                border: 'none',
                borderRadius: '8px',
                padding: '9px 16px',
                fontSize: '12.5px',
                fontWeight: 800,
                cursor: 'pointer',
                boxShadow: pairingStatus === 'APPROVED'
                  ? '0 4px 12px rgba(16, 185, 129, 0.3)'
                  : '0 4px 12px rgba(245, 158, 11, 0.25)',
              }}
            >
              <span>{pairingStatus === 'APPROVED' ? 'دخول النظام الآن' : 'ربط ودخول النظام'}</span>
              <ArrowRight size={15} />
            </button>
          </div>
        </div>

        {isThinClientDesktop && (
          <div
            style={{
              background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.16) 0%, rgba(6, 182, 212, 0.12) 100%)',
              border: '1px solid rgba(52, 211, 153, 0.45)',
              borderRadius: '14px',
              padding: '14px 18px',
              marginBottom: '16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <CheckCircle2 size={20} color="#34d399" style={{ flexShrink: 0 }} />
              <div>
                <div style={{ fontSize: '13.5px', fontWeight: 900, color: '#ecfdf5' }}>
                  تطبيق سطح المكتب الرسمي (Labryo Thin Client) يعمل الآن بنجاح
                </div>
                <div style={{ fontSize: '12px', color: '#a7f3d0', marginTop: '2px' }}>
                  بدون متصفح • طباعة صامتة للباركود والتقارير • اكتشاف تلقائي للسيرفر عند تغيّر عنوان الشبكة
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => (window as any).electronDesktop?.lanClient?.openSetup?.()}
              style={{
                background: 'rgba(15, 23, 42, 0.75)',
                color: '#38bdf8',
                border: '1px solid rgba(56, 189, 248, 0.4)',
                borderRadius: '8px',
                padding: '7px 13px',
                fontSize: '12px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              تغيير خادم المختبر
            </button>
          </div>
        )}

        {enterLabNotice && (
          <div
            role="alert"
            style={{
              background: 'rgba(245, 158, 11, 0.14)',
              border: '1px solid rgba(245, 158, 11, 0.45)',
              color: '#fde68a',
              borderRadius: '12px',
              padding: '12px 16px',
              marginBottom: '16px',
              fontSize: '13px',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
            }}
          >
            <AlertCircle size={18} color="#f59e0b" style={{ flexShrink: 0 }} />
            <span>{enterLabNotice}</span>
          </div>
        )}

        {/* Central Server Lab Identity Card (Fetched Automatically from PC Server) */}
        <div
          style={{
            background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.14) 0%, rgba(15, 23, 42, 0.9) 100%)',
            border: '1px solid rgba(16, 185, 129, 0.35)',
            borderRadius: '16px',
            padding: '16px 20px',
            marginBottom: '18px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '14px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '42px',
                height: '42px',
                borderRadius: '11px',
                background: 'rgba(16, 185, 129, 0.2)',
                color: '#34d399',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Building2 size={22} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '15px', fontWeight: 900, color: '#fff' }}>
                  {serverLabName}
                </span>
                <span
                  style={{
                    background: 'rgba(16, 185, 129, 0.2)',
                    color: '#34d399',
                    fontSize: '11px',
                    fontWeight: 800,
                    padding: '2px 8px',
                    borderRadius: '6px',
                  }}
                >
                  تمت مزامنة هوية المختبر من الحاسبة الرئيسية تلقائياً ✓
                </span>
              </div>
              <div style={{ fontSize: '12px', color: '#94a3b8', marginTop: '3px' }}>
                {serverDoctorName ? `إشراف: ${serverDoctorName} — ` : ''}
                {serverPhone ? `هاتف: ${serverPhone} — ` : ''}
                جميع البيانات والفحوصات والتقارير تُقرأ وتُحفظ مباشرة في السيرفر المركزي
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleEnterLab}
            style={{
              background: pairingStatus === 'APPROVED' ? '#10b981' : 'rgba(245, 158, 11, 0.9)',
              color: '#fff',
              border: 'none',
              borderRadius: '10px',
              padding: '10px 20px',
              fontSize: '13px',
              fontWeight: 900,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              boxShadow: pairingStatus === 'APPROVED'
                ? '0 4px 14px rgba(16, 185, 129, 0.35)'
                : '0 4px 14px rgba(245, 158, 11, 0.28)',
            }}
          >
            <span>{pairingStatus === 'APPROVED' ? 'فتح شاشة المختبر' : 'تأكيد الربط وفتح شاشة المختبر'}</span>
            <ArrowRight size={15} />
          </button>
        </div>

        {/* Prominent Install App Icon Card (Always Visible for Phone & PC) */}
        <div
          style={{
            background: 'linear-gradient(135deg, rgba(2, 132, 199, 0.22) 0%, rgba(15, 23, 42, 0.95) 100%)',
            border: '2px solid rgba(56, 189, 248, 0.45)',
            borderRadius: '16px',
            padding: '20px 22px',
            marginBottom: '20px',
            boxShadow: '0 10px 30px rgba(2, 132, 199, 0.18)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div
                style={{
                  width: '48px',
                  height: '48px',
                  borderRadius: '12px',
                  background: 'linear-gradient(135deg, #0284c7 0%, #06b6d4 100%)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#fff',
                  flexShrink: 0,
                }}
              >
                <Download size={24} />
              </div>
              <div>
                <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 900, color: '#fff' }}>
                  📲 تثبيت أيقونة البرنامج على هذا الجهاز ({activeTab === 'ANDROID' ? 'هاتف أندرويد' : activeTab === 'IOS' ? 'آيفون / آيباد' : 'كمبيوتر ويندوز'})
                </h2>
                <p style={{ margin: '3px 0 0 0', fontSize: '12.5px', color: '#cbd5e1' }}>
                  {isInstalled
                    ? 'البرنامج مثبّت بالفعل على هذا الجهاز ويعمل بملء الشاشة'
                    : 'اضغط الزر المقابل لإضافة أيقونة برنامج المختبر الرسمية على شاشة جهازك لفتحه بضغطة واحدة'}
                </p>
              </div>
            </div>

            {!isInstalled && (
              <button
                type="button"
                onClick={handleInstallAction}
                style={{
                  background: 'linear-gradient(135deg, #0284c7 0%, #06b6d4 100%)',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '10px',
                  padding: '12px 22px',
                  fontSize: '14px',
                  fontWeight: 900,
                  cursor: 'pointer',
                  boxShadow: '0 6px 20px rgba(6, 182, 212, 0.4)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <Zap size={17} />
                <span>
                  {activeTab === 'WINDOWS'
                    ? 'تحميل وتثبيت أيقونة سطح المكتب الآن'
                    : 'تثبيت أيقونة البرنامج على الهاتف الآن'}
                </span>
              </button>
            )}
          </div>

          {/* OS Switcher Tabs */}
          <div style={{ display: 'flex', gap: '8px', borderTop: '1px solid rgba(255, 255, 255, 0.1)', paddingTop: '14px', marginTop: '16px', marginBottom: '12px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setActiveTab('ANDROID')}
              style={{
                background: activeTab === 'ANDROID' ? 'rgba(6, 182, 212, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                color: activeTab === 'ANDROID' ? '#38bdf8' : '#94a3b8',
                border: activeTab === 'ANDROID' ? '1px solid rgba(56, 189, 248, 0.4)' : '1px solid transparent',
                borderRadius: '8px',
                padding: '6px 14px',
                fontSize: '12.5px',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <Smartphone size={15} />
              <span>أندرويد (Android)</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('IOS')}
              style={{
                background: activeTab === 'IOS' ? 'rgba(6, 182, 212, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                color: activeTab === 'IOS' ? '#38bdf8' : '#94a3b8',
                border: activeTab === 'IOS' ? '1px solid rgba(56, 189, 248, 0.4)' : '1px solid transparent',
                borderRadius: '8px',
                padding: '6px 14px',
                fontSize: '12.5px',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <Apple size={15} />
              <span>آيفون وآيباد (iPhone / iPad)</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('WINDOWS')}
              style={{
                background: activeTab === 'WINDOWS' ? 'rgba(6, 182, 212, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                color: activeTab === 'WINDOWS' ? '#38bdf8' : '#94a3b8',
                border: activeTab === 'WINDOWS' ? '1px solid rgba(56, 189, 248, 0.4)' : '1px solid transparent',
                borderRadius: '8px',
                padding: '6px 14px',
                fontSize: '12.5px',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <Laptop size={15} />
              <span>أجهزة ويندوز (Windows PC)</span>
            </button>
          </div>

          {activeTab === 'ANDROID' && (
            <div style={{ background: 'rgba(15, 23, 42, 0.7)', padding: '14px 16px', borderRadius: '10px', fontSize: '13px', lineHeight: '1.8', color: '#e2e8f0', border: '1px solid rgba(255,255,255,0.08)' }}>
              <div style={{ fontWeight: 800, color: '#38bdf8', marginBottom: '4px' }}>
                طريقة إظهار أيقونة البرنامج على شاشة هاتف الأندرويد (في 5 ثوانٍ):
              </div>
              <ol style={{ margin: 0, paddingRight: '20px' }}>
                <li>
                  اضغط على <strong>النقاط الثلاث الرأسية (⋮)</strong> في أعلى زاوية متصفح Chrome (بجانب شريط العنوان <code dir="ltr">{lanUrl}</code>).
                </li>
                <li>
                  اختر من القائمة <strong>&quot;الإضافة إلى الشاشة الرئيسية&quot; (Add to Home screen)</strong>.
                </li>
                <li>
                  إذا ظهر خياران (<strong>&quot;تثبيت&quot;</strong> و<strong>&quot;إنشاء اختصار&quot;</strong>)، اختر <strong>&quot;إنشاء اختصار&quot; (Create shortcut)</strong> ثم <strong>&quot;إضافة&quot; (Add)</strong> — لأن خيار التثبيت الكامل يتطلب HTTPS وقد يظهر رسالة &quot;لا يمكن التثبيت&quot; على الشبكة المحلية، بينما إنشاء الاختصار يضيف أيقونة المختبر الرسمية فوراً!
                </li>
              </ol>
            </div>
          )}

          {activeTab === 'IOS' && (
            <div style={{ background: 'rgba(15, 23, 42, 0.7)', padding: '14px 16px', borderRadius: '10px', fontSize: '13px', lineHeight: '1.8', color: '#e2e8f0', border: '1px solid rgba(255,255,255,0.08)' }}>
              <div style={{ fontWeight: 800, color: '#38bdf8', marginBottom: '4px' }}>
                طريقة إظهار أيقونة البرنامج على شاشة الآيفون أو الآيباد:
              </div>
              <ol style={{ margin: 0, paddingRight: '20px' }}>
                <li>افتح هذا الرابط في متصفح <strong>Safari</strong>.</li>
                <li>اضغط على أيقونة <strong>المشاركة (Share)</strong> في الشريط السفلي للمتصفح (المربع الذي يخرج منه سهم للأعلى).</li>
                <li>اختر <strong>&quot;إضافة إلى الصفحة الرئيسية&quot; (Add to Home Screen)</strong> ثم اضغط <strong>إضافة (Add)</strong>.</li>
              </ol>
            </div>
          )}

          {activeTab === 'WINDOWS' && (
            <div style={{ background: 'rgba(15, 23, 42, 0.7)', padding: '14px 16px', borderRadius: '10px', fontSize: '13px', lineHeight: '1.7', color: '#e2e8f0', border: '1px solid rgba(255,255,255,0.08)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ background: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.35)', borderRadius: '10px', padding: '12px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                <div>
                  <strong style={{ color: '#34d399', display: 'block', fontSize: '13.5px' }}>
                    ⭐ تطبيق سطح المكتب المستقل للأجهزة الفرعية (Labryo Thin Client)
                  </strong>
                  <span style={{ fontSize: '12px', color: '#cbd5e1' }}>
                    يُحمّل مباشرة من الإنترنت (GitHub Releases) ويعمل كتطبيق ويندوز مستقل بالكامل مع طباعة صامتة للباركود والتقارير واكتشاف تلقائي للسيرفر على الشبكة المحلية.
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <a
                    href={resolvedModernDownloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => handleExternalAnchorClick(e, resolvedModernDownloadUrl)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      background: 'linear-gradient(135deg, #059669 0%, #10b981 100%)',
                      color: '#fff',
                      borderRadius: '8px',
                      padding: '9px 16px',
                      fontSize: '12.5px',
                      fontWeight: 900,
                      textDecoration: 'none',
                      boxShadow: '0 4px 14px rgba(16, 185, 129, 0.35)',
                    }}
                  >
                    <Download size={14} />
                    <span>
                      تحميل لـ Win 10/11 (v{thinClientAvailability?.modern?.version || fallbackThinClientVersion}
                      {thinClientAvailability?.modern?.sizeMb ? ` — ${thinClientAvailability.modern.sizeMb} MB` : ' — من الإنترنت'})
                    </span>
                  </a>
                  <a
                    href={resolvedWin7DownloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => handleExternalAnchorClick(e, resolvedWin7DownloadUrl)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      background: 'rgba(56, 189, 248, 0.15)',
                      color: '#38bdf8',
                      border: '1px solid rgba(56, 189, 248, 0.35)',
                      borderRadius: '8px',
                      padding: '8px 13px',
                      fontSize: '12px',
                      fontWeight: 800,
                      textDecoration: 'none',
                    }}
                  >
                    <Download size={13} />
                    <span>
                      نسخة Windows 7/8 (64-bit)
                      {thinClientAvailability?.win7?.sizeMb ? ` (${thinClientAvailability.win7.sizeMb} MB)` : ' من الإنترنت'}
                    </span>
                  </a>
                  {resolvedLocalOfflineUrl && (
                    <a
                      href={resolvedLocalOfflineUrl}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        background: 'rgba(255, 255, 255, 0.08)',
                        color: '#e2e8f0',
                        border: '1px solid rgba(255, 255, 255, 0.2)',
                        borderRadius: '8px',
                        padding: '8px 12px',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        textDecoration: 'none',
                      }}
                    >
                      <Download size={13} />
                      <span>تحميل محلي (بدون إنترنت)</span>
                    </a>
                  )}
                </div>
              </div>
              {serverInfo?.hostUrl && (
                <div style={{ fontSize: '11.5px', color: '#34d399', background: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.25)', padding: '6px 10px', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                  <span>رابط الاسم الثابت بالشبكة (يعمل حتى عند تغير IP الراوتر): <code dir="ltr">{serverInfo.hostUrl}</code></span>
                  <button
                    type="button"
                    onClick={() => copyUrl(serverInfo.hostUrl)}
                    style={{ background: 'rgba(16, 185, 129, 0.2)', color: '#6ee7b7', border: 'none', borderRadius: '6px', padding: '4px 10px', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                  >
                    نسخ الرابط الثابت
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Pairing Authorization Status Card */}
        <div
          ref={pairingCardRef}
          style={{
            background: 'linear-gradient(135deg, rgba(30, 41, 59, 0.8) 0%, rgba(15, 23, 42, 0.9) 100%)',
            border: '1px solid rgba(6, 182, 212, 0.3)',
            borderRadius: '16px',
            padding: '20px 24px',
            marginBottom: '20px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div style={{ width: '38px', height: '38px', borderRadius: '10px', background: 'rgba(6, 182, 212, 0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#38bdf8' }}>
                <ShieldCheck size={22} />
              </div>
              <div>
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#fff' }}>
                  حالة الربط والاقتران مع الحاسبة الرئيسية
                </h3>
                <p style={{ margin: '2px 0 0 0', fontSize: '12px', color: '#94a3b8' }}>
                  يتم ربط الأجهزة المتصلة بنفس شبكة المختبر المحلية تلقائياً مع تزامن حي ومباشر
                </p>
              </div>
            </div>

            {pairingStatus === 'APPROVED' && (
              <span style={{ background: 'rgba(16, 185, 129, 0.15)', color: '#34d399', border: '1px solid rgba(16, 185, 129, 0.3)', borderRadius: '20px', padding: '4px 12px', fontSize: '12px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '4px' }}>
                <CheckCircle2 size={14} />
                <span>متصل ومقترن بالسيرفر</span>
              </span>
            )}
          </div>

          {(pairingStatus === 'IDLE' || pairingStatus === 'REQUESTING') && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', gap: '10px', maxWidth: '460px', flexWrap: 'wrap' }}>
                <input
                  type="text"
                  placeholder="اسم الجهاز (مثال: هاتف المدير / الاستقبال)"
                  value={deviceName}
                  onChange={(e) => setDeviceName(e.target.value)}
                  style={{
                    background: 'rgba(15, 23, 42, 0.8)',
                    border: '1px solid rgba(255, 255, 255, 0.15)',
                    borderRadius: '8px',
                    padding: '8px 12px',
                    color: '#fff',
                    fontSize: '13px',
                    flex: 1,
                    minWidth: '180px',
                  }}
                />
                <button
                  type="button"
                  onClick={handleStartPairing}
                  disabled={pairingStatus === 'REQUESTING'}
                  style={{
                    background: 'linear-gradient(135deg, #0284c7 0%, #06b6d4 100%)',
                    color: '#fff',
                    border: 'none',
                    borderRadius: '8px',
                    padding: '8px 18px',
                    fontSize: '13px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  {pairingStatus === 'REQUESTING' ? 'جاري الربط التلقائي...' : 'ربط الجهاز بالسيرفر الآن'}
                </button>
              </div>
            </div>
          )}

          {pairingStatus === 'PENDING' && (
            <div style={{ textAlign: 'center', padding: '16px', background: 'rgba(15, 23, 42, 0.6)', borderRadius: '12px', border: '1px solid rgba(255, 255, 255, 0.08)' }}>
              <div style={{ fontSize: '13px', color: '#94a3b8', marginBottom: '8px' }}>
                رمز الاقتران على شاشة السيرفر:
              </div>
              <div
                style={{
                  fontFamily: 'monospace',
                  fontSize: '32px',
                  fontWeight: 900,
                  letterSpacing: '4px',
                  color: '#38bdf8',
                  background: 'rgba(6, 182, 212, 0.1)',
                  display: 'inline-block',
                  padding: '8px 20px',
                  borderRadius: '12px',
                  border: '1px dashed #0284c7',
                  marginBottom: '12px',
                }}
              >
                {pairCode}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', fontSize: '13px', color: '#f59e0b' }}>
                <Clock size={16} className="animate-spin" />
                <span>قيد انتظار اعتماد المدير من شاشة الحاسبة الرئيسية (الإعدادات ← الشبكة ← ربط جهاز جديد)...</span>
              </div>
            </div>
          )}

          {(pairingStatus === 'REJECTED' || pairingStatus === 'EXPIRED') && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', background: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.35)', borderRadius: '12px', padding: '14px 18px' }}>
              <div style={{ fontSize: '13px', color: '#fca5a5', fontWeight: 700 }}>
                {pairingStatus === 'REJECTED'
                  ? 'تم رفض طلب الاقتران أو انتهى ارتباط الجهاز السابق.'
                  : 'انتهت صلاحية رمز الاقتران السابق (10 دقائق).'}
              </div>
              <button
                type="button"
                onClick={handleStartPairing}
                style={{
                  background: 'linear-gradient(135deg, #0284c7 0%, #06b6d4 100%)',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '8px',
                  padding: '8px 16px',
                  fontSize: '13px',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                إرسال طلب ربط جديد
              </button>
            </div>
          )}

          {pairingStatus === 'APPROVED' && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', background: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.25)', borderRadius: '12px', padding: '14px 18px' }}>
              <div>
                <div style={{ fontWeight: 800, color: '#34d399', fontSize: '14px' }}>
                  تم ربط هذا الجهاز بالسيرفر المركزي ({serverLabName}) بنجاح!
                </div>
                <div style={{ fontSize: '12px', color: '#94a3b8', marginTop: '2px' }}>
                  لديك الآن صلاحية كاملة لاستقبال المرضى وتسجيل العينات وحفظ النتائج ومزامنتها حياً مع الحاسبة.
                </div>
              </div>
              <button
                type="button"
                onClick={handleEnterLab}
                style={{
                  background: '#10b981',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '8px',
                  padding: '9px 18px',
                  fontSize: '13px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(16, 185, 129, 0.3)',
                }}
              >
                الانتقال لشاشة المختبر
              </button>
            </div>
          )}
        </div>

        {/* Grid: Server Direct Link & QR Code */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '20px', marginBottom: '20px' }}>
          {/* Card 1: Server Direct Link */}
          <div
            style={{
              background: 'rgba(30, 41, 59, 0.6)',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              borderRadius: '16px',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#38bdf8', fontWeight: 800, fontSize: '15px', marginBottom: '10px' }}>
                <Monitor size={18} />
                <span>رابط السيرفر المباشر على الشبكة</span>
              </div>
              <p style={{ fontSize: '12px', color: '#94a3b8', lineHeight: '1.6', marginBottom: '14px' }}>
                هذا هو عنوان الحاسبة الرئيسية على شبكة الواي فاي المحلية:
              </p>

              <div
                style={{
                  background: 'rgba(15, 23, 42, 0.8)',
                  border: '1px solid rgba(255, 255, 255, 0.12)',
                  borderRadius: '10px',
                  padding: '10px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '12px',
                }}
              >
                <span style={{ fontFamily: 'monospace', fontSize: '14px', color: '#38bdf8', direction: 'ltr' }}>
                  {lanUrl}
                </span>
                <button
                  type="button"
                  onClick={() => copyUrl(lanUrl)}
                  style={{
                    background: copied ? '#10b981' : 'rgba(255, 255, 255, 0.1)',
                    color: '#fff',
                    border: 'none',
                    borderRadius: '6px',
                    padding: '6px 10px',
                    fontSize: '11.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  {copied ? <CheckCircle2 size={13} /> : <Copy size={13} />}
                  <span>{copied ? 'تم النسخ' : 'نسخ'}</span>
                </button>
              </div>
            </div>

            {/* Latency check */}
            <div style={{ marginTop: '14px', paddingTop: '14px', borderTop: '1px solid rgba(255, 255, 255, 0.08)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <button
                type="button"
                onClick={handlePingTest}
                disabled={pinging}
                style={{
                  background: 'rgba(255, 255, 255, 0.05)',
                  border: '1px solid rgba(255, 255, 255, 0.15)',
                  color: '#e2e8f0',
                  borderRadius: '8px',
                  padding: '6px 12px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <RefreshCw size={13} className={pinging ? 'animate-spin' : ''} />
                <span>قياس سرعة الاتصال بالسيرفر</span>
              </button>

              {pingLatency !== null && (
                <div style={{ fontSize: '13px', fontWeight: 800, color: pingLatency >= 0 && pingLatency < 100 ? '#10b981' : '#f59e0b' }}>
                  {pingLatency >= 0 ? `${pingLatency} ms (متصل ممتاز)` : 'تعذر القياس'}
                </div>
              )}
            </div>
          </div>

          {/* Card 2: QR Code Scan */}
          <div
            style={{
              background: 'rgba(30, 41, 59, 0.6)',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              borderRadius: '16px',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#38bdf8', fontWeight: 800, fontSize: '15px', marginBottom: '6px' }}>
              <Smartphone size={18} />
              <span>باركود الربط السريع للأجهزة الأخرى</span>
            </div>
            <p style={{ fontSize: '12px', color: '#94a3b8', margin: '0 0 12px 0' }}>
              امسح الباركود بكاميرا أي هاتف آخر لربطه بالمختبر فوراً
            </p>

            <div
              style={{
                background: '#fff',
                padding: '10px',
                borderRadius: '14px',
                boxShadow: '0 6px 20px rgba(0, 0, 0, 0.4)',
                marginBottom: '8px',
              }}
            >
              {serverInfo?.qrDataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={serverInfo.qrDataUrl} alt="Server QR Code" style={{ width: '150px', height: '150px', display: 'block' }} />
              ) : (
                <div style={{ width: '150px', height: '150px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#0f172a', fontSize: '12px' }}>
                  {loading ? 'جاري التوليد...' : 'متصل'}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Interactive Visual Guide Modal for Installing App Icon on Mobile/PC */}
      {showInstallGuideModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.82)',
            backdropFilter: 'blur(6px)',
            zIndex: 999999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
          onClick={() => setShowInstallGuideModal(false)}
        >
          <div
            dir="rtl"
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#1e293b',
              border: '2px solid #06b6d4',
              borderRadius: '18px',
              maxWidth: '480px',
              width: '100%',
              padding: '22px',
              boxShadow: '0 25px 60px rgba(0, 0, 0, 0.6)',
              color: '#f8fafc',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{ width: '38px', height: '38px', borderRadius: '10px', background: 'linear-gradient(135deg, #0284c7, #06b6d4)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Download size={20} color="#fff" />
                </div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900, color: '#fff' }}>
                  تثبيت أيقونة البرنامج على الشاشة الرئيسية
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowInstallGuideModal(false)}
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '4px' }}
              >
                <X size={20} />
              </button>
            </div>

            {activeTab === 'ANDROID' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div style={{ background: 'rgba(6, 182, 212, 0.12)', border: '1px solid rgba(6, 182, 212, 0.3)', borderRadius: '12px', padding: '14px', fontSize: '13.5px', lineHeight: '1.7' }}>
                  لأن الاتصال يتم عبر شبكة الواي فاي المحلية (<code dir="ltr">{lanUrl}</code>)، أضف الأيقونة كاختصار مباشر على شاشة الهاتف:
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', background: 'rgba(15, 23, 42, 0.8)', padding: '12px 14px', borderRadius: '10px' }}>
                  <div style={{ width: '36px', height: '36px', borderRadius: '8px', background: '#0284c7', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <MoreVertical size={20} color="#fff" />
                  </div>
                  <div style={{ fontSize: '13px', lineHeight: '1.5' }}>
                    <strong>1. اضغط على النقاط الثلاث (⋮)</strong> الموجودة في أعلى زاوية متصفح Chrome (بجانب شريط العنوان).
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', background: 'rgba(15, 23, 42, 0.8)', padding: '12px 14px', borderRadius: '10px' }}>
                  <div style={{ width: '36px', height: '36px', borderRadius: '8px', background: '#10b981', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <PlusSquare size={20} color="#fff" />
                  </div>
                  <div style={{ fontSize: '13px', lineHeight: '1.5' }}>
                    <strong>2. اختر &quot;الإضافة إلى الشاشة الرئيسية&quot;</strong> (Add to Home screen)، وإذا ظهرت نافذة بخيارين اختر <strong>&quot;إنشاء اختصار&quot; (Create shortcut)</strong> ثم <strong>إضافة</strong> (تجنب &quot;تثبيت&quot; عبر HTTP حتى لا تظهر رسالة لا يمكن التثبيت).
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'IOS' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', background: 'rgba(15, 23, 42, 0.8)', padding: '12px 14px', borderRadius: '10px' }}>
                  <div style={{ width: '36px', height: '36px', borderRadius: '8px', background: '#0284c7', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <Share size={20} color="#fff" />
                  </div>
                  <div style={{ fontSize: '13px', lineHeight: '1.5' }}>
                    <strong>1. اضغط على زر المشاركة (Share)</strong> في أسفل متصفح Safari.
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', background: 'rgba(15, 23, 42, 0.8)', padding: '12px 14px', borderRadius: '10px' }}>
                  <div style={{ width: '36px', height: '36px', borderRadius: '8px', background: '#10b981', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <PlusSquare size={20} color="#fff" />
                  </div>
                  <div style={{ fontSize: '13px', lineHeight: '1.5' }}>
                    <strong>2. اختر &quot;إضافة إلى الصفحة الرئيسية&quot;</strong> (Add to Home Screen) ثم اضغط <strong>إضافة (Add)</strong>.
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'WINDOWS' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '13px', lineHeight: '1.7' }}>
                <p style={{ margin: 0 }}>
                  تم بدء تحميل تطبيق العميل النحيف المستقل مباشرة من الإنترنت:{' '}
                  <code dir="ltr">{resolvedPrimaryWindowsFileName}</code>
                </p>
                <ol style={{ margin: 0, paddingRight: '20px' }}>
                  <li>شغّل ملف التثبيت بعد اكتمال التنزيل (يعمل كتطبيق سطح مكتب مستقل بالكامل ولا يفتح أي متصفح).</li>
                  <li>بعد التثبيت سيفتح تطبيق <strong>Labryo LIMS Client</strong> تلقائياً ويكتشف الخادم الرئيسي على الشبكة المحلية بالواي فاي بدون إنترنت.</li>
                  <li>اضغط «تثبيت على شريط المهام» على أيقونة <strong>Labryo LIMS</strong> على سطح المكتب للوصول الفوري دائماً.</li>
                </ol>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginTop: '4px' }}>
                  <a
                    href={resolvedPrimaryWindowsDownloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => handleExternalAnchorClick(e, resolvedPrimaryWindowsDownloadUrl)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      background: 'linear-gradient(135deg, #0284c7 0%, #06b6d4 100%)',
                      color: '#fff',
                      borderRadius: '8px',
                      padding: '8px 14px',
                      fontSize: '12px',
                      fontWeight: 800,
                      textDecoration: 'none',
                    }}
                  >
                    <Download size={14} />
                    <span>إعادة بدء التحميل من الإنترنت</span>
                  </a>
                  {!isLegacyWindows && (
                    <a
                      href={resolvedWin7DownloadUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => handleExternalAnchorClick(e, resolvedWin7DownloadUrl)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        background: 'rgba(56, 189, 248, 0.14)',
                        color: '#38bdf8',
                        border: '1px solid rgba(56, 189, 248, 0.35)',
                        borderRadius: '8px',
                        padding: '8px 12px',
                        fontSize: '12px',
                        fontWeight: 700,
                        textDecoration: 'none',
                      }}
                    >
                      <Download size={13} />
                      <span>نسخة Windows 7/8</span>
                    </a>
                  )}
                  {resolvedLocalOfflineUrl && (
                    <a
                      href={resolvedLocalOfflineUrl}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        background: 'rgba(255, 255, 255, 0.08)',
                        color: '#e2e8f0',
                        border: '1px solid rgba(255, 255, 255, 0.2)',
                        borderRadius: '8px',
                        padding: '8px 12px',
                        fontSize: '12px',
                        fontWeight: 700,
                        textDecoration: 'none',
                      }}
                    >
                      <Download size={13} />
                      <span>بديل محلي (بدون إنترنت)</span>
                    </a>
                  )}
                </div>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', marginTop: '20px', paddingTop: '14px', borderTop: '1px solid rgba(255,255,255,0.1)' }}>
              <button
                type="button"
                onClick={handleEnterLab}
                style={{
                  flex: 1,
                  textAlign: 'center',
                  background: pairingStatus === 'APPROVED' ? '#10b981' : '#f59e0b',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '10px',
                  padding: '10px 16px',
                  fontSize: '13px',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                {pairingStatus === 'APPROVED' ? 'دخول شاشة المختبر الآن' : 'الذهاب لإتمام الربط أولاً'}
              </button>
              <button
                type="button"
                onClick={() => setShowInstallGuideModal(false)}
                style={{
                  background: 'rgba(255,255,255,0.1)',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '10px',
                  padding: '10px 18px',
                  fontSize: '13px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                حسناً، فهمت
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
