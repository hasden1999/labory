'use client';

import React, { useState } from 'react';
import { Sparkles, RotateCcw, Plus, Trash2, Check, ChevronDown, ChevronUp, ShieldCheck } from 'lucide-react';

export interface DiagnosticPresetOption {
  id: string;
  label: string;
  labelAr: string;
  category: string;
  reportText: string;
  source?: string;
}

export interface DiagnosticReportControlProps {
  testTitleAr: string;
  enabled: boolean;
  globalEnabled: boolean;
  mode: 'AUTO' | 'CUSTOM';
  autoText: string;
  effectiveText: string;
  severity?: 'NORMAL' | 'ATTENTION' | 'CRITICAL';
  summaryBadge?: string;
  sourceLabel: string;
  accentColor?: string;
  presets: DiagnosticPresetOption[];
  onToggleEnabled: (nextEnabled: boolean) => void;
  onSaveGlobalDefault?: (nextEnabled: boolean) => Promise<void> | void;
  onResetToAuto: () => void;
  onSelectPreset: (preset: DiagnosticPresetOption) => void;
  onChangeCustomText: (text: string) => void;
  onClearText: () => void;
}

export default function DiagnosticReportControl({
  testTitleAr,
  enabled,
  globalEnabled,
  mode,
  autoText,
  effectiveText,
  severity = 'NORMAL',
  summaryBadge,
  sourceLabel,
  accentColor = '#0f766e',
  presets,
  onToggleEnabled,
  onSaveGlobalDefault,
  onResetToAuto,
  onSelectPreset,
  onChangeCustomText,
  onClearText,
}: DiagnosticReportControlProps) {
  const [showPresets, setShowPresets] = useState(false);
  const [savingGlobal, setSavingGlobal] = useState(false);

  const severityColors =
    severity === 'CRITICAL'
      ? { border: '#dc2626', bg: 'rgba(220, 38, 38, 0.08)', text: '#dc2626' }
      : severity === 'ATTENTION'
        ? { border: '#d97706', bg: 'rgba(217, 119, 6, 0.08)', text: '#b45309' }
        : { border: '#10b981', bg: 'rgba(16, 185, 129, 0.08)', text: '#047857' };

  const handleGlobalSync = async (targetVal: boolean) => {
    if (!onSaveGlobalDefault || savingGlobal) return;
    setSavingGlobal(true);
    try {
      await onSaveGlobalDefault(targetVal);
    } finally {
      setSavingGlobal(false);
    }
  };

  return (
    <div
      dir="rtl"
      style={{
        background: 'var(--bg-card)',
        border: enabled ? `1.5px solid ${accentColor}` : '1px solid var(--border-color)',
        borderRadius: '10px',
        padding: enabled ? '12px 14px' : '9px 14px',
        boxShadow: enabled ? '0 2px 8px rgba(15, 23, 42, 0.06)' : 'none',
        transition: 'all 0.15s ease',
      }}
    >
      {/* Top Bar: Title + ON/OFF Switch + Global Default Button */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <Sparkles size={15} color={enabled ? accentColor : 'var(--text-muted)'} />
          <span style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-main)' }}>
            التقرير التشخيصي التلقائي ({testTitleAr})
          </span>
          <span
            style={{
              fontSize: '10px',
              fontWeight: 800,
              padding: '2px 7px',
              borderRadius: '999px',
              background: enabled ? 'rgba(16, 185, 129, 0.14)' : 'rgba(100, 116, 139, 0.14)',
              color: enabled ? '#059669' : 'var(--text-muted)',
            }}
          >
            {enabled ? 'مُفعّل — يظهر في النتيجة' : 'مُوقف — لا يظهر في النتيجة'}
          </span>
          {enabled && summaryBadge && (
            <span
              dir="ltr"
              style={{
                fontSize: '10px',
                fontWeight: 800,
                padding: '2px 7px',
                borderRadius: '999px',
                background: severityColors.bg,
                color: severityColors.text,
                border: `1px solid ${severityColors.border}`,
              }}
            >
              {summaryBadge}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {onSaveGlobalDefault && enabled !== globalEnabled && (
            <button
              type="button"
              disabled={savingGlobal}
              onClick={() => void handleGlobalSync(enabled)}
              style={{
                fontSize: '10.5px',
                fontWeight: 700,
                padding: '3px 9px',
                borderRadius: '6px',
                border: `1px solid ${accentColor}`,
                background: 'transparent',
                color: accentColor,
                cursor: savingGlobal ? 'wait' : 'pointer',
              }}
              title="حفظ حالة التفعيل/الإيقاف كإعداد افتراضي دائم لكل النتائج القادمة"
            >
              {savingGlobal
                ? 'جارٍ الحفظ...'
                : enabled
                  ? 'تثبيت التفعيل دائماً للمختبر'
                  : 'تثبيت الإيقاف دائماً للمختبر'}
            </button>
          )}

          {/* Master ON/OFF Toggle */}
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            onClick={() => onToggleEnabled(!enabled)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '4px 10px',
              borderRadius: '999px',
              border: enabled ? `1.5px solid ${accentColor}` : '1px solid var(--border-color)',
              background: enabled ? accentColor : 'var(--bg-input)',
              color: enabled ? '#ffffff' : 'var(--text-muted)',
              fontSize: '11px',
              fontWeight: 800,
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            <span
              style={{
                width: '8px',
                height: '8px',
                borderRadius: '999px',
                background: enabled ? '#ffffff' : '#94a3b8',
              }}
            />
            <span>{enabled ? 'مُفعّل (ON)' : 'مُوقف (OFF)'}</span>
          </button>
        </div>
      </div>

      {/* Expanded Editor & Presets when Enabled */}
      {enabled && (
        <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {/* Mode Bar + Auto / Additional Presets / Clear buttons */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <span
                style={{
                  fontSize: '10.5px',
                  fontWeight: 800,
                  padding: '2px 8px',
                  borderRadius: '5px',
                  background: mode === 'AUTO' ? 'rgba(2, 132, 199, 0.12)' : 'rgba(124, 58, 237, 0.12)',
                  color: mode === 'AUTO' ? '#0284c7' : '#7c3aed',
                }}
              >
                {mode === 'AUTO' ? '⚡ تلقائي حسب نتائج المريض (Auto)' : '✏️ تقرير إضافي / مخصّص (Custom)'}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={onResetToAuto}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '4px 10px',
                  borderRadius: '6px',
                  border: mode === 'AUTO' ? `1.5px solid ${accentColor}` : '1px solid var(--border-color)',
                  background: mode === 'AUTO' ? 'rgba(15, 118, 110, 0.1)' : 'var(--bg-input)',
                  color: mode === 'AUTO' ? accentColor : 'var(--text-main)',
                  fontSize: '11px',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
                title="توليد التقرير التشخيصي تلقائياً من نتائج المريض الحالية"
              >
                <RotateCcw size={12} />
                <span>تلقائي (Auto)</span>
              </button>

              <button
                type="button"
                onClick={() => setShowPresets((p) => !p)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '4px 10px',
                  borderRadius: '6px',
                  border: showPresets ? `1.5px solid ${accentColor}` : '1px solid var(--border-color)',
                  background: showPresets ? accentColor : 'var(--bg-input)',
                  color: showPresets ? '#ffffff' : 'var(--text-main)',
                  fontSize: '11px',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
                title="اختيار تقرير تشخيصي بديل من القائمة الجاهزة المعتمدة"
              >
                <Plus size={12} />
                <span>تقارير إضافية ({presets.length})</span>
                {showPresets ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
              </button>

              <button
                type="button"
                onClick={onClearText}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '4px 9px',
                  borderRadius: '6px',
                  border: '1px solid rgba(220, 38, 38, 0.35)',
                  background: 'rgba(220, 38, 38, 0.06)',
                  color: '#dc2626',
                  fontSize: '11px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
                title="مسح نص التقرير"
              >
                <Trash2 size={12} />
                <span>مسح</span>
              </button>
            </div>
          </div>

          {/* Preset Selector Drawer */}
          {showPresets && (
            <div
              style={{
                background: 'var(--bg-input)',
                border: '1px solid var(--border-color)',
                borderRadius: '8px',
                padding: '8px',
                maxHeight: '210px',
                overflowY: 'auto',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))',
                gap: '6px',
              }}
            >
              {presets.map((preset) => {
                const isActive = effectiveText.trim() === preset.reportText.trim();
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      onSelectPreset(preset);
                      setShowPresets(false);
                    }}
                    style={{
                      textAlign: 'right',
                      padding: '7px 9px',
                      borderRadius: '7px',
                      border: isActive ? `1.5px solid ${accentColor}` : '1px solid var(--border-color)',
                      background: isActive ? 'rgba(15, 118, 110, 0.08)' : 'var(--bg-card)',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '3px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px' }}>
                      <span style={{ fontSize: '11px', fontWeight: 800, color: 'var(--text-main)' }}>
                        {preset.labelAr}
                      </span>
                      {isActive && <Check size={12} color={accentColor} />}
                    </div>
                    <span
                      dir="ltr"
                      style={{
                        fontSize: '10px',
                        fontWeight: 700,
                        color: accentColor,
                        textAlign: 'left',
                      }}
                    >
                      {preset.label}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* English Diagnostic Report Output (Editable) */}
          <textarea
            dir="ltr"
            rows={3}
            value={effectiveText}
            onChange={(e) => onChangeCustomText(e.target.value)}
            placeholder={
              autoText ||
              'Enter results to generate an automatic evidence-based English diagnostic report, or choose an additional preset...'
            }
            style={{
              width: '100%',
              padding: '8px 10px',
              borderRadius: '7px',
              border: '1px solid var(--border-color)',
              background: 'var(--bg-input)',
              color: 'var(--text-main)',
              fontSize: '12px',
              lineHeight: 1.5,
              fontFamily: 'inherit',
              textAlign: 'left',
              resize: 'vertical',
              boxSizing: 'border-box',
            }}
          />

          {/* Reference Source Attribution */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              fontSize: '10px',
              color: 'var(--text-muted)',
              flexWrap: 'wrap',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <ShieldCheck size={12} color={accentColor} />
              <span>المصدر الطبي المعتمد:</span>
              <strong dir="ltr" style={{ color: 'var(--text-main)' }}>
                {sourceLabel}
              </strong>
            </span>
            <span>يُطبع باللغة الإنجليزية فقط عند التفعيل</span>
          </div>
        </div>
      )}
    </div>
  );
}
