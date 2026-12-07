/**
 * Unified General Urine Examination (G.U.E) clinical evaluation & formatting helper.
 * Single source of truth shared between UrineFormModal (Live Preview + Entry UI)
 * and PrintBody (A4/A5 Print, PDF, and WhatsApp report rendering).
 *
 * Visual standard matches the system-wide Ready/General & CBC convention (rangeClassification.ts):
 * - NORMAL: black/dark text (no background pill or border)
 * - HIGH / ABNORMAL: red text (#dc2626) with upward arrow (↑) — no background pill
 * - LOW: blue text (#2563eb) with downward arrow (↓) — no background pill
 */

export type GueSection = 'physical' | 'chemical' | 'microscopic';
export type GueResultFlag = 'NORMAL' | 'HIGH' | 'LOW';
export type FormFieldFlagOverride = 'AUTO' | 'ABNORMAL' | 'NORMAL';
export type GueFieldFlagMap = Record<string, 'ABNORMAL' | 'NORMAL'>;

/**
 * Canonicalizes any G.U.E parameter key (modal property name or printed label)
 * into a stable override key so screen & print share identical manual flags.
 */
export function canonicalizeGueFlagKey(rawKey: string): string {
  const k = String(rawKey || '').trim().toLowerCase();
  if (k === 'color' || k.includes('color')) return 'color';
  if (k === 'clarity' || k.includes('appear') || k.includes('aspect')) return 'appearance';
  if (k.includes('sp.gr') || k.includes('spgravity') || k.includes('specific') || k.includes('gravity')) return 'spGravity';
  if (k === 'ph' || k.includes('reaction')) return 'reactionPh';
  if (k.includes('vol')) return 'volume';
  if (k.includes('odor')) return 'odor';
  if (k.includes('protein') || k.includes('albumin')) return 'protein';
  if (k.includes('sugar') || k.includes('glucose')) return 'glucose';
  if (k.includes('ketone')) return 'ketones';
  if (k.includes('bilirubin')) return 'bilirubin';
  if (k.includes('urob')) return 'urobilinogen';
  if (k.includes('nitrite')) return 'nitrite';
  if (k.includes('blood')) return 'blood';
  if (k.includes('leuk')) return 'leukocyteEsterase';
  if (k.includes('pus') || k.includes('wbc')) return 'pusCells';
  if (k.includes('rbc')) return 'rbcs';
  if (k.includes('epith')) return 'epithelialCells';
  if (k.includes('crystal')) return 'crystals';
  if (k.includes('cast')) return 'casts';
  if (k.includes('bacter')) return 'bacteria';
  if (k.includes('yeast')) return 'yeast';
  if (k.includes('mucus')) return 'mucus';
  if (k.includes('other')) return 'microscopicOther';
  return k;
}

/**
 * Parses an optional hidden "FLAGS: {...}" metadata line from a serialized G.U.E string (or _fieldFlags in JSON).
 */
export function parseGueFlagOverrides(rawVal?: string | null): GueFieldFlagMap {
  if (!rawVal || typeof rawVal !== 'string') return {};
  const trimmed = rawVal.trim();
  const result: GueFieldFlagMap = {};
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj._fieldFlags === 'object' && obj._fieldFlags) {
        for (const [k, v] of Object.entries(obj._fieldFlags)) {
          const upper = String(v || '').toUpperCase();
          if (upper === 'ABNORMAL' || upper === 'NORMAL') {
            result[canonicalizeGueFlagKey(k)] = upper;
          }
        }
      }
      return result;
    } catch {
      return {};
    }
  }
  const lines = trimmed.split(/\r?\n/);
  for (const line of lines) {
    const t = line.trim();
    if (/^FLAGS\s*:/i.test(t)) {
      const jsonPart = t.replace(/^FLAGS\s*:/i, '').trim();
      try {
        const parsed = JSON.parse(jsonPart);
        if (parsed && typeof parsed === 'object') {
          for (const [k, v] of Object.entries(parsed)) {
            const upper = String(v || '').toUpperCase();
            if (upper === 'ABNORMAL' || upper === 'NORMAL') {
              result[canonicalizeGueFlagKey(k)] = upper;
            }
          }
        }
      } catch {
        // Ignore malformed metadata
      }
    }
  }
  return result;
}

/**
 * Serializes active non-AUTO G.U.E field flag overrides into a clean metadata line ("FLAGS: {...}"), or empty string if none.
 */
export function serializeGueFlagOverrides(flags?: GueFieldFlagMap | null): string {
  if (!flags || typeof flags !== 'object') return '';
  const cleaned: GueFieldFlagMap = {};
  for (const [k, v] of Object.entries(flags)) {
    if (v === 'ABNORMAL' || v === 'NORMAL') {
      cleaned[canonicalizeGueFlagKey(k)] = v;
    }
  }
  const keys = Object.keys(cleaned);
  return keys.length > 0 ? `FLAGS: ${JSON.stringify(cleaned)}` : '';
}

export interface GueEvaluationResult {
  flag: GueResultFlag;
  isAbnormal: boolean;
  isHigh: boolean;
  isLow: boolean;
  /** Standard report color: '' for NORMAL (caller uses textColor/#0f172a), '#dc2626' for HIGH, '#2563eb' for LOW */
  color: string;
  /** Standard directional arrow: '' for NORMAL, '↑' for HIGH, '↓' for LOW */
  arrow: '' | '↑' | '↓';
}

export interface GueDisplayMeta {
  label: string;
  normalRange: string;
}

export interface GueCustomRangeEntry {
  normalRange?: string;
  low?: number | null;
  high?: number | null;
  maxCount?: number | null;
}

export type GueCustomRangesMap = Record<string, GueCustomRangeEntry>;

const GUE_COLOR_HIGH = '#dc2626';
const GUE_COLOR_LOW = '#2563eb';

const NORMAL_RESULT: GueEvaluationResult = {
  flag: 'NORMAL',
  isAbnormal: false,
  isHigh: false,
  isLow: false,
  color: '',
  arrow: '',
};

const HIGH_RESULT: GueEvaluationResult = {
  flag: 'HIGH',
  isAbnormal: true,
  isHigh: true,
  isLow: false,
  color: GUE_COLOR_HIGH,
  arrow: '↑',
};

const LOW_RESULT: GueEvaluationResult = {
  flag: 'LOW',
  isAbnormal: true,
  isHigh: false,
  isLow: true,
  color: GUE_COLOR_LOW,
  arrow: '↓',
};

function normalizeDigits(input: string): string {
  return String(input || '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

function evaluateNumericBounds(rawVal: string, low: number, high: number): GueEvaluationResult {
  const s = normalizeDigits(rawVal).trim();
  if (!s || s === '-') return NORMAL_RESULT;

  const hasLt = s.startsWith('<');
  const hasGt = s.startsWith('>');
  const numericCandidate = hasLt || hasGt ? s.replace(/^[<>=\s]+/, '').trim() : s;
  const num = parseFloat(numericCandidate);
  if (Number.isNaN(num)) return NORMAL_RESULT;

  if (hasGt && num >= high) return HIGH_RESULT;
  if (hasLt && num <= low) return LOW_RESULT;
  if (num > high) return HIGH_RESULT;
  if (num < low) return LOW_RESULT;
  return NORMAL_RESULT;
}

function stripHpfSuffix(v: string): string {
  return v.replace(/\s*(?:\/\s*hpf|per\s+hpf|hpf)\b/gi, '').trim();
}

/**
 * Formats Pus/RBC microscopic values with `/HPF` unit only when meaningful (not for Nil/Negative/Not seen).
 */
export function formatGueMicroscopicHpf(rawValue: string | null | undefined): string {
  const trimmed = String(rawValue || '').trim();
  if (!trimmed) return '';
  const v = normalizeDigits(trimmed).toLowerCase();
  const withoutHpf = stripHpfSuffix(v);
  if (isNegativeOrEmpty(withoutHpf)) {
    return trimmed.replace(/\s*(?:\/\s*hpf|per\s+hpf)\b/gi, '').trim() || trimmed;
  }
  if (/\/\s*hpf|per\s+hpf/i.test(trimmed)) {
    return trimmed;
  }
  return `${trimmed} /HPF`;
}

const PATHOLOGICAL_CRYSTAL_PATTERN =
  /cystine|leucine|tyrosine|cholesterol|bilirubin|sulfa|sulfonamide|ammonium\s*biurate|indinavir|acyclovir|ampicillin/i;

const PHYSIOLOGICAL_CRYSTAL_PATTERN =
  /(?:calcium|ca\.?)\s*oxalate|uric\s*acid|triple\s*phos(?:phate)?|amorphous(?:\s+(?:urates?|phosphates?))?|calcium\s*(?:carbonate|phosphate)|sodium\s*urate|hippuric\s*acid/i;

const BENIGN_CRYSTAL_QTY_PATTERN = /^(?:few|rare|occasional|nil|none|not\s*seen|negative|neg)$/i;

function evaluateSingleCrystalItem(item: string): GueEvaluationResult {
  const trimmed = item.trim();
  if (!trimmed) return NORMAL_RESULT;
  const lower = trimmed.toLowerCase();
  if (isNegativeOrEmpty(lower)) return NORMAL_RESULT;

  let namePart = trimmed;
  let qtyPart = '';
  const parenMatch = trimmed.match(/^(.*)\(([^()]+)\)\s*$/);
  if (parenMatch) {
    namePart = parenMatch[1].trim();
    qtyPart = parenMatch[2].trim();
  } else if (trimmed.includes(':')) {
    const colonIdx = trimmed.lastIndexOf(':');
    namePart = trimmed.slice(0, colonIdx).trim();
    qtyPart = trimmed.slice(colonIdx + 1).trim();
  }

  // Pathological crystals are ALWAYS abnormal regardless of quantity (even Few)
  if (PATHOLOGICAL_CRYSTAL_PATTERN.test(namePart) || PATHOLOGICAL_CRYSTAL_PATTERN.test(trimmed)) {
    return HIGH_RESULT;
  }

  if (qtyPart && isNegativeOrEmpty(qtyPart.toLowerCase())) {
    return NORMAL_RESULT;
  }

  // Common/physiological crystals in Few/Rare/Occasional amounts are clinically normal
  if (
    qtyPart &&
    BENIGN_CRYSTAL_QTY_PATTERN.test(qtyPart) &&
    PHYSIOLOGICAL_CRYSTAL_PATTERN.test(namePart)
  ) {
    return NORMAL_RESULT;
  }

  if (!qtyPart && /^(?:few|rare|occasional)$/i.test(lower)) {
    return NORMAL_RESULT;
  }

  return HIGH_RESULT;
}

function isNegativeOrEmpty(v: string): boolean {
  return (
    !v ||
    v === '-' ||
    v === 'nil' ||
    v === 'none' ||
    v === 'negative' ||
    v === 'neg' ||
    v === 'normal' ||
    v === 'not seen' ||
    v === 'not detected' ||
    v === 'absent' ||
    v === 'pending'
  );
}

/**
 * Resolves standardized English display label & normal reference range for a G.U.E parameter key.
 * Honors optional lab-customized normalRange overrides from Settings.extendedJson.specializedFormRanges.gue.
 */
export function parseGueDisplayMeta(
  rawKey: string,
  section: GueSection,
  customRanges?: GueCustomRangesMap | null
): GueDisplayMeta {
  const k = rawKey.trim().toLowerCase();
  const applyOverride = (canonKey: string, def: GueDisplayMeta): GueDisplayMeta => {
    const customText = customRanges?.[canonKey]?.normalRange;
    if (typeof customText === 'string' && customText.trim() !== '') {
      return { label: def.label, normalRange: customText.trim() };
    }
    return def;
  };
  if (section === 'physical') {
    if (k === 'color' || k.includes('color')) return applyOverride('color', { label: 'Color', normalRange: 'Pale - Yellow' });
    if (k === 'clarity' || k.includes('appear') || k.includes('aspect')) return applyOverride('appearance', { label: 'Appearance / Clarity', normalRange: 'Clear' });
    if (k.includes('sp.gr') || k.includes('specific') || k.includes('gravity')) return applyOverride('spGravity', { label: 'Specific Gravity', normalRange: '1.005 - 1.030' });
    if (k === 'ph' || k.includes('reaction')) return applyOverride('reactionPh', { label: 'Reaction (pH)', normalRange: '4.5 - 8.0' });
    if (k.includes('vol')) return applyOverride('volume', { label: 'Volume', normalRange: 'Random / Morning' });
    if (k.includes('odor')) return applyOverride('odor', { label: 'Odor', normalRange: 'Normal' });
    return { label: rawKey.trim(), normalRange: '-' };
  }
  if (section === 'chemical') {
    if (k.includes('protein') || k.includes('albumin')) return applyOverride('protein', { label: 'Protein (Albumin)', normalRange: 'Nil' });
    if (k.includes('sugar') || k.includes('glucose')) return applyOverride('glucose', { label: 'Glucose (Sugar)', normalRange: 'Nil' });
    if (k.includes('ketone')) return applyOverride('ketones', { label: 'Ketone Bodies', normalRange: 'Negative' });
    if (k.includes('bilirubin')) return applyOverride('bilirubin', { label: 'Bilirubin', normalRange: 'Negative' });
    if (k.includes('urob')) return applyOverride('urobilinogen', { label: 'Urobilinogen', normalRange: 'Normal' });
    if (k.includes('nitrite')) return applyOverride('nitrite', { label: 'Nitrite', normalRange: 'Negative' });
    if (k.includes('blood')) return applyOverride('blood', { label: 'Blood', normalRange: 'Negative' });
    if (k.includes('leuk')) return applyOverride('leukocyteEsterase', { label: 'Leukocyte Esterase', normalRange: 'Negative' });
    return { label: rawKey.trim(), normalRange: 'Negative' };
  }
  if (k.includes('pus') || k.includes('wbc')) return applyOverride('pusCells', { label: 'Pus Cells (WBCs)', normalRange: '0 - 5 /HPF' });
  if (k.includes('rbc')) return applyOverride('rbcs', { label: 'Red Blood Cells (RBCs)', normalRange: '0 - 2 /HPF' });
  if (k.includes('epith')) return applyOverride('epithelialCells', { label: 'Epithelial Cells', normalRange: 'Few /HPF' });
  if (k.includes('crystal')) return applyOverride('crystals', { label: 'Crystals', normalRange: 'Nil' });
  if (k.includes('cast')) return applyOverride('casts', { label: 'Casts', normalRange: 'Nil' });
  if (k.includes('bacter')) return applyOverride('bacteria', { label: 'Bacteria', normalRange: 'Nil' });
  if (k.includes('yeast')) return applyOverride('yeast', { label: 'Yeast Cells', normalRange: 'Nil' });
  if (k.includes('mucus')) return applyOverride('mucus', { label: 'Mucus Threads', normalRange: 'Nil' });
  if (k.includes('other')) return { label: 'Other Findings', normalRange: '-' };
  return { label: rawKey.trim(), normalRange: 'Nil' };
}

/**
 * Classifies a single G.U.E parameter key/value into NORMAL (black), HIGH (red ↑), or LOW (blue ↓).
 * Supports optional technician manual per-field override ('ABNORMAL' | 'NORMAL')
 * and optional lab-customized numeric reference thresholds.
 */
export function evaluateGueParameter(
  rawKey: string,
  rawValue: string | null | undefined,
  section?: GueSection,
  override?: FormFieldFlagOverride | GueFieldFlagMap | null,
  customRanges?: GueCustomRangesMap | null
): GueEvaluationResult {
  const k = String(rawKey || '').trim().toLowerCase();
  const normalizedVal = normalizeDigits(String(rawValue || '')).trim();
  const v = normalizedVal.toLowerCase();

  if (!v || v === '-' || v === 'pending') return NORMAL_RESULT;

  const resolvedOverride: FormFieldFlagOverride =
    typeof override === 'string'
      ? override
      : override && typeof override === 'object'
        ? override[canonicalizeGueFlagKey(rawKey)] || 'AUTO'
        : 'AUTO';
  if (resolvedOverride === 'ABNORMAL') return HIGH_RESULT;
  if (resolvedOverride === 'NORMAL') return NORMAL_RESULT;

  // --- Physical Examination ---
  if (k === 'color' || k.includes('color')) {
    if (['yellow', 'pale yellow', 'light yellow', 'straw', 'clear yellow', 'normal'].includes(v)) {
      return NORMAL_RESULT;
    }
    return HIGH_RESULT;
  }

  if (k === 'clarity' || k.includes('appear') || k.includes('aspect')) {
    if (['clear', 'normal', 'transparent'].includes(v)) {
      return NORMAL_RESULT;
    }
    return HIGH_RESULT;
  }

  if (k.includes('sp.gr') || k.includes('specific') || k.includes('gravity')) {
    const spLow = typeof customRanges?.spGravity?.low === 'number' ? customRanges.spGravity.low : 1.005;
    const spHigh = typeof customRanges?.spGravity?.high === 'number' ? customRanges.spGravity.high : 1.030;
    return evaluateNumericBounds(normalizedVal, spLow, spHigh);
  }

  if (k === 'ph' || k.includes('reaction')) {
    const phLow = typeof customRanges?.reactionPh?.low === 'number' ? customRanges.reactionPh.low : 4.5;
    const phHigh = typeof customRanges?.reactionPh?.high === 'number' ? customRanges.reactionPh.high : 8.0;
    return evaluateNumericBounds(normalizedVal, phLow, phHigh);
  }

  if (k.includes('vol')) {
    return NORMAL_RESULT;
  }

  if (k.includes('odor')) {
    if (['normal', 'aromatic', 'characteristic', 'faint', 'none', 'nil'].includes(v)) {
      return NORMAL_RESULT;
    }
    return HIGH_RESULT;
  }

  // --- Chemical Examination ---
  if (
    section === 'chemical' ||
    k.includes('protein') ||
    k.includes('albumin') ||
    k.includes('glucose') ||
    k.includes('sugar') ||
    k.includes('ketone') ||
    k.includes('bilirubin') ||
    k.includes('urob') ||
    k.includes('nitrite') ||
    k.includes('blood') ||
    k.includes('leuk')
  ) {
    if (isNegativeOrEmpty(v)) return NORMAL_RESULT;
    if (k.includes('urob')) {
      // Urobilinogen normal up to 1.0 mg/dL or "Normal"
      if (v.includes('normal') || v.includes('neg') || v.includes('nil')) return NORMAL_RESULT;
      const numMatch = v.match(/^-?\d+(?:\.\d+)?/);
      if (numMatch && !v.includes('+')) {
        return parseFloat(numMatch[0]) > 1.0 ? HIGH_RESULT : NORMAL_RESULT;
      }
      return HIGH_RESULT;
    }
    if (v.includes('neg') || v.includes('nil') || v.includes('normal') || v.includes('none') || v.includes('not seen') || v.includes('absent')) {
      return NORMAL_RESULT;
    }
    return HIGH_RESULT;
  }

  // --- Microscopic Examination ---
  if (k.includes('pus') || k.includes('wbc')) {
    const base = stripHpfSuffix(v);
    if (isNegativeOrEmpty(base)) return NORMAL_RESULT;
    const nums = normalizedVal.match(/\d+(?:\.\d+)?/g);
    const pusLimit = typeof customRanges?.pusCells?.maxCount === 'number' ? customRanges.pusCells.maxCount : 5;
    if (nums && nums.length > 0) {
      const maxVal = Math.max(...nums.map(Number));
      return maxVal > pusLimit ? HIGH_RESULT : NORMAL_RESULT;
    }
    if (!/\+|many|numerous|full|packed|moderate/i.test(base) && /rare|occasional/i.test(base)) {
      return NORMAL_RESULT;
    }
    return HIGH_RESULT;
  }

  if (k.includes('rbc')) {
    const base = stripHpfSuffix(v);
    if (isNegativeOrEmpty(base)) return NORMAL_RESULT;
    const nums = normalizedVal.match(/\d+(?:\.\d+)?/g);
    const rbcLimit = typeof customRanges?.rbcs?.maxCount === 'number' ? customRanges.rbcs.maxCount : 2;
    if (nums && nums.length > 0) {
      const maxVal = Math.max(...nums.map(Number));
      return maxVal > rbcLimit ? HIGH_RESULT : NORMAL_RESULT;
    }
    if (!/\+|many|numerous|full|packed|moderate/i.test(base) && /rare|occasional/i.test(base)) {
      return NORMAL_RESULT;
    }
    return HIGH_RESULT;
  }

  if (k.includes('epith')) {
    const base = stripHpfSuffix(v);
    if (isNegativeOrEmpty(base) || ['few', 'rare', 'occasional'].includes(base)) {
      return NORMAL_RESULT;
    }
    const nums = normalizedVal.match(/\d+(?:\.\d+)?/g);
    if (nums && nums.length > 0 && !/moderate|many|numerous|plenty|full|\+/i.test(base)) {
      const maxVal = Math.max(...nums.map(Number));
      return maxVal > 5 ? HIGH_RESULT : NORMAL_RESULT;
    }
    if (/moderate|many|numerous|plenty|full|\+/i.test(base)) {
      return HIGH_RESULT;
    }
    return NORMAL_RESULT;
  }

  if (k.includes('bacter')) {
    if (isNegativeOrEmpty(v) || v === 'rare') return NORMAL_RESULT;
    return HIGH_RESULT;
  }

  if (k.includes('crystal')) {
    if (isNegativeOrEmpty(v)) return NORMAL_RESULT;
    const items = normalizedVal.split(',').map((s) => s.trim()).filter(Boolean);
    if (items.length === 0) return NORMAL_RESULT;
    return items.some((item) => evaluateSingleCrystalItem(item).isAbnormal)
      ? HIGH_RESULT
      : NORMAL_RESULT;
  }

  if (k.includes('cast') || k.includes('yeast') || k.includes('trichomonas')) {
    if (isNegativeOrEmpty(v)) return NORMAL_RESULT;
    return HIGH_RESULT;
  }

  if (k.includes('mucus')) {
    if (isNegativeOrEmpty(v) || ['few', 'rare', 'occasional'].includes(v)) return NORMAL_RESULT;
    return HIGH_RESULT;
  }

  if (k.includes('other')) {
    if (isNegativeOrEmpty(v)) return NORMAL_RESULT;
    if (/trichomonas|parasite|ova|schistosoma|fung|candida|hyphae/i.test(v)) {
      return HIGH_RESULT;
    }
    return NORMAL_RESULT;
  }

  return NORMAL_RESULT;
}

/**
 * Convenience helper for "Key: Value" pipe-delimited G.U.E entries used in PrintBody.
 */
export function evaluateGueEntry(
  entry: string,
  section?: GueSection,
  overrideMap?: GueFieldFlagMap | null,
  customRanges?: GueCustomRangesMap | null
): GueEvaluationResult {
  const colonIdx = entry.indexOf(':');
  if (colonIdx < 0) return NORMAL_RESULT;
  const k = entry.substring(0, colonIdx).trim();
  const v = entry.substring(colonIdx + 1).trim();
  return evaluateGueParameter(k, v, section, overrideMap, customRanges);
}
