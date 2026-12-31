'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  RotateCcw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  APPEARANCE_PACK_TYPE,
  buildAppearanceApplyPatch,
  buildAppearancePackFromState,
  buildRestoreAppearanceFromBaselinePatch,
  computeAppearancePackConflicts,
  importLegacyAppearanceJsonSafely,
  isAppearanceModifiedFromBaseline,
  parseAndValidateAppearancePack,
  sanitizeAppearanceBaselineRecord,
  type AppearancePackBaselineRecord,
} from '@/lib/appearanceThemePack';

export interface AppearancePackModalProps {
  mode: 'export' | 'import';
  currentState: Record<string, any>;
  headerStyleToTemplateMap: Record<string, string>;
  onApplyPatch: (patch: Record<string, any>, summaryMessage: string) => void;
  onClose: () => void;
  onNotify: (type: 'success' | 'info' | 'warning' | 'error', msg: string, title?: string) => void;
}

export default function AppearancePackModal({
  mode: initialMode,
  currentState,
  headerStyleToTemplateMap,
  onApplyPatch,
  onClose,
  onNotify,
}: AppearancePackModalProps) {
  const [activeTab, setActiveTab] = useState<'import' | 'legacy_import' | 'export'>(initialMode);
  const [importText, setImportText] = useState<string>('');
  const [legacyImportText, setLegacyImportText] = useState<string>('');
  const [exportNameAr, setExportNameAr] = useState<string>('مظهر فورمة مخصص (بدون هوية)');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const legacyFileInputRef = useRef<HTMLInputElement>(null);

  const existingBaseline: AppearancePackBaselineRecord | undefined = useMemo(
    () => sanitizeAppearanceBaselineRecord(currentState?.appearancePackBaseline),
    [currentState?.appearancePackBaseline]
  );

  const baselineModified = useMemo(
    () => isAppearanceModifiedFromBaseline(currentState, existingBaseline),
    [currentState, existingBaseline]
  );

  const exportJsonText = useMemo(() => {
    const pack = buildAppearancePackFromState(currentState, { nameAr: exportNameAr });
    return JSON.stringify(pack, null, 2);
  }, [currentState, exportNameAr]);

  const validation = useMemo(() => {
    if (!importText.trim()) return null;
    return parseAndValidateAppearancePack(importText);
  }, [importText]);

  const legacyValidation = useMemo(() => {
    if (!legacyImportText.trim()) return null;
    return importLegacyAppearanceJsonSafely(legacyImportText);
  }, [legacyImportText]);

  const activeValidation = activeTab === 'legacy_import' ? legacyValidation : validation;

  const conflictReport = useMemo(() => {
    if (!activeValidation?.ok || !activeValidation.pack) return null;
    return computeAppearancePackConflicts(activeValidation.pack, currentState);
  }, [activeValidation, currentState]);

  const handleDownloadExport = () => {
    const blob = new Blob([exportJsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = `labryo-appearance-pack-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
    onNotify('success', 'تم تنزيل حزمة المظهر فقط (خالية من الهوية وبيانات المرضى) ✓', 'تصدير المظهر');
  };

  const handleApplyImport = () => {
    if (!activeValidation?.ok || !activeValidation.pack) {
      onNotify('error', activeValidation?.errors?.[0] || 'ملف المظهر غير صالح', 'رفض الاستيراد');
      return;
    }
    const { patch } = buildAppearanceApplyPatch(activeValidation.pack, headerStyleToTemplateMap);
    const label =
      activeTab === 'legacy_import'
        ? `تم استيراد المظهر فقط من الملف القديم مع استبعاد كافة حقول الهوية (اضغط حفظ لتثبيته).`
        : `تم تطبيق حزمة المظهر «${activeValidation.pack.meta.nameAr}» مع الحفاظ الكامل على هوية المختبر (اضغط حفظ لتثبيتها في قاعدة البيانات).`;
    onApplyPatch(patch, label);
    onClose();
  };

  const handleRestoreBaseline = () => {
    if (!existingBaseline) return;
    const patch = buildRestoreAppearanceFromBaselinePatch(existingBaseline, headerStyleToTemplateMap);
    if (!patch) {
      onNotify('error', 'تعذر قراءة أصل حزمة المظهر المحفوظة.');
      return;
    }
    onApplyPatch(
      patch,
      `تمت استعادة المظهر الأصلي لحزمة «${existingBaseline.nameAr}» دون المساس بهوية المختبر.`
    );
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      dir="rtl"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.58)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
        zIndex: 120,
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '720px',
          maxHeight: '90vh',
          overflowY: 'auto',
          background: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '14px',
          padding: '18px',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
          boxShadow: '0 22px 54px rgba(0,0,0,0.32)',
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ShieldCheck size={19} color="#0f766e" />
            <div>
              <strong style={{ fontSize: '14.5px', color: 'var(--text-main)', display: 'block' }}>
                حزم المظهر المرن ({APPEARANCE_PACK_TYPE}) — بدون هوية أو بيانات مرضى
              </strong>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                تحقق صارم ضد الأكواد والروابط وهوية المختبر • يحفظ أصلاً ثابتاً للاستعادة بعد التعديل المحلي
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Mode Tabs & Baseline Bar */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button
              type="button"
              onClick={() => setActiveTab('import')}
              style={{
                padding: '6px 12px',
                borderRadius: '8px',
                fontSize: '12px',
                fontWeight: 800,
                cursor: 'pointer',
                border: activeTab === 'import' ? '1.5px solid #0f766e' : '1px solid var(--border-color)',
                background: activeTab === 'import' ? 'rgba(15,118,110,0.12)' : 'var(--bg-input)',
                color: activeTab === 'import' ? '#0f766e' : 'var(--text-main)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <Upload size={13} />
              <span>استيراد حزمة المظهر (v1)</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('legacy_import')}
              style={{
                padding: '6px 12px',
                borderRadius: '8px',
                fontSize: '12px',
                fontWeight: 800,
                cursor: 'pointer',
                border: activeTab === 'legacy_import' ? '1.5px solid #7c3aed' : '1px solid var(--border-color)',
                background: activeTab === 'legacy_import' ? 'rgba(124,58,237,0.12)' : 'var(--bg-input)',
                color: activeTab === 'legacy_import' ? '#7c3aed' : 'var(--text-main)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <Upload size={13} />
              <span>استيراد تصميم قديم (مظهر فقط)</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('export')}
              style={{
                padding: '6px 12px',
                borderRadius: '8px',
                fontSize: '12px',
                fontWeight: 800,
                cursor: 'pointer',
                border: activeTab === 'export' ? '1.5px solid #0284c7' : '1px solid var(--border-color)',
                background: activeTab === 'export' ? 'rgba(2,132,199,0.12)' : 'var(--bg-input)',
                color: activeTab === 'export' ? '#0284c7' : 'var(--text-main)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <Download size={13} />
              <span>تصدير المظهر فقط (JSON)</span>
            </button>
          </div>

          {existingBaseline && (
            <button
              type="button"
              onClick={handleRestoreBaseline}
              title={`استعادة أصل الحزمة المستوردة: ${existingBaseline.nameAr}`}
              style={{
                padding: '6px 11px',
                borderRadius: '8px',
                fontSize: '11.5px',
                fontWeight: 800,
                cursor: 'pointer',
                border: '1px solid rgba(217,119,6,0.45)',
                background: 'rgba(245,158,11,0.12)',
                color: '#b45309',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <RotateCcw size={13} />
              <span>
                استعادة أصل «{existingBaseline.nameAr}» {baselineModified ? '(معدّل محلياً)' : ''}
              </span>
            </button>
          )}
        </div>

        {activeTab === 'import' || activeTab === 'legacy_import' ? (
          <>
            {activeTab === 'legacy_import' && (
              <div
                style={{
                  background: 'rgba(124, 58, 237, 0.08)',
                  border: '1px solid rgba(124, 58, 237, 0.3)',
                  borderRadius: '9px',
                  padding: '8px 11px',
                  fontSize: '11.5px',
                  color: 'var(--text-main)',
                  lineHeight: 1.5,
                }}
              >
                <strong>مسار منفصل وآمن للتصاميم القديمة:</strong> يقرأ ملفات التصاميم القديمة المسطّحة ويستخرج الألوان والخطوط والهوامش فقط، مع <strong>استبعاد كامل</strong> لأي اسم مختبر أو مشرفين أو شعارات أو صور أو روابط أو أكواد.
              </div>
            )}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <span style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                {activeTab === 'legacy_import'
                  ? 'اختر ملف تصميم قديم (.json) أو الصق نصه لاستخراج المظهر فقط بأمان:'
                  : 'اختر ملف JSON أو الصق نص حزمة المظهر للمعاينة والفحص الأمني قبل التطبيق:'}
              </span>
              <label className="btn-secondary" style={{ padding: '5px 10px', fontSize: '11.5px', cursor: 'pointer', fontWeight: 700 }}>
                اختيار ملف JSON
                <input
                  ref={activeTab === 'legacy_import' ? legacyFileInputRef : fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (!f) return;
                    const r = new FileReader();
                    r.onload = () => {
                      const content = String(r.result || '');
                      if (activeTab === 'legacy_import') setLegacyImportText(content);
                      else setImportText(content);
                    };
                    r.readAsText(f);
                  }}
                />
              </label>
            </div>

            <textarea
              dir="ltr"
              rows={8}
              value={activeTab === 'legacy_import' ? legacyImportText : importText}
              onChange={(e) => {
                if (activeTab === 'legacy_import') setLegacyImportText(e.target.value);
                else setImportText(e.target.value);
              }}
              placeholder={
                activeTab === 'legacy_import'
                  ? '{"headerStyle": "sana_editorial_sweep", "primaryColor": "#1e3a8a", ...}'
                  : '{"packType": "labryo.appearance.v1", "schemaVersion": 1, "meta": {...}, "appearance": {...}}'
              }
              className="input-control"
              style={{ fontFamily: 'monospace', fontSize: '11px', textAlign: 'left', resize: 'vertical' }}
            />

            {/* Validation Results */}
            {activeValidation && !activeValidation.ok && (
              <div
                role="alert"
                style={{
                  background: 'rgba(220, 38, 38, 0.08)',
                  border: '1px solid rgba(220, 38, 38, 0.38)',
                  borderRadius: '10px',
                  padding: '10px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '5px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#dc2626', fontSize: '12px', fontWeight: 800 }}>
                  <AlertTriangle size={15} />
                  <span>تم رفض الملف أمنياً أو هيكلياً ({activeValidation.errors.length} ملاحظة):</span>
                </div>
                <ul style={{ margin: 0, paddingRight: '18px', fontSize: '11.5px', color: 'var(--text-main)', lineHeight: 1.55 }}>
                  {activeValidation.errors.slice(0, 8).map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              </div>
            )}

            {activeValidation?.ok && activeValidation.pack && conflictReport && (
              <div
                style={{
                  background: 'var(--bg-input-deep)',
                  border: '1px solid rgba(15, 118, 110, 0.38)',
                  borderRadius: '10px',
                  padding: '12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#0f766e', fontWeight: 800, fontSize: '12.5px' }}>
                    <CheckCircle2 size={15} />
                    <span>
                      حزمة مظهر صالحة وآمنة: «{activeValidation.pack.meta.nameAr}» (v{activeValidation.pack.meta.version})
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                    <span style={{ fontSize: '10.5px', fontWeight: 800, padding: '2px 8px', borderRadius: '999px', background: 'rgba(15,118,110,0.12)', color: '#0f766e' }}>
                      {activeValidation.pack.appearance.paperSize || currentState?.paperSize || 'A4'}
                    </span>
                    {activeValidation.pack.appearance.primaryColor && (
                      <span
                        title="اللون الأساسي"
                        style={{
                          width: '16px',
                          height: '16px',
                          borderRadius: '50%',
                          background: activeValidation.pack.appearance.primaryColor,
                          border: '1px solid var(--border-color)',
                          display: 'inline-block',
                        }}
                      />
                    )}
                    {activeValidation.pack.appearance.secondaryColor && (
                      <span
                        title="اللون الثانوي"
                        style={{
                          width: '16px',
                          height: '16px',
                          borderRadius: '50%',
                          background: activeValidation.pack.appearance.secondaryColor,
                          border: '1px solid var(--border-color)',
                          display: 'inline-block',
                        }}
                      />
                    )}
                  </div>
                </div>

                {/* Live Mini Visual Preview of Appearance Pack */}
                <div
                  style={{
                    background: activeValidation.pack.appearance.formBgColor || '#ffffff',
                    color: activeValidation.pack.appearance.textColor || '#0f172a',
                    border: `1.5px solid ${activeValidation.pack.appearance.borderColor || '#cbd5e1'}`,
                    borderRadius: '8px',
                    padding: '10px 14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                    position: 'relative',
                    overflow: 'hidden',
                  }}
                >
                  {activeValidation.pack.appearance.sideOrnamentStyle &&
                    activeValidation.pack.appearance.sideOrnamentStyle !== 'none' && (
                      <>
                        <div
                          style={{
                            position: 'absolute',
                            top: 0,
                            bottom: 0,
                            right: 0,
                            width: '7px',
                            background: activeValidation.pack.appearance.sideOrnamentColor || activeValidation.pack.appearance.primaryColor || '#1e3a8a',
                            opacity: 0.75,
                          }}
                        />
                        <div
                          style={{
                            position: 'absolute',
                            top: 0,
                            bottom: 0,
                            left: 0,
                            width: '7px',
                            background: activeValidation.pack.appearance.sideOrnamentColor || activeValidation.pack.appearance.primaryColor || '#1e3a8a',
                            opacity: 0.75,
                          }}
                        />
                      </>
                    )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 8px' }}>
                    <strong style={{ fontSize: '12px', color: activeValidation.pack.appearance.primaryColor || '#1e3a8a' }}>
                      {currentState?.labName || 'اسم مختبرك المحفوظ (لا يتغير)'}
                    </strong>
                    <span style={{ fontSize: '10px', color: '#475569' }}>
                      الخط: {activeValidation.pack.appearance.fontFamily || currentState?.fontFamily || 'Alexandria'}
                    </span>
                  </div>
                  {activeValidation.pack.appearance.supervisorsLayout?.mode &&
                    activeValidation.pack.appearance.supervisorsLayout.mode !== 'default' && (
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          gap: '12px',
                          padding: '4px 10px',
                          borderTop: '1px dashed #cbd5e1',
                          fontSize: '10.5px',
                          color: '#1e293b',
                        }}
                      >
                        <span>
                          المشرف 1 ({activeValidation.pack.appearance.supervisorsLayout.primaryNameFontSizePx}px)
                        </span>
                        <span>
                          المشرف 2 ({activeValidation.pack.appearance.supervisorsLayout.secondaryNameFontSizePx}px)
                        </span>
                      </div>
                    )}
                </div>

                {/* Identity Protection Guarantee */}
                <div style={{ fontSize: '11px', color: '#047857', fontWeight: 700 }}>
                  ✓ محمي من الاستبدال: {conflictReport.preservedIdentityLabelsAr.join(' • ')}
                </div>

                {/* Warnings */}
                {[...activeValidation.warnings, ...conflictReport.warnings].length > 0 && (
                  <div
                    style={{
                      background: 'rgba(245, 158, 11, 0.1)',
                      border: '1px solid rgba(245, 158, 11, 0.35)',
                      borderRadius: '8px',
                      padding: '7px 10px',
                      fontSize: '11px',
                      color: '#92400e',
                    }}
                  >
                    {[...activeValidation.warnings, ...conflictReport.warnings].map((w, idx) => (
                      <div key={idx}>⚠ {w}</div>
                    ))}
                  </div>
                )}

                {/* Conflicts / Changes Summary */}
                <div style={{ fontSize: '11.5px' }}>
                  <strong style={{ display: 'block', marginBottom: '4px', color: 'var(--text-main)' }}>
                    التغييرات والتعارضات مع الإعداد الحالي ({conflictReport.changes.length}):
                  </strong>
                  {conflictReport.changes.length === 0 ? (
                    <span style={{ color: 'var(--text-muted)' }}>لا توجد فروقات — المظهر مطابق لإعداداتك الحالية.</span>
                  ) : (
                    <div style={{ maxHeight: '130px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                      {conflictReport.changes.slice(0, 18).map((c) => (
                        <div
                          key={c.key}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            gap: '8px',
                            padding: '3px 7px',
                            borderRadius: '6px',
                            background: 'var(--bg-card)',
                            fontSize: '11px',
                          }}
                        >
                          <span style={{ fontWeight: 700 }}>{c.labelAr}</span>
                          <span dir="ltr" style={{ color: 'var(--text-muted)', fontFamily: 'monospace', fontSize: '10.5px' }}>
                            {c.from} → <b style={{ color: 'var(--text-main)' }}>{c.to}</b>
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', paddingTop: '4px' }}>
              <button type="button" onClick={onClose} className="btn-secondary" style={{ padding: '7px 14px', fontSize: '12px' }}>
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleApplyImport}
                disabled={!activeValidation?.ok}
                className="btn-cyan-primary"
                style={{
                  padding: '7px 16px',
                  fontSize: '12px',
                  border: 'none',
                  borderRadius: '8px',
                  cursor: activeValidation?.ok ? 'pointer' : 'not-allowed',
                  opacity: activeValidation?.ok ? 1 : 0.5,
                }}
              >
                اعتماد وتطبيق المظهر (دون مساس بالهوية)
              </button>
            </div>
          </>
        ) : (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <label style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-main)' }}>
                اسم حزمة المظهر المُصدّرة (يُصدّر الألوان والخطوط والتوزيع والزخرفة فقط بدون أي هوية مختبر):
              </label>
              <input
                type="text"
                value={exportNameAr}
                onChange={(e) => setExportNameAr(e.target.value)}
                className="input-control"
                style={{ height: '34px', fontSize: '12px' }}
              />
            </div>

            <textarea
              dir="ltr"
              rows={11}
              readOnly
              value={exportJsonText}
              className="input-control"
              style={{ fontFamily: 'monospace', fontSize: '11px', textAlign: 'left', resize: 'vertical' }}
            />

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" onClick={onClose} className="btn-secondary" style={{ padding: '7px 14px', fontSize: '12px' }}>
                إغلاق
              </button>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(exportJsonText);
                  onNotify('success', 'تم نسخ حزمة المظهر (بدون هوية) إلى الحافظة ✓');
                }}
                className="btn-secondary"
                style={{ padding: '7px 14px', fontSize: '12px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
              >
                <Copy size={13} />
                <span>نسخ JSON</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadExport}
                className="btn-cyan-primary"
                style={{ padding: '7px 14px', fontSize: '12px', border: 'none', borderRadius: '8px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
              >
                <Download size={13} />
                <span>تنزيل ملف المظهر (.json)</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
