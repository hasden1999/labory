'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Menu, FlaskConical, HardDrive, Lock, ShieldAlert } from 'lucide-react';
import UpdateNotificationBanner from './common/UpdateNotificationBanner';
import ReceptionSidebar from '../widgets/unified-workspace/ui/ReceptionSidebar';
import { fetchCurrentAuthSession } from '../lib/adminAuth';
import { canRoleAccessRoute, getStaffRoleMeta, normalizeRoleClient } from '../lib/staffRoles';
import { canPairedDeviceRoleAccessRoute, getPairedDeviceRoleMeta } from '../lib/lanDeviceRoles';

const LanNotificationsHub = dynamic(
  () => import('../features/lan-notifications').then((m) => m.LanNotificationsHub),
  { ssr: false }
);
const LanChatHub = dynamic(
  () => import('../features/lan-chat').then((m) => m.LanChatHub),
  { ssr: false }
);
const SupervisorReviewInboxHub = dynamic(
  () => import('../features/supervisor-review').then((m) => m.SupervisorReviewInboxHub),
  { ssr: false }
);

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [diskWarning, setDiskWarning] = useState<{ level: 'WARNING' | 'CRITICAL'; message: string } | null>(null);
  const [diskBannerDismissed, setDiskBannerDismissed] = useState(false);
  const [requiresLoginRedirect, setRequiresLoginRedirect] = useState(false);
  const [routeAccessBlocked, setRouteAccessBlocked] = useState<{
    roleLabelAr: string;
    homePath: string;
  } | null>(null);

  const HIDE_SHELL = ['/login', '/showcase', '/connect', '/ready', '/health'];
  const hideShell = HIDE_SHELL.includes(pathname) || pathname?.startsWith('/verify') || pathname?.startsWith('/admin');

  // Enforce Multi-User login & role route gate cleanly on protected workspace routes (zero overhead in SINGLE_USER mode)
  useEffect(() => {
    if (typeof window === 'undefined' || hideShell) {
      setRequiresLoginRedirect(false);
      setRouteAccessBlocked(null);
      return;
    }
    let active = true;
    const checkAuthGate = (force = false) => {
      void fetchCurrentAuthSession({ force }).then((res) => {
        if (!active) return;
        if (res.authMode === 'MULTI_USER' && !res.authenticated) {
          setRouteAccessBlocked(null);
          setRequiresLoginRedirect(true);
          router.replace('/login');
          return;
        }
        setRequiresLoginRedirect(false);
        if (res.authMode === 'MULTI_USER' && res.authenticated && res.user) {
          const normalizedRole = normalizeRoleClient(res.user.role);
          const currentPath = pathname || '/';
          if (normalizedRole !== 'OWNER' && !canRoleAccessRoute(normalizedRole, currentPath)) {
            const meta = getStaffRoleMeta(normalizedRole);
            setRouteAccessBlocked({
              roleLabelAr: meta.labelAr,
              homePath: meta.defaultHomePath || '/',
            });
            return;
          }
        } else if (
          res.authMode === 'SINGLE_USER' &&
          res.authenticated &&
          res.user?.deviceRole &&
          res.user.role !== 'OWNER'
        ) {
          const currentPath = pathname || '/';
          if (!canPairedDeviceRoleAccessRoute(res.user.deviceRole, currentPath)) {
            const devMeta = getPairedDeviceRoleMeta(res.user.deviceRole);
            const fallbackHome = devMeta.mappedStaffRole
              ? getStaffRoleMeta(devMeta.mappedStaffRole).defaultHomePath || '/'
              : '/';
            setRouteAccessBlocked({
              roleLabelAr: devMeta.labelAr,
              homePath: fallbackHome,
            });
            return;
          }
        }
        setRouteAccessBlocked(null);
      });
    };
    const forceCheckAuthGate = () => checkAuthGate(true);
    checkAuthGate(false);
    window.addEventListener('labryo:auth-changed', forceCheckAuthGate);
    window.addEventListener('labryo:setting', forceCheckAuthGate);
    return () => {
      active = false;
      window.removeEventListener('labryo:auth-changed', forceCheckAuthGate);
      window.removeEventListener('labryo:setting', forceCheckAuthGate);
    };
  }, [hideShell, pathname, router]);

  // Batch 4 (AUD-18): Non-blocking disk-space monitor via /health (checks on mount + every 10 minutes)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let cancelled = false;
    const pollDiskHealth = async () => {
      try {
        const res = await fetch('/health', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        const level = data?.disk?.level;
        const message = data?.disk?.message;
        if (!cancelled && (level === 'WARNING' || level === 'CRITICAL') && typeof message === 'string') {
          setDiskWarning({ level, message });
          if (level === 'CRITICAL') setDiskBannerDismissed(false);
        } else if (!cancelled && level === 'OK') {
          setDiskWarning(null);
        }
      } catch {}
    };
    void pollDiskHealth();
    const timer = setInterval(pollDiskHealth, 10 * 60 * 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      localStorage.removeItem('labryo_intake_view_mode');
    } catch (e) {}

    // Adaptive viewport scaling for non-Electron LAN desktop/laptop browsers.
    // Inside Electron desktop, main.js manages native webContents.setZoomFactor.
    const isElectron = Boolean(
      (window as any).electronDesktop?.isDesktop || /electron/i.test(navigator.userAgent || '')
    );
    if (isElectron) return;

    const REF_W = 1440;
    const REF_H = 820;
    const MIN_Z = 0.65;

    const applyBrowserAdaptiveScale = () => {
      const root = document.documentElement;
      const body = document.body;

      // Clear overflow lock briefly if needed? Better: lock overflow first when scaling so
      // clientWidth/clientHeight reflect the true scrollbar-free viewport without 17px drift.
      const rawVw = window.innerWidth;
      const rawVh = window.innerHeight;

      // Mobile viewports (<768px) use the dedicated responsive drawer/tab layout.
      if (rawVw < 768) {
        root.style.zoom = '';
        root.style.overflow = '';
        if (body) body.style.overflow = '';
        root.style.removeProperty('--app-viewport-w');
        root.style.removeProperty('--app-viewport-h');
        return;
      }

      const raw = Math.min(rawVw / REF_W, rawVh / REF_H);
      if (raw >= 0.99) {
        root.style.zoom = '';
        root.style.overflow = '';
        if (body) body.style.overflow = '';
        root.style.removeProperty('--app-viewport-w');
        root.style.removeProperty('--app-viewport-h');
        return;
      }

      root.style.overflow = 'hidden';
      if (body) body.style.overflow = 'hidden';
      const vw = root.clientWidth || rawVw;
      const vh = root.clientHeight || rawVh;

      const z = Math.round(Math.max(MIN_Z, Math.min(1, Math.min(vw / REF_W, vh / REF_H))) * 100) / 100;
      root.style.zoom = String(z);
      // Floor compensated dimensions so (floor(dim / z) * z) <= dim — never triggers outer scrollbars or RTL left clipping
      root.style.setProperty('--app-viewport-w', `${Math.floor(vw / z)}px`);
      root.style.setProperty('--app-viewport-h', `${Math.floor(vh / z)}px`);
    };

    applyBrowserAdaptiveScale();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onResize = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(applyBrowserAdaptiveScale, 80);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (timer) clearTimeout(timer);
      const root = document.documentElement;
      root.style.zoom = '';
      root.style.overflow = '';
      if (document.body) document.body.style.overflow = '';
      root.style.removeProperty('--app-viewport-w');
      root.style.removeProperty('--app-viewport-h');
    };
  }, []);

  if (hideShell) return <>{children}</>;

  if (requiresLoginRedirect) {
    return (
      <div
        dir="rtl"
        style={{
          height: '100vh',
          width: '100vw',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '12px',
          backgroundColor: 'var(--bg-primary)',
          color: 'var(--text-main)',
        }}
      >
        <Lock size={34} color="#0f766e" />
        <div style={{ fontSize: '15px', fontWeight: 900 }}>
          وضع تعدد الموظفين مفعل — جارٍ التحويل إلى شاشة تسجيل الدخول...
        </div>
      </div>
    );
  }

  return (
    <div
      dir="rtl"
      className="app-shell-root"
      style={{
        height: 'var(--app-viewport-h, 100vh)',
        width: 'var(--app-viewport-w, 100vw)',
        maxHeight: 'var(--app-viewport-h, 100vh)',
        maxWidth: 'var(--app-viewport-w, 100vw)',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'row',
        backgroundColor: 'var(--bg-primary)',
        color: 'var(--text-main)',
        fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif",
        boxSizing: 'border-box',
        transition: 'background-color 0.15s ease, color 0.15s ease',
      }}
    >
      {/* Mobile Top Bar (< 768px only, hidden on '/' which has ReceptionHeader mobile button) */}
      {pathname !== '/' && (
        <div className="mobile-app-topbar mobile-only-flex" style={{ display: 'none' }}>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('labryo:toggle-mobile-nav'))}
            aria-label="فتح قائمة التنقل"
            style={{
              minWidth: '40px',
              minHeight: '40px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-main)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <Menu size={20} />
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 900, fontSize: '15px', color: 'var(--text-main)' }}>
            <FlaskConical size={18} color="#0f766e" />
            <span>Labryo LIMS</span>
          </div>
          <div style={{ width: '40px' }} />
        </div>
      )}

      {/* 1. Unified Right Sidebar (Exact same sidebar as Main Screen '/') */}
      <ReceptionSidebar />

      {/* 2. Unified Zero-Scroll Main Workspace Area */}
      <div
        style={{
          flex: 1,
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          minWidth: 0,
          minHeight: 0,
        }}
      >
        <UpdateNotificationBanner />
        {diskWarning && !diskBannerDismissed && (
          <div
            role="status"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              padding: '7px 14px',
              backgroundColor: diskWarning.level === 'CRITICAL' ? '#fef2f2' : '#fffbeb',
              borderBottom:
                diskWarning.level === 'CRITICAL'
                  ? '1px solid #fecaca'
                  : '1px solid #fde68a',
              color: diskWarning.level === 'CRITICAL' ? '#991b1b' : '#92400e',
              fontSize: '12.5px',
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <HardDrive size={15} />
              <span>{diskWarning.message}</span>
            </div>
            {diskWarning.level !== 'CRITICAL' && (
              <button
                type="button"
                onClick={() => setDiskBannerDismissed(true)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'inherit',
                  fontWeight: 800,
                  cursor: 'pointer',
                  fontSize: '12px',
                }}
              >
                إغلاق
              </button>
            )}
          </div>
        )}
        <main
          style={{
            flex: 1,
            height: '100%',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
          }}
        >
          {routeAccessBlocked ? (
            <div
              dir="rtl"
              style={{
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '24px',
              }}
            >
              <div
                style={{
                  maxWidth: '460px',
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
                <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 900, color: 'var(--text-main)' }}>
                  هذه الصفحة خارج صلاحيات دورك الحالي
                </h2>
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-muted)', lineHeight: 1.65 }}>
                  حسابك المسجّل بصلاحية <strong>{routeAccessBlocked.roleLabelAr}</strong> لا يملك إذن الوصول إلى هذا القسم.
                  يرجى العودة لشاشتك المخصصة أو تسجيل الدخول بحساب آخر.
                </p>
                <div style={{ display: 'flex', gap: '8px', marginTop: '6px', flexWrap: 'wrap', justifyContent: 'center' }}>
                  <Link
                    href={routeAccessBlocked.homePath}
                    className="btn-primary"
                    style={{ textDecoration: 'none', padding: '8px 18px', fontSize: '12.5px', fontWeight: 800 }}
                  >
                    الانتقال لشاشتي الرئيسية
                  </Link>
                  <Link
                    href="/login"
                    className="btn-secondary"
                    style={{ textDecoration: 'none', padding: '8px 16px', fontSize: '12.5px', fontWeight: 700 }}
                  >
                    تبديل الحساب
                  </Link>
                </div>
              </div>
            </div>
          ) : (
            children
          )}
        </main>
      </div>

      {/* 3. Unified Floating LAN Collaboration Dock (Notifications + Internal Chat + Supervisor Reviews) */}
      <div
        className="no-print"
        style={{
          position: 'fixed',
          bottom: '70px',
          left: '14px',
          zIndex: 8800,
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
        }}
      >
        <LanNotificationsHub />
        <LanChatHub />
        <SupervisorReviewInboxHub />
      </div>
    </div>
  );
}
