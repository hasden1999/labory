/**
 * Unified High Vaginal Swab (H.V.Swab) Direct Examination Clinical Evaluation Engine.
 * Single Source of Truth shared between ClinicalFormWorkstationModal (Entry UI)
 * and PrintBody (A4/A5 Print, PDF, and WhatsApp report rendering).
 *
 * Covers all 3 examination sections:
 * 1. Macroscopic Examination (Appearance of Sample): Color, Consistency, Odor, Amount
 * 2. Microscopic Examination (Wet Mount — H.P.F): Pus Cells (WBCs), R.B.Cs, Epithelial Cells,
 *    Clue Cells, Yeast Cells (Candida), Trichomonas vaginalis (T.V), Bacterial Flora
 * 3. Gram Stain Examination: Gram-Positive Cocci/Bacilli, Gram-Negative Cocci/Bacilli,
 *    Clue Cells, Candida spp.
 *
 * Supports per-field manual overrides stored inside JSON payload `_fieldFlags` (no DB schema change).
 */

import type { ClinicalFieldFlagMap } from './bodyFluidEvaluation';

export interface HvsEvalResult {
  flag: 'NORMAL' | 'HIGH';
  isAbnormal: boolean;
  color: string; // '#dc2626' for ABNORMAL, '' for NORMAL
}

export interface HvsSwabPayload {
  _formType: 'HVS_SWAB';
  // 1. Macroscopic Examination (Appearance of Sample)
  color: string;
  consistency: string;
  odor: string;
  amount: string;
  // 2. Microscopic Examination (Wet Mount — H.P.F)
  pusCells: string;
  rbcs: string;
  epithelialCells: string;
  clueCells: string;
  yeastCells: string;
  trichomonas: string;
  bacterialFlora: string;
  // 3. Gram Stain Examination
  gramPositive: string;
  gramNegative: string;
  gramClueCells: string;
  gramCandida: string;
  // Optional remarks
  notes: string;
  _fieldFlags?: ClinicalFieldFlagMap;
}

export const HVS_IDEAL_RANGES = {
  color: '[Clear, Whitish, Yellowish, Greenish, Blood-tinged]',
  consistency: '[Thin, Thick, Mucoid, Purulent]',
  odor: '[Normal, Foul-smelling]',
  amount: '[Scant, Moderate, Profuse]',
  pusCells: '[Few, Moderate, Numerous]',
  rbcs: '[Few, Moderate, Many]',
  epithelialCells: '[Present, Abundant]',
  clueCells: '[Present, Absent]',
  yeastCells: '[Present, Budding yeast, Pseudohyphae, Absent]',
  trichomonas: '[Seen, Not seen]',
  bacterialFlora: '[Normal Lactobacilli, Shifted flora, Mixed flora]',
  gramPositive: '[Seen, Not seen]',
  gramNegative: '[Seen, Not seen]',
  gramClueCells: '[Seen, Not seen]',
  gramCandida: '[Seen / Not seen]',
} as const;

const HVS_NORMAL: HvsEvalResult = { flag: 'NORMAL', isAbnormal: false, color: '' };
const HVS_ABNORMAL: HvsEvalResult = { flag: 'HIGH', isAbnormal: true, color: '#dc2626' };

function normalizeHvsValue(raw: string): string {
  return raw
    .trim()
    .replace(/^\((.*)\)$/, '$1')
    .trim()
    .toLowerCase();
}

function isNegativeToken(v: string): boolean {
  if (!v || v === '-' || v === 'pending') return true;
  if (
    v === 'nil' ||
    v === 'none' ||
    v === 'absent' ||
    v === 'negative' ||
    v === 'neg' ||
    v === '-ve' ||
    v === '(-ve)' ||
    v === 'not seen' ||
    v === 'not detected' ||
    v === 'no organism seen' ||
    v === 'no organisms seen' ||
    v === 'no bacteria seen' ||
    v === '0'
  ) {
    return true;
  }
  if (
    v.includes('not seen') ||
    v.includes('not detected') ||
    v.includes('no gc') ||
    v.includes('gc not seen') ||
    v.includes('(-ve)')
  ) {
    return true;
  }
  return false;
}

function extractUpperNumericBound(v: string): number | null {
  // Handles ranges like "6-8", "(6-8)", "0-2", "> 10", "12"
  const rangeMatch = v.match(/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)/);
  if (rangeMatch) {
    const hi = parseFloat(rangeMatch[2]);
    return Number.isFinite(hi) ? hi : null;
  }
  const gtMatch = v.match(/>\s*(\d+(?:\.\d+)?)/);
  if (gtMatch) {
    const num = parseFloat(gtMatch[1]);
    return Number.isFinite(num) ? num + 1 : null;
  }
  const singleMatch = v.match(/^\s*(\d+(?:\.\d+)?)\s*(?:\/?\s*h\.?p\.?f\.?)?$/);
  if (singleMatch) {
    const num = parseFloat(singleMatch[1]);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

/**
 * Evaluates a single H.V.Swab parameter for abnormal clinical highlighting.
 * Respects per-field manual overrides (`_fieldFlags`).
 */
export function evaluateHvsSwabParameter(
  fieldKey: string,
  rawValue: string | null | undefined,
  fieldFlags?: ClinicalFieldFlagMap | null
): HvsEvalResult {
  const valStr = String(rawValue ?? '').trim();
  if (!valStr || valStr === '-' || valStr.toLowerCase() === 'pending') return HVS_NORMAL;

  const override = fieldFlags?.[fieldKey];
  if (override === 'ABNORMAL') return HVS_ABNORMAL;
  if (override === 'NORMAL') return HVS_NORMAL;

  const v = normalizeHvsValue(valStr);
  if (!v) return HVS_NORMAL;

  switch (fieldKey) {
    case 'color': {
      if (['clear', 'whitish', 'white', 'normal', 'translucent'].includes(v)) {
        return HVS_NORMAL;
      }
      return HVS_ABNORMAL; // Yellowish, Greenish, Blood-tinged, Grayish, Brownish
    }

    case 'consistency': {
      if (['thin', 'mucoid', 'normal'].includes(v)) {
        return HVS_NORMAL;
      }
      return HVS_ABNORMAL; // Thick, Purulent, Curdy, Cottage-cheese, Frothy
    }

    case 'odor': {
      if (['normal', 'none', 'nil', 'odorless', 'no odor', 'unremarkable'].includes(v)) {
        return HVS_NORMAL;
      }
      return HVS_ABNORMAL; // Foul-smelling, Fishy, Offensive, Malodorous
    }

    case 'amount': {
      if (['scant', 'scanty', 'moderate', 'normal', 'minimal'].includes(v)) {
        return HVS_NORMAL;
      }
      return HVS_ABNORMAL; // Profuse, Heavy, Excessive, Copious
    }

    case 'pusCells': {
      if (isNegativeToken(v) || v === 'few' || v === 'occasional' || v === 'rare' || v === '+') {
        return HVS_NORMAL;
      }
      const hi = extractUpperNumericBound(v);
      if (hi !== null) {
        return hi > 5 ? HVS_ABNORMAL : HVS_NORMAL;
      }
      // Moderate, Numerous, Many, Full field, ++, +++, ++++
      return HVS_ABNORMAL;
    }

    case 'rbcs': {
      if (isNegativeToken(v) || v === 'few' || v === 'occasional' || v === 'rare') {
        return HVS_NORMAL;
      }
      const hi = extractUpperNumericBound(v);
      if (hi !== null) {
        return hi > 2 ? HVS_ABNORMAL : HVS_NORMAL;
      }
      return HVS_ABNORMAL; // Moderate, Many, Numerous, +, ++, +++
    }

    case 'epithelialCells': {
      // Squamous epithelial cells are physiologically present in vaginal smears
      return HVS_NORMAL;
    }

    case 'clueCells':
    case 'gramClueCells': {
      return isNegativeToken(v) ? HVS_NORMAL : HVS_ABNORMAL;
    }

    case 'yeastCells':
    case 'gramCandida': {
      return isNegativeToken(v) ? HVS_NORMAL : HVS_ABNORMAL;
    }

    case 'trichomonas': {
      return isNegativeToken(v) ? HVS_NORMAL : HVS_ABNORMAL;
    }

    case 'bacterialFlora': {
      if (
        isNegativeToken(v) ||
        v === 'normal' ||
        v.includes('normal lactobacill') ||
        v.includes('normal lactobacil') ||
        v === 'normal flora' ||
        v === 'normal vaginal flora' ||
        v.includes('lactobacilli predominant')
      ) {
        return HVS_NORMAL;
      }
      return HVS_ABNORMAL; // Shifted flora, Mixed flora, +++, ++++, Reduced/Absent Lactobacilli
    }

    case 'gramPositive': {
      if (isNegativeToken(v) || v.includes('lactobacil') || v.includes('normal flora')) {
        return HVS_NORMAL;
      }
      return HVS_ABNORMAL;
    }

    case 'gramNegative': {
      if (isNegativeToken(v)) {
        return HVS_NORMAL;
      }
      return HVS_ABNORMAL;
    }

    default:
      return HVS_NORMAL;
  }
}
