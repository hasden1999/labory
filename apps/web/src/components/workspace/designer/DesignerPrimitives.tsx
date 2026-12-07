'use client';

import React from 'react';
import { ChevronDown } from 'lucide-react';
import type { DesignerSnapshot } from './designerState';

export type UpdateDesignFn = (
  updater: Partial<DesignerSnapshot> | ((prev: DesignerSnapshot) => DesignerSnapshot),
  opts?: { coalesceKey?: string }
) => void;

export function matchesSearch(query: string, keywords: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = keywords.toLowerCase();
  return q.split(/\s+/).every((term) => hay.includes(term));
}

export function DesignerCard({
  title,
  subtitle,
  badge,
  icon,
  keywords,
  searchQuery,
  accent,
  children,
}: {
  title: string;
  subtitle?: string;
  badge?: string;
  icon?: React.ReactNode;
  keywords: string;
  searchQuery: string;
  accent?: string;
  children: React.ReactNode;
}) {
  if (!matchesSearch(searchQuery, `${title} ${subtitle || ''} ${keywords}`)) {
    return null;
  }

  return (
    <section
      style={{
        background: 'var(--bg-card)',
        border: '1px solid var(--border-color)',
        borderRadius: '14px',
        padding: '16px 18px',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: '10px',
          paddingBottom: '10px',
          borderBottom: '1px solid var(--border-subtle)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', minWidth: 0 }}>
          {icon && (
            <div
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '9px',
                background: accent ? `${accent}18` : 'var(--accent-cyan-subtle)',
                color: accent || 'var(--accent-cyan)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              {icon}
            </div>
          )}
          <div style={{ minWidth: 0 }}>
            <h3 style={{ margin: 0, fontSize: '13.5px', fontWeight: 800, color: 'var(--text-main)', lineHeight: 1.35 }}>
              {title}
            </h3>
            {subtitle && (
              <p style={{ margin: '2px 0 0 0', fontSize: '11.5px', color: 'var(--text-muted)', lineHeight: 1.45 }}>
                {subtitle}
              </p>
            )}
          </div>
        </div>
        {badge && (
          <span
            style={{
              fontSize: '10.5px',
              fontWeight: 800,
              padding: '3px 9px',
              borderRadius: '999px',
              background: accent ? `${accent}1a` : 'var(--accent-cyan-subtle)',
              color: accent || 'var(--accent-cyan)',
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            {badge}
          </span>
        )}
      </div>
      {children}
    </section>
  );
}

export function DesignerDisclosure({
  title,
  hint,
  keywords,
  searchQuery,
  defaultOpen = false,
  children,
}: {
  title: string;
  hint?: string;
  keywords: string;
  searchQuery: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const isSearchActive = searchQuery.trim().length > 0;
  const matched = matchesSearch(searchQuery, `${title} ${hint || ''} ${keywords}`);
  const shouldForceOpen = isSearchActive && matched;

  return (
    <details
      open={shouldForceOpen ? true : defaultOpen || undefined}
      className="designer-disclosure"
      style={{
        background: 'var(--bg-input-deep)',
        border: '1px solid var(--border-color)',
        borderRadius: '11px',
        overflow: 'hidden',
      }}
    >
      <summary
        style={{
          listStyle: 'none',
          padding: '10px 13px',
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          userSelect: 'none',
          fontSize: '12px',
          fontWeight: 800,
          color: 'var(--text-main)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span>{title}</span>
          {hint && (
            <span style={{ fontSize: '10.5px', fontWeight: 600, color: 'var(--text-muted)' }}>
              {hint}
            </span>
          )}
        </div>
        <ChevronDown size={15} className="designer-disclosure-chevron" color="var(--text-muted)" />
      </summary>
      <div
        style={{
          padding: '12px 13px 14px 13px',
          borderTop: '1px solid var(--border-color)',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
        }}
      >
        {children}
      </div>
    </details>
  );
}

export function ToggleRow({
  label,
  description,
  checked,
  onChange,
  accentColor,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  accentColor?: string;
}) {
  const activeBg = accentColor || 'var(--accent-cyan)';
  return (
    <label
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        padding: '9px 12px',
        borderRadius: '10px',
        background: 'var(--bg-input-deep)',
        border: checked ? `1px solid ${activeBg}55` : '1px solid var(--border-color)',
        cursor: 'pointer',
        transition: 'border-color 0.15s ease',
      }}
    >
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-main)', lineHeight: 1.35 }}>
          {label}
        </div>
        {description && (
          <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', marginTop: '2px', lineHeight: 1.35 }}>
            {description}
          </div>
        )}
      </div>

      <span
        className="designer-toggle-pill"
        style={{
          position: 'relative',
          display: 'inline-block',
          width: '40px',
          height: '22px',
          flexShrink: 0,
        }}
      >
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            opacity: 0,
            margin: 0,
            cursor: 'pointer',
            zIndex: 2,
          }}
        />
        <span
          className="designer-toggle-track"
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: '999px',
            background: checked ? activeBg : 'var(--border-color)',
            transition: 'background 0.18s ease',
          }}
        >
          <span
            style={{
              position: 'absolute',
              top: '3px',
              right: checked ? '21px' : '3px',
              width: '16px',
              height: '16px',
              borderRadius: '50%',
              background: '#ffffff',
              boxShadow: '0 1px 3px rgba(0, 0, 0, 0.25)',
              transition: 'right 0.18s ease',
            }}
          />
        </span>
      </span>
    </label>
  );
}

export function DesignerRange({
  label,
  value,
  unit,
  min,
  max,
  step = 1,
  onChange,
  displayValue,
  extra,
}: {
  label: string;
  value: number;
  unit?: string;
  min: number;
  max: number;
  step?: number;
  onChange: (val: number) => void;
  displayValue?: string;
  extra?: React.ReactNode;
}) {
  return (
    <div
      style={{
        background: 'var(--bg-card)',
        border: '1px solid var(--border-color)',
        borderRadius: '9px',
        padding: '9px 11px',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
        <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-main)' }}>{label}</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {extra}
          <strong
            dir="ltr"
            style={{
              fontSize: '11.5px',
              fontWeight: 800,
              color: 'var(--accent-cyan)',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {displayValue ?? `${value}${unit ? ` ${unit}` : ''}`}
          </strong>
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ width: '100%', accentColor: 'var(--accent-cyan)', cursor: 'pointer' }}
      />
    </div>
  );
}

export function SegmentedOption({
  active,
  title,
  description,
  onClick,
  accentColor,
}: {
  active: boolean;
  title: string;
  description?: string;
  onClick: () => void;
  accentColor?: string;
}) {
  const accent = accentColor || 'var(--accent-cyan)';
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        padding: description ? '9px 11px' : '7px 10px',
        borderRadius: '9px',
        border: active ? `1.5px solid ${accent}` : '1px solid var(--border-color)',
        background: active ? 'var(--accent-cyan-subtle)' : 'var(--bg-card)',
        color: active ? accent : 'var(--text-main)',
        cursor: 'pointer',
        textAlign: 'right',
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
        transition: 'all 0.14s ease',
      }}
    >
      <span style={{ fontSize: '11.5px', fontWeight: active ? 800 : 700, lineHeight: 1.3 }}>{title}</span>
      {description && (
        <span style={{ fontSize: '10px', color: 'var(--text-muted)', fontWeight: 500, lineHeight: 1.35 }}>
          {description}
        </span>
      )}
    </button>
  );
}
