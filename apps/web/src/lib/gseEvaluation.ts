/**
 * Unified General Stool Examination (G.S.E) clinical evaluation engine.
 * Single source of truth shared between GseModal (Entry UI + Live Preview + isAbnormal save)
 * and PrintBody (A4/A5 Print, PDF, and WhatsApp report rendering).
 *
 * Resolves prior divergence where abnormal stool colors (Black / Tar-like, Reddish Brown, Clay / Pale),
 * Hard consistency, and +++/++++/Full Field digestive findings highlighted on screen but printed black.
 */

export type GseFieldFlagOverride = 'AUTO' | 'ABNORMAL' | 'NORMAL';
export type GseFieldFlagMap = Record<string, 'ABNORMAL' | 'NORMAL'>;

export interface GseEvaluationResult {
  isAbnormal: boolean;
  color: string; // '#dc2626' for abnormal, '' for normal
}

const GSE_NORMAL: GseEvaluationResult = { isAbnormal: false, color: '' };
const GSE_ABNORMAL: GseEvaluationResult = { isAbnormal: true, color: '#dc2626' };

function normalizeDigits(input: string): string {
  return String(input || '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

function isNegOrNil(v: string): boolean {
  const clean = v.trim().toLowerCase();
  return (
    !clean ||
    clean === '-' ||
    clean === 'nil' ||
    clean === 'none' ||
    clean === 'negative' ||
    clean === 'neg' ||
    clean === 'normal' ||
    clean === 'not seen' ||
    clean === 'not detected' ||
    clean === 'not requested' ||
    clean === 'absent' ||
    clean === 'pending' ||
    clean.startsWith('nil (') ||
    clean.startsWith('no bacterial')
  );
}

/**
 * Canonicalizes any G.S.E parameter key (modal property or print label) into a stable flag key.
 */
export function canonicalizeGseFlagKey(rawKey: string): string {
  const k = String(rawKey || '').trim().toLowerCase();
  if (k === 'color' || k.includes('color')) return 'color';
  if (k.includes('consist')) return 'consistency';
  if (k === 'ph' || k.includes('stool ph')) return 'ph';
  if (k.includes('fobt') || k.includes('occult')) return 'fobt';
  if (k.includes('reduc')) return 'reducingSubstances';
  if (k.includes('sensit')) return 'sensitivity';
  if (k.includes('pus') || k.includes('wbc')) return 'pusCells';
  if (k.includes('rbc')) return 'rbcs';
  if (k.includes('muscle')) return 'muscleFibers';
  if (k.includes('starch')) return 'starchGranules';
  if (k.includes('fat')) return 'fatGlobules';
  if (k.includes('veget')) return 'vegetableCells';
  if (k.includes('yeast') || k.includes('monilia')) return 'yeastMonilia';
  if (k.includes('parasit') || k.includes('ova') || k.includes('helminth')) return 'parasites';
  if (k.includes('mucus')) return 'mucus';
  if (k.includes('blood')) return 'blood';
  return k;
}

/**
 * Parses an optional hidden "FLAGS: {...}" line from a serialized G.S.E string.
 */
export function parseGseFlagOverrides(rawVal?: string | null): GseFieldFlagMap {
  if (!rawVal || typeof rawVal !== 'string') return {};
  const result: GseFieldFlagMap = {};
  const lines = rawVal.split(/\r?\n/);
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
              result[canonicalizeGseFlagKey(k)] = upper;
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
 * Serializes active non-AUTO G.S.E field flag overrides into a clean metadata line ("FLAGS: {...}"), or empty string.
 */
export function serializeGseFlagOverrides(flags?: GseFieldFlagMap | null): string {
  if (!flags || typeof flags !== 'object') return '';
  const cleaned: GseFieldFlagMap = {};
  for (const [k, v] of Object.entries(flags)) {
    if (v === 'ABNORMAL' || v === 'NORMAL') {
      cleaned[canonicalizeGseFlagKey(k)] = v;
    }
  }
  return Object.keys(cleaned).length > 0 ? `FLAGS: ${JSON.stringify(cleaned)}` : '';
}

function parseMaxCount(raw: string): number | null {
  const clean = normalizeDigits(raw);
  const nums = clean.match(/\d+(?:\.\d+)?/g);
  if (!nums || nums.length === 0) return null;
  return Math.max(...nums.map(Number));
}

/**
 * Single Source of Truth evaluator for any G.S.E field.
 */
export function evaluateGseParameter(
  rawKey: string,
  rawValue: string | null | undefined,
  override?: GseFieldFlagOverride | GseFieldFlagMap | null
): GseEvaluationResult {
  const canon = canonicalizeGseFlagKey(rawKey);
  const normalizedVal = normalizeDigits(String(rawValue || '')).trim();
  const v = normalizedVal.toLowerCase();

  if (!v || v === '-' || v === 'pending' || v === 'not requested') return GSE_NORMAL;

  const resolvedOverride: GseFieldFlagOverride =
    typeof override === 'string'
      ? override
      : override && typeof override === 'object'
        ? override[canon] || 'AUTO'
        : 'AUTO';
  if (resolvedOverride === 'ABNORMAL') return GSE_ABNORMAL;
  if (resolvedOverride === 'NORMAL') return GSE_NORMAL;

  // 1. Stool Color
  if (canon === 'color') {
    if (
      v.includes('red') ||
      v.includes('blood') ||
      v.includes('black') ||
      v.includes('tar') ||
      v.includes('melena') ||
      v.includes('clay') ||
      v.includes('pale') ||
      v.includes('white') ||
      v.includes('mucoid')
    ) {
      return GSE_ABNORMAL;
    }
    return GSE_NORMAL;
  }

  // 2. Consistency
  if (canon === 'consistency') {
    if (
      v.includes('loose') ||
      v.includes('watery') ||
      v.includes('diarrh') ||
      v.includes('mucoid') ||
      v === 'hard' ||
      v.includes('hard /') ||
      v.includes('bloody')
    ) {
      return GSE_ABNORMAL;
    }
    return GSE_NORMAL;
  }

  // 3. Stool pH (Normal 5.5 - 7.5)
  if (canon === 'ph') {
    const num = parseFloat(v.replace(/^[<>=\s]+/, ''));
    if (Number.isFinite(num)) {
      return num < 5.5 || num > 7.5 ? GSE_ABNORMAL : GSE_NORMAL;
    }
    return GSE_NORMAL;
  }

  // 4. FOBT / Occult Blood
  if (canon === 'fobt') {
    if (isNegOrNil(v)) return GSE_NORMAL;
    return /pos|\+|react|trace/i.test(v) ? GSE_ABNORMAL : GSE_NORMAL;
  }

  // 5. Reducing Substances
  if (canon === 'reducingSubstances') {
    return isNegOrNil(v) ? GSE_NORMAL : GSE_ABNORMAL;
  }

  // 6. Sensitivity / Culture
  if (canon === 'sensitivity') {
    return isNegOrNil(v) ? GSE_NORMAL : GSE_ABNORMAL;
  }

  // 7. Pus Cells (> 5 /HPF or qualitative severe)
  if (canon === 'pusCells') {
    const base = v.replace(/\s*(?:\/\s*hpf|per\s+hpf|hpf)\b/gi, '').trim();
    if (isNegOrNil(base)) return GSE_NORMAL;
    const maxNum = parseMaxCount(base);
    if (maxNum !== null) return maxNum > 5 ? GSE_ABNORMAL : GSE_NORMAL;
    return /numerous|many|full|packed|\+{2,}/i.test(base) ? GSE_ABNORMAL : GSE_NORMAL;
  }

  // 8. RBCs (> 2 /HPF or qualitative severe)
  if (canon === 'rbcs') {
    const base = v.replace(/\s*(?:\/\s*hpf|per\s+hpf|hpf)\b/gi, '').trim();
    if (isNegOrNil(base)) return GSE_NORMAL;
    const maxNum = parseMaxCount(base);
    if (maxNum !== null) return maxNum > 2 ? GSE_ABNORMAL : GSE_NORMAL;
    return /numerous|many|full|packed|\+{2,}/i.test(base) ? GSE_ABNORMAL : GSE_NORMAL;
  }

  // 9. Digestive Elements (Muscle Fibers, Starch, Fat Globules, Vegetable Cells): +++/++++/Many/Full Field = abnormal
  if (
    canon === 'muscleFibers' ||
    canon === 'starchGranules' ||
    canon === 'fatGlobules' ||
    canon === 'vegetableCells'
  ) {
    if (isNegOrNil(v)) return GSE_NORMAL;
    return /^\+{3,}|full\s*field|abundant|excess|many|numerous/i.test(v)
      ? GSE_ABNORMAL
      : GSE_NORMAL;
  }

  // 10. Yeast / Monilia, Mucus, Blood, Parasitology
  if (canon === 'yeastMonilia' || canon === 'mucus' || canon === 'blood' || canon === 'parasites') {
    return isNegOrNil(v) ? GSE_NORMAL : GSE_ABNORMAL;
  }

  return GSE_NORMAL;
}

/**
 * Convenience helper for "Key: Value" pipe-delimited G.S.E entries used in PrintBody.
 */
export function evaluateGseEntry(
  entry: string,
  overrideMap?: GseFieldFlagMap | null
): GseEvaluationResult {
  const colonIdx = entry.indexOf(':');
  if (colonIdx < 0) return GSE_NORMAL;
  const k = entry.substring(0, colonIdx).trim();
  const v = entry.substring(colonIdx + 1).trim();
  return evaluateGseParameter(k, v, overrideMap);
}
