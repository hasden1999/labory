'use client';

import React, { useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import dynamicImport from 'next/dynamic';
import { Layout } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { useToast } from '../../components/Toast';
import { useLab } from '../../components/LabContext';

const PaperDesignerV2 = dynamicImport(() => import('../../components/workspace/PaperDesignerV2'), {
  ssr: false,
  loading: () => (
    <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
      جاري تحميل مصمم فورمة المختبر والطباعة...
    </div>
  ),
});

export default function SettingsPage() {
  const router = useRouter();
  const toast = useToast();
  const { labProfile, applyServerSettingsSnapshot } = useLab();

  const pendingSettingsPatchRef = useRef<Record<string, any>>({});
  const settingsSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSettingsWaitersRef = useRef<Array<{ resolve: () => void; reject: (err: any) => void }>>([]);

  // Backwards-compatible redirect for legacy /settings?tab=... or ?editRanges=... links
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const editRangesId = params.get('editRanges')?.trim();
    if (editRangesId) {
      router.replace(`/catalog?${params.toString()}`);
      return;
    }
    const rawTab = params.get('tab')?.trim().toLowerCase();
    if (!rawTab) return;
    if (rawTab === 'catalog') {
      router.replace('/catalog');
    } else if (rawTab === 'whatsapp') {
      router.replace('/whatsapp');
    } else if (rawTab === 'barcode') {
      router.replace('/phlebotomy?tab=settings');
    } else if (rawTab === 'license' || rawTab === 'staff' || rawTab === 'auth') {
      router.replace(`/system?tab=${encodeURIComponent(rawTab)}`);
    } else if (rawTab === 'system' || rawTab === 'network' || rawTab === 'backup') {
      router.replace(rawTab === 'system' ? '/system' : `/system?tab=${encodeURIComponent(rawTab)}`);
    }
  }, [router]);

  // Honor PaperDesignerV2 shortcut button to open WhatsApp QR pairing page
  useEffect(() => {
    const onOpenWaQr = () => {
      router.push('/whatsapp');
    };
    window.addEventListener('labryo:open-whatsapp-qr', onOpenWaQr);
    return () => window.removeEventListener('labryo:open-whatsapp-qr', onOpenWaQr);
  }, [router]);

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
      {/* Top Header Bar: Lab Report Form Designer + Quick Report Options */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '10px 16px 6px 16px',
          backgroundColor: 'var(--bg-primary)',
          flexShrink: 0,
          flexWrap: 'wrap',
          gap: '8px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              width: '34px',
              height: '34px',
              borderRadius: '9px',
              backgroundColor: 'rgba(15, 118, 110, 0.14)',
              color: '#0f766e',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Layout size={18} />
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: '15.5px', fontWeight: 900, color: 'var(--text-main)' }}>
              تصميم فورمة المختبر
            </h1>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>
              هوية المختبر، الشعار، الترويسة، تنسيق الورق والطباعة وخيارات التقارير
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={async () => {
              const nextVal = !(labProfile?.showPreviousResults !== false);
              try {
                await queueSettingsPatchSave({ showPreviousResults: nextVal });
                if (nextVal) {
                  toast.success('تم تفعيل إظهار النتيجة السابقة افتراضياً في التقارير المطبوعة ✓');
                } else {
                  toast.info('تم إخفاء النتيجة السابقة افتراضياً من التقارير المطبوعة');
                }
              } catch (err: any) {
                toast.error(err?.message || 'تعذر حفظ إعداد النتيجة السابقة على السيرفر');
              }
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 12px',
              borderRadius: '8px',
              border: labProfile?.showPreviousResults !== false ? '1.5px solid #0284c7' : '1px solid var(--border-color)',
              backgroundColor: labProfile?.showPreviousResults !== false ? 'rgba(2, 132, 199, 0.1)' : 'var(--bg-card)',
              color: labProfile?.showPreviousResults !== false ? '#0284c7' : 'var(--text-muted)',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
            title="التحكم في إظهار أو إخفاء عمود النتيجة السابقة (Previous) في التقارير المطبوعة افتراضياً"
          >
            <span>{labProfile?.showPreviousResults !== false ? '☑️' : '⬜'}</span>
            <span>إظهار النتيجة السابقة افتراضياً في التقرير</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              const nextVal = !(labProfile?.enableCbcDiagnosticReport === true);
              try {
                await queueSettingsPatchSave({ enableCbcDiagnosticReport: nextVal });
                if (nextVal) {
                  toast.success('تم تفعيل التقرير التشخيصي التلقائي لفحص صورة الدم (CBC) ✓');
                } else {
                  toast.info('تم إيقاف التقرير التشخيصي لفحص صورة الدم (CBC) — لن يظهر في النتيجة');
                }
              } catch (err: any) {
                toast.error(err?.message || 'تعذر حفظ إعداد التقرير التشخيصي لـ CBC');
              }
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 12px',
              borderRadius: '8px',
              border: labProfile?.enableCbcDiagnosticReport === true ? '1.5px solid #dc2626' : '1px solid var(--border-color)',
              backgroundColor: labProfile?.enableCbcDiagnosticReport === true ? 'rgba(220, 38, 38, 0.08)' : 'var(--bg-card)',
              color: labProfile?.enableCbcDiagnosticReport === true ? '#dc2626' : 'var(--text-muted)',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
            title="تفعيل أو إيقاف ظهور التقرير التشخيصي الإنجليزي التلقائي في نتيجة صورة الدم (CBC) — مغلق افتراضياً"
          >
            <span>{labProfile?.enableCbcDiagnosticReport === true ? '☑️' : '⬜'}</span>
            <span>التقرير التشخيصي (CBC)</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              const nextVal = !(labProfile?.enableSfaDiagnosticReport === true);
              try {
                await queueSettingsPatchSave({ enableSfaDiagnosticReport: nextVal });
                if (nextVal) {
                  toast.success('تم تفعيل التقرير التشخيصي التلقائي لفحص السائل المنوي (S.F.A) ✓');
                } else {
                  toast.info('تم إيقاف التقرير التشخيصي لفحص السائل المنوي (S.F.A) — لن يظهر في النتيجة');
                }
              } catch (err: any) {
                toast.error(err?.message || 'تعذر حفظ إعداد التقرير التشخيصي للسائل المنوي');
              }
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 12px',
              borderRadius: '8px',
              border: labProfile?.enableSfaDiagnosticReport === true ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
              backgroundColor: labProfile?.enableSfaDiagnosticReport === true ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-card)',
              color: labProfile?.enableSfaDiagnosticReport === true ? '#0f766e' : 'var(--text-muted)',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
            title="تفعيل أو إيقاف ظهور التقرير التشخيصي الإنجليزي التلقائي في نتيجة السائل المنوي (S.F.A) — مغلق افتراضياً"
          >
            <span>{labProfile?.enableSfaDiagnosticReport === true ? '☑️' : '⬜'}</span>
            <span>التقرير التشخيصي (S.F.A)</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              const nextTemplate =
                labProfile?.sfaReportTemplate === 'CLASSIC_2PAGE' ? 'ADVANCED_3PAGE' : 'CLASSIC_2PAGE';
              try {
                await queueSettingsPatchSave({ sfaReportTemplate: nextTemplate });
                toast.success(
                  nextTemplate === 'CLASSIC_2PAGE'
                    ? 'تم اعتماد قالب السائل المنوي السابق (صفحتان كلاسيكي) بشكل ثابت ✓'
                    : 'تم اعتماد قالب السائل المنوي المتقدم (3 صفحات + رسوم تشريحية) بشكل ثابت ✓'
                );
              } catch (err: any) {
                toast.error(err?.message || 'تعذر حفظ قالب السائل المنوي');
              }
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 12px',
              borderRadius: '8px',
              border: '1.5px solid #0284c7',
              backgroundColor: 'rgba(2, 132, 199, 0.08)',
              color: '#0369a1',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
            title="التبديل الثابت بين تقرير السائل المنوي السابق (صفحتان) والتقرير الحالي المتقدم (3 صفحات مع الرسوم التشريحية)"
          >
            <span>{labProfile?.sfaReportTemplate === 'CLASSIC_2PAGE' ? '📄' : '📊'}</span>
            <span>
              {labProfile?.sfaReportTemplate === 'CLASSIC_2PAGE'
                ? 'قالب S.F.A: السابق (صفحتان)'
                : 'قالب S.F.A: المتقدم (3 صفحات + رسوم)'}
            </span>
          </button>
        </div>
      </header>

      {/* Lab Report Form Designer Workspace */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '4px 16px 16px 16px',
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0,
        }}
      >
        <PaperDesignerV2 />
      </div>
    </div>
  );
}
