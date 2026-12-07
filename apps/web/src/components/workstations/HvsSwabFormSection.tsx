'use client';

import React from 'react';
import {
  evaluateHvsSwabParameter,
  HVS_IDEAL_RANGES,
  type HvsSwabPayload,
} from '../../lib/hvsEvaluation';
import {
  extractClinicalFieldFlags,
  type ClinicalFieldFlagMap,
} from '../../lib/bodyFluidEvaluation';

export const DEFAULT_HVS_SWAB: HvsSwabPayload = {
  _formType: 'HVS_SWAB',
  color: '',
  consistency: '',
  odor: '',
  amount: '',
  pusCells: '',
  rbcs: '',
  epithelialCells: '',
  clueCells: '',
  yeastCells: '',
  trichomonas: '',
  bacterialFlora: '',
  gramPositive: '',
  gramNegative: '',
  gramClueCells: '',
  gramCandida: '',
  notes: '',
};

export const PRESET_HVS_SWAB_NORMAL: HvsSwabPayload = {
  _formType: 'HVS_SWAB',
  color: 'Whitish',
  consistency: 'Thin',
  odor: 'Normal',
  amount: 'Scant',
  pusCells: 'Few (0-2)',
  rbcs: 'NIL',
  epithelialCells: 'Present (+)',
  clueCells: 'NIL',
  yeastCells: 'NIL',
  trichomonas: 'NIL',
  bacterialFlora: 'Normal Lactobacilli',
  gramPositive: 'Not seen',
  gramNegative: '(-ve) GC not seen',
  gramClueCells: 'NIL',
  gramCandida: 'Not seen',
  notes: '',
};

interface HvsFieldConfig {
  key: keyof Omit<HvsSwabPayload, '_formType' | '_fieldFlags' | 'notes'>;
  labelEn: string;
  labelAr: string;
  idealRange: string;
  chips: string[];
  placeholder: string;
}

const MACROSCOPIC_FIELDS: HvsFieldConfig[] = [
  {
    key: 'color',
    labelEn: 'Color',
    labelAr: 'اللون',
    idealRange: HVS_IDEAL_RANGES.color,
    chips: ['Clear', 'Whitish', 'Yellowish', 'Greenish', 'Blood-tinged'],
    placeholder: 'e.g. Whitish',
  },
  {
    key: 'consistency',
    labelEn: 'Consistency',
    labelAr: 'القوام',
    idealRange: HVS_IDEAL_RANGES.consistency,
    chips: ['Thin', 'Thick', 'Mucoid', 'Purulent'],
    placeholder: 'e.g. Thin',
  },
  {
    key: 'odor',
    labelEn: 'Odor',
    labelAr: 'الرائحة',
    idealRange: HVS_IDEAL_RANGES.odor,
    chips: ['Normal', 'Foul-smelling', 'Fishy'],
    placeholder: 'e.g. Normal',
  },
  {
    key: 'amount',
    labelEn: 'Amount',
    labelAr: 'الكمية',
    idealRange: HVS_IDEAL_RANGES.amount,
    chips: ['Scant', 'Moderate', 'Profuse'],
    placeholder: 'e.g. Moderate',
  },
];

const MICROSCOPIC_FIELDS: HvsFieldConfig[] = [
  {
    key: 'pusCells',
    labelEn: 'PUS CELL (WBCs)',
    labelAr: 'خلايا القيح',
    idealRange: HVS_IDEAL_RANGES.pusCells,
    chips: ['NIL', 'Few', '0-2', '2-4', '6-8', '8-10', 'Moderate', 'Numerous'],
    placeholder: 'e.g. 6-8 or Few',
  },
  {
    key: 'rbcs',
    labelEn: 'R.B.Cs',
    labelAr: 'كريات الدم الحمراء',
    idealRange: HVS_IDEAL_RANGES.rbcs,
    chips: ['NIL', 'Few', '0-2', '2-4', 'Moderate', 'Many'],
    placeholder: 'e.g. 2-4 or NIL',
  },
  {
    key: 'epithelialCells',
    labelEn: 'Epithelial Cells',
    labelAr: 'الخلايا الظهارية',
    idealRange: HVS_IDEAL_RANGES.epithelialCells,
    chips: ['+', '++', '+++', 'Present', 'Abundant'],
    placeholder: 'e.g. + or Present',
  },
  {
    key: 'clueCells',
    labelEn: 'Clue Cells',
    labelAr: 'الخلايا الدليلية',
    idealRange: HVS_IDEAL_RANGES.clueCells,
    chips: ['NIL', 'Absent', 'Present', '+', '++'],
    placeholder: 'e.g. NIL or Present',
  },
  {
    key: 'yeastCells',
    labelEn: 'Yeast Cells (Candida)',
    labelAr: 'الخمائر / الفطريات',
    idealRange: HVS_IDEAL_RANGES.yeastCells,
    chips: ['NIL', 'Absent', '+', '++', '+++', 'Present', 'Budding yeast', 'Pseudohyphae'],
    placeholder: 'e.g. ++ or Absent',
  },
  {
    key: 'trichomonas',
    labelEn: 'Trichomonas vaginalis (T.V)',
    labelAr: 'طفيلي المشعرات المهبلية',
    idealRange: HVS_IDEAL_RANGES.trichomonas,
    chips: ['NIL', 'Not seen', 'Seen', '+'],
    placeholder: 'e.g. NIL or Seen',
  },
  {
    key: 'bacterialFlora',
    labelEn: 'Bacterial Flora',
    labelAr: 'البكتيريا الطبيعية',
    idealRange: HVS_IDEAL_RANGES.bacterialFlora,
    chips: ['Normal Lactobacilli', 'Shifted flora', 'Mixed flora', '+', '++', '+++', '++++'],
    placeholder: 'e.g. Normal Lactobacilli or ++++',
  },
];

const GRAM_STAIN_FIELDS: HvsFieldConfig[] = [
  {
    key: 'gramPositive',
    labelEn: 'Gram-Positive Cocci/Bacilli',
    labelAr: 'بكتيريا موجبة غرام',
    idealRange: HVS_IDEAL_RANGES.gramPositive,
    chips: ['NIL', 'Not seen', 'Seen', 'GPC seen', 'GPB (Lactobacilli)'],
    placeholder: 'e.g. NIL or Seen',
  },
  {
    key: 'gramNegative',
    labelEn: 'Gram-Negative Cocci/Bacilli',
    labelAr: 'بكتيريا سالبة غرام',
    idealRange: HVS_IDEAL_RANGES.gramNegative,
    chips: ['(-ve) GC not seen', 'NIL', 'Not seen', 'Seen', 'GNB seen', '(+ve) GC seen'],
    placeholder: 'e.g. (-ve) GC not seen',
  },
  {
    key: 'gramClueCells',
    labelEn: 'Clue Cells',
    labelAr: 'الخلايا الدليلية (غرام)',
    idealRange: HVS_IDEAL_RANGES.gramClueCells,
    chips: ['NIL', 'Not seen', 'Seen'],
    placeholder: 'e.g. NIL or Seen',
  },
  {
    key: 'gramCandida',
    labelEn: 'Candida spp.',
    labelAr: 'المبيضات (غرام)',
    idealRange: HVS_IDEAL_RANGES.gramCandida,
    chips: ['Not seen', 'NIL', 'Seen', 'Budding yeast', 'Pseudohyphae'],
    placeholder: 'e.g. Not seen or Seen',
  },
];

interface HvsSwabFormSectionProps {
  value: HvsSwabPayload;
  onChange: React.Dispatch<React.SetStateAction<HvsSwabPayload>>;
  cardStyle: React.CSSProperties;
  sectionTitleStyle: (color: string) => React.CSSProperties;
  labelStyle: React.CSSProperties;
  inputStyle: React.CSSProperties;
  renderFieldFlagBtn: (
    override: 'ABNORMAL' | 'NORMAL' | undefined,
    onClick: () => void
  ) => React.ReactNode;
  customIdealRanges?: Record<string, string>;
}

export function HvsSwabFormSection({
  value,
  onChange,
  cardStyle,
  sectionTitleStyle,
  labelStyle,
  inputStyle,
  renderFieldFlagBtn,
  customIdealRanges,
}: HvsSwabFormSectionProps) {
  const fieldFlags = extractClinicalFieldFlags(value);

  const cycleFlag = (fieldKey: string) => {
    onChange((prev) => {
      const nextFlags: ClinicalFieldFlagMap = { ...(prev._fieldFlags || {}) };
      const curr = nextFlags[fieldKey];
      if (!curr) nextFlags[fieldKey] = 'ABNORMAL';
      else if (curr === 'ABNORMAL') nextFlags[fieldKey] = 'NORMAL';
      else delete nextFlags[fieldKey];
      return { ...prev, _fieldFlags: nextFlags };
    });
  };

  const renderField = (cfg: HvsFieldConfig) => {
    const currentVal = value[cfg.key] || '';
    const ev = evaluateHvsSwabParameter(cfg.key, currentVal, fieldFlags);
    const dynamicInputStyle: React.CSSProperties = ev.isAbnormal
      ? { ...inputStyle, color: ev.color, borderColor: ev.color, fontWeight: 800 }
      : inputStyle;

    return (
      <div
        key={cfg.key}
        style={{
          background: 'var(--bg-card, #ffffff)',
          border: '1px solid ' + (ev.isAbnormal ? '#fca5a5' : 'var(--border-color, #e2e8f0)'),
          borderRadius: '10px',
          padding: '10px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: '7px',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <label style={{ ...labelStyle, marginBottom: 0 }}>
              <span dir="ltr">{cfg.labelEn}</span>
              <span
                style={{
                  marginInlineStart: '6px',
                  fontSize: '11px',
                  fontWeight: 600,
                  color: 'var(--text-muted, #64748b)',
                }}
              >
                ({cfg.labelAr})
              </span>
            </label>
            {renderFieldFlagBtn(fieldFlags[cfg.key], () => cycleFlag(cfg.key))}
          </div>
          <span
            dir="ltr"
            style={{
              fontSize: '10.5px',
              color: 'var(--text-muted, #64748b)',
              fontWeight: 600,
            }}
          >
            {customIdealRanges?.[cfg.key] || cfg.idealRange}
          </span>
        </div>

        <input
          type="text"
          dir="ltr"
          value={currentVal}
          onChange={(e) => onChange((prev) => ({ ...prev, [cfg.key]: e.target.value }))}
          placeholder={cfg.placeholder}
          style={dynamicInputStyle}
        />

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px' }} dir="ltr">
          {cfg.chips.map((chip) => {
            const isActive = currentVal.trim().toLowerCase() === chip.toLowerCase();
            return (
              <button
                key={chip}
                type="button"
                onClick={() => onChange((prev) => ({ ...prev, [cfg.key]: chip }))}
                style={{
                  padding: '3px 8px',
                  borderRadius: '999px',
                  fontSize: '11px',
                  fontWeight: isActive ? 800 : 600,
                  border: '1px solid ' + (isActive ? '#be185d' : 'var(--border-color, #cbd5e1)'),
                  background: isActive ? 'rgba(190, 24, 93, 0.12)' : 'var(--bg-card-subtle, #f8fafc)',
                  color: isActive ? '#be185d' : 'var(--text-main, #334155)',
                  cursor: 'pointer',
                }}
              >
                {chip}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* 1. Macroscopic Examination */}
      <div style={cardStyle}>
        <h3 style={sectionTitleStyle('#be185d')}>
          1. الفحص العياني — Macroscopic Examination (Appearance of Sample)
        </h3>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
            gap: '10px',
          }}
        >
          {MACROSCOPIC_FIELDS.map(renderField)}
        </div>
      </div>

      {/* 2. Microscopic Examination (Wet Mount) H.P.F */}
      <div style={cardStyle}>
        <h3 style={sectionTitleStyle('#0369a1')}>
          2. الفحص المجهري الرطب — Microscopic Examination (Wet Mount) H.P.F
        </h3>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
            gap: '10px',
          }}
        >
          {MICROSCOPIC_FIELDS.map(renderField)}
        </div>
      </div>

      {/* 3. Gram Stain Examination */}
      <div style={cardStyle}>
        <h3 style={sectionTitleStyle('#6d28d9')}>
          3. فحص صبغة غرام — Gram Stain Examination
        </h3>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
            gap: '10px',
          }}
        >
          {GRAM_STAIN_FIELDS.map(renderField)}
        </div>
      </div>

      {/* 4. Optional Notes / Remarks */}
      <div style={cardStyle}>
        <h3 style={sectionTitleStyle('#334155')}>
          ملاحظات وتوصيات إضافية — Clinical Notes / Remarks (اختياري)
        </h3>
        <textarea
          rows={2}
          dir="ltr"
          value={value.notes}
          onChange={(e) => onChange((prev) => ({ ...prev, notes: e.target.value }))}
          placeholder="Optional clinical impression or bacteriology comment (e.g., Suggestive of Vulvovaginal Candidiasis)..."
          style={{
            ...inputStyle,
            height: 'auto',
            padding: '8px 10px',
            resize: 'vertical',
            fontFamily: 'inherit',
          }}
        />
      </div>
    </div>
  );
}
