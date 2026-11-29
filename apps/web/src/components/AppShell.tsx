'use client';

import React, { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { Menu, FlaskConical } from 'lucide-react';
import UpdateNotificationBanner from './common/UpdateNotificationBanner';
import ReceptionSidebar from '../widgets/unified-workspace/ui/ReceptionSidebar';

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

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

  const HIDE_SHELL = ['/login', '/showcase', '/connect', '/ready', '/health'];
  const hideShell = HIDE_SHELL.includes(pathname) || pathname?.startsWith('/verify') || pathname?.startsWith('/admin');
  if (hideShell) return <>{children}</>;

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
          {children}
        </main>
      </div>
    </div>
  );
}
