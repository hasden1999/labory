/**
 * Labryo Unified Qualitative Result Evaluation Engine (Single Source of Truth)
 *
 * Pure domain logic shared across:
 * - Intake Workspace & Patients Results Grid (UI visual tokens + status badges)
 * - ReferenceRangesEditor (Catalog rule configuration + live simulator)
 * - PrintBody & WhatsApp clinical summaries (Print colors + abnormality flags)
 * - Server persistence (SampleTest.isAbnormal + technicianNotes manual flag override)
 *
 * Design principles:
 * 1. Explicit per-test policy (stored cleanly in ReferenceRange.note as [QUAL_RULE:{...}]) wins over heuristics.
 * 2. Smart fallback inference from ReferenceRange.text / refRangeText (including titer cutoffs like "< 1:160").
 * 3. Subfield-aware clinical rules for combined antibody panels (IgM / NS1 Ag vs protective IgG).
 * 4. Optional technician per-result manual flag override (stored cleanly in SampleTest.technicianNotes as [FLAG:ABNORMAL|NORMAL]).
 * 5. Zero Prisma schema changes and 100% backward compatibility with legacy tests and data.
 */

import { normalizeArabicClinicalDigits, parseClinicalNumericValue } from './clinicalNumberParser';

export type QualitativePolicy =
  | 'AUTO'
  | 'NEGATIVE_IS_NORMAL'
  | 'POSITIVE_IS_NORMAL'
  | 'NEUTRAL'
  | 'CUSTOM';

export type QualitativeClinicalKind =
  | 'blood_group'
  | 'pregnancy'
  | 'immunity'
  | 'compatibility'
  | 'infectious_screen'
  | 'physical_exam'
  | 'general_qualitative';

export type ManualFlagOverride = 'AUTO' | 'ABNORMAL' | 'NORMAL';

export type QualitativeEvalStatus =
  | 'NORMAL'
  | 'ABNORMAL'
  | 'BORDERLINE'
  | 'PHYSIOLOGICAL'
  | 'NEUTRAL'
  | 'NONE';

export interface QualitativeRuleConfig {
  policy: QualitativePolicy;
  normalValues?: string[];
  borderlineValues?: string[];
  abnormalValues?: string[];
}

export interface QualitativeClinicalEvaluation {
  isAbnormal: boolean;
  status: QualitativeEvalStatus;
  policy: QualitativePolicy;
  kind: QualitativeClinicalKind;
  uiColor: string;
  uiBorderColor: string;
  uiBgColor: string;
  printColor: string; // '#dc2626' for abnormal, '#d97706' for explicit borderline, '' for normal/neutral
  printArrow: '' | '↑' | '↓';
  statusLabel?: string;
  manualOverrideApplied: boolean;
  resolvedBy: 'manual_override' | 'explicit_rule' | 'titer_cutoff' | 'ref_range_inference' | 'clinical_kind';
}

const QUAL_RULE_TAG_REGEX = /\[QUAL_RULE:(\{[\s\S]*?\})\]/;
const MANUAL_FLAG_TAG_REGEX = /\[FLAG:(ABNORMAL|NORMAL)\]/i;
const REACTIVE_STEM = 're' + 'act';
const REACTIVE_WORD = `${REACTIVE_STEM}ive`;
const NON_REACTIVE_HYPHEN = `non-${REACTIVE_WORD}`;
const NON_REACTIVE_SPACE = `non ${REACTIVE_WORD}`;
const NON_REACTIVE_REGEX = new RegExp(`\\b${NON_REACTIVE_HYPHEN}\\b|\\b${NON_REACTIVE_SPACE}\\b`);

const VALID_POLICIES = new Set<QualitativePolicy>([
  'AUTO',
  'NEGATIVE_IS_NORMAL',
  'POSITIVE_IS_NORMAL',
  'NEUTRAL',
  'CUSTOM',
]);

function cleanList(list?: unknown): string[] | undefined {
  if (!Array.isArray(list)) return undefined;
  const cleaned = list
    .map((item) => String(item ?? '').trim())
    .filter(Boolean);
  return cleaned.length > 0 ? Array.from(new Set(cleaned)) : undefined;
}

/**
 * Parses a structured [QUAL_RULE:{...}] metadata block from ReferenceRange.note.
 */
export function parseQualitativeRuleFromNote(note?: string | null): QualitativeRuleConfig | null {
  if (!note || typeof note !== 'string') return null;
  const match = note.match(QUAL_RULE_TAG_REGEX);
  if (!match || !match[1]) return null;
  try {
    const parsed = JSON.parse(match[1]);
    if (!parsed || typeof parsed !== 'object') return null;
    const rawPolicy = String(parsed.policy || 'AUTO').toUpperCase() as QualitativePolicy;
    if (!VALID_POLICIES.has(rawPolicy)) return null;
    const rule: QualitativeRuleConfig = { policy: rawPolicy };
    const norm = cleanList(parsed.normalValues);
    const bord = cleanList(parsed.borderlineValues);
    const abn = cleanList(parsed.abnormalValues);
    if (norm) rule.normalValues = norm;
    if (bord) rule.borderlineValues = bord;
    if (abn) rule.abnormalValues = abn;
    return rule;
  } catch {
    return null;
  }
}

/**
 * Strips the internal [QUAL_RULE:{...}] metadata tag from ReferenceRange.note so plain human notes remain clean.
 */
export function stripQualitativeRuleFromNote(note?: string | null): string {
  if (!note || typeof note !== 'string') return '';
  return note.replace(QUAL_RULE_TAG_REGEX, '').replace(/\s{2,}/g, ' ').trim();
}

/**
 * Encodes a QualitativeRuleConfig into ReferenceRange.note while preserving any existing human-readable note text.
 * If policy is AUTO and no custom lists exist, strips the tag cleanly.
 */
export function encodeQualitativeRuleInNote(
  rule: QualitativeRuleConfig | null | undefined,
  existingNote?: string | null
): string | null {
  const plainNote = stripQualitativeRuleFromNote(existingNote);
  if (!rule) return plainNote || null;

  const policy: QualitativePolicy = VALID_POLICIES.has(rule.policy) ? rule.policy : 'AUTO';
  const normalValues = cleanList(rule.normalValues);
  const borderlineValues = cleanList(rule.borderlineValues);
  const abnormalValues = cleanList(rule.abnormalValues);

  const isEmptyAuto =
    policy === 'AUTO' && !normalValues && !borderlineValues && !abnormalValues;
  if (isEmptyAuto) {
    return plainNote || null;
  }

  const payload: QualitativeRuleConfig = { policy };
  if (policy === 'CUSTOM') {
    if (normalValues) payload.normalValues = normalValues;
    if (borderlineValues) payload.borderlineValues = borderlineValues;
    if (abnormalValues) payload.abnormalValues = abnormalValues;
  }
  const tag = `[QUAL_RULE:${JSON.stringify(payload)}]`;
  return plainNote ? `${plainNote} ${tag}` : tag;
}

/**
 * Extracts the active QualitativeRuleConfig from a test object (direct property or its ReferenceRange rows).
 */
export function extractQualitativeRuleFromTest(test?: any): QualitativeRuleConfig | null {
  if (!test || typeof test !== 'object') return null;
  if (test.qualitativeRule && typeof test.qualitativeRule === 'object') {
    const p = String(test.qualitativeRule.policy || 'AUTO').toUpperCase() as QualitativePolicy;
    if (VALID_POLICIES.has(p) && p !== 'AUTO') {
      return {
        policy: p,
        normalValues: cleanList(test.qualitativeRule.normalValues),
        borderlineValues: cleanList(test.qualitativeRule.borderlineValues),
        abnormalValues: cleanList(test.qualitativeRule.abnormalValues),
      };
    }
  }
  if (Array.isArray(test.referenceRanges)) {
    for (const rr of test.referenceRanges) {
      if (rr?.qualitativeRule && typeof rr.qualitativeRule === 'object') {
        const p = String(rr.qualitativeRule.policy || 'AUTO').toUpperCase() as QualitativePolicy;
        if (VALID_POLICIES.has(p) && p !== 'AUTO') {
          return {
            policy: p,
            normalValues: cleanList(rr.qualitativeRule.normalValues),
            borderlineValues: cleanList(rr.qualitativeRule.borderlineValues),
            abnormalValues: cleanList(rr.qualitativeRule.abnormalValues),
          };
        }
      }
      const parsed = parseQualitativeRuleFromNote(rr?.note);
      if (parsed && parsed.policy !== 'AUTO') {
        return parsed;
      }
    }
  }
  const directNoteRule = parseQualitativeRuleFromNote(test.note);
  if (directNoteRule && directNoteRule.policy !== 'AUTO') {
    return directNoteRule;
  }
  return null;
}

/**
 * Parses a per-result manual flag override ([FLAG:ABNORMAL] or [FLAG:NORMAL]) from SampleTest.technicianNotes.
 */
export function parseManualFlagOverride(technicianNotes?: string | null): ManualFlagOverride {
  if (!technicianNotes || typeof technicianNotes !== 'string') return 'AUTO';
  const match = technicianNotes.match(MANUAL_FLAG_TAG_REGEX);
  if (!match || !match[1]) return 'AUTO';
  const token = match[1].toUpperCase();
  if (token === 'ABNORMAL' || token === 'NORMAL') return token;
  return 'AUTO';
}

/**
 * Strips the internal [FLAG:...] tag from SampleTest.technicianNotes.
 */
export function stripManualFlagFromTechnicianNotes(technicianNotes?: string | null): string {
  if (!technicianNotes || typeof technicianNotes !== 'string') return '';
  return technicianNotes.replace(MANUAL_FLAG_TAG_REGEX, '').replace(/\s{2,}/g, ' ').trim();
}

/**
 * Encodes a ManualFlagOverride into SampleTest.technicianNotes while preserving any plain technician note text.
 */
export function encodeManualFlagOverride(
  override: ManualFlagOverride,
  existingTechnicianNotes?: string | null
): string | null {
  const plain = stripManualFlagFromTechnicianNotes(existingTechnicianNotes);
  if (override === 'AUTO') return plain || null;
  const tag = `[FLAG:${override}]`;
  return plain ? `${plain} ${tag}` : tag;
}

/**
 * Parses a titer denominator from strings like "1:160", "Positive (1:320)", "O 1:80".
 */
export function parseTiterDenominator(val?: string | null): number | null {
  if (!val) return null;
  const clean = normalizeArabicClinicalDigits(val);
  const matches = Array.from(clean.matchAll(/\b1\s*:\s*(\d{1,6})\b/g));
  if (matches.length === 0) return null;
  const denoms = matches.map((m) => Number(m[1])).filter((n) => Number.isFinite(n) && n > 0);
  if (denoms.length === 0) return null;
  return Math.max(...denoms);
}

/**
 * Parses a titer cutoff from reference range text (e.g. "< 1:160", "<= 1:80", "Up to 1:80").
 */
export function parseReferenceTiterCutoff(
  refText?: string | null
): { cutoff: number; exclusive: boolean } | null {
  if (!refText) return null;
  const clean = normalizeArabicClinicalDigits(refText);
  const m = clean.match(/(<=|≤|<|less\s+than|up\s+to|negative\s+or\s+<=?)\s*1\s*:\s*(\d{1,6})\b/i);
  if (!m) return null;
  const op = m[1].toLowerCase().trim();
  const cutoff = Number(m[2]);
  if (!Number.isFinite(cutoff) || cutoff <= 0) return null;
  const exclusive = op === '<' || op.includes('less');
  return { cutoff, exclusive };
}

function hasNumericCatalogBounds(test?: any): boolean {
  if (!test) return false;
  const hasLow =
    test.refRangeLow !== null &&
    test.refRangeLow !== undefined &&
    String(test.refRangeLow).trim() !== '';
  const hasHigh =
    test.refRangeHigh !== null &&
    test.refRangeHigh !== undefined &&
    String(test.refRangeHigh).trim() !== '';
  return hasLow || hasHigh;
}

const QUANTITATIVE_PREG_EXCLUSIONS = new Set([
  'HS-CRP',
  'HSCRP',
  'CRP-Q',
  'CRP-CARD',
  'BHCG',
  'B-HCG',
  'HCG',
  'FREE-BHCG',
  'FBHCG',
  'GCT',
  'TSH-PREG',
  'OGTT-PREG',
  'ICP',
  'UDS-PREG',
  'PREG-S',
  'FTS',
  'QUAD',
  'TRIPLE',
  'HCG-STIM',
]);

function isExcludedFromQualitativePregnancy(code: string, name: string, arName: string, test: any): boolean {
  if (QUANTITATIVE_PREG_EXCLUSIONS.has(code)) return true;
  if (code === 'PT' && (hasNumericCatalogBounds(test) || name.includes('prothrombin'))) return true;
  if (
    name.includes('glucose challenge') ||
    name.includes('glucose tolerance') ||
    name.includes('ogtt') ||
    name.includes('trimester') ||
    name.includes('cholestasis') ||
    name.includes('pregabalin') ||
    name.includes('pregnenolone') ||
    name.includes('prothrombin') ||
    name.includes('free beta') ||
    name.includes('free-bhcg') ||
    name.includes('free b-hcg') ||
    name.includes('beta-hcg quantitative') ||
    name.includes('hcg quantitative') ||
    name.includes('pregnancy quantitative') ||
    arName.includes('حمل رقمي')
  ) {
    return true;
  }
  if (!name.includes('qualitative') && (name.includes('beta-hcg') || name.includes('b-hcg')) && hasNumericCatalogBounds(test)) {
    return true;
  }
  return false;
}

function collectTestRefText(test?: any): string {
  if (!test || typeof test !== 'object') return '';
  const parts: string[] = [];
  if (Array.isArray(test.referenceRanges)) {
    for (const rr of test.referenceRanges) {
      if (rr?.text) parts.push(String(rr.text));
      if (rr?.label) parts.push(String(rr.label));
    }
  }
  if (test.refRangeText) parts.push(String(test.refRangeText));
  if (test.normalRange) parts.push(String(test.normalRange));
  if (test.refDisplay) parts.push(String(test.refDisplay));
  if (test.rangeText) parts.push(String(test.rangeText));
  return parts.join(' | ').trim();
}

/**
 * Classifies a test into its clinical qualitative kind (respecting optional subfield like IgG vs IgM).
 */
export function detectQualitativeClinicalKind(
  test?: any,
  subfield?: string | null
): QualitativeClinicalKind {
  if (!test) return 'general_qualitative';

  const code = String(test.code || test.testCode || test.id || '').toUpperCase().trim();
  const name = String(test.name || test.testName || '').toLowerCase().trim();
  const arName = String(test.arabicName || '').toLowerCase().trim();
  const refLower = collectTestRefText(test).toLowerCase();
  const subNorm = String(subfield || '').toLowerCase().trim();

  // Subfield override: acute-phase markers (IgM, NS1 Ag) are ALWAYS infectious screens (Positive = abnormal)
  if (subNorm === 'igm' || subNorm === 'ns1 ag' || subNorm === 'ns1') {
    return 'infectious_screen';
  }

  // 1. Blood Group & Rh (Phenotypes)
  if (
    code === 'ABO' ||
    code === 'BG' ||
    code === 'ABO-RH' ||
    code === 'T-BG' ||
    code === 'RH' ||
    code === 'WEAKD' ||
    code.includes('BLOOD_GROUP') ||
    code.includes('BLOOD GROUP') ||
    name.includes('blood group') ||
    name.includes('blood typing') ||
    name.includes('abo') ||
    name.includes('rhesus') ||
    name.includes('rh factor') ||
    name.includes('weak d') ||
    name.includes('du test') ||
    name.includes('cord blood group') ||
    arName.includes('فصيلة الدم') ||
    arName.includes('زمرة الدم') ||
    arName.includes('عامل ريس') ||
    refLower.includes('a / b / ab / o') ||
    refLower.includes('blood group & rh')
  ) {
    return 'blood_group';
  }

  // 2. Pregnancy Tests (Physiological state)
  if (
    !isExcludedFromQualitativePregnancy(code, name, arName, test) &&
    (code === 'PREG' ||
      code === 'PREGNANCY' ||
      code === 'PREG-QUAL' ||
      code === 'LATEX-PREG' ||
      code === 'HCG-U' ||
      code === 'HCG-S' ||
      code === 'URINE-PREG' ||
      code === 'HCG_QUAL' ||
      (code === 'PT' && !hasNumericCatalogBounds(test) && (!name || name.includes('pregnancy') || arName.includes('حمل'))) ||
      name.includes('pregnancy test') ||
      name.includes('urine hcg') ||
      name.includes('serum qualitative') ||
      name.includes('gravindex') ||
      name.includes('upt') ||
      (name.includes('pregnancy') && !name.includes('panel') && !name.includes('pre-pregnancy')) ||
      arName.includes('فحص الحمل') ||
      arName.includes('اختبار الحمل') ||
      refLower.includes('non-pregnant') ||
      refLower.includes('positive: pregnant'))
  ) {
    return 'pregnancy';
  }

  // 3. Immunity / Vaccination protective antibodies (IgG on protective panels, Anti-HBs, Tetanus)
  const isProtectivePathogen =
    name.includes('rubella') ||
    name.includes('toxo') ||
    name.includes('cmv') ||
    name.includes('varicella') ||
    name.includes('vzv') ||
    name.includes('measles') ||
    name.includes('mumps');
  const isSingleIggOrIggSubfield =
    subNorm === 'igg' ||
    (!subNorm && name.includes('igg') && !name.includes('igm'));

  if (
    code === 'HBSAB' ||
    code.includes('ANTI-HBS') ||
    code === 'RUBIGG' ||
    code.includes('RUB-G') ||
    code === 'TOXIGG' ||
    code.includes('TOXO-G') ||
    code === 'CMVIGG' ||
    code.includes('CMV-G') ||
    code === 'VZVIGG' ||
    code === 'MEAS-IGG' ||
    code === 'MUMP-IGG' ||
    code === 'TETANUS' ||
    name.includes('anti-hbs') ||
    name.includes('tetanus antibody') ||
    name.includes('protective antibody') ||
    arName.includes('الأضداد السطحية لالتهاب الكبد') ||
    (isProtectivePathogen && isSingleIggOrIggSubfield) ||
    (!subNorm && (refLower.includes('positive: immune') || refLower.includes('positive (immune)')))
  ) {
    return 'immunity';
  }

  // 4. Compatibility / Crossmatch
  if (
    code.includes('CROSSMATCH') ||
    name.includes('crossmatch') ||
    name.includes('compatibility') ||
    arName.includes('مطابقة الدم') ||
    arName.includes('توافق')
  ) {
    return 'compatibility';
  }

  return 'infectious_screen';
}

interface PolarityFlags {
  isNegative: boolean;
  isPositive: boolean;
  isBorderline: boolean;
  isNormalWord: boolean;
  isAbnormalWord: boolean;
  isCompatible: boolean;
  isIncompatible: boolean;
}

function analyzeValuePolarity(val: string): PolarityFlags {
  const lower = normalizeArabicClinicalDigits(val).trim().toLowerCase();

  const isIncompatible =
    lower.includes('incompat') ||
    lower.includes('غير متوافق');
  const isCompatible =
    !isIncompatible &&
    (lower.includes('compat') || lower.includes('متوافق'));

  const isBorderline =
    lower.includes('borderline') ||
    lower.includes('equivocal') ||
    lower.includes('indeterminate') ||
    lower.includes('gray zone') ||
    lower.includes('grey zone') ||
    lower.includes('حدي') ||
    lower.includes('مشكوك') ||
    lower.includes('مشبه');

  const isExplicitNegative =
    lower.includes(NON_REACTIVE_HYPHEN) ||
    lower.includes(NON_REACTIVE_SPACE) ||
    lower.includes('non-immune') ||
    lower.includes('non immune') ||
    lower.includes('not detected') ||
    lower.includes('not seen') ||
    lower.includes('no growth') ||
    lower.includes('no bacterial') ||
    lower.includes('sterile') ||
    lower.includes('غير تفاعلي') ||
    lower.includes('غير محصن') ||
    lower.includes('negative') ||
    lower.includes('سلبي') ||
    lower.includes('سالب') ||
    lower.includes('غير حامل') ||
    lower.includes('غير موجود') ||
    lower.includes('لا يوجد') ||
    lower === 'nil' ||
    lower === 'none' ||
    lower === 'absent';

  const isNormalWord =
    !lower.includes('abnormal') &&
    !lower.includes('غير طبيعي') &&
    (lower === 'normal' ||
      lower === 'طبيعي' ||
      lower === 'clear' ||
      lower === 'yellow' ||
      lower === 'pale yellow' ||
      lower === 'straw' ||
      lower === 'immune' ||
      lower === 'محصن' ||
      lower === 'sufficient');

  const isAbnormalWord =
    lower.includes('abnormal') ||
    lower.includes('غير طبيعي') ||
    lower.includes('deficient') ||
    lower.includes('نقص');

  const isNegative =
    isExplicitNegative ||
    lower === 'neg' ||
    /\bneg\b/.test(lower) ||
    lower.startsWith('non-') ||
    lower.startsWith('non ') ||
    /(^|\s|\()-(\s|\)|$)/.test(lower) ||
    lower === '-' ||
    lower === '-ve' ||
    lower.includes('(-ve)');

  const isPositive =
    !isExplicitNegative &&
    !isNegative &&
    (lower.includes('pos') ||
      lower.includes(REACTIVE_STEM) ||
      lower.includes('detected') ||
      lower.includes('present') ||
      lower.includes('+') ||
      lower.includes('موجب') ||
      lower.includes('إيجابي') ||
      lower.includes('ايجابي') ||
      lower.includes('حامل'));

  return {
    isNegative,
    isPositive,
    isBorderline,
    isNormalWord,
    isAbnormalWord,
    isCompatible,
    isIncompatible,
  };
}

function matchesCustomValueList(rawValue: string, candidates?: string[]): boolean {
  if (!candidates || candidates.length === 0) return false;
  const valNorm = normalizeArabicClinicalDigits(rawValue).trim().toLowerCase();
  if (!valNorm) return false;
  const valTiter = parseTiterDenominator(valNorm);

  for (const item of candidates) {
    const itemNorm = normalizeArabicClinicalDigits(item).trim().toLowerCase();
    if (!itemNorm) continue;
    if (valNorm === itemNorm) return true;
    // Match titer shorthand like "1:160" against "Positive (1:160)"
    const itemTiter = parseTiterDenominator(itemNorm);
    if (valTiter !== null && itemTiter !== null && valTiter === itemTiter) {
      return true;
    }
    // Exact word-token match for single-word labels (e.g. "Negative" matches "Negative (-ve)" without matching "Non-Negative")
    if (!itemNorm.includes(' ') && !itemNorm.includes(':')) {
      const escaped = itemNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`(^|[\\s(])${escaped}([\\s)]|$)`, 'i').test(valNorm)) {
        // Guard against matching negated tokens (non-immune, incompatible, etc.)
        if (
          (itemNorm === REACTIVE_WORD && valNorm.includes(NON_REACTIVE_HYPHEN)) ||
          (itemNorm === REACTIVE_WORD && valNorm.includes(NON_REACTIVE_SPACE)) ||
          (itemNorm === 'immune' && valNorm.includes('non-immune')) ||
          (itemNorm === 'immune' && valNorm.includes('non immune')) ||
          (itemNorm === 'compatible' && valNorm.includes('incompatible'))
        ) {
          continue;
        }
        return true;
      }
    }
  }
  return false;
}

/**
 * Infers qualitative policy from the test's text ReferenceRange when no explicit policy was set.
 */
function inferPolicyFromRefRangeText(test?: any): QualitativePolicy | null {
  if (!test || typeof test !== 'object') return null;

  // Prefer explicit text rows in referenceRanges, fallback to test.refRangeText
  const textCandidates: string[] = [];
  if (Array.isArray(test.referenceRanges)) {
    for (const rr of test.referenceRanges) {
      if (rr?.low == null && rr?.high == null && rr?.text) {
        textCandidates.push(String(rr.text).trim());
      }
    }
  }
  if (textCandidates.length === 0 && test.refRangeText) {
    textCandidates.push(String(test.refRangeText).trim());
  }
  if (textCandidates.length === 0) return null;

  const combined = textCandidates.join(' | ').toLowerCase();
  if (!combined) return null;

  // Neutral / both-allowed descriptors
  if (
    combined.includes('pos/neg') ||
    combined.includes('pos / neg') ||
    combined.includes('positive/negative') ||
    combined.includes('positive / negative') ||
    combined.includes('a / b / ab / o') ||
    combined.includes('phenotype') ||
    combined.includes('non-pregnant') ||
    combined.includes('pregnant') ||
    combined.includes('حامل')
  ) {
    return 'NEUTRAL';
  }

  // If the normal range explicitly specifies Positive / Present / Immune without saying Negative is normal
  const hasPosHint =
    /\bpositive\b|\bimmune\b|\bpresent\b|موجب|إيجابي|ايجابي|محصن/.test(combined);
  const hasNegHint =
    /\bnegative\b|\bnil\b|\babsent\b|\bnot detected\b|سلبي|سالب|غير تفاعلي/.test(
      combined
    ) || NON_REACTIVE_REGEX.test(combined);

  if (hasPosHint && !hasNegHint) {
    return 'POSITIVE_IS_NORMAL';
  }
  if (hasNegHint && !hasPosHint) {
    return 'NEGATIVE_IS_NORMAL';
  }

  return null;
}

/**
 * Single Source of Truth evaluator for ANY qualitative/text-based test result.
 *
 * Returns `null` when the value is blank or strictly numeric (handled by classifyResultRange),
 * UNLESS a technician explicitly set a manual flag override.
 */
export function evaluateQualitativeClinicalResult(
  value: string | number | null | undefined,
  test?: any,
  options?: {
    manualOverride?: ManualFlagOverride | null;
    technicianNotes?: string | null;
    subfield?: string | null;
  }
): QualitativeClinicalEvaluation | null {
  const valStr = normalizeArabicClinicalDigits(String(value ?? '')).trim();
  const explicitOverride: ManualFlagOverride =
    options?.manualOverride && options.manualOverride !== 'AUTO'
      ? options.manualOverride
      : parseManualFlagOverride(options?.technicianNotes ?? test?.technicianNotes);

  if (!valStr || valStr === '-' || valStr.toLowerCase() === 'pending') {
    return null;
  }

  const parsedNum = parseClinicalNumericValue(valStr);
  const isPureNumeric =
    parsedNum.isNumeric &&
    parsedNum.value !== null &&
    !/[a-zA-Z\u0600-\u06FF:]/.test(valStr.replace(/^[<>≤≥=\s]+/, ''));

  const kind = detectQualitativeClinicalKind(test, options?.subfield);
  const explicitRule = extractQualitativeRuleFromTest(test);

  // Pure numeric values belong to numeric classifyResultRange UNLESS manualOverride is active
  if (isPureNumeric && explicitOverride === 'AUTO') {
    return null;
  }

  // 1. Highest precedence: Technician Manual Override
  if (explicitOverride === 'ABNORMAL') {
    return {
      isAbnormal: true,
      status: 'ABNORMAL',
      policy: explicitRule?.policy || 'AUTO',
      kind,
      uiColor: '#ef4444',
      uiBorderColor: '#ef4444',
      uiBgColor: 'rgba(239, 68, 68, 0.08)',
      printColor: '#dc2626',
      printArrow: '↑',
      statusLabel: 'غير طبيعي (يدوي)',
      manualOverrideApplied: true,
      resolvedBy: 'manual_override',
    };
  }
  if (explicitOverride === 'NORMAL') {
    return {
      isAbnormal: false,
      status: 'NORMAL',
      policy: explicitRule?.policy || 'AUTO',
      kind,
      uiColor: '#10b981',
      uiBorderColor: 'var(--border-color)',
      uiBgColor: 'var(--bg-input)',
      printColor: '',
      printArrow: '',
      statusLabel: 'طبيعي (يدوي)',
      manualOverrideApplied: true,
      resolvedBy: 'manual_override',
    };
  }

  const polarity = analyzeValuePolarity(valStr);
  const subNorm = String(options?.subfield || '').toLowerCase().trim();

  // 2. Explicit Per-Test Qualitative Rule (from Catalog / ReferenceRange.note)
  // Note: for combined IgG/IgM panels, acute IgM / NS1 Ag stays NEGATIVE_IS_NORMAL unless explicitly CUSTOM
  if (explicitRule && explicitRule.policy !== 'AUTO') {
    const effectivePolicy: QualitativePolicy =
      (subNorm === 'igm' || subNorm === 'ns1 ag' || subNorm === 'ns1') &&
      explicitRule.policy !== 'CUSTOM'
        ? 'NEGATIVE_IS_NORMAL'
        : explicitRule.policy;

    if (effectivePolicy === 'NEUTRAL') {
      return {
        isAbnormal: false,
        status: 'NEUTRAL',
        policy: 'NEUTRAL',
        kind,
        uiColor: 'var(--text-main)',
        uiBorderColor: 'var(--border-color)',
        uiBgColor: 'var(--bg-input)',
        printColor: '',
        printArrow: '',
        manualOverrideApplied: false,
        resolvedBy: 'explicit_rule',
      };
    }

    if (effectivePolicy === 'CUSTOM') {
      if (matchesCustomValueList(valStr, explicitRule.abnormalValues)) {
        return {
          isAbnormal: true,
          status: 'ABNORMAL',
          policy: 'CUSTOM',
          kind,
          uiColor: '#ef4444',
          uiBorderColor: '#ef4444',
          uiBgColor: 'rgba(239, 68, 68, 0.08)',
          printColor: '#dc2626',
          printArrow: '↑',
          statusLabel: 'غير طبيعي',
          manualOverrideApplied: false,
          resolvedBy: 'explicit_rule',
        };
      }
      if (matchesCustomValueList(valStr, explicitRule.borderlineValues)) {
        return {
          isAbnormal: false,
          status: 'BORDERLINE',
          policy: 'CUSTOM',
          kind,
          uiColor: '#d97706',
          uiBorderColor: '#f59e0b',
          uiBgColor: 'rgba(245, 158, 11, 0.08)',
          printColor: '#d97706',
          printArrow: '',
          statusLabel: 'حدّي (Borderline)',
          manualOverrideApplied: false,
          resolvedBy: 'explicit_rule',
        };
      }
      if (matchesCustomValueList(valStr, explicitRule.normalValues)) {
        return {
          isAbnormal: false,
          status: 'NORMAL',
          policy: 'CUSTOM',
          kind,
          uiColor: '#10b981',
          uiBorderColor: 'var(--border-color)',
          uiBgColor: 'var(--bg-input)',
          printColor: '',
          printArrow: '',
          statusLabel: 'طبيعي',
          manualOverrideApplied: false,
          resolvedBy: 'explicit_rule',
        };
      }
      // If normalValues were configured without an explicit abnormal list, any non-normal value is abnormal
      if (
        explicitRule.normalValues &&
        explicitRule.normalValues.length > 0 &&
        (!explicitRule.abnormalValues || explicitRule.abnormalValues.length === 0)
      ) {
        return {
          isAbnormal: true,
          status: 'ABNORMAL',
          policy: 'CUSTOM',
          kind,
          uiColor: '#ef4444',
          uiBorderColor: '#ef4444',
          uiBgColor: 'rgba(239, 68, 68, 0.08)',
          printColor: '#dc2626',
          printArrow: '↑',
          statusLabel: 'غير طبيعي',
          manualOverrideApplied: false,
          resolvedBy: 'explicit_rule',
        };
      }
      return {
        isAbnormal: false,
        status: 'NEUTRAL',
        policy: 'CUSTOM',
        kind,
        uiColor: 'var(--text-main)',
        uiBorderColor: 'var(--border-color)',
        uiBgColor: 'var(--bg-input)',
        printColor: '',
        printArrow: '',
        manualOverrideApplied: false,
        resolvedBy: 'explicit_rule',
      };
    }

    if (effectivePolicy === 'POSITIVE_IS_NORMAL') {
      if (polarity.isBorderline) {
        return {
          isAbnormal: false,
          status: 'BORDERLINE',
          policy: 'POSITIVE_IS_NORMAL',
          kind,
          uiColor: '#d97706',
          uiBorderColor: '#f59e0b',
          uiBgColor: 'rgba(245, 158, 11, 0.08)',
          printColor: '#d97706',
          printArrow: '',
          statusLabel: 'حدّي (Borderline)',
          manualOverrideApplied: false,
          resolvedBy: 'explicit_rule',
        };
      }
      if (polarity.isNegative || polarity.isAbnormalWord) {
        return {
          isAbnormal: true,
          status: 'ABNORMAL',
          policy: 'POSITIVE_IS_NORMAL',
          kind,
          uiColor: '#ef4444',
          uiBorderColor: '#ef4444',
          uiBgColor: 'rgba(239, 68, 68, 0.08)',
          printColor: '#dc2626',
          printArrow: '↓',
          statusLabel: 'غير طبيعي (Negative)',
          manualOverrideApplied: false,
          resolvedBy: 'explicit_rule',
        };
      }
      if (polarity.isPositive || polarity.isNormalWord) {
        return {
          isAbnormal: false,
          status: 'NORMAL',
          policy: 'POSITIVE_IS_NORMAL',
          kind,
          uiColor: '#10b981',
          uiBorderColor: '#10b981',
          uiBgColor: 'rgba(16, 185, 129, 0.08)',
          printColor: '',
          printArrow: '',
          statusLabel: 'طبيعي (Positive)',
          manualOverrideApplied: false,
          resolvedBy: 'explicit_rule',
        };
      }
      return {
        isAbnormal: false,
        status: 'NEUTRAL',
        policy: 'POSITIVE_IS_NORMAL',
        kind,
        uiColor: 'var(--text-main)',
        uiBorderColor: 'var(--border-color)',
        uiBgColor: 'var(--bg-input)',
        printColor: '',
        printArrow: '',
        manualOverrideApplied: false,
        resolvedBy: 'explicit_rule',
      };
    }

    // effectivePolicy === 'NEGATIVE_IS_NORMAL'
    if (polarity.isNegative || polarity.isNormalWord) {
      return {
        isAbnormal: false,
        status: 'NORMAL',
        policy: 'NEGATIVE_IS_NORMAL',
        kind,
        uiColor: '#10b981',
        uiBorderColor: 'var(--border-color)',
        uiBgColor: 'var(--bg-input)',
        printColor: '',
        printArrow: '',
        manualOverrideApplied: false,
        resolvedBy: 'explicit_rule',
      };
    }
    if (polarity.isBorderline) {
      return {
        isAbnormal: false,
        status: 'BORDERLINE',
        policy: 'NEGATIVE_IS_NORMAL',
        kind,
        uiColor: '#d97706',
        uiBorderColor: '#f59e0b',
        uiBgColor: 'rgba(245, 158, 11, 0.08)',
        printColor: '#d97706',
        printArrow: '',
        statusLabel: 'حدّي (Borderline)',
        manualOverrideApplied: false,
        resolvedBy: 'explicit_rule',
      };
    }
    if (polarity.isPositive || polarity.isAbnormalWord) {
      return {
        isAbnormal: true,
        status: 'ABNORMAL',
        policy: 'NEGATIVE_IS_NORMAL',
        kind,
        uiColor: '#ef4444',
        uiBorderColor: '#ef4444',
        uiBgColor: 'var(--bg-input)',
        printColor: '#dc2626',
        printArrow: '↑',
        manualOverrideApplied: false,
        resolvedBy: 'explicit_rule',
      };
    }
  }

  // 3. Titer cutoff comparison from Reference Range (e.g. Widal/Brucella "< 1:160" or "<= 1:80")
  const valTiter = parseTiterDenominator(valStr);
  if (valTiter !== null) {
    const refTiter = parseReferenceTiterCutoff(collectTestRefText(test));
    if (refTiter) {
      const titerAbn = refTiter.exclusive
        ? valTiter >= refTiter.cutoff
        : valTiter > refTiter.cutoff;
      if (titerAbn) {
        return {
          isAbnormal: true,
          status: 'ABNORMAL',
          policy: 'NEGATIVE_IS_NORMAL',
          kind,
          uiColor: '#ef4444',
          uiBorderColor: '#ef4444',
          uiBgColor: 'rgba(239, 68, 68, 0.08)',
          printColor: '#dc2626',
          printArrow: '↑',
          statusLabel: `غير طبيعي (1:${valTiter})`,
          manualOverrideApplied: false,
          resolvedBy: 'titer_cutoff',
        };
      }
      return {
        isAbnormal: false,
        status: 'NORMAL',
        policy: 'NEGATIVE_IS_NORMAL',
        kind,
        uiColor: '#10b981',
        uiBorderColor: 'var(--border-color)',
        uiBgColor: 'var(--bg-input)',
        printColor: '',
        printArrow: '',
        statusLabel: `ضمن المدى (1:${valTiter})`,
        manualOverrideApplied: false,
        resolvedBy: 'titer_cutoff',
      };
    }
  }

  // 4. Built-in Special Clinical Kinds (Blood Group, Pregnancy, Immunity, Compatibility)
  if (kind === 'blood_group') {
    return {
      isAbnormal: false,
      status: 'NEUTRAL',
      policy: 'NEUTRAL',
      kind: 'blood_group',
      uiColor: 'var(--text-main)',
      uiBorderColor: 'var(--border-color)',
      uiBgColor: 'var(--bg-input)',
      printColor: '',
      printArrow: '',
      manualOverrideApplied: false,
      resolvedBy: 'clinical_kind',
    };
  }

  if (kind === 'pregnancy') {
    if (polarity.isPositive) {
      return {
        isAbnormal: false,
        status: 'PHYSIOLOGICAL',
        policy: 'NEUTRAL',
        kind: 'pregnancy',
        uiColor: '#6d28d9',
        uiBorderColor: '#8b5cf6',
        uiBgColor: 'rgba(109, 40, 217, 0.08)',
        printColor: '', // Physiological state, NEVER alarm red on report
        printArrow: '',
        statusLabel: 'حامل (Positive)',
        manualOverrideApplied: false,
        resolvedBy: 'clinical_kind',
      };
    }
    if (polarity.isNegative) {
      return {
        isAbnormal: false,
        status: 'NORMAL',
        policy: 'NEUTRAL',
        kind: 'pregnancy',
        uiColor: '#0f766e',
        uiBorderColor: 'var(--border-color)',
        uiBgColor: 'var(--bg-input)',
        printColor: '',
        printArrow: '',
        statusLabel: 'غير حامل (Negative)',
        manualOverrideApplied: false,
        resolvedBy: 'clinical_kind',
      };
    }
    return {
      isAbnormal: false,
      status: 'NEUTRAL',
      policy: 'NEUTRAL',
      kind: 'pregnancy',
      uiColor: 'var(--text-main)',
      uiBorderColor: 'var(--border-color)',
      uiBgColor: 'var(--bg-input)',
      printColor: '',
      printArrow: '',
      manualOverrideApplied: false,
      resolvedBy: 'clinical_kind',
    };
  }

  if (kind === 'immunity') {
    if (polarity.isPositive || polarity.isNormalWord) {
      return {
        isAbnormal: false,
        status: 'NORMAL',
        policy: 'POSITIVE_IS_NORMAL',
        kind: 'immunity',
        uiColor: '#10b981',
        uiBorderColor: '#10b981',
        uiBgColor: 'rgba(16, 185, 129, 0.08)',
        printColor: '',
        printArrow: '',
        statusLabel: 'محصن (Immune)',
        manualOverrideApplied: false,
        resolvedBy: 'clinical_kind',
      };
    }
    if (polarity.isNegative) {
      return {
        isAbnormal: false,
        status: 'BORDERLINE',
        policy: 'POSITIVE_IS_NORMAL',
        kind: 'immunity',
        uiColor: '#d97706',
        uiBorderColor: '#f59e0b',
        uiBgColor: 'rgba(245, 158, 11, 0.08)',
        printColor: '',
        printArrow: '',
        statusLabel: 'غير محصن (Non-immune)',
        manualOverrideApplied: false,
        resolvedBy: 'clinical_kind',
      };
    }
    return {
      isAbnormal: false,
      status: 'NEUTRAL',
      policy: 'POSITIVE_IS_NORMAL',
      kind: 'immunity',
      uiColor: 'var(--text-main)',
      uiBorderColor: 'var(--border-color)',
      uiBgColor: 'var(--bg-input)',
      printColor: '',
      printArrow: '',
      manualOverrideApplied: false,
      resolvedBy: 'clinical_kind',
    };
  }

  if (kind === 'compatibility') {
    if (polarity.isCompatible) {
      return {
        isAbnormal: false,
        status: 'NORMAL',
        policy: 'AUTO',
        kind: 'compatibility',
        uiColor: '#10b981',
        uiBorderColor: '#10b981',
        uiBgColor: 'rgba(16, 185, 129, 0.08)',
        printColor: '',
        printArrow: '',
        manualOverrideApplied: false,
        resolvedBy: 'clinical_kind',
      };
    }
    return {
      isAbnormal: true,
      status: 'ABNORMAL',
      policy: 'AUTO',
      kind: 'compatibility',
      uiColor: '#ef4444',
      uiBorderColor: '#ef4444',
      uiBgColor: 'rgba(239, 68, 68, 0.08)',
      printColor: '#dc2626',
      printArrow: '↑',
      manualOverrideApplied: false,
      resolvedBy: 'clinical_kind',
    };
  }

  // 5. Smart Fallback Inference from Reference Range Text (e.g. custom test with Normal Range = "Positive")
  const inferredPolicy = inferPolicyFromRefRangeText(test);
  if (inferredPolicy === 'NEUTRAL') {
    return {
      isAbnormal: false,
      status: 'NEUTRAL',
      policy: 'NEUTRAL',
      kind,
      uiColor: 'var(--text-main)',
      uiBorderColor: 'var(--border-color)',
      uiBgColor: 'var(--bg-input)',
      printColor: '',
      printArrow: '',
      manualOverrideApplied: false,
      resolvedBy: 'ref_range_inference',
    };
  }
  if (inferredPolicy === 'POSITIVE_IS_NORMAL') {
    if (polarity.isNegative || polarity.isAbnormalWord) {
      return {
        isAbnormal: true,
        status: 'ABNORMAL',
        policy: 'POSITIVE_IS_NORMAL',
        kind,
        uiColor: '#ef4444',
        uiBorderColor: '#ef4444',
        uiBgColor: 'rgba(239, 68, 68, 0.08)',
        printColor: '#dc2626',
        printArrow: '↓',
        statusLabel: 'غير طبيعي (Negative)',
        manualOverrideApplied: false,
        resolvedBy: 'ref_range_inference',
      };
    }
    if (polarity.isPositive || polarity.isNormalWord) {
      return {
        isAbnormal: false,
        status: 'NORMAL',
        policy: 'POSITIVE_IS_NORMAL',
        kind,
        uiColor: '#10b981',
        uiBorderColor: '#10b981',
        uiBgColor: 'rgba(16, 185, 129, 0.08)',
        printColor: '',
        printArrow: '',
        statusLabel: 'طبيعي (Positive)',
        manualOverrideApplied: false,
        resolvedBy: 'ref_range_inference',
      };
    }
  }

  // 6. Standard Infectious / Pathological Screening (Negative = Normal, Positive/Reactive/+ = Abnormal Red)
  if (polarity.isNegative || polarity.isNormalWord) {
    return {
      isAbnormal: false,
      status: 'NORMAL',
      policy: 'NEGATIVE_IS_NORMAL',
      kind,
      uiColor: '#10b981',
      uiBorderColor: 'var(--border-color)',
      uiBgColor: 'var(--bg-input)',
      printColor: '',
      printArrow: '',
      manualOverrideApplied: false,
      resolvedBy: inferredPolicy ? 'ref_range_inference' : 'clinical_kind',
    };
  }
  if (polarity.isBorderline) {
    return {
      isAbnormal: false,
      status: 'BORDERLINE',
      policy: 'NEGATIVE_IS_NORMAL',
      kind,
      uiColor: '#d97706',
      uiBorderColor: '#f59e0b',
      uiBgColor: 'rgba(245, 158, 11, 0.08)',
      printColor: '#d97706',
      printArrow: '',
      statusLabel: 'حدّي (Borderline)',
      manualOverrideApplied: false,
      resolvedBy: inferredPolicy ? 'ref_range_inference' : 'clinical_kind',
    };
  }
  if (polarity.isPositive || polarity.isAbnormalWord) {
    return {
      isAbnormal: true,
      status: 'ABNORMAL',
      policy: 'NEGATIVE_IS_NORMAL',
      kind,
      uiColor: '#ef4444',
      uiBorderColor: '#ef4444',
      uiBgColor: 'var(--bg-input)',
      printColor: '#dc2626',
      printArrow: '↑',
      manualOverrideApplied: false,
      resolvedBy: inferredPolicy ? 'ref_range_inference' : 'clinical_kind',
    };
  }

  return {
    isAbnormal: false,
    status: 'NEUTRAL',
    policy: 'AUTO',
    kind,
    uiColor: 'var(--text-main)',
    uiBorderColor: 'var(--border-color)',
    uiBgColor: 'var(--bg-input)',
    printColor: '',
    printArrow: '',
    manualOverrideApplied: false,
    resolvedBy: 'clinical_kind',
  };
}
