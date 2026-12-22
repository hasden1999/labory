/**
 * Labryo Unified Clinical Auto-Calculation Engine (Declarative Multi-Pass Registry)
 *
 * Pure TypeScript Domain Module — Single Source of Truth across:
 *   1. Main Workspace (`/`) live entry
 *   2. Patient Records / Results (`/patients` & `/results`) live entry
 *   3. Server persistence (`sampleRepo.ts`)
 *   4. Report Print / PDF (`PrintBody.ts` & `print/route.ts`)
 *
 * Features:
 *   - 120+ clinical laboratory equations across 12 medical specialties
 *   - Unit-aware conversions (mg/dL, mmol/L, µmol/L, g/dL, g/L, µIU/mL, pmol/L, ng/mL, nmol/L, 10^9/L vs /µL)
 *   - Multi-pass dependency resolution (up to 3 passes until fixed point: e.g., TP+Alb -> Globulin -> A/G; Urea <-> BUN -> Osmolality -> Osmolal Gap; Iron+UIBC -> TIBC -> TSAT)
 *   - Strict analyte matching with explicit exclusions (never confuses Urine Creatinine with Serum Creatinine, etc.)
 *   - Respects manual overrides (`isDirectOverride`) & bidirectional measured inputs (never overwrites user-typed primary values)
 *   - Universal auxiliary helper field descriptors for inline calculators on `/` and `/patients`
 */

import { normalizeClinicalGender, parseClinicalNumericValue } from './clinicalNumberParser';
import { computeAgeBreakdown } from './ageUtils';
import { parseSampleClinicalContext, type SampleClinicalContext } from './clinicalContext';
import {
  calculateEgfr,
  calculateLipidPanel,
  calculateIndirectBilirubin,
  calculateAnionGap,
  calculateCorrectedCalcium,
  calculateAgRatio,
  calculateDeRitis,
  calculateEag,
  calculateHomaIr,
  calculateMentzerIndex,
  calculateCbcIndices,
  computeHomaIrFromTestEntries,
  isHomaIrTest,
  isFastingGlucoseTest,
  isFastingInsulinTest,
  normalizeLipidUnit,
  LIPID_CATALOG_IDS,
  LIPID_NOT_CALCULATED_MSG,
} from './clinicalIntelligence';

// ============================================================================
// 1. Types & Public Interfaces
// ============================================================================

export interface DerivedTestIdentity {
  key?: string | null;
  id?: string | null;
  testId?: string | null;
  code?: string | null;
  testCode?: string | null;
  name?: string | null;
  testName?: string | null;
  unit?: string | null;
  isCalculated?: boolean | null;
  sampleType?: string | null;
  refRangeHigh?: number | null;
  normalMaleHigh?: number | null;
  normalFemaleHigh?: number | null;
  test?: {
    id?: string | null;
    code?: string | null;
    name?: string | null;
    unit?: string | null;
    isCalculated?: boolean | null;
    sampleType?: string | null;
    refRangeHigh?: number | null;
    normalMaleHigh?: number | null;
    normalFemaleHigh?: number | null;
  } | null;
}

export interface DerivedTestEntryInput extends DerivedTestIdentity {
  value?: unknown;
  resultValue?: unknown;
  isDirectOverride?: boolean | null;
  notes?: string | null;
}

export interface DerivedPatientContext {
  age?: number | string | null;
  ageYears?: number | string | null;
  ageMonths?: number | string | null;
  ageDays?: number | string | null;
  birthDate?: string | Date | null;
  gender?: string | null;
  targetDate?: string | Date | null;
  clinicalContext?: SampleClinicalContext | string | null;
}

export interface FormulaHelperField {
  key: string;
  label: string;
  unit?: string;
  placeholder?: string;
  type?: 'number' | 'select';
  options?: Array<{ value: string; label: string }>;
  defaultValue?: string;
}

export interface ClinicalFormulaMetadata {
  formulaId: string;
  label: string;
  arabicLabel: string;
  expression: string;
  category: string;
  /** True when the test can ALSO be measured directly (e.g. Urea/BUN, TIBC, LDL, Free Testo, Osmolality) so it shouldn't automatically be marked free/non-blocking */
  bidirectional?: boolean;
  /** Inline helper inputs for the universal calculator popover when sample inputs are missing or auxiliary non-lab inputs are needed */
  helperFields: FormulaHelperField[];
}

export interface ComputedDerivedResult {
  formulaId: string;
  formulaLabel: string;
  formulaExpression: string;
  value: number | null;
  formattedValue: string;
  interpretation?: string;
  invalidReason?: string;
  /** True if the sample already contains the component lab tests (used to clear stale derived values when an input is cleared) */
  hasRequiredInputsInSample: boolean;
  /** True if the formula can be auto-derived solely from sample/patient values without extra non-lab parameters */
  isPurelyDerivedFromSample: boolean;
  /** True if the target value is displayable placeholder text (e.g. "Not calculated (TG ≥ 400)") */
  isInvalidPlaceholder?: boolean;
}

// ============================================================================
// 2. Numeric, Age & Unit Conversion Utilities
// ============================================================================

function roundTo(n: number, decimals: number): number {
  const f = Math.pow(10, decimals);
  const r = Math.round(n * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

function fmtNum(n: number, decimals: number): string {
  if (!Number.isFinite(n)) return '';
  const r = roundTo(n, decimals);
  if (decimals === 0) return String(Math.round(r));
  return r.toFixed(decimals);
}

function parseEntryNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const parsed = parseClinicalNumericValue(raw);
  if (!parsed.isNumeric || parsed.value === null || !Number.isFinite(parsed.value)) return null;
  // Avoid treating comparison-only censored inputs like "< 0.01" as exact inputs for formulas unless numeric
  if (parsed.operator) return null;
  return parsed.value;
}

function parseExtraNumber(extra: Record<string, string | number> | undefined, key: string): number | null {
  if (!extra || extra[key] === undefined || extra[key] === null || extra[key] === '') return null;
  return parseEntryNumber(extra[key]);
}

function resolvePatientAgeYears(patient?: DerivedPatientContext): number | null {
  if (!patient) return null;
  const directRaw = patient.ageYears ?? patient.age;
  if (directRaw !== undefined && directRaw !== null && String(directRaw).trim() !== '') {
    const p = parseClinicalNumericValue(directRaw);
    if (p.isNumeric && p.value !== null && p.value >= 0) {
      const m = Number(patient.ageMonths || 0);
      const d = Number(patient.ageDays || 0);
      return p.value + (Number.isFinite(m) ? m / 12 : 0) + (Number.isFinite(d) ? d / 365.25 : 0);
    }
  }
  if (patient.birthDate) {
    const parts = computeAgeBreakdown(patient.birthDate, patient.targetDate || new Date());
    if (parts) {
      return parts.years + parts.months / 12 + parts.days / 365.25;
    }
  }
  return null;
}

function uLower(unit?: string | null): string {
  return String(unit || '').trim().toLowerCase();
}

function isMmol(unit?: string | null): boolean {
  return uLower(unit).includes('mmol');
}

function isUmol(unit?: string | null): boolean {
  const u = uLower(unit);
  return u.includes('umol') || u.includes('µmol') || u.includes('μmol');
}

function isPmol(unit?: string | null): boolean {
  return uLower(unit).includes('pmol');
}

function isNmol(unit?: string | null): boolean {
  return uLower(unit).includes('nmol');
}

function isGramPerLiter(unit?: string | null): boolean {
  const u = uLower(unit).replace(/\s+/g, '');
  return u === 'g/l' || u.includes('g/l');
}

function toGlucoseMgDl(val: number, unit?: string | null): number {
  return isMmol(unit) ? val * 18.0182 : val;
}

function toCreatinineMgDl(val: number, unit?: string | null): number {
  return isUmol(unit) ? val / 88.4 : val;
}

function toBilirubinMgDl(val: number, unit?: string | null): number {
  return isUmol(unit) ? val / 17.1 : val;
}

function toBilirubinUmolL(val: number, unit?: string | null): number {
  return isUmol(unit) ? val : val * 17.1;
}

function toAlbuminGDl(val: number, unit?: string | null): number {
  if (isGramPerLiter(unit) || val > 15) return val / 10;
  return val;
}

function toAlbuminGL(val: number, unit?: string | null): number {
  if (isGramPerLiter(unit) || val > 15) return val;
  return val * 10;
}

function toCalciumMgDl(val: number, unit?: string | null): number {
  return isMmol(unit) ? val * 4.008 : val;
}

function toPhosphorusMgDl(val: number, unit?: string | null): number {
  return isMmol(unit) ? val * 3.097 : val;
}

function toCholMgDl(val: number, unit?: string | null): number {
  return isMmol(unit) ? val * 38.67 : val;
}

function toCholMmolL(val: number, unit?: string | null): number {
  return isMmol(unit) ? val : val / 38.67;
}

function toTgMgDl(val: number, unit?: string | null): number {
  return isMmol(unit) ? val * 88.57 : val;
}

function toTgMmolL(val: number, unit?: string | null): number {
  return isMmol(unit) ? val : val / 88.57;
}

function toInsulinUiuMl(val: number, unit?: string | null): number {
  return isPmol(unit) ? val / 6.945 : val;
}

function toBunMgDl(val: number, unit?: string | null, isUreaSource = false): number {
  if (isUreaSource) {
    // Urea mmol/L -> mg/dL (* 6.006) -> BUN (/ 2.1428) == * 2.8029
    const ureaMgDl = isMmol(unit) ? val * 6.006 : val;
    return ureaMgDl / 2.1428;
  }
  return isMmol(unit) ? val * 2.801 : val;
}

function toUreaMgDl(val: number, unit?: string | null, isBunSource = false): number {
  if (isBunSource) {
    const bunMgDl = isMmol(unit) ? val * 2.801 : val;
    return bunMgDl * 2.1428;
  }
  return isMmol(unit) ? val * 6.006 : val;
}

function toPlt10e9(val: number, unit?: string | null): number {
  const u = uLower(unit);
  // Catalog t-plt often uses "/uL" (e.g., 250000 /uL = 250 10^9/L)
  if (val > 2000 || (u.includes('/ul') && !u.includes('10') && !u.includes('k') && val > 1000)) {
    return val / 1000;
  }
  return val;
}

function toHbGDl(val: number, unit?: string | null): number {
  if (isGramPerLiter(unit) || val > 35) return val / 10;
  return val;
}

function toIronUgDl(val: number, unit?: string | null): number {
  return isUmol(unit) ? val * 5.585 : val;
}

function toTransferrinMgDl(val: number, unit?: string | null): number {
  return isGramPerLiter(unit) ? val * 100 : val;
}

function toApoMgDl(val: number, unit?: string | null): number {
  const u = uLower(unit).replace(/\s+/g, '');
  if (u === 'g/l') return val * 100;
  if (u === 'g/dl') return val * 1000;
  return val;
}

function toTestosteroneNmolL(val: number, unit?: string | null): number {
  const u = uLower(unit).replace(/\s+/g, '');
  if (isNmol(u)) return val;
  if (u.includes('ng/dl')) return val * 0.03467;
  if (u.includes('pg/ml')) return val * 0.003467;
  // default ng/mL (catalog t-testo uses ng/mL)
  return val * 3.467;
}

function toTestosteroneNgDl(val: number, unit?: string | null): number {
  return toTestosteroneNmolL(val, unit) / 0.03467;
}

function toEstradiolPgMl(val: number, unit?: string | null): number {
  return isPmol(unit) ? val / 3.671 : val;
}

function toAldosteroneNgDl(val: number, unit?: string | null): number {
  return isPmol(unit) ? val / 27.74 : val;
}

function toCopperUgDl(val: number, unit?: string | null): number {
  return isUmol(unit) ? val * 6.355 : val;
}

function toCeruloplasminMgDl(val: number, unit?: string | null): number {
  return isGramPerLiter(unit) ? val * 100 : val;
}

function toPhenytoinUgMl(val: number, unit?: string | null): number {
  return isUmol(unit) ? val / 3.964 : val;
}

function toFt4PmolL(val: number, unit?: string | null): number {
  return isPmol(unit) ? val : val * 12.87;
}

function toFt3PmolL(val: number, unit?: string | null): number {
  return isPmol(unit) ? val : val * 1.536;
}

function toUrineCreatMgDl(val: number, unit?: string | null): number {
  const u = uLower(unit);
  if (isMmol(u)) return val * 11.312;
  if (isGramPerLiter(u)) return val * 100;
  return val;
}

// ============================================================================
// 3. Pure Clinical Equation Implementations (Exported Individually)
// ============================================================================

/**
 * Sampson / NIH 2020 LDL-C Equation (JAMA Cardiol 2020;5(5):540-548)
 * Valid up to TG <= 800 mg/dL (9.0 mmol/L).
 */
export function calculateLdlSampson(
  tc: number,
  hdl: number,
  tg: number,
  unit?: string | null
): { value: number | null; invalidReason?: string } {
  if (!Number.isFinite(tc) || !Number.isFinite(hdl) || !Number.isFinite(tg) || tc < 0 || hdl < 0 || tg < 0) {
    return { value: null, invalidReason: 'Invalid lipid inputs' };
  }
  const normU = normalizeLipidUnit(unit);
  const tcMg = toCholMgDl(tc, normU);
  const hdlMg = toCholMgDl(hdl, normU);
  const tgMg = toTgMgDl(tg, normU);
  if (tgMg > 800) {
    return { value: null, invalidReason: 'Not calculated (TG > 800 mg/dL — Direct LDL required)' };
  }
  const nonHdlMg = tcMg - hdlMg;
  const ldlMg =
    tcMg / 0.948 -
    hdlMg / 0.971 -
    (tgMg / 8.56 + (tgMg * nonHdlMg) / 2140 - (tgMg * tgMg) / 16100) -
    9.44;
  if (ldlMg < 0) {
    return { value: null, invalidReason: 'Calculated Sampson LDL < 0 — Direct LDL recommended' };
  }
  if (normU === 'mmol/L') {
    return { value: roundTo(ldlMg / 38.67, 2) };
  }
  return { value: roundTo(ldlMg, 1) };
}

/**
 * Martin-Hopkins Adjustable-Factor LDL-C Equation (JAMA 2013;310(19):2061-2068)
 * Valid for TG < 400 mg/dL; uses Non-HDL & TG strata to pick the optimal TG:VLDL-C ratio.
 */
const MARTIN_NONHDL_BREAKS = [100, 130, 160, 190, 220];
const MARTIN_TG_STRATA: Array<{ maxTg: number; factors: [number, number, number, number, number, number] }> = [
  { maxTg: 49, factors: [3.5, 3.4, 3.3, 3.3, 3.2, 3.1] },
  { maxTg: 56, factors: [4.0, 3.9, 3.7, 3.6, 3.6, 3.4] },
  { maxTg: 61, factors: [4.3, 4.1, 4.0, 3.9, 3.8, 3.6] },
  { maxTg: 66, factors: [4.5, 4.3, 4.1, 4.0, 3.9, 3.9] },
  { maxTg: 71, factors: [4.7, 4.4, 4.3, 4.2, 4.1, 3.9] },
  { maxTg: 75, factors: [4.8, 4.6, 4.4, 4.2, 4.2, 4.1] },
  { maxTg: 79, factors: [4.9, 4.6, 4.5, 4.3, 4.3, 4.2] },
  { maxTg: 83, factors: [5.0, 4.8, 4.6, 4.4, 4.3, 4.2] },
  { maxTg: 87, factors: [5.1, 4.8, 4.6, 4.5, 4.4, 4.3] },
  { maxTg: 92, factors: [5.2, 4.9, 4.7, 4.6, 4.4, 4.3] },
  { maxTg: 96, factors: [5.3, 5.0, 4.8, 4.7, 4.5, 4.4] },
  { maxTg: 100, factors: [5.4, 5.1, 4.8, 4.7, 4.5, 4.3] },
  { maxTg: 105, factors: [5.5, 5.2, 5.0, 4.7, 4.6, 4.5] },
  { maxTg: 110, factors: [5.6, 5.3, 5.0, 4.8, 4.6, 4.5] },
  { maxTg: 115, factors: [5.7, 5.4, 5.1, 4.9, 4.7, 4.5] },
  { maxTg: 120, factors: [5.8, 5.5, 5.2, 5.0, 4.8, 4.6] },
  { maxTg: 126, factors: [6.0, 5.5, 5.3, 5.0, 4.8, 4.6] },
  { maxTg: 132, factors: [6.1, 5.7, 5.3, 5.1, 4.9, 4.7] },
  { maxTg: 138, factors: [6.2, 5.8, 5.4, 5.2, 5.0, 4.7] },
  { maxTg: 146, factors: [6.4, 5.9, 5.6, 5.3, 5.0, 4.8] },
  { maxTg: 154, factors: [6.5, 6.0, 5.7, 5.4, 5.1, 4.8] },
  { maxTg: 163, factors: [6.7, 6.2, 5.8, 5.4, 5.2, 4.9] },
  { maxTg: 173, factors: [6.8, 6.3, 5.9, 5.5, 5.3, 5.0] },
  { maxTg: 185, factors: [7.0, 6.5, 6.0, 5.7, 5.4, 5.1] },
  { maxTg: 199, factors: [7.3, 6.7, 6.2, 5.8, 5.5, 5.2] },
  { maxTg: 217, factors: [7.6, 6.9, 6.4, 6.0, 5.6, 5.3] },
  { maxTg: 240, factors: [8.0, 7.2, 6.6, 6.2, 5.9, 5.4] },
  { maxTg: 275, factors: [8.5, 7.6, 7.0, 6.5, 6.1, 5.6] },
  { maxTg: 332, factors: [9.5, 8.3, 7.5, 7.0, 6.5, 5.9] },
  { maxTg: 399.99, factors: [11.9, 10.0, 8.8, 8.1, 7.5, 6.7] },
];

export function calculateLdlMartinHopkins(
  tc: number,
  hdl: number,
  tg: number,
  unit?: string | null
): { value: number | null; invalidReason?: string } {
  if (!Number.isFinite(tc) || !Number.isFinite(hdl) || !Number.isFinite(tg) || tc < 0 || hdl < 0 || tg < 0) {
    return { value: null, invalidReason: 'Invalid lipid inputs' };
  }
  const normU = normalizeLipidUnit(unit);
  const tcMg = toCholMgDl(tc, normU);
  const hdlMg = toCholMgDl(hdl, normU);
  const tgMg = toTgMgDl(tg, normU);
  if (tgMg >= 400) {
    return { value: null, invalidReason: 'Not calculated (TG ≥ 400 mg/dL — Direct LDL or Sampson required)' };
  }
  const nonHdlMg = Math.max(0, tcMg - hdlMg);
  let colIdx = 5;
  for (let i = 0; i < MARTIN_NONHDL_BREAKS.length; i++) {
    if (nonHdlMg < MARTIN_NONHDL_BREAKS[i]) {
      colIdx = i;
      break;
    }
  }
  const row = MARTIN_TG_STRATA.find((s) => tgMg <= s.maxTg) || MARTIN_TG_STRATA[MARTIN_TG_STRATA.length - 1];
  const factor = row.factors[colIdx];
  const ldlMg = tcMg - hdlMg - tgMg / factor;
  if (ldlMg < 0) {
    return { value: null, invalidReason: 'Calculated Martin-Hopkins LDL < 0' };
  }
  if (normU === 'mmol/L') return { value: roundTo(ldlMg / 38.67, 2) };
  return { value: roundTo(ldlMg, 1) };
}

export function calculateAip(tg: number, hdl: number, tgUnit?: string | null, hdlUnit?: string | null): { value: number | null; interpretation: string } {
  if (!Number.isFinite(tg) || !Number.isFinite(hdl) || tg <= 0 || hdl <= 0) {
    return { value: null, interpretation: 'Invalid input' };
  }
  const tgMmol = toTgMmolL(tg, tgUnit);
  const hdlMmol = toCholMmolL(hdl, hdlUnit);
  if (hdlMmol <= 0 || tgMmol <= 0) return { value: null, interpretation: 'Invalid input' };
  const aip = roundTo(Math.log10(tgMmol / hdlMmol), 2);
  let interpretation = 'Low Cardiovascular Risk (< 0.11)';
  if (aip > 0.21) interpretation = 'High Cardiovascular Risk (> 0.21)';
  else if (aip >= 0.11) interpretation = 'Intermediate Cardiovascular Risk (0.11 - 0.21)';
  return { value: aip, interpretation };
}

export function calculateTygIndex(tg: number, fbs: number, tgUnit?: string | null, gluUnit?: string | null): { value: number | null; interpretation: string } {
  if (!Number.isFinite(tg) || !Number.isFinite(fbs) || tg <= 0 || fbs <= 0) {
    return { value: null, interpretation: 'Invalid input' };
  }
  const tgMg = toTgMgDl(tg, tgUnit);
  const fbsMg = toGlucoseMgDl(fbs, gluUnit);
  const val = roundTo(Math.log((tgMg * fbsMg) / 2), 2);
  const interpretation =
    val >= 8.8
      ? 'Elevated Insulin Resistance / Cardiometabolic Risk (>= 8.8)'
      : val >= 8.5
        ? 'Borderline Insulin Resistance (8.5 - 8.79)'
        : 'Normal Insulin Sensitivity (< 8.5)';
  return { value: val, interpretation };
}

export function calculateFib4(
  ageYears: number,
  ast: number,
  alt: number,
  plt: number,
  pltUnit?: string | null
): { value: number | null; interpretation: string } {
  if (!Number.isFinite(ageYears) || !Number.isFinite(ast) || !Number.isFinite(alt) || !Number.isFinite(plt) || ageYears <= 0 || ast <= 0 || alt <= 0 || plt <= 0) {
    return { value: null, interpretation: 'Invalid input' };
  }
  const pltNorm = toPlt10e9(plt, pltUnit);
  if (pltNorm <= 0) return { value: null, interpretation: 'Invalid platelet count' };
  const score = roundTo((ageYears * ast) / (pltNorm * Math.sqrt(alt)), 2);
  const lowCutoff = ageYears >= 65 ? 2.0 : 1.3;
  let interpretation = `Low risk of advanced liver fibrosis (< ${lowCutoff})`;
  if (score > 2.67) interpretation = 'High risk of advanced liver fibrosis (> 2.67)';
  else if (score >= lowCutoff) interpretation = `Indeterminate fibrosis risk (${lowCutoff} - 2.67)`;
  return { value: score, interpretation };
}

export function calculateApri(
  ast: number,
  plt: number,
  ulnAst = 40,
  pltUnit?: string | null
): { value: number | null; interpretation: string } {
  if (!Number.isFinite(ast) || !Number.isFinite(plt) || !Number.isFinite(ulnAst) || ast <= 0 || plt <= 0 || ulnAst <= 0) {
    return { value: null, interpretation: 'Invalid input' };
  }
  const pltNorm = toPlt10e9(plt, pltUnit);
  const score = roundTo(((ast / ulnAst) / pltNorm) * 100, 2);
  let interpretation = 'Low likelihood of significant fibrosis (< 0.5)';
  if (score > 2.0) interpretation = 'High likelihood of cirrhosis (> 2.0)';
  else if (score > 1.5) interpretation = 'Likely significant liver fibrosis (> 1.5)';
  else if (score >= 0.5) interpretation = 'Indeterminate fibrosis zone (0.5 - 1.5)';
  return { value: score, interpretation };
}

export function calculateMeld(
  tbil: number,
  inr: number,
  creatinine: number,
  tbilUnit?: string | null,
  crUnit?: string | null,
  sodium?: number | null,
  albumin?: number | null,
  albUnit?: string | null,
  gender?: string | null
): { meld: number; meldNa?: number; meld3?: number } | null {
  if (!Number.isFinite(tbil) || !Number.isFinite(inr) || !Number.isFinite(creatinine) || tbil <= 0 || inr <= 0 || creatinine <= 0) {
    return null;
  }
  const b = Math.max(1.0, toBilirubinMgDl(tbil, tbilUnit));
  const i = Math.max(1.0, inr);
  const c = Math.min(4.0, Math.max(1.0, toCreatinineMgDl(creatinine, crUnit)));
  const rawMeld = 3.78 * Math.log(b) + 11.2 * Math.log(i) + 9.57 * Math.log(c) + 6.43;
  const meld = Math.max(6, Math.min(40, Math.round(rawMeld)));

  let meldNa: number | undefined;
  if (sodium !== undefined && sodium !== null && Number.isFinite(sodium) && sodium > 0) {
    if (meld > 11) {
      const naClamped = Math.min(137, Math.max(125, sodium));
      const rawNa = rawMeld + 1.32 * (137 - naClamped) - 0.033 * rawMeld * (137 - naClamped);
      meldNa = Math.max(6, Math.min(40, Math.round(rawNa)));
    } else {
      meldNa = meld;
    }
  }

  let meld3: number | undefined;
  if (
    sodium !== undefined && sodium !== null && Number.isFinite(sodium) && sodium > 0 &&
    albumin !== undefined && albumin !== null && Number.isFinite(albumin) && albumin > 0
  ) {
    const isFemale = normalizeClinicalGender(gender) === 'FEMALE' ? 1 : 0;
    const na3 = Math.min(137, Math.max(125, sodium));
    const alb3 = Math.min(3.5, Math.max(1.5, toAlbuminGDl(albumin, albUnit)));
    const c3 = Math.min(3.0, Math.max(1.0, toCreatinineMgDl(creatinine, crUnit)));
    const raw3 =
      1.33 * isFemale +
      4.56 * Math.log(b) +
      0.82 * (137 - na3) -
      0.24 * (137 - na3) * Math.log(b) +
      9.09 * Math.log(i) +
      11.14 * Math.log(c3) +
      1.85 * (3.5 - alb3) -
      1.83 * (3.5 - alb3) * Math.log(c3) +
      6;
    meld3 = Math.max(6, Math.min(40, Math.round(raw3)));
  }

  return { meld, meldNa, meld3 };
}

export function calculateAlbi(
  tbil: number,
  albumin: number,
  tbilUnit?: string | null,
  albUnit?: string | null
): { value: number | null; interpretation: string } {
  if (!Number.isFinite(tbil) || !Number.isFinite(albumin) || tbil <= 0 || albumin <= 0) {
    return { value: null, interpretation: 'Invalid input' };
  }
  const bilUmol = toBilirubinUmolL(tbil, tbilUnit);
  const albGL = toAlbuminGL(albumin, albUnit);
  const score = roundTo(Math.log10(bilUmol) * 0.66 + albGL * -0.085, 2);
  const grade =
    score <= -2.6 ? 'ALBI Grade 1 (Good hepatic reserve, <= -2.60)'
      : score <= -1.39 ? 'ALBI Grade 2 (Moderate reserve, -2.60 to -1.39)'
        : 'ALBI Grade 3 (Poor hepatic reserve, > -1.39)';
  return { value: score, interpretation: grade };
}

/**
 * CKD-EPI 2012 Cystatin C eGFR (Inker et al. NEJM 2012)
 */
export function calculateEgfrCystatinC(
  cysC: number,
  ageYears: number,
  gender?: string | null
): { value: number | null; stage: string; note: string } {
  if (!Number.isFinite(cysC) || !Number.isFinite(ageYears) || cysC <= 0 || ageYears < 18) {
    return { value: null, stage: 'N/A', note: 'Requires adult age >= 18 and positive Cystatin C (mg/L)' };
  }
  const isFemale = normalizeClinicalGender(gender) === 'FEMALE';
  const ratio = cysC / 0.8;
  const egfr =
    133 *
    Math.pow(Math.min(ratio, 1), -0.499) *
    Math.pow(Math.max(ratio, 1), -1.328) *
    Math.pow(0.996, ageYears) *
    (isFemale ? 0.932 : 1.0);
  const rounded = roundTo(egfr, 1);
  const stage =
    rounded >= 90 ? 'G1' : rounded >= 60 ? 'G2' : rounded >= 45 ? 'G3a' : rounded >= 30 ? 'G3b' : rounded >= 15 ? 'G4' : 'G5';
  return { value: rounded, stage, note: `CKD-EPI 2012 Cystatin C (${stage})` };
}

/**
 * CKD-EPI 2021 Combined Creatinine-Cystatin C Race-Free eGFR (NEJM 2021)
 */
export function calculateEgfrCrCys(
  scr: number,
  cysC: number,
  ageYears: number,
  gender?: string | null,
  crUnit?: string | null
): { value: number | null; stage: string; note: string } {
  if (!Number.isFinite(scr) || !Number.isFinite(cysC) || !Number.isFinite(ageYears) || scr <= 0 || cysC <= 0 || ageYears < 18) {
    return { value: null, stage: 'N/A', note: 'Requires adult age >= 18, Creatinine, and Cystatin C' };
  }
  const scrMg = toCreatinineMgDl(scr, crUnit);
  const isFemale = normalizeClinicalGender(gender) === 'FEMALE';
  const k = isFemale ? 0.7 : 0.9;
  const a = isFemale ? -0.219 : -0.144;
  const crRatio = scrMg / k;
  const cysRatio = cysC / 0.8;
  const egfr =
    135 *
    Math.pow(Math.min(crRatio, 1), a) *
    Math.pow(Math.max(crRatio, 1), -0.544) *
    Math.pow(Math.min(cysRatio, 1), -0.323) *
    Math.pow(Math.max(cysRatio, 1), -0.778) *
    Math.pow(0.9961, ageYears) *
    (isFemale ? 0.963 : 1.0);
  const rounded = roundTo(egfr, 1);
  const stage =
    rounded >= 90 ? 'G1' : rounded >= 60 ? 'G2' : rounded >= 45 ? 'G3a' : rounded >= 30 ? 'G3b' : rounded >= 15 ? 'G4' : 'G5';
  return { value: rounded, stage, note: `CKD-EPI 2021 Cr-CysC (${stage})` };
}

/**
 * MDRD 4-Variable eGFR (Legacy Reference)
 */
export function calculateEgfrMdrd(
  scr: number,
  ageYears: number,
  gender?: string | null,
  crUnit?: string | null
): { value: number | null; note: string } {
  if (!Number.isFinite(scr) || !Number.isFinite(ageYears) || scr <= 0 || ageYears < 18) {
    return { value: null, note: 'Requires adult age >= 18 and positive Creatinine' };
  }
  const scrMg = toCreatinineMgDl(scr, crUnit);
  const isFemale = normalizeClinicalGender(gender) === 'FEMALE';
  const val = 175 * Math.pow(scrMg, -1.154) * Math.pow(ageYears, -0.203) * (isFemale ? 0.742 : 1.0);
  return { value: roundTo(val, 1), note: 'MDRD 4-Variable eGFR (mL/min/1.73m²)' };
}

/**
 * Bedside Schwartz 2009 Pediatric eGFR (age < 18)
 */
export function calculateEgfrSchwartz(
  scr: number,
  heightCm: number,
  crUnit?: string | null
): { value: number | null; note: string } {
  if (!Number.isFinite(scr) || !Number.isFinite(heightCm) || scr <= 0 || heightCm <= 0) {
    return { value: null, note: 'Requires Creatinine and Height (cm)' };
  }
  const scrMg = toCreatinineMgDl(scr, crUnit);
  return { value: roundTo((0.413 * heightCm) / scrMg, 1), note: 'Bedside Schwartz Pediatric eGFR (mL/min/1.73m²)' };
}

/**
 * Cockcroft-Gault Creatinine Clearance (mL/min)
 */
export function calculateCockcroftGault(
  scr: number,
  ageYears: number,
  weightKg: number,
  gender?: string | null,
  crUnit?: string | null
): { value: number | null; note: string } {
  if (!Number.isFinite(scr) || !Number.isFinite(ageYears) || !Number.isFinite(weightKg) || scr <= 0 || ageYears <= 0 || weightKg <= 0 || ageYears >= 140) {
    return { value: null, note: 'Requires Creatinine, Age, and Weight (kg)' };
  }
  const scrMg = toCreatinineMgDl(scr, crUnit);
  const isFemale = normalizeClinicalGender(gender) === 'FEMALE';
  const crcl = (((140 - ageYears) * weightKg) / (72 * scrMg)) * (isFemale ? 0.85 : 1.0);
  return { value: roundTo(crcl, 1), note: 'Cockcroft-Gault CrCl (mL/min)' };
}

/**
 * Vermeulen Free & Bioavailable Testosterone (JCEM 1999; 84:3666-3672)
 * Inputs: Total Testosterone (ng/mL, ng/dL, or nmol/L), SHBG (nmol/L), Albumin (g/dL or g/L; default 4.3 g/dL)
 */
export function calculateVermeulenTestosterone(
  totalTesto: number,
  shbgNmolL: number,
  albumin = 4.3,
  testoUnit?: string | null,
  albUnit?: string | null
): { freePgMl: number; freeNgDl: number; freePercent: number; bioNgDl: number; bioPercent: number } | null {
  if (!Number.isFinite(totalTesto) || !Number.isFinite(shbgNmolL) || totalTesto <= 0 || shbgNmolL <= 0) {
    return null;
  }
  const tNmol = toTestosteroneNmolL(totalTesto, testoUnit);
  const tMol = tNmol * 1e-9;
  const sMol = shbgNmolL * 1e-9;
  const albGDl = Number.isFinite(albumin) && albumin > 0 ? toAlbuminGDl(albumin, albUnit) : 4.3;
  const albMol = (albGDl * 10) / 69000; // MW Albumin = 69,000 Da

  const Kt = 1.0e9; // SHBG association constant (L/mol)
  const Ka = 3.6e4; // Albumin association constant (L/mol)
  const N = 1 + Ka * albMol;

  const a = Kt * N;
  const b = Kt * (sMol - tMol) + N;
  const c = -tMol;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;

  const ftMol = (-b + Math.sqrt(disc)) / (2 * a);
  const ftNmol = ftMol * 1e9;
  const freePgMl = roundTo(ftNmol * 288.42, 1);
  const freeNgDl = roundTo(ftNmol * 28.842, 2);
  const freePercent = roundTo((ftNmol / tNmol) * 100, 2);
  const bioNmol = ftNmol * N;
  const bioNgDl = roundTo(bioNmol * 28.842, 1);
  const bioPercent = roundTo((bioNmol / tNmol) * 100, 1);
  return { freePgMl, freeNgDl, freePercent, bioNgDl, bioPercent };
}

/**
 * Moore ROMA Index for Ovarian Malignancy Risk (Gynecol Oncol 2009)
 * HE4 in pmol/L, CA-125 in U/mL
 */
export function calculateRomaIndex(
  ca125: number,
  he4: number,
  postMenopausal: boolean
): { value: number | null; interpretation: string } {
  if (!Number.isFinite(ca125) || !Number.isFinite(he4) || ca125 <= 0 || he4 <= 0) {
    return { value: null, interpretation: 'Requires positive CA-125 (U/mL) and HE4 (pmol/L)' };
  }
  const pi = postMenopausal
    ? -8.09 + 1.04 * Math.log(he4) + 0.732 * Math.log(ca125)
    : -12.0 + 2.38 * Math.log(he4) + 0.0626 * Math.log(ca125);
  const roma = roundTo((Math.exp(pi) / (1 + Math.exp(pi))) * 100, 1);
  const cutoff = postMenopausal ? 29.9 : 11.4;
  const status = roma >= cutoff ? 'High Risk' : 'Low Risk';
  const menoLabel = postMenopausal ? 'Post-menopausal' : 'Pre-menopausal';
  return {
    value: roma,
    interpretation: `${status} (${menoLabel}, cutoff >= ${cutoff}%)`,
  };
}

/**
 * Reticulocyte Production Index (RPI) & Corrected Reticulocyte Count (CRC)
 */
export function calculateReticulocyteIndices(
  reticPct: number,
  hct: number,
  gender?: string | null
): { crc: number; rpi: number; maturationFactor: number; interpretation: string } | null {
  if (!Number.isFinite(reticPct) || !Number.isFinite(hct) || reticPct < 0 || hct <= 0) return null;
  const normalHct = normalizeClinicalGender(gender) === 'FEMALE' ? 42 : 45;
  const crc = roundTo(reticPct * (hct / normalHct), 2);
  let mf = 1.0;
  if (hct < 15) mf = 2.5;
  else if (hct < 25) mf = 2.0;
  else if (hct < 35) mf = 1.5;
  else mf = 1.0;
  const rpi = roundTo(crc / mf, 2);
  const interpretation =
    rpi >= 2.0
      ? 'Adequate bone marrow response / Hemolysis or Blood Loss (RPI >= 2.0)'
      : 'Hypoproliferative / Inadequate marrow response (RPI < 2.0)';
  return { crc, rpi, maturationFactor: mf, interpretation };
}

/**
 * ISTH Overt DIC Score
 */
export function calculateIsthDicScore(
  plt: number,
  ddimer: number,
  ptProlongSec: number,
  fibrinogenMgDl: number,
  pltUnit?: string | null
): { score: number; interpretation: string } | null {
  if (!Number.isFinite(plt) || !Number.isFinite(ddimer) || !Number.isFinite(ptProlongSec) || !Number.isFinite(fibrinogenMgDl)) {
    return null;
  }
  const pltNorm = toPlt10e9(plt, pltUnit);
  let score = 0;
  if (pltNorm < 50) score += 2;
  else if (pltNorm < 100) score += 1;
  // D-dimer ug/mL FEU: >= 4.0 strong (+3), >= 1.0 moderate (+2)
  if (ddimer >= 4.0) score += 3;
  else if (ddimer >= 1.0) score += 2;
  if (ptProlongSec >= 6) score += 2;
  else if (ptProlongSec >= 3) score += 1;
  if (fibrinogenMgDl < 100) score += 1;
  const interpretation = score >= 5 ? 'Compatible with Overt DIC (>= 5)' : 'Not suggestive of Overt DIC (< 5)';
  return { score, interpretation };
}

// ============================================================================
// 4. Analyte Slot Matcher (Strict ID / Code / Name Matching with Exclusions)
// ============================================================================

type AnalyteSlot =
  | 'TC' | 'HDL' | 'TG' | 'LDL' | 'VLDL' | 'NON_HDL' | 'TC_HDL' | 'LDL_HDL'
  | 'LDL_SAMPSON' | 'LDL_MARTIN' | 'REMNANT_C' | 'TG_HDL' | 'AIP' | 'AC_INDEX' | 'NHHR' | 'TYG'
  | 'APOB' | 'APOA1' | 'APO_RATIO' | 'APOB_LDL'
  | 'CK' | 'CKMB' | 'CKMB_RI'
  | 'TBIL' | 'DBIL' | 'IBIL' | 'DBIL_TBIL'
  | 'AST' | 'ALT' | 'ALP' | 'GGT' | 'LDH'
  | 'TP' | 'ALB' | 'GLOB' | 'AG_RATIO'
  | 'DE_RITIS' | 'FIB4' | 'APRI' | 'MELD' | 'MELD_NA' | 'MELD_3' | 'ALBI' | 'R_FACTOR' | 'GGT_ALP' | 'GPR' | 'MDF'
  | 'CREAT' | 'UREA' | 'BUN' | 'URIC' | 'CYSC'
  | 'EGFR' | 'EGFR_PED' | 'EGFR_CYSC' | 'EGFR_CRCYS' | 'EGFR_MDRD' | 'CRCL_CG' | 'CRCL_24H'
  | 'BUN_CREAT' | 'UREA_CREAT'
  | 'U_ALB' | 'U_PROT' | 'U_CREAT' | 'UACR' | 'UPCR'
  | 'U_NA' | 'U_K' | 'U_CL' | 'U_UREA' | 'U_CA' | 'U_UA' | 'U_PHOS' | 'U_OSM' | 'U_AMY'
  | 'FENA' | 'FEUREA' | 'FEK' | 'FEUA' | 'TRP' | 'UAG' | 'TTKG' | 'UCA_UCR' | 'UUA_UCR'
  | 'NA' | 'K' | 'CL' | 'HCO3' | 'CA' | 'CA_CORR' | 'CA_ION_EST' | 'PHOS' | 'MG' | 'CA_PO4'
  | 'ANION_GAP' | 'AG_CORR' | 'DELTA_RATIO' | 'DELTA_GAP' | 'NA_CORR' | 'NA_K'
  | 'OSM' | 'OSM_CALC' | 'TONICITY' | 'OSMGAP' | 'OSMGAP_ETOH' | 'ETHANOL'
  | 'PH' | 'PCO2' | 'PO2' | 'WINTER_CO2' | 'AA_GRAD' | 'PF_RATIO' | 'FWD'
  | 'FBS' | 'RBS' | 'HBA1C' | 'HBA1C_IFCC' | 'EAG' | 'INSULIN' | 'CPEP'
  | 'HOMA_IR' | 'HOMA_B' | 'HOMA_S' | 'QUICKI' | 'FGIR' | 'CPEP_GLU' | 'MATSUDA'
  | 'RBC' | 'HB' | 'HCT' | 'PLT' | 'WBC' | 'MCV' | 'MCH' | 'MCHC' | 'RDW' | 'RETIC' | 'NRBC'
  | 'NEUT_PCT' | 'LYMPH_PCT' | 'MONO_PCT' | 'EOS_PCT' | 'BASO_PCT'
  | 'ANC' | 'ALC' | 'AMC' | 'AEC' | 'ABC'
  | 'MENTZER' | 'RDWI' | 'GREEN_KING' | 'SHINE_LAL' | 'ENGLAND_FRASER' | 'SRIVASTAVA' | 'EHSANI'
  | 'CRC' | 'RPI' | 'ARC' | 'WBC_CORR'
  | 'NLR' | 'PLR' | 'MLR' | 'SII' | 'SIRI'
  | 'IRON' | 'TIBC' | 'UIBC' | 'TRF' | 'TSAT' | 'FERR' | 'STFR' | 'STFR_FERR'
  | 'PT' | 'INR' | 'PT_RATIO' | 'PT_ACT' | 'APTT' | 'APTT_RATIO' | 'ROSNER'
  | 'FIBRINOGEN' | 'DDIMER' | 'VWF_ACT' | 'VWF_AG' | 'VWF_RATIO' | 'DRVVT_RATIO' | 'APCR' | 'DIC_SCORE'
  | 'LH' | 'FSH' | 'LH_FSH' | 'TESTO' | 'SHBG' | 'FAI' | 'FREE_TESTO' | 'BIOTESTO'
  | 'E2' | 'PROG' | 'T_E2' | 'E2_P4' | 'ALDO' | 'RENIN' | 'ARR'
  | 'TSH' | 'FT4' | 'FT3' | 'TT4' | 'TT3' | 'FTI' | 'FT3_FT4' | 'TT3_TT4' | 'TSHI'
  | 'CORT_AM' | 'CORT_PM' | 'ACTH' | 'CORT_RATIO' | 'PTH' | 'PTH_CA' | 'CA_P' | 'TMSC'
  | 'PSA' | 'FPSA' | 'PSA_RATIO' | 'PHI' | 'PSAD' | 'PSAV' | 'PSADT' | 'CA125' | 'HE4' | 'ROMA' | 'CEA' | 'CA125_CEA'
  | 'CD4_CD8' | 'FLC_RATIO' | 'CSF_GLU' | 'CSF_GLU_R' | 'QALB' | 'CSF_IGG_IDX'
  | 'SAAG' | 'ASC_ALB' | 'ASC_PMN' | 'LIGHTS' | 'SEAG' | 'STOOL_OSM_GAP'
  | 'SFLT_PLGF' | 'PG_RATIO' | 'LACTATE' | 'LACT_PYR' | 'AMY' | 'ACCR' | 'C3' | 'C4' | 'C3_C4'
  | 'COPPER' | 'CERULO' | 'ZINC' | 'FREE_CU' | 'CU_ZN' | 'PHENYTOIN' | 'PHENY_CORR' | 'RHIG'
  | 'BMI' | 'BSA' | 'EPVS';

function normId(item: DerivedTestIdentity): string {
  return String(item.testId || item.test?.id || item.id || '').trim().toLowerCase();
}

function normCode(item: DerivedTestIdentity): string {
  return String(item.testCode || item.test?.code || item.code || '').trim().toUpperCase();
}

function normName(item: DerivedTestIdentity): string {
  return String(item.testName || item.test?.name || item.name || '').trim().toLowerCase();
}

export function identifyAnalyteSlot(item: DerivedTestIdentity): AnalyteSlot | null {
  const id = normId(item);
  const code = normCode(item);
  const name = normName(item);

  // --- EXACT CANONICAL IDs & CODES FIRST (Highest Precision, Zero False Positives) ---
  if (isHomaIrTest(item)) return 'HOMA_IR';
  if (id === 't-homa-b' || code === 'HOMA-B' || code === 'HOMAB') return 'HOMA_B';
  if (id === 't-homa-s' || code === 'HOMA-S' || code === 'HOMAS') return 'HOMA_S';
  if (id === 't-quicki' || code === 'QUICKI') return 'QUICKI';
  if (id === 't-fgir' || code === 'FGIR' || code === 'G/I') return 'FGIR';
  if (id === 't-cpep-glu-ratio' || code === 'CPEP/GLU') return 'CPEP_GLU';
  if (id === 't-matsuda' || code === 'MATSUDA') return 'MATSUDA';
  if (id === 't-eag' || code === 'EAG' || name.includes('estimated average glucose')) return 'EAG';
  if (id === 't-hba1c-ifcc' || code === 'HBA1C-IFCC') return 'HBA1C_IFCC';
  if (id === 't-hba1c' || code === 'HBA1C' || code === 'A1C') return 'HBA1C';
  if (isFastingGlucoseTest(item)) return 'FBS';
  if (id === 't-rbs' || id === 't-glu-r' || code === 'RBS' || code === 'GLU-R') return 'RBS';
  if (isFastingInsulinTest(item)) return 'INSULIN';
  if (id === 't-cpep' || code === 'CPEPTIDE' || code === 'C-PEPTIDE') return 'CPEP';

  // Lipids & Cardiac
  if (id === 't-ldl-sampson' || code === 'LDL-SAMPSON') return 'LDL_SAMPSON';
  if (id === 't-ldl-martin' || code === 'LDL-MARTIN') return 'LDL_MARTIN';
  if (id === 't-remnant-c' || code === 'REMNANT-C' || name.includes('remnant cholesterol')) return 'REMNANT_C';
  if (id === 't-tg-hdl-ratio' || code === 'TG/HDL' || code === 'TG-HDL' || code === 'TG-HDL-RATIO') return 'TG_HDL';
  if (id === 't-aip' || code === 'AIP' || name.includes('atherogenic index of plasma')) return 'AIP';
  if (id === 't-ac-index' || code === 'AC-INDEX' || name.includes('atherogenic coefficient')) return 'AC_INDEX';
  if (id === 't-nonhdl-hdl-ratio' || code === 'NHHR' || code === 'NONHDL/HDL') return 'NHHR';
  if (id === 't-tyg-index' || code === 'TYG-INDEX' || code === 'TYG') return 'TYG';
  if (id === 't-apob-ldl-ratio' || code === 'APOB/LDL') return 'APOB_LDL';
  if (id === 't-apo-ratio' || code === 'APO-RATIO' || code === 'APOB/APOA1') return 'APO_RATIO';
  if (id === 't-apo-b' || id === 't-apob' || code === 'APO-B' || code === 'APOB') return 'APOB';
  if (id === 't-apo-a1' || id === 't-apoa1' || code === 'APO-A1' || code === 'APOA1') return 'APOA1';
  if (id === 't-ckmb-ri' || code === 'CKMB-RI' || name.includes('ck-mb relative index')) return 'CKMB_RI';
  if (id === 't-ckmb-2' || id === 't-ckmb' || code === 'CK-MB' || code === 'CKMB') return 'CKMB';
  if (id === 't-ck' || code === 'CK' || code === 'CPK') return 'CK';
  if (
    id === LIPID_CATALOG_IDS.TC_HDL_RATIO ||
    id === 't-cholratio' ||
    code === 'TC/HDL' ||
    code === 'CHOL/HDL' ||
    code === 'CHOLRATIO' ||
    code === 'TC_HDL_RATIO' ||
    code === 'RISK' ||
    code === 'RISK-RATIO' ||
    code === 'RISK-FACTOR' ||
    code === 'RISK1' ||
    code === 'RISK-1' ||
    code === 'CRR' ||
    code === 'CRI-I' ||
    code === 'CRI1' ||
    code === 'CASTELLI-I' ||
    code === 'CASTELLI-1' ||
    name.includes('tc/hdl') ||
    name.includes('cholesterol/hdl') ||
    name === 'risk' ||
    name === 'risk ratio' ||
    name === 'risk factor' ||
    name === 'lipid risk' ||
    name === 'lipid risk ratio' ||
    name === 'cardiac risk ratio' ||
    (name.includes('castelli risk index i') && !name.includes('castelli risk index ii'))
  ) return 'TC_HDL';
  if (
    id === LIPID_CATALOG_IDS.LDL_HDL_RATIO ||
    code === 'LDL/HDL' ||
    code === 'LDL_HDL_RATIO' ||
    code === 'RISK2' ||
    code === 'RISK-2' ||
    code === 'CRI-II' ||
    code === 'CRI2' ||
    code === 'CASTELLI-II' ||
    code === 'CASTELLI-2' ||
    name.includes('ldl/hdl') ||
    name.includes('castelli risk index ii')
  ) return 'LDL_HDL';
  if (id === LIPID_CATALOG_IDS.NON_HDL || code === 'NON-HDL' || code === 'NON_HDL' || code === 'NONHDL' || name.includes('non-hdl')) return 'NON_HDL';
  if (id === LIPID_CATALOG_IDS.VLDL || code === 'VLDL' || code === 'VLDL-C') return 'VLDL';
  if (id === LIPID_CATALOG_IDS.LDL || code === 'LDL' || code === 'LDL-C' || code === 'LDLC') return 'LDL';
  if (id === LIPID_CATALOG_IDS.HDL || code === 'HDL' || code === 'HDL-C' || code === 'HDLC') return 'HDL';
  if (id === LIPID_CATALOG_IDS.TC || code === 'CHOL' || code === 'TC' || code === 'CHOL-TOTAL' || name === 'total cholesterol') return 'TC';
  if (id === LIPID_CATALOG_IDS.TG || code === 'TG' || code === 'TRIG' || code === 'TRIGLYCERIDES') return 'TG';

  // Liver & Fibrosis
  if (id === 'cmt8fowsm0011ijmdf13h2j70' || id === 't-ibil' || code === 'INDIR-BIL' || code === 'IBIL' || code === 'I.BIL' || code === 'BIL-I' || name.includes('indirect bilirubin')) return 'IBIL';
  if (id === 't-dbil-tbil-ratio' || code === 'DBIL/TBIL') return 'DBIL_TBIL';
  if (id === 't-dirbil' || id === 't-dbil' || code === 'DIR-BIL' || code === 'DBIL' || code === 'D.BIL' || code === 'BIL-D' || (name.includes('direct bilirubin') && !name.includes('indirect'))) return 'DBIL';
  if (id === 't-tsb' || id === 't-tbil' || code === 'TSB' || code === 'TBIL' || code === 'T.BIL' || code === 'BIL-T' || (name.includes('total bilirubin') && !name.includes('ratio'))) return 'TBIL';
  if (id === 't-de-ritis' || code === 'AST/ALT' || code === 'DE-RITIS' || name.includes('de ritis')) return 'DE_RITIS';
  if (id === 't-fib-4' || code === 'FIB-4' || code === 'FIB4') return 'FIB4';
  if (id === 't-apri' || code === 'APRI') return 'APRI';
  if (id === 't-meld-3' || code === 'MELD-3' || code === 'MELD3') return 'MELD_3';
  if (id === 't-meld-na' || code === 'MELD-NA') return 'MELD_NA';
  if (id === 't-meld' || code === 'MELD') return 'MELD';
  if (id === 't-albi' || code === 'ALBI') return 'ALBI';
  if (id === 't-r-factor' || code === 'R-FACTOR') return 'R_FACTOR';
  if (id === 't-ggt-alp-ratio' || code === 'GGT/ALP') return 'GGT_ALP';
  if (id === 't-gpr' || code === 'GPR') return 'GPR';
  if (id === 't-mdf' || code === 'MDF') return 'MDF';
  if (id === 't-ag-ratio' || id === 't-agr' || code === 'AG-RATIO' || code === 'AGR' || code === 'A/G' || name.includes('albumin/globulin') || name.includes('albumin / globulin')) return 'AG_RATIO';
  if (id === 't-glob' || code === 'GLOB' || name === 'globulin') return 'GLOB';
  if (id === 't-tp' || code === 'TP' || (name === 'total protein' || name === 'serum total protein')) return 'TP';
  if (id === 't-alb' || code === 'ALB' || name === 'albumin' || name === 'serum albumin') return 'ALB';
  if (id === 't-ast' || id === 't-got' || code === 'AST' || code === 'GOT' || code === 'SGOT') return 'AST';
  if (id === 't-alt' || id === 't-gpt' || code === 'ALT' || code === 'GPT' || code === 'SGPT') return 'ALT';
  if (id === 't-alp' || code === 'ALP') return 'ALP';
  if (id === 't-ggt' || code === 'GGT') return 'GGT';
  if (id === 't-ldh' || code === 'LDH') return 'LDH';

  // Renal & Urine
  if (id === 't-egfr-ped' || code === 'EGFR-PED' || code === 'SCHWARTZ') return 'EGFR_PED';
  if (id === 't-egfr-crcys' || code === 'EGFR-CRCYS') return 'EGFR_CRCYS';
  if (id === 't-egfr-cysc' || code === 'EGFR-CYSC') return 'EGFR_CYSC';
  if (id === 't-egfr-mdrd' || code === 'EGFR-MDRD') return 'EGFR_MDRD';
  if (id === 't-egfr' || code === 'EGFR' || name === 'estimated gfr' || name.startsWith('estimated gfr (egfr)')) return 'EGFR';
  if (id === 't-crcl-cg' || code === 'CRCL-CG') return 'CRCL_CG';
  if (id === 't-cr-clear' || id === 't-clearance' || id === 't-ucreat24' || code === 'CR-CLEAR' || code === 'CLEARANCE' || code === 'UCREAT24') return 'CRCL_24H';
  if (id === 't-bun-creat-ratio' || code === 'BUN/CREAT') return 'BUN_CREAT';
  if (id === 't-urea-creat-ratio' || code === 'UREA/CREAT') return 'UREA_CREAT';
  if (id === 't-uacr' || code === 'UACR' || code === 'ACR') return 'UACR';
  if (id === 't-upcr' || code === 'UPCR' || code === 'PCR') return 'UPCR';
  if (id === 't-fena' || code === 'FENA') return 'FENA';
  if (id === 't-feurea' || code === 'FEUREA') return 'FEUREA';
  if (id === 't-fek' || code === 'FEK') return 'FEK';
  if (id === 't-feua' || code === 'FEUA') return 'FEUA';
  if (id === 't-trp' || code === 'TRP' || code === 'FEPO4') return 'TRP';
  if (id === 't-uag' || code === 'UAG') return 'UAG';
  if (id === 't-ttkg' || code === 'TTKG') return 'TTKG';
  if (id === 't-uca-ucr-ratio' || code === 'UCA/UCR') return 'UCA_UCR';
  if (id === 't-uua-ucr-ratio' || code === 'UUA/UCR') return 'UUA_UCR';
  if (id === 't-cysc' || code === 'CYSC') return 'CYSC';
  if (id === 't-creat' || code === 'CREAT' || code === 'CREA' || code === 'CREATININE' || (name.includes('serum creatinine') && !name.includes('ratio') && !name.includes('clearance'))) return 'CREAT';
  if (id === 't-urea' || code === 'UREA' || name === 'blood urea' || name === 'serum urea') return 'UREA';
  if (id === 't-bun' || code === 'BUN') return 'BUN';
  if (id === 't-uric' || id === 't-ua' || code === 'URIC' || code === 'UA') return 'URIC';
  if (id === 't-malb' || code === 'MALB' || code === 'U-ALB' || code === 'UALB') return 'U_ALB';
  if (id === 't-urine-prot' || id === 't-uprot24' || id === 't-u-prot-24h' || code === 'URINE-PROT' || code === 'UPROT24' || code === 'U-PROT-24H' || code === 'U-PROT' || code === 'UPROT') return 'U_PROT';
  if (code === 'U-CREAT' || code === 'UCREAT' || code === 'U-CR' || code === 'UCR' || (name.includes('urine creatinine') && !name.includes('clearance') && !name.includes('ratio'))) return 'U_CREAT';
  if (id === 't-una24' || code === 'UNA24' || code === 'U-NA' || code === 'UNA') return 'U_NA';
  if (id === 't-uk24' || code === 'UK24' || code === 'U-K' || code === 'UK') return 'U_K';
  if (id === 't-ucl24' || code === 'UCL24' || code === 'U-CL' || code === 'UCL') return 'U_CL';
  if (id === 't-uurea24' || code === 'UUREA24' || code === 'U-UREA' || code === 'UUREA') return 'U_UREA';
  if (id === 't-uca24' || code === 'UCA24' || code === 'U-CA' || code === 'UCA') return 'U_CA';
  if (id === 't-uua24' || code === 'UUA24' || code === 'U-UA' || code === 'UUA') return 'U_UA';
  if (id === 't-uphos24' || id === 't-u-phos-24h' || code === 'UPHOS24' || code === 'U-PHOS-24H' || code === 'U-PHOS' || code === 'UPHOS') return 'U_PHOS';
  if (id === 't-osm-urine' || code === 'OSM-URINE' || code === 'U-OSM' || code === 'UOSM') return 'U_OSM';
  if (id === 't-amy-urine' || code === 'AMY-URINE' || code === 'U-AMY' || code === 'UAMY') return 'U_AMY';

  // Electrolytes, Acid-Base & ABG
  if (id === 't-corr-ca' || id === 't-ca-corr' || code === 'CORR-CA' || code === 'CA-CORR' || name.includes('corrected calcium')) return 'CA_CORR';
  if (id === 't-ca-ion-est' || code === 'CA-ION-EST') return 'CA_ION_EST';
  if (id === 't-ca-po4' || code === 'CA-PO4' || code === 'CAXP') return 'CA_PO4';
  if (id === 't-ag-corr' || code === 'AG-CORR') return 'AG_CORR';
  if (id === 't-delta-ratio' || code === 'DELTA-RATIO') return 'DELTA_RATIO';
  if (id === 't-delta-gap' || code === 'DELTA-GAP') return 'DELTA_GAP';
  if (id === 't-angap' || code === 'ANGAP' || code === 'ANION-GAP' || name === 'anion gap') return 'ANION_GAP';
  if (id === 't-na-corr' || code === 'NA-CORR' || name.includes('corrected sodium')) return 'NA_CORR';
  if (id === 't-na-k-ratio' || code === 'NA/K') return 'NA_K';
  if (id === 't-osm-calc' || code === 'OSM-CALC') return 'OSM_CALC';
  if (id === 't-tonicity' || code === 'TONICITY') return 'TONICITY';
  if (id === 't-osmgap-etoh' || code === 'OSMGAP-ETOH') return 'OSMGAP_ETOH';
  if (id === 't-osmgap' || code === 'OSMGAP' || name === 'osmolal gap') return 'OSMGAP';
  if (id === 't-osm' || code === 'OSM' || name === 'serum osmolality') return 'OSM';
  if (id === 't-ethanol-b' || id === 't-etoh' || code === 'ETHANOL-B' || code === 'ETOH') return 'ETHANOL';
  if (id === 't-winter-co2' || code === 'WINTER-CO2') return 'WINTER_CO2';
  if (id === 't-aa-grad' || code === 'AA-GRAD') return 'AA_GRAD';
  if (id === 't-pf-ratio' || code === 'PF-RATIO') return 'PF_RATIO';
  if (id === 't-fwd' || code === 'FWD') return 'FWD';
  if (id === 't-na' || code === 'NA' || code === 'NA+') return 'NA';
  if (id === 't-k' || code === 'K' || code === 'K+') return 'K';
  if (id === 't-cl' || code === 'CL' || code === 'CL-') return 'CL';
  if (id === 't-hco3' || code === 'HCO3' || code === 'CO2') return 'HCO3';
  if (id === 't-ca' || id === 't-calc' || code === 'CA' || code === 'CALC' || name === 'total calcium' || name === 'total serum calcium') return 'CA';
  if (id === 't-phos' || code === 'PHOS') return 'PHOS';
  if (id === 't-mg' || code === 'MG') return 'MG';
  if (id === 't-ph' || code === 'PH') return 'PH';
  if (id === 't-pco2' || code === 'PCO2') return 'PCO2';
  if (id === 't-po2' || code === 'PO2') return 'PO2';

  // Hematology, Anemia & Inflammation
  if (id === 't-mentzer' || code === 'MENTZER') return 'MENTZER';
  if (id === 't-rdwi' || code === 'RDWI') return 'RDWI';
  if (id === 't-green-king' || code === 'GREEN-KING') return 'GREEN_KING';
  if (id === 't-shine-lal' || code === 'SHINE-LAL') return 'SHINE_LAL';
  if (id === 't-england-fraser' || code === 'ENGLAND-FRASER') return 'ENGLAND_FRASER';
  if (id === 't-srivastava' || code === 'SRIVASTAVA') return 'SRIVASTAVA';
  if (id === 't-ehsani' || code === 'EHSANI') return 'EHSANI';
  if (id === 't-crc' || code === 'CRC') return 'CRC';
  if (id === 't-rpi' || code === 'RPI') return 'RPI';
  if (id === 't-arc' || code === 'ARC') return 'ARC';
  if (id === 't-wbc-corr' || code === 'WBC-CORR') return 'WBC_CORR';
  if (id === 't-nlr' || code === 'NLR') return 'NLR';
  if (id === 't-plr' || code === 'PLR') return 'PLR';
  if (id === 't-mlr' || code === 'MLR') return 'MLR';
  if (id === 't-sii' || code === 'SII') return 'SII';
  if (id === 't-siri' || code === 'SIRI') return 'SIRI';
  if (id === 't-stfr-ferr' || code === 'STFR-FERR') return 'STFR_FERR';
  if (id === 't-abs-neut' || code === 'ABS-NEUT' || code === 'ANC') return 'ANC';
  if (id === 't-abs-lym' || code === 'ABS-LYM' || code === 'ALC') return 'ALC';
  if (id === 't-abs-mono' || code === 'ABS-MONO' || code === 'AMC') return 'AMC';
  if (id === 't-abs-eos' || code === 'ABS-EOS' || code === 'AEC') return 'AEC';
  if (id === 't-abs-baso' || code === 'ABS-BASO' || code === 'ABC') return 'ABC';
  if (id === 't-mcv' || code === 'MCV') return 'MCV';
  if (id === 't-mch' || code === 'MCH') return 'MCH';
  if (id === 't-mchc' || code === 'MCHC') return 'MCHC';
  if (id === 't-rdw' || code === 'RDW' || code === 'RDW-CV') return 'RDW';
  if (id === 't-hb' || id === 'cmv3ykkqf0000tlzdlj2uzkep' || code === 'HB' || code === 'HGB') return 'HB';
  if (id === 'cmu8t1io60003ggs4wegn8m0a' || code === 'HCT' || code === 'PCV') return 'HCT';
  if (id === 'cmu8t1inj0001ggs4iqj7la41' || code === 'RBC') return 'RBC';
  if (id === 'cmu8t1im70000ggs4ngieis4e' || code === 'WBC') return 'WBC';
  if (id === 't-plt' || code === 'PLT') return 'PLT';
  if (id === 't-retic' || id === 't-retic-count' || code === 'RETIC' || code === 'RETIC-COUNT') return 'RETIC';
  if (id === 't-nrbc' || code === 'NRBC') return 'NRBC';
  if (code === 'NEUT%' || code === 'NEUT' || code === 'NEUTROPHILS') return 'NEUT_PCT';
  if (code === 'LYMPH%' || code === 'LYM%' || code === 'LYMPH' || code === 'LYMPHOCYTES') return 'LYMPH_PCT';
  if (code === 'MONO%' || code === 'MONOCYTES' || (code === 'MONO' && id !== 't-mono' && !name.includes('heterophile') && !name.includes('monospot') && !name.includes('paul-bunnell'))) return 'MONO_PCT';
  if (code === 'EOS%' || code === 'EOS' || code === 'EOSINOPHILS') return 'EOS_PCT';
  if (code === 'BASO%' || code === 'BASO' || code === 'BASOPHILS') return 'BASO_PCT';
  if (id === 't-tsat' || code === 'TSAT') return 'TSAT';
  if (id === 't-tibc' || code === 'TIBC') return 'TIBC';
  if (id === 't-uibc' || code === 'UIBC') return 'UIBC';
  if (id === 't-trf' || code === 'TRF') return 'TRF';
  if (id === 't-iron' || code === 'IRON' || code === 'SI') return 'IRON';
  if (id === 't-ferr' || id === 't-fer' || code === 'FERR' || code === 'FER' || code === 'FERRITIN') return 'FERR';
  if (id === 't-stfr' || code === 'STFR') return 'STFR';

  // Coagulation
  if (id === 't-inr' || code === 'INR') return 'INR';
  if (id === 't-pt-ratio' || code === 'PT-RATIO') return 'PT_RATIO';
  if (id === 't-pt-act' || code === 'PT-ACT') return 'PT_ACT';
  if (id === 't-pt' || code === 'PT' || code === 'PT-INR') return 'PT';
  if (id === 't-aptt-ratio' || code === 'APTT-RATIO') return 'APTT_RATIO';
  if (id === 't-aptt' || id === 't-ptt' || code === 'APTT' || code === 'PTT') return 'APTT';
  if (id === 't-rosner-idx' || code === 'ROSNER-IDX' || code === 'ROSNER') return 'ROSNER';
  if (id === 't-fib' || code === 'FIB' || code === 'FIBRINOGEN') return 'FIBRINOGEN';
  if (id === 't-ddimer' || code === 'DDIMER' || code === 'D-DIMER') return 'DDIMER';
  if (id === 't-vwf-ratio' || code === 'VWF-RATIO') return 'VWF_RATIO';
  if (id === 't-vwf-act' || code === 'VWF-ACT') return 'VWF_ACT';
  if (id === 't-vwf-ag' || code === 'VWF-AG') return 'VWF_AG';
  if (id === 't-drvvt-sc' || code === 'DRVVT-SC') return 'DRVVT_RATIO';
  if (id === 't-apcr' || code === 'APCR') return 'APCR';
  if (id === 't-dic-score' || code === 'DIC-SCORE') return 'DIC_SCORE';

  // Endocrinology, Thyroid & Reproductive
  if (id === 't-lh-fsh-ratio' || code === 'LH/FSH') return 'LH_FSH';
  if (id === 't-lh' || code === 'LH') return 'LH';
  if (id === 't-fsh' || code === 'FSH') return 'FSH';
  if (id === 't-fai' || code === 'FAI') return 'FAI';
  if (id === 't-free-testo' || code === 'FREE-TESTO') return 'FREE_TESTO';
  if (id === 't-biotesto' || code === 'BIOTESTO') return 'BIOTESTO';
  if (id === 't-testo' || code === 'TESTO' || code === 'TESTOSTERONE') return 'TESTO';
  if (id === 't-shbg' || code === 'SHBG') return 'SHBG';
  if (id === 't-t-e2-ratio' || code === 'T/E2') return 'T_E2';
  if (id === 't-e2-p4-ratio' || code === 'E2/P4') return 'E2_P4';
  if (id === 't-e2' || code === 'E2') return 'E2';
  if (id === 't-prog' || id === 't-prg' || code === 'PROG' || code === 'PRG') return 'PROG';
  if (id === 't-arr' || code === 'ARR') return 'ARR';
  if (id === 't-aldo' || id === 't-aldo-s' || code === 'ALDO' || code === 'ALDO-S') return 'ALDO';
  if (id === 't-renin' || id === 't-renin-dir' || code === 'RENIN' || code === 'RENIN-DIR') return 'RENIN';
  if (id === 't-fti' || code === 'FTI') return 'FTI';
  if (id === 't-ft3-ft4-ratio' || code === 'FT3/FT4') return 'FT3_FT4';
  if (id === 't-tt3-tt4-ratio' || code === 'TT3/TT4') return 'TT3_TT4';
  if (id === 't-tshi' || code === 'TSHI') return 'TSHI';
  if (id === 't-tsh' || code === 'TSH') return 'TSH';
  if (id === 't-ft4' || code === 'FT4') return 'FT4';
  if (id === 't-ft3' || code === 'FT3') return 'FT3';
  if (id === 't-tt4' || code === 'TT4' || code === 'T4') return 'TT4';
  if (id === 't-tt3' || code === 'TT3' || code === 'T3') return 'TT3';
  if (id === 't-cort-ratio' || code === 'CORT-RATIO') return 'CORT_RATIO';
  if (id === 't-cort-am' || code === 'CORT-AM') return 'CORT_AM';
  if (id === 't-cort-pm' || code === 'CORT-PM') return 'CORT_PM';
  if (id === 't-acth' || code === 'ACTH') return 'ACTH';
  if (id === 't-pth-ca-ratio' || code === 'PTH/CA') return 'PTH_CA';
  if (id === 't-ca-p-ratio' || code === 'CA/P') return 'CA_P';
  if (id === 't-pth' || code === 'PTH') return 'PTH';
  if (id === 't-tmsc' || code === 'TMSC') return 'TMSC';

  // Tumor Markers
  if (id === 't-psa-r' || code === 'PSA-R' || code === 'FPSA/PSA') return 'PSA_RATIO';
  if (id === 't-phi' || code === 'PHI') return 'PHI';
  if (id === 't-psad' || code === 'PSAD') return 'PSAD';
  if (id === 't-psav' || code === 'PSAV') return 'PSAV';
  if (id === 't-psadt' || code === 'PSADT') return 'PSADT';
  if (id === 't-fpsa' || id === 't-psa-free' || code === 'FPSA' || code === 'PSA-FREE') return 'FPSA';
  if (id === 't-psa' || id === 't-psa-scr' || code === 'PSA' || code === 'PSA-TOT') return 'PSA';
  if (id === 't-roma-index' || id === 't-roma' || code === 'ROMA-INDEX' || code === 'ROMA') return 'ROMA';
  if (id === 't-ca125-cea-ratio' || code === 'CA125/CEA') return 'CA125_CEA';
  if (id === 't-ca125' || code === 'CA125' || code === 'CA-125') return 'CA125';
  if (id === 't-he4' || code === 'HE4') return 'HE4';
  if (id === 't-cea' || code === 'CEA') return 'CEA';

  // Immunology & Body Fluids
  if (id === 't-fc-cd4cd8' || code === 'FC-CD4CD8' || code === 'CD4/CD8') return 'CD4_CD8';
  if (id === 't-flc' || code === 'FLC') return 'FLC_RATIO';
  if (id === 't-csf-glu-ratio' || code === 'CSF-GLU-R') return 'CSF_GLU_R';
  if (id === 't-csf-glu' || code === 'CSF-GLU') return 'CSF_GLU';
  if (id === 't-qalb' || code === 'QALB') return 'QALB';
  if (id === 't-igg-idx' || code === 'IGG-IDX') return 'CSF_IGG_IDX';
  if (id === 't-asc-alb' || code === 'ASC-ALB' || code === 'SAAG') return 'SAAG';
  if (id === 't-asc-pmn' || code === 'ASC-PMN') return 'ASC_PMN';
  if (id === 't-pleur-prot' || code === 'PLEUR-PROT') return 'LIGHTS';
  if (id === 't-seag' || code === 'SEAG') return 'SEAG';
  if (id === 't-stool-ph2' || code === 'STOOL-PH2') return 'STOOL_OSM_GAP';
  if (id === 't-plgf' || code === 'PLGF' || code === 'SFLT1/PLGF') return 'SFLT_PLGF';
  if (id === 't-pg-ratio' || code === 'PG-RATIO') return 'PG_RATIO';
  if (id === 't-lact-pyr' || code === 'LACT-PYR') return 'LACT_PYR';
  if (id === 't-lactate-pl' || id === 't-lact' || code === 'LACTATE-PL' || code === 'LACT') return 'LACTATE';
  if (id === 't-amy' || code === 'AMY') return 'AMY';
  if (id === 't-accr' || code === 'ACCR') return 'ACCR';
  if (id === 't-c3-c4-ratio' || code === 'C3/C4') return 'C3_C4';
  if (id === 't-c3' || code === 'C3') return 'C3';
  if (id === 't-c4' || code === 'C4') return 'C4';

  // Trace Elements, Toxicology, TDM & General
  if (id === 't-free-cu' || code === 'FREE-CU') return 'FREE_CU';
  if (id === 't-cu-zn-ratio' || code === 'CU/ZN') return 'CU_ZN';
  if (id === 't-copper' || code === 'COPPER') return 'COPPER';
  if (id === 't-ceruloplas' || id === 't-ceru' || code === 'CERULOPLAS' || code === 'CERU') return 'CERULO';
  if (id === 't-zinc' || code === 'ZINC') return 'ZINC';
  if (id === 't-pheny-corr' || code === 'PHENY-CORR') return 'PHENY_CORR';
  if (id === 't-phenytoin' || code === 'PHENYTOIN') return 'PHENYTOIN';
  if (id === 't-rhig' || code === 'RHIG') return 'RHIG';
  if (id === 't-bmi' || code === 'BMI') return 'BMI';
  if (id === 't-bsa' || code === 'BSA') return 'BSA';
  if (id === 't-epvs' || code === 'EPVS') return 'EPVS';

  return null;
}

// ============================================================================
// 5. Formula Metadata Registry (Used by UI Calculator Popover & Tooltips)
// ============================================================================

const FORMULA_METADATA_BY_SLOT: Partial<Record<AnalyteSlot, ClinicalFormulaMetadata>> = {
  // Lipids & Cardiac
  LDL: {
    formulaId: 'LDL',
    label: 'LDL Cholesterol (Friedewald)',
    arabicLabel: 'الكوليسترول الضار (فريدووالد)',
    expression: 'TC - HDL - (TG / 5) [mg/dL] | TG / 2.2 [mmol/L]',
    category: 'Lipid Profile & Cardiac',
    bidirectional: true,
    helperFields: [
      { key: 'tc', label: 'TC', unit: 'mg/dL', placeholder: '200' },
      { key: 'hdl', label: 'HDL', unit: 'mg/dL', placeholder: '50' },
      { key: 'tg', label: 'TG', unit: 'mg/dL', placeholder: '150' },
    ],
  },
  LDL_SAMPSON: {
    formulaId: 'LDL_SAMPSON',
    label: 'LDL Cholesterol (Sampson / NIH 2020)',
    arabicLabel: 'الكوليسترول الضار (سامبسون)',
    expression: 'TC/0.948 - HDL/0.971 - (TG/8.56 + TG×NonHDL/2140 - TG²/16100) - 9.44',
    category: 'Lipid Profile & Cardiac',
    helperFields: [
      { key: 'tc', label: 'TC', unit: 'mg/dL', placeholder: '200' },
      { key: 'hdl', label: 'HDL', unit: 'mg/dL', placeholder: '50' },
      { key: 'tg', label: 'TG', unit: 'mg/dL', placeholder: '450' },
    ],
  },
  LDL_MARTIN: {
    formulaId: 'LDL_MARTIN',
    label: 'LDL Cholesterol (Martin-Hopkins)',
    arabicLabel: 'الكوليسترول الضار (مارتن-هوبكنز)',
    expression: 'TC - HDL - (TG / Adjustable Factor)',
    category: 'Lipid Profile & Cardiac',
    helperFields: [
      { key: 'tc', label: 'TC', unit: 'mg/dL', placeholder: '180' },
      { key: 'hdl', label: 'HDL', unit: 'mg/dL', placeholder: '50' },
      { key: 'tg', label: 'TG', unit: 'mg/dL', placeholder: '220' },
    ],
  },
  VLDL: {
    formulaId: 'VLDL',
    label: 'VLDL Cholesterol',
    arabicLabel: 'كوليسترول VLDL',
    expression: 'TG / 5 [mg/dL] | TG / 2.2 [mmol/L]',
    category: 'Lipid Profile & Cardiac',
    helperFields: [{ key: 'tg', label: 'TG', unit: 'mg/dL', placeholder: '150' }],
  },
  NON_HDL: {
    formulaId: 'NON_HDL',
    label: 'Non-HDL Cholesterol',
    arabicLabel: 'الكوليسترول غير عالي الكثافة',
    expression: 'TC - HDL',
    category: 'Lipid Profile & Cardiac',
    helperFields: [
      { key: 'tc', label: 'TC', unit: 'mg/dL', placeholder: '200' },
      { key: 'hdl', label: 'HDL', unit: 'mg/dL', placeholder: '50' },
    ],
  },
  TC_HDL: {
    formulaId: 'TC_HDL',
    label: 'TC / HDL Risk Ratio (Castelli I)',
    arabicLabel: 'نسبة خطورة الكوليسترول الكلي إلى HDL (Risk)',
    expression: 'TC / HDL',
    category: 'Lipid Profile & Cardiac',
    helperFields: [
      { key: 'tc', label: 'TC', unit: 'mg/dL', placeholder: '200' },
      { key: 'hdl', label: 'HDL', unit: 'mg/dL', placeholder: '50' },
    ],
  },
  LDL_HDL: {
    formulaId: 'LDL_HDL',
    label: 'LDL / HDL Risk Ratio (Castelli II)',
    arabicLabel: 'نسبة خطورة LDL إلى HDL (Risk)',
    expression: 'LDL / HDL',
    category: 'Lipid Profile & Cardiac',
    helperFields: [
      { key: 'ldl', label: 'LDL', unit: 'mg/dL', placeholder: '120' },
      { key: 'hdl', label: 'HDL', unit: 'mg/dL', placeholder: '50' },
    ],
  },
  REMNANT_C: {
    formulaId: 'REMNANT_C',
    label: 'Remnant Cholesterol',
    arabicLabel: 'الكوليسترول المتبقي',
    expression: 'TC - HDL - LDL',
    category: 'Lipid Profile & Cardiac',
    helperFields: [
      { key: 'tc', label: 'TC', unit: 'mg/dL', placeholder: '210' },
      { key: 'hdl', label: 'HDL', unit: 'mg/dL', placeholder: '45' },
      { key: 'ldl', label: 'LDL', unit: 'mg/dL', placeholder: '130' },
    ],
  },
  TG_HDL: {
    formulaId: 'TG_HDL',
    label: 'TG / HDL Ratio',
    arabicLabel: 'نسبة الدهون الثلاثية إلى HDL',
    expression: 'TG / HDL',
    category: 'Lipid Profile & Cardiac',
    helperFields: [
      { key: 'tg', label: 'TG', unit: 'mg/dL', placeholder: '150' },
      { key: 'hdl', label: 'HDL', unit: 'mg/dL', placeholder: '50' },
    ],
  },
  AIP: {
    formulaId: 'AIP',
    label: 'Atherogenic Index of Plasma (AIP)',
    arabicLabel: 'مؤشر تصلب البلازما',
    expression: 'log10(TG [mmol/L] / HDL [mmol/L])',
    category: 'Lipid Profile & Cardiac',
    helperFields: [
      { key: 'tg', label: 'TG', unit: 'mg/dL', placeholder: '150' },
      { key: 'hdl', label: 'HDL', unit: 'mg/dL', placeholder: '50' },
    ],
  },
  AC_INDEX: {
    formulaId: 'AC_INDEX',
    label: 'Atherogenic Coefficient (AC)',
    arabicLabel: 'معامل التصلب الشرياني',
    expression: '(TC - HDL) / HDL',
    category: 'Lipid Profile & Cardiac',
    helperFields: [
      { key: 'tc', label: 'TC', unit: 'mg/dL', placeholder: '200' },
      { key: 'hdl', label: 'HDL', unit: 'mg/dL', placeholder: '50' },
    ],
  },
  NHHR: {
    formulaId: 'NHHR',
    label: 'Non-HDL / HDL Ratio (NHHR)',
    arabicLabel: 'نسبة Non-HDL إلى HDL',
    expression: 'Non-HDL / HDL',
    category: 'Lipid Profile & Cardiac',
    helperFields: [
      { key: 'tc', label: 'TC', unit: 'mg/dL', placeholder: '200' },
      { key: 'hdl', label: 'HDL', unit: 'mg/dL', placeholder: '50' },
    ],
  },
  TYG: {
    formulaId: 'TYG',
    label: 'Triglyceride-Glucose Index (TyG)',
    arabicLabel: 'مؤشر الدهون الثلاثية والغلوكوز',
    expression: 'ln((TG [mg/dL] × FBS [mg/dL]) / 2)',
    category: 'Lipid Profile & Cardiac',
    helperFields: [
      { key: 'tg', label: 'TG', unit: 'mg/dL', placeholder: '150' },
      { key: 'fbs', label: 'FBS', unit: 'mg/dL', placeholder: '95' },
    ],
  },
  APO_RATIO: {
    formulaId: 'APO_RATIO',
    label: 'Apolipoprotein B / A1 Ratio',
    arabicLabel: 'نسبة Apo B إلى Apo A1',
    expression: 'Apo B / Apo A1',
    category: 'Lipid Profile & Cardiac',
    helperFields: [
      { key: 'apob', label: 'Apo B', unit: 'mg/dL', placeholder: '95' },
      { key: 'apoa1', label: 'Apo A1', unit: 'mg/dL', placeholder: '140' },
    ],
  },
  APOB_LDL: {
    formulaId: 'APOB_LDL',
    label: 'ApoB / LDL-C Ratio',
    arabicLabel: 'نسبة ApoB إلى LDL',
    expression: 'Apo B [mg/dL] / LDL [mg/dL]',
    category: 'Lipid Profile & Cardiac',
    helperFields: [
      { key: 'apob', label: 'Apo B', unit: 'mg/dL', placeholder: '95' },
      { key: 'ldl', label: 'LDL', unit: 'mg/dL', placeholder: '110' },
    ],
  },
  CKMB_RI: {
    formulaId: 'CKMB_RI',
    label: 'CK-MB Relative Index',
    arabicLabel: 'المؤشر النسبي لإنزيم القلب CK-MB',
    expression: '(CK-MB / Total CK) × 100',
    category: 'Lipid Profile & Cardiac',
    helperFields: [
      { key: 'ckmb', label: 'CK-MB', unit: 'U/L', placeholder: '18' },
      { key: 'ck', label: 'Total CK', unit: 'U/L', placeholder: '200' },
    ],
  },

  // Liver & Fibrosis
  IBIL: {
    formulaId: 'IBIL',
    label: 'Indirect Bilirubin',
    arabicLabel: 'البيليروبين غير المباشر',
    expression: 'Total Bilirubin - Direct Bilirubin',
    category: 'Liver Function',
    helperFields: [
      { key: 'tbil', label: 'Total Bil', unit: 'mg/dL', placeholder: '1.2' },
      { key: 'dbil', label: 'Direct Bil', unit: 'mg/dL', placeholder: '0.3' },
    ],
  },
  DBIL_TBIL: {
    formulaId: 'DBIL_TBIL',
    label: 'Direct / Total Bilirubin Ratio (%)',
    arabicLabel: 'نسبة البيليروبين المباشر إلى الكلي',
    expression: '(Direct Bilirubin / Total Bilirubin) × 100',
    category: 'Liver Function',
    helperFields: [
      { key: 'dbil', label: 'Direct Bil', unit: 'mg/dL', placeholder: '0.4' },
      { key: 'tbil', label: 'Total Bil', unit: 'mg/dL', placeholder: '2.0' },
    ],
  },
  GLOB: {
    formulaId: 'GLOB',
    label: 'Globulin',
    arabicLabel: 'الغلوبيولين',
    expression: 'Total Protein - Albumin',
    category: 'Liver Function',
    helperFields: [
      { key: 'tp', label: 'Total Protein', unit: 'g/dL', placeholder: '7.2' },
      { key: 'alb', label: 'Albumin', unit: 'g/dL', placeholder: '4.4' },
    ],
  },
  AG_RATIO: {
    formulaId: 'AG_RATIO',
    label: 'Albumin / Globulin Ratio (A/G)',
    arabicLabel: 'نسبة الألبومين إلى الغلوبيولين',
    expression: 'Albumin / (Total Protein - Albumin)',
    category: 'Liver Function',
    helperFields: [
      { key: 'tp', label: 'Total Protein', unit: 'g/dL', placeholder: '7.2' },
      { key: 'alb', label: 'Albumin', unit: 'g/dL', placeholder: '4.4' },
    ],
  },
  DE_RITIS: {
    formulaId: 'DE_RITIS',
    label: 'De Ritis Ratio (AST / ALT)',
    arabicLabel: 'نسبة دي ريتيس (AST/ALT)',
    expression: 'AST / ALT',
    category: 'Liver Function',
    helperFields: [
      { key: 'ast', label: 'AST', unit: 'U/L', placeholder: '32' },
      { key: 'alt', label: 'ALT', unit: 'U/L', placeholder: '40' },
    ],
  },
  FIB4: {
    formulaId: 'FIB4',
    label: 'FIB-4 Liver Fibrosis Index',
    arabicLabel: 'مؤشر التليف الكبدي FIB-4',
    expression: '(Age × AST) / (PLT [10^9/L] × √ALT)',
    category: 'Liver Function',
    helperFields: [
      { key: 'age', label: 'Age', unit: 'yr', placeholder: '50' },
      { key: 'ast', label: 'AST', unit: 'U/L', placeholder: '45' },
      { key: 'alt', label: 'ALT', unit: 'U/L', placeholder: '40' },
      { key: 'plt', label: 'PLT', unit: '10^9/L', placeholder: '200' },
    ],
  },
  APRI: {
    formulaId: 'APRI',
    label: 'APRI Score (AST to Platelet Ratio)',
    arabicLabel: 'مؤشر تليف الكبد APRI',
    expression: '((AST / ULN_AST) / PLT [10^9/L]) × 100',
    category: 'Liver Function',
    helperFields: [
      { key: 'ast', label: 'AST', unit: 'U/L', placeholder: '50' },
      { key: 'ulnAst', label: 'ULN AST', unit: 'U/L', placeholder: '40', defaultValue: '40' },
      { key: 'plt', label: 'PLT', unit: '10^9/L', placeholder: '180' },
    ],
  },
  MELD: {
    formulaId: 'MELD',
    label: 'MELD Score',
    arabicLabel: 'مقياس MELD للكبد',
    expression: '3.78×ln(TBIL) + 11.2×ln(INR) + 9.57×ln(Cr) + 6.43',
    category: 'Liver Function',
    helperFields: [
      { key: 'tbil', label: 'TBIL', unit: 'mg/dL', placeholder: '2.5' },
      { key: 'inr', label: 'INR', unit: '', placeholder: '1.5' },
      { key: 'creat', label: 'Creat', unit: 'mg/dL', placeholder: '1.2' },
    ],
  },
  MELD_NA: {
    formulaId: 'MELD_NA',
    label: 'MELD-Na Score',
    arabicLabel: 'مقياس MELD المعدّل بالصوديوم',
    expression: 'MELD + 1.32×(137-Na) - [0.033×MELD×(137-Na)]',
    category: 'Liver Function',
    helperFields: [
      { key: 'tbil', label: 'TBIL', unit: 'mg/dL', placeholder: '2.5' },
      { key: 'inr', label: 'INR', unit: '', placeholder: '1.5' },
      { key: 'creat', label: 'Creat', unit: 'mg/dL', placeholder: '1.2' },
      { key: 'na', label: 'Na', unit: 'mmol/L', placeholder: '132' },
    ],
  },
  MELD_3: {
    formulaId: 'MELD_3',
    label: 'MELD 3.0 Score (UNOS)',
    arabicLabel: 'مقياس MELD 3.0 الحديث',
    expression: 'UNOS 2023 MELD 3.0 (Sex, TBIL, Na, INR, Cr, Albumin)',
    category: 'Liver Function',
    helperFields: [
      { key: 'tbil', label: 'TBIL', unit: 'mg/dL', placeholder: '2.5' },
      { key: 'inr', label: 'INR', unit: '', placeholder: '1.5' },
      { key: 'creat', label: 'Creat', unit: 'mg/dL', placeholder: '1.2' },
      { key: 'na', label: 'Na', unit: 'mmol/L', placeholder: '132' },
      { key: 'alb', label: 'Albumin', unit: 'g/dL', placeholder: '3.0' },
    ],
  },
  ALBI: {
    formulaId: 'ALBI',
    label: 'ALBI Score (Albumin-Bilirubin)',
    arabicLabel: 'مقياس ALBI للكبد',
    expression: '(log10(TBIL [µmol/L]) × 0.66) + (Alb [g/L] × -0.085)',
    category: 'Liver Function',
    helperFields: [
      { key: 'tbil', label: 'TBIL', unit: 'mg/dL', placeholder: '1.2' },
      { key: 'alb', label: 'Albumin', unit: 'g/dL', placeholder: '4.0' },
    ],
  },
  R_FACTOR: {
    formulaId: 'R_FACTOR',
    label: 'Liver Injury R-Factor (DILI)',
    arabicLabel: 'معامل نمط أذية الكبد R-Factor',
    expression: '(ALT / ULN_ALT) ÷ (ALP / ULN_ALP)',
    category: 'Liver Function',
    helperFields: [
      { key: 'alt', label: 'ALT', unit: 'U/L', placeholder: '160' },
      { key: 'ulnAlt', label: 'ULN ALT', unit: 'U/L', placeholder: '40', defaultValue: '40' },
      { key: 'alp', label: 'ALP', unit: 'U/L', placeholder: '140' },
      { key: 'ulnAlp', label: 'ULN ALP', unit: 'U/L', placeholder: '120', defaultValue: '120' },
    ],
  },
  GGT_ALP: {
    formulaId: 'GGT_ALP',
    label: 'GGT / ALP Ratio',
    arabicLabel: 'نسبة GGT إلى ALP',
    expression: 'GGT / ALP',
    category: 'Liver Function',
    helperFields: [
      { key: 'ggt', label: 'GGT', unit: 'U/L', placeholder: '80' },
      { key: 'alp', label: 'ALP', unit: 'U/L', placeholder: '110' },
    ],
  },
  GPR: {
    formulaId: 'GPR',
    label: 'GGT to Platelet Ratio (GPR)',
    arabicLabel: 'نسبة GGT إلى الصفائح',
    expression: '((GGT / ULN_GGT) / PLT [10^9/L]) × 100',
    category: 'Liver Function',
    helperFields: [
      { key: 'ggt', label: 'GGT', unit: 'U/L', placeholder: '65' },
      { key: 'ulnGgt', label: 'ULN GGT', unit: 'U/L', placeholder: '55', defaultValue: '55' },
      { key: 'plt', label: 'PLT', unit: '10^9/L', placeholder: '180' },
    ],
  },
  MDF: {
    formulaId: 'MDF',
    label: "Maddrey's Discriminant Function",
    arabicLabel: 'دالة مادري لالتهاب الكبد الكحولي',
    expression: '4.6 × (PT Patient - PT Control) + TBIL [mg/dL]',
    category: 'Liver Function',
    helperFields: [
      { key: 'pt', label: 'PT Patient', unit: 'sec', placeholder: '18' },
      { key: 'ptCtrl', label: 'PT Control', unit: 'sec', placeholder: '12', defaultValue: '12' },
      { key: 'tbil', label: 'TBIL', unit: 'mg/dL', placeholder: '8.0' },
    ],
  },

  // Renal & Urine
  EGFR: {
    formulaId: 'EGFR',
    label: 'eGFR (CKD-EPI 2021)',
    arabicLabel: 'معدل الترشيح الكبيبي eGFR',
    expression: '2021 CKD-EPI Race-Free (Creatinine, Age, Sex)',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'creat', label: 'Creatinine', unit: 'mg/dL', placeholder: '1.0' },
      { key: 'age', label: 'Age', unit: 'yr', placeholder: '45' },
    ],
  },
  EGFR_PED: {
    formulaId: 'EGFR_PED',
    label: 'Pediatric eGFR (Bedside Schwartz)',
    arabicLabel: 'معدل الترشيح الكبيبي للأطفال',
    expression: '(0.413 × Height [cm]) / Creatinine [mg/dL]',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'height', label: 'Height', unit: 'cm', placeholder: '110' },
      { key: 'creat', label: 'Creatinine', unit: 'mg/dL', placeholder: '0.5' },
    ],
  },
  EGFR_CYSC: {
    formulaId: 'EGFR_CYSC',
    label: 'eGFR Cystatin C (CKD-EPI 2012)',
    arabicLabel: 'معدل الترشيح الكبيبي (سيستاتين C)',
    expression: 'CKD-EPI 2012 (Cystatin C, Age, Sex)',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'cysc', label: 'Cystatin C', unit: 'mg/L', placeholder: '0.9' },
      { key: 'age', label: 'Age', unit: 'yr', placeholder: '50' },
    ],
  },
  EGFR_CRCYS: {
    formulaId: 'EGFR_CRCYS',
    label: 'eGFR Cr-CysC (CKD-EPI 2021)',
    arabicLabel: 'معدل الترشيح الكبيبي المدمج',
    expression: 'CKD-EPI 2021 Combined (Creatinine, Cystatin C, Age, Sex)',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'creat', label: 'Creatinine', unit: 'mg/dL', placeholder: '1.0' },
      { key: 'cysc', label: 'Cystatin C', unit: 'mg/L', placeholder: '0.9' },
      { key: 'age', label: 'Age', unit: 'yr', placeholder: '50' },
    ],
  },
  EGFR_MDRD: {
    formulaId: 'EGFR_MDRD',
    label: 'eGFR (MDRD 4-Variable)',
    arabicLabel: 'معدل الترشيح الكبيبي MDRD',
    expression: '175 × Cr^(-1.154) × Age^(-0.203) × (0.742 F)',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'creat', label: 'Creatinine', unit: 'mg/dL', placeholder: '1.1' },
      { key: 'age', label: 'Age', unit: 'yr', placeholder: '50' },
    ],
  },
  CRCL_CG: {
    formulaId: 'CRCL_CG',
    label: 'Cockcroft-Gault Creatinine Clearance',
    arabicLabel: 'تصفية الكرياتينين (كوكروفت-غولت)',
    expression: '((140 - Age) × Weight [kg]) / (72 × Cr) × (0.85 F)',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'weight', label: 'Weight', unit: 'kg', placeholder: '75' },
      { key: 'age', label: 'Age', unit: 'yr', placeholder: '50' },
      { key: 'creat', label: 'Creatinine', unit: 'mg/dL', placeholder: '1.0' },
    ],
  },
  CRCL_24H: {
    formulaId: 'CRCL_24H',
    label: '24h Urine Creatinine Clearance',
    arabicLabel: 'تصفية الكرياتينين في إدرار 24 ساعة',
    expression: '(Urine Cr × 24h Vol [mL]) / (Serum Cr × 1440)',
    category: 'Renal Function & Electrolytes',
    bidirectional: true,
    helperFields: [
      { key: 'uCreat', label: 'Urine Cr', unit: 'mg/dL', placeholder: '100' },
      { key: 'uVol', label: '24h Vol', unit: 'mL', placeholder: '1500' },
      { key: 'creat', label: 'Serum Cr', unit: 'mg/dL', placeholder: '1.0' },
    ],
  },
  BUN: {
    formulaId: 'BUN',
    label: 'BUN (from Blood Urea)',
    arabicLabel: 'نيتروجين اليوريا (من اليوريا)',
    expression: 'Blood Urea [mg/dL] / 2.1428',
    category: 'Renal Function & Electrolytes',
    bidirectional: true,
    helperFields: [{ key: 'urea', label: 'Urea', unit: 'mg/dL', placeholder: '30' }],
  },
  UREA: {
    formulaId: 'UREA',
    label: 'Blood Urea (from BUN)',
    arabicLabel: 'اليوريا (من BUN)',
    expression: 'BUN [mg/dL] × 2.1428',
    category: 'Renal Function & Electrolytes',
    bidirectional: true,
    helperFields: [{ key: 'bun', label: 'BUN', unit: 'mg/dL', placeholder: '14' }],
  },
  BUN_CREAT: {
    formulaId: 'BUN_CREAT',
    label: 'BUN / Creatinine Ratio',
    arabicLabel: 'نسبة BUN إلى الكرياتينين',
    expression: 'BUN [mg/dL] / Creatinine [mg/dL]',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'bun', label: 'BUN', unit: 'mg/dL', placeholder: '16' },
      { key: 'creat', label: 'Creat', unit: 'mg/dL', placeholder: '1.0' },
    ],
  },
  UREA_CREAT: {
    formulaId: 'UREA_CREAT',
    label: 'Urea / Creatinine Ratio',
    arabicLabel: 'نسبة اليوريا إلى الكرياتينين',
    expression: 'Urea [mg/dL] / Creatinine [mg/dL]',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'urea', label: 'Urea', unit: 'mg/dL', placeholder: '32' },
      { key: 'creat', label: 'Creat', unit: 'mg/dL', placeholder: '1.0' },
    ],
  },
  UACR: {
    formulaId: 'UACR',
    label: 'Urine Albumin / Creatinine Ratio (UACR)',
    arabicLabel: 'نسبة الألبومين إلى الكرياتينين بالبول',
    expression: '(Urine Albumin [mg/L] / Urine Cr [mg/dL]) × 100 [mg/g]',
    category: 'Urine & Body Fluids',
    helperFields: [
      { key: 'uAlb', label: 'Urine Alb', unit: 'mg/L', placeholder: '20' },
      { key: 'uCreat', label: 'Urine Cr', unit: 'mg/dL', placeholder: '100' },
    ],
  },
  UPCR: {
    formulaId: 'UPCR',
    label: 'Urine Protein / Creatinine Ratio (UPCR)',
    arabicLabel: 'نسبة البروتين إلى الكرياتينين بالبول',
    expression: '(Urine Protein [mg/dL] / Urine Cr [mg/dL]) × 1000 [mg/g]',
    category: 'Urine & Body Fluids',
    helperFields: [
      { key: 'uProt', label: 'Urine Prot', unit: 'mg/dL', placeholder: '15' },
      { key: 'uCreat', label: 'Urine Cr', unit: 'mg/dL', placeholder: '100' },
    ],
  },
  FENA: {
    formulaId: 'FENA',
    label: 'Fractional Excretion of Sodium (FENa %)',
    arabicLabel: 'الإطراح الجزئي للصوديوم FENa',
    expression: '(U_Na × S_Cr) / (S_Na × U_Cr) × 100',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'uNa', label: 'Urine Na', unit: 'mmol/L', placeholder: '40' },
      { key: 'na', label: 'Serum Na', unit: 'mmol/L', placeholder: '140' },
      { key: 'uCreat', label: 'Urine Cr', unit: 'mg/dL', placeholder: '100' },
      { key: 'creat', label: 'Serum Cr', unit: 'mg/dL', placeholder: '1.5' },
    ],
  },
  FEUREA: {
    formulaId: 'FEUREA',
    label: 'Fractional Excretion of Urea (FEUrea %)',
    arabicLabel: 'الإطراح الجزئي لليوريا FEUrea',
    expression: '(U_Urea × S_Cr) / (S_Urea × U_Cr) × 100',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'uUrea', label: 'Urine Urea', unit: 'mg/dL', placeholder: '500' },
      { key: 'urea', label: 'Serum Urea', unit: 'mg/dL', placeholder: '45' },
      { key: 'uCreat', label: 'Urine Cr', unit: 'mg/dL', placeholder: '100' },
      { key: 'creat', label: 'Serum Cr', unit: 'mg/dL', placeholder: '1.5' },
    ],
  },
  FEK: {
    formulaId: 'FEK',
    label: 'Fractional Excretion of Potassium (FEK %)',
    arabicLabel: 'الإطراح الجزئي للبوتاسيوم FEK',
    expression: '(U_K × S_Cr) / (S_K × U_Cr) × 100',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'uK', label: 'Urine K', unit: 'mmol/L', placeholder: '30' },
      { key: 'k', label: 'Serum K', unit: 'mmol/L', placeholder: '4.0' },
      { key: 'uCreat', label: 'Urine Cr', unit: 'mg/dL', placeholder: '100' },
      { key: 'creat', label: 'Serum Cr', unit: 'mg/dL', placeholder: '1.0' },
    ],
  },
  FEUA: {
    formulaId: 'FEUA',
    label: 'Fractional Excretion of Uric Acid (FEUA %)',
    arabicLabel: 'الإطراح الجزئي لحمض اليوريك',
    expression: '(U_UA × S_Cr) / (S_UA × U_Cr) × 100',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'uUa', label: 'Urine UA', unit: 'mg/dL', placeholder: '40' },
      { key: 'uric', label: 'Serum UA', unit: 'mg/dL', placeholder: '6.0' },
      { key: 'uCreat', label: 'Urine Cr', unit: 'mg/dL', placeholder: '100' },
      { key: 'creat', label: 'Serum Cr', unit: 'mg/dL', placeholder: '1.0' },
    ],
  },
  TRP: {
    formulaId: 'TRP',
    label: 'Tubular Reabsorption of Phosphate (TRP %)',
    arabicLabel: 'إعادة امتصاص الفوسفات النبيبي',
    expression: '(1 - (U_Phos × S_Cr) / (S_Phos × U_Cr)) × 100',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'uPhos', label: 'Urine P', unit: 'mg/dL', placeholder: '40' },
      { key: 'phos', label: 'Serum P', unit: 'mg/dL', placeholder: '3.5' },
      { key: 'uCreat', label: 'Urine Cr', unit: 'mg/dL', placeholder: '100' },
      { key: 'creat', label: 'Serum Cr', unit: 'mg/dL', placeholder: '1.0' },
    ],
  },
  UAG: {
    formulaId: 'UAG',
    label: 'Urine Anion Gap (UAG)',
    arabicLabel: 'فجوة أنيون البول',
    expression: '(Urine Na + Urine K) - Urine Cl',
    category: 'Urine & Body Fluids',
    helperFields: [
      { key: 'uNa', label: 'Urine Na', unit: 'mmol/L', placeholder: '60' },
      { key: 'uK', label: 'Urine K', unit: 'mmol/L', placeholder: '30' },
      { key: 'uCl', label: 'Urine Cl', unit: 'mmol/L', placeholder: '80' },
    ],
  },
  TTKG: {
    formulaId: 'TTKG',
    label: 'Transtubular Potassium Gradient (TTKG)',
    arabicLabel: 'التدرج عبر النبيبي للبوتاسيوم',
    expression: '(U_K / S_K) ÷ (U_Osm / S_Osm)',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'uK', label: 'Urine K', unit: 'mmol/L', placeholder: '40' },
      { key: 'k', label: 'Serum K', unit: 'mmol/L', placeholder: '4.2' },
      { key: 'uOsm', label: 'Urine Osm', unit: 'mOsm/kg', placeholder: '500' },
      { key: 'sOsm', label: 'Serum Osm', unit: 'mOsm/kg', placeholder: '290' },
    ],
  },
  UCA_UCR: {
    formulaId: 'UCA_UCR',
    label: 'Urine Calcium / Creatinine Ratio',
    arabicLabel: 'نسبة كالسيوم/كرياتينين البول',
    expression: 'Urine Ca [mg/dL] / Urine Cr [mg/dL]',
    category: 'Urine & Body Fluids',
    helperFields: [
      { key: 'uCa', label: 'Urine Ca', unit: 'mg/dL', placeholder: '12' },
      { key: 'uCreat', label: 'Urine Cr', unit: 'mg/dL', placeholder: '100' },
    ],
  },
  UUA_UCR: {
    formulaId: 'UUA_UCR',
    label: 'Urine Uric Acid / Creatinine Ratio',
    arabicLabel: 'نسبة يوريك أسيد/كرياتينين البول',
    expression: 'Urine UA [mg/dL] / Urine Cr [mg/dL]',
    category: 'Urine & Body Fluids',
    helperFields: [
      { key: 'uUa', label: 'Urine UA', unit: 'mg/dL', placeholder: '40' },
      { key: 'uCreat', label: 'Urine Cr', unit: 'mg/dL', placeholder: '100' },
    ],
  },

  // Electrolytes, Acid-Base & ABG
  CA_CORR: {
    formulaId: 'CA_CORR',
    label: 'Corrected Calcium (Albumin-Adjusted)',
    arabicLabel: 'الكالسيوم المصحح بالألبومين',
    expression: 'Ca + 0.8 × (4.0 - Albumin [g/dL])',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'ca', label: 'Total Ca', unit: 'mg/dL', placeholder: '8.2' },
      { key: 'alb', label: 'Albumin', unit: 'g/dL', placeholder: '3.0' },
    ],
  },
  CA_ION_EST: {
    formulaId: 'CA_ION_EST',
    label: 'Estimated Ionized Calcium',
    arabicLabel: 'الكالسيوم المتأين التقديري',
    expression: '(6 × Ca - TP/3) / (TP + 6) ÷ 4.008 [mmol/L]',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'ca', label: 'Total Ca', unit: 'mg/dL', placeholder: '9.2' },
      { key: 'tp', label: 'Total Protein', unit: 'g/dL', placeholder: '7.0' },
    ],
  },
  CA_PO4: {
    formulaId: 'CA_PO4',
    label: 'Calcium × Phosphorus Product',
    arabicLabel: 'حاصل ضرب الكالسيوم والفوسفور',
    expression: 'Total Ca [mg/dL] × Phosphorus [mg/dL]',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'ca', label: 'Calcium', unit: 'mg/dL', placeholder: '9.5' },
      { key: 'phos', label: 'Phosphorus', unit: 'mg/dL', placeholder: '4.0' },
    ],
  },
  ANION_GAP: {
    formulaId: 'ANION_GAP',
    label: 'Serum Anion Gap',
    arabicLabel: 'فجوة الأنيون',
    expression: 'Na - (Cl + HCO3)',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'na', label: 'Na', unit: 'mmol/L', placeholder: '140' },
      { key: 'cl', label: 'Cl', unit: 'mmol/L', placeholder: '104' },
      { key: 'hco3', label: 'HCO3', unit: 'mmol/L', placeholder: '24' },
    ],
  },
  AG_CORR: {
    formulaId: 'AG_CORR',
    label: 'Albumin-Corrected Anion Gap (Figge)',
    arabicLabel: 'فجوة الأنيون المصححة بالألبومين',
    expression: 'Anion Gap + 2.5 × (4.0 - Albumin [g/dL])',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'na', label: 'Na', unit: 'mmol/L', placeholder: '140' },
      { key: 'cl', label: 'Cl', unit: 'mmol/L', placeholder: '104' },
      { key: 'hco3', label: 'HCO3', unit: 'mmol/L', placeholder: '24' },
      { key: 'alb', label: 'Albumin', unit: 'g/dL', placeholder: '2.8' },
    ],
  },
  DELTA_GAP: {
    formulaId: 'DELTA_GAP',
    label: 'Delta Gap (ΔAG)',
    arabicLabel: 'فجوة دلتا',
    expression: 'Anion Gap - 12',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'na', label: 'Na', unit: 'mmol/L', placeholder: '140' },
      { key: 'cl', label: 'Cl', unit: 'mmol/L', placeholder: '100' },
      { key: 'hco3', label: 'HCO3', unit: 'mmol/L', placeholder: '16' },
    ],
  },
  DELTA_RATIO: {
    formulaId: 'DELTA_RATIO',
    label: 'Delta-Delta Ratio (ΔAG / ΔHCO3)',
    arabicLabel: 'نسبة دلتا الحامضية-القاعدية',
    expression: '(AG - 12) / (24 - HCO3)',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'na', label: 'Na', unit: 'mmol/L', placeholder: '140' },
      { key: 'cl', label: 'Cl', unit: 'mmol/L', placeholder: '100' },
      { key: 'hco3', label: 'HCO3', unit: 'mmol/L', placeholder: '16' },
    ],
  },
  NA_CORR: {
    formulaId: 'NA_CORR',
    label: 'Corrected Sodium (Hyperglycemia)',
    arabicLabel: 'الصوديوم المصحح بالسكر',
    expression: 'Na + 0.016 × (Glucose - 100) [0.024 if Glu > 400]',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'na', label: 'Na', unit: 'mmol/L', placeholder: '130' },
      { key: 'glu', label: 'Glucose', unit: 'mg/dL', placeholder: '450' },
    ],
  },
  NA_K: {
    formulaId: 'NA_K',
    label: 'Sodium / Potassium Ratio',
    arabicLabel: 'نسبة الصوديوم إلى البوتاسيوم',
    expression: 'Na / K',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'na', label: 'Na', unit: 'mmol/L', placeholder: '140' },
      { key: 'k', label: 'K', unit: 'mmol/L', placeholder: '4.2' },
    ],
  },
  OSM: {
    formulaId: 'OSM',
    label: 'Calculated Serum Osmolality',
    arabicLabel: 'أسمولية المصل المحسوبة',
    expression: '2 × Na + (Glucose / 18) + (BUN / 2.8)',
    category: 'Renal Function & Electrolytes',
    bidirectional: true,
    helperFields: [
      { key: 'na', label: 'Na', unit: 'mmol/L', placeholder: '140' },
      { key: 'glu', label: 'Glucose', unit: 'mg/dL', placeholder: '95' },
      { key: 'bun', label: 'BUN', unit: 'mg/dL', placeholder: '15' },
    ],
  },
  OSM_CALC: {
    formulaId: 'OSM_CALC',
    label: 'Calculated Serum Osmolality',
    arabicLabel: 'الأسمولية المحسوبة للمصل',
    expression: '2 × Na + (Glucose / 18) + (BUN / 2.8)',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'na', label: 'Na', unit: 'mmol/L', placeholder: '140' },
      { key: 'glu', label: 'Glucose', unit: 'mg/dL', placeholder: '95' },
      { key: 'bun', label: 'BUN', unit: 'mg/dL', placeholder: '15' },
    ],
  },
  TONICITY: {
    formulaId: 'TONICITY',
    label: 'Effective Serum Osmolality (Tonicity)',
    arabicLabel: 'التوتر الأسموزي الفعّال',
    expression: '2 × Na + (Glucose [mg/dL] / 18)',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'na', label: 'Na', unit: 'mmol/L', placeholder: '140' },
      { key: 'glu', label: 'Glucose', unit: 'mg/dL', placeholder: '95' },
    ],
  },
  OSMGAP: {
    formulaId: 'OSMGAP',
    label: 'Serum Osmolal Gap',
    arabicLabel: 'فجوة الأسمولية',
    expression: 'Measured Osmolality - Calculated Osmolality',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'measOsm', label: 'Measured Osm', unit: 'mOsm/kg', placeholder: '305' },
      { key: 'calcOsm', label: 'Calc Osm', unit: 'mOsm/kg', placeholder: '290' },
    ],
  },
  OSMGAP_ETOH: {
    formulaId: 'OSMGAP_ETOH',
    label: 'Ethanol-Corrected Osmolal Gap',
    arabicLabel: 'فجوة الأسمولية المصححة بالإيثانول',
    expression: 'Osmolal Gap - (Ethanol [mg/dL] / 3.7)',
    category: 'Toxicology & Drugs',
    helperFields: [
      { key: 'measOsm', label: 'Measured Osm', unit: 'mOsm/kg', placeholder: '330' },
      { key: 'calcOsm', label: 'Calc Osm', unit: 'mOsm/kg', placeholder: '290' },
      { key: 'etoh', label: 'Ethanol', unit: 'mg/dL', placeholder: '100' },
    ],
  },
  WINTER_CO2: {
    formulaId: 'WINTER_CO2',
    label: "Winter's Formula (Expected PaCO2)",
    arabicLabel: 'معادلة وينتر (PaCO2 المتوقع)',
    expression: '1.5 × HCO3 + 8 (± 2)',
    category: 'Clinical Chemistry & Diabetes',
    helperFields: [{ key: 'hco3', label: 'HCO3', unit: 'mmol/L', placeholder: '14' }],
  },
  AA_GRAD: {
    formulaId: 'AA_GRAD',
    label: 'Alveolar-Arterial (A-a) Gradient',
    arabicLabel: 'التدرج السنخي الشرياني للأكسجين',
    expression: '[FiO2 × 713 - (PaCO2 / 0.8)] - PaO2',
    category: 'Clinical Chemistry & Diabetes',
    helperFields: [
      { key: 'fio2', label: 'FiO2', unit: '0.21-1', placeholder: '0.21', defaultValue: '0.21' },
      { key: 'pco2', label: 'PaCO2', unit: 'mmHg', placeholder: '40' },
      { key: 'po2', label: 'PaO2', unit: 'mmHg', placeholder: '95' },
    ],
  },
  PF_RATIO: {
    formulaId: 'PF_RATIO',
    label: 'PaO2 / FiO2 Ratio (Horowitz Index)',
    arabicLabel: 'نسبة PaO2 إلى FiO2',
    expression: 'PaO2 / FiO2',
    category: 'Clinical Chemistry & Diabetes',
    helperFields: [
      { key: 'po2', label: 'PaO2', unit: 'mmHg', placeholder: '90' },
      { key: 'fio2', label: 'FiO2', unit: '0.21-1', placeholder: '0.21', defaultValue: '0.21' },
    ],
  },
  FWD: {
    formulaId: 'FWD',
    label: 'Free Water Deficit (Hypernatremia)',
    arabicLabel: 'عجز الماء الحر',
    expression: 'TBW × ((Na / 140) - 1)',
    category: 'Renal Function & Electrolytes',
    helperFields: [
      { key: 'na', label: 'Na', unit: 'mmol/L', placeholder: '155' },
      { key: 'weight', label: 'Weight', unit: 'kg', placeholder: '70' },
    ],
  },

  // Diabetes & Metabolism
  EAG: {
    formulaId: 'EAG',
    label: 'Estimated Average Glucose (eAG)',
    arabicLabel: 'متوسط سكر الدم التقديري',
    expression: '28.7 × HbA1c - 46.7 [mg/dL]',
    category: 'Clinical Chemistry & Diabetes',
    helperFields: [{ key: 'hba1c', label: 'HbA1c', unit: '%', placeholder: '6.5' }],
  },
  HBA1C_IFCC: {
    formulaId: 'HBA1C_IFCC',
    label: 'HbA1c (IFCC mmol/mol)',
    arabicLabel: 'السكر التراكمي بالوحدة الدولية IFCC',
    expression: '(10.929 × HbA1c [%]) - 23.50',
    category: 'Clinical Chemistry & Diabetes',
    helperFields: [{ key: 'hba1c', label: 'HbA1c', unit: '%', placeholder: '6.5' }],
  },
  HOMA_IR: {
    formulaId: 'HOMA_IR',
    label: 'HOMA-IR (Insulin Resistance Index)',
    arabicLabel: 'مؤشر مقاومة الأنسولين HOMA-IR',
    expression: '(FBS [mg/dL] × Insulin [µIU/mL]) / 405',
    category: 'Clinical Chemistry & Diabetes',
    helperFields: [
      { key: 'fbs', label: 'FBS', unit: 'mg/dL', placeholder: '95' },
      { key: 'insulin', label: 'Insulin', unit: 'µIU/mL', placeholder: '10' },
    ],
  },
  HOMA_B: {
    formulaId: 'HOMA_B',
    label: 'HOMA-B (Beta-Cell Function %)',
    arabicLabel: 'كفاءة خلايا بيتا HOMA-B',
    expression: '(360 × Insulin [µIU/mL]) / (FBS [mg/dL] - 63)',
    category: 'Clinical Chemistry & Diabetes',
    helperFields: [
      { key: 'fbs', label: 'FBS', unit: 'mg/dL', placeholder: '95' },
      { key: 'insulin', label: 'Insulin', unit: 'µIU/mL', placeholder: '10' },
    ],
  },
  HOMA_S: {
    formulaId: 'HOMA_S',
    label: 'HOMA-S (Insulin Sensitivity %)',
    arabicLabel: 'حساسية الأنسولين HOMA-S',
    expression: '100 / HOMA-IR',
    category: 'Clinical Chemistry & Diabetes',
    helperFields: [
      { key: 'fbs', label: 'FBS', unit: 'mg/dL', placeholder: '95' },
      { key: 'insulin', label: 'Insulin', unit: 'µIU/mL', placeholder: '10' },
    ],
  },
  QUICKI: {
    formulaId: 'QUICKI',
    label: 'QUICKI Index',
    arabicLabel: 'مؤشر QUICKI لحساسية الأنسولين',
    expression: '1 / (log10(Insulin) + log10(FBS [mg/dL]))',
    category: 'Clinical Chemistry & Diabetes',
    helperFields: [
      { key: 'fbs', label: 'FBS', unit: 'mg/dL', placeholder: '95' },
      { key: 'insulin', label: 'Insulin', unit: 'µIU/mL', placeholder: '10' },
    ],
  },
  FGIR: {
    formulaId: 'FGIR',
    label: 'Fasting Glucose / Insulin Ratio (G/I)',
    arabicLabel: 'نسبة الغلوكوز إلى الأنسولين الصائم',
    expression: 'FBS [mg/dL] / Fasting Insulin [µIU/mL]',
    category: 'Clinical Chemistry & Diabetes',
    helperFields: [
      { key: 'fbs', label: 'FBS', unit: 'mg/dL', placeholder: '95' },
      { key: 'insulin', label: 'Insulin', unit: 'µIU/mL', placeholder: '10' },
    ],
  },
  CPEP_GLU: {
    formulaId: 'CPEP_GLU',
    label: 'C-Peptide / Glucose Ratio',
    arabicLabel: 'نسبة سي-ببتيد إلى الغلوكوز',
    expression: '(C-Peptide [ng/mL] / FBS [mg/dL]) × 100',
    category: 'Clinical Chemistry & Diabetes',
    helperFields: [
      { key: 'cpep', label: 'C-Peptide', unit: 'ng/mL', placeholder: '2.0' },
      { key: 'fbs', label: 'FBS', unit: 'mg/dL', placeholder: '100' },
    ],
  },
  MATSUDA: {
    formulaId: 'MATSUDA',
    label: 'Matsuda Insulin Sensitivity Index (OGTT)',
    arabicLabel: 'مؤشر ماتسودا (منحنى السكر)',
    expression: '10000 / √(G0 × I0 × G_mean × I_mean)',
    category: 'Clinical Chemistry & Diabetes',
    helperFields: [
      { key: 'g0', label: 'G0', unit: 'mg/dL', placeholder: '90' },
      { key: 'i0', label: 'I0', unit: 'µIU/mL', placeholder: '8' },
      { key: 'gMean', label: 'G Mean', unit: 'mg/dL', placeholder: '130' },
      { key: 'iMean', label: 'I Mean', unit: 'µIU/mL', placeholder: '45' },
    ],
  },

  // Hematology, Anemia & Iron
  MCV: {
    formulaId: 'MCV',
    label: 'MCV (from HCT & RBC)',
    arabicLabel: 'متوسط حجم الكرية MCV',
    expression: '(HCT × 10) / RBC',
    category: 'Hematology & Coagulation',
    bidirectional: true,
    helperFields: [
      { key: 'hct', label: 'HCT', unit: '%', placeholder: '42' },
      { key: 'rbc', label: 'RBC', unit: '10^6/µL', placeholder: '4.8' },
    ],
  },
  MCH: {
    formulaId: 'MCH',
    label: 'MCH (from Hb & RBC)',
    arabicLabel: 'متوسط هيموغلوبين الكرية MCH',
    expression: '(Hb × 10) / RBC',
    category: 'Hematology & Coagulation',
    bidirectional: true,
    helperFields: [
      { key: 'hb', label: 'Hb', unit: 'g/dL', placeholder: '14' },
      { key: 'rbc', label: 'RBC', unit: '10^6/µL', placeholder: '4.8' },
    ],
  },
  MCHC: {
    formulaId: 'MCHC',
    label: 'MCHC (from Hb & HCT)',
    arabicLabel: 'تركيز هيموغلوبين الكرية MCHC',
    expression: '(Hb × 100) / HCT',
    category: 'Hematology & Coagulation',
    bidirectional: true,
    helperFields: [
      { key: 'hb', label: 'Hb', unit: 'g/dL', placeholder: '14' },
      { key: 'hct', label: 'HCT', unit: '%', placeholder: '42' },
    ],
  },
  MENTZER: {
    formulaId: 'MENTZER',
    label: 'Mentzer Index',
    arabicLabel: 'مؤشر منتزر للثلاسيميا',
    expression: 'MCV / RBC (valid if MCV < 80 fL)',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'mcv', label: 'MCV', unit: 'fL', placeholder: '68' },
      { key: 'rbc', label: 'RBC', unit: '10^6/µL', placeholder: '5.6' },
    ],
  },
  RDWI: {
    formulaId: 'RDWI',
    label: 'RDW Index (Jayabose)',
    arabicLabel: 'مؤشر RDWI لتفريق الثلاسيميا',
    expression: '(MCV × RDW) / RBC',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'mcv', label: 'MCV', unit: 'fL', placeholder: '68' },
      { key: 'rdw', label: 'RDW', unit: '%', placeholder: '14.5' },
      { key: 'rbc', label: 'RBC', unit: '10^6/µL', placeholder: '5.5' },
    ],
  },
  GREEN_KING: {
    formulaId: 'GREEN_KING',
    label: 'Green & King Index',
    arabicLabel: 'مؤشر غرين وكينغ للثلاسيميا',
    expression: '(MCV² × RDW) / (Hb × 100)',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'mcv', label: 'MCV', unit: 'fL', placeholder: '68' },
      { key: 'rdw', label: 'RDW', unit: '%', placeholder: '14.5' },
      { key: 'hb', label: 'Hb', unit: 'g/dL', placeholder: '11.5' },
    ],
  },
  SHINE_LAL: {
    formulaId: 'SHINE_LAL',
    label: 'Shine & Lal Index',
    arabicLabel: 'مؤشر شاين ولال للثلاسيميا',
    expression: '(MCV² × MCH) / 100',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'mcv', label: 'MCV', unit: 'fL', placeholder: '68' },
      { key: 'mch', label: 'MCH', unit: 'pg', placeholder: '22' },
    ],
  },
  ENGLAND_FRASER: {
    formulaId: 'ENGLAND_FRASER',
    label: 'England & Fraser Index',
    arabicLabel: 'مؤشر إنجلاند وفريزر',
    expression: 'MCV - RBC - (5 × Hb) - 3.4',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'mcv', label: 'MCV', unit: 'fL', placeholder: '68' },
      { key: 'rbc', label: 'RBC', unit: '10^6/µL', placeholder: '5.5' },
      { key: 'hb', label: 'Hb', unit: 'g/dL', placeholder: '11.5' },
    ],
  },
  SRIVASTAVA: {
    formulaId: 'SRIVASTAVA',
    label: 'Srivastava Index',
    arabicLabel: 'مؤشر سريفاستافا',
    expression: 'MCH / RBC',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'mch', label: 'MCH', unit: 'pg', placeholder: '22' },
      { key: 'rbc', label: 'RBC', unit: '10^6/µL', placeholder: '5.5' },
    ],
  },
  EHSANI: {
    formulaId: 'EHSANI',
    label: 'Ehsani Index',
    arabicLabel: 'مؤشر إحساني للثلاسيميا',
    expression: 'MCV - (10 × RBC)',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'mcv', label: 'MCV', unit: 'fL', placeholder: '68' },
      { key: 'rbc', label: 'RBC', unit: '10^6/µL', placeholder: '5.5' },
    ],
  },
  CRC: {
    formulaId: 'CRC',
    label: 'Corrected Reticulocyte Count (CRC)',
    arabicLabel: 'نسبة الشبكيات المصححة',
    expression: 'Retic% × (HCT / 45 [M] or 42 [F])',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'retic', label: 'Retic %', unit: '%', placeholder: '2.5' },
      { key: 'hct', label: 'HCT', unit: '%', placeholder: '30' },
    ],
  },
  RPI: {
    formulaId: 'RPI',
    label: 'Reticulocyte Production Index (RPI)',
    arabicLabel: 'مؤشر إنتاج الشبكيات RPI',
    expression: 'CRC / Maturation Factor(HCT)',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'retic', label: 'Retic %', unit: '%', placeholder: '4.0' },
      { key: 'hct', label: 'HCT', unit: '%', placeholder: '25' },
    ],
  },
  ARC: {
    formulaId: 'ARC',
    label: 'Absolute Reticulocyte Count (ARC)',
    arabicLabel: 'العدد المطلق للشبكيات',
    expression: 'Retic% × RBC [10^6/µL] × 10',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'retic', label: 'Retic %', unit: '%', placeholder: '1.5' },
      { key: 'rbc', label: 'RBC', unit: '10^6/µL', placeholder: '4.5' },
    ],
  },
  WBC_CORR: {
    formulaId: 'WBC_CORR',
    label: 'Corrected WBC Count (for NRBC)',
    arabicLabel: 'تعداد الكريات البيض المصحح',
    expression: '(WBC × 100) / (100 + NRBC)',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'wbc', label: 'WBC', unit: '10^3/µL', placeholder: '18.0' },
      { key: 'nrbc', label: 'NRBC', unit: '/100 WBC', placeholder: '20' },
    ],
  },
  ANC: {
    formulaId: 'ANC',
    label: 'Absolute Neutrophil Count (ANC)',
    arabicLabel: 'العدد المطلق للعدلات',
    expression: 'WBC × (Neut% / 100)',
    category: 'Hematology & Coagulation',
    bidirectional: true,
    helperFields: [
      { key: 'wbc', label: 'WBC', unit: '10^3/µL', placeholder: '7.5' },
      { key: 'pct', label: 'Neut %', unit: '%', placeholder: '60' },
    ],
  },
  ALC: {
    formulaId: 'ALC',
    label: 'Absolute Lymphocyte Count (ALC)',
    arabicLabel: 'العدد المطلق للمفاويات',
    expression: 'WBC × (Lymph% / 100)',
    category: 'Hematology & Coagulation',
    bidirectional: true,
    helperFields: [
      { key: 'wbc', label: 'WBC', unit: '10^3/µL', placeholder: '7.5' },
      { key: 'pct', label: 'Lymph %', unit: '%', placeholder: '30' },
    ],
  },
  AMC: {
    formulaId: 'AMC',
    label: 'Absolute Monocyte Count (AMC)',
    arabicLabel: 'العدد المطلق للوحيدات',
    expression: 'WBC × (Mono% / 100)',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'wbc', label: 'WBC', unit: '10^3/µL', placeholder: '7.5' },
      { key: 'pct', label: 'Mono %', unit: '%', placeholder: '6' },
    ],
  },
  AEC: {
    formulaId: 'AEC',
    label: 'Absolute Eosinophil Count (AEC)',
    arabicLabel: 'العدد المطلق للحمضات',
    expression: 'WBC × (Eos% / 100)',
    category: 'Hematology & Coagulation',
    bidirectional: true,
    helperFields: [
      { key: 'wbc', label: 'WBC', unit: '10^3/µL', placeholder: '7.5' },
      { key: 'pct', label: 'Eos %', unit: '%', placeholder: '3' },
    ],
  },
  ABC: {
    formulaId: 'ABC',
    label: 'Absolute Basophil Count (ABC)',
    arabicLabel: 'العدد المطلق للقعدات',
    expression: 'WBC × (Baso% / 100)',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'wbc', label: 'WBC', unit: '10^3/µL', placeholder: '7.5' },
      { key: 'pct', label: 'Baso %', unit: '%', placeholder: '1' },
    ],
  },
  NLR: {
    formulaId: 'NLR',
    label: 'Neutrophil-to-Lymphocyte Ratio (NLR)',
    arabicLabel: 'نسبة العدلات إلى اللمفاويات',
    expression: 'ANC / ALC (or Neut% / Lymph%)',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'anc', label: 'ANC / Neut%', unit: '', placeholder: '4.5' },
      { key: 'alc', label: 'ALC / Lymph%', unit: '', placeholder: '2.0' },
    ],
  },
  PLR: {
    formulaId: 'PLR',
    label: 'Platelet-to-Lymphocyte Ratio (PLR)',
    arabicLabel: 'نسبة الصفائح إلى اللمفاويات',
    expression: 'PLT [10^9/L] / ALC [10^9/L]',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'plt', label: 'PLT', unit: '10^9/L', placeholder: '250' },
      { key: 'alc', label: 'ALC', unit: '10^9/L', placeholder: '2.0' },
    ],
  },
  MLR: {
    formulaId: 'MLR',
    label: 'Monocyte-to-Lymphocyte Ratio (MLR)',
    arabicLabel: 'نسبة الوحيدات إلى اللمفاويات',
    expression: 'AMC / ALC',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'amc', label: 'AMC', unit: '10^9/L', placeholder: '0.5' },
      { key: 'alc', label: 'ALC', unit: '10^9/L', placeholder: '2.0' },
    ],
  },
  SII: {
    formulaId: 'SII',
    label: 'Systemic Immune-Inflammation Index (SII)',
    arabicLabel: 'مؤشر الالتهاب المناعي الجهازي SII',
    expression: '(PLT × ANC) / ALC',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'plt', label: 'PLT', unit: '10^9/L', placeholder: '250' },
      { key: 'anc', label: 'ANC', unit: '10^9/L', placeholder: '4.5' },
      { key: 'alc', label: 'ALC', unit: '10^9/L', placeholder: '2.0' },
    ],
  },
  SIRI: {
    formulaId: 'SIRI',
    label: 'Systemic Inflammation Response Index (SIRI)',
    arabicLabel: 'مؤشر الاستجابة الالتهابية SIRI',
    expression: '(ANC × AMC) / ALC',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'anc', label: 'ANC', unit: '10^9/L', placeholder: '4.5' },
      { key: 'amc', label: 'AMC', unit: '10^9/L', placeholder: '0.5' },
      { key: 'alc', label: 'ALC', unit: '10^9/L', placeholder: '2.0' },
    ],
  },
  TSAT: {
    formulaId: 'TSAT',
    label: 'Transferrin Saturation (TSAT %)',
    arabicLabel: 'نسبة تشبع الترانسفيرين',
    expression: '(Serum Iron / TIBC) × 100',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'iron', label: 'Iron', unit: 'µg/dL', placeholder: '90' },
      { key: 'tibc', label: 'TIBC', unit: 'µg/dL', placeholder: '320' },
    ],
  },
  TIBC: {
    formulaId: 'TIBC',
    label: 'TIBC (from Iron + UIBC or Transferrin)',
    arabicLabel: 'السعة الرابطة للحديد TIBC',
    expression: 'Iron + UIBC (or Transferrin × 1.4)',
    category: 'Hematology & Coagulation',
    bidirectional: true,
    helperFields: [
      { key: 'iron', label: 'Iron', unit: 'µg/dL', placeholder: '90' },
      { key: 'uibc', label: 'UIBC', unit: 'µg/dL', placeholder: '230' },
    ],
  },
  UIBC: {
    formulaId: 'UIBC',
    label: 'UIBC (from TIBC - Iron)',
    arabicLabel: 'السعة غير المشبعة UIBC',
    expression: 'TIBC - Serum Iron',
    category: 'Hematology & Coagulation',
    bidirectional: true,
    helperFields: [
      { key: 'tibc', label: 'TIBC', unit: 'µg/dL', placeholder: '320' },
      { key: 'iron', label: 'Iron', unit: 'µg/dL', placeholder: '90' },
    ],
  },
  STFR_FERR: {
    formulaId: 'STFR_FERR',
    label: 'sTfR / log10(Ferritin) Index',
    arabicLabel: 'مؤشر مستقبل الترانسفيرين/الفيريتين',
    expression: 'sTfR [mg/L] / log10(Ferritin [ng/mL])',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'stfr', label: 'sTfR', unit: 'mg/L', placeholder: '2.8' },
      { key: 'ferr', label: 'Ferritin', unit: 'ng/mL', placeholder: '35' },
    ],
  },

  // Coagulation
  INR: {
    formulaId: 'INR',
    label: 'International Normalized Ratio (INR)',
    arabicLabel: 'النسبة المعيارية الدولية INR',
    expression: '(PT Patient / PT Control)^ISI',
    category: 'Hematology & Coagulation',
    bidirectional: true,
    helperFields: [
      { key: 'pt', label: 'PT Patient', unit: 'sec', placeholder: '14.5' },
      { key: 'ptCtrl', label: 'PT Control', unit: 'sec', placeholder: '12.0', defaultValue: '12.0' },
      { key: 'isi', label: 'ISI', unit: '', placeholder: '1.1', defaultValue: '1.1' },
    ],
  },
  PT_RATIO: {
    formulaId: 'PT_RATIO',
    label: 'Prothrombin Time Ratio (PT Ratio)',
    arabicLabel: 'نسبة زمن البروثرومبين',
    expression: 'PT Patient / PT Control',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'pt', label: 'PT Patient', unit: 'sec', placeholder: '14.5' },
      { key: 'ptCtrl', label: 'PT Control', unit: 'sec', placeholder: '12.0', defaultValue: '12.0' },
    ],
  },
  PT_ACT: {
    formulaId: 'PT_ACT',
    label: 'Prothrombin Activity / Concentration (%)',
    arabicLabel: 'نشاط البروثرومبين %',
    expression: 'Derived from INR / PT Ratio (approx. 100 / INR^1.5)',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'pt', label: 'PT Patient', unit: 'sec', placeholder: '12.5' },
      { key: 'ptCtrl', label: 'PT Control', unit: 'sec', placeholder: '12.0', defaultValue: '12.0' },
      { key: 'isi', label: 'ISI', unit: '', placeholder: '1.1', defaultValue: '1.1' },
    ],
  },
  APTT_RATIO: {
    formulaId: 'APTT_RATIO',
    label: 'aPTT Ratio',
    arabicLabel: 'نسبة زمن التخثر الجزئي aPTT',
    expression: 'aPTT Patient / aPTT Control',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'aptt', label: 'aPTT Pat', unit: 'sec', placeholder: '34' },
      { key: 'apttCtrl', label: 'aPTT Ctrl', unit: 'sec', placeholder: '30', defaultValue: '30' },
    ],
  },
  ROSNER: {
    formulaId: 'ROSNER',
    label: 'Rosner Index (ICA Mixing Study)',
    arabicLabel: 'مؤشر روزنر لدراسة الخلط',
    expression: '((aPTT_mix - aPTT_normal) / aPTT_patient) × 100',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'apttMix', label: 'aPTT 1:1 Mix', unit: 'sec', placeholder: '38' },
      { key: 'apttNorm', label: 'aPTT Normal', unit: 'sec', placeholder: '30', defaultValue: '30' },
      { key: 'apttPat', label: 'aPTT Patient', unit: 'sec', placeholder: '58' },
    ],
  },
  VWF_RATIO: {
    formulaId: 'VWF_RATIO',
    label: 'vWF Activity / Antigen Ratio',
    arabicLabel: 'نسبة نشاط/مستضد فون ويلبراند',
    expression: 'vWF:RCo Activity / vWF:Ag',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'vwfAct', label: 'vWF Act', unit: '%', placeholder: '65' },
      { key: 'vwfAg', label: 'vWF Ag', unit: '%', placeholder: '80' },
    ],
  },
  DRVVT_RATIO: {
    formulaId: 'DRVVT_RATIO',
    label: 'dRVVT Normalized Ratio',
    arabicLabel: 'نسبة مانع التخثر الذئبي dRVVT',
    expression: 'dRVVT Screen Ratio / Confirm Ratio',
    category: 'Hematology & Coagulation',
    bidirectional: true,
    helperFields: [
      { key: 'scr', label: 'Screen Ratio', unit: '', placeholder: '1.45' },
      { key: 'conf', label: 'Confirm Ratio', unit: '', placeholder: '1.05' },
    ],
  },
  APCR: {
    formulaId: 'APCR',
    label: 'APC Resistance Ratio',
    arabicLabel: 'نسبة مقاومة بروتين C المنشط',
    expression: 'aPTT(+APC) / aPTT(-APC)',
    category: 'Hematology & Coagulation',
    bidirectional: true,
    helperFields: [
      { key: 'plusApc', label: 'aPTT +APC', unit: 'sec', placeholder: '95' },
      { key: 'minusApc', label: 'aPTT -APC', unit: 'sec', placeholder: '35' },
    ],
  },
  DIC_SCORE: {
    formulaId: 'DIC_SCORE',
    label: 'ISTH Overt DIC Score',
    arabicLabel: 'مقياس التخثر المنتشر ISTH DIC',
    expression: 'Points from PLT + D-Dimer + PT Prolongation + Fibrinogen',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'plt', label: 'PLT', unit: '10^9/L', placeholder: '80' },
      { key: 'ddimer', label: 'D-Dimer', unit: 'µg/mL', placeholder: '4.5' },
      { key: 'ptProlong', label: 'PT +sec', unit: 'sec', placeholder: '4' },
      { key: 'fib', label: 'Fibrinogen', unit: 'mg/dL', placeholder: '120' },
    ],
  },

  // Endocrinology, Thyroid & Reproductive
  LH_FSH: {
    formulaId: 'LH_FSH',
    label: 'LH / FSH Ratio',
    arabicLabel: 'نسبة LH إلى FSH',
    expression: 'LH / FSH',
    category: 'Thyroid & Hormones',
    helperFields: [
      { key: 'lh', label: 'LH', unit: 'mIU/mL', placeholder: '12' },
      { key: 'fsh', label: 'FSH', unit: 'mIU/mL', placeholder: '5' },
    ],
  },
  FAI: {
    formulaId: 'FAI',
    label: 'Free Androgen Index (FAI %)',
    arabicLabel: 'مؤشر الأندروجين الحر FAI',
    expression: '(Total Testosterone [nmol/L] / SHBG [nmol/L]) × 100',
    category: 'Thyroid & Hormones',
    helperFields: [
      { key: 'testo', label: 'Total Testo', unit: 'ng/mL', placeholder: '0.8' },
      { key: 'shbg', label: 'SHBG', unit: 'nmol/L', placeholder: '40' },
    ],
  },
  FREE_TESTO: {
    formulaId: 'FREE_TESTO',
    label: 'Calculated Free Testosterone (Vermeulen)',
    arabicLabel: 'التستوستيرون الحر المحسوب (فيرمولين)',
    expression: 'Vermeulen Quadratic (Total Testo, SHBG, Albumin)',
    category: 'Thyroid & Hormones',
    bidirectional: true,
    helperFields: [
      { key: 'testo', label: 'Total Testo', unit: 'ng/mL', placeholder: '5.0' },
      { key: 'shbg', label: 'SHBG', unit: 'nmol/L', placeholder: '35' },
      { key: 'alb', label: 'Albumin', unit: 'g/dL', placeholder: '4.3', defaultValue: '4.3' },
    ],
  },
  BIOTESTO: {
    formulaId: 'BIOTESTO',
    label: 'Bioavailable Testosterone (Vermeulen)',
    arabicLabel: 'التستوستيرون المتاح حيوياً',
    expression: 'Free Testo + Albumin-bound Testo (Vermeulen)',
    category: 'Thyroid & Hormones',
    helperFields: [
      { key: 'testo', label: 'Total Testo', unit: 'ng/mL', placeholder: '5.0' },
      { key: 'shbg', label: 'SHBG', unit: 'nmol/L', placeholder: '35' },
      { key: 'alb', label: 'Albumin', unit: 'g/dL', placeholder: '4.3', defaultValue: '4.3' },
    ],
  },
  ARR: {
    formulaId: 'ARR',
    label: 'Aldosterone / Renin Ratio (ARR)',
    arabicLabel: 'نسبة الألدوستيرون إلى الرينين',
    expression: 'Aldosterone [ng/dL] / Renin',
    category: 'Thyroid & Hormones',
    helperFields: [
      { key: 'aldo', label: 'Aldosterone', unit: 'ng/dL', placeholder: '18' },
      { key: 'renin', label: 'Renin', unit: 'ng/mL/h', placeholder: '0.5' },
    ],
  },
  FTI: {
    formulaId: 'FTI',
    label: 'Free Thyroxine Index (FTI / T7)',
    arabicLabel: 'مؤشر الثايروكسين الحر FTI',
    expression: 'Total T4 [µg/dL] × (T3 Uptake [%] / 100)',
    category: 'Thyroid & Hormones',
    helperFields: [
      { key: 'tt4', label: 'Total T4', unit: 'µg/dL', placeholder: '8.5' },
      { key: 't3u', label: 'T3 Uptake', unit: '%', placeholder: '30' },
    ],
  },
  FT3_FT4: {
    formulaId: 'FT3_FT4',
    label: 'FT3 / FT4 Ratio',
    arabicLabel: 'نسبة FT3 إلى FT4',
    expression: 'FT3 [pmol/L] / FT4 [pmol/L]',
    category: 'Thyroid & Hormones',
    helperFields: [
      { key: 'ft3', label: 'FT3', unit: 'pg/mL', placeholder: '3.2' },
      { key: 'ft4', label: 'FT4', unit: 'ng/dL', placeholder: '1.2' },
    ],
  },
  TT3_TT4: {
    formulaId: 'TT3_TT4',
    label: 'TT3 / TT4 Ratio',
    arabicLabel: 'نسبة T3 الكلي إلى T4 الكلي',
    expression: 'Total T3 [ng/dL] / Total T4 [µg/dL]',
    category: 'Thyroid & Hormones',
    helperFields: [
      { key: 'tt3', label: 'Total T3', unit: 'ng/dL', placeholder: '130' },
      { key: 'tt4', label: 'Total T4', unit: 'µg/dL', placeholder: '8.0' },
    ],
  },
  TSHI: {
    formulaId: 'TSHI',
    label: "Jostel's TSH Index (TSHI)",
    arabicLabel: 'مؤشر جوستل للغدة النخامية والدرقية',
    expression: 'ln(TSH) + 0.1345 × FT4 [pmol/L]',
    category: 'Thyroid & Hormones',
    helperFields: [
      { key: 'tsh', label: 'TSH', unit: 'µIU/mL', placeholder: '2.0' },
      { key: 'ft4', label: 'FT4', unit: 'ng/dL', placeholder: '1.2' },
    ],
  },
  T_E2: {
    formulaId: 'T_E2',
    label: 'Testosterone / Estradiol Ratio (T/E2)',
    arabicLabel: 'نسبة التستوستيرون إلى الإستراديول',
    expression: 'Total Testosterone [ng/dL] / Estradiol [pg/mL]',
    category: 'Thyroid & Hormones',
    helperFields: [
      { key: 'testo', label: 'Total Testo', unit: 'ng/mL', placeholder: '5.0' },
      { key: 'e2', label: 'Estradiol', unit: 'pg/mL', placeholder: '30' },
    ],
  },
  E2_P4: {
    formulaId: 'E2_P4',
    label: 'Estradiol / Progesterone Ratio (E2/P4)',
    arabicLabel: 'نسبة الإستراديول إلى البروجسترون',
    expression: 'Estradiol [pg/mL] / Progesterone [ng/mL]',
    category: 'Thyroid & Hormones',
    helperFields: [
      { key: 'e2', label: 'Estradiol', unit: 'pg/mL', placeholder: '150' },
      { key: 'prog', label: 'Progesterone', unit: 'ng/mL', placeholder: '12' },
    ],
  },
  CORT_RATIO: {
    formulaId: 'CORT_RATIO',
    label: 'Cortisol AM / PM Ratio',
    arabicLabel: 'نسبة الكورتيزول الصباحي للمسائي',
    expression: 'Cortisol AM / Cortisol PM',
    category: 'Thyroid & Hormones',
    helperFields: [
      { key: 'cortAm', label: 'Cort AM', unit: 'µg/dL', placeholder: '15' },
      { key: 'cortPm', label: 'Cort PM', unit: 'µg/dL', placeholder: '5' },
    ],
  },
  PTH_CA: {
    formulaId: 'PTH_CA',
    label: 'PTH / Calcium Ratio',
    arabicLabel: 'نسبة هرمون جارات الدرقية للكالسيوم',
    expression: 'PTH [pg/mL] / Total Calcium [mg/dL]',
    category: 'Thyroid & Hormones',
    helperFields: [
      { key: 'pth', label: 'PTH', unit: 'pg/mL', placeholder: '55' },
      { key: 'ca', label: 'Calcium', unit: 'mg/dL', placeholder: '9.5' },
    ],
  },
  CA_P: {
    formulaId: 'CA_P',
    label: 'Calcium / Phosphorus Ratio',
    arabicLabel: 'نسبة الكالسيوم إلى الفوسفور',
    expression: 'Total Calcium [mg/dL] / Phosphorus [mg/dL]',
    category: 'Thyroid & Hormones',
    helperFields: [
      { key: 'ca', label: 'Calcium', unit: 'mg/dL', placeholder: '9.5' },
      { key: 'phos', label: 'Phosphorus', unit: 'mg/dL', placeholder: '3.5' },
    ],
  },
  TMSC: {
    formulaId: 'TMSC',
    label: 'Total Motile Sperm Count (TMSC)',
    arabicLabel: 'العدد الكلي للنطاف المتحركة',
    expression: 'Volume [mL] × Conc [M/mL] × (PR% / 100)',
    category: 'Pregnancy & Fertility',
    helperFields: [
      { key: 'vol', label: 'Volume', unit: 'mL', placeholder: '3.0' },
      { key: 'conc', label: 'Conc', unit: 'M/mL', placeholder: '40' },
      { key: 'pr', label: 'PR %', unit: '%', placeholder: '45' },
    ],
  },

  // Tumor Markers
  PSA_RATIO: {
    formulaId: 'PSA_RATIO',
    label: 'Free / Total PSA Ratio (%)',
    arabicLabel: 'نسبة PSA الحر إلى الكلي',
    expression: '(Free PSA / Total PSA) × 100',
    category: 'Tumor Markers',
    helperFields: [
      { key: 'fpsa', label: 'Free PSA', unit: 'ng/mL', placeholder: '1.0' },
      { key: 'psa', label: 'Total PSA', unit: 'ng/mL', placeholder: '5.0' },
    ],
  },
  PHI: {
    formulaId: 'PHI',
    label: 'Prostate Health Index (PHI)',
    arabicLabel: 'مؤشر صحة البروستات PHI',
    expression: '(p2PSA / Free PSA) × √(Total PSA)',
    category: 'Tumor Markers',
    helperFields: [
      { key: 'p2psa', label: 'p2PSA', unit: 'pg/mL', placeholder: '15' },
      { key: 'fpsa', label: 'Free PSA', unit: 'ng/mL', placeholder: '1.0' },
      { key: 'psa', label: 'Total PSA', unit: 'ng/mL', placeholder: '5.0' },
    ],
  },
  PSAD: {
    formulaId: 'PSAD',
    label: 'PSA Density (PSAD)',
    arabicLabel: 'كثافة مستضد البروستات PSAD',
    expression: 'Total PSA [ng/mL] / Prostate Volume [mL]',
    category: 'Tumor Markers',
    helperFields: [
      { key: 'psa', label: 'Total PSA', unit: 'ng/mL', placeholder: '5.0' },
      { key: 'pVol', label: 'Prostate Vol', unit: 'mL', placeholder: '40' },
    ],
  },
  PSAV: {
    formulaId: 'PSAV',
    label: 'PSA Velocity (PSAV)',
    arabicLabel: 'سرعة ارتفاع PSA السنوية',
    expression: '(PSA Current - PSA Previous) / Years',
    category: 'Tumor Markers',
    helperFields: [
      { key: 'psa', label: 'Current PSA', unit: 'ng/mL', placeholder: '4.8' },
      { key: 'psaPrev', label: 'Prev PSA', unit: 'ng/mL', placeholder: '3.9' },
      { key: 'years', label: 'Years', unit: 'yr', placeholder: '1.0', defaultValue: '1' },
    ],
  },
  PSADT: {
    formulaId: 'PSADT',
    label: 'PSA Doubling Time (PSADT)',
    arabicLabel: 'زمن تضاعف PSA (بالأشهر)',
    expression: '(ln(2) × Months) / ln(PSA Current / PSA Previous)',
    category: 'Tumor Markers',
    helperFields: [
      { key: 'psa', label: 'Current PSA', unit: 'ng/mL', placeholder: '6.0' },
      { key: 'psaPrev', label: 'Prev PSA', unit: 'ng/mL', placeholder: '3.0' },
      { key: 'months', label: 'Months', unit: 'mo', placeholder: '12', defaultValue: '12' },
    ],
  },
  ROMA: {
    formulaId: 'ROMA',
    label: 'ROMA Index (Ovarian Malignancy Risk)',
    arabicLabel: 'مؤشر ROMA لأورام المبيض',
    expression: 'Moore Logistic Model (CA-125, HE4, Menopausal Status)',
    category: 'Tumor Markers',
    helperFields: [
      { key: 'ca125', label: 'CA-125', unit: 'U/mL', placeholder: '45' },
      { key: 'he4', label: 'HE4', unit: 'pmol/L', placeholder: '85' },
      {
        key: 'meno',
        label: 'Menopause',
        type: 'select',
        options: [
          { value: 'pre', label: 'Pre-menopausal' },
          { value: 'post', label: 'Post-menopausal' },
        ],
        defaultValue: 'pre',
      },
    ],
  },
  CA125_CEA: {
    formulaId: 'CA125_CEA',
    label: 'CA-125 / CEA Ratio',
    arabicLabel: 'نسبة CA-125 إلى CEA',
    expression: 'CA-125 [U/mL] / CEA [ng/mL]',
    category: 'Tumor Markers',
    helperFields: [
      { key: 'ca125', label: 'CA-125', unit: 'U/mL', placeholder: '150' },
      { key: 'cea', label: 'CEA', unit: 'ng/mL', placeholder: '3.0' },
    ],
  },

  // Immunology & Body Fluids
  CD4_CD8: {
    formulaId: 'CD4_CD8',
    label: 'CD4 / CD8 Ratio',
    arabicLabel: 'نسبة الخلايا اللمفاوية CD4/CD8',
    expression: 'CD4 / CD8',
    category: 'Immunology & Serology',
    helperFields: [
      { key: 'cd4', label: 'CD4', unit: 'cells/µL', placeholder: '800' },
      { key: 'cd8', label: 'CD8', unit: 'cells/µL', placeholder: '500' },
    ],
  },
  FLC_RATIO: {
    formulaId: 'FLC_RATIO',
    label: 'Free Light Chain Ratio (Kappa / Lambda)',
    arabicLabel: 'نسبة السلاسل الخفيفة الحرة كابا/لامدا',
    expression: 'Free Kappa / Free Lambda',
    category: 'Immunology & Serology',
    bidirectional: true,
    helperFields: [
      { key: 'kappa', label: 'Free Kappa', unit: 'mg/L', placeholder: '12' },
      { key: 'lambda', label: 'Free Lambda', unit: 'mg/L', placeholder: '15' },
    ],
  },
  CSF_GLU_R: {
    formulaId: 'CSF_GLU_R',
    label: 'CSF / Serum Glucose Ratio',
    arabicLabel: 'نسبة غلوكوز السائل الشوكي للدم',
    expression: 'CSF Glucose / Serum Glucose',
    category: 'Urine & Body Fluids',
    helperFields: [
      { key: 'csfGlu', label: 'CSF Glu', unit: 'mg/dL', placeholder: '60' },
      { key: 'sGlu', label: 'Serum Glu', unit: 'mg/dL', placeholder: '95' },
    ],
  },
  QALB: {
    formulaId: 'QALB',
    label: 'CSF / Serum Albumin Quotient (Qalb)',
    arabicLabel: 'حاصل ألبومين السائل الشوكي',
    expression: 'CSF Albumin [mg/L] / Serum Albumin [g/L]',
    category: 'Urine & Body Fluids',
    helperFields: [
      { key: 'csfAlb', label: 'CSF Alb', unit: 'mg/L', placeholder: '220' },
      { key: 'alb', label: 'Serum Alb', unit: 'g/dL', placeholder: '4.2' },
    ],
  },
  CSF_IGG_IDX: {
    formulaId: 'CSF_IGG_IDX',
    label: 'CSF IgG Index',
    arabicLabel: 'مؤشر IgG في السائل الشوكي',
    expression: '(CSF IgG / Serum IgG) ÷ (CSF Alb / Serum Alb)',
    category: 'Immunology & Serology',
    helperFields: [
      { key: 'csfIgg', label: 'CSF IgG', unit: 'mg/dL', placeholder: '3.0' },
      { key: 'sIgg', label: 'Serum IgG', unit: 'mg/dL', placeholder: '1100' },
      { key: 'csfAlb', label: 'CSF Alb', unit: 'mg/dL', placeholder: '20' },
      { key: 'sAlb', label: 'Serum Alb', unit: 'g/dL', placeholder: '4.2' },
    ],
  },
  SAAG: {
    formulaId: 'SAAG',
    label: 'SAAG (Serum-Ascites Albumin Gradient)',
    arabicLabel: 'تدرج الألبومين في سائل الاستسقاء SAAG',
    expression: 'Serum Albumin [g/dL] - Ascitic Albumin [g/dL]',
    category: 'Urine & Body Fluids',
    helperFields: [
      { key: 'alb', label: 'Serum Alb', unit: 'g/dL', placeholder: '3.6' },
      { key: 'ascAlb', label: 'Ascitic Alb', unit: 'g/dL', placeholder: '1.8' },
    ],
  },
  ASC_PMN: {
    formulaId: 'ASC_PMN',
    label: 'Ascitic Fluid Absolute PMN Count',
    arabicLabel: 'العد المطلق للعدلات بسائل الاستسقاء',
    expression: 'Ascitic WBC [/µL] × (PMN% / 100)',
    category: 'Urine & Body Fluids',
    helperFields: [
      { key: 'ascWbc', label: 'Ascitic WBC', unit: '/µL', placeholder: '500' },
      { key: 'pmnPct', label: 'PMN %', unit: '%', placeholder: '60' },
    ],
  },
  LIGHTS: {
    formulaId: 'LIGHTS',
    label: "Light's Criteria (Pleural Effusion)",
    arabicLabel: 'معايير لايت للسائل الجنبي',
    expression: 'P/S Prot > 0.5 | P/S LDH > 0.6 | P LDH > 2/3 ULN',
    category: 'Urine & Body Fluids',
    bidirectional: true,
    helperFields: [
      { key: 'pProt', label: 'Pleural Prot', unit: 'g/dL', placeholder: '4.0' },
      { key: 'tp', label: 'Serum TP', unit: 'g/dL', placeholder: '7.0' },
      { key: 'pLdh', label: 'Pleural LDH', unit: 'U/L', placeholder: '220' },
      { key: 'ldh', label: 'Serum LDH', unit: 'U/L', placeholder: '280' },
    ],
  },
  SEAG: {
    formulaId: 'SEAG',
    label: 'Serum-Effusion Albumin Gradient (SEAG)',
    arabicLabel: 'تدرج الألبومين بالسائل الجنبي SEAG',
    expression: 'Serum Albumin - Pleural Albumin',
    category: 'Urine & Body Fluids',
    helperFields: [
      { key: 'alb', label: 'Serum Alb', unit: 'g/dL', placeholder: '3.8' },
      { key: 'pAlb', label: 'Pleural Alb', unit: 'g/dL', placeholder: '2.2' },
    ],
  },
  STOOL_OSM_GAP: {
    formulaId: 'STOOL_OSM_GAP',
    label: 'Stool Osmotic Gap',
    arabicLabel: 'الفجوة الأسموزية في البراز',
    expression: '290 - 2 × (Stool Na + Stool K)',
    category: 'Urine & Body Fluids',
    helperFields: [
      { key: 'stNa', label: 'Stool Na', unit: 'mmol/L', placeholder: '45' },
      { key: 'stK', label: 'Stool K', unit: 'mmol/L', placeholder: '35' },
    ],
  },
  SFLT_PLGF: {
    formulaId: 'SFLT_PLGF',
    label: 'sFlt-1 / PlGF Ratio (Preeclampsia)',
    arabicLabel: 'نسبة sFlt-1 إلى PlGF لتسمم الحمل',
    expression: 'sFlt-1 [pg/mL] / PlGF [pg/mL]',
    category: 'Pregnancy & Fertility',
    helperFields: [
      { key: 'sflt', label: 'sFlt-1', unit: 'pg/mL', placeholder: '2500' },
      { key: 'plgf', label: 'PlGF', unit: 'pg/mL', placeholder: '120' },
    ],
  },
  PG_RATIO: {
    formulaId: 'PG_RATIO',
    label: 'Pepsinogen I / II Ratio',
    arabicLabel: 'نسبة الببسينوجين I / II',
    expression: 'Pepsinogen I / Pepsinogen II',
    category: 'Tumor Markers',
    helperFields: [
      { key: 'pg1', label: 'PG I', unit: 'ng/mL', placeholder: '80' },
      { key: 'pg2', label: 'PG II', unit: 'ng/mL', placeholder: '15' },
    ],
  },
  LACT_PYR: {
    formulaId: 'LACT_PYR',
    label: 'Lactate / Pyruvate Ratio',
    arabicLabel: 'نسبة اللاكتات إلى البيروفات',
    expression: 'Lactate [mmol/L] / Pyruvate [mmol/L]',
    category: 'Molecular & Genetics',
    helperFields: [
      { key: 'lact', label: 'Lactate', unit: 'mmol/L', placeholder: '1.5' },
      { key: 'pyr', label: 'Pyruvate', unit: 'mmol/L', placeholder: '0.1' },
    ],
  },
  ACCR: {
    formulaId: 'ACCR',
    label: 'Amylase / Creatinine Clearance Ratio (%)',
    arabicLabel: 'نسبة تصفية الأميليز للكرياتينين',
    expression: '(U_Amy × S_Cr) / (S_Amy × U_Cr) × 100',
    category: 'Clinical Chemistry & Diabetes',
    helperFields: [
      { key: 'uAmy', label: 'Urine Amy', unit: 'U/L', placeholder: '400' },
      { key: 'amy', label: 'Serum Amy', unit: 'U/L', placeholder: '150' },
      { key: 'uCreat', label: 'Urine Cr', unit: 'mg/dL', placeholder: '100' },
      { key: 'creat', label: 'Serum Cr', unit: 'mg/dL', placeholder: '1.0' },
    ],
  },
  C3_C4: {
    formulaId: 'C3_C4',
    label: 'Complement C3 / C4 Ratio',
    arabicLabel: 'نسبة المتممة C3 إلى C4',
    expression: 'C3 / C4',
    category: 'Autoimmune & Rheumatology',
    helperFields: [
      { key: 'c3', label: 'C3', unit: 'mg/dL', placeholder: '115' },
      { key: 'c4', label: 'C4', unit: 'mg/dL', placeholder: '25' },
    ],
  },

  // Trace Elements, TDM & General
  FREE_CU: {
    formulaId: 'FREE_CU',
    label: 'Non-Ceruloplasmin (Free) Copper',
    arabicLabel: 'النحاس الحر (داء ويلسون)',
    expression: 'Serum Copper [µg/dL] - (3.0 × Ceruloplasmin [mg/dL])',
    category: 'Vitamins & Minerals',
    helperFields: [
      { key: 'cu', label: 'Copper', unit: 'µg/dL', placeholder: '100' },
      { key: 'ceru', label: 'Ceruloplasmin', unit: 'mg/dL', placeholder: '28' },
    ],
  },
  CU_ZN: {
    formulaId: 'CU_ZN',
    label: 'Copper / Zinc Ratio',
    arabicLabel: 'نسبة النحاس إلى الزنك',
    expression: 'Serum Copper / Serum Zinc',
    category: 'Vitamins & Minerals',
    helperFields: [
      { key: 'cu', label: 'Copper', unit: 'µg/dL', placeholder: '100' },
      { key: 'zn', label: 'Zinc', unit: 'µg/dL', placeholder: '95' },
    ],
  },
  PHENY_CORR: {
    formulaId: 'PHENY_CORR',
    label: 'Corrected Phenytoin (Sheiner-Tozer)',
    arabicLabel: 'الفينيتوين المصحح بالألبومين',
    expression: 'Phenytoin / (0.2 × Albumin [g/dL] + 0.1)',
    category: 'Toxicology & Drugs',
    helperFields: [
      { key: 'pheny', label: 'Phenytoin', unit: 'µg/mL', placeholder: '10' },
      { key: 'alb', label: 'Albumin', unit: 'g/dL', placeholder: '2.5' },
    ],
  },
  RHIG: {
    formulaId: 'RHIG',
    label: 'RhIG (Anti-D) Dose Calculation',
    arabicLabel: 'حساب جرعة الأنتي-D (كلايهاور-بيتكي)',
    expression: 'Vials (300 µg) from Kleihauer-Betke % Fetal Cells',
    category: 'Blood Bank',
    helperFields: [{ key: 'fetalPct', label: 'Fetal Cells', unit: '%', placeholder: '0.6' }],
  },
  BMI: {
    formulaId: 'BMI',
    label: 'Body Mass Index (BMI)',
    arabicLabel: 'مؤشر كتلة الجسم BMI',
    expression: 'Weight [kg] / (Height [m])²',
    category: 'General',
    helperFields: [
      { key: 'weight', label: 'Weight', unit: 'kg', placeholder: '75' },
      { key: 'height', label: 'Height', unit: 'cm', placeholder: '175' },
    ],
  },
  BSA: {
    formulaId: 'BSA',
    label: 'Body Surface Area (Mosteller BSA)',
    arabicLabel: 'مساحة سطح الجسم BSA',
    expression: '√((Height [cm] × Weight [kg]) / 3600)',
    category: 'General',
    helperFields: [
      { key: 'height', label: 'Height', unit: 'cm', placeholder: '175' },
      { key: 'weight', label: 'Weight', unit: 'kg', placeholder: '75' },
    ],
  },
  EPVS: {
    formulaId: 'EPVS',
    label: 'Estimated Plasma Volume Status (ePVS)',
    arabicLabel: 'تقدير حالة حجم البلازما ePVS',
    expression: '(100 - HCT [%]) / Hb [g/dL]',
    category: 'Hematology & Coagulation',
    helperFields: [
      { key: 'hct', label: 'HCT', unit: '%', placeholder: '40' },
      { key: 'hb', label: 'Hb', unit: 'g/dL', placeholder: '13.5' },
    ],
  },
};

export function getFormulaMetadataForTest(item: DerivedTestIdentity): ClinicalFormulaMetadata | null {
  const slot = identifyAnalyteSlot(item);
  if (!slot) return null;
  return FORMULA_METADATA_BY_SLOT[slot] || null;
}

export function isFormulaCalculatedTest(item: DerivedTestIdentity): boolean {
  const meta = getFormulaMetadataForTest(item);
  if (!meta) return Boolean(item.isCalculated || item.test?.isCalculated);
  return !meta.bidirectional || Boolean(item.isCalculated || item.test?.isCalculated);
}

export function hasAnyFormulaSupport(item: DerivedTestIdentity): boolean {
  return getFormulaMetadataForTest(item) !== null;
}

export function matchesClinicalFormulaSearch(item: DerivedTestIdentity, queryLower: string): boolean {
  const q = String(queryLower || '').trim().toLowerCase();
  if (!q) return false;
  const meta = getFormulaMetadataForTest(item);
  if (!meta) return false;
  return (
    meta.label.toLowerCase().includes(q) ||
    meta.arabicLabel.toLowerCase().includes(q) ||
    meta.formulaId.toLowerCase().includes(q)
  );
}

export function listAllClinicalFormulas(): ClinicalFormulaMetadata[] {
  return Object.values(FORMULA_METADATA_BY_SLOT).filter((x): x is ClinicalFormulaMetadata => Boolean(x));
}

// ============================================================================
// 6. Multi-Pass Unified Derivation Engine (`computeAllDerivedTests`)
// ============================================================================

interface InternalEntry {
  key: string;
  slot: AnalyteSlot | null;
  raw: DerivedTestEntryInput;
  unit: string;
  valueNum: number | null;
  valueStr: string;
  isDirectOverride: boolean;
  isCalculated: boolean;
  refHigh: number | null;
}

/**
 * Evaluates ALL clinical formulas across a sample's test entries in up to 3 topological passes.
 *
 * Returns a Map keyed by each entry's `key` (or `testId` / `id`) containing only entries whose
 * test matches a clinical formula and is NOT locked by `isDirectOverride` (nor a manually-typed
 * bidirectional primary test).
 */
export function computeAllDerivedTests(
  rawEntries: DerivedTestEntryInput[],
  patient?: DerivedPatientContext,
  extraInputsByKey?: Record<string, Record<string, string | number>>
): Map<string, ComputedDerivedResult> {
  const out = new Map<string, ComputedDerivedResult>();
  if (!Array.isArray(rawEntries) || rawEntries.length === 0) return out;

  const ageYears = resolvePatientAgeYears(patient);
  const gender = patient?.gender || 'MALE';
  const isFemale = normalizeClinicalGender(gender) === 'FEMALE';

  const entries: InternalEntry[] = rawEntries.map((raw, idx) => {
    const key = String(raw.key || raw.testId || raw.test?.id || raw.id || `row-${idx}`);
    const valRaw = raw.value !== undefined ? raw.value : raw.resultValue;
    const valueStr = valRaw !== undefined && valRaw !== null ? String(valRaw).trim() : '';
    const unit = String(raw.unit || raw.test?.unit || '').trim();
    const slot = identifyAnalyteSlot(raw);
    const refHigh =
      (isFemale ? (raw.normalFemaleHigh ?? raw.test?.normalFemaleHigh) : (raw.normalMaleHigh ?? raw.test?.normalMaleHigh)) ??
      raw.refRangeHigh ??
      raw.test?.refRangeHigh ??
      null;
    return {
      key,
      slot,
      raw,
      unit,
      valueNum: parseEntryNumber(valueStr),
      valueStr,
      isDirectOverride: Boolean(raw.isDirectOverride || (raw.notes || '').includes('مباشر')),
      isCalculated: Boolean(raw.isCalculated),
      refHigh: typeof refHigh === 'number' && Number.isFinite(refHigh) && refHigh > 0 ? refHigh : null,
    };
  });

  // Track which entries are user-typed primary values on bidirectional tests so we never overwrite them
  const isBidirectionalProtected = (e: InternalEntry, meta: ClinicalFormulaMetadata): boolean => {
    if (e.isDirectOverride) return true;
    if (!meta.bidirectional) return false;
    // If bidirectional (e.g. UREA, BUN, TIBC, UIBC, OSM, FREE_TESTO, INR, MCV...) and has a non-empty value NOT marked isCalculated, protect it!
    return e.valueStr !== '' && !e.isCalculated;
  };

  // Multi-pass evaluation (max 3 passes to propagate chains like TP+Alb -> Globulin -> A/G, Urea -> BUN -> Osm -> OsmGap, Iron+UIBC -> TIBC -> TSAT)
  for (let pass = 0; pass < 3; pass++) {
    let anyChanged = false;

    // Build slot -> best numeric entry map (preferring entries with valid numeric values)
    const slotEntry = new Map<AnalyteSlot, InternalEntry>();
    const presentSlots = new Set<AnalyteSlot>();
    for (const e of entries) {
      if (!e.slot) continue;
      presentSlots.add(e.slot);
      const prev = slotEntry.get(e.slot);
      if (!prev || (prev.valueNum === null && e.valueNum !== null)) {
        slotEntry.set(e.slot, e);
      }
    }

    const getVal = (s: AnalyteSlot): number | null => slotEntry.get(s)?.valueNum ?? null;
    const getUnit = (s: AnalyteSlot): string => slotEntry.get(s)?.unit || '';
    const hasSlot = (s: AnalyteSlot): boolean => presentSlots.has(s);

    // Pre-compute Lipid Panel (unit-aware, respecting Direct LDL override)
    const tcE = slotEntry.get('TC');
    const hdlE = slotEntry.get('HDL');
    const tgE = slotEntry.get('TG');
    const ldlE = slotEntry.get('LDL');
    const lipidUnitsPresent = [tcE, hdlE, tgE]
      .filter((e) => e && e.valueNum !== null && e.unit && e.unit !== '-')
      .map((e) => normalizeLipidUnit(e!.unit));
    const hasLipidUnitMismatch = new Set(lipidUnitsPresent).size > 1;
    const effectiveLipidUnit = normalizeLipidUnit(tgE?.unit || tcE?.unit || hdlE?.unit || 'mg/dL');
    const directLdlVal =
      ldlE && (ldlE.isDirectOverride || (!ldlE.isCalculated && ldlE.valueNum !== null && !(tcE && hdlE && tgE)))
        ? ldlE.valueNum
        : null;
    const lipidPanel =
      !hasLipidUnitMismatch && (tcE?.valueNum !== null || hdlE?.valueNum !== null || tgE?.valueNum !== null)
        ? calculateLipidPanel(tcE?.valueNum, hdlE?.valueNum, tgE?.valueNum, effectiveLipidUnit, directLdlVal)
        : null;

    // Pre-compute HOMA-IR via canonical helper
    const homaSummary = computeHomaIrFromTestEntries(
      entries.map((e) => ({
        ...e.raw,
        value: e.valueStr,
        unit: e.unit,
      }))
    );

    for (const e of entries) {
      if (!e.slot) continue;
      const meta = FORMULA_METADATA_BY_SLOT[e.slot];
      if (!meta) continue;
      if (isBidirectionalProtected(e, meta)) continue;

      const extra = extraInputsByKey?.[e.key];
      const numOrExtra = (s: AnalyteSlot, extraKey?: string): number | null => {
        const fromSample = getVal(s);
        if (fromSample !== null) return fromSample;
        return extraKey ? parseExtraNumber(extra, extraKey) : null;
      };
      const extraNum = (k: string): number | null => parseExtraNumber(extra, k);
      const effAge = ageYears !== null && ageYears > 0 ? ageYears : extraNum('age');

      let res: ComputedDerivedResult | null = null;
      const makeRes = (
        value: number | null,
        formattedValue: string,
        hasRequiredInputsInSample: boolean,
        opts?: { interpretation?: string; invalidReason?: string; isPurelyDerivedFromSample?: boolean; isInvalidPlaceholder?: boolean }
      ): ComputedDerivedResult => ({
        formulaId: meta.formulaId,
        formulaLabel: meta.label,
        formulaExpression: meta.expression,
        value,
        formattedValue,
        interpretation: opts?.interpretation,
        invalidReason: opts?.invalidReason,
        hasRequiredInputsInSample,
        isPurelyDerivedFromSample: opts?.isPurelyDerivedFromSample ?? true,
        isInvalidPlaceholder: opts?.isInvalidPlaceholder,
      });

      switch (e.slot) {
        // ==================== 1. LIPIDS & CARDIAC ====================
        case 'LDL': {
          const hasInputs = hasSlot('TC') && hasSlot('HDL') && hasSlot('TG');
          if (hasLipidUnitMismatch) {
            res = makeRes(null, '', hasInputs, { invalidReason: 'Unit mismatch (mg/dL vs mmol/L)' });
          } else if (lipidPanel && tcE?.valueNum !== null && hdlE?.valueNum !== null && tgE?.valueNum !== null) {
            const v = lipidPanel.ldl.value;
            const inv = lipidPanel.ldl.invalidReason;
            res = makeRes(v, v !== null ? String(v) : inv ? LIPID_NOT_CALCULATED_MSG : '', hasInputs, {
              invalidReason: inv,
              isInvalidPlaceholder: v === null && Boolean(inv),
            });
          } else {
            const tcX = numOrExtra('TC', 'tc'), hdlX = numOrExtra('HDL', 'hdl'), tgX = numOrExtra('TG', 'tg');
            if (tcX !== null && hdlX !== null && tgX !== null) {
              const p = calculateLipidPanel(tcX, hdlX, tgX, effectiveLipidUnit);
              res = makeRes(p.ldl.value, p.ldl.value !== null ? String(p.ldl.value) : (p.ldl.invalidReason ? LIPID_NOT_CALCULATED_MSG : ''), hasInputs, {
                invalidReason: p.ldl.invalidReason,
                isInvalidPlaceholder: p.ldl.value === null && Boolean(p.ldl.invalidReason),
              });
            } else {
              res = makeRes(null, '', hasInputs);
            }
          }
          break;
        }
        case 'VLDL': {
          const hasInputs = hasSlot('TG');
          if (hasLipidUnitMismatch) {
            res = makeRes(null, '', hasInputs, { invalidReason: 'Unit mismatch (mg/dL vs mmol/L)' });
          } else {
            const tgX = numOrExtra('TG', 'tg');
            if (tgX !== null) {
              const p = calculateLipidPanel(undefined, undefined, tgX, effectiveLipidUnit);
              res = makeRes(p.vldl.value, p.vldl.value !== null ? String(p.vldl.value) : (p.vldl.invalidReason ? LIPID_NOT_CALCULATED_MSG : ''), hasInputs, {
                invalidReason: p.vldl.invalidReason,
                isInvalidPlaceholder: p.vldl.value === null && Boolean(p.vldl.invalidReason),
              });
            } else {
              res = makeRes(null, '', hasInputs);
            }
          }
          break;
        }
        case 'NON_HDL': {
          const hasInputs = hasSlot('TC') && hasSlot('HDL');
          if (hasLipidUnitMismatch) {
            res = makeRes(null, '', hasInputs, { invalidReason: 'Unit mismatch (mg/dL vs mmol/L)' });
          } else {
            const tcX = numOrExtra('TC', 'tc'), hdlX = numOrExtra('HDL', 'hdl');
            if (tcX !== null && hdlX !== null && tcX >= hdlX) {
              const p = calculateLipidPanel(tcX, hdlX, undefined, effectiveLipidUnit);
              res = makeRes(p.nonHdl.value, p.nonHdl.value !== null ? String(p.nonHdl.value) : '', hasInputs);
            } else {
              res = makeRes(null, '', hasInputs);
            }
          }
          break;
        }
        case 'TC_HDL': {
          const hasInputs = hasSlot('TC') && hasSlot('HDL');
          const tcX = numOrExtra('TC', 'tc'), hdlX = numOrExtra('HDL', 'hdl');
          if (!hasLipidUnitMismatch && tcX !== null && hdlX !== null && hdlX > 0) {
            const val = roundTo(tcX / hdlX, 1);
            res = makeRes(val, String(val), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs, hasLipidUnitMismatch ? { invalidReason: 'Unit mismatch (mg/dL vs mmol/L)' } : undefined);
          }
          break;
        }
        case 'LDL_HDL': {
          const hasInputs = (hasSlot('LDL') || (hasSlot('TC') && hasSlot('TG'))) && hasSlot('HDL');
          const ldlX = numOrExtra('LDL', 'ldl') ?? (lipidPanel?.ldl.value ?? null);
          const hdlX = numOrExtra('HDL', 'hdl');
          if (!hasLipidUnitMismatch && ldlX !== null && hdlX !== null && hdlX > 0 && ldlX >= 0) {
            const val = roundTo(ldlX / hdlX, 1);
            res = makeRes(val, String(val), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'LDL_SAMPSON': {
          const hasInputs = hasSlot('TC') && hasSlot('HDL') && hasSlot('TG');
          const tcX = numOrExtra('TC', 'tc'), hdlX = numOrExtra('HDL', 'hdl'), tgX = numOrExtra('TG', 'tg');
          if (tcX !== null && hdlX !== null && tgX !== null && !hasLipidUnitMismatch) {
            const s = calculateLdlSampson(tcX, hdlX, tgX, effectiveLipidUnit);
            res = makeRes(s.value, s.value !== null ? fmtNum(s.value, effectiveLipidUnit === 'mmol/L' ? 2 : 1) : (s.invalidReason || ''), hasInputs, {
              invalidReason: s.invalidReason,
              isInvalidPlaceholder: s.value === null && Boolean(s.invalidReason),
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'LDL_MARTIN': {
          const hasInputs = hasSlot('TC') && hasSlot('HDL') && hasSlot('TG');
          const tcX = numOrExtra('TC', 'tc'), hdlX = numOrExtra('HDL', 'hdl'), tgX = numOrExtra('TG', 'tg');
          if (tcX !== null && hdlX !== null && tgX !== null && !hasLipidUnitMismatch) {
            const m = calculateLdlMartinHopkins(tcX, hdlX, tgX, effectiveLipidUnit);
            res = makeRes(m.value, m.value !== null ? fmtNum(m.value, effectiveLipidUnit === 'mmol/L' ? 2 : 1) : (m.invalidReason || ''), hasInputs, {
              invalidReason: m.invalidReason,
              isInvalidPlaceholder: m.value === null && Boolean(m.invalidReason),
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'REMNANT_C': {
          const hasInputs = hasSlot('TC') && hasSlot('HDL') && (hasSlot('LDL') || hasSlot('TG'));
          const tcX = numOrExtra('TC', 'tc'), hdlX = numOrExtra('HDL', 'hdl');
          const ldlX = numOrExtra('LDL', 'ldl') ?? (lipidPanel?.ldl.value ?? null);
          if (tcX !== null && hdlX !== null && ldlX !== null && !hasLipidUnitMismatch) {
            const val = roundTo(Math.max(0, tcX - hdlX - ldlX), effectiveLipidUnit === 'mmol/L' ? 2 : 1);
            res = makeRes(val, fmtNum(val, effectiveLipidUnit === 'mmol/L' ? 2 : 1), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'TG_HDL': {
          const hasInputs = hasSlot('TG') && hasSlot('HDL');
          const tgX = numOrExtra('TG', 'tg'), hdlX = numOrExtra('HDL', 'hdl');
          if (tgX !== null && hdlX !== null && hdlX > 0) {
            const val = roundTo(tgX / hdlX, 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'AIP': {
          const hasInputs = hasSlot('TG') && hasSlot('HDL');
          const tgX = numOrExtra('TG', 'tg'), hdlX = numOrExtra('HDL', 'hdl');
          if (tgX !== null && hdlX !== null && tgX > 0 && hdlX > 0) {
            const a = calculateAip(tgX, hdlX, getUnit('TG'), getUnit('HDL'));
            res = makeRes(a.value, a.value !== null ? fmtNum(a.value, 2) : '', hasInputs, { interpretation: a.interpretation });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'AC_INDEX':
        case 'NHHR': {
          const hasInputs = hasSlot('TC') && hasSlot('HDL');
          const tcX = numOrExtra('TC', 'tc'), hdlX = numOrExtra('HDL', 'hdl');
          if (tcX !== null && hdlX !== null && hdlX > 0 && tcX >= hdlX) {
            const val = roundTo((tcX - hdlX) / hdlX, 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'TYG': {
          const hasInputs = hasSlot('TG') && hasSlot('FBS');
          const tgX = numOrExtra('TG', 'tg'), fbsX = numOrExtra('FBS', 'fbs');
          if (tgX !== null && fbsX !== null && tgX > 0 && fbsX > 0) {
            const t = calculateTygIndex(tgX, fbsX, getUnit('TG'), getUnit('FBS'));
            res = makeRes(t.value, t.value !== null ? fmtNum(t.value, 2) : '', hasInputs, { interpretation: t.interpretation });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'APO_RATIO': {
          const hasInputs = hasSlot('APOB') && hasSlot('APOA1');
          const bX = numOrExtra('APOB', 'apob'), aX = numOrExtra('APOA1', 'apoa1');
          if (bX !== null && aX !== null && aX > 0 && bX >= 0) {
            const bMg = toApoMgDl(bX, getUnit('APOB'));
            const aMg = toApoMgDl(aX, getUnit('APOA1'));
            const val = roundTo(bMg / aMg, 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'APOB_LDL': {
          const hasInputs = hasSlot('APOB') && hasSlot('LDL');
          const bX = numOrExtra('APOB', 'apob'), ldlX = numOrExtra('LDL', 'ldl');
          if (bX !== null && ldlX !== null && ldlX > 0 && bX >= 0) {
            const bMg = toApoMgDl(bX, getUnit('APOB'));
            const ldlMg = toCholMgDl(ldlX, getUnit('LDL'));
            const val = roundTo(bMg / ldlMg, 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'CKMB_RI': {
          const hasInputs = hasSlot('CKMB') && hasSlot('CK');
          const mbX = numOrExtra('CKMB', 'ckmb'), ckX = numOrExtra('CK', 'ck');
          if (mbX !== null && ckX !== null && ckX > 0 && mbX >= 0) {
            const val = roundTo((mbX / ckX) * 100, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs, {
              interpretation: val >= 4.0 ? 'Suggestive of myocardial injury' : 'Suggestive of skeletal muscle source',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }

        // ==================== 2. LIVER & FIBROSIS ====================
        case 'IBIL': {
          const hasInputs = hasSlot('TBIL') && hasSlot('DBIL');
          const tbX = numOrExtra('TBIL', 'tbil'), dbX = numOrExtra('DBIL', 'dbil');
          if (tbX !== null && dbX !== null) {
            const b = calculateIndirectBilirubin(tbX, dbX);
            res = makeRes(b.value, b.value !== null ? fmtNum(b.value, 2) : '', hasInputs, {
              invalidReason: b.invalidReason,
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'DBIL_TBIL': {
          const hasInputs = hasSlot('DBIL') && hasSlot('TBIL');
          const dbX = numOrExtra('DBIL', 'dbil'), tbX = numOrExtra('TBIL', 'tbil');
          if (dbX !== null && tbX !== null && tbX > 0 && dbX >= 0 && dbX <= tbX) {
            const val = roundTo((dbX / tbX) * 100, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs, {
              interpretation: val > 20 ? 'Conjugated predominance (> 20%)' : 'Unconjugated predominance (<= 20%)',
            });
          } else {
            res = makeRes(null, '', hasInputs, dbX !== null && tbX !== null && dbX > tbX ? { invalidReason: 'Direct > Total Bilirubin' } : undefined);
          }
          break;
        }
        case 'GLOB': {
          const hasInputs = hasSlot('TP') && hasSlot('ALB');
          const tpX = numOrExtra('TP', 'tp'), albX = numOrExtra('ALB', 'alb');
          if (tpX !== null && albX !== null && tpX >= albX) {
            const val = roundTo(tpX - albX, 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs, tpX !== null && albX !== null && albX > tpX ? { invalidReason: 'Albumin > Total Protein' } : undefined);
          }
          break;
        }
        case 'AG_RATIO': {
          const hasInputs = hasSlot('ALB') && (hasSlot('TP') || hasSlot('GLOB'));
          const albX = numOrExtra('ALB', 'alb');
          const tpX = numOrExtra('TP', 'tp');
          const globX = getVal('GLOB');
          if (albX !== null && tpX !== null) {
            const ag = calculateAgRatio(tpX, albX);
            res = makeRes(ag.value, ag.value !== null ? fmtNum(ag.value, 2) : '', hasInputs);
          } else if (albX !== null && globX !== null && globX > 0) {
            const val = roundTo(albX / globX, 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'DE_RITIS': {
          const hasInputs = hasSlot('AST') && hasSlot('ALT');
          const astX = numOrExtra('AST', 'ast'), altX = numOrExtra('ALT', 'alt');
          if (astX !== null && altX !== null && altX > 0 && astX >= 0) {
            const dr = calculateDeRitis(astX, altX);
            res = makeRes(dr.value, fmtNum(dr.value, 2), hasInputs, { interpretation: dr.interpretation });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'FIB4': {
          const hasInputs = hasSlot('AST') && hasSlot('ALT') && hasSlot('PLT') && effAge !== null;
          const astX = numOrExtra('AST', 'ast'), altX = numOrExtra('ALT', 'alt'), pltX = numOrExtra('PLT', 'plt');
          if (effAge !== null && astX !== null && altX !== null && pltX !== null) {
            const f = calculateFib4(effAge, astX, altX, pltX, getUnit('PLT'));
            res = makeRes(f.value, f.value !== null ? fmtNum(f.value, 2) : '', hasInputs, { interpretation: f.interpretation });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'APRI': {
          const hasInputs = hasSlot('AST') && hasSlot('PLT');
          const astX = numOrExtra('AST', 'ast'), pltX = numOrExtra('PLT', 'plt');
          const ulnAst = extraNum('ulnAst') ?? slotEntry.get('AST')?.refHigh ?? (isFemale ? 32 : 40);
          if (astX !== null && pltX !== null) {
            const a = calculateApri(astX, pltX, ulnAst, getUnit('PLT'));
            res = makeRes(a.value, a.value !== null ? fmtNum(a.value, 2) : '', hasInputs, { interpretation: a.interpretation });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'MELD': {
          const hasInputs = hasSlot('TBIL') && hasSlot('INR') && hasSlot('CREAT');
          const tbX = numOrExtra('TBIL', 'tbil'), inrX = numOrExtra('INR', 'inr'), crX = numOrExtra('CREAT', 'creat');
          if (tbX !== null && inrX !== null && crX !== null) {
            const m = calculateMeld(tbX, inrX, crX, getUnit('TBIL'), getUnit('CREAT'));
            if (m) res = makeRes(m.meld, String(m.meld), hasInputs, { interpretation: `MELD Score: ${m.meld} (Range 6-40)` });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'MELD_NA': {
          const hasInputs = hasSlot('TBIL') && hasSlot('INR') && hasSlot('CREAT') && hasSlot('NA');
          const tbX = numOrExtra('TBIL', 'tbil'), inrX = numOrExtra('INR', 'inr'), crX = numOrExtra('CREAT', 'creat'), naX = numOrExtra('NA', 'na');
          if (tbX !== null && inrX !== null && crX !== null && naX !== null) {
            const m = calculateMeld(tbX, inrX, crX, getUnit('TBIL'), getUnit('CREAT'), naX);
            if (m && m.meldNa !== undefined) res = makeRes(m.meldNa, String(m.meldNa), hasInputs, { interpretation: `MELD-Na Score: ${m.meldNa} (Range 6-40)` });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'MELD_3': {
          const hasInputs = hasSlot('TBIL') && hasSlot('INR') && hasSlot('CREAT') && hasSlot('NA') && hasSlot('ALB');
          const tbX = numOrExtra('TBIL', 'tbil'), inrX = numOrExtra('INR', 'inr'), crX = numOrExtra('CREAT', 'creat'), naX = numOrExtra('NA', 'na'), albX = numOrExtra('ALB', 'alb');
          if (tbX !== null && inrX !== null && crX !== null && naX !== null && albX !== null) {
            const m = calculateMeld(tbX, inrX, crX, getUnit('TBIL'), getUnit('CREAT'), naX, albX, getUnit('ALB'), gender);
            if (m && m.meld3 !== undefined) res = makeRes(m.meld3, String(m.meld3), hasInputs, { interpretation: `MELD 3.0 Score: ${m.meld3} (Range 6-40)` });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'ALBI': {
          const hasInputs = hasSlot('TBIL') && hasSlot('ALB');
          const tbX = numOrExtra('TBIL', 'tbil'), albX = numOrExtra('ALB', 'alb');
          if (tbX !== null && albX !== null) {
            const a = calculateAlbi(tbX, albX, getUnit('TBIL'), getUnit('ALB'));
            res = makeRes(a.value, a.value !== null ? fmtNum(a.value, 2) : '', hasInputs, { interpretation: a.interpretation });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'R_FACTOR': {
          const hasInputs = hasSlot('ALT') && hasSlot('ALP');
          const altX = numOrExtra('ALT', 'alt'), alpX = numOrExtra('ALP', 'alp');
          const ulnAlt = extraNum('ulnAlt') ?? slotEntry.get('ALT')?.refHigh ?? (isFemale ? 33 : 45);
          const ulnAlp = extraNum('ulnAlp') ?? slotEntry.get('ALP')?.refHigh ?? 120;
          if (altX !== null && alpX !== null && alpX > 0 && ulnAlt > 0 && ulnAlp > 0) {
            const val = roundTo((altX / ulnAlt) / (alpX / ulnAlp), 2);
            const interp = val >= 5 ? 'Hepatocellular injury pattern (>= 5)' : val <= 2 ? 'Cholestatic injury pattern (<= 2)' : 'Mixed liver injury pattern (2 - 5)';
            res = makeRes(val, fmtNum(val, 2), hasInputs, { interpretation: interp });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'GGT_ALP': {
          const hasInputs = hasSlot('GGT') && hasSlot('ALP');
          const ggtX = numOrExtra('GGT', 'ggt'), alpX = numOrExtra('ALP', 'alp');
          if (ggtX !== null && alpX !== null && alpX > 0 && ggtX >= 0) {
            const val = roundTo(ggtX / alpX, 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'GPR': {
          const hasInputs = hasSlot('GGT') && hasSlot('PLT');
          const ggtX = numOrExtra('GGT', 'ggt'), pltX = numOrExtra('PLT', 'plt');
          const ulnGgt = extraNum('ulnGgt') ?? slotEntry.get('GGT')?.refHigh ?? (isFemale ? 38 : 55);
          if (ggtX !== null && pltX !== null && pltX > 0 && ulnGgt > 0) {
            const val = roundTo(((ggtX / ulnGgt) / toPlt10e9(pltX, getUnit('PLT'))) * 100, 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'MDF': {
          const hasInputs = hasSlot('PT') && hasSlot('TBIL');
          const ptX = numOrExtra('PT', 'pt'), tbX = numOrExtra('TBIL', 'tbil');
          const ptCtrl = extraNum('ptCtrl') ?? 12.0;
          if (ptX !== null && tbX !== null) {
            const val = roundTo(4.6 * (ptX - ptCtrl) + toBilirubinMgDl(tbX, getUnit('TBIL')), 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs, {
              interpretation: val >= 32 ? 'Severe Alcoholic Hepatitis (>= 32)' : 'Non-severe (< 32)',
              isPurelyDerivedFromSample: false,
            });
          } else {
            res = makeRes(null, '', hasInputs, { isPurelyDerivedFromSample: false });
          }
          break;
        }

        // ==================== 3. RENAL & URINE ====================
        case 'EGFR': {
          const hasInputs = hasSlot('CREAT') && effAge !== null;
          const crX = numOrExtra('CREAT', 'creat');
          if (crX !== null && effAge !== null) {
            const eg = calculateEgfr(crX, effAge, gender, getUnit('CREAT'));
            res = makeRes(eg.value, eg.value !== null ? String(eg.value) : '', hasInputs, {
              interpretation: eg.value !== null ? `KDIGO ${eg.stage}: ${eg.note}` : undefined,
              invalidReason: eg.value === null ? eg.note : undefined,
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'EGFR_PED': {
          const hasInputs = false; // needs height cm
          const crX = numOrExtra('CREAT', 'creat'), htX = extraNum('height');
          if (crX !== null && htX !== null) {
            const s = calculateEgfrSchwartz(crX, htX, getUnit('CREAT'));
            res = makeRes(s.value, s.value !== null ? fmtNum(s.value, 1) : '', hasInputs, {
              interpretation: s.note,
              isPurelyDerivedFromSample: false,
            });
          } else {
            res = makeRes(null, '', hasInputs, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'EGFR_CYSC': {
          const hasInputs = hasSlot('CYSC') && effAge !== null;
          const cysX = numOrExtra('CYSC', 'cysc');
          if (cysX !== null && effAge !== null) {
            const s = calculateEgfrCystatinC(cysX, effAge, gender);
            res = makeRes(s.value, s.value !== null ? fmtNum(s.value, 1) : '', hasInputs, {
              interpretation: s.value !== null ? s.note : undefined,
              invalidReason: s.value === null ? s.note : undefined,
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'EGFR_CRCYS': {
          const hasInputs = hasSlot('CREAT') && hasSlot('CYSC') && effAge !== null;
          const crX = numOrExtra('CREAT', 'creat'), cysX = numOrExtra('CYSC', 'cysc');
          if (crX !== null && cysX !== null && effAge !== null) {
            const s = calculateEgfrCrCys(crX, cysX, effAge, gender, getUnit('CREAT'));
            res = makeRes(s.value, s.value !== null ? fmtNum(s.value, 1) : '', hasInputs, {
              interpretation: s.value !== null ? s.note : undefined,
              invalidReason: s.value === null ? s.note : undefined,
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'EGFR_MDRD': {
          const hasInputs = hasSlot('CREAT') && effAge !== null;
          const crX = numOrExtra('CREAT', 'creat');
          if (crX !== null && effAge !== null) {
            const m = calculateEgfrMdrd(crX, effAge, gender, getUnit('CREAT'));
            res = makeRes(m.value, m.value !== null ? fmtNum(m.value, 1) : '', hasInputs, {
              interpretation: m.value !== null ? m.note : undefined,
              invalidReason: m.value === null ? m.note : undefined,
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'CRCL_CG': {
          const hasInputs = false; // requires weight kg
          const crX = numOrExtra('CREAT', 'creat'), wtX = extraNum('weight');
          if (crX !== null && wtX !== null && effAge !== null) {
            const cg = calculateCockcroftGault(crX, effAge, wtX, gender, getUnit('CREAT'));
            res = makeRes(cg.value, cg.value !== null ? fmtNum(cg.value, 1) : '', hasInputs, {
              interpretation: cg.note,
              isPurelyDerivedFromSample: false,
            });
          } else {
            res = makeRes(null, '', hasInputs, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'CRCL_24H': {
          const uCrX = extraNum('uCreat'), uVolX = extraNum('uVol'), sCrX = numOrExtra('CREAT', 'creat');
          if (uCrX !== null && uVolX !== null && sCrX !== null && sCrX > 0 && uVolX > 0) {
            const val = roundTo((uCrX * uVolX) / (toCreatinineMgDl(sCrX, getUnit('CREAT')) * 1440), 1);
            res = makeRes(val, fmtNum(val, 1), false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'BUN': {
          const hasInputs = hasSlot('UREA');
          const ureaX = numOrExtra('UREA', 'urea');
          if (ureaX !== null && ureaX >= 0) {
            const val = roundTo(toBunMgDl(ureaX, getUnit('UREA'), true), 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs);
          } else if (hasInputs && e.isCalculated) {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'UREA': {
          const hasInputs = hasSlot('BUN');
          const bunX = numOrExtra('BUN', 'bun');
          if (bunX !== null && bunX >= 0) {
            const val = roundTo(toUreaMgDl(bunX, getUnit('BUN'), true), 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs);
          } else if (hasInputs && e.isCalculated) {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'BUN_CREAT': {
          const hasInputs = (hasSlot('BUN') || hasSlot('UREA')) && hasSlot('CREAT');
          const bunDirect = numOrExtra('BUN', 'bun');
          const ureaDirect = getVal('UREA');
          const bunMg = bunDirect !== null ? toBunMgDl(bunDirect, getUnit('BUN'), false) : ureaDirect !== null ? toBunMgDl(ureaDirect, getUnit('UREA'), true) : null;
          const crX = numOrExtra('CREAT', 'creat');
          if (bunMg !== null && crX !== null && crX > 0) {
            const crMg = toCreatinineMgDl(crX, getUnit('CREAT'));
            const val = roundTo(bunMg / crMg, 1);
            const interp = val > 20 ? 'Elevated (> 20: prerenal azotemia / dehydration / GI bleed)' : val < 10 ? 'Low (< 10: intrinsic renal / liver disease / low protein)' : 'Normal (10 - 20)';
            res = makeRes(val, fmtNum(val, 1), hasInputs, { interpretation: interp });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'UREA_CREAT': {
          const hasInputs = (hasSlot('UREA') || hasSlot('BUN')) && hasSlot('CREAT');
          const ureaDirect = numOrExtra('UREA', 'urea');
          const bunDirect = getVal('BUN');
          const ureaMg = ureaDirect !== null ? toUreaMgDl(ureaDirect, getUnit('UREA'), false) : bunDirect !== null ? toUreaMgDl(bunDirect, getUnit('BUN'), true) : null;
          const crX = numOrExtra('CREAT', 'creat');
          if (ureaMg !== null && crX !== null && crX > 0) {
            const crMg = toCreatinineMgDl(crX, getUnit('CREAT'));
            const val = roundTo(ureaMg / crMg, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'UACR': {
          const hasInputs = hasSlot('U_ALB') && hasSlot('U_CREAT');
          const uAlbX = numOrExtra('U_ALB', 'uAlb'), uCrX = numOrExtra('U_CREAT', 'uCreat');
          if (uAlbX !== null && uCrX !== null && uCrX > 0 && uAlbX >= 0) {
            const uAlbMgL = uLower(getUnit('U_ALB')).includes('mg/dl') ? uAlbX * 10 : uAlbX;
            const uCrMgDl = toUrineCreatMgDl(uCrX, getUnit('U_CREAT'));
            const val = roundTo((uAlbMgL / uCrMgDl) * 100, 1);
            const interp = val >= 300 ? 'KDIGO A3: Severely increased albuminuria (>= 300 mg/g)' : val >= 30 ? 'KDIGO A2: Moderately increased (30 - 299 mg/g)' : 'KDIGO A1: Normal to mildly increased (< 30 mg/g)';
            res = makeRes(val, fmtNum(val, 1), hasInputs, { interpretation: interp });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'UPCR': {
          const hasInputs = hasSlot('U_PROT') && hasSlot('U_CREAT');
          const uProtX = numOrExtra('U_PROT', 'uProt'), uCrX = numOrExtra('U_CREAT', 'uCreat');
          if (uProtX !== null && uCrX !== null && uCrX > 0 && uProtX >= 0) {
            const uProtMgDl = uLower(getUnit('U_PROT')).includes('mg/l') ? uProtX / 10 : uProtX;
            const uCrMgDl = toUrineCreatMgDl(uCrX, getUnit('U_CREAT'));
            const val = roundTo((uProtMgDl / uCrMgDl) * 1000, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs, {
              interpretation: val >= 3500 ? 'Nephrotic range proteinuria (>= 3500 mg/g)' : val >= 200 ? 'Elevated proteinuria (>= 200 mg/g)' : 'Normal (< 200 mg/g)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'FENA': {
          const hasInputs = hasSlot('U_NA') && hasSlot('NA') && hasSlot('U_CREAT') && hasSlot('CREAT');
          const uNa = numOrExtra('U_NA', 'uNa'), sNa = numOrExtra('NA', 'na'), uCr = numOrExtra('U_CREAT', 'uCreat'), sCr = numOrExtra('CREAT', 'creat');
          if (uNa !== null && sNa !== null && uCr !== null && sCr !== null && sNa > 0 && uCr > 0) {
            const val = roundTo(((uNa * toCreatinineMgDl(sCr, getUnit('CREAT'))) / (sNa * toUrineCreatMgDl(uCr, getUnit('U_CREAT')))) * 100, 2);
            const interp = val < 1 ? 'Prerenal azotemia (< 1%)' : val > 2 ? 'Intrinsic renal / ATN (> 2%)' : 'Indeterminate (1 - 2%)';
            res = makeRes(val, fmtNum(val, 2), hasInputs, { interpretation: interp });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'FEUREA': {
          const hasInputs = hasSlot('U_UREA') && hasSlot('UREA') && hasSlot('U_CREAT') && hasSlot('CREAT');
          const uUr = numOrExtra('U_UREA', 'uUrea'), sUr = numOrExtra('UREA', 'urea'), uCr = numOrExtra('U_CREAT', 'uCreat'), sCr = numOrExtra('CREAT', 'creat');
          if (uUr !== null && sUr !== null && uCr !== null && sCr !== null && sUr > 0 && uCr > 0) {
            const val = roundTo(((uUr * toCreatinineMgDl(sCr, getUnit('CREAT'))) / (toUreaMgDl(sUr, getUnit('UREA')) * toUrineCreatMgDl(uCr, getUnit('U_CREAT')))) * 100, 1);
            const interp = val < 35 ? 'Prerenal (< 35%, reliable on diuretics)' : val > 50 ? 'Intrinsic renal / ATN (> 50%)' : 'Indeterminate (35 - 50%)';
            res = makeRes(val, fmtNum(val, 1), hasInputs, { interpretation: interp });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'FEK': {
          const hasInputs = hasSlot('U_K') && hasSlot('K') && hasSlot('U_CREAT') && hasSlot('CREAT');
          const uK = numOrExtra('U_K', 'uK'), sK = numOrExtra('K', 'k'), uCr = numOrExtra('U_CREAT', 'uCreat'), sCr = numOrExtra('CREAT', 'creat');
          if (uK !== null && sK !== null && uCr !== null && sCr !== null && sK > 0 && uCr > 0) {
            const val = roundTo(((uK * toCreatinineMgDl(sCr, getUnit('CREAT'))) / (sK * toUrineCreatMgDl(uCr, getUnit('U_CREAT')))) * 100, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'FEUA': {
          const hasInputs = hasSlot('U_UA') && hasSlot('URIC') && hasSlot('U_CREAT') && hasSlot('CREAT');
          const uUa = numOrExtra('U_UA', 'uUa'), sUa = numOrExtra('URIC', 'uric'), uCr = numOrExtra('U_CREAT', 'uCreat'), sCr = numOrExtra('CREAT', 'creat');
          if (uUa !== null && sUa !== null && uCr !== null && sCr !== null && sUa > 0 && uCr > 0) {
            const val = roundTo(((uUa * toCreatinineMgDl(sCr, getUnit('CREAT'))) / (sUa * toUrineCreatMgDl(uCr, getUnit('U_CREAT')))) * 100, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'TRP': {
          const hasInputs = hasSlot('U_PHOS') && hasSlot('PHOS') && hasSlot('U_CREAT') && hasSlot('CREAT');
          const uP = numOrExtra('U_PHOS', 'uPhos'), sP = numOrExtra('PHOS', 'phos'), uCr = numOrExtra('U_CREAT', 'uCreat'), sCr = numOrExtra('CREAT', 'creat');
          if (uP !== null && sP !== null && uCr !== null && sCr !== null && sP > 0 && uCr > 0) {
            const val = roundTo((1 - (uP * toCreatinineMgDl(sCr, getUnit('CREAT'))) / (toPhosphorusMgDl(sP, getUnit('PHOS')) * toUrineCreatMgDl(uCr, getUnit('U_CREAT')))) * 100, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'UAG': {
          const hasInputs = hasSlot('U_NA') && hasSlot('U_K') && hasSlot('U_CL');
          const uNa = numOrExtra('U_NA', 'uNa'), uK = numOrExtra('U_K', 'uK'), uCl = numOrExtra('U_CL', 'uCl');
          if (uNa !== null && uK !== null && uCl !== null) {
            const val = roundTo(uNa + uK - uCl, 1);
            const interp = val > 0 ? 'Positive UAG (suggests Renal Tubular Acidosis)' : 'Negative UAG (suggests GI bicarbonate loss / diarrhea)';
            res = makeRes(val, fmtNum(val, 1), hasInputs, { interpretation: interp });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'TTKG': {
          const hasInputs = hasSlot('U_K') && hasSlot('K') && hasSlot('U_OSM') && (hasSlot('OSM') || hasSlot('OSM_CALC'));
          const uK = numOrExtra('U_K', 'uK'), sK = numOrExtra('K', 'k'), uOsm = numOrExtra('U_OSM', 'uOsm');
          const sOsm = numOrExtra('OSM', 'sOsm') ?? getVal('OSM_CALC');
          if (uK !== null && sK !== null && uOsm !== null && sOsm !== null && sK > 0 && uOsm > 0 && sOsm > 0) {
            const val = roundTo((uK / sK) / (uOsm / sOsm), 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'UCA_UCR': {
          const hasInputs = hasSlot('U_CA') && hasSlot('U_CREAT');
          const uCa = numOrExtra('U_CA', 'uCa'), uCr = numOrExtra('U_CREAT', 'uCreat');
          if (uCa !== null && uCr !== null && uCr > 0 && uCa >= 0) {
            const val = roundTo(uCa / toUrineCreatMgDl(uCr, getUnit('U_CREAT')), 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs, {
              interpretation: val > 0.2 ? 'Hypercalciuria (> 0.20 mg/mg)' : 'Normal (<= 0.20 mg/mg)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'UUA_UCR': {
          const hasInputs = hasSlot('U_UA') && hasSlot('U_CREAT');
          const uUa = numOrExtra('U_UA', 'uUa'), uCr = numOrExtra('U_CREAT', 'uCreat');
          if (uUa !== null && uCr !== null && uCr > 0 && uUa >= 0) {
            const val = roundTo(uUa / toUrineCreatMgDl(uCr, getUnit('U_CREAT')), 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }

        // ==================== 4. ELECTROLYTES, ACID-BASE & ABG ====================
        case 'CA_CORR': {
          const hasInputs = hasSlot('CA') && hasSlot('ALB');
          const caX = numOrExtra('CA', 'ca'), albX = numOrExtra('ALB', 'alb');
          if (caX !== null && albX !== null) {
            const caIsMmol = isMmol(getUnit('CA')) || isMmol(e.unit);
            const albGDl = toAlbuminGDl(albX, getUnit('ALB'));
            if (caIsMmol) {
              const caMmol = isMmol(getUnit('CA')) ? caX : caX / 4.008;
              const val = roundTo(caMmol + 0.02 * (40 - albGDl * 10), 2);
              res = makeRes(val, fmtNum(val, 2), hasInputs);
            } else {
              const caMg = toCalciumMgDl(caX, getUnit('CA'));
              const c = calculateCorrectedCalcium(caMg, albGDl);
              res = makeRes(c.value, fmtNum(c.value, 2), hasInputs);
            }
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'CA_ION_EST': {
          const hasInputs = hasSlot('CA') && hasSlot('TP');
          const caX = numOrExtra('CA', 'ca'), tpX = numOrExtra('TP', 'tp');
          if (caX !== null && tpX !== null && tpX > 0) {
            const caMg = toCalciumMgDl(caX, getUnit('CA'));
            const tpGDl = toAlbuminGDl(tpX, getUnit('TP'));
            const ionMg = (6 * caMg - tpGDl / 3) / (tpGDl + 6);
            const val = roundTo(ionMg / 4.008, 2); // mmol/L
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'CA_PO4': {
          const hasInputs = hasSlot('CA') && hasSlot('PHOS');
          const caX = numOrExtra('CA', 'ca'), phX = numOrExtra('PHOS', 'phos');
          if (caX !== null && phX !== null && caX >= 0 && phX >= 0) {
            const val = roundTo(toCalciumMgDl(caX, getUnit('CA')) * toPhosphorusMgDl(phX, getUnit('PHOS')), 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs, {
              interpretation: val > 55 ? 'Elevated vascular calcification risk (> 55 mg²/dL²)' : 'Normal (< 55 mg²/dL²)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'ANION_GAP': {
          const hasInputs = hasSlot('NA') && hasSlot('CL') && hasSlot('HCO3');
          const naX = numOrExtra('NA', 'na'), clX = numOrExtra('CL', 'cl'), hcX = numOrExtra('HCO3', 'hco3');
          if (naX !== null && clX !== null && hcX !== null) {
            const ag = calculateAnionGap(naX, clX, hcX);
            res = makeRes(ag.value, fmtNum(ag.value, 1), hasInputs, { interpretation: ag.interpretation });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'AG_CORR': {
          const hasInputs = (hasSlot('ANION_GAP') || (hasSlot('NA') && hasSlot('CL') && hasSlot('HCO3'))) && hasSlot('ALB');
          const agDirect = getVal('ANION_GAP');
          const naX = numOrExtra('NA', 'na'), clX = numOrExtra('CL', 'cl'), hcX = numOrExtra('HCO3', 'hco3');
          const agVal = agDirect ?? (naX !== null && clX !== null && hcX !== null ? naX - (clX + hcX) : null);
          const albX = numOrExtra('ALB', 'alb');
          if (agVal !== null && albX !== null) {
            const val = roundTo(agVal + 2.5 * (4.0 - toAlbuminGDl(albX, getUnit('ALB'))), 1);
            const interp = val > 16 ? 'High Albumin-Corrected Anion Gap (HAGMA)' : val < 8 ? 'Low Anion Gap' : 'Normal (8 - 16 mmol/L)';
            res = makeRes(val, fmtNum(val, 1), hasInputs, { interpretation: interp });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'DELTA_GAP': {
          const hasInputs = hasSlot('ANION_GAP') || (hasSlot('NA') && hasSlot('CL') && hasSlot('HCO3'));
          const agDirect = getVal('ANION_GAP');
          const naX = numOrExtra('NA', 'na'), clX = numOrExtra('CL', 'cl'), hcX = numOrExtra('HCO3', 'hco3');
          const agVal = agDirect ?? (naX !== null && clX !== null && hcX !== null ? naX - (clX + hcX) : null);
          if (agVal !== null) {
            const val = roundTo(agVal - 12, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'DELTA_RATIO': {
          const hasInputs = (hasSlot('ANION_GAP') || (hasSlot('NA') && hasSlot('CL'))) && hasSlot('HCO3');
          const agDirect = getVal('ANION_GAP');
          const naX = numOrExtra('NA', 'na'), clX = numOrExtra('CL', 'cl'), hcX = numOrExtra('HCO3', 'hco3');
          const agVal = agDirect ?? (naX !== null && clX !== null && hcX !== null ? naX - (clX + hcX) : null);
          if (agVal !== null && hcX !== null && Math.abs(24 - hcX) > 0.01) {
            const val = roundTo((agVal - 12) / (24 - hcX), 2);
            const interp =
              val < 0.4 ? 'Hyperchloremic NAGMA (< 0.4)'
                : val < 1.0 ? 'Mixed HAGMA + NAGMA (0.4 - 0.99)'
                  : val <= 2.0 ? 'Pure High Anion Gap Metabolic Acidosis (1.0 - 2.0)'
                    : 'HAGMA + Concurrent Metabolic Alkalosis / Chronic Resp Acidosis (> 2.0)';
            res = makeRes(val, fmtNum(val, 2), hasInputs, { interpretation: interp });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'NA_CORR': {
          const hasInputs = hasSlot('NA') && (hasSlot('FBS') || hasSlot('RBS'));
          const naX = numOrExtra('NA', 'na');
          const gluSlot: AnalyteSlot = getVal('FBS') !== null ? 'FBS' : 'RBS';
          const gluX = getVal('FBS') ?? getVal('RBS') ?? extraNum('glu');
          if (naX !== null && gluX !== null) {
            const gluMg = toGlucoseMgDl(gluX, getUnit(gluSlot));
            const kFactor = gluMg > 400 ? 0.024 : 0.016;
            const val = roundTo(naX + kFactor * Math.max(0, gluMg - 100), 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs, {
              interpretation: gluMg > 400 ? 'Hillier factor (0.024 per 100 mg/dL > 100)' : 'Katz factor (0.016 per 100 mg/dL > 100)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'NA_K': {
          const hasInputs = hasSlot('NA') && hasSlot('K');
          const naX = numOrExtra('NA', 'na'), kX = numOrExtra('K', 'k');
          if (naX !== null && kX !== null && kX > 0) {
            const val = roundTo(naX / kX, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'OSM':
        case 'OSM_CALC': {
          const hasInputs = hasSlot('NA') && (hasSlot('FBS') || hasSlot('RBS')) && (hasSlot('BUN') || hasSlot('UREA'));
          const naX = numOrExtra('NA', 'na');
          const gluSlot: AnalyteSlot = getVal('FBS') !== null ? 'FBS' : 'RBS';
          const gluX = getVal('FBS') ?? getVal('RBS') ?? extraNum('glu');
          const bunDirect = numOrExtra('BUN', 'bun');
          const ureaDirect = getVal('UREA');
          const bunMg = bunDirect !== null ? toBunMgDl(bunDirect, getUnit('BUN'), false) : ureaDirect !== null ? toBunMgDl(ureaDirect, getUnit('UREA'), true) : null;
          if (naX !== null && gluX !== null && bunMg !== null) {
            const gluMg = toGlucoseMgDl(gluX, getUnit(gluSlot));
            const val = roundTo(2 * naX + gluMg / 18 + bunMg / 2.8, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs);
          } else if (e.slot === 'OSM_CALC' || (hasInputs && e.isCalculated)) {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'TONICITY': {
          const hasInputs = hasSlot('NA') && (hasSlot('FBS') || hasSlot('RBS'));
          const naX = numOrExtra('NA', 'na');
          const gluSlot: AnalyteSlot = getVal('FBS') !== null ? 'FBS' : 'RBS';
          const gluX = getVal('FBS') ?? getVal('RBS') ?? extraNum('glu');
          if (naX !== null && gluX !== null) {
            const gluMg = toGlucoseMgDl(gluX, getUnit(gluSlot));
            const val = roundTo(2 * naX + gluMg / 18, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs, {
              interpretation: val > 320 ? 'Severe Hyperosmolality / HHS (> 320 mOsm/kg)' : val > 295 ? 'Hypertonic (> 295)' : val < 275 ? 'Hypotonic (< 275)' : 'Normal (275 - 295 mOsm/kg)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'OSMGAP': {
          const hasInputs = hasSlot('OSM') && (hasSlot('OSM_CALC') || (hasSlot('NA') && (hasSlot('FBS') || hasSlot('RBS')) && (hasSlot('BUN') || hasSlot('UREA'))));
          const measOsm = (slotEntry.get('OSM') && !slotEntry.get('OSM')!.isCalculated ? slotEntry.get('OSM')!.valueNum : null) ?? extraNum('measOsm');
          let calcOsm = getVal('OSM_CALC') ?? extraNum('calcOsm');
          if (calcOsm === null) {
            const naX = getVal('NA');
            const gluSlot: AnalyteSlot = getVal('FBS') !== null ? 'FBS' : 'RBS';
            const gluX = getVal('FBS') ?? getVal('RBS');
            const bunDirect = getVal('BUN'), ureaDirect = getVal('UREA');
            const bunMg = bunDirect !== null ? toBunMgDl(bunDirect, getUnit('BUN'), false) : ureaDirect !== null ? toBunMgDl(ureaDirect, getUnit('UREA'), true) : null;
            if (naX !== null && gluX !== null && bunMg !== null) {
              calcOsm = 2 * naX + toGlucoseMgDl(gluX, getUnit(gluSlot)) / 18 + bunMg / 2.8;
            }
          }
          if (measOsm !== null && calcOsm !== null) {
            const val = roundTo(measOsm - calcOsm, 1);
            const etoh = getVal('ETHANOL');
            let interp = val > 10 ? 'Elevated Osmolal Gap (> 10: toxic alcohols, mannitol, ketoacidosis)' : 'Normal (<= 10 mOsm/kg)';
            if (etoh !== null && etoh > 0) {
              const etohCorr = roundTo(val - etoh / 3.7, 1);
              interp += ` | Ethanol-adjusted: ${etohCorr}`;
            }
            res = makeRes(val, fmtNum(val, 1), hasInputs, { interpretation: interp });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'OSMGAP_ETOH': {
          const hasInputs = hasSlot('OSMGAP') && hasSlot('ETHANOL');
          const gapDirect = getVal('OSMGAP');
          const measOsm = extraNum('measOsm');
          const calcOsm = extraNum('calcOsm');
          const gap = gapDirect ?? (measOsm !== null && calcOsm !== null ? measOsm - calcOsm : null);
          const etoh = numOrExtra('ETHANOL', 'etoh');
          if (gap !== null && etoh !== null) {
            const val = roundTo(gap - etoh / 3.7, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs, {
              interpretation: val > 10 ? 'Persistent Elevated Gap (> 10: suspect methanol / ethylene glycol)' : 'Gap explained by ethanol (<= 10)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'WINTER_CO2': {
          const hasInputs = hasSlot('HCO3');
          const hcX = numOrExtra('HCO3', 'hco3');
          if (hcX !== null && hcX > 0) {
            const val = roundTo(1.5 * hcX + 8, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs, {
              interpretation: `Expected PaCO2 range: ${fmtNum(val - 2, 1)} - ${fmtNum(val + 2, 1)} mmHg`,
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'AA_GRAD': {
          const hasInputs = hasSlot('PCO2') && hasSlot('PO2');
          const pco2 = numOrExtra('PCO2', 'pco2'), po2 = numOrExtra('PO2', 'po2');
          const fio2 = extraNum('fio2') ?? 0.21;
          if (pco2 !== null && po2 !== null && fio2 > 0 && fio2 <= 1) {
            const val = roundTo(fio2 * 713 - pco2 / 0.8 - po2, 1);
            const expectedMax = effAge !== null ? roundTo(effAge / 4 + 4, 1) : 15;
            res = makeRes(val, fmtNum(val, 1), hasInputs, {
              interpretation: `Age-expected normal <= ${expectedMax} mmHg (FiO2=${fio2})`,
              isPurelyDerivedFromSample: false,
            });
          } else {
            res = makeRes(null, '', hasInputs, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'PF_RATIO': {
          const hasInputs = hasSlot('PO2');
          const po2 = numOrExtra('PO2', 'po2');
          const fio2 = extraNum('fio2') ?? 0.21;
          if (po2 !== null && fio2 > 0 && fio2 <= 1) {
            const val = Math.round(po2 / fio2);
            const interp = val <= 100 ? 'Severe Hypoxemia / ARDS (<= 100)' : val <= 200 ? 'Moderate Hypoxemia / ARDS (101-200)' : val <= 300 ? 'Mild Hypoxemia / ARDS (201-300)' : 'Normal (> 300)';
            res = makeRes(val, String(val), hasInputs, { interpretation: interp, isPurelyDerivedFromSample: false });
          } else {
            res = makeRes(null, '', hasInputs, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'FWD': {
          const naX = numOrExtra('NA', 'na'), wtX = extraNum('weight');
          if (naX !== null && wtX !== null && naX > 140 && wtX > 0) {
            const factor = isFemale ? (effAge !== null && effAge >= 65 ? 0.45 : 0.5) : (effAge !== null && effAge >= 65 ? 0.5 : 0.6);
            const val = roundTo(factor * wtX * (naX / 140 - 1), 2);
            res = makeRes(val, fmtNum(val, 2), false, { isPurelyDerivedFromSample: false });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }

        // ==================== 5. DIABETES & METABOLISM ====================
        case 'EAG': {
          const hasInputs = hasSlot('HBA1C');
          const a1c = numOrExtra('HBA1C', 'hba1c');
          if (a1c !== null && a1c > 0) {
            const eag = calculateEag(a1c);
            const mmol = roundTo(eag.value / 18.0182, 1);
            res = makeRes(eag.value, String(eag.value), hasInputs, {
              interpretation: `${eag.value} mg/dL (${mmol} mmol/L)`,
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'HBA1C_IFCC': {
          const hasInputs = hasSlot('HBA1C');
          const a1c = numOrExtra('HBA1C', 'hba1c');
          if (a1c !== null && a1c > 0) {
            const val = roundTo(10.929 * a1c - 23.5, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'HOMA_IR': {
          const hasInputs = hasSlot('FBS') && hasSlot('INSULIN');
          if (homaSummary.value !== null) {
            res = makeRes(homaSummary.value, homaSummary.formattedValue, hasInputs, {
              interpretation: homaSummary.interpretation,
            });
          } else {
            const fbsX = extraNum('fbs'), insX = extraNum('insulin');
            if (fbsX !== null && insX !== null && fbsX > 0 && insX > 0) {
              const h = calculateHomaIr(fbsX, insX);
              res = makeRes(h.value, h.value.toFixed(2), hasInputs, { interpretation: h.interpretation });
            } else {
              res = makeRes(null, '', hasInputs);
            }
          }
          break;
        }
        case 'HOMA_B': {
          const hasInputs = hasSlot('FBS') && hasSlot('INSULIN');
          const fbsX = numOrExtra('FBS', 'fbs'), insX = numOrExtra('INSULIN', 'insulin');
          if (fbsX !== null && insX !== null && insX > 0) {
            const fbsMg = toGlucoseMgDl(fbsX, getUnit('FBS'));
            const insU = toInsulinUiuMl(insX, getUnit('INSULIN'));
            if (fbsMg > 63) {
              const val = roundTo((360 * insU) / (fbsMg - 63), 1);
              res = makeRes(val, fmtNum(val, 1), hasInputs, { interpretation: 'Estimated pancreatic beta-cell function (%)' });
            } else {
              res = makeRes(null, '', hasInputs, { invalidReason: 'Requires FBS > 63 mg/dL (3.5 mmol/L)' });
            }
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'HOMA_S': {
          const hasInputs = hasSlot('HOMA_IR') || (hasSlot('FBS') && hasSlot('INSULIN'));
          let homaVal = getVal('HOMA_IR') ?? homaSummary.value;
          if (homaVal === null) {
            const fbsX = extraNum('fbs'), insX = extraNum('insulin');
            if (fbsX !== null && insX !== null && fbsX > 0 && insX > 0) {
              homaVal = calculateHomaIr(fbsX, insX).value;
            }
          }
          if (homaVal !== null && homaVal > 0) {
            const val = roundTo(100 / homaVal, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'QUICKI': {
          const hasInputs = hasSlot('FBS') && hasSlot('INSULIN');
          const fbsX = numOrExtra('FBS', 'fbs'), insX = numOrExtra('INSULIN', 'insulin');
          if (fbsX !== null && insX !== null && fbsX > 0 && insX > 0) {
            const fbsMg = toGlucoseMgDl(fbsX, getUnit('FBS'));
            const insU = toInsulinUiuMl(insX, getUnit('INSULIN'));
            const denom = Math.log10(insU) + Math.log10(fbsMg);
            if (denom > 0) {
              const val = roundTo(1 / denom, 3);
              const interp = val < 0.304 ? 'Diabetic / Severe Insulin Resistance (< 0.304)' : val < 0.339 ? 'Insulin Resistance (< 0.339)' : 'Normal Insulin Sensitivity (>= 0.339)';
              res = makeRes(val, fmtNum(val, 3), hasInputs, { interpretation: interp });
            }
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'FGIR': {
          const hasInputs = hasSlot('FBS') && hasSlot('INSULIN');
          const fbsX = numOrExtra('FBS', 'fbs'), insX = numOrExtra('INSULIN', 'insulin');
          if (fbsX !== null && insX !== null && fbsX > 0 && insX > 0) {
            const fbsMg = toGlucoseMgDl(fbsX, getUnit('FBS'));
            const insU = toInsulinUiuMl(insX, getUnit('INSULIN'));
            const val = roundTo(fbsMg / insU, 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs, {
              interpretation: val < 4.5 ? 'Suggestive of Insulin Resistance (< 4.5)' : 'Normal (>= 4.5)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'CPEP_GLU': {
          const hasInputs = hasSlot('CPEP') && hasSlot('FBS');
          const cpX = numOrExtra('CPEP', 'cpep'), fbsX = numOrExtra('FBS', 'fbs');
          if (cpX !== null && fbsX !== null && fbsX > 0 && cpX >= 0) {
            const val = roundTo((cpX / toGlucoseMgDl(fbsX, getUnit('FBS'))) * 100, 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'MATSUDA': {
          const g0 = extraNum('g0'), i0 = extraNum('i0'), gMean = extraNum('gMean'), iMean = extraNum('iMean');
          if (g0 !== null && i0 !== null && gMean !== null && iMean !== null && g0 > 0 && i0 > 0 && gMean > 0 && iMean > 0) {
            const val = roundTo(10000 / Math.sqrt(g0 * i0 * gMean * iMean), 2);
            res = makeRes(val, fmtNum(val, 2), false, {
              interpretation: val < 2.5 ? 'Insulin Resistance (< 2.5)' : 'Normal Insulin Sensitivity (>= 2.5)',
              isPurelyDerivedFromSample: false,
            });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }

        // ==================== 6. HEMATOLOGY, ANEMIA & IRON ====================
        case 'MCV': {
          const hasInputs = hasSlot('HCT') && hasSlot('RBC');
          const hct = numOrExtra('HCT', 'hct'), rbc = numOrExtra('RBC', 'rbc');
          if (hct !== null && rbc !== null && hct > 0 && rbc > 0) {
            const idx = calculateCbcIndices(rbc, 12, hct);
            if (idx.mcv !== undefined) res = makeRes(idx.mcv, fmtNum(idx.mcv, 1), hasInputs);
          } else if (hasInputs && e.isCalculated) {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'MCH': {
          const hasInputs = hasSlot('HB') && hasSlot('RBC');
          const hb = numOrExtra('HB', 'hb'), rbc = numOrExtra('RBC', 'rbc');
          if (hb !== null && rbc !== null && hb > 0 && rbc > 0) {
            const idx = calculateCbcIndices(rbc, toHbGDl(hb, getUnit('HB')), 40);
            if (idx.mch !== undefined) res = makeRes(idx.mch, fmtNum(idx.mch, 1), hasInputs);
          } else if (hasInputs && e.isCalculated) {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'MCHC': {
          const hasInputs = hasSlot('HB') && hasSlot('HCT');
          const hb = numOrExtra('HB', 'hb'), hct = numOrExtra('HCT', 'hct');
          if (hb !== null && hct !== null && hb > 0 && hct > 0) {
            const idx = calculateCbcIndices(4.5, toHbGDl(hb, getUnit('HB')), hct);
            if (idx.mchc !== undefined) res = makeRes(idx.mchc, fmtNum(idx.mchc, 1), hasInputs);
          } else if (hasInputs && e.isCalculated) {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'MENTZER': {
          const hasInputs = hasSlot('MCV') && hasSlot('RBC');
          const mcv = numOrExtra('MCV', 'mcv'), rbc = numOrExtra('RBC', 'rbc');
          if (mcv !== null && rbc !== null && mcv > 0 && rbc > 0) {
            const m = calculateMentzerIndex(mcv, rbc);
            res = makeRes(m.value, fmtNum(m.value, 1), hasInputs, {
              interpretation: m.interpretation,
              invalidReason: m.isApplicable === false ? m.interpretation : undefined,
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'RDWI': {
          const hasInputs = hasSlot('MCV') && hasSlot('RDW') && hasSlot('RBC');
          const mcv = numOrExtra('MCV', 'mcv'), rdw = numOrExtra('RDW', 'rdw'), rbc = numOrExtra('RBC', 'rbc');
          if (mcv !== null && rdw !== null && rbc !== null && rbc > 0) {
            const val = roundTo((mcv * rdw) / rbc, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs, {
              interpretation: val < 220 ? 'Suggests Beta-Thalassemia Trait (< 220)' : 'Suggests Iron Deficiency Anemia (>= 220)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'GREEN_KING': {
          const hasInputs = hasSlot('MCV') && hasSlot('RDW') && hasSlot('HB');
          const mcv = numOrExtra('MCV', 'mcv'), rdw = numOrExtra('RDW', 'rdw'), hb = numOrExtra('HB', 'hb');
          if (mcv !== null && rdw !== null && hb !== null && hb > 0) {
            const val = roundTo((mcv * mcv * rdw) / (toHbGDl(hb, getUnit('HB')) * 100), 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs, {
              interpretation: val < 65 ? 'Suggests Beta-Thalassemia Trait (< 65)' : 'Suggests Iron Deficiency Anemia (>= 65)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'SHINE_LAL': {
          const hasInputs = hasSlot('MCV') && hasSlot('MCH');
          const mcv = numOrExtra('MCV', 'mcv'), mch = numOrExtra('MCH', 'mch');
          if (mcv !== null && mch !== null && mcv > 0 && mch > 0) {
            const val = Math.round((mcv * mcv * mch) / 100);
            res = makeRes(val, String(val), hasInputs, {
              interpretation: val < 1530 ? 'Suggests Beta-Thalassemia Trait (< 1530)' : 'Unlikely Thalassemia Trait (>= 1530)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'ENGLAND_FRASER': {
          const hasInputs = hasSlot('MCV') && hasSlot('RBC') && hasSlot('HB');
          const mcv = numOrExtra('MCV', 'mcv'), rbc = numOrExtra('RBC', 'rbc'), hb = numOrExtra('HB', 'hb');
          if (mcv !== null && rbc !== null && hb !== null) {
            const val = roundTo(mcv - rbc - 5 * toHbGDl(hb, getUnit('HB')) - 3.4, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs, {
              interpretation: val < 0 ? 'Suggests Beta-Thalassemia Trait (< 0)' : 'Suggests Iron Deficiency Anemia (>= 0)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'SRIVASTAVA': {
          const hasInputs = hasSlot('MCH') && hasSlot('RBC');
          const mch = numOrExtra('MCH', 'mch'), rbc = numOrExtra('RBC', 'rbc');
          if (mch !== null && rbc !== null && rbc > 0) {
            const val = roundTo(mch / rbc, 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs, {
              interpretation: val < 3.8 ? 'Suggests Beta-Thalassemia Trait (< 3.8)' : 'Suggests Iron Deficiency Anemia (>= 3.8)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'EHSANI': {
          const hasInputs = hasSlot('MCV') && hasSlot('RBC');
          const mcv = numOrExtra('MCV', 'mcv'), rbc = numOrExtra('RBC', 'rbc');
          if (mcv !== null && rbc !== null) {
            const val = roundTo(mcv - 10 * rbc, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs, {
              interpretation: val < 15 ? 'Suggests Beta-Thalassemia Trait (< 15)' : 'Suggests Iron Deficiency Anemia (>= 15)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'CRC': {
          const hasInputs = hasSlot('RETIC') && hasSlot('HCT');
          const ret = numOrExtra('RETIC', 'retic'), hct = numOrExtra('HCT', 'hct');
          if (ret !== null && hct !== null) {
            const r = calculateReticulocyteIndices(ret, hct, gender);
            if (r) res = makeRes(r.crc, fmtNum(r.crc, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'RPI': {
          const hasInputs = hasSlot('RETIC') && hasSlot('HCT');
          const ret = numOrExtra('RETIC', 'retic'), hct = numOrExtra('HCT', 'hct');
          if (ret !== null && hct !== null) {
            const r = calculateReticulocyteIndices(ret, hct, gender);
            if (r) res = makeRes(r.rpi, fmtNum(r.rpi, 2), hasInputs, { interpretation: r.interpretation });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'ARC': {
          const hasInputs = hasSlot('RETIC') && hasSlot('RBC');
          const ret = numOrExtra('RETIC', 'retic'), rbc = numOrExtra('RBC', 'rbc');
          if (ret !== null && rbc !== null && ret >= 0 && rbc > 0) {
            const val = roundTo(ret * rbc * 10, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'WBC_CORR': {
          const hasInputs = hasSlot('WBC') && hasSlot('NRBC');
          const wbc = numOrExtra('WBC', 'wbc'), nrbc = numOrExtra('NRBC', 'nrbc');
          if (wbc !== null && nrbc !== null && wbc >= 0 && nrbc >= 0) {
            const val = roundTo((wbc * 100) / (100 + nrbc), 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'ANC':
        case 'ALC':
        case 'AMC':
        case 'AEC':
        case 'ABC': {
          const pctSlotMap: Record<'ANC' | 'ALC' | 'AMC' | 'AEC' | 'ABC', AnalyteSlot> = {
            ANC: 'NEUT_PCT',
            ALC: 'LYMPH_PCT',
            AMC: 'MONO_PCT',
            AEC: 'EOS_PCT',
            ABC: 'BASO_PCT',
          };
          const pSlot = pctSlotMap[e.slot];
          const hasInputs = hasSlot('WBC') && hasSlot(pSlot);
          const wbc = numOrExtra('WBC', 'wbc');
          const pct = numOrExtra(pSlot, 'pct');
          if (wbc !== null && pct !== null && wbc >= 0 && pct >= 0) {
            const val = roundTo((wbc * pct) / 100, 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs, { isPurelyDerivedFromSample: hasInputs });
          } else if (hasInputs) {
            res = makeRes(null, '', hasInputs, { isPurelyDerivedFromSample: true });
          }
          break;
        }
        case 'NLR': {
          const hasAbs = hasSlot('ANC') && hasSlot('ALC');
          const hasPct = hasSlot('NEUT_PCT') && hasSlot('LYMPH_PCT');
          const hasInputs = hasAbs || hasPct;
          const anc = numOrExtra('ANC', 'anc') ?? getVal('NEUT_PCT');
          const alc = numOrExtra('ALC', 'alc') ?? getVal('LYMPH_PCT');
          if (anc !== null && alc !== null && alc > 0 && anc >= 0) {
            const val = roundTo(anc / alc, 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'PLR': {
          const hasAbs = hasSlot('PLT') && hasSlot('ALC');
          const hasPct = hasSlot('PLT') && hasSlot('WBC') && hasSlot('LYMPH_PCT');
          const hasInputs = hasAbs || hasPct;
          const plt = numOrExtra('PLT', 'plt');
          const wbc = getVal('WBC'), lymPct = getVal('LYMPH_PCT');
          const alc = numOrExtra('ALC', 'alc') ?? (wbc !== null && lymPct !== null && wbc > 0 && lymPct > 0 ? (wbc * lymPct) / 100 : null);
          if (plt !== null && alc !== null && alc > 0 && plt >= 0) {
            const val = roundTo(toPlt10e9(plt, getUnit('PLT')) / alc, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'MLR': {
          const hasAbs = hasSlot('AMC') && hasSlot('ALC');
          const hasPct = hasSlot('MONO_PCT') && hasSlot('LYMPH_PCT');
          const hasInputs = hasAbs || hasPct;
          const amc = numOrExtra('AMC', 'amc') ?? getVal('MONO_PCT');
          const alc = numOrExtra('ALC', 'alc') ?? getVal('LYMPH_PCT');
          if (amc !== null && alc !== null && alc > 0 && amc >= 0) {
            const val = roundTo(amc / alc, 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'SII': {
          const hasAbs = hasSlot('PLT') && hasSlot('ANC') && hasSlot('ALC');
          const hasPct = hasSlot('PLT') && hasSlot('NEUT_PCT') && hasSlot('LYMPH_PCT');
          const hasInputs = hasAbs || hasPct;
          const plt = numOrExtra('PLT', 'plt');
          const anc = numOrExtra('ANC', 'anc') ?? getVal('NEUT_PCT');
          const alc = numOrExtra('ALC', 'alc') ?? getVal('LYMPH_PCT');
          if (plt !== null && anc !== null && alc !== null && alc > 0 && plt >= 0 && anc >= 0) {
            const val = roundTo((toPlt10e9(plt, getUnit('PLT')) * anc) / alc, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'SIRI': {
          const hasAbs = hasSlot('ANC') && hasSlot('AMC') && hasSlot('ALC');
          const hasPct = hasSlot('WBC') && hasSlot('NEUT_PCT') && hasSlot('MONO_PCT') && hasSlot('LYMPH_PCT');
          const hasInputs = hasAbs || hasPct;
          const wbc = getVal('WBC'), nPct = getVal('NEUT_PCT'), mPct = getVal('MONO_PCT'), lPct = getVal('LYMPH_PCT');
          const anc = numOrExtra('ANC', 'anc') ?? (wbc !== null && nPct !== null ? (wbc * nPct) / 100 : null);
          const amc = numOrExtra('AMC', 'amc') ?? (wbc !== null && mPct !== null ? (wbc * mPct) / 100 : null);
          const alc = numOrExtra('ALC', 'alc') ?? (wbc !== null && lPct !== null ? (wbc * lPct) / 100 : null);
          if (anc !== null && amc !== null && alc !== null && alc > 0 && anc >= 0 && amc >= 0) {
            const val = roundTo((anc * amc) / alc, 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'TIBC': {
          const hasInputs = (hasSlot('IRON') && hasSlot('UIBC')) || hasSlot('TRF');
          const iron = numOrExtra('IRON', 'iron'), uibc = numOrExtra('UIBC', 'uibc');
          const trf = getVal('TRF');
          if (iron !== null && uibc !== null && iron >= 0 && uibc >= 0) {
            const val = roundTo(toIronUgDl(iron, getUnit('IRON')) + toIronUgDl(uibc, getUnit('UIBC')), 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs);
          } else if (trf !== null && trf > 0) {
            const val = roundTo(toTransferrinMgDl(trf, getUnit('TRF')) * 1.4, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs, { interpretation: 'Estimated from Transferrin (× 1.4)' });
          } else if (hasInputs && e.isCalculated) {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'UIBC': {
          const hasInputs = hasSlot('TIBC') && hasSlot('IRON');
          const tibc = numOrExtra('TIBC', 'tibc'), iron = numOrExtra('IRON', 'iron');
          if (tibc !== null && iron !== null) {
            const tUg = toIronUgDl(tibc, getUnit('TIBC'));
            const iUg = toIronUgDl(iron, getUnit('IRON'));
            if (tUg >= iUg) {
              const val = roundTo(tUg - iUg, 1);
              res = makeRes(val, fmtNum(val, 1), hasInputs);
            } else {
              res = makeRes(null, '', hasInputs, { invalidReason: 'Serum Iron > TIBC' });
            }
          } else if (hasInputs && e.isCalculated) {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'TSAT': {
          const hasInputs = hasSlot('IRON') && (hasSlot('TIBC') || hasSlot('UIBC') || hasSlot('TRF'));
          const iron = numOrExtra('IRON', 'iron');
          let tibc = numOrExtra('TIBC', 'tibc');
          if (tibc === null && iron !== null && getVal('UIBC') !== null) {
            tibc = toIronUgDl(iron, getUnit('IRON')) + toIronUgDl(getVal('UIBC')!, getUnit('UIBC'));
          } else if (tibc === null && getVal('TRF') !== null) {
            tibc = toTransferrinMgDl(getVal('TRF')!, getUnit('TRF')) * 1.4;
          }
          if (iron !== null && tibc !== null && tibc > 0 && iron >= 0) {
            const iUg = toIronUgDl(iron, getUnit('IRON'));
            const tUg = toIronUgDl(tibc, getUnit('TIBC'));
            const val = roundTo((iUg / tUg) * 100, 1);
            const interp = val < 20 ? 'Low (< 20%: iron deficiency)' : val > 45 ? 'Elevated (> 45%: iron overload / hemochromatosis screen)' : 'Normal (20 - 45%)';
            res = makeRes(val, fmtNum(val, 1), hasInputs, { interpretation: interp });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'STFR_FERR': {
          const hasInputs = hasSlot('STFR') && hasSlot('FERR');
          const stfr = numOrExtra('STFR', 'stfr'), ferr = numOrExtra('FERR', 'ferr');
          if (stfr !== null && ferr !== null && ferr > 1 && stfr >= 0) {
            const val = roundTo(stfr / Math.log10(ferr), 2);
            const interp = val > 2.0 ? 'Suggests True Iron Deficiency (> 2.0)' : val < 1.0 ? 'Suggests Anemia of Chronic Disease (< 1.0)' : 'Indeterminate / Mixed (1.0 - 2.0)';
            res = makeRes(val, fmtNum(val, 2), hasInputs, { interpretation: interp });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }

        // ==================== 7. COAGULATION ====================
        case 'INR': {
          const pt = numOrExtra('PT', 'pt'), ptCtrl = extraNum('ptCtrl'), isi = extraNum('isi');
          if (pt !== null && ptCtrl !== null && isi !== null && pt > 0 && ptCtrl > 0 && isi > 0) {
            const val = roundTo(Math.pow(pt / ptCtrl, isi), 2);
            res = makeRes(val, fmtNum(val, 2), false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'PT_RATIO': {
          const pt = numOrExtra('PT', 'pt'), ptCtrl = extraNum('ptCtrl');
          if (pt !== null && ptCtrl !== null && pt > 0 && ptCtrl > 0) {
            const val = roundTo(pt / ptCtrl, 2);
            res = makeRes(val, fmtNum(val, 2), false, { isPurelyDerivedFromSample: false });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'PT_ACT': {
          const inrDirect = getVal('INR');
          const pt = numOrExtra('PT', 'pt'), ptCtrl = extraNum('ptCtrl') ?? 12.0, isi = extraNum('isi') ?? 1.1;
          const effInr = inrDirect ?? (pt !== null && pt > 0 && ptCtrl > 0 ? Math.pow(pt / ptCtrl, isi) : null);
          if (effInr !== null && effInr > 0) {
            const val = Math.min(120, Math.max(5, roundTo(100 / Math.pow(effInr, 1.5), 1)));
            res = makeRes(val, fmtNum(val, 1), hasSlot('INR'), { isPurelyDerivedFromSample: hasSlot('INR') });
          } else {
            res = makeRes(null, '', hasSlot('INR'), { isPurelyDerivedFromSample: hasSlot('INR') });
          }
          break;
        }
        case 'APTT_RATIO': {
          const aptt = numOrExtra('APTT', 'aptt'), ctrl = extraNum('apttCtrl');
          if (aptt !== null && ctrl !== null && aptt > 0 && ctrl > 0) {
            const val = roundTo(aptt / ctrl, 2);
            res = makeRes(val, fmtNum(val, 2), false, { isPurelyDerivedFromSample: false });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'ROSNER': {
          const mix = extraNum('apttMix'), norm = extraNum('apttNorm'), pat = numOrExtra('APTT', 'apttPat');
          if (mix !== null && norm !== null && pat !== null && pat > 0) {
            const val = roundTo(((mix - norm) / pat) * 100, 1);
            const interp = val < 12 ? 'Factor Deficiency (< 12%)' : val > 15 ? 'Circulating Inhibitor / Lupus Anticoagulant (> 15%)' : 'Borderline (12 - 15%)';
            res = makeRes(val, fmtNum(val, 1), false, { interpretation: interp, isPurelyDerivedFromSample: false });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'VWF_RATIO': {
          const hasInputs = hasSlot('VWF_ACT') && hasSlot('VWF_AG');
          const act = numOrExtra('VWF_ACT', 'vwfAct'), ag = numOrExtra('VWF_AG', 'vwfAg');
          if (act !== null && ag !== null && ag > 0 && act >= 0) {
            const val = roundTo(act / ag, 2);
            const interp = val < 0.7 ? 'Qualitative vWF defect — suggests Type 2 vWD (< 0.7)' : 'Proportional activity — consistent with Normal or Type 1 vWD (>= 0.7)';
            res = makeRes(val, fmtNum(val, 2), hasInputs, { interpretation: interp });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'DRVVT_RATIO': {
          const scr = extraNum('scr'), conf = extraNum('conf');
          if (scr !== null && conf !== null && conf > 0) {
            const val = roundTo(scr / conf, 2);
            res = makeRes(val, fmtNum(val, 2), false, {
              interpretation: val > 1.2 ? 'Lupus Anticoagulant Detected (> 1.2)' : 'Negative (<= 1.2)',
              isPurelyDerivedFromSample: false,
            });
          }
          break;
        }
        case 'APCR': {
          const pApc = extraNum('plusApc'), mApc = extraNum('minusApc');
          if (pApc !== null && mApc !== null && mApc > 0) {
            const val = roundTo(pApc / mApc, 2);
            res = makeRes(val, fmtNum(val, 2), false, {
              interpretation: val < 2.0 ? 'APC Resistance Detected (< 2.0)' : 'Normal (>= 2.0)',
              isPurelyDerivedFromSample: false,
            });
          }
          break;
        }
        case 'DIC_SCORE': {
          const plt = numOrExtra('PLT', 'plt'), dd = numOrExtra('DDIMER', 'ddimer'), fib = numOrExtra('FIBRINOGEN', 'fib');
          const ptProlong = extraNum('ptProlong') ?? (getVal('PT') !== null ? Math.max(0, getVal('PT')! - 12.0) : null);
          if (plt !== null && dd !== null && fib !== null && ptProlong !== null) {
            const d = calculateIsthDicScore(plt, dd, ptProlong, fib, getUnit('PLT'));
            if (d) res = makeRes(d.score, String(d.score), hasSlot('PLT') && hasSlot('DDIMER') && hasSlot('FIBRINOGEN') && hasSlot('PT'), { interpretation: d.interpretation });
          } else {
            res = makeRes(null, '', hasSlot('PLT') && hasSlot('DDIMER') && hasSlot('FIBRINOGEN') && hasSlot('PT'));
          }
          break;
        }

        // ==================== 8. ENDOCRINOLOGY, THYROID & FERTILITY ====================
        case 'LH_FSH': {
          const hasInputs = hasSlot('LH') && hasSlot('FSH');
          const lh = numOrExtra('LH', 'lh'), fsh = numOrExtra('FSH', 'fsh');
          if (lh !== null && fsh !== null && fsh > 0 && lh >= 0) {
            const val = roundTo(lh / fsh, 2);
            const parsedCtx = parseSampleClinicalContext(patient?.clinicalContext);
            const phase = parsedCtx?.menstrualPhase;
            let interp: string;
            if (phase === 'MIDCYCLE') {
              interp =
                val >= 2.0
                  ? 'Physiological Midcycle LH Surge (do not interpret for PCOS during ovulation)'
                  : 'Midcycle Ratio (interpret clinically with E2 & ovulation timing)';
            } else if (phase === 'POSTMENOPAUSAL') {
              interp =
                val < 1.0
                  ? 'Expected Postmenopausal pattern (FSH typically exceeds LH)'
                  : 'Postmenopausal Ratio (correlate clinically)';
            } else if (phase === 'FOLLICULAR') {
              interp =
                val >= 2.0
                  ? 'Elevated in Follicular Phase (>= 2.0: suggestive of PCOS in appropriate clinical context)'
                  : 'Normal Follicular Ratio (< 2.0)';
            } else {
              interp =
                val >= 2.0
                  ? 'Elevated (>= 2.0: suggestive of PCOS only if drawn in early follicular phase Days 2-5)'
                  : 'Normal (< 2.0)';
            }
            res = makeRes(val, fmtNum(val, 2), hasInputs, { interpretation: interp });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'FAI': {
          const hasInputs = hasSlot('TESTO') && hasSlot('SHBG');
          const t = numOrExtra('TESTO', 'testo'), shbg = numOrExtra('SHBG', 'shbg');
          if (t !== null && shbg !== null && shbg > 0 && t >= 0) {
            const tNmol = toTestosteroneNmolL(t, getUnit('TESTO'));
            const val = roundTo((tNmol / shbg) * 100, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'FREE_TESTO': {
          const hasInputs = hasSlot('TESTO') && hasSlot('SHBG');
          const t = numOrExtra('TESTO', 'testo'), shbg = numOrExtra('SHBG', 'shbg');
          const alb = numOrExtra('ALB', 'alb') ?? 4.3;
          if (t !== null && shbg !== null && t > 0 && shbg > 0) {
            const v = calculateVermeulenTestosterone(t, shbg, alb, getUnit('TESTO'), getUnit('ALB'));
            if (v) {
              const outNgDl = uLower(e.unit).includes('ng/dl');
              const val = outNgDl ? v.freeNgDl : v.freePgMl;
              res = makeRes(val, fmtNum(val, outNgDl ? 2 : 1), hasInputs, {
                interpretation: `Vermeulen Free T: ${v.freePgMl} pg/mL (${v.freeNgDl} ng/dL, ${v.freePercent}%)`,
              });
            }
          } else if (hasInputs && e.isCalculated) {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'BIOTESTO': {
          const hasInputs = hasSlot('TESTO') && hasSlot('SHBG');
          const t = numOrExtra('TESTO', 'testo'), shbg = numOrExtra('SHBG', 'shbg');
          const alb = numOrExtra('ALB', 'alb') ?? 4.3;
          if (t !== null && shbg !== null && t > 0 && shbg > 0) {
            const v = calculateVermeulenTestosterone(t, shbg, alb, getUnit('TESTO'), getUnit('ALB'));
            if (v) {
              res = makeRes(v.bioNgDl, fmtNum(v.bioNgDl, 1), hasInputs, {
                interpretation: `Bioavailable Testosterone: ${v.bioNgDl} ng/dL (${v.bioPercent}% of Total T)`,
              });
            }
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'ARR': {
          const hasInputs = hasSlot('ALDO') && hasSlot('RENIN');
          const aldo = numOrExtra('ALDO', 'aldo'), renin = numOrExtra('RENIN', 'renin');
          if (aldo !== null && renin !== null && renin > 0 && aldo >= 0) {
            const aldoNgDl = toAldosteroneNgDl(aldo, getUnit('ALDO'));
            const val = roundTo(aldoNgDl / renin, 2);
            const reninU = uLower(getUnit('RENIN'));
            const isDrc = reninU.includes('pg/ml') || reninU.includes('mu/l') || reninU.includes('uiu/ml') || slotEntry.get('RENIN')?.raw?.testId === 't-renin-dir';
            const cutoff = isDrc ? 5.7 : 30;
            res = makeRes(val, fmtNum(val, 2), hasInputs, {
              interpretation: val >= cutoff ? `Elevated ARR (>= ${cutoff}: screen for Primary Aldosteronism)` : `Normal ARR (< ${cutoff})`,
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'FTI': {
          const tt4 = numOrExtra('TT4', 'tt4'), t3u = extraNum('t3u');
          if (tt4 !== null && t3u !== null && tt4 > 0 && t3u > 0) {
            const val = roundTo(tt4 * (t3u / 100), 2);
            res = makeRes(val, fmtNum(val, 2), false, { isPurelyDerivedFromSample: false });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'FT3_FT4': {
          const hasInputs = hasSlot('FT3') && hasSlot('FT4');
          const ft3 = numOrExtra('FT3', 'ft3'), ft4 = numOrExtra('FT4', 'ft4');
          if (ft3 !== null && ft4 !== null && ft4 > 0 && ft3 >= 0) {
            const val = roundTo(toFt3PmolL(ft3, getUnit('FT3')) / toFt4PmolL(ft4, getUnit('FT4')), 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'TT3_TT4': {
          const hasInputs = hasSlot('TT3') && hasSlot('TT4');
          const tt3 = numOrExtra('TT3', 'tt3'), tt4 = numOrExtra('TT4', 'tt4');
          if (tt3 !== null && tt4 !== null && tt4 > 0 && tt3 >= 0) {
            const val = roundTo(tt3 / tt4, 1);
            const interp = val > 20 ? 'Elevated (> 20: favors Graves disease over thyroiditis)' : 'Normal (<= 20)';
            res = makeRes(val, fmtNum(val, 1), hasInputs, { interpretation: interp });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'TSHI': {
          const hasInputs = hasSlot('TSH') && hasSlot('FT4');
          const tsh = numOrExtra('TSH', 'tsh'), ft4 = numOrExtra('FT4', 'ft4');
          if (tsh !== null && ft4 !== null && tsh > 0 && ft4 > 0) {
            const val = roundTo(Math.log(tsh) + 0.1345 * toFt4PmolL(ft4, getUnit('FT4')), 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'T_E2': {
          const hasInputs = hasSlot('TESTO') && hasSlot('E2');
          const t = numOrExtra('TESTO', 'testo'), e2 = numOrExtra('E2', 'e2');
          if (t !== null && e2 !== null && e2 > 0 && t >= 0) {
            const tNgDl = toTestosteroneNgDl(t, getUnit('TESTO'));
            const e2Pg = toEstradiolPgMl(e2, getUnit('E2'));
            const val = roundTo(tNgDl / e2Pg, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs, {
              interpretation: !isFemale && val < 10 ? 'Low T/E2 ratio (< 10 in males)' : 'Normal (>= 10 in males)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'E2_P4': {
          const hasInputs = hasSlot('E2') && hasSlot('PROG');
          const e2 = numOrExtra('E2', 'e2'), p4 = numOrExtra('PROG', 'prog');
          if (e2 !== null && p4 !== null && p4 > 0 && e2 >= 0) {
            const val = roundTo(toEstradiolPgMl(e2, getUnit('E2')) / p4, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'CORT_RATIO': {
          const hasInputs = hasSlot('CORT_AM') && hasSlot('CORT_PM');
          const am = numOrExtra('CORT_AM', 'cortAm'), pm = numOrExtra('CORT_PM', 'cortPm');
          if (am !== null && pm !== null && pm > 0 && am >= 0) {
            const val = roundTo(am / pm, 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs, {
              interpretation: val < 2.0 ? 'Blunted diurnal cortisol rhythm (< 2.0)' : 'Preserved diurnal rhythm (>= 2.0)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'PTH_CA': {
          const hasInputs = hasSlot('PTH') && hasSlot('CA');
          const pth = numOrExtra('PTH', 'pth'), ca = numOrExtra('CA', 'ca');
          if (pth !== null && ca !== null && ca > 0 && pth >= 0) {
            const val = roundTo(pth / toCalciumMgDl(ca, getUnit('CA')), 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'CA_P': {
          const hasInputs = hasSlot('CA') && hasSlot('PHOS');
          const ca = numOrExtra('CA', 'ca'), ph = numOrExtra('PHOS', 'phos');
          if (ca !== null && ph !== null && ph > 0 && ca >= 0) {
            const val = roundTo(toCalciumMgDl(ca, getUnit('CA')) / toPhosphorusMgDl(ph, getUnit('PHOS')), 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs, {
              interpretation: val > 3.5 ? 'Elevated Ca/P (> 3.5: favors Primary Hyperparathyroidism)' : 'Normal (<= 3.5)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'TMSC': {
          const vol = extraNum('vol'), conc = extraNum('conc'), pr = extraNum('pr');
          if (vol !== null && conc !== null && pr !== null && vol >= 0 && conc >= 0 && pr >= 0) {
            const val = roundTo(vol * conc * (pr / 100), 1);
            const interp = val >= 10 ? 'Normal (>= 10 million — natural conception / IUI compatible)' : val >= 5 ? 'Mild-Moderate reduction (5-10M — IUI candidate)' : 'Severe reduction (< 5M — IVF/ICSI candidate)';
            res = makeRes(val, fmtNum(val, 1), false, { interpretation: interp, isPurelyDerivedFromSample: false });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }

        // ==================== 9. TUMOR MARKERS ====================
        case 'PSA_RATIO': {
          const hasInputs = hasSlot('FPSA') && hasSlot('PSA');
          const fpsa = numOrExtra('FPSA', 'fpsa'), psa = numOrExtra('PSA', 'psa');
          if (fpsa !== null && psa !== null && psa > 0 && fpsa >= 0) {
            if (fpsa > psa) {
              res = makeRes(null, '', hasInputs, { invalidReason: 'Free PSA cannot exceed Total PSA' });
            } else {
              const val = roundTo((fpsa / psa) * 100, 1);
              const interp = val < 10 ? 'High cancer probability (< 10%)' : val > 25 ? 'Low cancer probability / favors BPH (> 25%)' : 'Intermediate zone (10 - 25%)';
              res = makeRes(val, fmtNum(val, 1), hasInputs, { interpretation: interp });
            }
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'PHI': {
          const p2 = extraNum('p2psa'), fpsa = numOrExtra('FPSA', 'fpsa'), psa = numOrExtra('PSA', 'psa');
          if (p2 !== null && fpsa !== null && psa !== null && fpsa > 0 && psa > 0) {
            const val = roundTo((p2 / fpsa) * Math.sqrt(psa), 1);
            const interp = val >= 55 ? 'High prostate cancer probability (>= 55)' : val >= 36 ? 'Moderate probability (36 - 54.9)' : val >= 27 ? 'Low-Moderate (27 - 35.9)' : 'Low probability (< 27)';
            res = makeRes(val, fmtNum(val, 1), false, { interpretation: interp, isPurelyDerivedFromSample: false });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'PSAD': {
          const psa = numOrExtra('PSA', 'psa'), pVol = extraNum('pVol');
          if (psa !== null && pVol !== null && pVol > 0 && psa >= 0) {
            const val = roundTo(psa / pVol, 2);
            res = makeRes(val, fmtNum(val, 2), false, {
              interpretation: val > 0.15 ? 'Elevated PSA Density (> 0.15 ng/mL²)' : 'Normal (<= 0.15 ng/mL²)',
              isPurelyDerivedFromSample: false,
            });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'PSAV': {
          const psa = numOrExtra('PSA', 'psa'), prev = extraNum('psaPrev'), yrs = extraNum('years');
          if (psa !== null && prev !== null && yrs !== null && yrs > 0) {
            const val = roundTo((psa - prev) / yrs, 2);
            res = makeRes(val, fmtNum(val, 2), false, {
              interpretation: val > 0.75 ? 'Elevated PSA Velocity (> 0.75 ng/mL/yr)' : 'Normal (<= 0.75 ng/mL/yr)',
              isPurelyDerivedFromSample: false,
            });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'PSADT': {
          const psa = numOrExtra('PSA', 'psa'), prev = extraNum('psaPrev'), months = extraNum('months');
          if (psa !== null && prev !== null && months !== null && psa > prev && prev > 0 && months > 0) {
            const val = roundTo((Math.LN2 * months) / Math.log(psa / prev), 1);
            res = makeRes(val, fmtNum(val, 1), false, { isPurelyDerivedFromSample: false });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'ROMA': {
          const hasInputs = hasSlot('CA125') && hasSlot('HE4');
          const ca125 = numOrExtra('CA125', 'ca125'), he4 = numOrExtra('HE4', 'he4');
          if (ca125 !== null && he4 !== null && ca125 > 0 && he4 > 0) {
            const menoStr = extra?.meno ? String(extra.meno) : (effAge !== null && effAge >= 50 ? 'post' : 'pre');
            const postMeno = menoStr === 'post';
            const r = calculateRomaIndex(ca125, he4, postMeno);
            res = makeRes(r.value, r.value !== null ? fmtNum(r.value, 1) : '', hasInputs, { interpretation: r.interpretation });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'CA125_CEA': {
          const hasInputs = hasSlot('CA125') && hasSlot('CEA');
          const ca125 = numOrExtra('CA125', 'ca125'), cea = numOrExtra('CEA', 'cea');
          if (ca125 !== null && cea !== null && cea > 0 && ca125 >= 0) {
            const val = roundTo(ca125 / cea, 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs, {
              interpretation: val > 25 ? 'Favors primary ovarian origin (> 25)' : 'Consider GI / non-ovarian origin (<= 25)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }

        // ==================== 10. IMMUNOLOGY & BODY FLUIDS ====================
        case 'CD4_CD8': {
          const cd4 = extraNum('cd4'), cd8 = extraNum('cd8');
          if (cd4 !== null && cd8 !== null && cd8 > 0) {
            const val = roundTo(cd4 / cd8, 2);
            res = makeRes(val, fmtNum(val, 2), false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'FLC_RATIO': {
          const k = extraNum('kappa'), l = extraNum('lambda');
          if (k !== null && l !== null && l > 0) {
            const val = roundTo(k / l, 2);
            res = makeRes(val, fmtNum(val, 2), false, {
              interpretation: val >= 0.26 && val <= 1.65 ? 'Normal Kappa/Lambda Ratio (0.26 - 1.65)' : 'Abnormal FLC Ratio (evaluate for monoclonal gammopathy)',
              isPurelyDerivedFromSample: false,
            });
          }
          break;
        }
        case 'CSF_GLU_R': {
          const hasInputs = hasSlot('CSF_GLU') && (hasSlot('FBS') || hasSlot('RBS'));
          const csfG = numOrExtra('CSF_GLU', 'csfGlu');
          const sSlot: AnalyteSlot = getVal('FBS') !== null ? 'FBS' : 'RBS';
          const sG = getVal('FBS') ?? getVal('RBS') ?? extraNum('sGlu');
          if (csfG !== null && sG !== null && sG > 0 && csfG >= 0) {
            const val = roundTo(toGlucoseMgDl(csfG, getUnit('CSF_GLU')) / toGlucoseMgDl(sG, getUnit(sSlot)), 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs, {
              interpretation: val < 0.4 ? 'Low (< 0.4: strongly suggestive of bacterial/TB/fungal meningitis)' : val < 0.6 ? 'Borderline (0.4 - 0.59)' : 'Normal (>= 0.6)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'QALB': {
          const csfAlb = extraNum('csfAlb'), sAlb = numOrExtra('ALB', 'alb');
          if (csfAlb !== null && sAlb !== null && sAlb > 0) {
            const val = roundTo(csfAlb / toAlbuminGL(sAlb, getUnit('ALB')), 2);
            res = makeRes(val, fmtNum(val, 2), false, { isPurelyDerivedFromSample: false });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'CSF_IGG_IDX': {
          const csfIgg = extraNum('csfIgg'), sIgg = extraNum('sIgg'), csfAlb = extraNum('csfAlb'), sAlb = numOrExtra('ALB', 'sAlb');
          if (csfIgg !== null && sIgg !== null && csfAlb !== null && sAlb !== null && sIgg > 0 && csfAlb > 0 && sAlb > 0) {
            // Standard units: CSF IgG (mg/dL) / Serum IgG (mg/dL) ÷ (CSF Alb (mg/dL) / (Serum Alb (g/dL) * 1000))
            const sAlbMgDl = toAlbuminGDl(sAlb, getUnit('ALB')) * 1000;
            const val = roundTo((csfIgg / sIgg) / (csfAlb / sAlbMgDl), 2);
            res = makeRes(val, fmtNum(val, 2), false, {
              interpretation: val > 0.7 ? 'Elevated (> 0.70: intrathecal IgG synthesis / MS)' : 'Normal (<= 0.70)',
              isPurelyDerivedFromSample: false,
            });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'SAAG': {
          const sAlb = numOrExtra('ALB', 'alb'), ascAlb = extraNum('ascAlb');
          if (sAlb !== null && ascAlb !== null) {
            const val = roundTo(toAlbuminGDl(sAlb, getUnit('ALB')) - toAlbuminGDl(ascAlb), 2);
            res = makeRes(val, fmtNum(val, 2), false, {
              interpretation: val >= 1.1 ? 'High SAAG (>= 1.1 g/dL: Portal Hypertension)' : 'Low SAAG (< 1.1 g/dL: Non-portal hypertension cause)',
              isPurelyDerivedFromSample: false,
            });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'ASC_PMN': {
          const wbc = extraNum('ascWbc'), pmn = extraNum('pmnPct');
          if (wbc !== null && pmn !== null && wbc >= 0 && pmn >= 0) {
            const val = Math.round(wbc * (pmn / 100));
            res = makeRes(val, String(val), false, {
              interpretation: val >= 250 ? 'CRITICAL: >= 250 cells/µL — Spontaneous Bacterial Peritonitis (SBP)' : 'Below SBP threshold (< 250 cells/µL)',
              isPurelyDerivedFromSample: false,
            });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'LIGHTS': {
          const pProt = extraNum('pProt'), sTp = numOrExtra('TP', 'tp'), pLdh = extraNum('pLdh'), sLdh = numOrExtra('LDH', 'ldh');
          const ulnLdh = slotEntry.get('LDH')?.refHigh ?? 250;
          if (pProt !== null && sTp !== null && pLdh !== null && sLdh !== null && sTp > 0 && sLdh > 0) {
            const protR = roundTo(pProt / sTp, 2);
            const ldhR = roundTo(pLdh / sLdh, 2);
            const isExudate = protR > 0.5 || ldhR > 0.6 || pLdh > (2 / 3) * ulnLdh;
            const label = isExudate ? 'Exudate' : 'Transudate';
            res = makeRes(null, `${label} (P/S Prot: ${protR}, P/S LDH: ${ldhR})`, false, {
              interpretation: isExudate ? "Meets Light's Criteria for Exudate" : "Transudate by Light's Criteria",
              isPurelyDerivedFromSample: false,
            });
          }
          break;
        }
        case 'SEAG': {
          const sAlb = numOrExtra('ALB', 'alb'), pAlb = extraNum('pAlb');
          if (sAlb !== null && pAlb !== null) {
            const val = roundTo(toAlbuminGDl(sAlb, getUnit('ALB')) - toAlbuminGDl(pAlb), 2);
            res = makeRes(val, fmtNum(val, 2), false, {
              interpretation: val > 1.2 ? 'Transudate (> 1.2 g/dL, corrects diuretic false exudates)' : 'Exudate (<= 1.2 g/dL)',
              isPurelyDerivedFromSample: false,
            });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'STOOL_OSM_GAP': {
          const stNa = extraNum('stNa'), stK = extraNum('stK');
          if (stNa !== null && stK !== null) {
            const val = roundTo(290 - 2 * (stNa + stK), 1);
            const interp = val > 100 ? 'Osmotic Diarrhea (> 100 mOsm/kg)' : val < 50 ? 'Secretory Diarrhea (< 50 mOsm/kg)' : 'Indeterminate / Mixed (50 - 100)';
            res = makeRes(val, fmtNum(val, 1), false, { interpretation: interp, isPurelyDerivedFromSample: false });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'SFLT_PLGF': {
          const sflt = extraNum('sflt'), plgf = extraNum('plgf');
          if (sflt !== null && plgf !== null && plgf > 0) {
            const val = roundTo(sflt / plgf, 1);
            const interp = val <= 38 ? 'Low short-term preeclampsia risk (<= 38)' : val >= 85 ? 'High risk of Preeclampsia (>= 85)' : 'Intermediate risk (39 - 84)';
            res = makeRes(val, fmtNum(val, 1), false, { interpretation: interp, isPurelyDerivedFromSample: false });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'PG_RATIO': {
          const pg1 = extraNum('pg1'), pg2 = extraNum('pg2');
          if (pg1 !== null && pg2 !== null && pg2 > 0) {
            const val = roundTo(pg1 / pg2, 2);
            res = makeRes(val, fmtNum(val, 2), false, {
              interpretation: val < 3.0 ? 'Low (< 3.0: suggests atrophic gastritis)' : 'Normal (>= 3.0)',
              isPurelyDerivedFromSample: false,
            });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'LACT_PYR': {
          const lact = numOrExtra('LACTATE', 'lact'), pyr = extraNum('pyr');
          if (lact !== null && pyr !== null && pyr > 0) {
            const val = roundTo(lact / pyr, 1);
            res = makeRes(val, fmtNum(val, 1), false, {
              interpretation: val > 20 ? 'Elevated (> 20: hypoxia / mitochondrial dysfunction)' : 'Normal (10 - 20)',
              isPurelyDerivedFromSample: false,
            });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'ACCR': {
          const hasInputs = hasSlot('U_AMY') && hasSlot('AMY') && hasSlot('U_CREAT') && hasSlot('CREAT');
          const uAmy = numOrExtra('U_AMY', 'uAmy'), sAmy = numOrExtra('AMY', 'amy'), uCr = numOrExtra('U_CREAT', 'uCreat'), sCr = numOrExtra('CREAT', 'creat');
          if (uAmy !== null && sAmy !== null && uCr !== null && sCr !== null && sAmy > 0 && uCr > 0) {
            const val = roundTo(((uAmy * toCreatinineMgDl(sCr, getUnit('CREAT'))) / (sAmy * toUrineCreatMgDl(uCr, getUnit('U_CREAT')))) * 100, 2);
            const interp = val < 1.0 ? 'Low (< 1%: Macroamylasemia)' : val > 5.0 ? 'Elevated (> 5%: Acute Pancreatitis)' : 'Normal (1 - 5%)';
            res = makeRes(val, fmtNum(val, 2), hasInputs, { interpretation: interp });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'C3_C4': {
          const hasInputs = hasSlot('C3') && hasSlot('C4');
          const c3 = numOrExtra('C3', 'c3'), c4 = numOrExtra('C4', 'c4');
          if (c3 !== null && c4 !== null && c4 > 0 && c3 >= 0) {
            const val = roundTo(c3 / c4, 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }

        // ==================== 11. TRACE ELEMENTS, TDM & GENERAL ====================
        case 'FREE_CU': {
          const hasInputs = hasSlot('COPPER') && hasSlot('CERULO');
          const cu = numOrExtra('COPPER', 'cu'), ceru = numOrExtra('CERULO', 'ceru');
          if (cu !== null && ceru !== null && cu >= 0 && ceru >= 0) {
            const val = roundTo(Math.max(0, toCopperUgDl(cu, getUnit('COPPER')) - 3.0 * toCeruloplasminMgDl(ceru, getUnit('CERULO'))), 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs, {
              interpretation: val > 25 ? 'Elevated (> 25 µg/dL: consistent with Wilson disease)' : 'Normal (<= 15-25 µg/dL)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'CU_ZN': {
          const hasInputs = hasSlot('COPPER') && hasSlot('ZINC');
          const cu = numOrExtra('COPPER', 'cu'), zn = numOrExtra('ZINC', 'zn');
          if (cu !== null && zn !== null && zn > 0 && cu >= 0) {
            const val = roundTo(toCopperUgDl(cu, getUnit('COPPER')) / zn, 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'PHENY_CORR': {
          const hasInputs = hasSlot('PHENYTOIN') && hasSlot('ALB');
          const ph = numOrExtra('PHENYTOIN', 'pheny'), alb = numOrExtra('ALB', 'alb');
          if (ph !== null && alb !== null && ph >= 0 && alb >= 0) {
            const phUg = toPhenytoinUgMl(ph, getUnit('PHENYTOIN'));
            const albG = toAlbuminGDl(alb, getUnit('ALB'));
            const val = roundTo(phUg / (0.2 * albG + 0.1), 1);
            res = makeRes(val, fmtNum(val, 1), hasInputs, {
              interpretation: val > 20 ? 'Potentially Toxic (> 20 µg/mL)' : val >= 10 ? 'Therapeutic Range (10 - 20 µg/mL)' : 'Subtherapeutic (< 10 µg/mL)',
            });
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
        case 'RHIG': {
          const pct = extraNum('fetalPct');
          if (pct !== null && pct >= 0) {
            const fmhMl = pct * 50;
            const rawVials = fmhMl / 30;
            const frac = rawVials - Math.floor(rawVials);
            const vials = (frac >= 0.5 ? Math.ceil(rawVials) : Math.floor(rawVials)) + 1;
            res = makeRes(vials, `${vials} Vial(s)`, false, {
              interpretation: `Estimated FMH: ${fmtNum(fmhMl, 1)} mL -> ${vials} × 300 µg Anti-D vials (AABB rule)`,
              isPurelyDerivedFromSample: false,
            });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'BMI': {
          const wt = extraNum('weight'), ht = extraNum('height');
          if (wt !== null && ht !== null && wt > 0 && ht > 0) {
            const hm = ht > 3 ? ht / 100 : ht;
            const val = roundTo(wt / (hm * hm), 1);
            const interp = val < 18.5 ? 'Underweight (< 18.5)' : val < 25 ? 'Normal (18.5 - 24.9)' : val < 30 ? 'Overweight (25 - 29.9)' : 'Obese (>= 30)';
            res = makeRes(val, fmtNum(val, 1), false, { interpretation: interp, isPurelyDerivedFromSample: false });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'BSA': {
          const wt = extraNum('weight'), ht = extraNum('height');
          if (wt !== null && ht !== null && wt > 0 && ht > 0) {
            const val = roundTo(Math.sqrt((ht * wt) / 3600), 2);
            res = makeRes(val, fmtNum(val, 2), false, { isPurelyDerivedFromSample: false });
          } else {
            res = makeRes(null, '', false, { isPurelyDerivedFromSample: false });
          }
          break;
        }
        case 'EPVS': {
          const hasInputs = hasSlot('HCT') && hasSlot('HB');
          const hct = numOrExtra('HCT', 'hct'), hb = numOrExtra('HB', 'hb');
          if (hct !== null && hb !== null && hb > 0 && hct >= 0 && hct <= 100) {
            const val = roundTo((100 - hct) / toHbGDl(hb, getUnit('HB')), 2);
            res = makeRes(val, fmtNum(val, 2), hasInputs);
          } else {
            res = makeRes(null, '', hasInputs);
          }
          break;
        }
      }

      if (res) {
        out.set(e.key, res);
        // Propagate newly derived numeric value into internal entries for subsequent pass
        if (res.formattedValue !== e.valueStr || res.value !== e.valueNum) {
          if (res.formattedValue !== '' || (res.hasRequiredInputsInSample && e.isCalculated)) {
            if (e.valueStr !== res.formattedValue) {
              e.valueStr = res.formattedValue;
              e.valueNum = res.value;
              e.isCalculated = true;
              anyChanged = true;
            }
          }
        }
      }
    }

    if (!anyChanged) break;
  }

  return out;
}
