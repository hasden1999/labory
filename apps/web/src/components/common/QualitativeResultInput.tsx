'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ListFilter, PenLine } from 'lucide-react';
import {
  getQualitativeVisualTokens,
  getQualitativeVisualTokensForTest,
  hasStructuredAntibodySubfields,
  parseAntibodySubfieldValues,
  serializeAntibodySubfieldValues,
  type QualitativeTestKind,
  type QualitativeVisualTokens,
} from '../../lib/qualitativeResultOptions';

export interface QualitativeResultInputProps {
  value: string;
  onChange: (value: string) => void;
  options: string[];
  kind?: QualitativeTestKind;
  test?: any;
  isHybrid?: boolean;
  subfields?: string[];
  visualTokens?: QualitativeVisualTokens;
  placeholder?: string;
  compact?: boolean;
  inputRef?: (el: HTMLElement | null) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLElement>) => void;
  dataShiftNav?: string;
  overrideColors?: {
    color?: string;
    borderColor?: string;
    backgroundColor?: string;
  };
}

/**
 * Reusable qualitative / semi-quantitative / hybrid result entry input.
 * Supports:
 * - Pure qualitative tests: clean <select> dropdown with explicit manual-entry toggle button.
 * - Hybrid tests (e.g. CRP, RF, ASO): free numeric input alongside quick-select qualitative options.
 * - Dual/multi-fraction antibody tests (e.g. IgG / IgM): independent labelled inputs per fraction.
 */
export default function QualitativeResultInput({
  value,
  onChange,
  options,
  kind = 'infectious_screen',
  test,
  isHybrid = false,
  subfields,
  visualTokens,
  placeholder,
  compact = false,
  inputRef,
  onKeyDown,
  dataShiftNav,
  overrideColors,
}: QualitativeResultInputProps) {
  const safeVal = value ?? '';
  const trimmedVal = safeVal.trim();
  const isCustomValue = trimmedVal !== '' && !options.includes(safeVal);
  const [manualMode, setManualMode] = useState<boolean>(isHybrid || isCustomValue);
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const selectInputRef = useRef<HTMLSelectElement | null>(null);

  useEffect(() => {
    if (!(subfields && subfields.length > 1) && !isHybrid && trimmedVal !== '' && !options.includes(safeVal)) {
      setManualMode(true);
    }
  }, [subfields, isHybrid, safeVal, trimmedVal, options]);

  if (subfields && subfields.length > 1) {
    const hasStructured = hasStructuredAntibodySubfields(safeVal, subfields);
    const parsedMap = parseAntibodySubfieldValues(safeVal, subfields);
    const hasLegacyPlain = trimmedVal !== '' && !hasStructured;

    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '5px',
          width: '100%',
        }}
      >
        {hasLegacyPlain && (
          <div
            dir="rtl"
            style={{
              fontSize: '10px',
              fontWeight: 700,
              color: '#b45309',
              backgroundColor: 'rgba(245, 158, 11, 0.12)',
              border: '1px solid rgba(245, 158, 11, 0.3)',
              borderRadius: '5px',
              padding: '2px 6px',
            }}
          >
            قيمة سابقة موحّدة: <span dir="ltr">{trimmedVal}</span> — حدد لكل فحص نتيجته
          </div>
        )}
        {subfields.map((sf, idx) => {
          const sfVal = parsedMap[sf] || '';
          const sfTokens = sfVal
            ? test
              ? getQualitativeVisualTokensForTest(sfVal, test, { subfield: sf })
              : getQualitativeVisualTokens(sfVal, kind)
            : undefined;
          return (
            <div
              key={sf}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                width: '100%',
              }}
            >
              <span
                dir="ltr"
                style={{
                  minWidth: compact ? '40px' : '46px',
                  textAlign: 'center',
                  fontSize: '11px',
                  fontWeight: 800,
                  color: sfTokens?.isAbnormal ? '#dc2626' : '#0f766e',
                  backgroundColor: sfTokens?.isAbnormal ? 'rgba(239, 68, 68, 0.1)' : 'rgba(15, 118, 110, 0.08)',
                  border: `1px solid ${sfTokens?.isAbnormal ? 'rgba(239, 68, 68, 0.35)' : 'rgba(15, 118, 110, 0.25)'}`,
                  borderRadius: '5px',
                  padding: '3px 5px',
                  flexShrink: 0,
                  userSelect: 'none',
                }}
              >
                {sf}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <QualitativeResultInput
                  value={sfVal}
                  onChange={(nextSfVal) => {
                    const nextMap = { ...parsedMap, [sf]: nextSfVal };
                    onChange(serializeAntibodySubfieldValues(nextMap, subfields));
                  }}
                  options={options}
                  kind={kind}
                  isHybrid={false}
                  visualTokens={sfTokens}
                  compact
                  placeholder={placeholder || `${sf}...`}
                  dataShiftNav={idx === 0 ? dataShiftNav : undefined}
                  inputRef={idx === 0 ? inputRef : undefined}
                  onKeyDown={onKeyDown}
                />
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  const effectiveColor = overrideColors?.color || visualTokens?.color || 'var(--text-main)';
  const effectiveBorder = overrideColors?.borderColor || visualTokens?.borderColor || 'var(--border-color)';
  const effectiveBg = overrideColors?.backgroundColor || visualTokens?.backgroundColor || 'var(--bg-input)';

  const controlHeight = compact ? '32px' : '34px';

  // Hybrid Dual-Mode (e.g., CRP / RF / ASO): direct typing for numeric analyzers + quick qualitative selector
  if (isHybrid) {
    const matchedOpt = options.includes(safeVal) ? safeVal : '';
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '4px',
          width: compact ? '100%' : '215px',
          maxWidth: '100%',
        }}
      >
        <input
          ref={(el) => {
            textInputRef.current = el;
            inputRef?.(el);
          }}
          type="text"
          data-shift-nav={dataShiftNav}
          value={safeVal}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder || 'رقم أو نتيجة...'}
          style={{
            flex: 1,
            minWidth: compact ? '56px' : '82px',
            height: controlHeight,
            padding: '0 8px',
            borderRadius: '6px',
            border: `1.5px solid ${effectiveBorder}`,
            backgroundColor: effectiveBg,
            color: effectiveColor,
            fontWeight: 700,
            fontSize: compact ? '12.5px' : '13px',
            outline: 'none',
            direction: 'ltr',
            unicodeBidi: 'isolate',
            textAlign: 'center',
            boxSizing: 'border-box',
          }}
        />
        <select
          aria-label="اختيار نتيجة سريعة"
          title="اختيار نتيجة نوعية (Positive / Negative)"
          value={matchedOpt}
          onChange={(e) => {
            if (e.target.value !== '') {
              onChange(e.target.value);
            }
          }}
          style={{
            width: compact ? '32px' : '92px',
            height: controlHeight,
            padding: compact ? '0 2px' : '0 6px',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-card-subtle, var(--bg-input))',
            color: 'var(--text-main)',
            fontWeight: 600,
            fontSize: '11.5px',
            outline: 'none',
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          <option value="">{compact ? '▾' : 'خيارات ▾'}</option>
          {options.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      </div>
    );
  }

  // Pure Qualitative Mode: either free manual text input (with switch-back button) or clean dropdown
  if (manualMode) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '4px',
          width: compact ? '100%' : '215px',
          maxWidth: '100%',
        }}
      >
        <input
          ref={(el) => {
            textInputRef.current = el;
            inputRef?.(el);
          }}
          type="text"
          data-shift-nav={dataShiftNav}
          value={safeVal}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder || 'اكتب النتيجة يدوياً...'}
          style={{
            flex: 1,
            minWidth: compact ? '70px' : '125px',
            height: controlHeight,
            padding: '0 8px',
            borderRadius: '6px',
            border: `1.5px solid ${effectiveBorder}`,
            backgroundColor: effectiveBg,
            color: effectiveColor,
            fontWeight: 700,
            fontSize: compact ? '12px' : '13px',
            outline: 'none',
            boxSizing: 'border-box',
          }}
        />
        <button
          type="button"
          title="العودة إلى قائمة الخيارات الجاهزة"
          onClick={() => {
            setManualMode(false);
            if (!options.includes(safeVal) && trimmedVal === '') {
              setTimeout(() => selectInputRef.current?.focus(), 0);
            } else if (!options.includes(safeVal)) {
              onChange('');
              setTimeout(() => selectInputRef.current?.focus(), 0);
            }
          }}
          style={{
            height: controlHeight,
            padding: '0 7px',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-card-subtle, var(--bg-input))',
            color: 'var(--text-muted)',
            fontSize: '11px',
            fontWeight: 700,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '3px',
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
        >
          <ListFilter size={12} />
          {!compact && <span>القائمة</span>}
        </button>
      </div>
    );
  }

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '4px',
        flexWrap: 'wrap',
        width: compact ? '100%' : 'auto',
      }}
    >
      <select
        ref={(el) => {
          selectInputRef.current = el;
          inputRef?.(el);
        }}
        data-shift-nav={dataShiftNav}
        value={options.includes(safeVal) ? safeVal : ''}
        onChange={(e) => {
          const picked = e.target.value;
          if (picked === '__manual__') {
            setManualMode(true);
            setTimeout(() => textInputRef.current?.focus(), 0);
            return;
          }
          onChange(picked);
        }}
        onKeyDown={onKeyDown}
        style={{
          height: controlHeight,
          padding: compact ? '0 6px' : '0 8px',
          minWidth: compact ? '105px' : '155px',
          flex: compact ? 1 : undefined,
          fontSize: compact ? '12px' : '12.5px',
          fontWeight: 700,
          color: effectiveColor,
          backgroundColor: effectiveBg,
          border: `1.5px solid ${effectiveBorder}`,
          borderRadius: '6px',
          outline: 'none',
          cursor: 'pointer',
        }}
      >
        <option value="">— اختر النتيجة —</option>
        {options.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
        <option value="__manual__">✍️ إدخال يدوي...</option>
      </select>
      <button
        type="button"
        title="كتابة نتيجة يدوية مخصصة"
        onClick={() => {
          setManualMode(true);
          setTimeout(() => textInputRef.current?.focus(), 0);
        }}
        style={{
          height: controlHeight,
          width: compact ? '26px' : '28px',
          padding: 0,
          borderRadius: '6px',
          border: '1px solid var(--border-color)',
          backgroundColor: 'var(--bg-card-subtle, var(--bg-input))',
          color: 'var(--text-muted)',
          cursor: 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        <PenLine size={12} />
      </button>
      {visualTokens?.statusLabel && trimmedVal !== '' && (
        <span
          style={{
            fontSize: '10.5px',
            fontWeight: 700,
            color: effectiveColor,
            backgroundColor: effectiveBg,
            border: `1px solid ${effectiveBorder}`,
            padding: '1.5px 6px',
            borderRadius: '4px',
            whiteSpace: 'nowrap',
          }}
        >
          {visualTokens.statusLabel}
        </span>
      )}
    </div>
  );
}
