/**
 * specializedFormRanges.ts
 * Single Source of Truth for customizable reference ranges across all specialized
 * clinical workstations (AMH, Total β-HCG, G.U.E, S.F.A, Coagulation Profile,
 * OGTT Curve, and H.V.Swab), modeled after CBC's demographic calibration system.
 *
 * Persisted cleanly inside `Settings.extendedJson.specializedFormRanges`
 * (zero Prisma/SQLite schema changes, automatic LAN SSE sync, and ConfigLock protection).
 */

import { apiRequest } from './api';
import { HVS_IDEAL_RANGES } from './hvsEvaluation';

export type SpecializedFormRangeKey =
  | 'amh'
  | 'bhcg'
  | 'gue'
  | 'sfa'
  | 'coag'
  | 'ogtt'
  | 'hvs';

// ============================================================================
// 1. AMH (Anti-Müllerian Hormone)
// ============================================================================

export interface AmhRangeBracket {
  id: string;
  label: string;
  minAge: number | null;
  maxAge: number | null;
  low: number | null;
  high: number | null;
  rangeText: string;
}

export interface AmhGeneralRange {
  label: string;
  low: number | null;
  high: number | null;
  rangeText: string;
}

export interface AmhRangesConfig {
  mode?: 'BRACKETS' | 'GENERAL';
  unit?: 'ng/mL' | 'pmol/L';
  generalRange?: AmhGeneralRange;
  brackets?: AmhRangeBracket[];
}

export interface ResolvedAmhBracket {
  id: string;
  label: string;
  minAge: number | null;
  maxAge: number | null;
  low: number | null;
  high: number | null;
  rangeText: string;
}

export const DEFAULT_AMH_BRACKETS: AmhRangeBracket[] = [
  { id: 'amh_ped', label: 'Under 12 years (Pediatric)', minAge: 0, maxAge: 11, low: null, high: null, rangeText: 'Pediatric ref. required' },
  { id: 'amh_12_17', label: 'From 12-17 years', minAge: 12, maxAge: 17, low: 1.57, high: 7.6, rangeText: '1.57-7.60' },
  { id: 'amh_18_24', label: 'From 18-24 years', minAge: 18, maxAge: 24, low: 2.15, high: 8.4, rangeText: '2.15-8.40' },
  { id: 'amh_25_29', label: 'From 25-29 years', minAge: 25, maxAge: 29, low: 1.56, high: 7.76, rangeText: '1.56-7.76' },
  { id: 'amh_30_34', label: 'From 30-34 years', minAge: 30, maxAge: 34, low: 1.19, high: 7.0, rangeText: '1.19-7.00' },
  { id: 'amh_35_39', label: 'From 35-39 years', minAge: 35, maxAge: 39, low: 0.36, high: 5.15, rangeText: '0.36-5.15' },
  { id: 'amh_40_44', label: 'From 40-44 years', minAge: 40, maxAge: 44, low: 0.17, high: 3.84, rangeText: '0.17-3.84' },
  { id: 'amh_45_plus', label: '45 years and older', minAge: 45, maxAge: 150, low: 0, high: 1.15, rangeText: '< 1.15' },
];

export const DEFAULT_AMH_GENERAL_RANGE: AmhGeneralRange = {
  label: 'General Reference Range',
  low: 1.0,
  high: 4.0,
  rangeText: '1.00 - 4.00',
};

// ============================================================================
// 2. Total β-HCG
// ============================================================================

export interface BhcgRangeBracket {
  id: string;
  week: string;
  rangeText: string;
  phase: string;
  min: number | null;
  max: number | null;
  isPregnant?: boolean;
  isBorderline?: boolean;
}

export interface BhcgRangesConfig {
  brackets?: BhcgRangeBracket[];
}

export const DEFAULT_BHCG_BRACKETS: BhcgRangeBracket[] = [
  { id: 'non_preg_f', week: 'Non-pregnant Females / Males', rangeText: '< 5.0', phase: 'Baseline (Non-Gestational)', min: 0, max: 5, isPregnant: false },
  { id: 'wk_3', week: '3 Weeks', rangeText: '5.0 – 50', phase: 'Early 1st Trimester', min: 5, max: 50, isPregnant: true },
  { id: 'wk_4', week: '4 Weeks', rangeText: '5.0 – 426', phase: '1st Trimester', min: 5, max: 426, isPregnant: true },
  { id: 'wk_5', week: '5 Weeks', rangeText: '18 – 7,340', phase: '1st Trimester', min: 18, max: 7340, isPregnant: true },
  { id: 'wk_6', week: '6 Weeks', rangeText: '1,080 – 56,500', phase: '1st Trimester', min: 1080, max: 56500, isPregnant: true },
  { id: 'wk_7_8', week: '7 – 8 Weeks', rangeText: '7,650 – 229,000', phase: '1st Trimester (Peak Rising)', min: 7650, max: 229000, isPregnant: true },
  { id: 'wk_9_12', week: '9 – 12 Weeks', rangeText: '25,700 – 288,000', phase: 'Late 1st Trimester (Peak)', min: 25700, max: 288000, isPregnant: true },
  { id: 'wk_13_16', week: '13 – 16 Weeks', rangeText: '13,300 – 254,000', phase: 'Early 2nd Trimester', min: 13300, max: 254000, isPregnant: true },
  { id: 'wk_17_24', week: '17 – 24 Weeks', rangeText: '4,060 – 165,400', phase: 'Mid 2nd Trimester', min: 4060, max: 165400, isPregnant: true },
  { id: 'wk_25_40', week: '25 – 40 Weeks', rangeText: '3,640 – 117,000', phase: '3rd Trimester to Term', min: 3640, max: 117000, isPregnant: true },
];

// ============================================================================
// 3. G.U.E (General Urine Examination)
// ============================================================================

export interface GueParamRangeMeta {
  key: string;
  section: 'physical' | 'chemical' | 'microscopic';
  label: string;
  labelAr: string;
  normalRange: string;
  hasNumericBounds?: boolean;
  low?: number | null;
  high?: number | null;
  hasMaxCount?: boolean;
  maxCount?: number | null;
}

export interface GueParamRangeOverride {
  normalRange?: string;
  low?: number | null;
  high?: number | null;
  maxCount?: number | null;
}

export type GueRangesConfig = Record<string, GueParamRangeOverride>;

export const DEFAULT_GUE_RANGE_ITEMS: GueParamRangeMeta[] = [
  // Physical
  { key: 'color', section: 'physical', label: 'Color', labelAr: 'اللون', normalRange: 'Pale - Yellow' },
  { key: 'appearance', section: 'physical', label: 'Appearance / Clarity', labelAr: 'الصفاء / المظهر', normalRange: 'Clear' },
  { key: 'spGravity', section: 'physical', label: 'Specific Gravity', labelAr: 'الكثافة النوعية', normalRange: '1.005 - 1.030', hasNumericBounds: true, low: 1.005, high: 1.03 },
  { key: 'reactionPh', section: 'physical', label: 'Reaction (pH)', labelAr: 'درجة الحموضة (pH)', normalRange: '4.5 - 8.0', hasNumericBounds: true, low: 4.5, high: 8.0 },
  { key: 'volume', section: 'physical', label: 'Volume', labelAr: 'الحجم', normalRange: 'Random / Morning' },
  { key: 'odor', section: 'physical', label: 'Odor', labelAr: 'الرائحة', normalRange: 'Normal' },
  // Chemical
  { key: 'protein', section: 'chemical', label: 'Protein (Albumin)', labelAr: 'البروتين (الزلال)', normalRange: 'Nil' },
  { key: 'glucose', section: 'chemical', label: 'Glucose (Sugar)', labelAr: 'السكر (الجلوكوز)', normalRange: 'Nil' },
  { key: 'ketones', section: 'chemical', label: 'Ketone Bodies', labelAr: 'الأجسام الكيتونية', normalRange: 'Negative' },
  { key: 'bilirubin', section: 'chemical', label: 'Bilirubin', labelAr: 'البيليروبين', normalRange: 'Negative' },
  { key: 'urobilinogen', section: 'chemical', label: 'Urobilinogen', labelAr: 'يوروبيلينوجين', normalRange: 'Normal' },
  { key: 'nitrite', section: 'chemical', label: 'Nitrite', labelAr: 'النتريت', normalRange: 'Negative' },
  { key: 'blood', section: 'chemical', label: 'Blood', labelAr: 'الدم الخفي', normalRange: 'Negative' },
  { key: 'leukocyteEsterase', section: 'chemical', label: 'Leukocyte Esterase', labelAr: 'إستريز الكريات البيض', normalRange: 'Negative' },
  // Microscopic
  { key: 'pusCells', section: 'microscopic', label: 'Pus Cells (WBCs)', labelAr: 'خلايا القيح (Pus)', normalRange: '0 - 5 /HPF', hasMaxCount: true, maxCount: 5 },
  { key: 'rbcs', section: 'microscopic', label: 'Red Blood Cells (RBCs)', labelAr: 'كريات الدم الحمر (RBCs)', normalRange: '0 - 2 /HPF', hasMaxCount: true, maxCount: 2 },
  { key: 'epithelialCells', section: 'microscopic', label: 'Epithelial Cells', labelAr: 'الخلايا الظهارية', normalRange: 'Few /HPF' },
  { key: 'crystals', section: 'microscopic', label: 'Crystals', labelAr: 'البلورات والأملاح', normalRange: 'Nil' },
  { key: 'casts', section: 'microscopic', label: 'Casts', labelAr: 'الأسطوانات', normalRange: 'Nil' },
  { key: 'bacteria', section: 'microscopic', label: 'Bacteria', labelAr: 'البكتيريا', normalRange: 'Nil' },
  { key: 'yeast', section: 'microscopic', label: 'Yeast Cells', labelAr: 'الفطريات', normalRange: 'Nil' },
  { key: 'mucus', section: 'microscopic', label: 'Mucus Threads', labelAr: 'خيوط المخاط', normalRange: 'Nil' },
];

// ============================================================================
// 4. S.F.A (Seminal Fluid Analysis — WHO 6th Ed. 2021)
// ============================================================================

export interface SfaRangesConfig {
  abstinenceText?: string;
  volumeMin?: number;
  liquefactionMax?: number;
  phMin?: number;
  concentrationMin?: number;
  totalCountMin?: number;
  pusMax?: number;
  rbcMax?: number;
  vitalityMin?: number;
  progressiveABMin?: number;
  totalMotilityMin?: number;
  normalMorphologyMin?: number;
}

export interface ResolvedSfaRanges {
  abstinenceText: string;
  volumeMin: number;
  liquefactionMax: number;
  phMin: number;
  concentrationMin: number;
  totalCountMin: number;
  pusMax: number;
  rbcMax: number;
  vitalityMin: number;
  progressiveABMin: number;
  totalMotilityMin: number;
  normalMorphologyMin: number;
}

export const DEFAULT_SFA_RANGES: ResolvedSfaRanges = {
  abstinenceText: '2-7 d',
  volumeMin: 1.4,
  liquefactionMax: 60,
  phMin: 7.2,
  concentrationMin: 16,
  totalCountMin: 39,
  pusMax: 5,
  rbcMax: 2,
  vitalityMin: 54,
  progressiveABMin: 30,
  totalMotilityMin: 42,
  normalMorphologyMin: 4,
};

// ============================================================================
// 5. Coagulation Profile (COAG_PROFILE)
// ============================================================================

export interface CoagParamRangeMeta {
  key: string;
  name: string;
  labelAr: string;
  unit: string;
  ref: string;
  low: number | null;
  high: number | null;
  highExclusive?: boolean;
}

export interface CoagParamRangeOverride {
  unit?: string;
  ref?: string;
  low?: number | null;
  high?: number | null;
}

export type CoagRangesConfig = Record<string, CoagParamRangeOverride>;

export const DEFAULT_COAG_RANGE_ITEMS: CoagParamRangeMeta[] = [
  { key: 'pt', name: 'Prothrombin Time (PT)', labelAr: 'زمن البروثرومبين (PT)', unit: 'sec', ref: '11.0 - 13.5', low: 11.0, high: 13.5 },
  { key: 'inr', name: 'International Normalized Ratio (INR)', labelAr: 'النسبة المعيارية (INR)', unit: 'Ratio', ref: '0.8 - 1.2 (Therapeutic Warfarin: 2.0 - 3.0)', low: 0.8, high: 1.2 },
  { key: 'aptt', name: 'Activated Partial Thromboplastin Time (aPTT)', labelAr: 'زمن الثرومبوبلاستين الجزئي (aPTT)', unit: 'sec', ref: '25.0 - 35.0', low: 25.0, high: 35.0 },
  { key: 'fibrinogen', name: 'Plasma Fibrinogen (Clauss)', labelAr: 'الفيبرينوجين (Fibrinogen)', unit: 'mg/dL', ref: '200 - 400', low: 200, high: 400 },
  { key: 'dDimer', name: 'D-Dimer (Quantitative FEU)', labelAr: 'دي-دايمر (D-Dimer)', unit: 'µg/mL FEU', ref: '< 0.50', low: null, high: 0.5, highExclusive: true },
  { key: 'bleedingTime', name: 'Bleeding Time (BT - Ivy)', labelAr: 'زمن النزف (BT)', unit: 'min', ref: '2.0 - 7.0', low: 2.0, high: 7.0 },
  { key: 'clottingTime', name: 'Clotting Time (CT - Lee & White)', labelAr: 'زمن التخثر (CT)', unit: 'min', ref: '4.0 - 10.0', low: 4.0, high: 10.0 },
  { key: 'platelets', name: 'Platelet Count (PLT)', labelAr: 'الصفيحات الدموية (PLT)', unit: '×10³/µL', ref: '150 - 450', low: 150, high: 450 },
];

// ============================================================================
// 6. OGTT Curve (OGTT_CURVE)
// ============================================================================

export interface OgttPointRangeMeta {
  key: '0' | '30' | '60' | '90' | '120' | '150' | '180';
  min: number;
  label: string;
  labelAr: string;
  lowCutoff: number;
  highCutoff: number;
  highExclusive: boolean;
  refText: string;
}

export interface OgttPointRangeOverride {
  lowCutoff?: number | null;
  highCutoff?: number | null;
  refText?: string;
}

export type OgttRangesConfig = Record<string, OgttPointRangeOverride>;

export const DEFAULT_OGTT_RANGE_ITEMS: OgttPointRangeMeta[] = [
  { key: '0', min: 0, label: 'Fasting (0 min - Basal)', labelAr: 'صائم (0 دقيقة)', lowCutoff: 70, highCutoff: 99, highExclusive: false, refText: '70 - 99 mg/dL (Normal Fasting)' },
  { key: '30', min: 30, label: '30 Minutes (0.5 hr) Post-Glucose', labelAr: 'بعد 30 دقيقة (0.5 ساعة)', lowCutoff: 70, highCutoff: 180, highExclusive: true, refText: '< 180 mg/dL' },
  { key: '60', min: 60, label: '60 Minutes (1 hr) Post-Glucose', labelAr: 'بعد ساعة (60 دقيقة)', lowCutoff: 70, highCutoff: 180, highExclusive: true, refText: '< 180 mg/dL' },
  { key: '90', min: 90, label: '90 Minutes (1.5 hr) Post-Glucose', labelAr: 'بعد ساعة ونصف (90 دقيقة)', lowCutoff: 70, highCutoff: 160, highExclusive: true, refText: '< 160 mg/dL' },
  { key: '120', min: 120, label: '120 Minutes (2 hr) Post-Glucose', labelAr: 'بعد ساعتين (120 دقيقة)', lowCutoff: 70, highCutoff: 140, highExclusive: true, refText: '< 140 mg/dL (Normal) | 140-199 (IGT) | >= 200 (Diabetic)' },
  { key: '150', min: 150, label: '150 Minutes (2.5 hr) Post-Glucose', labelAr: 'بعد ساعتين ونصف (150 دقيقة)', lowCutoff: 70, highCutoff: 120, highExclusive: false, refText: '70 - 120 mg/dL' },
  { key: '180', min: 180, label: '180 Minutes (3 hr) Post-Glucose', labelAr: 'بعد 3 ساعات (180 دقيقة)', lowCutoff: 70, highCutoff: 110, highExclusive: false, refText: '70 - 110 mg/dL' },
];

// ============================================================================
// 7. H.V.Swab (HVS_SWAB)
// ============================================================================

export interface HvsParamRangeMeta {
  key: keyof typeof HVS_IDEAL_RANGES;
  section: 'macroscopic' | 'microscopic' | 'gram';
  label: string;
  labelAr: string;
  idealRange: string;
}

export type HvsRangesConfig = Record<string, string>;

export const DEFAULT_HVS_RANGE_ITEMS: HvsParamRangeMeta[] = [
  { key: 'color', section: 'macroscopic', label: 'Color', labelAr: 'اللون', idealRange: HVS_IDEAL_RANGES.color },
  { key: 'consistency', section: 'macroscopic', label: 'Consistency', labelAr: 'القوام', idealRange: HVS_IDEAL_RANGES.consistency },
  { key: 'odor', section: 'macroscopic', label: 'Odor', labelAr: 'الرائحة', idealRange: HVS_IDEAL_RANGES.odor },
  { key: 'amount', section: 'macroscopic', label: 'Amount', labelAr: 'الكمية', idealRange: HVS_IDEAL_RANGES.amount },
  { key: 'pusCells', section: 'microscopic', label: 'PUS CELL (WBCs)', labelAr: 'خلايا القيح (WBCs)', idealRange: HVS_IDEAL_RANGES.pusCells },
  { key: 'rbcs', section: 'microscopic', label: 'R.B.Cs', labelAr: 'كريات الدم الحمر', idealRange: HVS_IDEAL_RANGES.rbcs },
  { key: 'epithelialCells', section: 'microscopic', label: 'Epithelial Cells', labelAr: 'الخلايا الظهارية', idealRange: HVS_IDEAL_RANGES.epithelialCells },
  { key: 'clueCells', section: 'microscopic', label: 'Clue Cells', labelAr: 'الخلايا الدالة (Clue Cells)', idealRange: HVS_IDEAL_RANGES.clueCells },
  { key: 'yeastCells', section: 'microscopic', label: 'Yeast Cells (Candida)', labelAr: 'الفطريات (Candida)', idealRange: HVS_IDEAL_RANGES.yeastCells },
  { key: 'trichomonas', section: 'microscopic', label: 'Trichomonas vaginalis (T.V)', labelAr: 'المشعرات المهبلية (T.V)', idealRange: HVS_IDEAL_RANGES.trichomonas },
  { key: 'bacterialFlora', section: 'microscopic', label: 'Bacterial Flora', labelAr: 'الفلورا البكتيرية', idealRange: HVS_IDEAL_RANGES.bacterialFlora },
  { key: 'gramPositive', section: 'gram', label: 'Gram-Positive Cocci/Bacilli', labelAr: 'موجبة الغرام (Gram+)', idealRange: HVS_IDEAL_RANGES.gramPositive },
  { key: 'gramNegative', section: 'gram', label: 'Gram-Negative Cocci/Bacilli', labelAr: 'سالبة الغرام (Gram-)', idealRange: HVS_IDEAL_RANGES.gramNegative },
  { key: 'gramClueCells', section: 'gram', label: 'Clue Cells (Gram)', labelAr: 'الخلايا الدالة (صبغة غرام)', idealRange: HVS_IDEAL_RANGES.gramClueCells },
  { key: 'gramCandida', section: 'gram', label: 'Candida spp.', labelAr: 'المبيضات (صبغة غرام)', idealRange: HVS_IDEAL_RANGES.gramCandida },
];

// ============================================================================
// Top-level Container
// ============================================================================

export interface SpecializedFormRangesConfig {
  amh?: AmhRangesConfig | null;
  bhcg?: BhcgRangesConfig | null;
  gue?: GueRangesConfig | null;
  sfa?: SfaRangesConfig | null;
  coag?: CoagRangesConfig | null;
  ogtt?: OgttRangesConfig | null;
  hvs?: HvsRangesConfig | null;
}

const VALID_FORM_KEYS: SpecializedFormRangeKey[] = ['amh', 'bhcg', 'gue', 'sfa', 'coag', 'ogtt', 'hvs'];

function isPlainRecord(val: unknown): val is Record<string, any> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function toFiniteNumberOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = typeof val === 'number' ? val : Number(String(val).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : null;
}

function formatNumericRangeFallback(low: number | null, high: number | null): string {
  if (low !== null && high !== null) return `${low} - ${high}`;
  if (high !== null) return `< ${high}`;
  if (low !== null) return `> ${low}`;
  return '-';
}

// ============================================================================
// Sanitization & Patch Merging (Used by settingsLicenseRepo & ConfigLock)
// ============================================================================

export function sanitizeSpecializedFormRanges(raw: unknown): SpecializedFormRangesConfig | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const out: SpecializedFormRangesConfig = {};
  let hasAny = false;

  if (isPlainRecord(raw.amh)) {
    const amhOut: AmhRangesConfig = {};
    if (raw.amh.mode === 'GENERAL' || raw.amh.mode === 'BRACKETS') {
      amhOut.mode = raw.amh.mode;
    }
    if (raw.amh.unit === 'ng/mL' || raw.amh.unit === 'pmol/L') {
      amhOut.unit = raw.amh.unit;
    }
    if (isPlainRecord(raw.amh.generalRange)) {
      const low = toFiniteNumberOrNull(raw.amh.generalRange.low);
      const high = toFiniteNumberOrNull(raw.amh.generalRange.high);
      const label = String(raw.amh.generalRange.label || 'General Reference Range').trim() || 'General Reference Range';
      const rangeText =
        String(raw.amh.generalRange.rangeText || '').trim() || formatNumericRangeFallback(low, high);
      amhOut.generalRange = { label, low, high, rangeText };
    }
    if (Array.isArray(raw.amh.brackets)) {
      const cleaned = raw.amh.brackets
        .filter((b: any) => isPlainRecord(b))
        .slice(0, 30)
        .map((b: any, idx: number): AmhRangeBracket => {
          const low = toFiniteNumberOrNull(b.low);
          const high = toFiniteNumberOrNull(b.high);
          const rangeText = String(b.rangeText ?? '').trim() || formatNumericRangeFallback(low, high);
          return {
            id: String(b.id || `amh_custom_${idx}`).trim() || `amh_custom_${idx}`,
            label: String(b.label || `Bracket ${idx + 1}`).trim() || `Bracket ${idx + 1}`,
            minAge: toFiniteNumberOrNull(b.minAge),
            maxAge: toFiniteNumberOrNull(b.maxAge),
            low,
            high,
            rangeText,
          };
        })
        .filter((b: AmhRangeBracket) => b.label !== '' || b.rangeText !== '');
      if (cleaned.length > 0) {
        amhOut.brackets = cleaned;
      }
    }
    if (Object.keys(amhOut).length > 0) {
      out.amh = amhOut;
      hasAny = true;
    }
  }

  if (isPlainRecord(raw.bhcg) && Array.isArray(raw.bhcg.brackets)) {
    const cleaned = raw.bhcg.brackets
      .filter((b: any) => isPlainRecord(b))
      .slice(0, 30)
      .map((b: any, idx: number): BhcgRangeBracket => {
        const min = toFiniteNumberOrNull(b.min);
        const max = toFiniteNumberOrNull(b.max);
        const rangeText = String(b.rangeText ?? '').trim() || formatNumericRangeFallback(min, max);
        return {
          id: String(b.id || `bhcg_custom_${idx}`).trim() || `bhcg_custom_${idx}`,
          week: String(b.week || `Bracket ${idx + 1}`).trim() || `Bracket ${idx + 1}`,
          rangeText,
          phase: String(b.phase ?? '').trim(),
          min,
          max,
          isPregnant: typeof b.isPregnant === 'boolean' ? b.isPregnant : idx > 0,
          isBorderline: typeof b.isBorderline === 'boolean' ? b.isBorderline : undefined,
        };
      });
    if (cleaned.length > 0) {
      out.bhcg = { brackets: cleaned };
      hasAny = true;
    }
  }

  if (isPlainRecord(raw.gue)) {
    const gueOut: GueRangesConfig = {};
    for (const [k, v] of Object.entries(raw.gue)) {
      if (!isPlainRecord(v)) continue;
      const entry: GueParamRangeOverride = {};
      if (typeof v.normalRange === 'string' && v.normalRange.trim() !== '') {
        entry.normalRange = v.normalRange.trim();
      }
      const low = toFiniteNumberOrNull(v.low);
      const high = toFiniteNumberOrNull(v.high);
      const maxCount = toFiniteNumberOrNull(v.maxCount);
      if (low !== null) entry.low = low;
      if (high !== null) entry.high = high;
      if (maxCount !== null) entry.maxCount = maxCount;
      if (Object.keys(entry).length > 0) gueOut[k] = entry;
    }
    if (Object.keys(gueOut).length > 0) {
      out.gue = gueOut;
      hasAny = true;
    }
  }

  if (isPlainRecord(raw.sfa)) {
    const sfaOut: SfaRangesConfig = {};
    if (typeof raw.sfa.abstinenceText === 'string' && raw.sfa.abstinenceText.trim()) {
      sfaOut.abstinenceText = raw.sfa.abstinenceText.trim();
    }
    const numKeys: Array<keyof Omit<SfaRangesConfig, 'abstinenceText'>> = [
      'volumeMin',
      'liquefactionMax',
      'phMin',
      'concentrationMin',
      'totalCountMin',
      'pusMax',
      'rbcMax',
      'vitalityMin',
      'progressiveABMin',
      'totalMotilityMin',
      'normalMorphologyMin',
    ];
    for (const nk of numKeys) {
      const parsed = toFiniteNumberOrNull(raw.sfa[nk]);
      if (parsed !== null && parsed >= 0) {
        sfaOut[nk] = parsed;
      }
    }
    if (Object.keys(sfaOut).length > 0) {
      out.sfa = sfaOut;
      hasAny = true;
    }
  }

  if (isPlainRecord(raw.coag)) {
    const coagOut: CoagRangesConfig = {};
    for (const [k, v] of Object.entries(raw.coag)) {
      if (!isPlainRecord(v)) continue;
      const entry: CoagParamRangeOverride = {};
      if (typeof v.ref === 'string' && v.ref.trim() !== '') entry.ref = v.ref.trim();
      if (typeof v.unit === 'string' && v.unit.trim() !== '') entry.unit = v.unit.trim();
      if (v.low === null) entry.low = null;
      else {
        const low = toFiniteNumberOrNull(v.low);
        if (low !== null) entry.low = low;
      }
      if (v.high === null) entry.high = null;
      else {
        const high = toFiniteNumberOrNull(v.high);
        if (high !== null) entry.high = high;
      }
      if (Object.keys(entry).length > 0) coagOut[k] = entry;
    }
    if (Object.keys(coagOut).length > 0) {
      out.coag = coagOut;
      hasAny = true;
    }
  }

  if (isPlainRecord(raw.ogtt)) {
    const ogttOut: OgttRangesConfig = {};
    for (const [k, v] of Object.entries(raw.ogtt)) {
      if (!isPlainRecord(v)) continue;
      const entry: OgttPointRangeOverride = {};
      if (typeof v.refText === 'string' && v.refText.trim() !== '') entry.refText = v.refText.trim();
      const low = toFiniteNumberOrNull(v.lowCutoff);
      const high = toFiniteNumberOrNull(v.highCutoff);
      if (low !== null) entry.lowCutoff = low;
      if (high !== null) entry.highCutoff = high;
      if (Object.keys(entry).length > 0) ogttOut[k] = entry;
    }
    if (Object.keys(ogttOut).length > 0) {
      out.ogtt = ogttOut;
      hasAny = true;
    }
  }

  if (isPlainRecord(raw.hvs)) {
    const hvsOut: HvsRangesConfig = {};
    for (const [k, v] of Object.entries(raw.hvs)) {
      if (typeof v === 'string' && v.trim() !== '') {
        hvsOut[k] = v.trim();
      }
    }
    if (Object.keys(hvsOut).length > 0) {
      out.hvs = hvsOut;
      hasAny = true;
    }
  }

  return hasAny ? out : undefined;
}

/**
 * Merges a partial `specializedFormRanges` patch at the form-key level.
 * Passing `{ amh: null }` cleanly resets AMH back to defaults without affecting other forms.
 */
export function mergeSpecializedFormRangesPatch(
  existing: unknown,
  patch: unknown
): SpecializedFormRangesConfig | undefined {
  const base: Record<string, any> = { ...(sanitizeSpecializedFormRanges(existing) || {}) };
  if (!isPlainRecord(patch)) {
    return Object.keys(base).length > 0 ? (base as SpecializedFormRangesConfig) : undefined;
  }

  for (const key of VALID_FORM_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) continue;
    const nextVal = patch[key];
    if (nextVal === null) {
      delete base[key];
    } else if (nextVal !== undefined) {
      base[key] = nextVal;
    }
  }
  return sanitizeSpecializedFormRanges(base);
}

// ============================================================================
// Effective Range Resolvers (Shared by Modals, Evaluators & Print Templates)
// ============================================================================

function convertCatalogRowsToAmhBrackets(rows: any[]): ResolvedAmhBracket[] {
  return rows
    .filter((r) => r && typeof r === 'object')
    .map((r, idx): ResolvedAmhBracket => {
      const low = toFiniteNumberOrNull(r.low ?? r.min);
      const high = toFiniteNumberOrNull(r.high ?? r.max);
      const rawText = String(r.text ?? '').trim();
      const rangeText = rawText || formatNumericRangeFallback(low, high);
      const minAgeRaw = toFiniteNumberOrNull(r.ageMin);
      const maxAgeRaw = toFiniteNumberOrNull(r.ageMax);
      const unitFactor =
        r.ageUnit === 'months' ? 1 / 12 : r.ageUnit === 'days' ? 1 / 365.25 : 1;
      return {
        id: String(r.id || `amh_cat_${idx}`),
        label: String(r.label || (r.sex === 'M' ? 'Male' : r.sex === 'F' ? 'Female' : `Category ${idx + 1}`)).trim(),
        minAge: minAgeRaw !== null ? Math.round(minAgeRaw * unitFactor) : null,
        maxAge: maxAgeRaw !== null ? Math.round(maxAgeRaw * unitFactor) : null,
        low,
        high,
        rangeText,
      };
    });
}

export function resolveAmhEffectiveRanges(
  settings: any,
  test: any,
  isPmolUnit: boolean
): {
  mode: 'BRACKETS' | 'GENERAL';
  isCustomized: boolean;
  source: 'SETTINGS' | 'CATALOG' | 'DEFAULT';
  brackets: ResolvedAmhBracket[];
} {
  const customAmh: AmhRangesConfig | undefined = settings?.specializedFormRanges?.amh ?? undefined;
  const activeUnit: 'ng/mL' | 'pmol/L' = isPmolUnit ? 'pmol/L' : 'ng/mL';

  // Scale helper when custom ranges declare a unit that differs from the current sample unit
  const scaleMultiplier = (sourceUnit?: 'ng/mL' | 'pmol/L') => {
    const resolvedSource: 'ng/mL' | 'pmol/L' = sourceUnit === 'pmol/L' ? 'pmol/L' : 'ng/mL';
    if (resolvedSource === activeUnit) return 1;
    return resolvedSource === 'ng/mL' && activeUnit === 'pmol/L' ? 7.14 : 1 / 7.14;
  };
  const applyScaleToBracket = (b: AmhRangeBracket, mult: number): ResolvedAmhBracket => {
    if (mult === 1) return { ...b };
    const low = b.low !== null ? Number((b.low * mult).toFixed(2)) : null;
    const high = b.high !== null ? Number((b.high * mult).toFixed(2)) : null;
    const rangeText =
      low !== null && high !== null
        ? `${low.toFixed(2)}-${high.toFixed(2)}`
        : high !== null
          ? `< ${high.toFixed(2)}`
          : low !== null
            ? `> ${low.toFixed(2)}`
            : b.rangeText;
    return { ...b, low, high, rangeText };
  };

  if (customAmh) {
    const mult = scaleMultiplier(customAmh.unit);
    if (customAmh.mode === 'GENERAL' && customAmh.generalRange) {
      const g = customAmh.generalRange;
      const scaled = applyScaleToBracket(
        {
          id: 'amh_general',
          label: g.label || 'General Reference Range',
          minAge: null,
          maxAge: null,
          low: g.low,
          high: g.high,
          rangeText: g.rangeText || formatNumericRangeFallback(g.low, g.high),
        },
        mult
      );
      return { mode: 'GENERAL', isCustomized: true, source: 'SETTINGS', brackets: [scaled] };
    }
    if (Array.isArray(customAmh.brackets) && customAmh.brackets.length > 0) {
      return {
        mode: 'BRACKETS',
        isCustomized: true,
        source: 'SETTINGS',
        brackets: customAmh.brackets.map((b) => applyScaleToBracket(b, mult)),
      };
    }
  }

  // Fallback to user-edited catalog referenceRanges if edited in /catalog
  const catRanges = Array.isArray(test?.referenceRanges) ? test.referenceRanges : [];
  const isCatalogUserEdited =
    Boolean(test?.isUserEdited) || catRanges.some((r: any) => Boolean(r?.isUserEdited));
  if (isCatalogUserEdited && catRanges.length > 0) {
    return {
      mode: catRanges.length === 1 ? 'GENERAL' : 'BRACKETS',
      isCustomized: true,
      source: 'CATALOG',
      brackets: convertCatalogRowsToAmhBrackets(catRanges),
    };
  }

  // Default 8 age brackets (scaled to pmol/L when active unit is pmol/L)
  const scale = isPmolUnit ? 7.14 : 1;
  const fmt = (v: number) => (v * scale).toFixed(2);
  const defaults: ResolvedAmhBracket[] = DEFAULT_AMH_BRACKETS.map((b) => {
    if (b.low === null && b.high === null) return { ...b };
    if (b.low === 0 && b.high !== null) {
      return {
        ...b,
        low: 0,
        high: Number(fmt(b.high)),
        rangeText: `< ${fmt(b.high)}`,
      };
    }
    if (b.low !== null && b.high !== null) {
      return {
        ...b,
        low: Number(fmt(b.low)),
        high: Number(fmt(b.high)),
        rangeText: `${fmt(b.low)}-${fmt(b.high)}`,
      };
    }
    return { ...b };
  });

  return { mode: 'BRACKETS', isCustomized: false, source: 'DEFAULT', brackets: defaults };
}

export function matchAmhBracketForAge(
  brackets: ResolvedAmhBracket[],
  numericAge: number | null,
  mode: 'BRACKETS' | 'GENERAL' = 'BRACKETS'
): ResolvedAmhBracket | null {
  if (!Array.isArray(brackets) || brackets.length === 0) return null;
  if (mode === 'GENERAL' || brackets.length === 1) return brackets[0];
  if (numericAge === null) return null;

  const exactMatch = brackets.find((b) => {
    const hasMin = b.minAge !== null && b.minAge !== undefined;
    const hasMax = b.maxAge !== null && b.maxAge !== undefined;
    if (!hasMin && !hasMax) return false;
    if (hasMin && numericAge < b.minAge!) return false;
    if (hasMax && numericAge > b.maxAge!) return false;
    return true;
  });
  return exactMatch || null;
}

function convertCatalogRowsToBhcgBrackets(rows: any[]): BhcgRangeBracket[] {
  return rows
    .filter((r) => r && typeof r === 'object')
    .map((r, idx): BhcgRangeBracket => {
      const min = toFiniteNumberOrNull(r.low ?? r.min);
      const max = toFiniteNumberOrNull(r.high ?? r.max);
      const label = String(r.label || `Category ${idx + 1}`).trim();
      const lower = label.toLowerCase();
      const isNonPreg = lower.includes('non-pregnant') || lower.includes('non pregnant') || lower.includes('male');
      const isBorder = lower.includes('borderline') || lower.includes('equivocal') || lower.includes('grey');
      const rawText = String(r.text ?? '').trim();
      return {
        id: String(r.id || `bhcg_cat_${idx}`),
        week: label,
        rangeText: rawText || formatNumericRangeFallback(min, max),
        phase: String(r.note ?? '').replace(/\[QUAL_RULE:\{[\s\S]*?\}\]/g, '').trim() || (isNonPreg ? 'Baseline' : isBorder ? 'Borderline' : 'Gestational'),
        min: min ?? (isNonPreg ? 0 : null),
        max,
        isPregnant: !isNonPreg && !isBorder,
        isBorderline: isBorder || undefined,
      };
    });
}

export function resolveBhcgEffectiveRanges(
  settings: any,
  test?: any
): {
  isCustomized: boolean;
  source: 'SETTINGS' | 'CATALOG' | 'DEFAULT';
  brackets: BhcgRangeBracket[];
} {
  const customBhcg: BhcgRangesConfig | undefined = settings?.specializedFormRanges?.bhcg ?? undefined;
  if (customBhcg && Array.isArray(customBhcg.brackets) && customBhcg.brackets.length > 0) {
    return {
      isCustomized: true,
      source: 'SETTINGS',
      brackets: customBhcg.brackets.map((b) => ({ ...b })),
    };
  }

  const catRanges = Array.isArray(test?.referenceRanges) ? test.referenceRanges : [];
  const isCatalogUserEdited =
    Boolean(test?.isUserEdited) || catRanges.some((r: any) => Boolean(r?.isUserEdited));
  if (isCatalogUserEdited && catRanges.length > 0) {
    return {
      isCustomized: true,
      source: 'CATALOG',
      brackets: convertCatalogRowsToBhcgBrackets(catRanges),
    };
  }

  return {
    isCustomized: false,
    source: 'DEFAULT',
    brackets: DEFAULT_BHCG_BRACKETS.map((b) => ({ ...b })),
  };
}

export function resolveGueEffectiveRanges(settings: any): Record<string, GueParamRangeMeta> {
  const customGue: GueRangesConfig = isPlainRecord(settings?.specializedFormRanges?.gue)
    ? settings.specializedFormRanges.gue
    : {};
  const map: Record<string, GueParamRangeMeta> = {};
  for (const item of DEFAULT_GUE_RANGE_ITEMS) {
    const ov = customGue[item.key];
    map[item.key] = {
      ...item,
      normalRange: ov?.normalRange?.trim() ? ov.normalRange.trim() : item.normalRange,
      low: ov?.low !== undefined && ov.low !== null ? ov.low : item.low,
      high: ov?.high !== undefined && ov.high !== null ? ov.high : item.high,
      maxCount: ov?.maxCount !== undefined && ov.maxCount !== null ? ov.maxCount : item.maxCount,
    };
  }
  return map;
}

export function resolveSfaEffectiveRanges(settings: any): ResolvedSfaRanges {
  const customSfa: SfaRangesConfig = isPlainRecord(settings?.specializedFormRanges?.sfa)
    ? settings.specializedFormRanges.sfa
    : {};
  return {
    abstinenceText: customSfa.abstinenceText?.trim() || DEFAULT_SFA_RANGES.abstinenceText,
    volumeMin: typeof customSfa.volumeMin === 'number' ? customSfa.volumeMin : DEFAULT_SFA_RANGES.volumeMin,
    liquefactionMax: typeof customSfa.liquefactionMax === 'number' ? customSfa.liquefactionMax : DEFAULT_SFA_RANGES.liquefactionMax,
    phMin: typeof customSfa.phMin === 'number' ? customSfa.phMin : DEFAULT_SFA_RANGES.phMin,
    concentrationMin: typeof customSfa.concentrationMin === 'number' ? customSfa.concentrationMin : DEFAULT_SFA_RANGES.concentrationMin,
    totalCountMin: typeof customSfa.totalCountMin === 'number' ? customSfa.totalCountMin : DEFAULT_SFA_RANGES.totalCountMin,
    pusMax: typeof customSfa.pusMax === 'number' ? customSfa.pusMax : DEFAULT_SFA_RANGES.pusMax,
    rbcMax: typeof customSfa.rbcMax === 'number' ? customSfa.rbcMax : DEFAULT_SFA_RANGES.rbcMax,
    vitalityMin: typeof customSfa.vitalityMin === 'number' ? customSfa.vitalityMin : DEFAULT_SFA_RANGES.vitalityMin,
    progressiveABMin: typeof customSfa.progressiveABMin === 'number' ? customSfa.progressiveABMin : DEFAULT_SFA_RANGES.progressiveABMin,
    totalMotilityMin: typeof customSfa.totalMotilityMin === 'number' ? customSfa.totalMotilityMin : DEFAULT_SFA_RANGES.totalMotilityMin,
    normalMorphologyMin: typeof customSfa.normalMorphologyMin === 'number' ? customSfa.normalMorphologyMin : DEFAULT_SFA_RANGES.normalMorphologyMin,
  };
}

export function resolveCoagEffectiveRanges(
  settings: any,
  ptControl = '12.0'
): CoagParamRangeMeta[] {
  const customCoag: CoagRangesConfig = isPlainRecord(settings?.specializedFormRanges?.coag)
    ? settings.specializedFormRanges.coag
    : {};
  return DEFAULT_COAG_RANGE_ITEMS.map((item) => {
    const ov = customCoag[item.key];
    const baseRef = ov?.ref?.trim() ? ov.ref.trim() : item.ref;
    const formattedRef =
      item.key === 'pt' && !baseRef.toLowerCase().includes('control')
        ? `${baseRef} (Control: ${ptControl} sec)`
        : baseRef;
    return {
      ...item,
      unit: ov?.unit?.trim() ? ov.unit.trim() : item.unit,
      ref: formattedRef,
      low: ov && Object.prototype.hasOwnProperty.call(ov, 'low') ? (ov.low ?? null) : item.low,
      high: ov && Object.prototype.hasOwnProperty.call(ov, 'high') ? (ov.high ?? null) : item.high,
    };
  });
}

export function resolveOgttEffectiveRanges(settings: any): OgttPointRangeMeta[] {
  const customOgtt: OgttRangesConfig = isPlainRecord(settings?.specializedFormRanges?.ogtt)
    ? settings.specializedFormRanges.ogtt
    : {};
  return DEFAULT_OGTT_RANGE_ITEMS.map((item) => {
    const ov = customOgtt[item.key];
    return {
      ...item,
      refText: ov?.refText?.trim() ? ov.refText.trim() : item.refText,
      lowCutoff: typeof ov?.lowCutoff === 'number' ? ov.lowCutoff : item.lowCutoff,
      highCutoff: typeof ov?.highCutoff === 'number' ? ov.highCutoff : item.highCutoff,
    };
  });
}

export function resolveHvsEffectiveRanges(settings: any): Record<string, string> {
  const customHvs: HvsRangesConfig = isPlainRecord(settings?.specializedFormRanges?.hvs)
    ? settings.specializedFormRanges.hvs
    : {};
  const out: Record<string, string> = { ...HVS_IDEAL_RANGES };
  for (const [k, v] of Object.entries(customHvs)) {
    if (typeof v === 'string' && v.trim() !== '') {
      out[k] = v.trim();
    }
  }
  return out;
}

export function hasSpecializedRangeCustomization(
  settings: any,
  formKey: SpecializedFormRangeKey
): boolean {
  const cfg = settings?.specializedFormRanges?.[formKey];
  if (!cfg || typeof cfg !== 'object') return false;
  return Object.keys(cfg).length > 0;
}

// ============================================================================
// Client Persistence Helpers (Identical Server-First Flow to CBC)
// ============================================================================

export async function saveSpecializedFormRanges<K extends SpecializedFormRangeKey>(
  formKey: K,
  value: SpecializedFormRangesConfig[K] | null
): Promise<Record<string, any>> {
  const res = await apiRequest<Record<string, any>>('/settings', 'PATCH', {
    specializedFormRanges: {
      [formKey]: value,
    },
  });
  return res || {};
}

export async function resetSpecializedFormRanges(
  formKey: SpecializedFormRangeKey
): Promise<Record<string, any>> {
  return saveSpecializedFormRanges(formKey, null);
}
