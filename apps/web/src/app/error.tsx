'use client';

import React, { useEffect } from 'react';
import { AlertTriangle, RefreshCw, Home, ShieldAlert } from 'lucide-react';

export default function AppRouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[Labryo UI ErrorBoundary] Caught route error:', error?.message || error);
  }, [error]);

  return (
    <div
      dir="rtl"
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
        background: 'var(--bg-main, #0f172a)',
        color: 'var(--text-main, #f8fafc)',
        fontFamily: 'system-ui, -apple-system, "Segoe UI", Tahoma, Arial, sans-serif',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '520px',
          background: 'var(--bg-card, #1e293b)',
          border: '1px solid var(--border-color, rgba(148, 163, 184, 0.25))',
          borderRadius: '16px',
          padding: '28px',
          boxShadow: '0 20px 50px rgba(0, 0, 0, 0.28)',
          textAlign: 'right',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '14px' }}>
          <div
            style={{
              width: '44px',
              height: '44px',
              borderRadius: '12px',
              background: 'rgba(239, 68, 68, 0.14)',
              border: '1px solid rgba(239, 68, 68, 0.35)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <AlertTriangle size={22} color="#ef4444" />
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: '18px', fontWeight: 900 }}>
              حدث خطأ غير متوقع في عرض هذه الصفحة
            </h1>
            <p style={{ margin: '4px 0 0', fontSize: '12.5px', color: 'var(--text-muted, #94a3b8)' }}>
              بيانات المختبر في قاعدة البيانات آمنة تماماً — يمكنك إعادة المحاولة أو العودة للرئيسية.
            </p>
          </div>
        </div>

        {error?.digest && (
          <div
            style={{
              fontSize: '11.5px',
              color: 'var(--text-muted, #94a3b8)',
              background: 'rgba(15, 23, 42, 0.35)',
              border: '1px solid var(--border-color, rgba(148, 163, 184, 0.2))',
              borderRadius: '8px',
              padding: '8px 12px',
              marginBottom: '18px',
              direction: 'ltr',
              textAlign: 'left',
              fontFamily: 'monospace',
            }}
          >
            Ref: {error.digest}
          </div>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '18px' }}>
          <button
            type="button"
            onClick={() => reset()}
            style={{
              flex: '1 1 160px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              padding: '10px 16px',
              borderRadius: '10px',
              border: 'none',
              background: '#0284c7',
              color: '#ffffff',
              fontSize: '13.5px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={15} />
            <span>إعادة المحاولة</span>
          </button>

          <a
            href="/"
            style={{
              flex: '1 1 140px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              padding: '10px 16px',
              borderRadius: '10px',
              border: '1px solid var(--border-color, rgba(148, 163, 184, 0.3))',
              background: 'transparent',
              color: 'var(--text-main, #f8fafc)',
              fontSize: '13.5px',
              fontWeight: 700,
              textDecoration: 'none',
            }}
          >
            <Home size={15} />
            <span>الصفحة الرئيسية</span>
          </a>

          <a
            href="/system"
            style={{
              flex: '1 1 100%',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              padding: '9px 14px',
              borderRadius: '10px',
              border: '1px dashed rgba(245, 158, 11, 0.45)',
              background: 'rgba(245, 158, 11, 0.08)',
              color: '#f59e0b',
              fontSize: '12.5px',
              fontWeight: 700,
              textDecoration: 'none',
            }}
          >
            <ShieldAlert size={15} />
            <span>فتح صفحة التشخيص والنسخ الاحتياطي</span>
          </a>
        </div>
      </div>
    </div>
  );
}
