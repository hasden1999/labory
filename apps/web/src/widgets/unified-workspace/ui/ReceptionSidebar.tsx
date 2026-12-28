'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import {
  FlaskConical,
  Users,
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
  Menu,
  TestTube2,
  Package,
  Layers,
  Layout,
  MessageCircle,
  Server,
} from 'lucide-react';
import { useTheme } from '../../../components/ThemeContext';
import {
  AdminUser,
  fetchCurrentAuthSession,
  logoutAuthSession,
} from '../../../lib/adminAuth';
import { canRoleAccessRoute } from '../../../lib/staffRoles';
import { canPairedDeviceRoleAccessRoute } from '../../../lib/lanDeviceRoles';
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

interface SidebarNavItem {
  href: string;
  label: string;
  icon: React.ComponentType<any>;
  matchPaths: string[];
  badgeDot?: 'whatsapp';
}

interface SidebarNavGroup {
  id: string;
  title: string;
  items: SidebarNavItem[];
}

export default function ReceptionSidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const [showSupportModal, setShowSupportModal] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [hoverOpen, setHoverOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'SINGLE_USER' | 'MULTI_USER'>('SINGLE_USER');
  const [authUser, setAuthUser] = useState<AdminUser | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [waState, setWaState] = useState<'CONNECTED' | 'RECONNECTING' | 'DISCONNECTED'>('DISCONNECTED');
  const sidebarRef = useRef<HTMLElement | null>(null);
  const isFlushingNavRef = useRef(false);
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // On the Main Screen ('/'), hide the permanent right sidebar and reveal it smoothly on mouse hover / click
  const isAutoHideMain = pathname === '/';

  const openHoverMenu = () => {
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    setHoverOpen(true);
  };

  const scheduleCloseHoverMenu = () => {
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
    }
    hoverCloseTimerRef.current = setTimeout(() => {
      setHoverOpen(false);
      hoverCloseTimerRef.current = null;
    }, 180);
  };

  useEffect(() => {
    setHoverOpen(false);
    return () => {
      if (hoverCloseTimerRef.current) {
        clearTimeout(hoverCloseTimerRef.current);
        hoverCloseTimerRef.current = null;
      }
    };
  }, [pathname]);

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

  // Deferred passive read of WhatsApp connection status dot + live sync with WhatsAppSettingsView & SSE
  useEffect(() => {
    let active = true;
    let resumeTimer: ReturnType<typeof setTimeout> | null = null;

    const applyWaStatusPayload = (
      data: { connected?: boolean; status?: string; reconnecting?: boolean } | null | undefined
    ) => {
      if (!active || !data || typeof data !== 'object') return;
      if (data.connected) {
        setWaState('CONNECTED');
      } else if (data.status === 'RECONNECTING' || data.reconnecting) {
        setWaState('RECONNECTING');
      } else if (
        typeof data.connected === 'boolean' ||
        typeof data.status === 'string' ||
        typeof data.reconnecting === 'boolean'
      ) {
        setWaState('DISCONNECTED');
      }
    };

    const fetchWaStatusPassive = () => {
      void fetch('/api/whatsapp/status', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!active || !data) return;
          if (data.connected) {
            setWaState('CONNECTED');
          } else if (data.status === 'RECONNECTING' || data.reconnecting) {
            setWaState('RECONNECTING');
          } else {
            setWaState('DISCONNECTED');
          }
        })
        .catch(() => {});
    };

    const onWaStatus = (e: Event) => {
      const detail = (
        e as CustomEvent<{ connected?: boolean; status?: string; reconnecting?: boolean }>
      )?.detail;
      applyWaStatusPayload(detail);
    };

    const scheduleResumeRefresh = () => {
      if (resumeTimer) {
        clearTimeout(resumeTimer);
      }
      resumeTimer = setTimeout(() => {
        resumeTimer = null;
        fetchWaStatusPassive();
      }, 3000);
    };

    window.addEventListener('labryo:whatsapp-status', onWaStatus);
    window.addEventListener('labryo:sync-reconnect', scheduleResumeRefresh);
    window.addEventListener('labryo:power-resume', scheduleResumeRefresh);
    const timer = setTimeout(() => {
      fetchWaStatusPassive();
    }, 2800);
    return () => {
      active = false;
      clearTimeout(timer);
      if (resumeTimer) {
        clearTimeout(resumeTimer);
        resumeTimer = null;
      }
      window.removeEventListener('labryo:whatsapp-status', onWaStatus);
      window.removeEventListener('labryo:sync-reconnect', scheduleResumeRefresh);
      window.removeEventListener('labryo:power-resume', scheduleResumeRefresh);
    };
  }, []);

  // Close drawer cleanly on route change or Escape key
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  // Warm up primary section route chunks in the background after initial idle
  useEffect(() => {
    const timer = setTimeout(() => {
      for (const route of [
        '/',
        '/phlebotomy',
        '/patients',
        '/financials',
        '/inventory',
        '/devices',
        '/catalog',
        '/settings',
        '/whatsapp',
        '/system',
      ]) {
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

  const isRestrictedLanDevice =
    authMode === 'SINGLE_USER' &&
    Boolean(authUser?.deviceRole) &&
    authUser?.role !== 'OWNER';
  const isOwner =
    (authMode === 'SINGLE_USER' && !isRestrictedLanDevice) ||
    authUser?.role === 'OWNER';

  const navGroups: SidebarNavGroup[] = [
    {
      id: 'daily',
      title: 'العمل اليومي',
      items: [
        { href: '/', label: 'الشاشة الرئيسية', icon: FlaskConical, matchPaths: ['/'] },
        { href: '/phlebotomy', label: 'سحب العينات والباركود', icon: TestTube2, matchPaths: ['/phlebotomy'] },
        { href: '/patients', label: 'المرضى والنتائج', icon: Users, matchPaths: ['/patients', '/samples', '/results'] },
      ],
    },
    {
      id: 'operations',
      title: 'المالية والتشغيل',
      items: [
        {
          href: '/financials',
          label: 'الصندوق والحسابات',
          icon: Wallet,
          matchPaths: ['/financials', '/debts', '/expenses', '/doctors', '/dashboard'],
        },
        { href: '/inventory', label: 'المخزون والكواشف', icon: Package, matchPaths: ['/inventory'] },
        { href: '/devices', label: 'الأجهزة الطبية', icon: Cpu, matchPaths: ['/devices'] },
      ],
    },
    {
      id: 'setup',
      title: 'التهيئة والنظام',
      items: [
        { href: '/catalog', label: 'التحاليل والأسعار', icon: Layers, matchPaths: ['/catalog'] },
        { href: '/settings', label: 'تصميم فورمة المختبر', icon: Layout, matchPaths: ['/settings'] },
        {
          href: '/whatsapp',
          label: 'ربط الواتساب',
          icon: MessageCircle,
          matchPaths: ['/whatsapp'],
          badgeDot: 'whatsapp',
        },
        {
          href: '/system',
          label: 'الشبكة والنسخ الاحتياطي',
          icon: Server,
          matchPaths: ['/system', '/staff', '/license'],
        },
        ...(isOwner
          ? [{ href: '/audit-logs', label: 'سجل التدقيق', icon: ClipboardList, matchPaths: ['/audit-logs'] }]
          : []),
      ],
    },
  ];

  const visibleNavGroups: SidebarNavGroup[] =
    authMode === 'MULTI_USER' && authUser && authUser.role !== 'OWNER'
      ? navGroups
          .map((group) => ({
            ...group,
            items: group.items.filter((item) => canRoleAccessRoute(authUser.role, item.href)),
          }))
          .filter((group) => group.items.length > 0)
      : isRestrictedLanDevice && authUser?.deviceRole
      ? navGroups
          .map((group) => ({
            ...group,
            items: group.items.filter((item) =>
              canPairedDeviceRoleAccessRoute(authUser.deviceRole, item.href)
            ),
          }))
          .filter((group) => group.items.length > 0)
      : navGroups;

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
      {isAutoHideMain && (
        <>
          {/* Right-edge invisible mouse hover sensor (0px layout impact) */}
          <div
            onMouseEnter={openHoverMenu}
            onMouseLeave={scheduleCloseHoverMenu}
            aria-hidden="true"
            style={{
              position: 'fixed',
              top: 0,
              right: 0,
              width: '12px',
              height: '100vh',
              zIndex: 88,
              background: 'transparent',
            }}
          />
          {/* Subtle hidden-until-hover trigger pill on top-right edge */}
          <button
            type="button"
            className="desktop-only-flex"
            onMouseEnter={openHoverMenu}
            onMouseLeave={scheduleCloseHoverMenu}
            onClick={() => setHoverOpen((prev) => !prev)}
            aria-label="إظهار قائمة الأقسام الرئيسية"
            title="مرّر الماوس أو اضغط لإظهار القائمة الرئيسية والأقسام"
            style={{
              position: 'fixed',
              top: '8px',
              right: 0,
              zIndex: 89,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '6px 9px 6px 11px',
              borderRadius: '10px 0 0 10px',
              border: '1px solid var(--border-color)',
              borderRight: 'none',
              backgroundColor: hoverOpen ? '#0f766e' : 'var(--bg-card)',
              color: hoverOpen ? '#ffffff' : 'var(--text-muted)',
              fontSize: '11.5px',
              fontWeight: 800,
              cursor: 'pointer',
              opacity: hoverOpen ? 1 : 0.45,
              boxShadow: '0 2px 8px rgba(0, 0, 0, 0.08)',
              transition: 'opacity 0.18s ease, background-color 0.15s ease, color 0.15s ease',
            }}
          >
            <Menu size={14} />
            <span>الأقسام</span>
          </button>
        </>
      )}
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
        onMouseEnter={isAutoHideMain ? openHoverMenu : undefined}
        onMouseLeave={isAutoHideMain ? scheduleCloseHoverMenu : undefined}
        style={{
          width: isAutoHideMain ? '216px' : '202px',
          minWidth: isAutoHideMain ? '216px' : '202px',
          maxWidth: isAutoHideMain ? '216px' : '202px',
          height: '100%',
          backgroundColor: 'var(--bg-card)',
          borderLeft: '1px solid var(--border-color)',
          display: 'flex',
          flexDirection: 'column',
          flexShrink: 0,
          userSelect: 'none',
          zIndex: isAutoHideMain ? 95 : 20,
          boxSizing: 'border-box',
          overflow: 'hidden',
          ...(isAutoHideMain && !mobileOpen
            ? {
                position: 'fixed',
                top: 0,
                right: 0,
                bottom: 0,
                boxShadow: hoverOpen ? '-10px 0 32px rgba(15, 23, 42, 0.24)' : 'none',
                transform: hoverOpen ? 'translateX(0)' : 'translateX(104%)',
                opacity: hoverOpen ? 1 : 0,
                pointerEvents: hoverOpen ? 'auto' : 'none',
                transition: 'transform 0.2s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.16s ease, background-color 0.15s ease',
              }
            : {
                transition: 'background-color 0.15s ease, border-color 0.15s ease',
              }),
        }}
      >
        {/* 1. Top Brand Logo & Subtitle */}
        <div
          style={{
            padding: '13px 13px 10px 13px',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '9px', minWidth: 0 }}>
            <div
              style={{
                width: '34px',
                height: '34px',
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
              <FlaskConical size={19} />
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

        {/* 2. Grouped Scrollable Navigation List (3 Clean Workflow Groups) */}
        <nav
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            scrollbarWidth: 'thin',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            padding: '10px 8px',
          }}
        >
          {visibleNavGroups.map((group) => (
            <div key={group.id} style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
              <div
                style={{
                  fontSize: '10px',
                  fontWeight: 800,
                  color: 'var(--text-dim, var(--text-muted))',
                  padding: '2px 10px 3px 8px',
                  opacity: 0.78,
                  letterSpacing: '0.1px',
                }}
              >
                {group.title}
              </div>
              {group.items.map((item) => {
                const isActive =
                  item.href === '/'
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
                      justifyContent: 'space-between',
                      gap: '6px',
                      padding: '8px 10px',
                      borderRadius: '8px',
                      textDecoration: 'none',
                      fontSize: '12.5px',
                      fontWeight: isActive ? 800 : 600,
                      color: isActive ? activeColor : 'var(--text-muted)',
                      backgroundColor: isActive ? activeBg : 'transparent',
                      borderRight: isActive ? `3px solid ${activeColor}` : '3px solid transparent',
                      transition: 'background 0.12s ease, color 0.12s ease',
                      position: 'relative',
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: '9px', minWidth: 0 }}>
                      <Icon
                        size={16}
                        color={isActive ? activeColor : 'var(--text-muted)'}
                        style={{ flexShrink: 0 }}
                      />
                      <span
                        style={{
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {item.label}
                      </span>
                    </span>
                    {item.badgeDot === 'whatsapp' && (
                      <span
                        title={
                          waState === 'CONNECTED'
                            ? 'واتساب متصل ونشط'
                            : waState === 'RECONNECTING'
                              ? 'واتساب يعيد الاتصال تلقائياً...'
                              : 'واتساب غير مرتبط'
                        }
                        style={{
                          width: '7px',
                          height: '7px',
                          borderRadius: '9999px',
                          flexShrink: 0,
                          backgroundColor:
                            waState === 'CONNECTED'
                              ? '#16a34a'
                              : waState === 'RECONNECTING'
                                ? '#f59e0b'
                                : '#94a3b8',
                          boxShadow:
                            waState === 'CONNECTED'
                              ? '0 0 0 2px rgba(22, 163, 74, 0.22)'
                              : waState === 'RECONNECTING'
                                ? '0 0 0 2px rgba(245, 158, 11, 0.28)'
                                : 'none',
                        }}
                      />
                    )}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        {/* 3. Compact Bottom Controls: Horizontal Action Strip + Signed-in User */}
        <div
          style={{
            padding: '9px 10px 10px 10px',
            borderTop: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: '7px',
            flexShrink: 0,
          }}
        >
          {/* Compact 3-Button Horizontal Action Bar: Guided Tour | Support | Theme */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: '5px',
            }}
          >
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
              aria-label="دليل الاستخدام"
              title="دليل الاستخدام — إعادة تشغيل الجولة التفاعلية لشرح أقسام النظام"
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '3px',
                padding: '6px 4px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                cursor: 'pointer',
                fontSize: '10px',
                fontWeight: 800,
                transition: 'all 0.15s ease',
              }}
            >
              <Compass size={14} color="var(--accent-cyan)" />
              <span>جولة</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSupportModal(true)}
              aria-label="الدعم الفني المباشر"
              title="طلب المساعدة والدعم الفني المباشر"
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '3px',
                padding: '6px 4px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                cursor: 'pointer',
                fontSize: '10px',
                fontWeight: 800,
                transition: 'all 0.15s ease',
              }}
            >
              <Headphones size={14} color="#0f766e" />
              <span>دعم</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي'}
              title={theme === 'dark' ? 'التحويل إلى الوضع النهاري' : 'التحويل إلى الوضع الليلي'}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '3px',
                padding: '6px 4px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                cursor: 'pointer',
                fontSize: '10px',
                fontWeight: 800,
                transition: 'all 0.15s ease',
              }}
            >
              {theme === 'dark' ? (
                <Sun size={14} color="#f59e0b" />
              ) : (
                <Moon size={14} color="#0f766e" />
              )}
              <span>{theme === 'dark' ? 'نهاري' : 'ليلي'}</span>
            </button>
          </div>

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
                padding: '2px 4px 0 4px',
              }}
            >
              <div>
                <div
                  style={{
                    fontSize: '12px',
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
