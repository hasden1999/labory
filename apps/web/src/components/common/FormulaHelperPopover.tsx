'use client';

import React from 'react';
import type { ClinicalFormulaMetadata } from '@lab-manager/domain';
import { toEnglishDigits } from '../../lib/formatters';

interface FormulaHelperPopoverProps {
  meta: ClinicalFormulaMetadata;
  values: Record<string, string>;
  onChange: (fieldKey: string, val: string) => void;
  interpretation?: string;
  invalidReason?: string;
  compact?: boolean;
}

export default function FormulaHelperPopover({
  meta,
  values,
  onChange,
  interpretation,
  invalidReason,
  compact = false,
}: FormulaHelperPopoverProps) {
  return (
    <div
      dir="ltr"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
        padding: compact ? '5px 7px' : '6px 8px',
        borderRadius: '7px',
        backgroundColor: 'var(--bg-card-subtle)',
        border: '1px solid rgba(13, 148, 136, 0.3)',
        fontSize: compact ? '10.5px' : '11px',
        maxWidth: compact ? '310px' : '360px',
        textAlign: 'left',
      }}
    >
      <div
        style={{
          fontSize: '10px',
          fontWeight: 700,
          color: '#0f766e',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
        title={`${meta.label} — ${meta.expression}`}
      >
        {meta.expression}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px' }}>
        {meta.helperFields.map((field) => {
          const curVal = values[field.key] ?? field.defaultValue ?? '';
          if (field.type === 'select' && Array.isArray(field.options)) {
            return (
              <label
                key={field.key}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '10px', color: 'var(--text-muted)', fontWeight: 700 }}
              >
                <span>{field.label}:</span>
                <select
                  value={curVal}
                  onChange={(e) => onChange(field.key, e.target.value)}
                  style={{
                    height: '24px',
                    padding: '0 4px',
                    borderRadius: '4px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '10.5px',
                    fontWeight: 600,
                  }}
                >
                  {field.options.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            );
          }

          return (
            <label
              key={field.key}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '10px', color: 'var(--text-muted)', fontWeight: 700 }}
            >
              <span>{field.label}:</span>
              <input
                type="number"
                lang="en"
                step="any"
                placeholder={field.placeholder || field.unit || ''}
                value={curVal}
                onChange={(e) => onChange(field.key, toEnglishDigits(e.target.value))}
                style={{
                  width: compact ? '56px' : '62px',
                  height: '23px',
                  padding: '0 5px',
                  borderRadius: '4px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontSize: '10.5px',
                  fontWeight: 600,
                }}
              />
            </label>
          );
        })}
      </div>
      {invalidReason && (
        <div style={{ fontSize: '10px', color: '#dc2626', fontWeight: 600 }}>
          {invalidReason}
        </div>
      )}
      {!invalidReason && interpretation && (
        <div style={{ fontSize: '10px', color: '#0f766e', fontWeight: 600 }}>
          {interpretation}
        </div>
      )}
    </div>
  );
}
