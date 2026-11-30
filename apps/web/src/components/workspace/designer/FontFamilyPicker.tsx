'use client';

import React, { useMemo, useState } from 'react';
import {
  REPORT_FONT_OPTIONS,
  buildAllReportFontFacesCss,
  type ReportFontOption,
} from '@lab/domain';

interface FontFamilyPickerProps {
  fontFamily: string;
  headerFontFamily: string;
  onChangeFontFamily: (fontId: string) => void;
  onChangeHeaderFontFamily: (fontId: string) => void;
}

const CATEGORY_TABS: Array<{ id: 'all' | ReportFontOption['category']; label: string }> = [
  { id: 'all', label: 'الكل (14)' },
  { id: 'modern', label: 'عصري وهندسي' },
  { id: 'clinical', label: 'سريري وواضح' },
  { id: 'editorial', label: 'مطبعي وترويسات' },
  { id: 'classic', label: 'نسخ وكلاسيكي' },
];

export default function FontFamilyPicker({
  fontFamily,
  headerFontFamily,
  onChangeFontFamily,
  onChangeHeaderFontFamily,
}: FontFamilyPickerProps) {
  const [cat, setCat] = useState<'all' | ReportFontOption['category']>('all');

  const allFacesCss = useMemo(() => buildAllReportFontFacesCss('/fonts'), []);
  const filteredFonts = useMemo(
    () => (cat === 'all' ? REPORT_FONT_OPTIONS : REPORT_FONT_OPTIONS.filter((f) => f.category === cat)),
    [cat]
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <style dangerouslySetInnerHTML={{ __html: allFacesCss }} />

      {/* Category Filter */}
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
        {CATEGORY_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setCat(t.id)}
            style={{
              padding: '4px 10px',
              borderRadius: '999px',
              border: cat === t.id ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
              background: cat === t.id ? 'rgba(6, 182, 212, 0.16)' : 'var(--bg-input)',
              color: cat === t.id ? 'var(--accent-cyan)' : 'var(--text-muted)',
              fontSize: '10.5px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Main Report Font Grid (14 offline local fonts with live preview) */}
      <div>
        <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--text-main)', marginBottom: '6px' }}>
          1. خط التقرير وجدول النتائج الرئيسي (14 خطاً محلياً أوفلاين):
        </div>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))',
            gap: '7px',
          }}
        >
          {filteredFonts.map((f) => {
            const active = fontFamily === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => onChangeFontFamily(f.id)}
                style={{
                  padding: '9px 10px',
                  borderRadius: '9px',
                  border: active ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                  background: active ? 'rgba(6, 182, 212, 0.13)' : 'var(--bg-card)',
                  color: 'var(--text-main)',
                  cursor: 'pointer',
                  textAlign: 'right',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '3px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '4px' }}>
                  <span style={{ fontFamily: f.cssFamily, fontSize: '13.5px', fontWeight: 800, color: active ? 'var(--accent-cyan)' : 'var(--text-main)' }}>
                    {f.labelAr}
                  </span>
                  <span style={{ fontSize: '9px', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                    {f.labelEn}
                  </span>
                </div>
                <div style={{ fontFamily: f.cssFamily, fontSize: '11.5px', color: 'var(--text-main)', opacity: 0.9 }}>
                  مختبر التحليلات • HbA1c 5.6%
                </div>
                <div style={{ fontSize: '9.3px', color: 'var(--text-muted)', lineHeight: 1.35 }}>
                  {f.descriptionAr}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Independent Header Brand Font Picker */}
      <div
        style={{
          background: 'var(--bg-input-deep)',
          border: '1px solid var(--border-color)',
          borderRadius: '10px',
          padding: '10px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: '7px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <div>
            <div style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-main)' }}>
              2. خط مستقل لاسم المختبر في الترويسة (اختياري):
            </div>
            <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
              يمكنك تمييز اسم المختبر بخط فخم (مثل أميري أو نوتو كوفي أو الإسكندرية) مع إبقاء الجدول بخط سريري واضح.
            </div>
          </div>
          <select
            value={headerFontFamily || 'SAME'}
            onChange={(e) => onChangeHeaderFontFamily(e.target.value)}
            className="input-control"
            style={{ minWidth: '215px', height: '34px', fontSize: '11.5px', fontWeight: 700 }}
          >
            <option value="SAME">نفس خط التقرير الرئيسي ({fontFamily})</option>
            {REPORT_FONT_OPTIONS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.labelAr} ({f.labelEn})
              </option>
            ))}
          </select>
        </div>
        {headerFontFamily && headerFontFamily !== 'SAME' && (
          <div
            style={{
              padding: '6px 10px',
              borderRadius: '7px',
              background: 'var(--bg-card)',
              border: '1px dashed var(--accent-cyan)',
              fontFamily: REPORT_FONT_OPTIONS.find((x) => x.id === headerFontFamily)?.cssFamily,
              fontSize: '15px',
              fontWeight: 800,
              color: 'var(--accent-cyan)',
              textAlign: 'center',
            }}
          >
            معاينة خط اسم المختبر: مختبر التحليلات المرضية التخصصي
          </div>
        )}
      </div>
    </div>
  );
}
