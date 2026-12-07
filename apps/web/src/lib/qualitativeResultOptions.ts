/**
 * Clinical Intelligence Helper for Qualitative / Text-Based Test Results
 * Identifies tests requiring categorical choices (e.g. Positive / Negative, Non-Reactive / Reactive, Blood Groups, Titers)
 * and generates appropriate quick-selection options and clinical visual tokens.
 */

import {
  detectQualitativeClinicalKind,
  encodeManualFlagOverride,
  encodeQualitativeRuleInNote,
  evaluateQualitativeClinicalResult,
  extractQualitativeRuleFromTest,
  parseManualFlagOverride,
  parseQualitativeRuleFromNote,
  stripManualFlagFromTechnicianNotes,
  stripQualitativeRuleFromNote,
  type ManualFlagOverride,
  type QualitativePolicy,
  type QualitativeRuleConfig,
} from '@lab-manager/domain';

export {
  encodeManualFlagOverride,
  encodeQualitativeRuleInNote,
  evaluateQualitativeClinicalResult,
  extractQualitativeRuleFromTest,
  parseManualFlagOverride,
  parseQualitativeRuleFromNote,
  stripManualFlagFromTechnicianNotes,
  stripQualitativeRuleFromNote,
  type ManualFlagOverride,
  type QualitativePolicy,
  type QualitativeRuleConfig,
};

export type QualitativeTestKind =
  | 'blood_group'       // Phenotype variants: ABO, Rh, Du, Kell (Both pos & neg are normal)
  | 'pregnancy'         // Physiological status: Urine hCG, Serum qualitative hCG (Positive = Pregnant, Negative = Non-pregnant)
  | 'immunity'          // Protective antibodies / vaccination: Anti-HBs, Rubella IgG, Toxo IgG, CMV IgG (Positive = Immune/Protected)
  | 'compatibility'     // Cross-matching: Compatible / Incompatible
  | 'infectious_screen' // HBsAg, HCV, HIV, Syphilis, FOBT, Widal, Brucella, Drugs (Negative = Normal, Positive = Abnormal)
  | 'physical_exam'     // Appearance, Color, Consistency
  | 'general_qualitative';

export interface QualitativeOptionConfig {
  options: string[];
  defaultOption?: string;
  isBloodGroup?: boolean;
}

export interface QualitativeVisualTokens {
  color: string;
  borderColor: string;
  backgroundColor: string;
  statusLabel?: string;
  isAbnormal?: boolean;
}

const BLOOD_GROUP_OPTIONS = [
  'O Positive (O+)',
  'O Negative (O-)',
  'A Positive (A+)',
  'A Negative (A-)',
  'B Positive (B+)',
  'B Negative (B-)',
  'AB Positive (AB+)',
  'AB Negative (AB-)',
];

const RH_TYPING_OPTIONS = [
  'Positive (+ve)',
  'Negative (-ve)',
];

const PREGNANCY_OPTIONS = [
  'Positive',
  'Negative',
  'Weakly Positive',
  'Borderline',
];

const COMPATIBILITY_OPTIONS = [
  'Compatible',
  'Incompatible',
  'Compatible (متوافق)',
  'Incompatible (غير متوافق)',
];

const IMMUNITY_OPTIONS = [
  'Positive (Immune)',
  'Negative (Non-immune)',
  'Reactive',
  'Non-Reactive',
  'Positive',
  'Negative',
  'Borderline',
];

const TITER_OPTIONS = [
  'Negative',
  'Positive (1:80)',
  'Positive (1:160)',
  'Positive (1:320)',
  'Positive (1:640)',
  'Positive',
];

const LATEX_SEMI_QUANT_OPTIONS = [
  'Negative',
  'Positive',
  'Positive (+)',
  'Positive (++)',
  'Positive (+++)',
  'Weakly Positive',
  'Borderline',
];

const STANDARD_SEROLOGY_OPTIONS = [
  'Negative',
  'Positive',
  'Weakly Positive',
  'Borderline',
  'Non-Reactive',
  'Reactive',
];

const NON_REACTIVE_OPTIONS = [
  'Non-Reactive',
  'Reactive',
  'Borderline',
  'Negative',
  'Positive',
];

const STRIP_SEVERITY_OPTIONS = [
  'Negative',
  'Trace',
  '+ (1+)',
  '++ (2+)',
  '+++ (3+)',
  '++++ (4+)',
  'Positive',
];

function hasNumericBounds(test?: any): boolean {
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

const QUANTITATIVE_ONLY_CODE_LIST = [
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
];

const QUANTITATIVE_ONLY_CODES = new Set(QUANTITATIVE_ONLY_CODE_LIST);

const PREGNANCY_EXCLUSION_CODES = new Set([
  ...QUANTITATIVE_ONLY_CODE_LIST,
  'FTS',
  'QUAD',
  'TRIPLE',
  'HCG-STIM',
]);

function isQuantitativeOnlyTest(code: string, name: string, arName: string): boolean {
  if (QUANTITATIVE_ONLY_CODES.has(code)) return true;
  if (
    name.includes('high-sensitivity') ||
    name.includes('high sensitivity') ||
    name.includes('hs-crp') ||
    name.includes('ultrasensitive') ||
    name.includes('cardiac risk') ||
    name.includes('prothrombin') ||
    name.includes('glucose challenge') ||
    name.includes('glucose tolerance') ||
    name.includes('ogtt') ||
    name.includes('cholestasis') ||
    name.includes('pregabalin') ||
    name.includes('pregnenolone') ||
    name.includes('trimester') ||
    name.includes('pregnancy quantitative') ||
    arName.includes('حمل رقمي')
  ) {
    return true;
  }
  const isExplicitDualMode =
    code === 'CRP' ||
    code === 'RF' ||
    code === 'ASO' ||
    code === 'ASOT' ||
    code === 'ANTI-HBS' ||
    name.includes('qualitative / quantitative') ||
    name.includes('qualitative/quantitative');
  if (!isExplicitDualMode && name.includes('quantitative') && !name.includes('qualitative')) {
    return true;
  }
  return false;
}

function isPregnancyExcluded(code: string, name: string, arName: string, test: any): boolean {
  if (PREGNANCY_EXCLUSION_CODES.has(code)) return true;
  if (code === 'PT' && (hasNumericBounds(test) || name.includes('prothrombin'))) return true;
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
  if (!name.includes('qualitative') && (name.includes('beta-hcg') || name.includes('b-hcg')) && hasNumericBounds(test)) {
    return true;
  }
  return false;
}

const DUAL_MODE_SEROLOGY_CODES = new Set([
  'CRP',
  'RF',
  'ASO',
  'ASOT',
  'ANTI-HBS',
]);

/**
 * Returns true if the test accepts BOTH numeric results (quantitative analyzers)
 * and qualitative/semi-quantitative selections (slide latex / strip / qualitative method).
 */
export function isHybridQualitativeNumericTest(test?: any): boolean {
  if (!test) return false;
  const code = String(test.code || test.testCode || test.id || '').toUpperCase().trim();
  const name = String(test.name || test.testName || '').toLowerCase().trim();
  const arName = String(test.arabicName || '').toLowerCase().trim();

  if (isQuantitativeOnlyTest(code, name, arName)) return false;
  if (!hasNumericBounds(test)) return false;

  const kind = getQualitativeTestKind(test);
  return (
    DUAL_MODE_SEROLOGY_CODES.has(code) ||
    kind === 'immunity' ||
    getAntibodySubfields(test) !== null ||
    name.includes('qualitative / quantitative') ||
    name.includes('qualitative/quantitative')
  );
}

/**
 * Categorizes a test into its clinical qualitative kind (delegating to @lab-manager/domain).
 */
export function getQualitativeTestKind(test?: any, subfield?: string | null): QualitativeTestKind {
  return detectQualitativeClinicalKind(test, subfield);
}

/**
 * Returns clinical visual styling (color, border, bg) for qualitative result values.
 * Prevents non-pathological results (e.g. O Positive blood, Positive pregnancy) from showing alarm red.
 */
export function getQualitativeVisualTokens(
  value: string,
  kind: QualitativeTestKind
): QualitativeVisualTokens {
  const val = String(value || '').trim();
  if (!val) {
    return {
      color: 'var(--text-main)',
      borderColor: 'var(--border-color)',
      backgroundColor: 'var(--bg-input)',
      isAbnormal: false,
    };
  }

  // Pure numeric results are governed by numeric reference ranges
  if (Number.isFinite(Number(val))) {
    return {
      color: 'var(--text-main)',
      borderColor: 'var(--border-color)',
      backgroundColor: 'var(--bg-input)',
      isAbnormal: false,
    };
  }

  const lower = val.toLowerCase();
  const isExplicitNegative =
    lower.includes('non-reactive') ||
    lower.includes('non reactive') ||
    lower.includes('non-immune') ||
    lower.includes('non immune') ||
    lower.includes('not detected') ||
    lower.includes('غير تفاعلي') ||
    lower.includes('غير محصن') ||
    lower.includes('negative') ||
    lower.includes('سلبي') ||
    lower.includes('غير حامل');

  const isNeg =
    isExplicitNegative ||
    lower.includes('neg') ||
    lower.startsWith('non') ||
    /(^|\s|\()-(\s|\)|$)/.test(lower) ||
    lower === '-';

  const isPos =
    !isExplicitNegative &&
    !isNeg &&
    (lower.includes('pos') ||
      lower.includes('react') ||
      lower.includes('detected') ||
      lower.includes('+') ||
      lower.includes('موجب') ||
      lower.includes('إيجابي') ||
      lower.includes('حامل'));

  // Category 1: Blood Group / Phenotype
  // Normal phenotype variant: both Positive (+ve) and Negative (-ve) are completely normal!
  if (kind === 'blood_group') {
    return {
      color: 'var(--text-main)',
      borderColor: 'var(--border-color)',
      backgroundColor: 'var(--bg-input)',
      isAbnormal: false,
    };
  }

  // Category 2: Pregnancy
  // Physiological state: Positive = Pregnant, Negative = Non-pregnant.
  // Never alarm red. Shows clear status.
  if (kind === 'pregnancy') {
    if (isPos) {
      return {
        color: '#6d28d9', // Deep violet - distinct physiological state, never red alert
        borderColor: '#8b5cf6',
        backgroundColor: 'rgba(109, 40, 217, 0.08)',
        statusLabel: 'حامل (Positive)',
        isAbnormal: false,
      };
    }
    if (isNeg) {
      return {
        color: '#0f766e',
        borderColor: 'var(--border-color)',
        backgroundColor: 'var(--bg-input)',
        statusLabel: 'غير حامل (Negative)',
        isAbnormal: false,
      };
    }
    return {
      color: 'var(--text-main)',
      borderColor: 'var(--border-color)',
      backgroundColor: 'var(--bg-input)',
      isAbnormal: false,
    };
  }

  // Category 3: Immunity / Vaccination Protective Antibodies (Anti-HBs, Rubella IgG)
  // Positive/Reactive = Protected/Immune (Good! Green #10b981)
  // Negative/Non-reactive = Non-immune (Amber warning #d97706, NOT green)
  if (kind === 'immunity') {
    if (isPos) {
      return {
        color: '#10b981',
        borderColor: '#10b981',
        backgroundColor: 'rgba(16, 185, 129, 0.08)',
        statusLabel: 'محصن (Immune)',
        isAbnormal: false,
      };
    }
    if (isNeg) {
      return {
        color: '#d97706',
        borderColor: '#f59e0b',
        backgroundColor: 'rgba(245, 158, 11, 0.08)',
        statusLabel: 'غير محصن (Non-immune)',
        isAbnormal: false,
      };
    }
    return {
      color: 'var(--text-main)',
      borderColor: 'var(--border-color)',
      backgroundColor: 'var(--bg-input)',
      isAbnormal: false,
    };
  }

  // Category 4: Compatibility
  if (kind === 'compatibility') {
    const isCompat = lower.includes('compat') || lower.includes('متوافق');
    if (isCompat && !lower.includes('incompat') && !lower.includes('غير')) {
      return {
        color: '#10b981',
        borderColor: '#10b981',
        backgroundColor: 'rgba(16, 185, 129, 0.08)',
        isAbnormal: false,
      };
    }
    return {
      color: '#ef4444',
      borderColor: '#ef4444',
      backgroundColor: 'rgba(239, 68, 68, 0.08)',
      isAbnormal: true,
    };
  }

  // Category 5: True Infectious / Pathological screen (HBsAg, HCV, HIV, Syphilis, Widal, Brucella, FOBT, CRP Latex)
  // Negative = Normal (Green/Neutral), Positive = Abnormal (Red alert)
  if (isPos) {
    return {
      color: '#ef4444',
      borderColor: '#ef4444',
      backgroundColor: 'var(--bg-input)',
      isAbnormal: true,
    };
  }
  if (isNeg) {
    return {
      color: '#10b981',
      borderColor: 'var(--border-color)',
      backgroundColor: 'var(--bg-input)',
      isAbnormal: false,
    };
  }

  return {
    color: 'var(--text-main)',
    borderColor: 'var(--border-color)',
    backgroundColor: 'var(--bg-input)',
    isAbnormal: false,
  };
}

/**
 * Returns an array of selectable options if the test is qualitative/text-based (or hybrid dual-mode),
 * or null if strictly quantitative/numeric.
 */
export function getQualitativeOptionsForTest(test?: any): string[] | null {
  if (!test) return null;

  const code = String(test.code || test.testCode || test.id || '').toUpperCase().trim();
  const name = String(test.name || test.testName || '').toLowerCase().trim();
  const arName = String(test.arabicName || '').toLowerCase().trim();
  const category = String(test.category || '').toLowerCase().trim();
  const unit = String(test.unit || '').trim();
  const refText = String(
    test.refRangeText || test.normalRange || test.refDisplay || test.rangeText || test.text || ''
  )
    .toLowerCase()
    .trim();

  if (isQuantitativeOnlyTest(code, name, arName)) {
    return null;
  }

  // 0. If the user configured a CUSTOM qualitative rule with explicit option values, expose them directly
  const explicitRule = extractQualitativeRuleFromTest(test);
  if (explicitRule?.policy === 'CUSTOM') {
    const customOptions = Array.from(
      new Set([
        ...(explicitRule.normalValues || []),
        ...(explicitRule.borderlineValues || []),
        ...(explicitRule.abnormalValues || []),
      ].filter(Boolean))
    );
    if (customOptions.length > 0) {
      return customOptions;
    }
  }

  const kind = getQualitativeTestKind(test);

  // 1. Blood Group / ABO / Rh
  if (kind === 'blood_group') {
    const isRhAlone =
      code === 'RH' ||
      ((name.includes('rhesus') || name.includes('rh factor') || name.includes('عامل ريس')) &&
        !name.includes('blood group') &&
        !name.includes('abo') &&
        !name.includes('فصيلة') &&
        code !== 'BG');
    if (isRhAlone) {
      return RH_TYPING_OPTIONS;
    }
    return BLOOD_GROUP_OPTIONS;
  }

  // 2. Pregnancy Tests
  if (kind === 'pregnancy') {
    return PREGNANCY_OPTIONS;
  }

  // 3. Compatibility / Crossmatch
  if (kind === 'compatibility') {
    return COMPATIBILITY_OPTIONS;
  }

  // 4. Protective Immunity Antibodies
  if (kind === 'immunity') {
    return IMMUNITY_OPTIONS;
  }

  // 5. Titer / Agglutination Tests (Widal, Brucella, Rose Bengal, Wright)
  if (
    code.includes('WIDAL') ||
    code === 'ROSE' ||
    code.includes('ROSE_BENGAL') ||
    code.includes('ROSE-BENGAL') ||
    code.includes('BRUC-ROSE') ||
    code.includes('BRUC-STA') ||
    code.includes('BRUC-WRIGHT') ||
    code.includes('BRUC-2ME') ||
    code.includes('BRUC-COOMBS') ||
    code.includes('BRUCELLA') ||
    code.includes('WRIGHT') ||
    name.includes('widal') ||
    name.includes('wright') ||
    name.includes('rose bengal') ||
    (name.includes('brucella') && !name.includes('elisa') && !name.includes('pcr'))
  ) {
    return TITER_OPTIONS;
  }

  // 5b. Latex / Slide & Dual-Mode Serology Tests (CRP, RF, ASO / ASOT, CRP-LATEX, RF-LATEX, ASO-LATEX)
  if (
    code === 'CRP' ||
    code === 'RF' ||
    code === 'ASO' ||
    code === 'ASOT' ||
    code === 'CRP-LATEX' ||
    code === 'RF-LATEX' ||
    code === 'ASO-LATEX' ||
    name.includes('crp (latex)') ||
    name.includes('crp latex') ||
    name.includes('aso (latex)') ||
    name.includes('aso latex') ||
    name.includes('rf (latex)') ||
    name.includes('rf latex') ||
    name.includes('qualitative / quantitative') ||
    name.includes('qualitative/quantitative')
  ) {
    return LATEX_SEMI_QUANT_OPTIONS;
  }

  // 6. Inspect structured reference ranges for explicit text-only rows or explicit qualitative rule
  if (Array.isArray(test.referenceRanges) && test.referenceRanges.length > 0) {
    const textRange = test.referenceRanges.find(
      (r: any) =>
        r.valueType === 'text' ||
        r.type === 'text' ||
        (r.low == null && r.high == null && Boolean(r.text || parseQualitativeRuleFromNote(r.note)))
    );
    if (textRange) {
      if (textRange.options && Array.isArray(textRange.options) && textRange.options.length > 0) {
        return textRange.options;
      }
      const rawText = String(textRange.text || textRange.label || '').trim();
      const rawRule = parseQualitativeRuleFromNote(textRange.note);
      if (rawRule?.policy === 'POSITIVE_IS_NORMAL') {
        return ['Positive', 'Negative', 'Borderline'];
      }
      if (rawText.toLowerCase().includes('non-reactive') || rawText.toLowerCase().includes('non reactive')) {
        return NON_REACTIVE_OPTIONS;
      }
      if (
        rawText.toLowerCase().includes('negative') ||
        rawText.toLowerCase().includes('positive') ||
        rawText.includes('سلبي') ||
        rawText.includes('موجب')
      ) {
        return STANDARD_SEROLOGY_OPTIONS;
      }
      if (textRange.valueType === 'text' || textRange.type === 'text' || (rawRule && rawRule.policy !== 'AUTO')) {
        return ['Negative', 'Positive', 'Normal', 'Nil', 'Borderline'];
      }
    }
  }

  // 6b. Combined Antibody Subfields (e.g. Chlamydia IgG / IgM, Dengue IgG/IgM, Brucella IgG/IgM)
  // Must appear before numeric-bounds bailout so panels with ELISA numeric cutoffs still support separated IgG & IgM selection.
  if (getAntibodySubfields(test) !== null) {
    return STANDARD_SEROLOGY_OPTIONS;
  }

  // 7. If non-hybrid test has explicit numeric boundaries, it is quantitative (e.g. Glucose 70-110, PT 11-13.5)
  if (hasNumericBounds(test)) {
    return null;
  }

  // 8. Check refRangeText keywords
  if (refText) {
    if (refText.includes('non-reactive') || refText.includes('non reactive') || refText.includes('غير تفاعلي')) {
      return NON_REACTIVE_OPTIONS;
    }
    if (
      refText.includes('negative') ||
      refText.includes('positive') ||
      refText.includes('سلبي') ||
      refText.includes('موجب') ||
      refText.includes('nil') ||
      refText.includes('absent')
    ) {
      return STANDARD_SEROLOGY_OPTIONS;
    }
  }

  // 9. Match well-known rapid serology / screening / immunology tests
  const isQualitativeSerology =
    code === 'HBSAG' ||
    code === 'HCV' ||
    code === 'HIV' ||
    code === 'VDRL' ||
    code === 'TPHA' ||
    code === 'TOXO' ||
    code === 'CMV' ||
    code === 'RUBELLA' ||
    code === 'LATEX' ||
    code === 'DENGUE' ||
    code === 'MALARIA' ||
    code === 'FOB' ||
    code === 'FOBT' ||
    code.includes('H.PYLORI') ||
    code.includes('HP_AG') ||
    code.includes('HP_AB') ||
    name.includes('hbsag') ||
    name.includes('hcv') ||
    name.includes('hiv') ||
    name.includes('vdrl') ||
    name.includes('tpha') ||
    name.includes('pylori') ||
    name.includes('occult blood') ||
    name.includes('troponin i rapid');

  if (isQualitativeSerology || getAntibodySubfields(test) !== null) {
    return STANDARD_SEROLOGY_OPTIONS;
  }

  // 10. Urine / Stool strip tests without numeric bounds
  if (
    category.includes('urine') ||
    category.includes('stool') ||
    category.includes('serology') ||
    category.includes('immunology') ||
    category.includes('rapid')
  ) {
    if (!unit || unit === '-' || unit.toLowerCase() === 'qualitative') {
      return STANDARD_SEROLOGY_OPTIONS;
    }
  }

  return null;
}

const KNOWN_DUAL_IGG_IGM_CODES = new Set([
  'DENGUE-IGM',
  'BRUC-IGM',
  'TYPHI-IGM',
  'TYPH-RAPID',
  'CHLAM-IGG',
  'CPN',
  'MYCO-PN',
  'FTA-ABS',
]);

/**
 * Detects combined antibody panel tests (e.g. IgG / IgM, Dengue NS1 + IgG/IgM)
 * that must record separate results for each immunoglobulin fraction.
 */
export function getAntibodySubfields(test?: any): string[] | null {
  if (!test) return null;
  const code = String(test.code || test.testCode || test.id || '').toUpperCase().trim();
  const name = String(test.name || test.testName || '').toLowerCase();
  const arName = String(test.arabicName || '').toLowerCase();
  const combined = `${name} ${arName}`;

  const hasIgg = /\bigg\b/i.test(combined) || combined.includes('igg/') || combined.includes('/igg');
  const hasIgm = /\bigm\b/i.test(combined) || combined.includes('igm/') || combined.includes('/igm');
  const hasIga = /\biga\b/i.test(combined) || combined.includes('iga/') || combined.includes('/iga');
  const hasNs1 = /\bns1\b/i.test(combined);
  const hasTotal = /\btotal\b/i.test(combined);

  if (code === 'DENGUE' || (hasNs1 && hasIgg && hasIgm)) {
    return ['NS1 Ag', 'IgG', 'IgM'];
  }
  if (KNOWN_DUAL_IGG_IGM_CODES.has(code) || (hasIgg && hasIgm)) {
    return ['IgG', 'IgM'];
  }
  if (hasIga && hasIgg && !hasIgm) {
    return ['IgA', 'IgG'];
  }
  if ((code === 'HDVAB' || hasTotal) && hasIgm && !hasIgg) {
    return ['Total', 'IgM'];
  }
  return null;
}

/**
 * Parses a structured composite result string like "IgG: Negative | IgM: Positive"
 * into per-subfield values.
 */
export function parseAntibodySubfieldValues(
  value: string | number | null | undefined,
  subfields: string[]
): Record<string, string> {
  const result: Record<string, string> = {};
  const raw = String(value ?? '').trim();
  if (!raw || subfields.length === 0) return result;

  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        for (const sf of subfields) {
          if (parsed[sf] !== undefined && parsed[sf] !== null) {
            result[sf] = String(parsed[sf]).trim();
          }
        }
        return result;
      }
    } catch {
      // Fall through to text parser
    }
  }

  const segments = raw.split(/\s*\|\s*|\r?\n+/).map((s) => s.trim()).filter(Boolean);
  for (const seg of segments) {
    const colonIdx = seg.indexOf(':');
    if (colonIdx <= 0) continue;
    const labelPart = seg.slice(0, colonIdx).trim().toLowerCase();
    const valPart = seg.slice(colonIdx + 1).trim();
    const matched = subfields.find((sf) => sf.toLowerCase() === labelPart);
    if (matched) {
      result[matched] = valPart;
    }
  }
  return result;
}

export function hasStructuredAntibodySubfields(
  value: string | number | null | undefined,
  subfields: string[] | null
): boolean {
  if (!subfields || subfields.length === 0) return false;
  const parsed = parseAntibodySubfieldValues(value, subfields);
  return Object.keys(parsed).length > 0;
}

export function serializeAntibodySubfieldValues(
  valuesMap: Record<string, string>,
  subfields: string[]
): string {
  const parts: string[] = [];
  for (const sf of subfields) {
    const v = String(valuesMap[sf] ?? '').trim();
    if (v !== '') {
      parts.push(`${sf}: ${v}`);
    }
  }
  return parts.join(' | ');
}

/**
 * Formats a clean English row title for a split antibody fraction on printed reports
 * (e.g. "Brucella IgM / IgG ELISA" -> "Brucella ELISA - IgG").
 */
export function formatAntibodySubtestName(baseName: string, subfield: string): string {
  let clean = String(baseName || '').trim();
  clean = clean
    .replace(/\(\s*(?:NS1\s*Ag\s*&\s*)?(?:IgG|IgM|IgA|Total)\s*(?:\/|&|,|-)\s*(?:IgG|IgM|IgA|Total)(?:\s*Ab)?\s*\)/gi, '')
    .replace(/(\bAnti-[^\s)]+)\s+(?:IgG|IgM|IgA|Total)\s*(?:\/|&)\s*(?:IgG|IgM|IgA|Total)\)/gi, '$1)')
    .replace(/\b(?:IgG|IgM|IgA|Total)\s*(?:\/|&)\s*(?:IgG|IgM|IgA|Total)\b/gi, '')
    .replace(/\s*\(\s*\)\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s*-\s*$/g, '')
    .trim();
  return clean ? `${clean} - ${subfield}` : subfield;
}

/**
 * Resolves visual styling tokens for a value using the full unified domain engine
 * (respecting explicit catalog rules, reference range inference, subfield IgG/IgM rules, and manual overrides).
 */
export function getQualitativeVisualTokensForTest(
  value: string,
  test?: any,
  options?: {
    manualOverride?: ManualFlagOverride | null;
    technicianNotes?: string | null;
    subfield?: string | null;
  }
): QualitativeVisualTokens {
  const domainEval = evaluateQualitativeClinicalResult(value, test, options);
  if (!domainEval) {
    return {
      color: 'var(--text-main)',
      borderColor: 'var(--border-color)',
      backgroundColor: 'var(--bg-input)',
      isAbnormal: false,
    };
  }
  return {
    color: domainEval.uiColor,
    borderColor: domainEval.uiBorderColor,
    backgroundColor: domainEval.uiBgColor,
    statusLabel: domainEval.statusLabel,
    isAbnormal: domainEval.isAbnormal,
  };
}

/**
 * Shared qualitative evaluation helper used across UI and save handlers.
 * Returns null when the test is strictly numeric OR when a hybrid test currently holds a pure number
 * (unless a manual flag override is active).
 */
export function evaluateQualitativeResult(
  value: string | number | null | undefined,
  test?: any,
  evalOptions?: {
    manualOverride?: ManualFlagOverride | null;
    technicianNotes?: string | null;
  }
): {
  kind: QualitativeTestKind;
  options: string[];
  isHybrid: boolean;
  visualTokens: QualitativeVisualTokens;
  isAbnormal: boolean;
  statusLabel?: string;
  manualOverrideApplied?: boolean;
  policy?: QualitativePolicy;
} | null {
  const options = getQualitativeOptionsForTest(test);
  const explicitRule = extractQualitativeRuleFromTest(test);
  const effectiveOverride: ManualFlagOverride =
    evalOptions?.manualOverride && evalOptions.manualOverride !== 'AUTO'
      ? evalOptions.manualOverride
      : parseManualFlagOverride(evalOptions?.technicianNotes ?? test?.technicianNotes);

  const valStr = String(value ?? '').trim();
  const isPureNumeric = valStr !== '' && Number.isFinite(Number(valStr));
  if (isPureNumeric && effectiveOverride === 'AUTO') return null;

  if (!options && !explicitRule && effectiveOverride === 'AUTO') {
    return null;
  }

  const effectiveOptions = options || ['Negative', 'Positive', 'Normal', 'Borderline'];
  const kind = getQualitativeTestKind(test);
  const isHybrid = isHybridQualitativeNumericTest(test);

  const subfields = getAntibodySubfields(test);
  if (subfields && hasStructuredAntibodySubfields(valStr, subfields) && effectiveOverride === 'AUTO') {
    const parsedMap = parseAntibodySubfieldValues(valStr, subfields);
    const subResults = subfields
      .map((sf) => ({ sf, val: parsedMap[sf] || '' }))
      .filter((entry) => entry.val !== '');

    if (subResults.length > 0) {
      const highCut = test?.refRangeHigh != null && test.refRangeHigh !== '' ? Number(test.refRangeHigh) : NaN;
      const tokenEntries = subResults.map((entry) => {
        const numSub = Number(entry.val);
        if (Number.isFinite(numSub) && Number.isFinite(highCut) && numSub > highCut) {
          return {
            sf: entry.sf,
            val: entry.val,
            tokens: {
              color: '#ef4444',
              borderColor: '#ef4444',
              backgroundColor: 'rgba(239, 68, 68, 0.08)',
              statusLabel: `High (${entry.val})`,
              isAbnormal: true,
            },
          };
        }
        // Subfield-aware evaluation (e.g. Rubella IgG = immunity vs Rubella IgM = infectious_screen!)
        return {
          sf: entry.sf,
          val: entry.val,
          tokens: getQualitativeVisualTokensForTest(entry.val, test, { subfield: entry.sf }),
        };
      });
      const abnormalEntries = tokenEntries.filter((e) => e.tokens.isAbnormal);
      const isAnyAbnormal = abnormalEntries.length > 0;
      const repTokens: QualitativeVisualTokens = isAnyAbnormal
        ? {
            color: '#ef4444',
            borderColor: '#ef4444',
            backgroundColor: 'rgba(239, 68, 68, 0.08)',
            statusLabel: abnormalEntries.map((e) => `${e.sf}: ${e.val}`).join(' | '),
            isAbnormal: true,
          }
        : {
            color: '#10b981',
            borderColor: 'var(--border-color)',
            backgroundColor: 'var(--bg-input)',
            statusLabel: subResults.length === subfields.length ? 'Normal' : undefined,
            isAbnormal: false,
          };

      return {
        kind,
        options: effectiveOptions,
        isHybrid,
        visualTokens: repTokens,
        isAbnormal: isAnyAbnormal,
        statusLabel: repTokens.statusLabel,
        manualOverrideApplied: false,
        policy: explicitRule?.policy || 'AUTO',
      };
    }
  }

  const domainEval = evaluateQualitativeClinicalResult(valStr, test, {
    manualOverride: effectiveOverride,
    technicianNotes: evalOptions?.technicianNotes,
  });
  const visualTokens: QualitativeVisualTokens = domainEval
    ? {
        color: domainEval.uiColor,
        borderColor: domainEval.uiBorderColor,
        backgroundColor: domainEval.uiBgColor,
        statusLabel: domainEval.statusLabel,
        isAbnormal: domainEval.isAbnormal,
      }
    : getQualitativeVisualTokens(valStr, kind);

  return {
    kind,
    options: effectiveOptions,
    isHybrid,
    visualTokens,
    isAbnormal: Boolean(visualTokens.isAbnormal),
    statusLabel: visualTokens.statusLabel,
    manualOverrideApplied: Boolean(domainEval?.manualOverrideApplied),
    policy: domainEval?.policy || explicitRule?.policy || 'AUTO',
  };
}

export { STRIP_SEVERITY_OPTIONS };
