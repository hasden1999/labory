'use client';

import React from 'react';
import { VECTOR_EMBLEM_CATALOG, renderAdaptiveEmblemSvg } from '@lab/domain';

interface AdaptiveEmblemPickerProps {
  primaryColor: string;
  secondaryColor: string;
  logoSource: 'library' | 'upload' | 'none';
  emblemId: string;
  emblemColorMode: 'auto' | 'brand' | 'gold' | 'white' | 'mono';
  monogramText: string;
  logoFrame: 'auto' | 'none' | 'white_badge' | 'frosted' | 'circle' | 'shield';
  logoUrl: string;
  logoWidthMm: number | null;
  logoAlign: 'left' | 'center' | 'right' | null;
  logoOffsetXMm: number | null;
  logoOffsetYMm: number | null;
  headerMotif: 'dna' | 'hex' | 'ecg' | 'rings' | 'dots' | 'none';
  motifOpacity: number;
  onChange: (patch: Record<string, any>) => void;
  onRemoveWhiteBg?: () => void;
}

export default function AdaptiveEmblemPicker({
  primaryColor,
  secondaryColor,
  logoSource,
  emblemId,
  emblemColorMode,
  monogramText,
  logoFrame,
  logoUrl,
  logoWidthMm,
  logoAlign,
  logoOffsetXMm,
  logoOffsetYMm,
  headerMotif,
  motifOpacity,
  onChange,
  onRemoveWhiteBg,
}: AdaptiveEmblemPickerProps) {
  const segBtn = (active: boolean): React.CSSProperties => ({
    padding: '6px 8px',
    borderRadius: '7px',
    border: active ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
    background: active ? 'rgba(6, 182, 212, 0.16)' : 'var(--bg-card)',
    color: active ? 'var(--accent-cyan)' : 'var(--text-main)',
    fontSize: '10.5px',
    fontWeight: 700,
    cursor: 'pointer',
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {/* Logo Source Mode */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
        <button
          type="button"
          style={segBtn(logoSource === 'library')}
          onClick={() => onChange({ logoSource: 'library' })}
        >
          ⚛️ مكتبة الشعارات (20)
        </button>
        <button
          type="button"
          style={segBtn(logoSource === 'upload')}
          onClick={() => onChange({ logoSource: 'upload' })}
        >
          📤 شعار مرفوع
        </button>
        <button
          type="button"
          style={segBtn(logoSource === 'none')}
          onClick={() => onChange({ logoSource: 'none' })}
        >
          بدون شعار
        </button>
      </div>

      {/* Vector Library Grid */}
      {logoSource === 'library' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '9px' }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))',
              gap: '6px',
            }}
          >
            {VECTOR_EMBLEM_CATALOG.map((e) => {
              const active = emblemId === e.id;
              const svgMarkup = renderAdaptiveEmblemSvg({
                emblemId: e.id,
                primaryColor,
                secondaryColor,
                emblemColorMode: 'brand',
                contextDark: false,
                monogramText,
              });
              return (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => onChange({ emblemId: e.id, logoSource: 'library' })}
                  style={{
                    padding: '6px 4px',
                    borderRadius: '8px',
                    border: active ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                    background: active ? 'rgba(6, 182, 212, 0.14)' : 'var(--bg-card)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  <div
                    style={{
                      width: '36px',
                      height: '36px',
                      background: '#ffffff',
                      borderRadius: '7px',
                      padding: '4px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      border: '1px solid #e2e8f0',
                    }}
                    dangerouslySetInnerHTML={{ __html: svgMarkup }}
                  />
                  <span style={{ fontSize: '9.2px', fontWeight: 700, color: 'var(--text-main)', textAlign: 'center', lineHeight: 1.2 }}>
                    {e.nameAr}
                  </span>
                </button>
              );
            })}
          </div>

          {emblemId === 'monogram' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <label style={{ fontSize: '10.5px', fontWeight: 700 }}>أحرف المونوغرام (2–3 أحرف):</label>
              <input
                type="text"
                maxLength={3}
                dir="ltr"
                value={monogramText}
                onChange={(e) => onChange({ monogramText: e.target.value.toUpperCase() })}
                className="input-control"
                style={{ width: '90px', textAlign: 'center', fontWeight: 900, letterSpacing: '2px' }}
              />
            </div>
          )}

          {/* Emblem Color Mode */}
          <div>
            <div style={{ fontSize: '10.5px', fontWeight: 800, color: 'var(--text-muted)', marginBottom: '5px' }}>
              تلوين الشعار المتجهي:
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '5px' }}>
              {(
                [
                  ['auto', 'تلقائي ذكي'],
                  ['brand', 'لون المختبر'],
                  ['gold', 'ذهبي'],
                  ['white', 'أبيض'],
                  ['mono', 'أحادي'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  style={segBtn(emblemColorMode === id)}
                  onClick={() => onChange({ emblemColorMode: id, logoSource: 'library' })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {logoSource === 'upload' && logoUrl && onRemoveWhiteBg && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '8px 10px', borderRadius: '8px', background: 'var(--bg-input-deep)', border: '1px solid var(--border-color)' }}>
          <span style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
            هل خلفية الشعار المرفوع بيضاء؟ أزلها محلياً بضغطة زر:
          </span>
          <button
            type="button"
            onClick={onRemoveWhiteBg}
            style={{
              padding: '5px 10px',
              borderRadius: '7px',
              border: '1px solid rgba(16,185,129,0.5)',
              background: 'rgba(16,185,129,0.14)',
              color: '#10b981',
              fontSize: '10.5px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            ✨ إزالة الخلفية البيضاء
          </button>
        </div>
      )}

      {/* Frame & Position (works for BOTH library & upload) */}
      {logoSource !== 'none' && (
        <div
          style={{
            background: 'var(--bg-input-deep)',
            border: '1px solid var(--border-color)',
            borderRadius: '10px',
            padding: '10px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: '9px',
          }}
        >
          <div>
            <div style={{ fontSize: '10.5px', fontWeight: 800, color: 'var(--text-muted)', marginBottom: '5px' }}>
              إطار الشعار:
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '5px' }}>
              {(
                [
                  ['auto', 'تلقائي حسب القالب'],
                  ['none', 'بدون إطار (حر)'],
                  ['white_badge', 'بطاقة بيضاء'],
                  ['frosted', 'زجاجي ناعم'],
                  ['circle', 'ميدالية دائرية'],
                  ['shield', 'درع رسمي'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  style={segBtn(logoFrame === id)}
                  onClick={() => onChange({ logoFrame: id })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: '10px' }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', fontWeight: 700, marginBottom: '3px' }}>
                <span>مقاس الشعار:</span>
                <span>{logoWidthMm ?? 17} mm</span>
              </div>
              <input
                type="range"
                min={8}
                max={42}
                value={logoWidthMm ?? 17}
                onChange={(e) => onChange({ logoWidthMm: Number(e.target.value) })}
                style={{ width: '100%' }}
              />
            </div>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', fontWeight: 700, marginBottom: '3px' }}>
                <span>إزاحة أفقية (X):</span>
                <span dir="ltr">{logoOffsetXMm ?? 0} mm</span>
              </div>
              <input
                type="range"
                min={-25}
                max={25}
                value={logoOffsetXMm ?? 0}
                onChange={(e) => onChange({ logoOffsetXMm: Number(e.target.value) })}
                style={{ width: '100%' }}
              />
            </div>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', fontWeight: 700, marginBottom: '3px' }}>
                <span>إزاحة عمودية (Y):</span>
                <span dir="ltr">{logoOffsetYMm ?? 0} mm</span>
              </div>
              <input
                type="range"
                min={-25}
                max={25}
                value={logoOffsetYMm ?? 0}
                onChange={(e) => onChange({ logoOffsetYMm: Number(e.target.value) })}
                style={{ width: '100%' }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <div style={{ display: 'flex', gap: '5px', alignItems: 'center' }}>
              <span style={{ fontSize: '10px', fontWeight: 800, color: 'var(--text-muted)' }}>موضع الشعار:</span>
              {(
                [
                  [null, 'تلقائي'],
                  ['right', 'يمين'],
                  ['center', 'وسط'],
                  ['left', 'يسار'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={String(val)}
                  type="button"
                  style={segBtn(logoAlign === val)}
                  onClick={() => onChange({ logoAlign: val })}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => onChange({ logoWidthMm: 17, logoAlign: null, logoOffsetXMm: 0, logoOffsetYMm: 0 })}
              style={{
                padding: '4px 9px',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                background: 'var(--bg-card)',
                color: 'var(--text-muted)',
                fontSize: '10px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              ↺ إعادة ضبط الموضع
            </button>
          </div>
        </div>
      )}

      {/* Scientific Header Motif (works across ALL 12 architectural designs!) */}
      <div
        style={{
          background: 'var(--bg-input-deep)',
          border: '1px solid var(--border-color)',
          borderRadius: '10px',
          padding: '10px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: '11px', fontWeight: 800, color: 'var(--text-main)' }}>
            🧬 الزخرفة العلمية المائية في الترويسة (تعمل مع التصاميم المعمارية الـ 12):
          </span>
          <span style={{ fontSize: '10px', fontWeight: 800, color: 'var(--accent-cyan)' }}>
            شفافية {motifOpacity}%
          </span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '5px' }}>
          {(
            [
              ['dna', 'حلزون DNA مائي'],
              ['hex', 'شبكة سداسية'],
              ['ecg', 'موجة نبض ECG'],
              ['rings', 'مدارات هندسية'],
              ['dots', 'مصفوفة نقاط'],
              ['none', 'بدون زخرفة'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              style={segBtn(headerMotif === id)}
              onClick={() => onChange({ headerMotif: id })}
            >
              {label}
            </button>
          ))}
        </div>
        {headerMotif !== 'none' && (
          <input
            type="range"
            min={6}
            max={55}
            value={motifOpacity}
            onChange={(e) => onChange({ motifOpacity: Number(e.target.value) })}
            style={{ width: '100%' }}
          />
        )}
      </div>
    </div>
  );
}
