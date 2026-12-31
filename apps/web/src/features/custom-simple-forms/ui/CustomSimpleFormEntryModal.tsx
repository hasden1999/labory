'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Check, CheckCircle2, FileText, Sparkles, X } from 'lucide-react';
import {
  buildExplicitNormalPresetValues,
  buildInitialValuesForSimpleForm,
  evaluateCustomSimpleFormField,
  hasEffectiveCustomSimpleFormValues,
  parseCustomSimpleFormResult,
  renderCustomSimpleFormBodyHtml,
  serializeCustomSimpleFormResult,
  type CustomSimpleFormDefinition,
  type SimpleFormFieldEntryValue,
  type StoredCustomSimpleFormRecord,
} from '@/lib/customSimpleForms';

export interface CustomSimpleFormEntryModalProps {
  isOpen: boolean;
  formRecord: StoredCustomSimpleFormRecord | null;
  patientName?: string;
  testName?: string;
  initialJsonValue?: string;
  primaryColor?: string;
  paperSize?: 'A4' | 'A5';
  onSave: (jsonString: string) => void;
  onClose: () => void;
}

export default function CustomSimpleFormEntryModal({
  isOpen,
  formRecord,
  patientName,
  testName,
  initialJsonValue,
  primaryColor = '#1e3a8a',
  paperSize = 'A4',
  onSave,
  onClose,
}: CustomSimpleFormEntryModalProps) {
  const existingParsed = useMemo(
    () => parseCustomSimpleFormResult(initialJsonValue),
    [initialJsonValue]
  );

  // Protect previously saved results strictly: when opening an already-saved result,
  // ALWAYS preserve its frozen `_snapshot` and `_schemaVersion` verbatim and NEVER swap to a newer template.
  const hasFrozenHistoricalSnapshot = Boolean(existingParsed?._snapshot);

  const effectiveDefinition: CustomSimpleFormDefinition | null = useMemo(() => {
    if (existingParsed?._snapshot) {
      return existingParsed._snapshot;
    }
    return formRecord?.activeDefinition || null;
  }, [existingParsed, formRecord]);

  const effectiveSchemaId =
    existingParsed?._schemaId || formRecord?.formId || 'custom-form-unknown';
  const effectiveSchemaVersion =
    existingParsed?._schemaVersion || formRecord?.localVersion || 1;

  const isOlderThanActiveTemplate = Boolean(
    hasFrozenHistoricalSnapshot &&
      formRecord &&
      formRecord.localVersion > (existingParsed?._schemaVersion || 0)
  );

  const [values, setValues] = useState<Record<string, SimpleFormFieldEntryValue>>({});
  const [notes, setNotes] = useState<string>('');
  const [showLivePreview, setShowLivePreview] = useState<boolean>(true);
  const [emptySaveWarning, setEmptySaveWarning] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen || !effectiveDefinition) return;
    setValues(buildInitialValuesForSimpleForm(effectiveDefinition, existingParsed));
    setNotes(existingParsed?.notes || '');
    setEmptySaveWarning(false);
  }, [isOpen, effectiveDefinition, existingParsed]);

  const hasEnteredClinicalValue = useMemo(
    () => hasEffectiveCustomSimpleFormValues(effectiveDefinition, values),
    [effectiveDefinition, values]
  );

  useEffect(() => {
    if (hasEnteredClinicalValue && emptySaveWarning) {
      setEmptySaveWarning(false);
    }
  }, [hasEnteredClinicalValue, emptySaveWarning]);

  const previewHtml = useMemo(() => {
    if (!effectiveDefinition) return '';
    return renderCustomSimpleFormBodyHtml({
      definition: effectiveDefinition,
      values,
      notes,
      primaryColor,
      paperSize,
      schemaVersion: effectiveSchemaVersion,
    });
  }, [effectiveDefinition, values, notes, primaryColor, paperSize, effectiveSchemaVersion]);

  if (!isOpen || !effectiveDefinition) return null;

  const setDescriptorCount = (key: string, part: 'descriptor' | 'count', val: string) => {
    setValues((prev) => {
      const cur = prev[key];
      const base =
        cur && typeof cur === 'object' ? { ...cur } : { descriptor: String(cur || ''), count: '' };
      base[part] = val;
      if (part === 'descriptor' && val.trim().toUpperCase() === 'NIL') {
        base.count = '';
      }
      return { ...prev, [key]: base };
    });
  };

  const setSimpleText = (key: string, val: string) => {
    setValues((prev) => ({ ...prev, [key]: val }));
  };

  const handleFillNormal = () => {
    setValues(buildExplicitNormalPresetValues(effectiveDefinition));
    setEmptySaveWarning(false);
  };

  const handleCommit = () => {
    if (!hasEffectiveCustomSimpleFormValues(effectiveDefinition, values)) {
      setEmptySaveWarning(true);
      return;
    }
    const serialized = serializeCustomSimpleFormResult({
      formId: effectiveSchemaId,
      schemaVersion: effectiveSchemaVersion,
      definition: effectiveDefinition,
      values,
      notes,
    });
    if (!serialized) {
      setEmptySaveWarning(true);
      return;
    }
    onSave(serialized);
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
        zIndex: 130,
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: showLivePreview ? '980px' : '580px',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '14px',
          overflow: 'hidden',
          boxShadow: '0 22px 54px rgba(0,0,0,0.34)',
        }}
      >
        {/* Top Bar */}
        <div
          style={{
            padding: '12px 16px',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '10px',
            background: 'var(--bg-card-subtle)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <FileText size={18} color="#0f766e" />
            <div>
              <strong style={{ fontSize: '14px', color: 'var(--text-main)', display: 'block' }}>
                {testName || formRecord?.testName || effectiveDefinition.bannerTitle}
              </strong>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                {patientName ? `المريض: ${patientName} • ` : ''}فورمة بسيطة مخصصة (الإصدار v{effectiveSchemaVersion})
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={handleFillNormal}
              className="btn-secondary"
              style={{ padding: '5px 10px', fontSize: '11.5px', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}
            >
              <Sparkles size={13} />
              <span>تعبئة القيم الطبيعية</span>
            </button>
            <button
              type="button"
              onClick={() => setShowLivePreview((v) => !v)}
              className="btn-secondary"
              style={{ padding: '5px 10px', fontSize: '11.5px', fontWeight: 700 }}
            >
              {showLivePreview ? 'إخفاء المعاينة' : 'إظهار معاينة الطباعة'}
            </button>
            <button
              type="button"
              onClick={onClose}
              style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Protected Historical Snapshot Notice (Read-only lock — never swaps old snapshot to newer template) */}
        {isOlderThanActiveTemplate && (
          <div
            style={{
              padding: '8px 16px',
              background: 'rgba(245, 158, 11, 0.12)',
              borderBottom: '1px solid rgba(245, 158, 11, 0.35)',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              fontSize: '11.5px',
              color: '#92400e',
            }}
          >
            <span>
              🛡 هذه النتيجة محفوظة على لقطة الإصدار السابق (v{existingParsed?._schemaVersion}) وتبقى ثابتة كما حُفظت للمريض دون استبدالها بالقالب الأحدث (v{formRecord?.localVersion}).
            </span>
          </div>
        )}

        {/* Main Body */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '14px 16px',
            display: 'grid',
            gridTemplateColumns: showLivePreview ? 'minmax(320px, 1.05fr) minmax(320px, 1fr)' : '1fr',
            gap: '16px',
            alignItems: 'start',
          }}
        >
          {/* Left/Right: Entry Fields */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {effectiveDefinition.fields.map((field) => {
              const curVal = values[field.key];
              const evalRes = evaluateCustomSimpleFormField(field, curVal);
              const abn = effectiveDefinition.highlightAbnormal && evalRes.isAbnormal;

              if (field.kind === 'descriptor_count_unit') {
                const obj =
                  curVal && typeof curVal === 'object'
                    ? curVal
                    : { descriptor: String(curVal || ''), count: '' };
                return (
                  <div
                    key={field.key}
                    style={{
                      padding: '10px 12px',
                      borderRadius: '10px',
                      background: 'var(--bg-input-deep)',
                      border: abn ? '1.5px solid #dc2626' : '1px solid var(--border-color)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '7px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <strong dir="ltr" style={{ fontSize: '12.5px', color: 'var(--text-main)' }}>
                          {field.label}
                        </strong>
                        {field.arabicLabel && (
                          <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>({field.arabicLabel})</span>
                        )}
                        {field.unit && (
                          <span dir="ltr" style={{ fontSize: '10.5px', fontWeight: 700, color: '#0f766e', background: 'rgba(15,118,110,0.1)', padding: '1px 6px', borderRadius: '4px' }}>
                            {field.unit}
                          </span>
                        )}
                      </div>
                      {abn ? (
                        <span style={{ fontSize: '11px', fontWeight: 800, color: '#dc2626' }}>▲ غير طبيعي</span>
                      ) : field.normalRange ? (
                        <span dir="ltr" style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                          Ref: {field.normalRange}
                        </span>
                      ) : null}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                      <input
                        type="text"
                        dir="ltr"
                        value={obj.descriptor || ''}
                        onChange={(e) => setDescriptorCount(field.key, 'descriptor', e.target.value)}
                        placeholder="الوصف (مثل FEW / NIL)"
                        className="input-control"
                        style={{ height: '33px', fontSize: '12px', textAlign: 'left', fontWeight: 700 }}
                      />
                      <input
                        type="text"
                        dir="ltr"
                        value={obj.count || ''}
                        onChange={(e) => setDescriptorCount(field.key, 'count', e.target.value)}
                        placeholder="العدد/المدى (مثل 3 - 4)"
                        className="input-control"
                        style={{ height: '33px', fontSize: '12px', textAlign: 'left', fontFamily: 'monospace' }}
                      />
                    </div>

                    {((field.descriptorOptions && field.descriptorOptions.length > 0) ||
                      (field.countOptions && field.countOptions.length > 0)) && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }} dir="ltr">
                        {(field.descriptorOptions || []).map((opt) => {
                          const active = String(obj.descriptor || '').trim() === opt;
                          return (
                            <button
                              key={`d-${opt}`}
                              type="button"
                              onClick={() => setDescriptorCount(field.key, 'descriptor', opt)}
                              style={{
                                padding: '2px 7px',
                                borderRadius: '5px',
                                fontSize: '11px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                border: active ? '1px solid #0f766e' : '1px solid var(--border-color)',
                                background: active ? '#0f766e' : 'var(--bg-card)',
                                color: active ? '#ffffff' : 'var(--text-main)',
                              }}
                            >
                              {opt}
                            </button>
                          );
                        })}
                        {(field.countOptions || []).map((cnt) => {
                          const active = String(obj.count || '').trim() === cnt;
                          return (
                            <button
                              key={`c-${cnt}`}
                              type="button"
                              onClick={() => setDescriptorCount(field.key, 'count', cnt)}
                              style={{
                                padding: '2px 7px',
                                borderRadius: '5px',
                                fontSize: '11px',
                                fontFamily: 'monospace',
                                fontWeight: 700,
                                cursor: 'pointer',
                                border: active ? '1px solid #0284c7' : '1px solid var(--border-color)',
                                background: active ? '#0284c7' : 'var(--bg-card)',
                                color: active ? '#ffffff' : 'var(--text-muted)',
                              }}
                            >
                              {cnt}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              }

              const strVal =
                typeof curVal === 'string'
                  ? curVal
                  : curVal && typeof curVal === 'object'
                    ? String(curVal.value ?? curVal.descriptor ?? '')
                    : '';

              return (
                <div
                  key={field.key}
                  style={{
                    padding: '10px 12px',
                    borderRadius: '10px',
                    background: 'var(--bg-input-deep)',
                    border: abn ? '1.5px solid #dc2626' : '1px solid var(--border-color)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '7px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <strong dir="ltr" style={{ fontSize: '12.5px', color: 'var(--text-main)' }}>
                        {field.label}
                      </strong>
                      {field.arabicLabel && (
                        <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>({field.arabicLabel})</span>
                      )}
                    </div>
                    {abn ? (
                      <span style={{ fontSize: '11px', fontWeight: 800, color: '#dc2626' }}>▲ غير طبيعي</span>
                    ) : field.normalRange ? (
                      <span dir="ltr" style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                        Ref: {field.normalRange}
                      </span>
                    ) : null}
                  </div>

                  {field.kind === 'select' ? (
                    <select
                      dir="ltr"
                      value={strVal}
                      onChange={(e) => setSimpleText(field.key, e.target.value)}
                      className="input-control"
                      style={{ height: '34px', fontSize: '12px', textAlign: 'left' }}
                    >
                      <option value="">-- Select --</option>
                      {(field.options || []).map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      dir="ltr"
                      value={strVal}
                      onChange={(e) => setSimpleText(field.key, e.target.value)}
                      placeholder={field.kind === 'bracketed_value' ? 'مثال: NIL' : 'أدخل القيمة...'}
                      className="input-control"
                      style={{ height: '34px', fontSize: '12px', textAlign: 'left', fontWeight: 700 }}
                    />
                  )}

                  {field.kind !== 'select' && field.options && field.options.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }} dir="ltr">
                      {field.options.map((opt) => {
                        const active = strVal.trim() === opt;
                        return (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => setSimpleText(field.key, opt)}
                            style={{
                              padding: '2px 7px',
                              borderRadius: '5px',
                              fontSize: '11px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              border: active ? '1px solid #0f766e' : '1px solid var(--border-color)',
                              background: active ? '#0f766e' : 'var(--bg-card)',
                              color: active ? '#ffffff' : 'var(--text-main)',
                            }}
                          >
                            {opt}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            {effectiveDefinition.showNotesField && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <label style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-muted)' }}>
                  ملاحظات إضافية (Notes / Remarks):
                </label>
                <textarea
                  dir="auto"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="ملاحظة سريرية اختيارية تظهر أسفل التقرير..."
                  className="input-control"
                  style={{ fontSize: '12px', resize: 'vertical' }}
                />
              </div>
            )}
          </div>

          {/* Live Print Preview Pane */}
          {showLivePreview && (
            <div
              style={{
                borderRadius: '10px',
                border: '1px solid var(--border-color)',
                background: '#f1f5f9',
                padding: '12px',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px', color: '#334155', fontWeight: 800 }}>
                <span>معاينة حية لمظهر الطباعة ({paperSize})</span>
                <span style={{ color: '#0f766e' }}>مطابق لـ PDF</span>
              </div>
              <div
                style={{
                  background: '#ffffff',
                  border: '1px solid #cbd5e1',
                  borderRadius: '6px',
                  padding: '10px 8px 18px',
                  minHeight: '300px',
                  boxShadow: '0 4px 12px rgba(15,23,42,0.08)',
                }}
                dangerouslySetInnerHTML={{ __html: previewHtml }}
              />
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '12px 16px',
            borderTop: '1px solid var(--border-color)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '8px',
            background: 'var(--bg-card-subtle)',
          }}
        >
          <span
            style={{
              fontSize: '11px',
              color: emptySaveWarning || !hasEnteredClinicalValue ? '#b45309' : 'var(--text-muted)',
              fontWeight: emptySaveWarning ? 800 : 600,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
            }}
          >
            <CheckCircle2 size={14} color={hasEnteredClinicalValue ? '#0f766e' : '#d97706'} />
            <span>
              {emptySaveWarning || !hasEnteredClinicalValue
                ? 'أدخل قيمة واحدة على الأقل في حقول الفحص قبل الحفظ — الملاحظات وحدها لا تُعد نتيجة مكتملة.'
                : 'تُحفظ النتيجة مع لقطة مجمدة للفورمة لحمايتها من أي تعديلات مستقبلية.'}
            </span>
          </span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="button" onClick={onClose} className="btn-secondary" style={{ padding: '7px 14px', fontSize: '12px' }}>
              إلغاء
            </button>
            <button
              type="button"
              disabled={!hasEnteredClinicalValue}
              onClick={handleCommit}
              style={{
                padding: '7px 18px',
                borderRadius: '8px',
                border: 'none',
                background: hasEnteredClinicalValue ? '#0f766e' : '#94a3b8',
                color: '#ffffff',
                fontSize: '12.5px',
                fontWeight: 800,
                cursor: hasEnteredClinicalValue ? 'pointer' : 'not-allowed',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <Check size={15} />
              <span>حفظ نتيجة الفورمة</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
