'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { apiRequest } from '../lib/api';
import { useToast } from './Toast';
import {
  Lock,
  Copy,
  CheckCircle2,
  Smartphone,
  KeyRound,
  PhoneCall,
  AlertTriangle,
  Sparkles,
  X,
  Clock,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';

export default function TrialLockGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const toast = useToast();

  const [isDesktop, setIsDesktop] = useState(false);
  const [licenseStatus, setLicenseStatus] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activationKey, setActivationKey] = useState('');
  const [activating, setActivating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showActivateModal, setShowActivateModal] = useState(false);
  const [rechecking, setRechecking] = useState(false);

  const DEVELOPER_PHONE = '07764271130';
  const DEVELOPER_WHATSAPP = '9647764271130';

  const checkLicense = async (forceRevocationRefresh = false) => {
    try {
      if (forceRevocationRefresh) setRechecking(true);
      const endpoint = forceRevocationRefresh
        ? '/license/status?refreshRevocation=1'
        : '/license/status';
      const res = await apiRequest(endpoint);
      if (res) {
        setLicenseStatus(res);
        if (forceRevocationRefresh) {
          if (res.isRevoked || res.status === 'REVOKED') {
            toast.warning('النسخة لا تزال موقوفة من قِبل الإدارة. يرجى التواصل مع الدعم الفني.');
          } else {
            toast.success('تم التحقق بنجاح وإعادة تنشيط النسخة!');
          }
        }
      }
    } catch (err) {
      console.error('Failed to check license status', err);
    } finally {
      setLoading(false);
      if (forceRevocationRefresh) setRechecking(false);
    }
  };

  useEffect(() => {
    // 1. Detect if running inside Electron Desktop App
    const desktopDetected =
      typeof window !== 'undefined' &&
      (!!(window as any).electronDesktop?.isDesktop ||
        /electron/i.test(navigator.userAgent || ''));
    setIsDesktop(desktopDetected);

    // 2. Non-desktop browsers (LAN / Chrome) never block initial render for trial/expiry,
    //    but still check passively for explicit remote revocation (status === 'REVOKED').
    if (!desktopDetected) {
      setLoading(false);
    }

    // 3. Initial check + one fast follow-up after 8s (picks up background GitHub revocation sync)
    //    + periodic check every 5 minutes
    checkLicense();
    const followUpId = setTimeout(() => checkLicense(false), 8000);
    const intervalId = setInterval(() => checkLicense(false), 5 * 60 * 1000);
    return () => {
      clearTimeout(followUpId);
      clearInterval(intervalId);
    };
  }, []);

  useEffect(() => {
    if (!showActivateModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowActivateModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showActivateModal]);

  const handleCopyHWID = () => {
    if (!licenseStatus?.hardwareId) return;
    navigator.clipboard.writeText(licenseStatus.hardwareId);
    setCopied(true);
    toast.success('تم نسخ كود بصمة الجهاز إلى الحافظة بنجاح!', 'تم النسخ');
    setTimeout(() => setCopied(false), 3000);
  };

  const handlePasteClipboard = async () => {
    try {
      let text = '';
      if ((window as any).electronDesktop?.readClipboardText) {
        text = await (window as any).electronDesktop.readClipboardText();
      } else if (navigator.clipboard?.readText) {
        text = await navigator.clipboard.readText();
      }
      if (text && text.trim()) {
        setActivationKey(text.trim());
        toast.success('تم لصق كود التفعيل بنجاح!');
      } else {
        toast.info('الحافظة فارغة، يرجى نسخ كود التفعيل أولاً.');
      }
    } catch {
      toast.error('تعذر الوصول للحافظة، يمكنك استخدام اختصار Ctrl+V.');
    }
  };

  const handleActivate = async (e: React.FormEvent, shouldReloadAfterUnlock = true) => {
    e.preventDefault();
    if (!activationKey.trim()) {
      toast.warning('يرجى إدخال كود التفعيل المستلم من الأدمن', 'مطلوب');
      return;
    }

    setActivating(true);
    try {
      const res = await apiRequest('/license/activate', 'POST', {
        licenseKey: activationKey.trim(),
      });
      toast.success(res.message || 'تم تفعيل ترخيص البرنامج بنجاح!', 'تم التفعيل');
      setActivationKey('');
      setShowActivateModal(false);

      // Update state to unlock / remove trial banner immediately
      setLicenseStatus({
        status: 'ACTIVE',
        hardwareId: res.hardwareId || licenseStatus?.hardwareId,
        isLicensed: true,
        isTrial: false,
        isExpired: false,
        isClockTampered: false,
        tier: res.tier || 'LIFETIME',
      });

      if (shouldReloadAfterUnlock) {
        // Reload smoothly after lock-screen unlock so LabContext can hydrate cleanly
        setTimeout(() => {
          window.location.reload();
        }, 500);
      }
    } catch (err: any) {
      toast.error(err.message || 'كود التفعيل غير صالح أو غير مطابق لهذا الجهاز', 'فشل التفعيل');
    } finally {
      setActivating(false);
    }
  };

  // Public verification/showcase routes are NEVER locked.
  // Non-desktop browsers (LAN / Chrome) are ONLY locked on explicit remote revocation (REVOKED).
  const isPublicRoute = pathname?.startsWith('/verify') || pathname?.startsWith('/showcase');
  const isRevoked = Boolean(licenseStatus?.isRevoked || licenseStatus?.status === 'REVOKED');
  if (isPublicRoute || (!isDesktop && !isRevoked)) {
    return <>{children}</>;
  }

  const isLocked =
    !loading &&
    licenseStatus &&
    (isRevoked ||
      (isDesktop &&
        (!licenseStatus.isLicensed || licenseStatus.isExpired || licenseStatus.isClockTampered)));

  const whatsappMsg = encodeURIComponent(
    `مرحباً، أود تفعيل ترخيص برنامج إدارة المختبرات الطبية (Labryo LIMS).\nكود بصمة جهازي (HWID):\n${licenseStatus?.hardwareId || ''}\nيرجى تزويدي بكود التفعيل.`
  );

  if (isLocked) {
    return (
      <div
        dir="rtl"
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'radial-gradient(ellipse at center, #0f172a 0%, #030712 100%)',
          zIndex: 999999,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '20px',
          color: '#f8fafc',
          fontFamily: 'inherit',
          overflowY: 'auto',
        }}
      >
        <div
          style={{
            maxWidth: '600px',
            width: '100%',
            background: 'rgba(15, 23, 42, 0.96)',
            border: '1px solid rgba(6, 182, 212, 0.35)',
            borderRadius: '20px',
            padding: '32px 28px',
            boxShadow: '0 25px 60px -15px rgba(0, 0, 0, 0.9), 0 0 40px rgba(6, 182, 212, 0.15)',
            textAlign: 'center',
          }}
        >
          {/* Header Icon */}
          <div
            style={{
              width: '70px',
              height: '70px',
              borderRadius: '20px',
              background: isRevoked || licenseStatus.isClockTampered
                ? 'linear-gradient(135deg, rgba(244, 63, 94, 0.2), rgba(190, 18, 60, 0.2))'
                : 'linear-gradient(135deg, rgba(6, 182, 212, 0.2), rgba(2, 132, 199, 0.2))',
              border: isRevoked || licenseStatus.isClockTampered
                ? '1px solid rgba(244, 63, 94, 0.45)'
                : '1px solid rgba(6, 182, 212, 0.4)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: isRevoked || licenseStatus.isClockTampered ? '#f43f5e' : '#38bdf8',
              marginBottom: '16px',
              boxShadow: isRevoked || licenseStatus.isClockTampered
                ? '0 8px 24px rgba(244, 63, 94, 0.25)'
                : '0 8px 24px rgba(6, 182, 212, 0.25)',
            }}
          >
            {isRevoked || licenseStatus.isClockTampered ? <AlertTriangle size={36} color="#f43f5e" /> : <Lock size={36} />}
          </div>

          <h2 style={{ fontSize: '22px', fontWeight: 900, color: '#ffffff', margin: '0 0 8px 0' }}>
            {isRevoked
              ? 'تم إيقاف هذه النسخة من قِبل الإدارة'
              : licenseStatus.isClockTampered
                ? 'تم اكتشاف تلاعب في ساعة النظام!'
                : licenseStatus.isExpired
                  ? 'انتهت الفترة التجريبية المجانية (48 ساعة)'
                  : 'تفعيل نسخة البرنامج لسطح المكتب'}
          </h2>

          <p style={{ fontSize: '13.5px', color: '#94a3b8', lineHeight: 1.6, margin: '0 0 20px 0' }}>
            {isRevoked
              ? (licenseStatus.revokedReason ||
                  licenseStatus.message ||
                  'تم إيقاف هذه النسخة من البرنامج من قِبل الإدارة. يرجى التواصل مع الدعم الفني لإعادة التفعيل.')
              : licenseStatus.isClockTampered
                ? 'يرجى ضبط تاريخ ووقت الكمبيوتر بشكل دقيق لإعادة تنشيط النظام.'
                : licenseStatus.isExpired
                  ? 'لقد انتهت فترة التجربة المجانية للنظام (48 ساعة). للاستمرار في استخدام البرنامج وتفعيل نسختك، يرجى إرسال كود بصمة الجهاز إلى المطور للحصول على مفتاح التفعيل.'
                  : 'تم تثبيت البرنامج بنجاح. لتشغيل النظام وإعداد بيانات مختبرك، يرجى إرسال كود بصمة الجهاز إلى الأدمن للحصول على كود التفعيل.'}
          </p>

          {isRevoked && (
            <div style={{ marginBottom: '18px' }}>
              <button
                type="button"
                onClick={() => checkLicense(true)}
                disabled={rechecking}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '8px 16px',
                  borderRadius: '10px',
                  border: '1px solid rgba(56, 189, 248, 0.4)',
                  background: 'rgba(2, 132, 199, 0.16)',
                  color: '#38bdf8',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: rechecking ? 'wait' : 'pointer',
                }}
              >
                <RefreshCw size={15} />
                <span>{rechecking ? 'جاري التحقق من حالة النسخة...' : 'إعادة التحقق من حالة النسخة الآن'}</span>
              </button>
            </div>
          )}

          {/* Steps Card */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: '8px',
              marginBottom: '20px',
              textAlign: 'right',
            }}
          >
            <div style={{ background: 'rgba(30, 41, 59, 0.6)', border: '1px solid #334155', borderRadius: '10px', padding: '10px' }}>
              <div style={{ fontSize: '11px', color: '#38bdf8', fontWeight: 800, marginBottom: '2px' }}>١. انسخ البصمة</div>
              <div style={{ fontSize: '10px', color: '#94a3b8' }}>انسخ كود جهازك الفريد</div>
            </div>
            <div style={{ background: 'rgba(30, 41, 59, 0.6)', border: '1px solid #334155', borderRadius: '10px', padding: '10px' }}>
              <div style={{ fontSize: '11px', color: '#10b981', fontWeight: 800, marginBottom: '2px' }}>٢. راسل الأدمن</div>
              <div style={{ fontSize: '10px', color: '#94a3b8' }}>أرسل الكود عبر واتساب</div>
            </div>
            <div style={{ background: 'rgba(30, 41, 59, 0.6)', border: '1px solid #334155', borderRadius: '10px', padding: '10px' }}>
              <div style={{ fontSize: '11px', color: '#f59e0b', fontWeight: 800, marginBottom: '2px' }}>٣. التفعيل والتهيئة</div>
              <div style={{ fontSize: '10px', color: '#94a3b8' }}>الصق الكود وابدأ فوراً</div>
            </div>
          </div>

          {/* HWID Card */}
          <div
            style={{
              background: 'rgba(2, 6, 23, 0.9)',
              border: '1px solid rgba(6, 182, 212, 0.3)',
              borderRadius: '12px',
              padding: '14px',
              marginBottom: '18px',
              textAlign: 'right',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
              <span style={{ fontSize: '12px', color: '#94a3b8', fontWeight: 700 }}>
                كود بصمة جهازك الفريد (Hardware ID):
              </span>
              <span style={{ fontSize: '10px', background: 'rgba(6,182,212,0.15)', color: '#38bdf8', padding: '2px 8px', borderRadius: '4px', fontWeight: 800 }}>
                فريد وخاص بهذا الجهاز
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', background: 'rgba(15, 23, 42, 0.8)', padding: '10px 14px', borderRadius: '8px', border: '1px solid #334155' }}>
              <code style={{ fontSize: '17px', fontWeight: 900, color: '#38bdf8', letterSpacing: '1.5px', direction: 'ltr' }}>
                {licenseStatus?.hardwareId || 'جاري قراءة البصمة...'}
              </code>
              <button
                type="button"
                onClick={handleCopyHWID}
                className="btn-secondary"
                style={{ padding: '6px 14px', fontSize: '12px', minHeight: '32px', display: 'flex', alignItems: 'center', gap: '6px' }}
              >
                {copied ? <CheckCircle2 size={15} color="#10b981" /> : <Copy size={15} />}
                <span>{copied ? 'تم النسخ!' : 'نسخ الكود'}</span>
              </button>
            </div>
          </div>

          {/* Admin Contact Strip */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              padding: '12px 16px',
              background: 'rgba(16, 185, 129, 0.08)',
              border: '1px solid rgba(16, 185, 129, 0.25)',
              borderRadius: '12px',
              marginBottom: '20px',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <PhoneCall size={18} color="#10b981" />
              <span style={{ fontSize: '12.5px', color: '#e2e8f0' }}>للتواصل مع الأدمن والدعم الفني:</span>
              <strong style={{ fontSize: '14px', color: '#10b981', letterSpacing: '0.5px', direction: 'ltr' }}>
                {DEVELOPER_PHONE}
              </strong>
            </div>

            <a
              href={`https://wa.me/${DEVELOPER_WHATSAPP}?text=${whatsappMsg}`}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 14px',
                background: '#10b981',
                color: '#ffffff',
                borderRadius: '8px',
                fontSize: '12px',
                fontWeight: 800,
                textDecoration: 'none',
                boxShadow: '0 4px 12px rgba(16, 185, 129, 0.3)',
              }}
            >
              <Smartphone size={15} />
              <span>إرسال البصمة عبر واتساب</span>
            </a>
          </div>

          {/* Key Activation Form */}
          <form onSubmit={(e) => handleActivate(e, true)} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ textAlign: 'right' }}>
              <label style={{ fontSize: '12px', fontWeight: 800, color: '#e2e8f0', display: 'block', marginBottom: '6px' }}>
                أدخل كود التفعيل المعتمد (Activation Key):
              </label>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <input
                  type="text"
                  placeholder="LIC2-..."
                  className="input-control"
                  style={{
                    fontSize: '14px',
                    fontFamily: 'monospace',
                    minHeight: '44px',
                    textAlign: 'left',
                    direction: 'ltr',
                    background: 'rgba(2, 6, 23, 0.85)',
                    border: '1px solid #475569',
                    borderRadius: '10px',
                    color: '#f8fafc',
                    padding: '10px 14px',
                    flex: 1,
                  }}
                  value={activationKey}
                  onChange={(e) => setActivationKey(e.target.value)}
                  required
                />
                <button
                  type="button"
                  onClick={handlePasteClipboard}
                  style={{
                    height: '44px',
                    padding: '0 14px',
                    borderRadius: '10px',
                    border: '1px solid #0284c7',
                    background: 'rgba(2, 132, 199, 0.2)',
                    color: '#38bdf8',
                    fontWeight: 800,
                    fontSize: '12.5px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    flexShrink: 0,
                    transition: 'all 0.15s ease',
                  }}
                  title="لصق الكود من الحافظة بضغطة واحدة"
                >
                  <Copy size={15} />
                  <span>لصق الكود</span>
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={activating}
              className="btn-primary"
              style={{
                width: '100%',
                minHeight: '46px',
                fontSize: '14px',
                fontWeight: 900,
                background: 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)',
                borderRadius: '10px',
                boxShadow: '0 6px 20px rgba(2, 132, 199, 0.4)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                cursor: 'pointer',
                color: '#ffffff',
                border: 'none',
              }}
            >
              {activating ? (
                <span>جاري فحص كود التفعيل...</span>
              ) : (
                <>
                  <KeyRound size={18} />
                  <span>تفعيل البرنامج وبدء العمل</span>
                </>
              )}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const showTrialBanner = Boolean(isDesktop && licenseStatus?.isTrial && !licenseStatus?.isExpired && !isRevoked);

  if (!showTrialBanner) {
    return <>{children}</>;
  }

  const remainingHours =
    typeof licenseStatus?.hoursLeft === 'number' && licenseStatus.hoursLeft > 0
      ? Math.min(48, Math.max(1, Math.round(licenseStatus.hoursLeft)))
      : Math.min(48, Math.max(1, Number(licenseStatus?.daysLeft || 2) * 24));

  const isLowHours = remainingHours <= 12;

  return (
    <div
      className="trial-shell-frame"
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: 'var(--app-viewport-h, 100vh)',
        maxHeight: 'var(--app-viewport-h, 100vh)',
        width: 'var(--app-viewport-w, 100vw)',
        maxWidth: 'var(--app-viewport-w, 100vw)',
        overflow: 'hidden',
      }}
    >
      {/* Welcoming, non-intrusive 48-hour Free Trial Banner */}
      <div
        dir="rtl"
        role="status"
        style={{
          background: isLowHours
            ? 'linear-gradient(90deg, #b45309 0%, #92400e 100%)'
            : 'linear-gradient(90deg, #0f766e 0%, #0369a1 100%)',
          color: '#ffffff',
          padding: '5px 14px',
          minHeight: '36px',
          maxHeight: '40px',
          fontSize: '12px',
          fontWeight: 700,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          zIndex: 9999,
          flexShrink: 0,
          overflow: 'hidden',
          boxShadow: '0 2px 8px rgba(0, 0, 0, 0.18)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            minWidth: 0,
            overflow: 'hidden',
          }}
        >
          <Sparkles size={15} color="#fde68a" style={{ flexShrink: 0 }} />
          <span
            style={{
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            فترتك التجريبية المجانية نشطة — متبقي{' '}
            <strong style={{ color: '#fef08a' }}>{remainingHours} ساعة</strong>
            <span style={{ opacity: 0.85, marginRight: '8px', fontWeight: 500 }}>
              (جميع المزايا مفتوحة بالكامل لتجربة النظام)
            </span>
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          <button
            type="button"
            onClick={handleCopyHWID}
            title={`نسخ كود بصمة الجهاز: ${licenseStatus?.hardwareId || ''}`}
            style={{
              background: 'rgba(255, 255, 255, 0.14)',
              border: '1px solid rgba(255, 255, 255, 0.32)',
              borderRadius: '6px',
              color: '#ffffff',
              padding: '3px 9px',
              fontSize: '11px',
              cursor: 'pointer',
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              whiteSpace: 'nowrap',
            }}
          >
            {copied ? <CheckCircle2 size={12} color="#86efac" /> : <Copy size={12} />}
            <span style={{ direction: 'ltr', fontFamily: 'monospace' }}>
              {copied ? 'تم النسخ' : licenseStatus?.hardwareId || 'HWID'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowActivateModal(true)}
            style={{
              background: '#ffffff',
              border: '1px solid rgba(255, 255, 255, 0.9)',
              borderRadius: '6px',
              color: isLowHours ? '#92400e' : '#0369a1',
              padding: '3px 11px',
              fontSize: '11.5px',
              cursor: 'pointer',
              fontWeight: 900,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              whiteSpace: 'nowrap',
              boxShadow: '0 1px 4px rgba(0, 0, 0, 0.15)',
            }}
          >
            <KeyRound size={12} />
            <span>تفعيل النسخة</span>
          </button>
        </div>
      </div>

      {/* Main AppShell Viewport Container (exact 100% remaining height, zero clipping) */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          width: '100%',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          ['--app-viewport-h' as any]: '100%',
          ['--app-viewport-w' as any]: '100%',
        }}
      >
        {children}
      </div>

      {/* Inline Quick Activation Modal (opened from "تفعيل النسخة") */}
      {showActivateModal && (
        <div
          dir="rtl"
          role="dialog"
          aria-modal="true"
          aria-label="تفعيل النسخة الدائمة"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowActivateModal(false);
          }}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.72)',
            backdropFilter: 'blur(4px)',
            zIndex: 100000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            style={{
              maxWidth: '520px',
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              background: 'var(--bg-surface, var(--bg-secondary))',
              border: '1px solid var(--border-color)',
              borderRadius: '16px',
              padding: '22px',
              boxShadow: '0 24px 60px rgba(0, 0, 0, 0.45)',
              color: 'var(--text-main)',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                paddingBottom: '12px',
                marginBottom: '14px',
                borderBottom: '1px solid var(--border-color)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div
                  style={{
                    width: '38px',
                    height: '38px',
                    borderRadius: '10px',
                    background: 'rgba(2, 132, 199, 0.14)',
                    color: 'var(--accent-cyan)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <KeyRound size={20} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900, color: 'var(--text-main)' }}>
                    تفعيل نسخة Labryo LIMS
                  </h3>
                  <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '5px', marginTop: '2px' }}>
                    <Clock size={12} />
                    <span>متبقي {remainingHours} ساعة في فترتك التجريبية المجانية</span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowActivateModal(false)}
                aria-label="إغلاق نافذة التفعيل"
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  background: 'var(--bg-card)',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <X size={16} />
              </button>
            </div>

            {/* HWID Copy Box */}
            <div
              style={{
                background: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
                borderRadius: '10px',
                padding: '12px',
                marginBottom: '14px',
              }}
            >
              <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '6px' }}>
                كود بصمة جهازك الفريد (أرسله للدعم الفني لاستلام مفتاح التفعيل):
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <code
                  style={{
                    fontSize: '15px',
                    fontWeight: 900,
                    color: 'var(--accent-cyan)',
                    letterSpacing: '1px',
                    direction: 'ltr',
                  }}
                >
                  {licenseStatus?.hardwareId || '...'}
                </code>
                <button
                  type="button"
                  onClick={handleCopyHWID}
                  className="btn-secondary"
                  style={{ padding: '5px 10px', fontSize: '11.5px' }}
                >
                  {copied ? <CheckCircle2 size={14} color="#10b981" /> : <Copy size={14} />}
                  <span>{copied ? 'تم النسخ' : 'نسخ'}</span>
                </button>
              </div>
            </div>

            {/* WhatsApp Quick Send */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                padding: '10px 12px',
                borderRadius: '10px',
                background: 'rgba(16, 185, 129, 0.08)',
                border: '1px solid rgba(16, 185, 129, 0.28)',
                marginBottom: '14px',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}>
                <PhoneCall size={15} color="#10b981" />
                <span>الدعم والتفعيل:</span>
                <strong style={{ color: '#10b981', direction: 'ltr' }}>{DEVELOPER_PHONE}</strong>
              </div>
              <a
                href={`https://wa.me/${DEVELOPER_WHATSAPP}?text=${whatsappMsg}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '6px 12px',
                  borderRadius: '7px',
                  background: '#10b981',
                  color: '#ffffff',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  textDecoration: 'none',
                }}
              >
                <Smartphone size={14} />
                <span>إرسال عبر واتساب</span>
              </a>
            </div>

            {/* Activation Key Input */}
            <form onSubmit={(e) => handleActivate(e, false)} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <label className="input-label" style={{ fontWeight: 800, marginBottom: '6px' }}>
                  مفتاح التفعيل المعتمد (يبدأ بـ LIC2-):
                </label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <input
                    type="text"
                    placeholder="LIC2-..."
                    className="input-control"
                    style={{
                      fontFamily: 'monospace',
                      direction: 'ltr',
                      textAlign: 'left',
                      minHeight: '40px',
                      flex: 1,
                    }}
                    value={activationKey}
                    onChange={(e) => setActivationKey(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    onClick={handlePasteClipboard}
                    className="btn-secondary"
                    style={{ flexShrink: 0, height: '40px' }}
                  >
                    <Copy size={14} />
                    <span>لصق</span>
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', marginTop: '4px' }}>
                <Link
                  href="/system?tab=license"
                  onClick={() => setShowActivateModal(false)}
                  style={{
                    fontSize: '11.5px',
                    color: 'var(--text-muted)',
                    textDecoration: 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontWeight: 700,
                  }}
                >
                  <ExternalLink size={13} />
                  <span>فتح صفحة الترخيص والإعدادات</span>
                </Link>

                <button
                  type="submit"
                  disabled={activating}
                  className="btn-cyan-primary"
                  style={{ padding: '9px 20px', fontWeight: 900 }}
                >
                  <KeyRound size={15} />
                  <span>{activating ? 'جاري التفعيل...' : 'تفعيل النسخة الآن'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
