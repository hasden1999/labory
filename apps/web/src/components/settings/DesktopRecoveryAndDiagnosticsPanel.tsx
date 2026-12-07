'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  RotateCcw,
  FileArchive,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
  FlaskConical,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  HardDrive,
} from 'lucide-react';
import { useToast } from '../Toast';
import ConfirmModal from '../ConfirmModal';
import { formatEnglishDateTime } from '../../lib/formatters';

interface PreUpdateSnapshotItem {
  snapshotId: string;
  createdAt: string | null;
  fromVersion: string | null;
  targetVersion: string | null;
  channel: string | null;
  arch: string | null;
  quiesced: boolean | null;
  hasSqliteDb: boolean;
  hasJsonStore: boolean;
  hasConfigLock: boolean;
  hasManifest: boolean;
  sizeBytes: number;
}

function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function DesktopRecoveryAndDiagnosticsPanel() {
  const toast = useToast();
  const [hasDesktopBridge, setHasDesktopBridge] = useState(false);
  const [isHost, setIsHost] = useState(true);
  const [isLanClient, setIsLanClient] = useState(false);
  const [snapshots, setSnapshots] = useState<PreUpdateSnapshotItem[]>([]);
  const [loadingSnapshots, setLoadingSnapshots] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [restoreProgress, setRestoreProgress] = useState<string | null>(null);

  const [exportingDiag, setExportingDiag] = useState(false);
  const [lastExportPath, setLastExportPath] = useState<string | null>(null);

  const [showPilotPanel, setShowPilotPanel] = useState(false);
  const [updateChannel, setUpdateChannel] = useState<'stable' | 'beta' | 'legacy'>('stable');
  const [switchingChannel, setSwitchingChannel] = useState(false);

  const [confirmState, setConfirmState] = useState<{
    isOpen: boolean;
    snapshotId: string | null;
    title: string;
    message: string;
  }>({
    isOpen: false,
    snapshotId: null,
    title: '',
    message: '',
  });

  const loadDesktopState = useCallback(async () => {
    if (typeof window === 'undefined') return;
    const desktop = (window as any).electronDesktop;
    if (!desktop?.recovery && !desktop?.diagnostics && !desktop?.updater) {
      setHasDesktopBridge(false);
      return;
    }
    setHasDesktopBridge(true);

    if (desktop.updater && typeof desktop.updater.getChannel === 'function') {
      try {
        const ch = await desktop.updater.getChannel();
        if (ch === 'stable' || ch === 'beta' || ch === 'legacy') {
          setUpdateChannel(ch);
        }
      } catch {}
    }

    if (desktop.recovery && typeof desktop.recovery.listPreUpdate === 'function') {
      setLoadingSnapshots(true);
      try {
        const res = await desktop.recovery.listPreUpdate();
        if (res?.isLanClientMode || res?.hostOnly) {
          setIsHost(false);
          setIsLanClient(true);
          setSnapshots([]);
        } else if (res?.success) {
          setIsHost(true);
          setIsLanClient(false);
          setSnapshots(Array.isArray(res.snapshots) ? res.snapshots : []);
        }
      } catch {
        setSnapshots([]);
      } finally {
        setLoadingSnapshots(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadDesktopState();
  }, [loadDesktopState]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const desktop = (window as any).electronDesktop;
    if (!desktop?.recovery || typeof desktop.recovery.onProgress !== 'function') return;
    const unsub = desktop.recovery.onProgress((payload: any) => {
      if (payload?.message) {
        setRestoreProgress(String(payload.message));
      }
    });
    return () => {
      if (typeof unsub === 'function') unsub();
    };
  }, []);

  if (!hasDesktopBridge) {
    // AUD-93: Show clear guidance for LAN browser operators instead of silently hiding the diagnostics/recovery panel
    return (
      <div
        dir="rtl"
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px dashed var(--border-color)',
          borderRadius: '12px',
          padding: '14px 16px',
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          color: 'var(--text-muted)',
          fontSize: '12px',
          fontWeight: 700,
        }}
      >
        <HardDrive size={18} color="#0284c7" style={{ flexShrink: 0 }} />
        <div>
          أدوات الاسترداد الذرّي وتصدير حزمة التشخيص الآمنة (<span dir="ltr">Zero-PHI</span>) متاحة حصرياً من نافذة
          تطبيق سطح المكتب على <strong>الحاسوب الرئيسي (السيرفر)</strong> حفاظاً على أمن القاعدة والملفات.
        </div>
      </div>
    );
  }

  const executePreUpdateRestore = async (snapshotId: string) => {
    const desktop = (window as any).electronDesktop;
    if (!desktop?.recovery?.restorePreUpdate) return;
    setRestoringId(snapshotId);
    setRestoreProgress('جاري فحص سلامة النسخة الاحتياطية في مجلد معزول...');
    try {
      const res = await desktop.recovery.restorePreUpdate(snapshotId);
      if (res?.cancelled) {
        toast.info('تم إلغاء عملية الاستعادة بدون أي تعديل على البيانات.');
      } else if (res?.success) {
        toast.success('تمت استعادة لقطة ما قبل التحديث بنجاح وجاري إعادة تحميل الواجهة...');
      } else if (res?.rolledBack) {
        toast.error(res.error || 'فشلت الاستعادة وتم التراجع التلقائي إلى وضعك السابق بنجاح.');
      } else {
        toast.error(res?.error || 'تعذر استعادة لقطة ما قبل التحديث.');
      }
    } catch (err: any) {
      toast.error(err?.message || 'تعذر تنفيذ الاستعادة الآمنة.');
    } finally {
      setRestoringId(null);
      setRestoreProgress(null);
      void loadDesktopState();
    }
  };

  const requestRestorePreUpdate = (snap: PreUpdateSnapshotItem) => {
    const versionInfo =
      snap.fromVersion || snap.targetVersion
        ? `\nالإصدار: ${snap.fromVersion || '?'} ← ${snap.targetVersion || '?'}`
        : '';
    setConfirmState({
      isOpen: true,
      snapshotId: snap.snapshotId,
      title: 'استعادة لقطة ما قبل التحديث (تأكيد أولي)',
      message:
        `سيقوم النظام بفحص سلامة اللقطة (${snap.snapshotId}) في مجلد معزول أولاً، ثم إيقاف المحرك الداخلي وأخذ نسخة أمان إضافية لبياناتك الحالية قبل الاستبدال الذرّي.${versionInfo}\n\nملاحظة: ستظهر نافذة تأكيد نهائية من النظام بعد نجاح فحص السلامة.`,
    });
  };

  const handleExportDiagnostics = async () => {
    const desktop = (window as any).electronDesktop;
    if (!desktop?.diagnostics?.exportBundle) {
      toast.error('تصدير حزمة التشخيص متاح من تطبيق سطح المكتب فقط.');
      return;
    }
    setExportingDiag(true);
    try {
      const res = await desktop.diagnostics.exportBundle();
      if (res?.cancelled) return;
      if (res?.success) {
        setLastExportPath(res.fileName || res.filePath || 'labryo-diagnostics.zip');
        toast.success('تم تصدير حزمة التشخيص الآمنة بنجاح (خالية تماماً من بيانات المرضى) ✓');
      } else {
        toast.error(res?.error || 'تعذر تصدير حزمة التشخيص.');
      }
    } catch (err: any) {
      toast.error(err?.message || 'تعذر تصدير حزمة التشخيص.');
    } finally {
      setExportingDiag(false);
    }
  };

  const handleSwitchChannel = async (nextChannel: 'stable' | 'beta') => {
    if (nextChannel === updateChannel || switchingChannel) return;
    if (updateChannel === 'legacy' || isLanClient) return;
    const desktop = (window as any).electronDesktop;
    if (!desktop?.updater?.setChannel) return;
    setSwitchingChannel(true);
    try {
      const res = await desktop.updater.setChannel(nextChannel);
      if (res?.success) {
        setUpdateChannel(nextChannel);
        toast.success(
          nextChannel === 'beta'
            ? 'تم التبديل إلى قناة التجربة المبكرة (Pilot / Beta) ✓'
            : 'تمت العودة إلى القناة المستقرة الرسمية (Stable) ✓'
        );
      } else {
        toast.error(res?.error || 'تعذر تغيير قناة التحديث.');
      }
    } catch (err: any) {
      toast.error(err?.message || 'تعذر تغيير قناة التحديث.');
    } finally {
      setSwitchingChannel(false);
    }
  };

  return (
    <div dir="rtl" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {/* 1. Host-Only Pre-Update Atomic Restore Card */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '12px',
          padding: '16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <RotateCcw size={18} color="#d97706" />
            <div>
              <div style={{ fontSize: '14.5px', fontWeight: 900, color: 'var(--text-main)' }}>
                استعادة ما قبل آخر تحديث (الاسترداد الذرّي الآمن)
              </div>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
                تُحفظ تلقائياً قبل كل ترقية مع بصمة SHA-256 — يتم فحصها وتوقيف المحرك وحفظ نسخة أمان تلقائياً قبل أي استبدال
              </div>
            </div>
          </div>

          {isHost && (
            <button
              type="button"
              onClick={() => void loadDesktopState()}
              disabled={loadingSnapshots || Boolean(restoringId)}
              style={{
                background: 'none',
                border: '1px solid var(--border-color)',
                borderRadius: '7px',
                padding: '5px 10px',
                color: 'var(--text-main)',
                fontSize: '11.5px',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <RefreshCw size={12} />
              <span>{loadingSnapshots ? 'جاري الفحص...' : 'تحديث اللقطات'}</span>
            </button>
          )}
        </div>

        {restoreProgress && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: '8px',
              backgroundColor: 'rgba(217, 119, 6, 0.1)',
              border: '1px solid rgba(217, 119, 6, 0.35)',
              color: '#b45309',
              fontSize: '12px',
              fontWeight: 800,
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <RefreshCw size={14} className="animate-spin" />
            <span>{restoreProgress}</span>
          </div>
        )}

        {isLanClient ? (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: '8px',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-muted)',
              fontSize: '12px',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <HardDrive size={15} />
            <span>استعادة لقطات ما قبل التحديث متاحة حصراً من الحاسوب الرئيسي (Host) ومعطّلة على أجهزة الشبكة (LAN Client).</span>
          </div>
        ) : snapshots.length === 0 ? (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: '8px',
              backgroundColor: 'var(--bg-input)',
              color: 'var(--text-muted)',
              fontSize: '12px',
              fontWeight: 600,
              textAlign: 'center',
            }}
          >
            لا توجد لقطات ما قبل التحديث محفوظة حالياً. يتم إنشاؤها تلقائياً عند كل عملية تحديث للبرنامج.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '210px', overflowY: 'auto' }}>
            {snapshots.map((snap) => {
              const busy = restoringId === snap.snapshotId;
              const dateLabel = snap.createdAt ? formatEnglishDateTime(snap.createdAt) : snap.snapshotId;
              return (
                <div
                  key={snap.snapshotId}
                  style={{
                    padding: '9px 12px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-subtle)',
                    backgroundColor: 'var(--bg-input)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <span dir="ltr" style={{ fontSize: '12px', fontWeight: 900, color: 'var(--text-main)' }}>
                        {dateLabel}
                      </span>
                      {snap.fromVersion && (
                        <span
                          dir="ltr"
                          style={{
                            fontSize: '10.5px',
                            fontWeight: 800,
                            padding: '1px 7px',
                            borderRadius: '999px',
                            backgroundColor: 'rgba(15, 118, 110, 0.12)',
                            color: '#0f766e',
                          }}
                        >
                          v{snap.fromVersion}
                          {snap.targetVersion ? ` → v${snap.targetVersion}` : ''}
                        </span>
                      )}
                      {snap.hasManifest && (
                        <span
                          style={{
                            fontSize: '10px',
                            fontWeight: 800,
                            padding: '1px 6px',
                            borderRadius: '999px',
                            backgroundColor: 'rgba(22, 163, 74, 0.12)',
                            color: '#15803d',
                          }}
                        >
                          SHA-256 ✓
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600, marginTop: '2px' }}>
                      الحجم: <span dir="ltr">{formatSize(snap.sizeBytes)}</span>
                      {snap.hasSqliteDb ? ' • SQLite' : snap.hasJsonStore ? ' • JSON' : ''}
                      {snap.hasConfigLock ? ' • ConfigLock' : ''}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={Boolean(restoringId)}
                    onClick={() => requestRestorePreUpdate(snap)}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '7px',
                      border: '1px solid #d97706',
                      backgroundColor: 'rgba(217, 119, 6, 0.12)',
                      color: '#b45309',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: restoringId ? 'wait' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      flexShrink: 0,
                    }}
                  >
                    <RotateCcw size={13} />
                    <span>{busy ? 'جاري الاستعادة...' : 'استعادة آمنة'}</span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 2. Zero-PHI Diagnostic Bundle Exporter */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '12px',
          padding: '16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: 1, minWidth: '240px' }}>
          <ShieldCheck size={20} color="#0f766e" />
          <div>
            <div style={{ fontSize: '14px', fontWeight: 900, color: 'var(--text-main)' }}>
              حزمة التشخيص الآمنة للدعم الفني (Zero-PHI)
            </div>
            <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600, lineHeight: 1.5 }}>
              تُصدر ملف ZIP يحتوي الإصدار وسجلات النظام المنقّحة تلقائياً وتقرير آخر ترقية — خالية تماماً من أسماء المرضى والأرقام وقواعد البيانات والأسرار.
            </div>
            {lastExportPath && (
              <div style={{ fontSize: '11px', color: '#15803d', fontWeight: 700, marginTop: '3px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                <CheckCircle2 size={12} />
                <span>آخر تصدير: <span dir="ltr">{lastExportPath}</span></span>
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={handleExportDiagnostics}
          disabled={exportingDiag}
          style={{
            padding: '9px 14px',
            borderRadius: '8px',
            border: 'none',
            backgroundColor: '#0f766e',
            color: '#ffffff',
            fontSize: '12.5px',
            fontWeight: 800,
            cursor: exportingDiag ? 'wait' : 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            flexShrink: 0,
          }}
        >
          <FileArchive size={15} />
          <span>{exportingDiag ? 'جاري التجهيز...' : 'تصدير حزمة تشخيص آمنة (بدون بيانات مرضى)'}</span>
        </button>
      </div>

      {/* 3. Collapsed Pilot / Beta Rollout Channel Toggle */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '12px',
          padding: '12px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
        }}
      >
        <button
          type="button"
          onClick={() => setShowPilotPanel((prev) => !prev)}
          style={{
            background: 'none',
            border: 'none',
            padding: 0,
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            cursor: 'pointer',
            color: 'var(--text-main)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <FlaskConical size={16} color="#6366f1" />
            <span style={{ fontSize: '13.5px', fontWeight: 900 }}>
              إعدادات متقدمة: قناة التجربة المبكرة (Pilot / Beta)
            </span>
            <span
              dir="ltr"
              style={{
                fontSize: '10.5px',
                fontWeight: 800,
                padding: '2px 8px',
                borderRadius: '999px',
                backgroundColor:
                  updateChannel === 'beta'
                    ? 'rgba(99, 102, 241, 0.14)'
                    : updateChannel === 'legacy'
                      ? 'rgba(217, 119, 6, 0.14)'
                      : 'rgba(22, 163, 74, 0.12)',
                color:
                  updateChannel === 'beta'
                    ? '#4f46e5'
                    : updateChannel === 'legacy'
                      ? '#b45309'
                      : '#15803d',
              }}
            >
              {updateChannel.toUpperCase()}
            </span>
          </div>
          {showPilotPanel ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {showPilotPanel && (
          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {updateChannel === 'legacy' || isLanClient ? (
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
                <AlertTriangle size={14} color="#d97706" />
                <span>
                  {updateChannel === 'legacy'
                    ? 'قناة التحديث مقفلة على قناة Legacy LTS للأجهزة القديمة لحماية توافق النظام.'
                    : 'تغيير قناة التجربة المبكرة متاح على الحاسوب الرئيسي (Host) فقط.'}
                </span>
              </div>
            ) : (
              <>
                <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', lineHeight: 1.5, fontWeight: 600 }}>
                  تتيح قناة <b>Beta (Pilot)</b> للمختبرات التجريبية استلام الإصدارات التجريبية (<code>vX.Y.Z-beta.N</code>) قبل الإطلاق العام، ثم العودة تلقائياً للإصدار المستقر النهائي فور توفره.
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    disabled={switchingChannel || updateChannel === 'stable'}
                    onClick={() => void handleSwitchChannel('stable')}
                    style={{
                      flex: '1 1 180px',
                      padding: '8px 12px',
                      borderRadius: '8px',
                      border: updateChannel === 'stable' ? '2px solid #16a34a' : '1px solid var(--border-color)',
                      backgroundColor: updateChannel === 'stable' ? 'rgba(22, 163, 74, 0.1)' : 'var(--bg-input)',
                      color: updateChannel === 'stable' ? '#15803d' : 'var(--text-main)',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: updateChannel === 'stable' ? 'default' : 'pointer',
                    }}
                  >
                    القناة المستقرة (Stable — موصى بها)
                  </button>
                  <button
                    type="button"
                    disabled={switchingChannel || updateChannel === 'beta'}
                    onClick={() => void handleSwitchChannel('beta')}
                    style={{
                      flex: '1 1 180px',
                      padding: '8px 12px',
                      borderRadius: '8px',
                      border: updateChannel === 'beta' ? '2px solid #6366f1' : '1px solid var(--border-color)',
                      backgroundColor: updateChannel === 'beta' ? 'rgba(99, 102, 241, 0.12)' : 'var(--bg-input)',
                      color: updateChannel === 'beta' ? '#4f46e5' : 'var(--text-main)',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: updateChannel === 'beta' ? 'default' : 'pointer',
                    }}
                  >
                    قناة التجربة المبكرة (Pilot / Beta)
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <ConfirmModal
        isOpen={confirmState.isOpen}
        title={confirmState.title}
        message={confirmState.message}
        confirmText="متابعة للفحص والتأكيد النهائي"
        cancelText="إلغاء"
        type="warning"
        onCancel={() => setConfirmState((prev) => ({ ...prev, isOpen: false, snapshotId: null }))}
        onConfirm={() => {
          const targetId = confirmState.snapshotId;
          setConfirmState((prev) => ({ ...prev, isOpen: false, snapshotId: null }));
          if (targetId) {
            void executePreUpdateRestore(targetId);
          }
        }}
      />
    </div>
  );
}
