/**
 * Unified Body Fluid & Blood Film Clinical Evaluation Engine.
 * Single Source of Truth shared between ClinicalFormWorkstationModal (Entry UI)
 * and PrintBody (A4/A5 Print, PDF, and WhatsApp report rendering).
 *
 * Supports context-aware cutoffs:
 * - CSF (Cerebrospinal Fluid): Protein 15–45 mg/dL, Glucose 40–70 mg/dL, WBC <= 5 cells/µL, Colorless/Clear
 * - Serous Fluids (Pleural, Ascitic/Peritoneal, Pericardial): Exudate cues (Protein > 3.0 g/dL, LDH > 200 U/L, WBC > 500–1000)
 * - Synovial Fluid: WBC > 200 cells/µL, Turbid/Purulent/Bloody, Crystals/Gram/AFB positive
 * - Blood Film: Pathological Blood Parasites screening
 * - Per-field manual overrides stored cleanly inside JSON payload `_fieldFlags` (no DB schema change).
 */

import { parseClinicalNumericValue } from '@lab-manager/domain';

export type ClinicalFieldFlagOverride = 'AUTO' | 'ABNORMAL' | 'NORMAL';
export type ClinicalFieldFlagMap = Record<string, 'ABNORMAL' | 'NORMAL'>;

export interface BodyFluidEvalResult {
  flag: 'NORMAL' | 'HIGH' | 'LOW';
  isAbnormal: boolean;
  color: string; // '#dc2626' for HIGH/ABNORMAL, '#2563eb' for LOW, '' for NORMAL
  arrow: '' | '↑' | '↓';
}

const BF_NORMAL: BodyFluidEvalResult = { flag: 'NORMAL', isAbnormal: false, color: '', arrow: '' };
const BF_HIGH: BodyFluidEvalResult = { flag: 'HIGH', isAbnormal: true, color: '#dc2626', arrow: '↑' };
const BF_ABNORMAL_TEXT: BodyFluidEvalResult = { flag: 'HIGH', isAbnormal: true, color: '#dc2626', arrow: '' };
const BF_LOW: BodyFluidEvalResult = { flag: 'LOW', isAbnormal: true, color: '#2563eb', arrow: '↓' };

function isNegativeOrEmpty(val: string): boolean {
  const v = val.trim().toLowerCase();
  return (
    !v ||
    v === '-' ||
    v === 'nil' ||
    v === 'none' ||
    v === 'negative' ||
    v === 'neg' ||
    v === 'normal' ||
    v === 'absent' ||
    v === 'not seen' ||
    v === 'not detected' ||
    v === 'no organisms seen' ||
    v === 'no organism seen' ||
    v === 'no bacteria seen' ||
    v === 'negative for afb' ||
    v === 'no afb seen' ||
    v === 'no crystals seen' ||
    v === 'no malignant cells' ||
    v === 'no clot' ||
    v === 'no coagulum' ||
    v.startsWith('no malaria') ||
    v.startsWith('no blood parasite') ||
    v.startsWith('no parasite') ||
    v === 'pending'
  );
}

/**
 * Extracts per-field manual flag overrides from a specialized form JSON payload (`_fieldFlags`).
 */
export function extractClinicalFieldFlags(data?: Record<string, any> | null): ClinicalFieldFlagMap {
  if (!data || typeof data !== 'object' || !data._fieldFlags || typeof data._fieldFlags !== 'object') {
    return {};
  }
  const out: ClinicalFieldFlagMap = {};
  for (const [k, v] of Object.entries(data._fieldFlags)) {
    const upper = String(v || '').toUpperCase();
    if (upper === 'ABNORMAL' || upper === 'NORMAL') {
      out[k] = upper;
    }
  }
  return out;
}

function evalNumBounds(
  rawVal: string,
  low: number | null,
  high: number | null
): BodyFluidEvalResult {
  const parsed = parseClinicalNumericValue(rawVal);
  if (!parsed.isNumeric || parsed.value === null) return BF_NORMAL;
  const num = parsed.value;
  const op = parsed.operator;
  if (high !== null) {
    if (op === '>' ? num >= high : num > high) return BF_HIGH;
  }
  if (low !== null) {
    if (op === '<' ? num <= low : num < low) return BF_LOW;
  }
  return BF_NORMAL;
}

/**
 * Context-aware evaluation for a single Body Fluid parameter.
 */
export function evaluateBodyFluidParameter(
  fieldKey: string,
  rawValue: string | null | undefined,
  context: {
    fluidType?: string | null;
    proteinUnit?: string | null;
    fieldFlags?: ClinicalFieldFlagMap | null;
  } = {}
): BodyFluidEvalResult {
  const valStr = String(rawValue ?? '').trim();
  if (!valStr || valStr === '-' || valStr.toLowerCase() === 'pending') return BF_NORMAL;

  const override = context.fieldFlags?.[fieldKey];
  if (override === 'ABNORMAL') return BF_ABNORMAL_TEXT;
  if (override === 'NORMAL') return BF_NORMAL;

  const fluidLower = String(context.fluidType || '').toLowerCase();
  const isCsf = /csf|cerebrospinal/.test(fluidLower);
  const isSynovial = /synovial|joint/.test(fluidLower);
  const v = valStr.toLowerCase();

  // 1. Physical properties
  if (fieldKey === 'color') {
    if (isCsf) {
      if (['colorless', 'clear', 'water-like', 'watery', 'normal'].includes(v)) return BF_NORMAL;
      return BF_ABNORMAL_TEXT; // Xanthochromic, bloody, yellowish CSF is abnormal
    }
    if (['straw', 'pale yellow', 'light yellow', 'yellow', 'colorless', 'clear', 'normal'].includes(v)) {
      return BF_NORMAL;
    }
    return BF_ABNORMAL_TEXT; // Bloody, hemorrhagic, milky, chylous, dark, greenish
  }

  if (fieldKey === 'appearance') {
    if (['clear', 'transparent', 'normal'].includes(v)) return BF_NORMAL;
    return BF_ABNORMAL_TEXT; // Slightly turbid, Turbid, Cloudy, Purulent, Bloody
  }

  if (fieldKey === 'coagulum') {
    if (isNegativeOrEmpty(v) || v.includes('no clot') || v.includes('absent') || v.includes('negative')) {
      return BF_NORMAL;
    }
    return BF_ABNORMAL_TEXT; // Clot / Cobweb coagulum present
  }

  if (fieldKey === 'specificGravity') {
    return evalNumBounds(valStr, 1.005, 1.018);
  }

  // 2. Biochemical properties
  if (fieldKey === 'protein') {
    const isMgDl = /mg/i.test(String(context.proteinUnit || '')) || isCsf;
    if (isCsf) {
      return isMgDl ? evalNumBounds(valStr, 15, 45) : evalNumBounds(valStr, 0.015, 0.045);
    }
    // Serous fluid exudate cutoff: > 3.0 g/dL (or > 3000 mg/dL)
    return isMgDl ? evalNumBounds(valStr, null, 3000) : evalNumBounds(valStr, null, 3.0);
  }

  if (fieldKey === 'glucose') {
    if (isCsf) {
      // CSF hypoglycemia < 40 mg/dL (bacterial/TB meningitis), hyperglycemia > 80 mg/dL
      return evalNumBounds(valStr, 40, 80);
    }
    // Serous / Synovial low glucose (< 60 mg/dL suggests infection/malignancy/RA)
    return evalNumBounds(valStr, 60, null);
  }

  if (fieldKey === 'ldh') {
    return evalNumBounds(valStr, null, isCsf ? 40 : 200);
  }

  if (fieldKey === 'ada') {
    // Adenosine deaminase elevated in TB meningitis (> 10 U/L CSF) / TB pleuritis (> 40 U/L)
    return evalNumBounds(valStr, null, isCsf ? 10 : 40);
  }

  if (fieldKey === 'globulin') {
    // Rivalta / Pandy test: Negative/Transudate = normal; Positive/Exudate = abnormal
    if (isNegativeOrEmpty(v) || v.includes('transudate') || v.includes('neg')) return BF_NORMAL;
    if (v.includes('pos') || v.includes('exudate') || v.includes('+')) return BF_ABNORMAL_TEXT;
    return BF_NORMAL;
  }

  // 3. Microscopic & Microbiological properties
  if (fieldKey === 'wbcCount') {
    if (isCsf) return evalNumBounds(valStr, null, 5);
    if (isSynovial) return evalNumBounds(valStr, null, 200);
    return evalNumBounds(valStr, null, 500);
  }

  if (fieldKey === 'rbcCount') {
    if (isNegativeOrEmpty(v)) return BF_NORMAL;
    return evalNumBounds(valStr, null, isCsf ? 5 : 100);
  }

  if (fieldKey === 'gramStain' || fieldKey === 'znStain') {
    if (isNegativeOrEmpty(v) || v.includes('no organism') || v.includes('no bacteria') || v.includes('no afb') || v.includes('negative')) {
      return BF_NORMAL;
    }
    return BF_ABNORMAL_TEXT;
  }

  if (fieldKey === 'crystals') {
    if (isNegativeOrEmpty(v) || v.includes('no crystal') || v.includes('no malignant') || v.includes('benign')) {
      return BF_NORMAL;
    }
    if (/urate|pyrophosphate|cppd|malignant|atypical|blast|positive|\+/i.test(v)) {
      return BF_ABNORMAL_TEXT;
    }
    return BF_NORMAL;
  }

  return BF_NORMAL;
}

/**
 * Evaluates Blood Film sections (primarily Blood Parasites screen + optional manual _fieldFlags overrides).
 */
export function evaluateBloodFilmSection(
  fieldKey: 'rbcMorphology' | 'wbcMorphology' | 'plateletsMorphology' | 'parasites',
  rawValue: string | null | undefined,
  fieldFlags?: ClinicalFieldFlagMap | null
): { isAbnormal: boolean; color: string } {
  const valStr = String(rawValue ?? '').trim();
  if (!valStr || valStr === '-') return { isAbnormal: false, color: '' };

  const override = fieldFlags?.[fieldKey];
  if (override === 'ABNORMAL') return { isAbnormal: true, color: '#dc2626' };
  if (override === 'NORMAL') return { isAbnormal: false, color: '' };

  if (fieldKey === 'parasites') {
    const v = valStr.toLowerCase();
    if (isNegativeOrEmpty(v) || v.includes('negative') || v.includes('not seen') || v.includes('no malaria') || v.includes('no hemoparasite') || v.includes('no parasite') || v.includes('none seen')) {
      return { isAbnormal: false, color: '' };
    }
    return { isAbnormal: true, color: '#dc2626' };
  }

  return { isAbnormal: false, color: '' };
}
