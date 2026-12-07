'use client';

import React, { useEffect, useState } from 'react';
import {
  Settings2,
  X,
  Check,
  RotateCcw,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Globe,
} from 'lucide-react';
import { useLab } from '../LabContext';
import { useToast } from '../Toast';
import { toEnglishDigits } from '../../lib/formatters';
import {
  DEFAULT_AMH_BRACKETS,
  DEFAULT_AMH_GENERAL_RANGE,
  DEFAULT_BHCG_BRACKETS,
  DEFAULT_COAG_RANGE_ITEMS,
  DEFAULT_GUE_RANGE_ITEMS,
  DEFAULT_HVS_RANGE_ITEMS,
  DEFAULT_OGTT_RANGE_ITEMS,
  DEFAULT_SFA_RANGES,
  hasSpecializedRangeCustomization,
  resetSpecializedFormRanges,
  resolveAmhEffectiveRanges,
  resolveBhcgEffectiveRanges,
  resolveCoagEffectiveRanges,
  resolveGueEffectiveRanges,
  resolveHvsEffectiveRanges,
  resolveOgttEffectiveRanges,
  resolveSfaEffectiveRanges,
  saveSpecializedFormRanges,
  type AmhRangeBracket,
  type AmhRangesConfig,
  type BhcgRangeBracket,
  type CoagRangesConfig,
  type GueRangesConfig,
  type HvsRangesConfig,
  type OgttRangesConfig,
  type ResolvedSfaRanges,
  type SpecializedFormRangeKey,
} from '../../lib/specializedFormRanges';

export interface SpecializedRangeTriggerButtonProps {
  formKey: SpecializedFormRangeKey;
  onClick: () => void;
  variant?: 'amber' | 'darkHeader';
  label?: string;
}

/**
 * Unified CBC-style trigger button placed in specialized form headers/toolbars.
 */
export function SpecializedRangeTriggerButton({
  formKey,
  onClick,
  variant = 'amber',
  label = 'تخصيص النورملات',
}: SpecializedRangeTriggerButtonProps) {
  const { labProfile } = useLab();
  const isCustom = hasSpecializedRangeCustomization(labProfile, formKey);

  if (variant === 'darkHeader') {
    return (
      <button
        type="button"
        onClick={onClick}
        title="تعديل النورملات والمديات المرجعية لهذه الفورمة وحفظها دائماً (مطابقة للطباعة)"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          padding: '7px 12px',
          borderRadius: '8px',
          background: isCustom ? 'rgba(251, 191, 36, 0.28)' : 'rgba(254, 243, 199, 0.18)',
          border: isCustom ? '1px solid rgba(251, 191, 36, 0.85)' : '1px solid rgba(254, 243, 199, 0.45)',
          color: '#fef3c7',
          fontSize: '12px',
          fontWeight: 800,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        }}
      >
        <Settings2 size={14} />
        <span>{label}</span>
        {isCustom && (
          <span
            style={{
              width: '7px',
              height: '7px',
              borderRadius: '50%',
              background: '#fbbf24',
              display: 'inline-block',
            }}
          />
        )}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      title="تعديل النورملات والمديات المرجعية لهذه الفورمة وحفظها دائماً (مطابقة للطباعة)"
      style={{
        fontSize: '11.5px',
        padding: '5px 10px',
        borderRadius: '7px',
        fontWeight: 800,
        cursor: 'pointer',
        border: '1px solid #d97706',
        background: '#fef3c7',
        color: '#92400e',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px',
        whiteSpace: 'nowrap',
      }}
    >
      <Settings2 size={13} />
      <span>{label}</span>
      {isCustom && (
        <span
          style={{
            fontSize: '9.5px',
            background: '#d97706',
            color: '#ffffff',
            padding: '0 5px',
            borderRadius: '999px',
            fontWeight: 800,
          }}
        >
          مخصص
        </span>
      )}
    </button>
  );
}

const FORM_TITLES: Record<SpecializedFormRangeKey, { ar: string; en: string }> = {
  amh: {
    ar: 'تخصيص نورملات هرمون مخزون المبيض (AMH)',
    en: 'AMH Reference Brackets Calibration',
  },
  bhcg: {
    ar: 'تخصيص نورملات فحص الحمل الرقمي (Total β-HCG)',
    en: 'Total β-HCG Gestational Reference Calibration',
  },
  gue: {
    ar: 'تخصيص نورملات فحص الإدرار العام (G.U.E)',
    en: 'G.U.E Reference Intervals Calibration',
  },
  sfa: {
    ar: 'تخصيص نورملات تحليل السائل المنوي (S.F.A)',
    en: 'S.F.A (WHO) Reference Cutoffs Calibration',
  },
  coag: {
    ar: 'تخصيص نورملات ملف التخثر الشامل (Coagulation Profile)',
    en: 'Coagulation Profile Reference Calibration',
  },
  ogtt: {
    ar: 'تخصيص حدود منحنى تحمل السكر (OGTT Curve)',
    en: 'OGTT Diagnostic Cut-offs Calibration',
  },
  hvs: {
    ar: 'تخصيص المديات المثالية للمسحة المهبلية (H.V.Swab)',
    en: 'H.V.Swab Ideal Ranges Calibration',
  },
};

function parseNumInput(raw: string): number | null {
  const clean = toEnglishDigits(raw).replace(/,/g, '').trim();
  if (!clean) return null;
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
}

function autoRangeTextFromBounds(low: number | null, high: number | null): string {
  if (low !== null && high !== null) return `${low} - ${high}`;
  if (high !== null) return `< ${high}`;
  if (low !== null) return `> ${low}`;
  return '';
}

interface AmhDraftRow {
  id: string;
  label: string;
  minAge: string;
  maxAge: string;
  low: string;
  high: string;
  rangeText: string;
}

interface BhcgDraftRow {
  id: string;
  week: string;
  rangeText: string;
  phase: string;
  min: string;
  max: string;
  kind: 'NON_PREG' | 'BORDERLINE' | 'PREGNANT';
}

export interface SpecializedRangeCustomizerModalProps {
  isOpen: boolean;
  formKey: SpecializedFormRangeKey;
  onClose: () => void;
  /** Optional current AMH unit for nicer default display when opening AMH customizer */
  activeAmhUnit?: 'ng/mL' | 'pmol/L';
}

export default function SpecializedRangeCustomizerModal({
  isOpen,
  formKey,
  onClose,
  activeAmhUnit = 'ng/mL',
}: SpecializedRangeCustomizerModalProps) {
  const { labProfile, applyServerSettingsSnapshot } = useLab();
  const toast = useToast();
  const [saving, setSaving] = useState(false);

  // AMH Draft State
  const [amhMode, setAmhMode] = useState<'BRACKETS' | 'GENERAL'>('BRACKETS');
  const [amhUnit, setAmhUnit] = useState<'ng/mL' | 'pmol/L'>('ng/mL');
  const [amhGeneralLabel, setAmhGeneralLabel] = useState(DEFAULT_AMH_GENERAL_RANGE.label);
  const [amhGeneralLow, setAmhGeneralLow] = useState(String(DEFAULT_AMH_GENERAL_RANGE.low ?? ''));
  const [amhGeneralHigh, setAmhGeneralHigh] = useState(String(DEFAULT_AMH_GENERAL_RANGE.high ?? ''));
  const [amhGeneralText, setAmhGeneralText] = useState(DEFAULT_AMH_GENERAL_RANGE.rangeText);
  const [amhRows, setAmhRows] = useState<AmhDraftRow[]>([]);

  // BHCG Draft State
  const [bhcgRows, setBhcgRows] = useState<BhcgDraftRow[]>([]);

  // GUE Draft State
  const [gueDraft, setGueDraft] = useState<
    Record<string, { normalRange: string; low: string; high: string; maxCount: string }>
  >({});

  // SFA Draft State
  const [sfaDraft, setSfaDraft] = useState<Record<keyof ResolvedSfaRanges, string>>({
    abstinenceText: DEFAULT_SFA_RANGES.abstinenceText,
    volumeMin: String(DEFAULT_SFA_RANGES.volumeMin),
    liquefactionMax: String(DEFAULT_SFA_RANGES.liquefactionMax),
    phMin: String(DEFAULT_SFA_RANGES.phMin),
    concentrationMin: String(DEFAULT_SFA_RANGES.concentrationMin),
    totalCountMin: String(DEFAULT_SFA_RANGES.totalCountMin),
    pusMax: String(DEFAULT_SFA_RANGES.pusMax),
    rbcMax: String(DEFAULT_SFA_RANGES.rbcMax),
    vitalityMin: String(DEFAULT_SFA_RANGES.vitalityMin),
    progressiveABMin: String(DEFAULT_SFA_RANGES.progressiveABMin),
    totalMotilityMin: String(DEFAULT_SFA_RANGES.totalMotilityMin),
    normalMorphologyMin: String(DEFAULT_SFA_RANGES.normalMorphologyMin),
  });

  // COAG Draft State
  const [coagDraft, setCoagDraft] = useState<
    Record<string, { unit: string; ref: string; low: string; high: string }>
  >({});

  // OGTT Draft State
  const [ogttDraft, setOgttDraft] = useState<
    Record<string, { lowCutoff: string; highCutoff: string; refText: string }>
  >({});

  // HVS Draft State
  const [hvsDraft, setHvsDraft] = useState<Record<string, string>>({});

  // Hydrate drafts whenever modal opens
  useEffect(() => {
    if (!isOpen) return;

    if (formKey === 'amh') {
      const cfg = labProfile?.specializedFormRanges?.amh;
      const effUnit: 'ng/mL' | 'pmol/L' = cfg?.unit || activeAmhUnit || 'ng/mL';
      setAmhUnit(effUnit);
      setAmhMode(cfg?.mode === 'GENERAL' ? 'GENERAL' : 'BRACKETS');
      const gen = cfg?.generalRange || DEFAULT_AMH_GENERAL_RANGE;
      setAmhGeneralLabel(gen.label || DEFAULT_AMH_GENERAL_RANGE.label);
      setAmhGeneralLow(gen.low !== null && gen.low !== undefined ? String(gen.low) : '');
      setAmhGeneralHigh(gen.high !== null && gen.high !== undefined ? String(gen.high) : '');
      setAmhGeneralText(gen.rangeText || DEFAULT_AMH_GENERAL_RANGE.rangeText);

      const resolved = resolveAmhEffectiveRanges(labProfile, undefined, effUnit === 'pmol/L');
      const sourceBrackets =
        cfg?.brackets && cfg.brackets.length > 0
          ? cfg.brackets
          : resolved.mode === 'BRACKETS' && resolved.brackets.length > 0
            ? resolved.brackets
            : DEFAULT_AMH_BRACKETS;
      setAmhRows(
        sourceBrackets.map((b, idx) => ({
          id: b.id || `amh_r_${idx}`,
          label: b.label,
          minAge: b.minAge !== null && b.minAge !== undefined ? String(b.minAge) : '',
          maxAge: b.maxAge !== null && b.maxAge !== undefined ? String(b.maxAge) : '',
          low: b.low !== null && b.low !== undefined ? String(b.low) : '',
          high: b.high !== null && b.high !== undefined ? String(b.high) : '',
          rangeText: b.rangeText || '',
        }))
      );
    } else if (formKey === 'bhcg') {
      const resolved = resolveBhcgEffectiveRanges(labProfile);
      setBhcgRows(
        resolved.brackets.map((b, idx) => ({
          id: b.id || `bhcg_r_${idx}`,
          week: b.week,
          rangeText: b.rangeText,
          phase: b.phase || '',
          min: b.min !== null && b.min !== undefined ? String(b.min) : '',
          max: b.max !== null && b.max !== undefined ? String(b.max) : '',
          kind: b.isBorderline ? 'BORDERLINE' : b.isPregnant === false ? 'NON_PREG' : 'PREGNANT',
        }))
      );
    } else if (formKey === 'gue') {
      const resolved = resolveGueEffectiveRanges(labProfile);
      const next: Record<string, { normalRange: string; low: string; high: string; maxCount: string }> = {};
      for (const item of DEFAULT_GUE_RANGE_ITEMS) {
        const cur = resolved[item.key] || item;
        next[item.key] = {
          normalRange: cur.normalRange,
          low: cur.low !== null && cur.low !== undefined ? String(cur.low) : '',
          high: cur.high !== null && cur.high !== undefined ? String(cur.high) : '',
          maxCount: cur.maxCount !== null && cur.maxCount !== undefined ? String(cur.maxCount) : '',
        };
      }
      setGueDraft(next);
    } else if (formKey === 'sfa') {
      const resolved = resolveSfaEffectiveRanges(labProfile);
      setSfaDraft({
        abstinenceText: resolved.abstinenceText,
        volumeMin: String(resolved.volumeMin),
        liquefactionMax: String(resolved.liquefactionMax),
        phMin: String(resolved.phMin),
        concentrationMin: String(resolved.concentrationMin),
        totalCountMin: String(resolved.totalCountMin),
        pusMax: String(resolved.pusMax),
        rbcMax: String(resolved.rbcMax),
        vitalityMin: String(resolved.vitalityMin),
        progressiveABMin: String(resolved.progressiveABMin),
        totalMotilityMin: String(resolved.totalMotilityMin),
        normalMorphologyMin: String(resolved.normalMorphologyMin),
      });
    } else if (formKey === 'coag') {
      const customCoag = labProfile?.specializedFormRanges?.coag || {};
      const resolved = resolveCoagEffectiveRanges(labProfile);
      const next: Record<string, { unit: string; ref: string; low: string; high: string }> = {};
      for (const item of DEFAULT_COAG_RANGE_ITEMS) {
        const cur = resolved.find((r) => r.key === item.key) || item;
        const rawCustomRef = customCoag[item.key]?.ref;
        next[item.key] = {
          unit: cur.unit,
          ref: rawCustomRef || item.ref,
          low: cur.low !== null && cur.low !== undefined ? String(cur.low) : '',
          high: cur.high !== null && cur.high !== undefined ? String(cur.high) : '',
        };
      }
      setCoagDraft(next);
    } else if (formKey === 'ogtt') {
      const resolved = resolveOgttEffectiveRanges(labProfile);
      const next: Record<string, { lowCutoff: string; highCutoff: string; refText: string }> = {};
      for (const item of resolved) {
        next[item.key] = {
          lowCutoff: String(item.lowCutoff),
          highCutoff: String(item.highCutoff),
          refText: item.refText,
        };
      }
      setOgttDraft(next);
    } else if (formKey === 'hvs') {
      const resolved = resolveHvsEffectiveRanges(labProfile);
      setHvsDraft({ ...resolved });
    }
  }, [isOpen, formKey, labProfile, activeAmhUnit]);

  if (!isOpen) return null;

  const titleMeta = FORM_TITLES[formKey];

  const handleSave = async () => {
    setSaving(true);
    try {
      let payload: any = null;

      if (formKey === 'amh') {
        const genLow = parseNumInput(amhGeneralLow);
        const genHigh = parseNumInput(amhGeneralHigh);
        const brackets: AmhRangeBracket[] = amhRows
          .map((r, idx) => {
            const low = parseNumInput(r.low);
            const high = parseNumInput(r.high);
            const label = r.label.trim() || `Bracket ${idx + 1}`;
            const rangeText = r.rangeText.trim() || autoRangeTextFromBounds(low, high) || '-';
            return {
              id: r.id || `amh_custom_${idx}`,
              label,
              minAge: parseNumInput(r.minAge),
              maxAge: parseNumInput(r.maxAge),
              low,
              high,
              rangeText,
            };
          })
          .filter((b) => b.label !== '' || b.rangeText !== '');

        if (amhMode === 'BRACKETS' && brackets.length === 0) {
          toast.warning('يرجى إضافة شريحة واحدة على الأقل قبل الحفظ');
          setSaving(false);
          return;
        }

        const amhPayload: AmhRangesConfig = {
          mode: amhMode,
          unit: amhUnit,
          generalRange: {
            label: amhGeneralLabel.trim() || 'General Reference Range',
            low: genLow,
            high: genHigh,
            rangeText: amhGeneralText.trim() || autoRangeTextFromBounds(genLow, genHigh) || '-',
          },
          brackets: brackets.length > 0 ? brackets : DEFAULT_AMH_BRACKETS,
        };
        payload = amhPayload;
      } else if (formKey === 'bhcg') {
        const brackets: BhcgRangeBracket[] = bhcgRows
          .map((r, idx) => {
            const min = parseNumInput(r.min);
            const max = parseNumInput(r.max);
            return {
              id: r.id || `bhcg_custom_${idx}`,
              week: r.week.trim() || `Bracket ${idx + 1}`,
              rangeText: r.rangeText.trim() || autoRangeTextFromBounds(min, max) || '-',
              phase: r.phase.trim(),
              min,
              max,
              isPregnant: r.kind === 'PREGNANT',
              isBorderline: r.kind === 'BORDERLINE' ? true : undefined,
            };
          })
          .filter((b) => b.week !== '');
        if (brackets.length === 0) {
          toast.warning('يرجى إضافة شريحة واحدة على الأقل قبل الحفظ');
          setSaving(false);
          return;
        }
        payload = { brackets };
      } else if (formKey === 'gue') {
        const guePayload: GueRangesConfig = {};
        for (const item of DEFAULT_GUE_RANGE_ITEMS) {
          const d = gueDraft[item.key];
          if (!d) continue;
          const entry: GueRangesConfig[string] = {
            normalRange: d.normalRange.trim() || item.normalRange,
          };
          if (item.hasNumericBounds) {
            const lo = parseNumInput(d.low);
            const hi = parseNumInput(d.high);
            if (lo !== null) entry.low = lo;
            if (hi !== null) entry.high = hi;
          }
          if (item.hasMaxCount) {
            const mc = parseNumInput(d.maxCount);
            if (mc !== null) entry.maxCount = mc;
          }
          guePayload[item.key] = entry;
        }
        payload = guePayload;
      } else if (formKey === 'sfa') {
        payload = {
          abstinenceText: sfaDraft.abstinenceText.trim() || DEFAULT_SFA_RANGES.abstinenceText,
          volumeMin: parseNumInput(sfaDraft.volumeMin) ?? DEFAULT_SFA_RANGES.volumeMin,
          liquefactionMax: parseNumInput(sfaDraft.liquefactionMax) ?? DEFAULT_SFA_RANGES.liquefactionMax,
          phMin: parseNumInput(sfaDraft.phMin) ?? DEFAULT_SFA_RANGES.phMin,
          concentrationMin: parseNumInput(sfaDraft.concentrationMin) ?? DEFAULT_SFA_RANGES.concentrationMin,
          totalCountMin: parseNumInput(sfaDraft.totalCountMin) ?? DEFAULT_SFA_RANGES.totalCountMin,
          pusMax: parseNumInput(sfaDraft.pusMax) ?? DEFAULT_SFA_RANGES.pusMax,
          rbcMax: parseNumInput(sfaDraft.rbcMax) ?? DEFAULT_SFA_RANGES.rbcMax,
          vitalityMin: parseNumInput(sfaDraft.vitalityMin) ?? DEFAULT_SFA_RANGES.vitalityMin,
          progressiveABMin: parseNumInput(sfaDraft.progressiveABMin) ?? DEFAULT_SFA_RANGES.progressiveABMin,
          totalMotilityMin: parseNumInput(sfaDraft.totalMotilityMin) ?? DEFAULT_SFA_RANGES.totalMotilityMin,
          normalMorphologyMin: parseNumInput(sfaDraft.normalMorphologyMin) ?? DEFAULT_SFA_RANGES.normalMorphologyMin,
        };
      } else if (formKey === 'coag') {
        const coagPayload: CoagRangesConfig = {};
        for (const item of DEFAULT_COAG_RANGE_ITEMS) {
          const d = coagDraft[item.key];
          if (!d) continue;
          const lo = parseNumInput(d.low);
          const hi = parseNumInput(d.high);
          coagPayload[item.key] = {
            unit: d.unit.trim() || item.unit,
            ref: d.ref.trim() || autoRangeTextFromBounds(lo, hi) || item.ref,
            low: lo,
            high: hi,
          };
        }
        payload = coagPayload;
      } else if (formKey === 'ogtt') {
        const ogttPayload: OgttRangesConfig = {};
        for (const item of DEFAULT_OGTT_RANGE_ITEMS) {
          const d = ogttDraft[item.key];
          if (!d) continue;
          ogttPayload[item.key] = {
            lowCutoff: parseNumInput(d.lowCutoff) ?? item.lowCutoff,
            highCutoff: parseNumInput(d.highCutoff) ?? item.highCutoff,
            refText: d.refText.trim() || item.refText,
          };
        }
        payload = ogttPayload;
      } else if (formKey === 'hvs') {
        const hvsPayload: HvsRangesConfig = {};
        for (const item of DEFAULT_HVS_RANGE_ITEMS) {
          hvsPayload[item.key] = (hvsDraft[item.key] || '').trim() || item.idealRange;
        }
        payload = hvsPayload;
      }

      const updatedSettings = await saveSpecializedFormRanges(formKey, payload);
      if (updatedSettings && typeof updatedSettings === 'object') {
        applyServerSettingsSnapshot(updatedSettings);
      }
      toast.success('تم حفظ النورملات المخصصة دائمياً ومزامنتها مع المعاينة والطباعة!', 'تم الحفظ');
      onClose();
    } catch (err: any) {
      toast.error(err?.message || 'تعذر حفظ النورملات — تأكد من الصلاحيات وحاول مجدداً');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    try {
      const updatedSettings = await resetSpecializedFormRanges(formKey);
      if (updatedSettings && typeof updatedSettings === 'object') {
        applyServerSettingsSnapshot(updatedSettings);
      }
      toast.info('تمت استعادة النورملات الافتراضية القياسية بنجاح', 'تمت الاستعادة');
      onClose();
    } catch (err: any) {
      toast.error(err?.message || 'تعذر استعادة الافتراضي');
    } finally {
      setSaving(false);
    }
  };

  const cellInputStyle: React.CSSProperties = {
    width: '100%',
    height: '32px',
    padding: '0 8px',
    fontSize: '12px',
    fontWeight: 700,
    borderRadius: '6px',
    border: '1px solid var(--border-color, #cbd5e1)',
    background: 'var(--bg-input, #ffffff)',
    color: 'var(--text-main, #0f172a)',
    outline: 'none',
    boxSizing: 'border-box',
  };

  const moveItem = <T,>(list: T[], idx: number, dir: -1 | 1): T[] => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= list.length) return list;
    const copy = [...list];
    const [picked] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, picked);
    return copy;
  };

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100050,
        background: 'rgba(15, 23, 42, 0.72)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '940px',
          maxHeight: '90vh',
          background: 'var(--bg-card, #ffffff)',
          color: 'var(--text-main, #0f172a)',
          borderRadius: '14px',
          border: '1px solid var(--border-color, #cbd5e1)',
          boxShadow: '0 25px 50px rgba(0, 0, 0, 0.35)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          textAlign: 'right',
        }}
      >
        {/* Header (Matches CBC Customizer) */}
        <div
          style={{
            padding: '14px 20px',
            borderBottom: '1px solid var(--border-color, #e2e8f0)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            flexShrink: 0,
          }}
        >
          <div>
            <strong
              style={{
                fontSize: '15px',
                color: 'var(--text-main, #0f172a)',
                display: 'flex',
                alignItems: 'center',
                gap: '7px',
              }}
            >
              <Settings2 size={18} color="#d97706" />
              <span>{titleMeta.ar}</span>
            </strong>
            <span style={{ fontSize: '11.5px', color: 'var(--text-muted, #64748b)' }}>
              عدّل النورملات والمديات المرجعية لتطابق كتات وجهاز مختبرك، وستبقى محفوظة دائماً ومزامنة مع المعاينة والطباعة ({titleMeta.en}).
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            style={{
              background: 'transparent',
              border: 'none',
              cursor: 'pointer',
              color: 'var(--text-muted, #64748b)',
              padding: '4px',
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {/* ==================== 1. AMH EDITOR ==================== */}
          {formKey === 'amh' && (
            <>
              {/* Universal General Mode Toggle Card (Identical to CBC GENERAL toggle) */}
              <div
                style={{
                  padding: '12px 16px',
                  borderRadius: '10px',
                  border: amhMode === 'GENERAL' ? '1.5px solid #7c3aed' : '1px solid var(--border-color, #e2e8f0)',
                  background: amhMode === 'GENERAL' ? 'rgba(124, 58, 237, 0.08)' : 'var(--bg-card-subtle, #f8fafc)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '12px',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: 1, minWidth: '240px' }}>
                  <div
                    style={{
                      width: '34px',
                      height: '34px',
                      borderRadius: '9px',
                      background: amhMode === 'GENERAL' ? '#7c3aed' : 'var(--bg-input, #ffffff)',
                      color: amhMode === 'GENERAL' ? '#ffffff' : 'var(--text-muted, #64748b)',
                      border: '1px solid var(--border-color, #cbd5e1)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <Globe size={17} />
                  </div>
                  <div>
                    <strong style={{ fontSize: '13px', color: amhMode === 'GENERAL' ? '#6d28d9' : 'var(--text-main)' }}>
                      تفعيل مدى عام موحّد (إلغاء شرائح الأعمار)
                    </strong>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)' }}>
                      عند التفعيل يُطبع مدى عام واحد لجميع الأعمار، وعند الإيقاف تُطبع الشرائح المخصّصة أدناه (يمكنك حذف أو إضافة أي عدد من الشرائح).
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <select
                    value={amhUnit}
                    onChange={(e) => setAmhUnit(e.target.value as 'ng/mL' | 'pmol/L')}
                    style={{ ...cellInputStyle, width: '96px', direction: 'ltr' }}
                    aria-label="وحدة النورملات"
                  >
                    <option value="ng/mL">ng/mL</option>
                    <option value="pmol/L">pmol/L</option>
                  </select>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={amhMode === 'GENERAL'}
                    onClick={() => setAmhMode((m) => (m === 'GENERAL' ? 'BRACKETS' : 'GENERAL'))}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '8px',
                      border: amhMode === 'GENERAL' ? '1.5px solid #7c3aed' : '1px solid var(--border-color, #cbd5e1)',
                      background: amhMode === 'GENERAL' ? '#7c3aed' : 'var(--bg-input, #ffffff)',
                      color: amhMode === 'GENERAL' ? '#ffffff' : 'var(--text-main)',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {amhMode === 'GENERAL' ? 'المدى العام مفعّل ✓' : 'تفعيل المدى العام'}
                  </button>
                </div>
              </div>

              {amhMode === 'GENERAL' ? (
                <div
                  style={{
                    border: '1px solid var(--border-color, #e2e8f0)',
                    borderRadius: '10px',
                    padding: '14px',
                    display: 'grid',
                    gridTemplateColumns: '1.5fr 0.7fr 0.7fr 1.2fr',
                    gap: '10px',
                    background: 'var(--bg-card-subtle, #f8fafc)',
                  }}
                >
                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, marginBottom: '4px' }}>التسمية (Label)</label>
                    <input
                      dir="ltr"
                      type="text"
                      value={amhGeneralLabel}
                      onChange={(e) => setAmhGeneralLabel(e.target.value)}
                      style={cellInputStyle}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, marginBottom: '4px' }}>أدنى (Low)</label>
                    <input
                      dir="ltr"
                      type="text"
                      value={amhGeneralLow}
                      onChange={(e) => {
                        const v = toEnglishDigits(e.target.value);
                        setAmhGeneralLow(v);
                        const auto = autoRangeTextFromBounds(parseNumInput(v), parseNumInput(amhGeneralHigh));
                        if (auto) setAmhGeneralText(auto);
                      }}
                      style={cellInputStyle}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, marginBottom: '4px' }}>أعلى (High)</label>
                    <input
                      dir="ltr"
                      type="text"
                      value={amhGeneralHigh}
                      onChange={(e) => {
                        const v = toEnglishDigits(e.target.value);
                        setAmhGeneralHigh(v);
                        const auto = autoRangeTextFromBounds(parseNumInput(amhGeneralLow), parseNumInput(v));
                        if (auto) setAmhGeneralText(auto);
                      }}
                      style={cellInputStyle}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, marginBottom: '4px' }}>النص المطبوع (Range)</label>
                    <input
                      dir="ltr"
                      type="text"
                      value={amhGeneralText}
                      onChange={(e) => setAmhGeneralText(toEnglishDigits(e.target.value))}
                      style={cellInputStyle}
                    />
                  </div>
                </div>
              ) : (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)' }}>
                      عدد الشرائح التي ستظهر في المعاينة والطباعة: <strong style={{ color: '#0f766e' }}>{amhRows.length}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setAmhRows((prev) => [
                          ...prev,
                          {
                            id: `amh_custom_${Date.now()}`,
                            label: `Category ${prev.length + 1}`,
                            minAge: '',
                            maxAge: '',
                            low: '',
                            high: '',
                            rangeText: '',
                          },
                        ])
                      }
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        padding: '6px 12px',
                        borderRadius: '8px',
                        background: '#0f766e',
                        color: '#ffffff',
                        border: 'none',
                        fontSize: '12px',
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      <Plus size={14} />
                      <span>إضافة شريحة جديدة</span>
                    </button>
                  </div>

                  <div style={{ border: '1px solid var(--border-color, #e2e8f0)', borderRadius: '10px', overflow: 'hidden' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                      <thead>
                        <tr style={{ background: 'var(--bg-card-subtle, #f1f5f9)', borderBottom: '1px solid var(--border-color, #e2e8f0)' }}>
                          <th style={{ padding: '8px', textAlign: 'right' }}>التسمية في التقرير (Label)</th>
                          <th style={{ padding: '8px', textAlign: 'center', width: '74px' }}>من عمر</th>
                          <th style={{ padding: '8px', textAlign: 'center', width: '74px' }}>إلى عمر</th>
                          <th style={{ padding: '8px', textAlign: 'center', width: '82px' }}>أدنى (Low)</th>
                          <th style={{ padding: '8px', textAlign: 'center', width: '82px' }}>أعلى (High)</th>
                          <th style={{ padding: '8px', textAlign: 'center', width: '150px' }}>النص المطبوع</th>
                          <th style={{ padding: '8px', textAlign: 'center', width: '92px' }}>إجراءات</th>
                        </tr>
                      </thead>
                      <tbody>
                        {amhRows.map((row, idx) => (
                          <tr key={row.id} style={{ borderBottom: '1px solid var(--border-subtle, #e2e8f0)' }}>
                            <td style={{ padding: '6px 8px' }}>
                              <input
                                dir="ltr"
                                type="text"
                                value={row.label}
                                onChange={(e) =>
                                  setAmhRows((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, label: e.target.value } : r))
                                  )
                                }
                                style={cellInputStyle}
                              />
                            </td>
                            <td style={{ padding: '6px 4px' }}>
                              <input
                                dir="ltr"
                                type="text"
                                placeholder="—"
                                value={row.minAge}
                                onChange={(e) =>
                                  setAmhRows((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, minAge: toEnglishDigits(e.target.value) } : r))
                                  )
                                }
                                style={{ ...cellInputStyle, textAlign: 'center' }}
                              />
                            </td>
                            <td style={{ padding: '6px 4px' }}>
                              <input
                                dir="ltr"
                                type="text"
                                placeholder="—"
                                value={row.maxAge}
                                onChange={(e) =>
                                  setAmhRows((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, maxAge: toEnglishDigits(e.target.value) } : r))
                                  )
                                }
                                style={{ ...cellInputStyle, textAlign: 'center' }}
                              />
                            </td>
                            <td style={{ padding: '6px 4px' }}>
                              <input
                                dir="ltr"
                                type="text"
                                placeholder="—"
                                value={row.low}
                                onChange={(e) => {
                                  const nextLow = toEnglishDigits(e.target.value);
                                  setAmhRows((prev) =>
                                    prev.map((r, i) => {
                                      if (i !== idx) return r;
                                      const auto = autoRangeTextFromBounds(parseNumInput(nextLow), parseNumInput(r.high));
                                      return { ...r, low: nextLow, rangeText: auto || r.rangeText };
                                    })
                                  );
                                }}
                                style={{ ...cellInputStyle, textAlign: 'center' }}
                              />
                            </td>
                            <td style={{ padding: '6px 4px' }}>
                              <input
                                dir="ltr"
                                type="text"
                                placeholder="—"
                                value={row.high}
                                onChange={(e) => {
                                  const nextHigh = toEnglishDigits(e.target.value);
                                  setAmhRows((prev) =>
                                    prev.map((r, i) => {
                                      if (i !== idx) return r;
                                      const auto = autoRangeTextFromBounds(parseNumInput(r.low), parseNumInput(nextHigh));
                                      return { ...r, high: nextHigh, rangeText: auto || r.rangeText };
                                    })
                                  );
                                }}
                                style={{ ...cellInputStyle, textAlign: 'center' }}
                              />
                            </td>
                            <td style={{ padding: '6px 4px' }}>
                              <input
                                dir="ltr"
                                type="text"
                                value={row.rangeText}
                                onChange={(e) =>
                                  setAmhRows((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, rangeText: toEnglishDigits(e.target.value) } : r))
                                  )
                                }
                                style={{ ...cellInputStyle, fontFamily: 'monospace' }}
                              />
                            </td>
                            <td style={{ padding: '6px 4px', textAlign: 'center' }}>
                              <div style={{ display: 'inline-flex', gap: '3px' }}>
                                <button
                                  type="button"
                                  onClick={() => setAmhRows((prev) => moveItem(prev, idx, -1))}
                                  disabled={idx === 0}
                                  title="نقل للأعلى"
                                  style={{
                                    padding: '4px',
                                    borderRadius: '5px',
                                    border: '1px solid var(--border-color, #cbd5e1)',
                                    background: 'var(--bg-input)',
                                    cursor: idx === 0 ? 'not-allowed' : 'pointer',
                                    opacity: idx === 0 ? 0.4 : 1,
                                  }}
                                >
                                  <ArrowUp size={12} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setAmhRows((prev) => moveItem(prev, idx, 1))}
                                  disabled={idx === amhRows.length - 1}
                                  title="نقل للأسفل"
                                  style={{
                                    padding: '4px',
                                    borderRadius: '5px',
                                    border: '1px solid var(--border-color, #cbd5e1)',
                                    background: 'var(--bg-input)',
                                    cursor: idx === amhRows.length - 1 ? 'not-allowed' : 'pointer',
                                    opacity: idx === amhRows.length - 1 ? 0.4 : 1,
                                  }}
                                >
                                  <ArrowDown size={12} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setAmhRows((prev) => prev.filter((_, i) => i !== idx))}
                                  title="حذف الشريحة"
                                  style={{
                                    padding: '4px',
                                    borderRadius: '5px',
                                    border: '1px solid #fecaca',
                                    background: '#fef2f2',
                                    color: '#dc2626',
                                    cursor: 'pointer',
                                  }}
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          )}

          {/* ==================== 2. TOTAL β-HCG EDITOR ==================== */}
          {formKey === 'bhcg' && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)' }}>
                  عدد الشرائح المطبوعة في جدول أسابيع الحمل: <strong style={{ color: '#0284c7' }}>{bhcgRows.length}</strong>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setBhcgRows((prev) => [
                      ...prev,
                      {
                        id: `bhcg_custom_${Date.now()}`,
                        week: `Stage ${prev.length + 1}`,
                        rangeText: '',
                        phase: '1st Trimester',
                        min: '',
                        max: '',
                        kind: 'PREGNANT',
                      },
                    ])
                  }
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    padding: '6px 12px',
                    borderRadius: '8px',
                    background: '#0284c7',
                    color: '#ffffff',
                    border: 'none',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  <Plus size={14} />
                  <span>إضافة شريحة</span>
                </button>
              </div>

              <div style={{ border: '1px solid var(--border-color, #e2e8f0)', borderRadius: '10px', overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                  <thead>
                    <tr style={{ background: 'var(--bg-card-subtle, #f1f5f9)', borderBottom: '1px solid var(--border-color, #e2e8f0)' }}>
                      <th style={{ padding: '8px', textAlign: 'right' }}>العمر الحملي / الفئة</th>
                      <th style={{ padding: '8px', textAlign: 'center', width: '140px' }}>النص المطبوع</th>
                      <th style={{ padding: '8px', textAlign: 'right', width: '150px' }}>المرحلة (Phase)</th>
                      <th style={{ padding: '8px', textAlign: 'center', width: '78px' }}>أدنى</th>
                      <th style={{ padding: '8px', textAlign: 'center', width: '82px' }}>أعلى</th>
                      <th style={{ padding: '8px', textAlign: 'center', width: '96px' }}>التصنيف</th>
                      <th style={{ padding: '8px', textAlign: 'center', width: '86px' }}>إجراءات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bhcgRows.map((row, idx) => (
                      <tr key={row.id} style={{ borderBottom: '1px solid var(--border-subtle, #e2e8f0)' }}>
                        <td style={{ padding: '6px 6px' }}>
                          <input
                            dir="ltr"
                            type="text"
                            value={row.week}
                            onChange={(e) =>
                              setBhcgRows((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, week: e.target.value } : r))
                              )
                            }
                            style={cellInputStyle}
                          />
                        </td>
                        <td style={{ padding: '6px 4px' }}>
                          <input
                            dir="ltr"
                            type="text"
                            value={row.rangeText}
                            onChange={(e) =>
                              setBhcgRows((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, rangeText: toEnglishDigits(e.target.value) } : r))
                              )
                            }
                            style={{ ...cellInputStyle, fontFamily: 'monospace' }}
                          />
                        </td>
                        <td style={{ padding: '6px 4px' }}>
                          <input
                            dir="ltr"
                            type="text"
                            value={row.phase}
                            onChange={(e) =>
                              setBhcgRows((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, phase: e.target.value } : r))
                              )
                            }
                            style={cellInputStyle}
                          />
                        </td>
                        <td style={{ padding: '6px 4px' }}>
                          <input
                            dir="ltr"
                            type="text"
                            value={row.min}
                            onChange={(e) =>
                              setBhcgRows((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, min: toEnglishDigits(e.target.value) } : r))
                              )
                            }
                            style={{ ...cellInputStyle, textAlign: 'center' }}
                          />
                        </td>
                        <td style={{ padding: '6px 4px' }}>
                          <input
                            dir="ltr"
                            type="text"
                            value={row.max}
                            onChange={(e) =>
                              setBhcgRows((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, max: toEnglishDigits(e.target.value) } : r))
                              )
                            }
                            style={{ ...cellInputStyle, textAlign: 'center' }}
                          />
                        </td>
                        <td style={{ padding: '6px 4px' }}>
                          <select
                            value={row.kind}
                            onChange={(e) =>
                              setBhcgRows((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, kind: e.target.value as BhcgDraftRow['kind'] } : r))
                              )
                            }
                            style={cellInputStyle}
                          >
                            <option value="NON_PREG">غير حامل</option>
                            <option value="BORDERLINE">حدّي</option>
                            <option value="PREGNANT">حامل</option>
                          </select>
                        </td>
                        <td style={{ padding: '6px 4px', textAlign: 'center' }}>
                          <div style={{ display: 'inline-flex', gap: '3px' }}>
                            <button
                              type="button"
                              onClick={() => setBhcgRows((prev) => moveItem(prev, idx, -1))}
                              disabled={idx === 0}
                              style={{ padding: '4px', borderRadius: '5px', border: '1px solid var(--border-color)', background: 'var(--bg-input)', cursor: idx === 0 ? 'not-allowed' : 'pointer', opacity: idx === 0 ? 0.4 : 1 }}
                            >
                              <ArrowUp size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setBhcgRows((prev) => moveItem(prev, idx, 1))}
                              disabled={idx === bhcgRows.length - 1}
                              style={{ padding: '4px', borderRadius: '5px', border: '1px solid var(--border-color)', background: 'var(--bg-input)', cursor: idx === bhcgRows.length - 1 ? 'not-allowed' : 'pointer', opacity: idx === bhcgRows.length - 1 ? 0.4 : 1 }}
                            >
                              <ArrowDown size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setBhcgRows((prev) => prev.filter((_, i) => i !== idx))}
                              style={{ padding: '4px', borderRadius: '5px', border: '1px solid #fecaca', background: '#fef2f2', color: '#dc2626', cursor: 'pointer' }}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* ==================== 3. G.U.E EDITOR ==================== */}
          {formKey === 'gue' && (
            <>
              {(
                [
                  { id: 'physical', title: '1. الفحص الفيزيائي (Physical Examination)' },
                  { id: 'chemical', title: '2. الفحص الكيميائي (Chemical Examination)' },
                  { id: 'microscopic', title: '3. الفحص المجهري (Microscopic Examination)' },
                ] as const
              ).map((sec) => (
                <div
                  key={sec.id}
                  style={{ border: '1px solid var(--border-color, #e2e8f0)', borderRadius: '10px', overflow: 'hidden' }}
                >
                  <div
                    style={{
                      padding: '8px 12px',
                      background: 'var(--bg-card-subtle, #f1f5f9)',
                      fontWeight: 800,
                      fontSize: '12.5px',
                      borderBottom: '1px solid var(--border-color, #e2e8f0)',
                    }}
                  >
                    {sec.title}
                  </div>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border-subtle, #e2e8f0)', color: 'var(--text-muted)' }}>
                        <th style={{ padding: '6px 10px', textAlign: 'right', width: '34%' }}>المعامل</th>
                        <th style={{ padding: '6px 10px', textAlign: 'center' }}>النورمل المطبوع (Normal Range)</th>
                        <th style={{ padding: '6px 10px', textAlign: 'center', width: '190px' }}>حد التلوين التلقائي (اختياري)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {DEFAULT_GUE_RANGE_ITEMS.filter((it) => it.section === sec.id).map((item) => {
                        const d = gueDraft[item.key] || {
                          normalRange: item.normalRange,
                          low: String(item.low ?? ''),
                          high: String(item.high ?? ''),
                          maxCount: String(item.maxCount ?? ''),
                        };
                        return (
                          <tr key={item.key} style={{ borderBottom: '1px solid var(--border-subtle, #e2e8f0)' }}>
                            <td style={{ padding: '6px 10px', fontWeight: 700 }}>
                              <div>{item.labelAr}</div>
                              <div style={{ fontSize: '10.5px', color: 'var(--text-muted)' }} dir="ltr">
                                {item.label}
                              </div>
                            </td>
                            <td style={{ padding: '6px 8px' }}>
                              <input
                                dir="ltr"
                                type="text"
                                value={d.normalRange}
                                onChange={(e) =>
                                  setGueDraft((prev) => ({
                                    ...prev,
                                    [item.key]: { ...d, normalRange: e.target.value },
                                  }))
                                }
                                style={cellInputStyle}
                              />
                            </td>
                            <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                              {item.hasNumericBounds ? (
                                <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }} dir="ltr">
                                  <input
                                    type="text"
                                    placeholder="Min"
                                    value={d.low}
                                    onChange={(e) =>
                                      setGueDraft((prev) => ({
                                        ...prev,
                                        [item.key]: { ...d, low: toEnglishDigits(e.target.value) },
                                      }))
                                    }
                                    style={{ ...cellInputStyle, textAlign: 'center' }}
                                  />
                                  <span>-</span>
                                  <input
                                    type="text"
                                    placeholder="Max"
                                    value={d.high}
                                    onChange={(e) =>
                                      setGueDraft((prev) => ({
                                        ...prev,
                                        [item.key]: { ...d, high: toEnglishDigits(e.target.value) },
                                      }))
                                    }
                                    style={{ ...cellInputStyle, textAlign: 'center' }}
                                  />
                                </div>
                              ) : item.hasMaxCount ? (
                                <div style={{ display: 'flex', gap: '6px', alignItems: 'center', justifyContent: 'center' }}>
                                  <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>طبيعي حتى:</span>
                                  <input
                                    dir="ltr"
                                    type="text"
                                    value={d.maxCount}
                                    onChange={(e) =>
                                      setGueDraft((prev) => ({
                                        ...prev,
                                        [item.key]: { ...d, maxCount: toEnglishDigits(e.target.value) },
                                      }))
                                    }
                                    style={{ ...cellInputStyle, width: '68px', textAlign: 'center' }}
                                  />
                                </div>
                              ) : (
                                <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>نوعي (تلقائي)</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ))}
            </>
          )}

          {/* ==================== 4. S.F.A EDITOR ==================== */}
          {formKey === 'sfa' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px' }}>
              {(
                [
                  { key: 'abstinenceText', label: 'فترة الامتناع المثالية (Abstinence)', def: DEFAULT_SFA_RANGES.abstinenceText, numeric: false },
                  { key: 'volumeMin', label: 'الحد الأدنى للحجم (Volume >= mL)', def: `${DEFAULT_SFA_RANGES.volumeMin} mL`, numeric: true },
                  { key: 'liquefactionMax', label: 'الحد الأقصى للتميع (Liquefaction <= min)', def: `${DEFAULT_SFA_RANGES.liquefactionMax} min`, numeric: true },
                  { key: 'phMin', label: 'الحد الأدنى للـ pH (pH >=)', def: String(DEFAULT_SFA_RANGES.phMin), numeric: true },
                  { key: 'concentrationMin', label: 'التركيز الأدنى (million/mL >=)', def: `${DEFAULT_SFA_RANGES.concentrationMin} M/mL`, numeric: true },
                  { key: 'totalCountMin', label: 'العدد الكلي الأدنى (million/ejac >=)', def: `${DEFAULT_SFA_RANGES.totalCountMin} M/ejac`, numeric: true },
                  { key: 'pusMax', label: 'الحد الأقصى لخلايا القيح (Pus < /HPF)', def: `< ${DEFAULT_SFA_RANGES.pusMax}`, numeric: true },
                  { key: 'rbcMax', label: 'الحد الأقصى لكريات الحمر (RBCs <= /HPF)', def: `0-${DEFAULT_SFA_RANGES.rbcMax}`, numeric: true },
                  { key: 'vitalityMin', label: 'الحد الأدنى للحيوية (Vitality >= %)', def: `${DEFAULT_SFA_RANGES.vitalityMin}%`, numeric: true },
                  { key: 'progressiveABMin', label: 'الحركة التقدمية (Grade A+B >= %)', def: `${DEFAULT_SFA_RANGES.progressiveABMin}%`, numeric: true },
                  { key: 'totalMotilityMin', label: 'الحركة الكلية (Grade A+B+C >= %)', def: `${DEFAULT_SFA_RANGES.totalMotilityMin}%`, numeric: true },
                  { key: 'normalMorphologyMin', label: 'الأشكال الطبيعية (WHO Strict >= %)', def: `${DEFAULT_SFA_RANGES.normalMorphologyMin}%`, numeric: true },
                ] as const
              ).map((f) => (
                <div
                  key={f.key}
                  style={{
                    border: '1px solid var(--border-color, #e2e8f0)',
                    borderRadius: '9px',
                    padding: '10px 12px',
                    background: 'var(--bg-card-subtle, #f8fafc)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '5px', gap: '6px' }}>
                    <label style={{ fontSize: '11.5px', fontWeight: 700 }}>{f.label}</label>
                    <span style={{ fontSize: '10px', color: 'var(--text-muted)' }} dir="ltr">
                      WHO: {f.def}
                    </span>
                  </div>
                  <input
                    dir="ltr"
                    type="text"
                    value={sfaDraft[f.key]}
                    onChange={(e) =>
                      setSfaDraft((prev) => ({
                        ...prev,
                        [f.key]: f.numeric ? toEnglishDigits(e.target.value) : e.target.value,
                      }))
                    }
                    style={cellInputStyle}
                  />
                </div>
              ))}
            </div>
          )}

          {/* ==================== 5. COAGULATION PROFILE EDITOR ==================== */}
          {formKey === 'coag' && (
            <div style={{ border: '1px solid var(--border-color, #e2e8f0)', borderRadius: '10px', overflow: 'hidden' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                <thead>
                  <tr style={{ background: 'var(--bg-card-subtle, #f1f5f9)', borderBottom: '1px solid var(--border-color, #e2e8f0)' }}>
                    <th style={{ padding: '8px', textAlign: 'right' }}>المعامل</th>
                    <th style={{ padding: '8px', textAlign: 'center', width: '96px' }}>الوحدة</th>
                    <th style={{ padding: '8px', textAlign: 'center', width: '80px' }}>أدنى (Low)</th>
                    <th style={{ padding: '8px', textAlign: 'center', width: '80px' }}>أعلى (High)</th>
                    <th style={{ padding: '8px', textAlign: 'right', width: '240px' }}>النص المطبوع (Reference Interval)</th>
                  </tr>
                </thead>
                <tbody>
                  {DEFAULT_COAG_RANGE_ITEMS.map((item) => {
                    const d = coagDraft[item.key] || {
                      unit: item.unit,
                      ref: item.ref,
                      low: item.low !== null ? String(item.low) : '',
                      high: item.high !== null ? String(item.high) : '',
                    };
                    return (
                      <tr key={item.key} style={{ borderBottom: '1px solid var(--border-subtle, #e2e8f0)' }}>
                        <td style={{ padding: '6px 8px', fontWeight: 700 }}>
                          <div>{item.labelAr}</div>
                          <div style={{ fontSize: '10.5px', color: 'var(--text-muted)' }} dir="ltr">
                            {item.name}
                          </div>
                        </td>
                        <td style={{ padding: '6px 4px' }}>
                          <input
                            dir="ltr"
                            type="text"
                            value={d.unit}
                            onChange={(e) =>
                              setCoagDraft((prev) => ({ ...prev, [item.key]: { ...d, unit: e.target.value } }))
                            }
                            style={{ ...cellInputStyle, textAlign: 'center' }}
                          />
                        </td>
                        <td style={{ padding: '6px 4px' }}>
                          <input
                            dir="ltr"
                            type="text"
                            placeholder="—"
                            value={d.low}
                            onChange={(e) =>
                              setCoagDraft((prev) => ({ ...prev, [item.key]: { ...d, low: toEnglishDigits(e.target.value) } }))
                            }
                            style={{ ...cellInputStyle, textAlign: 'center' }}
                          />
                        </td>
                        <td style={{ padding: '6px 4px' }}>
                          <input
                            dir="ltr"
                            type="text"
                            placeholder="—"
                            value={d.high}
                            onChange={(e) =>
                              setCoagDraft((prev) => ({ ...prev, [item.key]: { ...d, high: toEnglishDigits(e.target.value) } }))
                            }
                            style={{ ...cellInputStyle, textAlign: 'center' }}
                          />
                        </td>
                        <td style={{ padding: '6px 6px' }}>
                          <input
                            dir="ltr"
                            type="text"
                            value={d.ref}
                            onChange={(e) =>
                              setCoagDraft((prev) => ({ ...prev, [item.key]: { ...d, ref: toEnglishDigits(e.target.value) } }))
                            }
                            style={cellInputStyle}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* ==================== 6. OGTT CURVE EDITOR ==================== */}
          {formKey === 'ogtt' && (
            <div style={{ border: '1px solid var(--border-color, #e2e8f0)', borderRadius: '10px', overflow: 'hidden' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                <thead>
                  <tr style={{ background: 'var(--bg-card-subtle, #f1f5f9)', borderBottom: '1px solid var(--border-color, #e2e8f0)' }}>
                    <th style={{ padding: '8px', textAlign: 'right' }}>وقت السحب</th>
                    <th style={{ padding: '8px', textAlign: 'center', width: '92px' }}>حد الانخفاض</th>
                    <th style={{ padding: '8px', textAlign: 'center', width: '92px' }}>حد الارتفاع</th>
                    <th style={{ padding: '8px', textAlign: 'right', width: '310px' }}>النص المطبوع (Cut-off)</th>
                  </tr>
                </thead>
                <tbody>
                  {DEFAULT_OGTT_RANGE_ITEMS.map((item) => {
                    const d = ogttDraft[item.key] || {
                      lowCutoff: String(item.lowCutoff),
                      highCutoff: String(item.highCutoff),
                      refText: item.refText,
                    };
                    return (
                      <tr key={item.key} style={{ borderBottom: '1px solid var(--border-subtle, #e2e8f0)' }}>
                        <td style={{ padding: '6px 10px', fontWeight: 700 }}>
                          <div>{item.labelAr}</div>
                          <div style={{ fontSize: '10.5px', color: 'var(--text-muted)' }} dir="ltr">
                            {item.label}
                          </div>
                        </td>
                        <td style={{ padding: '6px 4px' }}>
                          <input
                            dir="ltr"
                            type="text"
                            value={d.lowCutoff}
                            onChange={(e) =>
                              setOgttDraft((prev) => ({
                                ...prev,
                                [item.key]: { ...d, lowCutoff: toEnglishDigits(e.target.value) },
                              }))
                            }
                            style={{ ...cellInputStyle, textAlign: 'center' }}
                          />
                        </td>
                        <td style={{ padding: '6px 4px' }}>
                          <input
                            dir="ltr"
                            type="text"
                            value={d.highCutoff}
                            onChange={(e) =>
                              setOgttDraft((prev) => ({
                                ...prev,
                                [item.key]: { ...d, highCutoff: toEnglishDigits(e.target.value) },
                              }))
                            }
                            style={{ ...cellInputStyle, textAlign: 'center' }}
                          />
                        </td>
                        <td style={{ padding: '6px 8px' }}>
                          <input
                            dir="ltr"
                            type="text"
                            value={d.refText}
                            onChange={(e) =>
                              setOgttDraft((prev) => ({
                                ...prev,
                                [item.key]: { ...d, refText: toEnglishDigits(e.target.value) },
                              }))
                            }
                            style={cellInputStyle}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* ==================== 7. H.V.SWAB EDITOR ==================== */}
          {formKey === 'hvs' && (
            <>
              {(
                [
                  { id: 'macroscopic', title: '1. الفحص العياني (Macroscopic Examination)' },
                  { id: 'microscopic', title: '2. الفحص المجهري المباشر (Wet Mount — H.P.F)' },
                  { id: 'gram', title: '3. صبغة غرام (Gram Stain Examination)' },
                ] as const
              ).map((sec) => (
                <div
                  key={sec.id}
                  style={{ border: '1px solid var(--border-color, #e2e8f0)', borderRadius: '10px', overflow: 'hidden' }}
                >
                  <div
                    style={{
                      padding: '8px 12px',
                      background: 'var(--bg-card-subtle, #f1f5f9)',
                      fontWeight: 800,
                      fontSize: '12.5px',
                      borderBottom: '1px solid var(--border-color, #e2e8f0)',
                    }}
                  >
                    {sec.title}
                  </div>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                    <tbody>
                      {DEFAULT_HVS_RANGE_ITEMS.filter((it) => it.section === sec.id).map((item) => (
                        <tr key={item.key} style={{ borderBottom: '1px solid var(--border-subtle, #e2e8f0)' }}>
                          <td style={{ padding: '6px 10px', fontWeight: 700, width: '36%' }}>
                            <div>{item.labelAr}</div>
                            <div style={{ fontSize: '10.5px', color: 'var(--text-muted)' }} dir="ltr">
                              {item.label}
                            </div>
                          </td>
                          <td style={{ padding: '6px 10px' }}>
                            <input
                              dir="ltr"
                              type="text"
                              value={hvsDraft[item.key] ?? item.idealRange}
                              onChange={(e) =>
                                setHvsDraft((prev) => ({ ...prev, [item.key]: e.target.value }))
                              }
                              style={cellInputStyle}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </>
          )}
        </div>

        {/* Footer (Matches CBC Customizer) */}
        <div
          style={{
            padding: '12px 20px',
            borderTop: '1px solid var(--border-color, #e2e8f0)',
            background: 'var(--bg-card-subtle, #f8fafc)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '10px',
            flexWrap: 'wrap',
            flexShrink: 0,
          }}
        >
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleReset()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '7px 12px',
              borderRadius: '8px',
              border: '1px solid var(--border-color, #cbd5e1)',
              background: 'var(--bg-input, #ffffff)',
              color: '#dc2626',
              fontSize: '12px',
              fontWeight: 700,
              cursor: saving ? 'not-allowed' : 'pointer',
            }}
          >
            <RotateCcw size={13} />
            <span>استعادة الافتراضي</span>
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              style={{
                padding: '7px 14px',
                borderRadius: '8px',
                border: '1px solid var(--border-color, #cbd5e1)',
                background: 'var(--bg-input, #ffffff)',
                color: 'var(--text-main, #0f172a)',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 18px',
                borderRadius: '8px',
                border: 'none',
                background: '#d97706',
                color: '#ffffff',
                fontSize: '12.5px',
                fontWeight: 800,
                cursor: saving ? 'not-allowed' : 'pointer',
                opacity: saving ? 0.7 : 1,
              }}
            >
              <Check size={15} />
              <span>{saving ? 'جاري الحفظ...' : 'حفظ التعديلات دائمياً'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
