/**
 * Labryo Oral Glucose Tolerance Test (OGTT / GTT Curve) Clinical Protocol Engine
 *
 * Single Source of Truth shared across:
 * - ClinicalFormWorkstationModal (Interactive entry, live per-point state, auto-interpretation)
 * - SpecializedRangeCustomizerModal (Lab custom calibration overrides)
 * - PrintBody (A4/A5 clinical report table, dynamic SVG glycemic curve, BW_ARROWS parity)
 *
 * Standards aligned with:
 * - ADA Standards of Care in Diabetes (2025/2026)
 * - WHO Classification & Diagnosis of Diabetes / Hyperglycemia in Pregnancy
 * - ACOG Practice Bulletin (Two-Step 50g GCT -> 100g Carpenter-Coustan / NDDG)
 * - IADPSG Consensus Criteria (One-Step 75g Pregnancy OGTT)
 * - ISPAD / ADA Pediatric Weight-Based OGTT (1.75 g/kg, max 75 g)
 */

import { normalizeClinicalGender, parseClinicalNumericValue } from '@lab-manager/domain';
import type { OgttPointRangeMeta } from './specializedFormRanges';

export type OgttTimepointKey = '0' | '30' | '60' | '90' | '120' | '150' | '180';

export type OgttProtocolId =
  | 'STANDARD_75G'
  | 'PREGNANCY_75G_IADPSG'
  | 'PREGNANCY_100G_CC'
  | 'PREGNANCY_100G_NDDG'
  | 'PREGNANCY_50G_GCT'
  | 'EXTENDED_75G_3HR'
  | 'PEDIATRIC_WEIGHT';

export type OgttLoadOption = '50 g' | '75 g' | '100 g' | 'Pediatric (1.75 g/kg)' | 'Custom';

export interface OgttPointCutoff {
  key: OgttTimepointKey;
  min: number;
  phase: 'PRE_LOAD' | 'POST_LOAD';
  shortLabel: string;
  label: string;
  labelAr: string;
  lowCutoff: number;
  highCutoff: number;
  highExclusive: boolean;
  refText: string;
  requiredInProtocol: boolean;
}

export interface OgttProtocolDefinition {
  id: OgttProtocolId;
  defaultLoad: OgttLoadOption;
  loadDisplay: string;
  titleEn: string;
  titleAr: string;
  shortBadge: string;
  standardSource: string;
  isPregnancyOnly: boolean;
  diagnosticRuleEn: string;
  curveThresholds: Array<{ value: number; label: string; color: string }>;
  points: OgttPointCutoff[];
}

export const OGTT_TIMEPOINT_ORDER: OgttTimepointKey[] = ['0', '30', '60', '90', '120', '150', '180'];

export const URINE_GLUCOSE_OPTIONS = [
  'No Sample',
  'Negative',
  'Nil',
  'Trace',
  '+',
  '++',
  '+++',
  '++++',
] as const;

export const URINE_ACETONE_OPTIONS = [
  'No Sample',
  'Negative',
  'Nil',
  'Trace',
  '+',
  '++',
  '+++',
] as const;

function makePoint(
  key: OgttTimepointKey,
  lowCutoff: number,
  highCutoff: number,
  highExclusive: boolean,
  refText: string,
  requiredInProtocol: boolean
): OgttPointCutoff {
  const metaMap: Record<
    OgttTimepointKey,
    { min: number; phase: 'PRE_LOAD' | 'POST_LOAD'; shortLabel: string; label: string; labelAr: string }
  > = {
    '0': { min: 0, phase: 'PRE_LOAD', shortLabel: 'FBG (0 min)', label: 'Fasting (FBG — 0 min)', labelAr: 'صائم (FBG)' },
    '30': { min: 30, phase: 'POST_LOAD', shortLabel: '30 min (0.5 hr)', label: '30 min (0.5 hr) Post-Load', labelAr: 'بعد 30 دقيقة (0.5 ساعة)' },
    '60': { min: 60, phase: 'POST_LOAD', shortLabel: '60 min (1 hr)', label: '60 min (1 hr) Post-Load', labelAr: 'بعد 60 دقيقة (1 ساعة)' },
    '90': { min: 90, phase: 'POST_LOAD', shortLabel: '90 min (1.5 hr)', label: '90 min (1.5 hr) Post-Load', labelAr: 'بعد 90 دقيقة (1.5 ساعة)' },
    '120': { min: 120, phase: 'POST_LOAD', shortLabel: '120 min (2 hr)', label: '120 min (2 hr) Post-Load', labelAr: 'بعد 120 دقيقة (2 ساعة)' },
    '150': { min: 150, phase: 'POST_LOAD', shortLabel: '150 min (2.5 hr)', label: '150 min (2.5 hr) Post-Load', labelAr: 'بعد 150 دقيقة (2.5 ساعة)' },
    '180': { min: 180, phase: 'POST_LOAD', shortLabel: '180 min (3 hr)', label: '180 min (3 hr) Post-Load', labelAr: 'بعد 180 دقيقة (3 ساعات)' },
  };
  return {
    key,
    ...metaMap[key],
    lowCutoff,
    highCutoff,
    highExclusive,
    refText,
    requiredInProtocol,
  };
}

export const OGTT_PROTOCOLS: Record<OgttProtocolId, OgttProtocolDefinition> = {
  STANDARD_75G: {
    id: 'STANDARD_75G',
    defaultLoad: '75 g',
    loadDisplay: '75 g Anhydrous Oral Glucose',
    titleEn: '75 g Standard Adult OGTT (ADA / WHO)',
    titleAr: '75 غرام — بالغين قياسي (ADA / WHO)',
    shortBadge: '75g ADA/WHO',
    standardSource: 'ADA Standards of Care 2025/2026 & WHO',
    isPregnancyOnly: false,
    diagnosticRuleEn:
      'ADA/WHO Criteria (75g): Normal Fasting 70–99 mg/dL, 2-hr < 140 mg/dL | Pre-diabetes: IFG 100–125 or IGT 140–199 mg/dL | Diabetes: Fasting >= 126 or 2-hr >= 200 mg/dL.',
    curveThresholds: [
      { value: 140, label: '140 mg/dL (IGT)', color: '#d97706' },
      { value: 200, label: '200 mg/dL (Diabetes)', color: '#dc2626' },
    ],
    points: [
      makePoint('0', 70, 99, false, '70 - 99 mg/dL (IFG: 100-125 | DM: >= 126)', true),
      makePoint('30', 70, 180, true, '< 180 mg/dL', false),
      makePoint('60', 70, 180, true, '< 180 mg/dL', false),
      makePoint('90', 70, 160, true, '< 160 mg/dL', false),
      makePoint('120', 70, 140, true, '< 140 mg/dL (IGT: 140-199 | DM: >= 200)', true),
      makePoint('150', 70, 120, false, '70 - 120 mg/dL', false),
      makePoint('180', 70, 110, false, '70 - 110 mg/dL', false),
    ],
  },
  PREGNANCY_75G_IADPSG: {
    id: 'PREGNANCY_75G_IADPSG',
    defaultLoad: '75 g',
    loadDisplay: '75 g Anhydrous Oral Glucose (Pregnancy One-Step)',
    titleEn: '75 g Pregnancy One-Step OGTT (IADPSG / ADA / WHO)',
    titleAr: '75 غرام — سكري الحمل بخطوة واحدة (IADPSG / ADA)',
    shortBadge: '75g GDM One-Step (IADPSG)',
    standardSource: 'IADPSG / WHO / ADA One-Step GDM Criteria',
    isPregnancyOnly: true,
    diagnosticRuleEn:
      'IADPSG / ADA One-Step Criteria (75g): Gestational Diabetes Mellitus (GDM) is diagnosed if ANY ONE value meets or exceeds thresholds (FBG >= 92, 1-hr >= 180, or 2-hr >= 153 mg/dL).',
    curveThresholds: [
      { value: 153, label: '153 mg/dL (2-hr GDM)', color: '#d97706' },
      { value: 180, label: '180 mg/dL (1-hr GDM)', color: '#dc2626' },
    ],
    points: [
      makePoint('0', 65, 92, true, '< 92 mg/dL (GDM: >= 92)', true),
      makePoint('30', 65, 180, true, '< 180 mg/dL', false),
      makePoint('60', 65, 180, true, '< 180 mg/dL (GDM: >= 180)', true),
      makePoint('90', 65, 165, true, '< 165 mg/dL', false),
      makePoint('120', 65, 153, true, '< 153 mg/dL (GDM: >= 153)', true),
      makePoint('150', 65, 140, true, '< 140 mg/dL', false),
      makePoint('180', 65, 140, true, '< 140 mg/dL', false),
    ],
  },
  PREGNANCY_100G_CC: {
    id: 'PREGNANCY_100G_CC',
    defaultLoad: '100 g',
    loadDisplay: '100 g Anhydrous Oral Glucose (Pregnancy Two-Step)',
    titleEn: '100 g Pregnancy 3-Hour OGTT (Carpenter-Coustan / ACOG)',
    titleAr: '100 غرام — سكري الحمل التأكيدي 3 ساعات (Carpenter-Coustan)',
    shortBadge: '100g GDM (Carpenter-Coustan)',
    standardSource: 'ADA / ACOG Carpenter-Coustan Criteria',
    isPregnancyOnly: true,
    diagnosticRuleEn:
      'Carpenter-Coustan Criteria (100g): If TWO OR MORE values meet or exceed thresholds (FBG >= 95, 1-hr >= 180, 2-hr >= 155, 3-hr >= 140 mg/dL), Gestational Diabetes Mellitus (GDM) is diagnosed.',
    curveThresholds: [
      { value: 155, label: '155 mg/dL (2-hr GDM)', color: '#d97706' },
      { value: 180, label: '180 mg/dL (1-hr GDM)', color: '#dc2626' },
    ],
    points: [
      makePoint('0', 65, 95, true, '< 95 mg/dL (GDM: >= 95)', true),
      makePoint('30', 65, 180, true, '< 180 mg/dL', false),
      makePoint('60', 65, 180, true, '< 180 mg/dL (GDM: >= 180)', true),
      makePoint('90', 65, 165, true, '< 165 mg/dL', false),
      makePoint('120', 65, 155, true, '< 155 mg/dL (GDM: >= 155)', true),
      makePoint('150', 65, 145, true, '< 145 mg/dL', false),
      makePoint('180', 65, 140, true, '< 140 mg/dL (GDM: >= 140)', true),
    ],
  },
  PREGNANCY_100G_NDDG: {
    id: 'PREGNANCY_100G_NDDG',
    defaultLoad: '100 g',
    loadDisplay: '100 g Anhydrous Oral Glucose (NDDG)',
    titleEn: '100 g Pregnancy 3-Hour OGTT (NDDG Criteria)',
    titleAr: '100 غرام — سكري الحمل التأكيدي (معيار NDDG)',
    shortBadge: '100g GDM (NDDG)',
    standardSource: 'National Diabetes Data Group (NDDG)',
    isPregnancyOnly: true,
    diagnosticRuleEn:
      'NDDG Criteria (100g): If TWO OR MORE values meet or exceed thresholds (FBG >= 105, 1-hr >= 190, 2-hr >= 165, 3-hr >= 145 mg/dL), Gestational Diabetes Mellitus (GDM) is diagnosed.',
    curveThresholds: [
      { value: 165, label: '165 mg/dL (2-hr NDDG)', color: '#d97706' },
      { value: 190, label: '190 mg/dL (1-hr NDDG)', color: '#dc2626' },
    ],
    points: [
      makePoint('0', 65, 105, true, '< 105 mg/dL (GDM: >= 105)', true),
      makePoint('30', 65, 190, true, '< 190 mg/dL', false),
      makePoint('60', 65, 190, true, '< 190 mg/dL (GDM: >= 190)', true),
      makePoint('90', 65, 175, true, '< 175 mg/dL', false),
      makePoint('120', 65, 165, true, '< 165 mg/dL (GDM: >= 165)', true),
      makePoint('150', 65, 155, true, '< 155 mg/dL', false),
      makePoint('180', 65, 145, true, '< 145 mg/dL (GDM: >= 145)', true),
    ],
  },
  PREGNANCY_50G_GCT: {
    id: 'PREGNANCY_50G_GCT',
    defaultLoad: '50 g',
    loadDisplay: '50 g Oral Glucose Challenge (Non-Fasting)',
    titleEn: '50 g Pregnancy Screening GCT (1-Hour Non-Fasting)',
    titleAr: '50 غرام — مسح سكري الحمل السريع (ساعة واحدة بدون صيام)',
    shortBadge: '50g GCT Screen',
    standardSource: 'ACOG / ADA Two-Step Screening (Step 1)',
    isPregnancyOnly: true,
    diagnosticRuleEn:
      'ACOG / ADA Two-Step Screening (50g GCT): 1-hr plasma glucose < 140 mg/dL is Normal (< 130–135 mg/dL for higher sensitivity). If >= 140 mg/dL, proceed to confirmatory 100g 3-hour OGTT.',
    curveThresholds: [
      { value: 140, label: '140 mg/dL (Screen Positive)', color: '#dc2626' },
    ],
    points: [
      makePoint('0', 65, 95, true, '< 95 mg/dL (Optional — Non-fasting test)', false),
      makePoint('30', 65, 170, true, '< 170 mg/dL', false),
      makePoint('60', 65, 140, true, '< 140 mg/dL (Positive Screen: >= 140)', true),
      makePoint('90', 65, 140, true, '< 140 mg/dL', false),
      makePoint('120', 65, 140, true, '< 140 mg/dL', false),
      makePoint('150', 65, 120, true, '< 120 mg/dL', false),
      makePoint('180', 65, 120, true, '< 120 mg/dL', false),
    ],
  },
  EXTENDED_75G_3HR: {
    id: 'EXTENDED_75G_3HR',
    defaultLoad: '75 g',
    loadDisplay: '75 g Anhydrous Oral Glucose (Extended 3-Hour Curve)',
    titleEn: '75 g Extended 7-Point Glycemic Curve (0–180 min)',
    titleAr: '75 غرام — منحنى السكر الممتد (7 نقاط حتى 3 ساعات)',
    shortBadge: '75g Extended 7-Point',
    standardSource: 'Extended Glycemic & Reactive Hypoglycemia Curve',
    isPregnancyOnly: false,
    diagnosticRuleEn:
      'Extended 7-Point Curve (75g): Evaluates full glycemic excursion (0–180 min), renal glucose threshold, lag storage curve, and late reactive hypoglycemia (< 70 mg/dL at 150–180 min).',
    curveThresholds: [
      { value: 140, label: '140 mg/dL (2-hr Upper Limit)', color: '#d97706' },
      { value: 200, label: '200 mg/dL (Diabetic Threshold)', color: '#dc2626' },
    ],
    points: [
      makePoint('0', 70, 99, false, '70 - 99 mg/dL', true),
      makePoint('30', 70, 170, false, '70 - 170 mg/dL', true),
      makePoint('60', 70, 170, false, '70 - 170 mg/dL', true),
      makePoint('90', 70, 170, false, '70 - 170 mg/dL', true),
      makePoint('120', 70, 140, true, '70 - 140 mg/dL', true),
      makePoint('150', 70, 110, false, '70 - 110 mg/dL', true),
      makePoint('180', 70, 110, false, '70 - 110 mg/dL', true),
    ],
  },
  PEDIATRIC_WEIGHT: {
    id: 'PEDIATRIC_WEIGHT',
    defaultLoad: 'Pediatric (1.75 g/kg)',
    loadDisplay: '1.75 g/kg Oral Glucose (Max 75 g)',
    titleEn: 'Pediatric Weight-Based OGTT (1.75 g/kg, Max 75 g)',
    titleAr: 'أطفال — حسب الوزن (1.75 غرام/كغم بحد أقصى 75 غرام)',
    shortBadge: 'Pediatric 1.75 g/kg',
    standardSource: 'ADA / ISPAD Pediatric OGTT Criteria',
    isPregnancyOnly: false,
    diagnosticRuleEn:
      'ADA / ISPAD Pediatric Criteria (1.75 g/kg, max 75 g): Normal Fasting < 100 mg/dL, 2-hr < 140 mg/dL | IGT: 140–199 mg/dL | Diabetes: Fasting >= 126 or 2-hr >= 200 mg/dL.',
    curveThresholds: [
      { value: 140, label: '140 mg/dL (IGT)', color: '#d97706' },
      { value: 200, label: '200 mg/dL (Diabetes)', color: '#dc2626' },
    ],
    points: [
      makePoint('0', 70, 99, false, '70 - 99 mg/dL (DM: >= 126)', true),
      makePoint('30', 70, 180, true, '< 180 mg/dL', false),
      makePoint('60', 70, 180, true, '< 180 mg/dL', false),
      makePoint('90', 70, 160, true, '< 160 mg/dL', false),
      makePoint('120', 70, 140, true, '< 140 mg/dL (IGT: 140-199 | DM: >= 200)', true),
      makePoint('150', 70, 110, false, '70 - 110 mg/dL', false),
      makePoint('180', 70, 110, false, '70 - 110 mg/dL', false),
    ],
  },
};

export const OGTT_PROTOCOL_LIST: OgttProtocolDefinition[] = [
  OGTT_PROTOCOLS.STANDARD_75G,
  OGTT_PROTOCOLS.EXTENDED_75G_3HR,
  OGTT_PROTOCOLS.PREGNANCY_75G_IADPSG,
  OGTT_PROTOCOLS.PREGNANCY_100G_CC,
  OGTT_PROTOCOLS.PREGNANCY_100G_NDDG,
  OGTT_PROTOCOLS.PREGNANCY_50G_GCT,
  OGTT_PROTOCOLS.PEDIATRIC_WEIGHT,
];

export function computePediatricGlucoseLoadGrams(weightKg?: string | number | null): number | null {
  const w = Number(weightKg);
  if (!Number.isFinite(w) || w <= 0) return null;
  return Math.min(75, Math.round(w * 1.75 * 10) / 10);
}

export function detectDefaultOgttProtocol(opts: {
  testCode?: string | null;
  testName?: string | null;
  patientGender?: string | null;
  patientAgeYears?: number | null;
  isPregnantContext?: boolean;
}): OgttProtocolId {
  const combined = `${opts.testCode || ''} ${opts.testName || ''}`.toUpperCase();
  const normGender = normalizeClinicalGender(opts.patientGender);
  const isMale = normGender === 'MALE';

  if (!isMale) {
    if (combined.includes('50') || combined.includes('GCT') || combined.includes('CHALLENGE')) {
      return 'PREGNANCY_50G_GCT';
    }
    if (combined.includes('100')) {
      return 'PREGNANCY_100G_CC';
    }
    if (combined.includes('PREG') || combined.includes('GDM') || combined.includes('حامل') || opts.isPregnantContext) {
      return 'PREGNANCY_75G_IADPSG';
    }
  }
  if (opts.patientAgeYears != null && Number.isFinite(opts.patientAgeYears) && opts.patientAgeYears < 14) {
    return 'PEDIATRIC_WEIGHT';
  }
  return 'STANDARD_75G';
}

export function resolveOgttProtocolDefinition(
  protocolId?: string | null,
  customRanges?: OgttPointRangeMeta[] | null,
  hasLabCustomOverrides = false
): OgttProtocolDefinition {
  const key = (protocolId && Object.prototype.hasOwnProperty.call(OGTT_PROTOCOLS, protocolId)
    ? protocolId
    : 'STANDARD_75G') as OgttProtocolId;
  const base = OGTT_PROTOCOLS[key];

  // Apply lab-customized overrides on Standard / Extended protocols when explicitly customized
  if (
    hasLabCustomOverrides &&
    Array.isArray(customRanges) &&
    customRanges.length > 0 &&
    (key === 'STANDARD_75G' || key === 'EXTENDED_75G_3HR')
  ) {
    const byKey = new Map(customRanges.map((r) => [r.key, r]));
    return {
      ...base,
      points: base.points.map((pt) => {
        const ov = byKey.get(pt.key);
        if (!ov) return pt;
        return {
          ...pt,
          lowCutoff: ov.lowCutoff,
          highCutoff: ov.highCutoff,
          highExclusive: ov.highExclusive,
          refText: ov.refText,
        };
      }),
    };
  }
  return base;
}

export interface OgttPointReading {
  key: OgttTimepointKey;
  blood: string;
  urineGlucose?: string;
  urineAcetone?: string;
}

export interface OgttPointEvaluation {
  key: OgttTimepointKey;
  numericValue: number | null;
  status: 'EMPTY' | 'NORMAL' | 'HIGH' | 'LOW';
  stateLabel: string;
  arrow: '' | '↑' | '↓';
  isUrineGlucosePositive: boolean;
  isUrineAcetonePositive: boolean;
}

export interface OgttCurveEvaluationSummary {
  protocol: OgttProtocolDefinition;
  pointEvals: Record<OgttTimepointKey, OgttPointEvaluation>;
  elevatedCriteriaCount: number;
  hasHypoglycemia: boolean;
  hasReactiveHypoglycemia: boolean;
  hasRenalGlucosuria: boolean;
  hasKetonuria: boolean;
  suggestedInterpretation: string;
  suggestedComment: string;
  isAbnormalOverall: boolean;
}

export function isPositiveUrineDipstick(val?: string | null): boolean {
  const s = String(val || '').trim();
  if (!s || /^(-|no\s*sample|nil|neg|negative|none|absent)$/i.test(s)) return false;
  return /pos|\+|trace/i.test(s);
}

export function isMeaningfulUrineEntry(val?: string | null): boolean {
  const s = String(val || '').trim();
  if (!s || /^(-|no\s*sample)$/i.test(s)) return false;
  return true;
}

export function evaluateOgttCurve(
  protocolDef: OgttProtocolDefinition,
  readings: Record<OgttTimepointKey, { blood?: string; urineGlucose?: string; urineAcetone?: string }>,
  patientGender?: string | null
): OgttCurveEvaluationSummary {
  const normGender = normalizeClinicalGender(patientGender);
  const isMale = normGender === 'MALE';
  const pointEvals = {} as Record<OgttTimepointKey, OgttPointEvaluation>;

  let elevatedCriteriaCount = 0;
  let hasHypoglycemia = false;
  let hasReactiveHypoglycemia = false;
  let hasRenalGlucosuria = false;
  let hasKetonuria = false;

  for (const pt of protocolDef.points) {
    const r = readings[pt.key] || {};
    const parsed = parseClinicalNumericValue(r.blood ?? '');
    const nv = parsed.isNumeric ? parsed.value : null;
    const isUrineGluPos = isPositiveUrineDipstick(r.urineGlucose);
    const isUrineAcetPos = isPositiveUrineDipstick(r.urineAcetone);
    if (isUrineAcetPos) hasKetonuria = true;

    let status: 'EMPTY' | 'NORMAL' | 'HIGH' | 'LOW' = 'EMPTY';
    let stateLabel = '';
    let arrow: '' | '↑' | '↓' = '';

    if (nv !== null) {
      const isHigh = pt.highExclusive
        ? parsed.operator === '<'
          ? nv > pt.highCutoff
          : nv >= pt.highCutoff
        : parsed.operator === '>'
          ? nv >= pt.highCutoff
          : nv > pt.highCutoff;
      const isLow =
        !isHigh && (parsed.operator === '<' ? nv <= pt.lowCutoff : nv < pt.lowCutoff);

      if (isHigh) {
        status = 'HIGH';
        stateLabel = 'High';
        arrow = '↑';
        if (pt.requiredInProtocol) elevatedCriteriaCount++;
      } else if (isLow) {
        status = 'LOW';
        stateLabel = 'Low';
        arrow = '↓';
        hasHypoglycemia = true;
        if (pt.key === '150' || pt.key === '180') hasReactiveHypoglycemia = true;
      } else {
        status = 'NORMAL';
        stateLabel = 'Normal';
      }

      if (isUrineGluPos && nv < 180 && !isHigh) {
        hasRenalGlucosuria = true;
      }
    }

    pointEvals[pt.key] = {
      key: pt.key,
      numericValue: nv,
      status,
      stateLabel,
      arrow,
      isUrineGlucosePositive: isUrineGluPos,
      isUrineAcetonePositive: isUrineAcetPos,
    };
  }

  const fbg = pointEvals['0']?.numericValue;
  const hr1 = pointEvals['60']?.numericValue;
  const hr2 = pointEvals['120']?.numericValue;

  let suggestedInterpretation = '';
  const extraNotes: string[] = [];

  const enteredCount = OGTT_TIMEPOINT_ORDER.filter((k) => pointEvals[k]?.numericValue !== null).length;

  if (enteredCount > 0) {
    if (protocolDef.id === 'PREGNANCY_50G_GCT' && !isMale) {
      if (hr1 !== null) {
        suggestedInterpretation =
          hr1 >= 140
            ? 'Positive 50g GCT Screen (>= 140 mg/dL) — Confirmatory 100g 3-Hour OGTT Recommended'
            : 'Normal 50g Glucose Challenge Screening Test (< 140 mg/dL)';
      }
    } else if (protocolDef.id === 'PREGNANCY_75G_IADPSG' && !isMale) {
      suggestedInterpretation =
        elevatedCriteriaCount >= 1
          ? `Gestational Diabetes Mellitus (GDM) — ${elevatedCriteriaCount} value(s) above IADPSG criteria`
          : 'Normal Pregnancy Glucose Tolerance (IADPSG Criteria)';
    } else if (
      (protocolDef.id === 'PREGNANCY_100G_CC' || protocolDef.id === 'PREGNANCY_100G_NDDG') &&
      !isMale
    ) {
      if (elevatedCriteriaCount >= 2) {
        suggestedInterpretation = `Gestational Diabetes Mellitus (GDM) — ${elevatedCriteriaCount} values above ${protocolDef.id === 'PREGNANCY_100G_NDDG' ? 'NDDG' : 'Carpenter-Coustan'} criteria`;
      } else if (elevatedCriteriaCount === 1) {
        suggestedInterpretation =
          'Single Elevated Value (Borderline) — Clinical Follow-up Recommended (GDM requires >= 2 elevated values)';
      } else {
        suggestedInterpretation = 'Normal 100g Pregnancy Glucose Tolerance Curve';
      }
    } else {
      // Non-pregnant Adult / Extended 7-Point / Pediatric (ADA / WHO)
      const isDiabetic = (fbg !== null && fbg >= 126) || (hr2 !== null && hr2 >= 200);
      const isIgt = hr2 !== null && hr2 >= 140 && hr2 < 200;
      const isIfg = fbg !== null && fbg >= 100 && fbg < 126;

      if (isDiabetic) {
        suggestedInterpretation = 'Diabetic Glucose Tolerance Curve (Meets ADA/WHO Diabetes Criteria)';
      } else if (isIfg && isIgt) {
        suggestedInterpretation = 'Combined Impaired Fasting Glucose (IFG) & Impaired Glucose Tolerance (IGT)';
      } else if (isIgt) {
        suggestedInterpretation = 'Impaired Glucose Tolerance (IGT — Pre-diabetes)';
      } else if (isIfg) {
        suggestedInterpretation = 'Impaired Fasting Glucose (IFG — Pre-diabetes)';
      } else if (hasReactiveHypoglycemia) {
        suggestedInterpretation = 'Reactive (Postprandial) Hypoglycemia Pattern (Late Glucose Drop < 70 mg/dL)';
      } else if (
        (pointEvals['30']?.status === 'HIGH' || pointEvals['60']?.status === 'HIGH') &&
        (hr2 === null || hr2 < 140)
      ) {
        suggestedInterpretation = 'Lag Storage Curve Pattern (Elevated Early Peak with Normal 2-Hour Return)';
      } else {
        suggestedInterpretation = 'Normal Glucose Tolerance Curve';
      }
    }
  }

  if (hasRenalGlucosuria) {
    extraNotes.push('Urine glucose detected despite sub-threshold blood glucose (possible lowered renal threshold / renal glucosuria).');
  }
  if (hasKetonuria) {
    extraNotes.push('Urine acetone (ketones) detected — correlate with fasting duration and glycemic control.');
  }

  const ruleText =
    protocolDef.isPregnancyOnly && isMale
      ? OGTT_PROTOCOLS.STANDARD_75G.diagnosticRuleEn
      : protocolDef.diagnosticRuleEn;

  const suggestedComment = [ruleText, ...extraNotes].filter(Boolean).join(' ');

  const isAbnormalOverall =
    OGTT_TIMEPOINT_ORDER.some((k) => {
      const ev = pointEvals[k];
      return ev.status === 'HIGH' || ev.status === 'LOW' || ev.isUrineGlucosePositive || ev.isUrineAcetonePositive;
    }) || elevatedCriteriaCount > 0;

  return {
    protocol: protocolDef,
    pointEvals,
    elevatedCriteriaCount,
    hasHypoglycemia,
    hasReactiveHypoglycemia,
    hasRenalGlucosuria,
    hasKetonuria,
    suggestedInterpretation,
    suggestedComment,
    isAbnormalOverall,
  };
}
