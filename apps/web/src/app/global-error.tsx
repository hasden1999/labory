'use client';

import React, { useEffect } from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[Labryo GlobalError] Root error caught:', error?.message || error);
  }, [error]);

  return (
    <html lang="ar" dir="rtl">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
          background: '#0f172a',
          color: '#f8fafc',
          fontFamily: 'system-ui, -apple-system, "Segoe UI", Tahoma, Arial, sans-serif',
        }}
      >
        <div
          style={{
            width: '100%',
            maxWidth: '520px',
            background: '#1e293b',
            border: '1px solid rgba(148, 163, 184, 0.25)',
            borderRadius: '16px',
            padding: '28px',
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.35)',
            textAlign: 'right',
          }}
        >
          <h1 style={{ margin: '0 0 8px', fontSize: '19px', fontWeight: 900, color: '#f87171' }}>
            تعثر تحميل واجهة نظام لابريو
          </h1>
          <p style={{ margin: '0 0 18px', fontSize: '13px', lineHeight: 1.7, color: '#cbd5e1' }}>
            حدث خطأ غير متوقع في واجهة العرض. جميع سجلات المرضى والفحوصات محفوظة بأمان في قاعدة البيانات، ويمكنك
            الاستعادة الفورية عبر أحد الخيارات أدناه.
          </p>

          {error?.digest && (
            <div
              style={{
                fontSize: '11.5px',
                color: '#94a3b8',
                background: 'rgba(15, 23, 42, 0.5)',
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

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
            <button
              type="button"
              onClick={() => reset()}
              style={{
                flex: '1 1 160px',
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
              إعادة المحاولة الآن
            </button>
            <button
              type="button"
              onClick={() => {
                if (typeof window !== 'undefined') window.location.href = '/';
              }}
              style={{
                flex: '1 1 140px',
                padding: '10px 16px',
                borderRadius: '10px',
                border: '1px solid rgba(148, 163, 184, 0.35)',
                background: 'transparent',
                color: '#f8fafc',
                fontSize: '13.5px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              العودة للرئيسية
            </button>
            <a
              href="/system"
              style={{
                flex: '1 1 100%',
                textAlign: 'center',
                padding: '9px 14px',
                borderRadius: '10px',
                border: '1px dashed rgba(245, 158, 11, 0.45)',
                background: 'rgba(245, 158, 11, 0.08)',
                color: '#fbbf24',
                fontSize: '12.5px',
                fontWeight: 700,
                textDecoration: 'none',
              }}
            >
              الذهاب إلى التشخيص والاسترداد
            </a>
          </div>
        </div>
      </body>
    </html>
  );
}
