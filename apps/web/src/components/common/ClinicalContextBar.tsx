'use client';

import React, { useMemo } from 'react';
import { Calendar, Clock, HeartPulse, Sparkles, X } from 'lucide-react';
import {
  detectRelevantClinicalContextNeeds,
  formatClinicalContextForReport,
  parseSampleClinicalContext,
  suggestMenstrualPhaseFromCycleDay,
  suggestTrimesterFromGestationalWeeks,
  type AnticoagulantTherapyCode,
  type MenstrualPhaseCode,
  type PostureCode,
  type PregnancyStatusCode,
  type SampleClinicalContext,
  type SamplingTimeCode,
  type SmokingStatusCode,
} from '@lab-manager/domain';
import { toEnglishDigits } from '../../lib/formatters';

export interface ClinicalContextBarProps {
  tests: Array<{
    code?: string | null;
    name?: string | null;
    refRangeText?: string | null;
    referenceRanges?: any[] | null;
  }>;
  patient?: {
    gender?: string | null;
    age?: number | string | null;
    ageYears?: number | string | null;
    ageMonths?: number | string | null;
    ageDays?: number | string | null;
    birthDate?: string | Date | null;
    targetDate?: string | Date | null;
  } | null;
  value?: SampleClinicalContext | string | null;
  onChange: (next: SampleClinicalContext | null) => void;
  disabled?: boolean;
  compact?: boolean;
}

export default function ClinicalContextBar({
  tests,
  patient,
  value,
  onChange,
  disabled = false,
  compact = false,
}: ClinicalContextBarProps) {
  const needs = useMemo(
    () => detectRelevantClinicalContextNeeds(tests, patient),
    [tests, patient]
  );

  const ctx = useMemo(() => parseSampleClinicalContext(value) || {}, [value]);
  const summaryEn = useMemo(() => formatClinicalContextForReport(ctx), [ctx]);

  if (!needs.hasAny) return null;

  const updateCtx = (patch: Partial<SampleClinicalContext>) => {
    if (disabled) return;
    const merged: SampleClinicalContext = { ...ctx, ...patch };
    const cleaned = parseSampleClinicalContext(merged);
    onChange(cleaned);
  };

  const pillStyle = (active: boolean, activeColor = '#0d9488'): React.CSSProperties => ({
    padding: compact ? '2px 8px' : '3px 9px',
    borderRadius: '6px',
    fontSize: compact ? '11px' : '11.5px',
    fontWeight: active ? 800 : 600,
    cursor: disabled ? 'not-allowed' : 'pointer',
    border: active ? `1.5px solid ${activeColor}` : '1px solid var(--border-color, #cbd5e1)',
    background: active ? activeColor : 'var(--bg-card, #ffffff)',
    color: active ? '#ffffff' : 'var(--text-main, #0f172a)',
    whiteSpace: 'nowrap',
    opacity: disabled ? 0.65 : 1,
    transition: 'all 0.12s ease',
  });

  const isPregnant = Boolean(ctx.pregnancyStatus && ctx.pregnancyStatus !== 'NON_PREGNANT');

  return (
    <div
      dir="rtl"
      data-testid="clinical-context-bar"
      style={{
        background: 'rgba(13, 148, 136, 0.06)',
        border: '1.5px solid rgba(13, 148, 136, 0.28)',
        borderRadius: '10px',
        padding: compact ? '7px 10px' : '9px 12px',
        marginBottom: '8px',
        display: 'flex',
        flexDirection: 'column',
        gap: '7px',
      }}
    >
      {/* Header Row */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '6px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          <Sparkles size={14} color="#0d9488" />
          <span style={{ fontSize: '12px', fontWeight: 900, color: 'var(--text-main, #0f172a)' }}>
            السياق السريري للزيارة (لتحديد النورملات والتأشير بدقة)
          </span>
          {needs.affectedTestCodes.length > 0 && (
            <span
              dir="ltr"
              style={{
                fontSize: '10.5px',
                fontWeight: 700,
                padding: '1px 6px',
                borderRadius: '999px',
                background: 'rgba(13, 148, 136, 0.14)',
                color: '#0f766e',
              }}
            >
              {needs.affectedTestCodes.slice(0, 6).join(', ')}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {summaryEn && (
            <span
              dir="ltr"
              style={{
                fontSize: '11px',
                fontWeight: 800,
                padding: '2px 8px',
                borderRadius: '6px',
                background: 'rgba(2, 132, 199, 0.12)',
                color: '#0369a1',
              }}
            >
              {summaryEn}
            </span>
          )}
          {summaryEn && !disabled && (
            <button
              type="button"
              onClick={() => onChange(null)}
              title="مسح السياق السريري والعودة إلى غير محدد"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '3px',
                padding: '2px 7px',
                borderRadius: '6px',
                border: '1px solid rgba(239, 68, 68, 0.35)',
                background: 'rgba(239, 68, 68, 0.08)',
                color: '#dc2626',
                fontSize: '10.5px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <X size={12} /> مسح
            </button>
          )}
        </div>
      </div>

      {/* Controls Rows */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
        {/* 1. Menstrual Cycle Phase + Optional Cycle Day */}
        {needs.needsMenstrualPhase && !isPregnant && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '11.5px',
                fontWeight: 800,
                color: 'var(--text-muted, #475569)',
              }}
            >
              <Calendar size={13} color="#0d9488" />
              طور الدورة:
            </span>
            {(
              [
                { code: null, label: 'غير محدد' },
                { code: 'FOLLICULAR' as MenstrualPhaseCode, label: 'Follicular (جريبي)' },
                { code: 'MIDCYCLE' as MenstrualPhaseCode, label: 'Midcycle (إباضة)' },
                { code: 'LUTEAL' as MenstrualPhaseCode, label: 'Luteal (أصفري)' },
                { code: 'POSTMENOPAUSAL' as MenstrualPhaseCode, label: 'Postmenopausal' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.code || 'NONE'}
                type="button"
                disabled={disabled}
                onClick={() =>
                  updateCtx({
                    menstrualPhase: opt.code,
                    ...(opt.code === 'POSTMENOPAUSAL' || opt.code === null ? { cycleDay: null } : {}),
                  })
                }
                style={pillStyle((ctx.menstrualPhase ?? null) === opt.code, opt.code ? '#0d9488' : '#475569')}
              >
                {opt.label}
              </button>
            ))}

            {/* Optional Cycle Day Helper (Suggests Phase Without Locking) */}
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', marginRight: '4px' }}>
              <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted, #64748b)' }}>
                يوم الدورة:
              </span>
              <input
                type="number"
                lang="en"
                min={1}
                max={60}
                disabled={disabled}
                value={ctx.cycleDay != null ? String(ctx.cycleDay) : ''}
                onChange={(e) => {
                  const raw = toEnglishDigits(e.target.value).trim();
                  if (!raw) {
                    updateCtx({ cycleDay: null });
                    return;
                  }
                  const num = parseInt(raw, 10);
                  if (!Number.isFinite(num) || num < 1 || num > 60) return;
                  const suggested = suggestMenstrualPhaseFromCycleDay(num);
                  updateCtx({
                    cycleDay: num,
                    ...(suggested ? { menstrualPhase: suggested } : {}),
                  });
                }}
                placeholder="مثال: 3"
                className="input-control"
                style={{
                  width: '62px',
                  height: '26px',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  textAlign: 'center',
                  padding: '2px 4px',
                }}
              />
            </div>
          </div>
        )}

        {/* 2. Pregnancy Status + Optional Weeks */}
        {needs.needsPregnancy && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '11.5px',
                fontWeight: 800,
                color: 'var(--text-muted, #475569)',
              }}
            >
              <HeartPulse size={13} color="#db2777" />
              الحمل:
            </span>
            {(
              [
                { code: null, label: 'غير حامل' },
                { code: 'TRIMESTER_1' as PregnancyStatusCode, label: 'حامل T1' },
                { code: 'TRIMESTER_2' as PregnancyStatusCode, label: 'حامل T2' },
                { code: 'TRIMESTER_3' as PregnancyStatusCode, label: 'حامل T3' },
              ] as const
            ).map((opt) => {
              const isSelected =
                opt.code === null
                  ? !ctx.pregnancyStatus || ctx.pregnancyStatus === 'NON_PREGNANT'
                  : ctx.pregnancyStatus === opt.code;
              return (
                <button
                  key={opt.code || 'NON_PREG'}
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    updateCtx({
                      pregnancyStatus: opt.code,
                      ...(opt.code === null
                        ? { gestationalWeeks: null }
                        : { menstrualPhase: null, cycleDay: null }),
                    })
                  }
                  style={pillStyle(isSelected, opt.code ? '#db2777' : '#475569')}
                >
                  {opt.label}
                </button>
              );
            })}

            {isPregnant && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted, #64748b)' }}>
                  الأسبوع:
                </span>
                <input
                  type="number"
                  lang="en"
                  min={1}
                  max={42}
                  disabled={disabled}
                  value={ctx.gestationalWeeks != null ? String(ctx.gestationalWeeks) : ''}
                  onChange={(e) => {
                    const raw = toEnglishDigits(e.target.value).trim();
                    if (!raw) {
                      updateCtx({ gestationalWeeks: null });
                      return;
                    }
                    const wk = parseInt(raw, 10);
                    if (!Number.isFinite(wk) || wk < 1 || wk > 42) return;
                    const tri = suggestTrimesterFromGestationalWeeks(wk);
                    updateCtx({
                      gestationalWeeks: wk,
                      ...(tri ? { pregnancyStatus: tri } : {}),
                    });
                  }}
                  placeholder="wk"
                  className="input-control"
                  style={{
                    width: '54px',
                    height: '26px',
                    fontSize: '11.5px',
                    fontWeight: 800,
                    textAlign: 'center',
                    padding: '2px 4px',
                  }}
                />
              </div>
            )}
          </div>
        )}

        {/* 3. Circadian Sampling Time (AM / PM) */}
        {needs.needsSamplingTime && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '11.5px',
                fontWeight: 800,
                color: 'var(--text-muted, #475569)',
              }}
            >
              <Clock size={13} color="#d97706" />
              وقت السحب:
            </span>
            {(
              [
                { code: null, label: 'غير محدد' },
                { code: 'AM' as SamplingTimeCode, label: 'صباحي (AM)' },
                { code: 'PM' as SamplingTimeCode, label: 'مسائي (PM)' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.code || 'TIME_NONE'}
                type="button"
                disabled={disabled}
                onClick={() => updateCtx({ samplingTime: opt.code })}
                style={pillStyle((ctx.samplingTime ?? null) === opt.code, opt.code ? '#d97706' : '#475569')}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}

        {/* 4. Smoking Status (CEA) */}
        {needs.needsSmokingStatus && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-muted, #475569)' }}>
              التدخين (CEA):
            </span>
            {(
              [
                { code: null, label: 'غير محدد' },
                { code: 'NON_SMOKER' as SmokingStatusCode, label: 'غير مدخن' },
                { code: 'SMOKER' as SmokingStatusCode, label: 'مدخن' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.code || 'SMOKE_NONE'}
                type="button"
                disabled={disabled}
                onClick={() => updateCtx({ smokingStatus: opt.code })}
                style={pillStyle((ctx.smokingStatus ?? null) === opt.code, opt.code ? '#6366f1' : '#475569')}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}

        {/* 5. Anticoagulant Therapy (INR / PT-INR) */}
        {needs.needsAnticoagulant && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-muted, #475569)' }}>
              مضاد التخثر (INR):
            </span>
            {(
              [
                { code: null, label: 'عادي (0.8–1.2)' },
                { code: 'WARFARIN_STANDARD' as AnticoagulantTherapyCode, label: 'وارفارين (2.0–3.0)' },
                { code: 'MECHANICAL_VALVE' as AnticoagulantTherapyCode, label: 'صمام صناعي (2.5–3.5)' },
              ] as const
            ).map((opt) => {
              const isSelected =
                opt.code === null
                  ? !ctx.anticoagulantTherapy || ctx.anticoagulantTherapy === 'NONE'
                  : ctx.anticoagulantTherapy === opt.code;
              return (
                <button
                  key={opt.code || 'COAG_NONE'}
                  type="button"
                  disabled={disabled}
                  onClick={() => updateCtx({ anticoagulantTherapy: opt.code })}
                  style={pillStyle(isSelected, opt.code ? '#4f46e5' : '#475569')}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        )}

        {/* 6. Posture (Aldosterone / Renin) */}
        {needs.needsPosture && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--text-muted, #475569)' }}>
              الوضعية:
            </span>
            {(
              [
                { code: null, label: 'غير محدد' },
                { code: 'UPRIGHT' as PostureCode, label: 'واقف (Upright)' },
                { code: 'SUPINE' as PostureCode, label: 'مستلقٍ (Supine)' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.code || 'POSTURE_NONE'}
                type="button"
                disabled={disabled}
                onClick={() => updateCtx({ posture: opt.code })}
                style={pillStyle((ctx.posture ?? null) === opt.code, opt.code ? '#0284c7' : '#475569')}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
