'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import {
  FlaskConical,
  Users,
  Settings as SettingsIcon,
  Moon,
  Sun,
  Cpu,
  Wallet,
  Headphones,
  Compass,
  ClipboardList,
  LogOut,
  LogIn,
  X,
} from 'lucide-react';
import { useTheme } from '../../../components/ThemeContext';
import {
  AdminUser,
  fetchCurrentAuthSession,
  logoutAuthSession,
} from '../../../lib/adminAuth';
import {
  flushIntakeBeforeNavigation,
  hasPendingIntakeChanges,
  hasRegisteredIntakeFlush,
} from '../lib/intakeAutoSave';

const RemoteSupportModal = dynamic(
  () => import('../../../components/common/RemoteSupportModal'),
  { ssr: false }
);

const ROLE_LABELS_AR: Record<string, string> = {
  OWNER: 'مدير المختبر',
  PATHOLOGIST: 'طبيب مختص',
  TECHNICIAN: 'فني مختبر',
  RECEPTION: 'استقبال',
  ACCOUNTANT: 'محاسب',
};

export default function ReceptionSidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const [showSupportModal, setShowSupportModal] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'SINGLE_USER' | 'MULTI_USER'>('SINGLE_USER');
  const [authUser, setAuthUser] = useState<AdminUser | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const isFlushingNavRef = useRef(false);

  useEffect(() => {
    const onToggle = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (typeof detail?.open === 'boolean') {
        setMobileOpen(detail.open);
      } else {
        setMobileOpen((prev) => !prev);
      }
    };
    window.addEventListener('labryo:toggle-mobile-nav', onToggle);
    return () => window.removeEventListener('labryo:toggle-mobile-nav', onToggle);
  }, []);

  // Load & subscribe to auth session / authMode state
  useEffect(() => {
    let active = true;
    const syncAuth = () => {
      void fetchCurrentAuthSession().then((res) => {
        if (!active) return;
        setAuthMode(res.authMode);
        setAuthUser(res.authenticated ? res.user : null);
      });
    };

    syncAuth();
    window.addEventListener('labryo:auth-changed', syncAuth);
    window.addEventListener('labryo:setting', syncAuth);
    return () => {
      active = false;
      window.removeEventListener('labryo:auth-changed', syncAuth);
      window.removeEventListener('labryo:setting', syncAuth);
    };
  }, []);

  // Close drawer cleanly on route change or Escape key
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  // Warm up primary section route chunks in the background after initial idle
  useEffect(() => {
    const timer = setTimeout(() => {
      for (const route of ['/', '/patients', '/financials', '/devices', '/settings']) {
        if (route !== pathname) {
          try {
            router.prefetch(route);
          } catch {}
        }
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [router]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  const isOwner = authMode === 'SINGLE_USER' || authUser?.role === 'OWNER';

  const navItems = [
    { href: '/', label: 'الشاشة الرئيسية', icon: FlaskConical, matchPaths: ['/'] },
    { href: '/patients', label: 'سجل المرضى والنتائج', icon: Users, matchPaths: ['/patients', '/samples', '/results'] },
    { href: '/financials', label: 'الصندوق والحسابات', icon: Wallet, matchPaths: ['/financials', '/debts', '/expenses', '/doctors', '/dashboard'] },
    { href: '/devices', label: 'الأجهزة والمخزون', icon: Cpu, matchPaths: ['/devices', '/inventory'] },
    { href: '/settings', label: 'الإعدادات والتحاليل', icon: SettingsIcon, matchPaths: ['/settings', '/catalog', '/staff', '/license'] },
    ...(isOwner
      ? [{ href: '/audit-logs', label: 'سجل التدقيق', icon: ClipboardList, matchPaths: ['/audit-logs'] }]
      : []),
  ];

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      if (hasRegisteredIntakeFlush()) {
        await flushIntakeBeforeNavigation();
      }
      await logoutAuthSession();
      setAuthUser(null);
      router.push('/login');
    } finally {
      setLoggingOut(false);
    }
  };

  const handleNavLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, targetHref: string) => {
    if (
      targetHref === pathname ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey ||
      e.button !== 0 ||
      !hasRegisteredIntakeFlush() ||
      !hasPendingIntakeChanges()
    ) {
      return;
    }

    e.preventDefault();
    if (isFlushingNavRef.current) return;
    isFlushingNavRef.current = true;
    setMobileOpen(false);
    void (async () => {
      try {
        await flushIntakeBeforeNavigation();
      } finally {
        isFlushingNavRef.current = false;
        router.push(targetHref);
      }
    })();
  };

  const isDark = theme === 'dark';

  return (
    <>
      {mobileOpen && (
        <div
          className="reception-drawer-backdrop"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}
      <aside
        ref={sidebarRef}
        dir="rtl"
        aria-label="القائمة الرئيسية"
        className={`reception-sidebar${mobileOpen ? ' is-mobile-open' : ''}`}
        style={{
          width: '190px',
          minWidth: '190px',
          maxWidth: '190px',
          height: '100%',
          backgroundColor: 'var(--bg-card)',
          borderLeft: '1px solid var(--border-color)',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          flexShrink: 0,
          userSelect: 'none',
          zIndex: 20,
          boxSizing: 'border-box',
          transition: 'background-color 0.15s ease, border-color 0.15s ease',
        }}
      >
        {/* 1. Top Brand Logo & Subtitle */}
        <div>
          <div
            style={{
              padding: '16px 14px 12px 14px',
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
              <div
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '9px',
                  background: 'linear-gradient(135deg, #0f766e 0%, #0d9488 100%)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#ffffff',
                  boxShadow: '0 2px 6px rgba(15, 118, 110, 0.25)',
                  flexShrink: 0,
                }}
              >
                <FlaskConical size={20} />
              </div>
              <div style={{ overflow: 'hidden' }}>
                <h1
                  style={{
                    margin: 0,
                    fontSize: '15px',
                    fontWeight: 900,
                    color: 'var(--text-main)',
                    lineHeight: 1.1,
                    letterSpacing: '-0.2px',
                  }}
                >
                  Labryo
                </h1>
                <span
                  style={{
                    fontSize: '9.5px',
                    color: 'var(--text-muted)',
                    fontWeight: 600,
                    display: 'block',
                    marginTop: '2px',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  نظام إدارة المختبرات الطبية
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="reception-drawer-close"
              aria-label="إغلاق القائمة"
            >
              <X size={18} />
            </button>
          </div>

          {/* 2. Navigation Items List */}
          <nav
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
              padding: '12px 8px',
            }}
          >
            {navItems.map((item) => {
              const isActive = item.href === '/'
                ? pathname === '/'
                : item.matchPaths.some((p) => pathname === p || pathname?.startsWith(p + '/'));
              const Icon = item.icon;
              const activeColor = isDark ? '#2dd4bf' : '#0f766e';
              const activeBg = isDark ? 'rgba(20, 184, 166, 0.16)' : '#e3f4f1';

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  prefetch={true}
                  onClick={(e) => handleNavLinkClick(e, item.href)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    textDecoration: 'none',
                    fontSize: '13px',
                    fontWeight: isActive ? 800 : 600,
                    color: isActive ? activeColor : 'var(--text-muted)',
                    backgroundColor: isActive ? activeBg : 'transparent',
                    borderRight: isActive ? `3px solid ${activeColor}` : '3px solid transparent',
                    transition: 'background 0.12s ease, color 0.12s ease',
                    position: 'relative',
                  }}
                >
                  <Icon
                    size={17}
                    color={isActive ? activeColor : 'var(--text-muted)'}
                    style={{ flexShrink: 0 }}
                  />
                  <span style={{ whiteSpace: 'nowrap' }}>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        {/* 3. Bottom Controls: Guided Tour, Support, Dark Mode Toggle & Signed-in User */}
        <div
          style={{
            padding: '10px 14px',
            borderTop: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: '7px',
          }}
        >
          {/* Interactive Guided Tour Replay Button */}
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              if (typeof window !== 'undefined') {
                window.dispatchEvent(
                  new CustomEvent('labryo:start-guided-tour', { detail: { auto: false } })
                );
              }
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              width: '100%',
              padding: '6px 10px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-main)',
              cursor: 'pointer',
              fontSize: '11.5px',
              fontWeight: 700,
              transition: 'all 0.15s ease',
            }}
            title="إعادة تشغيل الجولة التفاعلية لشرح أقسام النظام"
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Compass size={14} color="var(--accent-cyan)" />
              <span>دليل الاستخدام</span>
            </span>
            <span
              style={{
                fontSize: '9.5px',
                padding: '1px 5px',
                borderRadius: '4px',
                backgroundColor: 'var(--accent-cyan-subtle, rgba(6, 182, 212, 0.12))',
                color: 'var(--accent-cyan)',
                fontWeight: 800,
              }}
            >
              جولة
            </span>
          </button>

          {/* Remote Support Button */}
          <button
            type="button"
            onClick={() => setShowSupportModal(true)}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              width: '100%',
              padding: '7px 10px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-main)',
              cursor: 'pointer',
              fontSize: '11.5px',
              fontWeight: 700,
              transition: 'all 0.15s ease',
            }}
            title="طلب المساعدة والدعم الفني المباشر"
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Headphones size={14} color="#0f766e" />
              <span>الدعم الفني</span>
            </span>
            <span
              style={{
                fontSize: '10px',
                padding: '1px 5px',
                borderRadius: '4px',
                backgroundColor: 'rgba(15, 118, 110, 0.12)',
                color: '#0f766e',
                fontWeight: 800,
              }}
            >
              مباشر
            </span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              width: '100%',
              padding: '7px 10px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-main)',
              cursor: 'pointer',
              fontSize: '11.5px',
              fontWeight: 700,
              transition: 'all 0.15s ease',
            }}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              {theme === 'dark' ? (
                <Sun size={14} color="#f59e0b" />
              ) : (
                <Moon size={14} color="#0f766e" />
              )}
              <span>{theme === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي'}</span>
            </span>
            <span
              style={{
                fontSize: '10px',
                padding: '1px 5px',
                borderRadius: '4px',
                backgroundColor: 'var(--bg-card-hover)',
                color: 'var(--text-muted)',
              }}
            >
              {theme === 'dark' ? 'DARK' : 'LIGHT'}
            </span>
          </button>

          {authMode === 'MULTI_USER' ? (
            authUser ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '6px',
                  padding: '6px 8px',
                  borderRadius: '8px',
                  backgroundColor: 'var(--bg-input)',
                  border: '1px solid var(--border-color)',
                }}
              >
                <div style={{ minWidth: 0, overflow: 'hidden' }}>
                  <div
                    style={{
                      fontSize: '11.5px',
                      fontWeight: 800,
                      color: 'var(--text-main)',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                    title={authUser.name}
                  >
                    {authUser.name}
                  </div>
                  <div style={{ fontSize: '9.5px', color: 'var(--accent-cyan)', fontWeight: 700 }}>
                    {ROLE_LABELS_AR[authUser.role] || authUser.role}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  disabled={loggingOut}
                  title="تسجيل الخروج"
                  aria-label="تسجيل الخروج"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '3px',
                    padding: '4px 7px',
                    borderRadius: '6px',
                    border: '1px solid rgba(239, 68, 68, 0.35)',
                    backgroundColor: 'rgba(239, 68, 68, 0.1)',
                    color: '#ef4444',
                    cursor: loggingOut ? 'not-allowed' : 'pointer',
                    fontSize: '10px',
                    fontWeight: 800,
                    flexShrink: 0,
                  }}
                >
                  <LogOut size={12} />
                  <span>خروج</span>
                </button>
              </div>
            ) : (
              <Link
                href="/login"
                onClick={(e) => handleNavLinkClick(e, '/login')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  padding: '7px 10px',
                  borderRadius: '8px',
                  textDecoration: 'none',
                  backgroundColor: '#0f766e',
                  color: '#ffffff',
                  fontSize: '11.5px',
                  fontWeight: 800,
                }}
              >
                <LogIn size={13} />
                <span>تسجيل الدخول</span>
              </Link>
            )
          ) : (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingTop: '4px',
              }}
            >
              <div>
                <div
                  style={{
                    fontSize: '12.5px',
                    fontWeight: 800,
                    color: 'var(--text-main)',
                    lineHeight: 1.1,
                  }}
                >
                  المدير العام
                </div>
                <div
                  style={{
                    fontSize: '10px',
                    color: 'var(--text-muted)',
                    marginTop: '2px',
                  }}
                >
                  متصل محلياً
                </div>
              </div>
              <div
                style={{
                  width: '8px',
                  height: '8px',
                  borderRadius: '9999px',
                  backgroundColor: '#10b981',
                  boxShadow: '0 0 0 2px rgba(16, 185, 129, 0.2)',
                }}
                title="Connected locally"
              />
            </div>
          )}
        </div>

        {/* Remote Support Modal (lazy-loaded on demand) */}
        {showSupportModal && (
          <RemoteSupportModal isOpen={showSupportModal} onClose={() => setShowSupportModal(false)} />
        )}
      </aside>
    </>
  );
}
