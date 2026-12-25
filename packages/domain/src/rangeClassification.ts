/**
 * Labryo Clinical Intelligence & Range Classification Engine
 *
 * Central Pure Domain Logic for classifying clinical lab results as LOW, NORMAL, HIGH.
 * Compliant with CLSI C28-A3, IFCC, and ISO 15189 standards.
 *
 * Guarantees:
 * 1. ONE pure function classifies results across Screen, Print, and Quality Audits.
 * 2. Multi-range stratification by patient sex, age, and newborn precision.
 * 3. Applies to standard tests, calculated lipid panels (LDL, VLDL, Non-HDL, Ratios), and Previous results.
 * 4. Suppresses flags on qualitative/non-numeric results and tests without reference ranges.
 * 5. Returns standard Unicode arrows (↑ / ↓), inline vector SVGs, and clinical alert colors.
 */

import { isAgeWithinRange } from './ageUtils';
import {
  normalizeArabicClinicalDigits,
  normalizeClinicalGender,
  parseClinicalNumericValue,
} from './clinicalNumberParser';
import {
  doesConditionRowMatchContext,
  formatClinicalContextForReport,
  inferRangeConditionMeta,
  parseSampleClinicalContext,
  type ConditionGroup,
  type SampleClinicalContext,
} from './clinicalContext';

export type RangeFlag = 'NORMAL' | 'HIGH' | 'LOW' | 'NONE';

export interface PatientRangeContext {
  gender?: string | null;
  age?: number | string | null;
  ageYears?: number | string | null;
  ageMonths?: number | string | null;
  ageDays?: number | string | null;
  birthDate?: string | Date | null;
  targetDate?: string | Date | null;
  selectedCategoryLabel?: string | null;
  clinicalContext?: SampleClinicalContext | string | null;
}

export interface StructuredReferenceRangeRow {
  id?: string;
  sex?: 'M' | 'F' | 'any' | string | null;
  ageMin?: number | null;
  ageMax?: number | null;
  ageUnit?: 'days' | 'months' | 'years' | string | null;
  min?: number | string | null;
  max?: number | string | null;
  low?: number | string | null;
  high?: number | string | null;
  text?: string | null;
  label?: string | null;
  unit?: string | null;
  [key: string]: any;
}

export interface EvaluableTestRangeInput {
  id?: string | null;
  code?: string | null;
  testCode?: string | null;
  refRangeLow?: number | string | null;
  refRangeHigh?: number | string | null;
  low?: number | string | null;
  high?: number | string | null;
  normalMaleLow?: number | string | null;
  normalMaleHigh?: number | string | null;
  normalFemaleLow?: number | string | null;
  normalFemaleHigh?: number | string | null;
  refRangeText?: string | null;
  refDisplay?: string | null;
  rangeText?: string | null;
  text?: string | null;
  referenceRanges?: StructuredReferenceRangeRow[] | null;
  [key: string]: any;
}

export interface RangeClassificationResult {
  flag: RangeFlag;
  status: 'NORMAL' | 'HIGH' | 'LOW'; // Backward-compatible with evaluateClinicalResult
  displayFlag: 'H ↑' | 'L ↓' | '';
  badgeText: 'H ↑' | 'L ↓' | 'Normal' | '';
  arrow: '↑' | '↓' | '';
  arrowSymbol: '↑' | '↓' | '';
  arrowSvg: string;
  color: string; // '#dc2626' for HIGH, '#2563eb' for LOW, '' for NORMAL
  uiColor: string; // Clinical tokens: '#c62828' for HIGH, '#1d4ed8' for LOW
  bgColor: string; // Clinical tokens: '#fdecec' for HIGH, '#e8effe' for LOW
  isHigh: boolean;
  isLow: boolean;
  isAbnormal: boolean;
  lowBound: number | null;
  highBound: number | null;
  matchedRangeText?: string | null;
  matchedCategoryLabel?: string | null;
  patientStateSummary?: string | null;
  availableCategories?: string[];
  requiresClinicalContext?: boolean;
  missingConditionGroups?: ConditionGroup[];
  appliedConditionLabel?: string | null;
  applicableRanges?: StructuredReferenceRangeRow[];
}

/**
 * Standard SVG arrows for inline print rendering with 100% vector fidelity across all fonts & drivers.
 */
export const ARROW_SVG_HIGH = `<svg width="10" height="12" viewBox="0 0 10 12" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:inline-block;vertical-align:middle;margin-left:3px;"><path d="M5 1L1 5.5H4V11H6V5.5H9L5 1Z" fill="#dc2626"/></svg>`;
export const ARROW_SVG_LOW = `<svg width="10" height="12" viewBox="0 0 10 12" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:inline-block;vertical-align:middle;margin-left:3px;"><path d="M5 11L9 6.5H6V1H4V6.5H1L5 11Z" fill="#2563eb"/></svg>`;

/**
 * Converts any Arabic-Indic digits to Latin digits and normalizes decimal separators.
 */
export function normalizeLatinDigits(val: any): string {
  if (val === null || val === undefined) return '';
  let res = normalizeArabicClinicalDigits(val);
  // Keep legacy Arabic comma-as-decimal normalization unless formatted as thousands (e.g. 1،200)
  if (res.includes('،')) {
    res = /^[<>=\s]*[-+]?\d{1,3}(،\d{3})+(\.\d+)?$/.test(res)
      ? res.replace(/،/g, ',')
      : res.replace(/،/g, '.');
  }
  return res.trim();
}

function stripLeadingDemographicPrefix(text: string): string {
  const colonIdx = text.lastIndexOf(':');
  if (colonIdx <= 0) return text;
  // Preserve titer notation like "1:160"
  if (/^\s*\d+\s*:\s*\d+\s*$/.test(text)) return text;
  const afterColon = text.slice(colonIdx + 1).trim();
  if (/[0-9]/.test(afterColon)) {
    return afterColon;
  }
  return text;
}

/**
 * Parses numeric reference bounds (low, high) from explicit numbers or text representations.
 * Handles formats like:
 * - "70 - 110"
 * - "13.0 - 17.5"
 * - "< 100" (strict upper bound), "<= 200" (inclusive upper bound)
 * - "> 40" (strict lower bound), ">= 50" (inclusive lower bound)
 * - "18-60 yrs: < 100" (strips age prefix before colon)
 */
export function parseNumericBounds(
  lowInput?: number | string | null,
  highInput?: number | string | null,
  textInput?: string | null,
  labelInput?: string | null
): { low: number | null; high: number | null; lowExclusive?: boolean; highExclusive?: boolean } {
  let low: number | null = null;
  let high: number | null = null;
  let lowExclusive = false;
  let highExclusive = false;

  if (lowInput !== null && lowInput !== undefined && String(lowInput).trim() !== '' && !isNaN(Number(normalizeLatinDigits(lowInput)))) {
    low = Number(normalizeLatinDigits(lowInput));
  }
  if (highInput !== null && highInput !== undefined && String(highInput).trim() !== '' && !isNaN(Number(normalizeLatinDigits(highInput)))) {
    high = Number(normalizeLatinDigits(highInput));
  }

  const parseFromStr = (str?: string | null) => {
    if (!str) return;
    const rawClean = normalizeLatinDigits(str);
    const cleanText = stripLeadingDemographicPrefix(rawClean);

    // Check strict inequality modifiers even if numeric low/high came from DB columns
    const mLess = cleanText.match(/(<=|≤|<|less\s+than)\s*([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)/i);
    const mGreater = cleanText.match(/(>=|≥|>|greater\s+than|more\s+than)\s*([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)/i);

    if (low === null && high === null) {
      // e.g. "70 - 110" or "70 to 110" or "70 – 110"
      const mRange = cleanText.match(/([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)\s*(?:-|–|—|to)\s*([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)/i);
      if (mRange) {
        low = parseFloat(mRange[1].replace(/,/g, ''));
        high = parseFloat(mRange[2].replace(/,/g, ''));
        return;
      }
    }

    if (mLess) {
      const op = mLess[1].toLowerCase();
      if (high === null) high = parseFloat(mLess[2].replace(/,/g, ''));
      if (op === '<' || op.includes('less')) highExclusive = true;
    }
    if (mGreater) {
      const op = mGreater[1].toLowerCase();
      if (low === null) low = parseFloat(mGreater[2].replace(/,/g, ''));
      if (op === '>' || op.includes('greater') || op.includes('more')) lowExclusive = true;
    }
  };

  if (textInput) {
    parseFromStr(textInput);
  }
  if (low === null && high === null && labelInput) {
    parseFromStr(labelInput);
  }

  return { low, high, lowExclusive, highExclusive };
}

/**
 * Parses numeric bounds and clean display representation for a single diagnostic bracket row.
 */
export function parseBracketRangeBounds(r: StructuredReferenceRangeRow): {
  min: number | null;
  max: number | null;
  minExclusive?: boolean;
  maxExclusive?: boolean;
  isOpenHigh?: boolean;
  isOpenLow?: boolean;
  displayBounds: string;
} {
  let min: number | null = null;
  let max: number | null = null;
  let minExclusive = false;
  let maxExclusive = false;
  let isOpenHigh: boolean | undefined = undefined;
  let isOpenLow: boolean | undefined = undefined;

  const rawMin = r?.min !== undefined && r?.min !== null && r?.min !== '' ? r.min : r?.low;
  const rawMax = r?.max !== undefined && r?.max !== null && r?.max !== '' ? r.max : r?.high;

  if (rawMin !== undefined && rawMin !== null && String(rawMin).trim() !== '') {
    const parsedMin = Number(normalizeLatinDigits(rawMin));
    if (!isNaN(parsedMin)) min = parsedMin;
  }
  if (rawMax !== undefined && rawMax !== null && String(rawMax).trim() !== '') {
    const parsedMax = Number(normalizeLatinDigits(rawMax));
    if (!isNaN(parsedMax)) max = parsedMax;
  }

  const rawText = r?.text ? normalizeLatinDigits(r.text).trim() : '';
  const rawLabel = r?.label ? normalizeLatinDigits(r.label).trim() : '';

  const inspectStr = stripLeadingDemographicPrefix(rawText || rawLabel);
  if (inspectStr) {
    const mLess = inspectStr.match(/(<=|≤|<|less\s+than)\s*([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)/i);
    const mGreater = inspectStr.match(/(>=|≥|>|greater\s+than|more\s+than)\s*([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)/i);

    if (min === null && max === null) {
      const mRange = inspectStr.match(/([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)\s*(?:-|–|—|to)\s*([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)/i);
      if (mRange) {
        min = parseFloat(mRange[1].replace(/,/g, ''));
        max = parseFloat(mRange[2].replace(/,/g, ''));
      } else {
        if (mLess) {
          max = parseFloat(mLess[2].replace(/,/g, ''));
          isOpenLow = true;
        }
        if (mGreater) {
          min = parseFloat(mGreater[2].replace(/,/g, ''));
          isOpenHigh = true;
        }
      }
    }

    if (mLess) {
      const op = mLess[1].toLowerCase();
      if (op === '<' || op.includes('less')) maxExclusive = true;
    }
    if (mGreater) {
      const op = mGreater[1].toLowerCase();
      if (op === '>' || op.includes('greater') || op.includes('more')) minExclusive = true;
    }
  }

  if (min !== null && max === null) isOpenHigh = true;
  if (min === null && max !== null) isOpenLow = true;

  // Format displayBounds cleanly
  let cleanText = rawText;
  if (cleanText && rawLabel && cleanText.toLowerCase() === rawLabel.toLowerCase()) {
    cleanText = '';
  } else if (cleanText && rawLabel && cleanText.toLowerCase().startsWith(rawLabel.toLowerCase())) {
    const stripped = cleanText.slice(rawLabel.length).replace(/^[\s:：\-–—]+/, '').trim();
    if (stripped) cleanText = stripped;
  }

  let displayBounds = '';
  const isDiabeticOpenHigh =
    min !== null &&
    max !== null &&
    max >= 20 &&
    (rawLabel.toLowerCase().includes('diabet') || rawLabel.includes('سكري')) &&
    (cleanText.includes('>=') || cleanText.includes('≥') || cleanText.includes('>'));

  if (isDiabeticOpenHigh) {
    displayBounds = cleanText;
  } else if (cleanText) {
    // Check if user updated explicit min/max in catalog while text still holds stale A - B numbers
    const mTextRange = cleanText.match(/^([0-9]+(?:\.[0-9]+)?)\s*(?:-|–|—|to)\s*([0-9]+(?:\.[0-9]+)?)$/i);
    if (mTextRange && min !== null && max !== null) {
      const tLow = parseFloat(mTextRange[1]);
      const tHigh = parseFloat(mTextRange[2]);
      if (tLow !== min || tHigh !== max) {
        displayBounds = `${min} - ${max}`;
      } else {
        displayBounds = cleanText;
      }
    } else {
      displayBounds = cleanText;
    }
  } else if (min !== null && max !== null) {
    displayBounds = `${min} - ${max}`;
  } else if (min !== null && max === null) {
    displayBounds = `>= ${min}`;
  } else if (min === null && max !== null) {
    displayBounds = `< ${max}`;
  }

  return {
    min,
    max,
    minExclusive,
    maxExclusive,
    ...(isOpenHigh ? { isOpenHigh: true } : {}),
    ...(isOpenLow ? { isOpenLow: true } : {}),
    displayBounds,
  };
}

/**
 * Parses legacy multi-bracket reference range text (separated by \n, |, or ;)
 * into structured reference range rows.
 * Supports patterns like:
 * - "Non-diabetic: 4.0 - 5.6 | Pre-diabetic: 5.7 - 6.4 | Diabetic: >= 6.5"
 * - "4.0 - 5.6 % (Non-diabetic)\n5.7 - 6.4 % (Pre-diabetic)\n>= 6.5 % (Diabetic)"
 * - "Non-diabetic (4.0 - 5.6) | Pre-diabetic (5.7 - 6.4) | Diabetic (>= 6.5)"
 */
export function parseMultiBracketLegacyText(refRangeText?: string | null): StructuredReferenceRangeRow[] {
  if (!refRangeText || typeof refRangeText !== 'string') return [];
  let segments = refRangeText
    .split(/\r?\n|\||;/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length < 2) {
    if (/\s+\/\s+/.test(refRangeText)) {
      // Split by " / " ONLY at top-level (parenDepth === 0) so parenthetical clinical summaries
      // like "Normal (Pus: 0-4 / RBCs: 0-2 / Prot: Nil)" are never torn apart into unbalanced fragments.
      const slashParts: string[] = [];
      let depth = 0;
      let chunkStart = 0;
      for (let i = 0; i < refRangeText.length; i++) {
        const ch = refRangeText[i];
        if (ch === '(' || ch === '[') {
          depth++;
        } else if (ch === ')' || ch === ']') {
          if (depth > 0) depth--;
        } else if (depth === 0 && ch === '/') {
          const beforeChar = i > 0 ? refRangeText[i - 1] : '';
          const afterChar = i + 1 < refRangeText.length ? refRangeText[i + 1] : '';
          if (/\s/.test(beforeChar) && /\s/.test(afterChar)) {
            const piece = refRangeText.slice(chunkStart, i).trim();
            if (piece) slashParts.push(piece);
            chunkStart = i + 1;
          }
        }
      }
      const tail = refRangeText.slice(chunkStart).trim();
      if (tail) slashParts.push(tail);
      if (slashParts.length >= 2) {
        segments = slashParts;
      }
    }
  }

  if (segments.length < 2) return [];

  const rows: StructuredReferenceRangeRow[] = [];
  for (const seg of segments) {
    let label = '';
    let rangePart = '';

    const colonIdx = seg.indexOf(':');
    if (colonIdx > 0) {
      label = seg.slice(0, colonIdx).trim();
      rangePart = seg.slice(colonIdx + 1).trim();
    } else {
      const parenMatch = seg.match(/^([^()]+)\(([^()]+)\)\s*$/);
      if (parenMatch) {
        const part1 = parenMatch[1].trim();
        const part2 = parenMatch[2].trim();
        const b1 = parseNumericBounds(null, null, part1);
        const b2 = parseNumericBounds(null, null, part2);
        if ((b2.low !== null || b2.high !== null) && b1.low === null && b1.high === null) {
          label = part1;
          rangePart = part2;
        } else if (b1.low !== null || b1.high !== null) {
          rangePart = part1;
          label = part2;
        }
      }
    }

    if (label && rangePart) {
      const bounds = parseNumericBounds(null, null, rangePart);
      if (bounds.low !== null || bounds.high !== null) {
        let cleanText = rangePart;
        if (bounds.low !== null && bounds.high !== null) {
          cleanText = `${bounds.low} - ${bounds.high}`;
        } else if (bounds.low !== null) {
          cleanText = `>= ${bounds.low}`;
        } else if (bounds.high !== null) {
          cleanText = `< ${bounds.high}`;
        }

        let sex: 'M' | 'F' | 'any' = 'any';
        const normLabel = label.toLowerCase();
        const normSeg = seg.toLowerCase();
        if (
          /^(?:male|males|men)\b/.test(normLabel) ||
          normLabel === 'm' ||
          normLabel.includes('ذكر') ||
          normLabel.includes('ذكور') ||
          normLabel.includes('رجال') ||
          normLabel.startsWith('m:') ||
          normLabel.startsWith('m ') ||
          normSeg.includes('(male)') ||
          normSeg.startsWith('m:')
        ) {
          sex = 'M';
        } else if (
          /^(?:female|females|women)\b/.test(normLabel) ||
          isCycleLabel(normLabel) ||
          normLabel === 'f' ||
          normLabel.includes('أنثى') ||
          normLabel.includes('انثى') ||
          normLabel.includes('إناث') ||
          normLabel.includes('اناث') ||
          normLabel.includes('نساء') ||
          normLabel.startsWith('f:') ||
          normLabel.startsWith('f ') ||
          normSeg.includes('(female)') ||
          normSeg.startsWith('f:')
        ) {
          sex = 'F';
        }

        const normalizedLabel = normalizeStandardRangeLabelToEnglish(label);

        rows.push({
          sex,
          label: normalizedLabel,
          min: bounds.low,
          max: bounds.high,
          low: bounds.low,
          high: bounds.high,
          text: cleanText,
        });
      }
    }
  }

  return rows.length >= 2 ? rows : [];
}

const GENERIC_RANGE_LABELS = new Set([
  'للجميع',
  'الجميع',
  'عام',
  'المعدل العام',
  'المعدل العام (general)',
  'المعدل الطبيعي',
  'المعدل الطبيعي العام',
  'الطبيعي للجميع',
  'كلا الجنسين',
  'جميع الأعمار',
  'جميع الاعمار',
  'الكل',
  'general',
  'all',
  'all ages',
  'default',
  'both',
  'both sexes',
  'any',
]);

const STANDARD_ARABIC_RANGE_LABEL_MAP: Record<string, string> = {
  // Generic
  'للجميع': 'General',
  'الجميع': 'General',
  'عام': 'General',
  'المعدل العام': 'General',
  'المعدل العام (General)': 'General',
  'المعدل الطبيعي': 'General',
  'المعدل الطبيعي العام': 'General',
  'الطبيعي للجميع': 'General',
  'كلا الجنسين': 'General',
  'جميع الأعمار': 'General',
  'جميع الاعمار': 'General',
  'الكل': 'General',
  // Male
  'رجال': 'Male',
  'الرجال': 'Male',
  'للرجال': 'Male',
  'ذكور': 'Male',
  'الذكور': 'Male',
  'للذكور': 'Male',
  'ذكر': 'Male',
  'للذكر': 'Male',
  'رجال (Male)': 'Male',
  'الرجال (Male)': 'Male',
  'للرجال (Male)': 'Male',
  'ذكور (Male)': 'Male',
  'الذكور (Male)': 'Male',
  'ذكر (Male)': 'Male',
  'Male (Male)': 'Male',
  // Female
  'نساء': 'Female',
  'النساء': 'Female',
  'للنساء': 'Female',
  'إناث': 'Female',
  'الإناث': 'Female',
  'اناث': 'Female',
  'الاناث': 'Female',
  'للإناث': 'Female',
  'للاناث': 'Female',
  'أنثى': 'Female',
  'انثى': 'Female',
  'للأنثى': 'Female',
  'للانثى': 'Female',
  'نساء (Female)': 'Female',
  'النساء (Female)': 'Female',
  'للنساء (Female)': 'Female',
  'إناث (Female)': 'Female',
  'الإناث (Female)': 'Female',
  'أنثى (Female)': 'Female',
  'Female (Female)': 'Female',
  // Children / Pediatric
  'أطفال': 'Children',
  'اطفال': 'Children',
  'الأطفال': 'Children',
  'الاطفال': 'Children',
  'للأطفال': 'Children',
  'للاطفال': 'Children',
  'طفل': 'Children',
  'للطفل': 'Children',
  'أطفال (Children)': 'Children',
  'الأطفال (Children)': 'Children',
  'Children (Children)': 'Children',
  // Newborn
  'حديثي الولادة': 'Newborn',
  'حديثو الولادة': 'Newborn',
  'لحديثي الولادة': 'Newborn',
  'مواليد': 'Newborn',
  'المواليد': 'Newborn',
  'للمواليد': 'Newborn',
  'خدج': 'Newborn',
  'حديثي الولادة (Newborn)': 'Newborn',
  // Infants
  'رضع': 'Infants',
  'الرضع': 'Infants',
  'للرضع': 'Infants',
  'رضيع': 'Infants',
  'للرضيع': 'Infants',
  'الأطفال الرضع': 'Infants',
  'للأطفال الرضع': 'Infants',
  'رضع (Infants)': 'Infants',
  // Adults
  'بالغين': 'Adults',
  'البالغين': 'Adults',
  'للبالغين': 'Adults',
  'بالغون': 'Adults',
  'البالغون': 'Adults',
  'بالغ': 'Adults',
  'للبالغ': 'Adults',
  'بالغين (Adults)': 'Adults',
  // Elderly
  'كبار السن': 'Elderly',
  'لكبار السن': 'Elderly',
  'المسنين': 'Elderly',
  'للمسنين': 'Elderly',
  'كبار السن (Elderly)': 'Elderly',
  // Pregnancy
  'حوامل': 'Pregnant',
  'الحوامل': 'Pregnant',
  'للحوامل': 'Pregnant',
  'حامل': 'Pregnant',
  'للحامل': 'Pregnant',
  'غير حوامل': 'Non-pregnant',
  'غير الحوامل': 'Non-pregnant',
  'غير حامل': 'Non-pregnant',
  'لغير الحوامل': 'Non-pregnant',
  // Qualitative presets
  'فصيلة الدم والعامل الريسي': 'Blood Group & Rh',
  'فحص الحمل': 'Pregnancy',
  'المناعة والتطعيم': 'Immunity',
};

const STANDARD_ARABIC_RANGE_LABEL_MAP_LOWER: Record<string, string> = Object.fromEntries(
  Object.entries(STANDARD_ARABIC_RANGE_LABEL_MAP).map(([k, v]) => [k.toLowerCase(), v])
);

export function isGenericReferenceRangeLabel(label?: string | null): boolean {
  if (!label) return true;
  const clean = label.trim().replace(/\s+/g, ' ');
  if (!clean) return true;
  const lower = clean.toLowerCase();
  return (
    GENERIC_RANGE_LABELS.has(lower) ||
    clean.includes('جميع الأعمار') ||
    clean.includes('جميع الاعمار')
  );
}

/**
 * Normalizes built-in/standard Arabic reference range category labels (e.g. "للرجال", "للنساء",
 * "رجال", "نساء", "أطفال", "للجميع", "المعدل الطبيعي العام") to canonical English labels,
 * while leaving custom user-authored free-text labels untouched.
 */
export function normalizeStandardRangeLabelToEnglish(label?: string | null): string {
  if (!label) return '';
  const clean = String(label).trim().replace(/\s+/g, ' ');
  if (!clean) return '';

  const exact = STANDARD_ARABIC_RANGE_LABEL_MAP_LOWER[clean.toLowerCase()];
  if (exact) return exact;

  const numberedCat = clean.match(/^فئة\s*(\d+)$/);
  if (numberedCat) {
    return `Category ${numberedCat[1]}`;
  }

  // Collapse duplicated English parentheticals like "Male (Male)"
  const dupParen = clean.match(/^([A-Za-z][A-Za-z\s-]+?)\s*\(\s*\1\s*\)$/i);
  if (dupParen) {
    return dupParen[1].trim();
  }

  return clean;
}

/**
 * Normalizes a single reference range text line (e.g. "للرجال: 13 - 17" or "35 - 80 (للنساء)")
 * when it uses standard built-in Arabic demographic labels, keeping custom free-text verbatim.
 */
export function normalizeStandardRangeLineToEnglish(line?: string | null): string {
  if (!line) return '';
  const clean = String(line).trim();
  if (!clean) return '';

  const colonIdx = clean.indexOf(':');
  if (colonIdx > 0) {
    const rawPrefix = clean.slice(0, colonIdx).trim();
    const rest = clean.slice(colonIdx + 1).trim();
    const mappedPrefix = normalizeStandardRangeLabelToEnglish(rawPrefix);
    if (mappedPrefix !== rawPrefix) {
      if (isGenericReferenceRangeLabel(mappedPrefix)) {
        return rest;
      }
      return rest ? `${mappedPrefix}: ${rest}` : mappedPrefix;
    }
  }

  // Parenthetical standard Arabic label: e.g. "13 - 17 (للرجال)" or "40 - 80 (نساء)"
  const parenReplaced = clean.replace(/\(\s*([^()]+?)\s*\)/g, (full, inner) => {
    const trimmedInner = String(inner).trim();
    const mappedInner = normalizeStandardRangeLabelToEnglish(trimmedInner);
    if (mappedInner !== trimmedInner) {
      if (isGenericReferenceRangeLabel(mappedInner)) return '';
      return `(${mappedInner})`;
    }
    return full;
  }).replace(/\s{2,}/g, ' ').trim();

  return parenReplaced;
}

function isGenericPlaceholderLabel(label?: string | null): boolean {
  return isGenericReferenceRangeLabel(label);
}

function formatBracketDisplay(
  bracket: StructuredReferenceRangeRow,
  totalApplicableCount = 1
): string {
  const lbl = normalizeStandardRangeLabelToEnglish(bracket.label);
  const bBounds = parseBracketRangeBounds(bracket).displayBounds;

  if (lbl && (!isGenericPlaceholderLabel(lbl) || totalApplicableCount > 1)) {
    if (bBounds && !lbl.includes(bBounds)) {
      const hasArabic = /[\u0600-\u06FF]/.test(lbl);
      return hasArabic ? `${lbl} (\u2066${bBounds}\u2069)` : `${lbl} (${bBounds})`;
    }
    return lbl;
  }

  return bBounds || lbl || '';
}

/**
 * Helper to format reference range label and numeric text with strict Bidi isolation.
 * Prevents Arabic labels from flipping numbers like "70 - 140" into "140 - 70 : طبيعي".
 */
export function formatRangeLineBidi(label?: string | null, rangeText?: string | null): string {
  const cleanLabel = (label || '').trim();
  const cleanRange = (rangeText || '').trim();
  if (!cleanLabel) return cleanRange;
  if (!cleanRange) return cleanLabel;
  // Use Left-To-Right Isolate (\u2066) and Pop Directional Isolate (\u2069) around the numeric range
  return `${cleanLabel}: \u2066${cleanRange}\u2069`;
}

function hasExplicitAgeConstraint(r: { ageMin?: number | null; ageMax?: number | null }): boolean {
  const hasMin = r.ageMin != null && Number(r.ageMin) > 0;
  const hasMax = r.ageMax != null;
  return hasMin || hasMax;
}

function computeRangeAgeSpanDays(r: { ageMin?: number | null; ageMax?: number | null; ageUnit?: string | null }): number {
  if (!hasExplicitAgeConstraint(r)) return Infinity;
  const unit = String(r.ageUnit || 'years').toLowerCase();
  const mult = unit === 'days' ? 1 : unit === 'months' ? 30.4375 : 365.25;
  const minD = r.ageMin != null ? Number(r.ageMin) * mult : 0;
  const maxD = r.ageMax != null ? Number(r.ageMax) * mult : 120 * 365.25;
  const span = maxD - minD;
  return Number.isFinite(span) && span >= 0 ? span : Infinity;
}

function hasAnyPatientAge(patient?: PatientRangeContext): boolean {
  if (!patient) return false;
  return (
    patient.birthDate != null ||
    (patient.age !== undefined && patient.age !== null && patient.age !== '') ||
    (patient.ageYears !== undefined && patient.ageYears !== null && patient.ageYears !== '') ||
    (patient.ageMonths !== undefined && patient.ageMonths !== null && patient.ageMonths !== '') ||
    (patient.ageDays !== undefined && patient.ageDays !== null && patient.ageDays !== '')
  );
}

/**
 * Identifies conditional pregnancy/gestational/trimester reference brackets
 * (excluding explicit non-pregnant baselines like "Non-pregnant" / "غير حامل").
 * Such brackets must NOT override general/non-pregnant baselines for female patients
 * unless explicitly selected via `patient.selectedCategoryLabel`.
 */
export function isPregnancyOnlyRangeLabel(label?: string | null): boolean {
  if (!label) return false;
  const clean = String(label).trim();
  if (!clean) return false;
  const lower = clean.toLowerCase();
  if (
    /\bnon[\s-]*pregnant\b|\bnot\s+pregnant\b|\bnon[\s-]*pregnancy\b/.test(lower) ||
    /(?:ل?غير\s*(?:ال)?حامل|ل?غير\s*(?:ال)?حوامل)/.test(clean)
  ) {
    return false;
  }
  return (
    /\bpregnant\b|\bpregnancy\b|\bgestational\b|\btrimester\b/.test(lower) ||
    /(?:^|[\s(:\/-])(?:لل|ال|ل)?حامل(?:$|[\s):\/-])|(?:^|[\s(:\/-])(?:لل|ال|ل)?حوامل(?:$|[\s):\/-])/.test(clean)
  );
}

// A specimen value cannot determine a patient's cycle, sampling time or exposure.
function isCycleLabel(label: string): boolean {
  return /\b(?:follicular|luteal|mid[\s-]*cycle|ovulat(?:ion|ory)|(?:pre|post)?[\s.-]*menopaus(?:e|al))\b|جريب|تبويض|إباضة|اباضة|أصفري|انقطاع الطمث|سن اليأس/i.test(label);
}

function needsContext(rows: StructuredReferenceRangeRow[]): boolean {
  return rows.length > 1 && rows.some(({ label }) =>
    isCycleLabel(label || '') ||
    /\b(?:morning|evening|afternoon|smokers?|supine|upright|standing|seated|fasting sample|posture)\b|صباح|مساء|مدخن/i.test(label || '') ||
    /^(?:\d+\s*h|HbA2?|HbF|activity|mass|[<>]\s*\d+y|mg\/dL|nmol\/L)$/i.test(label || '') ||
    isPregnancyOnlyRangeLabel(label)
  );
}

function collectConditionGroups(rows: StructuredReferenceRangeRow[]): ConditionGroup[] {
  const groups = new Set<ConditionGroup>();
  for (const row of rows) {
    const meta = inferRangeConditionMeta(row, rows);
    if (meta.kind === 'CONDITION' && meta.group) {
      groups.add(meta.group);
    }
  }
  return Array.from(groups);
}

function patientRanges(
  rows: StructuredReferenceRangeRow[],
  patient?: PatientRangeContext
): StructuredReferenceRangeRow[] {
  const gender = normalizeClinicalGender(patient?.gender);
  const sex = gender === 'MALE' ? 'M' : gender === 'FEMALE' ? 'F' : null;
  const hasAge = hasAnyPatientAge(patient);
  const date = patient?.targetDate ? new Date(patient.targetDate) : undefined;
  const hasUnboundedAdultRows = rows.some((r) => r.ageMax == null);
  let candidates = rows.filter((row) => {
    if (row.sex && row.sex !== 'any' && row.sex.toUpperCase() !== sex) return false;
    if (!hasAge && row.ageMax != null && hasUnboundedAdultRows) return false;
    return !hasAge || isAgeWithinRange(row, patient!, date);
  });

  // A specific child/pediatric interval takes precedence over unbounded adult sex rows (e.g. 17-OHP, FSH/LH/E2).
  if (
    hasAge &&
    candidates.some(
      (row) => row.ageMax != null && /^(?:children|pediatric|newborn|infant|أطفال)/i.test(row.label || '')
    )
  ) {
    candidates = candidates.filter((row) => row.ageMin != null || row.ageMax != null);
  }

  const selection = patient?.selectedCategoryLabel?.trim().toLowerCase();
  if (selection) {
    const selected = candidates.filter((r) => r.label?.trim().toLowerCase() === selection);
    if (selected.length) candidates = selected;
  }

  const ctx = parseSampleClinicalContext(patient?.clinicalContext);
  const hasActivePregnancyCtx = Boolean(
    ctx && ((ctx.pregnancyStatus && ctx.pregnancyStatus !== 'NON_PREGNANT') || ctx.gestationalWeeks != null)
  );
  const hasActiveAnticoagCtx = Boolean(
    ctx && (ctx.anticoagulantTherapy === 'WARFARIN_STANDARD' || ctx.anticoagulantTherapy === 'MECHANICAL_VALVE')
  );

  // Apply structured SampleClinicalContext when no explicit manual category override was passed
  if (ctx && !selection && candidates.length > 1) {
    const annotated = candidates.map((row) => ({
      row,
      meta: inferRangeConditionMeta(row, candidates),
    }));

    let narrowed: StructuredReferenceRangeRow[] | null = null;

    // 1. Active Pregnancy status (overrides menstrual phases on tests like Progesterone/PRG, and activates pregnancy ranges on TSH/Hb/PRL/D-Dimer/Fibrinogen/FBS)
    if (hasActivePregnancyCtx) {
      const pregRows = annotated.filter(
        ({ meta }) => meta.kind === 'CONDITION' && meta.group === 'PREGNANCY' && meta.code !== 'NON_PREGNANT'
      );
      if (pregRows.length > 0) {
        // Prefer exact gestational-week row when gestationalWeeks is provided
        if (ctx.gestationalWeeks != null) {
          const weekMatched = pregRows
            .filter(({ meta }) => meta.code === 'GESTATIONAL_WEEK' && doesConditionRowMatchContext(meta, ctx))
            .map((x) => x.row);
          if (weekMatched.length > 0) {
            narrowed = weekMatched;
          }
        }
        if (!narrowed) {
          const exactMatched = pregRows
            .filter(({ meta }) => doesConditionRowMatchContext(meta, ctx))
            .map((x) => x.row);
          if (exactMatched.length > 0) {
            narrowed = exactMatched;
          }
        }
      }
    }

    // 2. Menstrual Cycle Phase (FSH, LH, E2, PRG, PROG, 17-OHP)
    if (!narrowed && ctx.menstrualPhase) {
      const cycleMatched = annotated
        .filter(
          ({ meta }) =>
            meta.kind === 'CONDITION' &&
            meta.group === 'MENSTRUAL_PHASE' &&
            doesConditionRowMatchContext(meta, ctx)
        )
        .map((x) => x.row);
      if (cycleMatched.length > 0) {
        narrowed = cycleMatched;
      }
    }

    // 3. Sampling Time (Morning AM / Evening PM for Cortisol, ACTH)
    if (!narrowed && ctx.samplingTime) {
      const timeMatched = annotated
        .filter(
          ({ meta }) =>
            meta.kind === 'CONDITION' &&
            meta.group === 'SAMPLING_TIME' &&
            doesConditionRowMatchContext(meta, ctx)
        )
        .map((x) => x.row);
      if (timeMatched.length > 0) {
        narrowed = timeMatched;
      }
    }

    // 4. Lifestyle / Anticoagulant Therapy / Posture (CEA, INR/PT, Aldosterone, Renin)
    if (!narrowed && ctx.smokingStatus) {
      const smokeMatched = annotated
        .filter(
          ({ meta }) =>
            meta.kind === 'CONDITION' &&
            meta.group === 'LIFESTYLE_THERAPY' &&
            (meta.code === 'SMOKER' || meta.code === 'NON_SMOKER') &&
            doesConditionRowMatchContext(meta, ctx)
        )
        .map((x) => x.row);
      if (smokeMatched.length > 0) {
        narrowed = smokeMatched;
      }
    }

    if (!narrowed && hasActiveAnticoagCtx) {
      const coagMatched = annotated
        .filter(
          ({ meta }) =>
            meta.kind === 'CONDITION' &&
            meta.group === 'LIFESTYLE_THERAPY' &&
            (meta.code === 'ANTICOAG_STANDARD' || meta.code === 'ANTICOAG_VALVE') &&
            doesConditionRowMatchContext(meta, ctx)
        )
        .map((x) => x.row);
      if (coagMatched.length > 0) {
        narrowed = coagMatched;
      }
    }

    if (!narrowed && ctx.posture) {
      const postureMatched = annotated
        .filter(
          ({ meta }) =>
            meta.kind === 'CONDITION' &&
            meta.group === 'LIFESTYLE_THERAPY' &&
            (meta.code === 'UPRIGHT' || meta.code === 'SUPINE') &&
            doesConditionRowMatchContext(meta, ctx)
        )
        .map((x) => x.row);
      if (postureMatched.length > 0) {
        narrowed = postureMatched;
      }
    }

    if (narrowed && narrowed.length > 0) {
      candidates = narrowed;
    }
  }

  // Therapy targets, pregnancy brackets, and risk-specific goals must never be inferred from the result alone.
  const keepPregnancy = Boolean(selection && isPregnancyOnlyRangeLabel(selection)) || hasActivePregnancyCtx;
  const keepTherapeutic = Boolean(selection && /^therapeutic\b/i.test(selection)) || hasActiveAnticoagCtx;
  const keepHighRisk = Boolean(selection && /^optimal for high risk\b/i.test(selection));

  const baseline = candidates.filter((r) => {
    const lbl = r.label?.trim() || '';
    if (!keepPregnancy && isPregnancyOnlyRangeLabel(lbl)) return false;
    if (!keepTherapeutic && /^therapeutic\b/i.test(lbl)) return false;
    if (!keepHighRisk && /^optimal for high risk\b/i.test(lbl)) return false;
    return true;
  });
  if (baseline.length) candidates = baseline;
  if (candidates.length <= 1) return candidates;

  // Missing age must not select a cycle or sampling time by the narrowest span.
  if (!hasAge && needsContext(candidates)) return candidates;
  const specificity = (row: StructuredReferenceRangeRow) =>
    (row.sex && row.sex !== 'any' ? 2 : 0) + (hasExplicitAgeConstraint(row) ? 1 : 0);
  const best = Math.max(...candidates.map(specificity));
  let narrowed = candidates.filter((r) => specificity(r) === best);
  const span = Math.min(...narrowed.map(computeRangeAgeSpanDays));
  if (Number.isFinite(span)) {
    narrowed = narrowed.filter((r) => Math.abs(computeRangeAgeSpanDays(r) - span) < 0.01);
  }

  // Preserve non-baseline diagnostic tiers (e.g. Prediabetic / Predibetic / Diabetic) compatible
  // with the patient even when sex or age bounds were customized only on the Normal baseline row.
  if (narrowed.length < candidates.length) {
    const narrowedLabels = new Set(
      narrowed.map((r) => String(r.label || '').trim().toLowerCase()).filter(Boolean)
    );
    const hasNonNormalDiagnosticTier = candidates.some((r) => {
      const meta = inferRangeConditionMeta(r, candidates);
      return meta.kind === 'DIAGNOSTIC_TIER' && !isNormalcyLabel(r.label);
    });
    if (hasNonNormalDiagnosticTier) {
      const keptSet = new Set(narrowed);
      for (const r of candidates) {
        if (keptSet.has(r)) continue;
        const meta = inferRangeConditionMeta(r, candidates);
        const lblKey = String(r.label || '').trim().toLowerCase();
        if (
          meta.kind === 'DIAGNOSTIC_TIER' &&
          !isNormalcyLabel(r.label) &&
          (!lblKey || !narrowedLabels.has(lblKey))
        ) {
          keptSet.add(r);
        }
      }
      if (keptSet.size > narrowed.length) {
        return candidates.filter((r) => keptSet.has(r));
      }
    }
  }

  return narrowed;
}

/**
 * Filters a test's structured reference ranges to only those compatible with the patient's
 * sex and age (and excludes pregnancy-only rows for males/children or non-pregnant contexts
 * when non-pregnancy rows exist). Used for clean screen/print display without leaking
 * opposite-sex brackets (e.g. "Men: 1 - 11" on a female FSH report).
 */
export function filterRangesForPatientDisplay<T extends StructuredReferenceRangeRow>(
  ranges: T[] | null | undefined,
  patient?: PatientRangeContext
): T[] {
  if (!Array.isArray(ranges) || ranges.length === 0) return [];
  const gender = normalizeClinicalGender(patient?.gender);
  const sex: 'M' | 'F' | null = gender === 'MALE' ? 'M' : gender === 'FEMALE' ? 'F' : null;
  const hasAge = hasAnyPatientAge(patient);
  const date = patient?.targetDate ? new Date(patient.targetDate) : undefined;

  let filtered = ranges.filter((row) => {
    if (sex && row.sex && row.sex !== 'any' && row.sex.toUpperCase() !== sex) return false;
    if (hasAge && patient && !isAgeWithinRange(row as any, patient, date)) return false;
    return true;
  });

  if (
    hasAge &&
    filtered.some(
      (row) => row.ageMax != null && /^(?:children|pediatric|newborn|infant|أطفال)/i.test(row.label || '')
    )
  ) {
    const bounded = filtered.filter((row) => row.ageMin != null || row.ageMax != null);
    if (bounded.length > 0) filtered = bounded;
  }

  // If patient is male or pediatric, strip any pregnancy-only rows that might have sex='any'
  const ctx = parseSampleClinicalContext(patient?.clinicalContext);
  const hasActivePregnancyCtx = Boolean(
    ctx && ((ctx.pregnancyStatus && ctx.pregnancyStatus !== 'NON_PREGNANT') || ctx.gestationalWeeks != null)
  );
  if (sex === 'M' || (hasAge && filtered.every((r) => r.ageMax != null && Number(r.ageMax) < 12 && (r.ageUnit || 'years') === 'years'))) {
    const nonPreg = filtered.filter((r) => !isPregnancyOnlyRangeLabel(r.label));
    if (nonPreg.length > 0) filtered = nonPreg;
  } else if (hasActivePregnancyCtx) {
    // If pregnancy is explicitly selected and test has pregnancy rows, keep the matching pregnancy row(s)
    const pregMatched = filtered.filter((r) => {
      const meta = inferRangeConditionMeta(r, filtered);
      return meta.kind === 'CONDITION' && meta.group === 'PREGNANCY' && meta.code !== 'NON_PREGNANT' && doesConditionRowMatchContext(meta, ctx);
    });
    if (pregMatched.length > 0) {
      return pregMatched;
    }
  }

  return filtered.length > 0 ? filtered : ranges;
}

export function matchPatientReferenceRange(
  ranges: any[],
  patient?: PatientRangeContext
): any | null {
  if (!Array.isArray(ranges) || !ranges.length) return null;
  const candidates = patientRanges(ranges, patient);
  return needsContext(candidates) ? null : candidates[0] ?? null;
}

/**
 * Known clinical cut-offs for calculated lipid panels when not explicitly stored in catalog row.
 */
const CALCULATED_LIPID_CUTOFFS: Record<string, { low: number | null; high: number | null; display: string }> = {
  LDL: { low: null, high: 100, display: '< 100 mg/dL (Optimal)' },
  VLDL: { low: null, high: 30, display: '< 30 mg/dL' },
  'NON-HDL': { low: null, high: 130, display: '< 130 mg/dL' },
  'TC/HDL': { low: null, high: 5.0, display: '< 5.0 (Optimal: < 4.0)' },
  'LDL/HDL': { low: null, high: 3.5, display: '< 3.5 (Optimal: < 3.0)' },
};

/**
 * Checks whether a bracket label represents a standard baseline / normalcy state.
 */
export function isNormalcyLabel(label?: string | null): boolean {
  if (!label) return false;
  const lower = label.trim().toLowerCase();
  if (
    lower.includes('pre-') ||
    lower.includes('pre ') ||
    /\bpre[\s-]*diab?e?t/i.test(lower) ||
    lower.includes('ما قبل') ||
    lower.includes('ماقبل') ||
    lower.includes('insufficient') ||
    lower.includes('deficient') ||
    lower.includes('نقص') ||
    lower.includes('قصور') ||
    lower.includes('borderline') ||
    lower.includes('حدي') ||
    lower.includes('abnormal') ||
    lower.includes('غير طبيعي') ||
    lower.includes('غير سليم') ||
    /\bnon[\s-]*immune\b/.test(lower) ||
    /\bnon[\s-]*protective\b/.test(lower) ||
    lower.includes('susceptible') ||
    lower.includes('high risk') ||
    lower.includes('moderate risk') ||
    lower.includes('average risk') ||
    lower.includes('high fragmentation')
  ) {
    return false;
  }
  return (
    lower.includes('normal') ||
    lower.includes('non-diabetic') ||
    lower.includes('non diabetic') ||
    lower.includes('nondiabetic') ||
    lower.includes('طبيعي') ||
    lower.includes('سليم') ||
    lower.includes('optimal') ||
    lower.includes('مثالي') ||
    lower.includes('desirable') ||
    lower.includes('sufficient') ||
    lower.includes('كافي') ||
    lower.includes('negative') ||
    lower.includes('سلبي') ||
    lower.includes('غير مصاب') ||
    lower.includes('غير سكري') ||
    /\bimmune\b/.test(lower) ||
    lower.includes('vaccine protected') ||
    lower.includes('low risk') ||
    lower.includes('low fragmentation')
  );
}

/**
 * Dynamically resolves the baseline normal reference bounds AND the matching diagnostic bracket
 * for a given test, patient demographic context, and entered result value.
 */
export function resolveDynamicReferenceRange(
  test: EvaluableTestRangeInput | null | undefined,
  patient?: PatientRangeContext,
  resultValue?: string | number | null
): {
  low: number | null;
  high: number | null;
  lowExclusive?: boolean;
  highExclusive?: boolean;
  text: string | null;
  matchedLabel: string | null;
  baselineRange: StructuredReferenceRangeRow | null;
  matchedBracket: StructuredReferenceRangeRow | null;
  requiresClinicalContext?: boolean;
  missingConditionGroups?: ConditionGroup[];
  appliedConditionLabel?: string | null;
  applicableRanges?: StructuredReferenceRangeRow[];
} {
  if (!test || typeof test !== 'object') {
    return {
      low: null,
      high: null,
      lowExclusive: false,
      highExclusive: false,
      text: null,
      matchedLabel: null,
      baselineRange: null,
      matchedBracket: null,
    };
  }

  const normSex = normalizeClinicalGender(patient?.gender);
  const pSex: 'M' | 'F' | null = normSex === 'MALE' ? 'M' : normSex === 'FEMALE' ? 'F' : null;

  const rawRanges: StructuredReferenceRangeRow[] = Array.isArray(test.referenceRanges)
    ? test.referenceRanges
    : [];

  let applicable = patientRanges(rawRanges, patient);

  const legacyTextField =
    test.refRangeText ?? test.refDisplay ?? test.rangeText ?? test.text ?? null;

  let hasRanges = rawRanges.length > 0;
  if (legacyTextField && (!hasRanges || (applicable.length === 1 && isGenericPlaceholderLabel(applicable[0].label)))) {
    const legacy = parseMultiBracketLegacyText(legacyTextField);
    if (legacy.length >= 2) {
      applicable = patientRanges(legacy, patient);
      hasRanges = true;
    }
  }

  // Some catalog entries already identify the sampling time or measurement unit.
  if (applicable.length > 1 && !patient?.selectedCategoryLabel) {
    const code = String(test.code ?? test.testCode ?? '').toUpperCase();
    const unit = String(test.unit || '').trim().toLowerCase();
    const morning = code === 'CORT-AM' && applicable.every(r => /^(?:morning|evening)\b/i.test(r.label || ''));
    const byContext = applicable.filter(r =>
      morning ? /^morning\b/i.test(r.label || '') : unit && r.label?.trim().toLowerCase() === unit
    );
    if (byContext.length === 1) applicable = byContext;
  }

  // Never fall back to the opposite sex, an incompatible age or the first phase.
  if (hasRanges && (!applicable.length || needsContext(applicable))) {
    const missingGroups = applicable.length ? collectConditionGroups(applicable) : [];
    return {
      low: null, high: null, matchedLabel: null, baselineRange: null, matchedBracket: null,
      requiresClinicalContext: applicable.length > 0,
      missingConditionGroups: missingGroups,
      appliedConditionLabel: null,
      applicableRanges: applicable,
      text: applicable.length
        ? 'Context required — ' + applicable.map((r) => formatBracketDisplay(r, applicable.length)).join(' • ')
        : 'No applicable reference range',
    };
  }

  let baselineRange: StructuredReferenceRangeRow | null = null;
  if (applicable.length >= 1) {
    if (patient?.selectedCategoryLabel) {
      const sel = patient.selectedCategoryLabel.trim().toLowerCase();
      baselineRange =
        applicable.find((r) => (r.label || '').trim().toLowerCase() === sel) || null;
    }
    if (!baselineRange) {
      baselineRange = applicable.find((r) => isNormalcyLabel(r.label)) || applicable[0];
    }
  }

  // Parse numeric value from resultValue using unified clinical parser
  let num: number | null = null;
  if (resultValue !== undefined && resultValue !== null && String(resultValue).trim() !== '') {
    const cleanVal = normalizeLatinDigits(String(resultValue)).trim();
    const lowerVal = cleanVal.toLowerCase();
    if (
      cleanVal &&
      cleanVal !== '-' &&
      lowerVal !== 'pending' &&
      !lowerVal.includes('not calculated') &&
      !lowerVal.includes('غير صالح')
    ) {
      const parsedVal = parseClinicalNumericValue(cleanVal);
      if (parsedVal.isNumeric && parsedVal.value !== null) {
        num = parsedVal.value;
      }
    }
  }

  if (applicable.length >= 1) {
    let matchedBracket: StructuredReferenceRangeRow | null = null;

    if (patient?.selectedCategoryLabel) {
      const sel = patient.selectedCategoryLabel.trim().toLowerCase();
      matchedBracket =
        applicable.find((r) => (r.label || '').trim().toLowerCase() === sel) || null;
    }

    if (!matchedBracket && num !== null) {
      const items = applicable.map((row) => ({
        row,
        bounds: parseBracketRangeBounds(row),
      }));

      // 1. Direct inclusion in bracket bounds (respecting strict < / > vs inclusive <= / >=)
      for (const item of items) {
        const { min, max, minExclusive, maxExclusive } = item.bounds;
        if (min === null && max === null) continue;
        const meetsMin = min === null || (minExclusive ? num > min : num >= min);
        const meetsMax = max === null || (maxExclusive ? num < max : num <= max);
        if (meetsMin && meetsMax) {
          matchedBracket = item.row;
          break;
        }
      }

      // 2. Handle minor gaps between adjacent brackets or out-of-range extremes across multiple brackets
      if (!matchedBracket && items.length > 1) {
        const boundedItems = items.filter(
          (it) => it.bounds.min !== null || it.bounds.max !== null
        );
        if (boundedItems.length > 0) {
          const sorted = [...boundedItems].sort((a, b) => {
            const aMin = a.bounds.min ?? -Infinity;
            const bMin = b.bounds.min ?? -Infinity;
            if (aMin !== bMin) return aMin - bMin;
            const aMax = a.bounds.max ?? Infinity;
            const bMax = b.bounds.max ?? Infinity;
            return aMax - bMax;
          });

          const first = sorted[0];
          const last = sorted[sorted.length - 1];

          if (first.bounds.min !== null && num < first.bounds.min) {
            if (!isNormalcyLabel(first.row.label)) {
              matchedBracket = first.row;
            }
          } else if (last.bounds.max !== null && num > last.bounds.max) {
            if (!isNormalcyLabel(last.row.label)) {
              matchedBracket = last.row;
            }
          } else {
            for (let i = 0; i < sorted.length - 1; i++) {
              const prev = sorted[i];
              const curr = sorted[i + 1];
              if (
                prev.bounds.max !== null &&
                curr.bounds.min !== null &&
                num > prev.bounds.max &&
                num < curr.bounds.min
              ) {
                const distPrev = Math.abs(num - prev.bounds.max);
                const distCurr = Math.abs(curr.bounds.min - num);
                const candidate = distCurr <= distPrev ? curr.row : prev.row;
                if (isNormalcyLabel(candidate.label) && !isNormalcyLabel(curr.row.label)) {
                  matchedBracket = curr.row;
                } else if (isNormalcyLabel(candidate.label) && !isNormalcyLabel(prev.row.label)) {
                  matchedBracket = prev.row;
                } else {
                  matchedBracket = candidate;
                }
                break;
              }
            }
          }
        }
      }
    }

    const hasMultiTierDiagnosticRows =
      applicable.length > 1 &&
      applicable.some(
        (r) => !isNormalcyLabel(r.label) && inferRangeConditionMeta(r, applicable).kind === 'DIAGNOSTIC_TIER'
      );

    const activeBracket = matchedBracket || baselineRange || applicable[0];
    const effectiveMatchedBracket =
      matchedBracket ||
      (num !== null && hasMultiTierDiagnosticRows ? null : activeBracket);
    const baseBounds = baselineRange
      ? parseBracketRangeBounds(baselineRange)
      : parseBracketRangeBounds(activeBracket);

    const formattedText =
      formatBracketDisplay(activeBracket, applicable.length) ||
      (legacyTextField ? String(legacyTextField).trim() : null);

    const rawLabel =
      normalizeStandardRangeLabelToEnglish((effectiveMatchedBracket ?? activeBracket)?.label) || null;
    const matchedLabel =
      effectiveMatchedBracket && rawLabel && (!isGenericPlaceholderLabel(rawLabel) || applicable.length > 1)
        ? rawLabel
        : null;

    const activeMeta = inferRangeConditionMeta(activeBracket, rawRanges.length ? rawRanges : applicable);
    const parsedCtx = parseSampleClinicalContext(patient?.clinicalContext);
    const appliedConditionLabel =
      activeMeta.kind === 'CONDITION' && activeMeta.group && (parsedCtx || patient?.selectedCategoryLabel)
        ? formatClinicalContextForReport(parsedCtx, [activeMeta.group]) ||
          (patient?.selectedCategoryLabel ? matchedLabel : null)
        : null;

    return {
      low: baseBounds.min,
      high: baseBounds.max,
      lowExclusive: !!baseBounds.minExclusive,
      highExclusive: !!baseBounds.maxExclusive,
      text: formattedText,
      matchedLabel,
      baselineRange,
      matchedBracket: effectiveMatchedBracket,
      requiresClinicalContext: false,
      missingConditionGroups: [],
      appliedConditionLabel,
      applicableRanges: applicable,
    };
  }

  // Fallback to explicit legacy fields on test object
  const isFemale = pSex === 'F';
  const isMale = pSex === 'M';
  const genderSpecificLow = isFemale
    ? (test.normalFemaleLow ?? test.normalMaleLow)
    : isMale
      ? (test.normalMaleLow ?? test.normalFemaleLow)
      : null;
  const genderSpecificHigh = isFemale
    ? (test.normalFemaleHigh ?? test.normalMaleHigh)
    : isMale
      ? (test.normalMaleHigh ?? test.normalFemaleHigh)
      : null;

  const lowField =
    (pSex ? genderSpecificLow : null) ??
    test.refRangeLow ??
    test.low ??
    genderSpecificLow ??
    test.normalMaleLow ??
    test.normalFemaleLow;
  const highField =
    (pSex ? genderSpecificHigh : null) ??
    test.refRangeHigh ??
    test.high ??
    genderSpecificHigh ??
    test.normalMaleHigh ??
    test.normalFemaleHigh;
  const textField = legacyTextField ? String(legacyTextField).trim() : null;

  const parsed = parseNumericBounds(lowField, highField, textField);
  let low = parsed.low;
  let high = parsed.high;
  let lowExclusive = !!parsed.lowExclusive;
  let highExclusive = !!parsed.highExclusive;
  let text =
    textField ||
    (low !== null && high !== null
      ? `${low} - ${high}`
      : low !== null
        ? `>= ${low}`
        : high !== null
          ? `< ${high}`
          : null);

  // Special check for calculated lipid panel aliases by code or catalog ID
  if (low === null && high === null) {
    const code = String(test.code || test.testCode || test.id || '')
      .toUpperCase()
      .trim();
    if (code === 'VLDL' || code.includes('VLDL')) {
      low = CALCULATED_LIPID_CUTOFFS['VLDL'].low;
      high = CALCULATED_LIPID_CUTOFFS['VLDL'].high;
      highExclusive = true;
      text = text || CALCULATED_LIPID_CUTOFFS['VLDL'].display;
    } else if (code.includes('LDL/HDL')) {
      low = CALCULATED_LIPID_CUTOFFS['LDL/HDL'].low;
      high = CALCULATED_LIPID_CUTOFFS['LDL/HDL'].high;
      highExclusive = true;
      text = text || CALCULATED_LIPID_CUTOFFS['LDL/HDL'].display;
    } else if (code.includes('TC/HDL') || code.includes('CHOL/HDL')) {
      low = CALCULATED_LIPID_CUTOFFS['TC/HDL'].low;
      high = CALCULATED_LIPID_CUTOFFS['TC/HDL'].high;
      highExclusive = true;
      text = text || CALCULATED_LIPID_CUTOFFS['TC/HDL'].display;
    } else if (code.includes('NON-HDL') || code.includes('NONHDL')) {
      low = CALCULATED_LIPID_CUTOFFS['NON-HDL'].low;
      high = CALCULATED_LIPID_CUTOFFS['NON-HDL'].high;
      highExclusive = true;
      text = text || CALCULATED_LIPID_CUTOFFS['NON-HDL'].display;
    } else if (
      code === 'LDL' ||
      code === 'LDL-C' ||
      code === 'CALC-LDL' ||
      code.includes('LDL_CHOLESTEROL')
    ) {
      low = CALCULATED_LIPID_CUTOFFS['LDL'].low;
      high = CALCULATED_LIPID_CUTOFFS['LDL'].high;
      highExclusive = true;
      text = text || CALCULATED_LIPID_CUTOFFS['LDL'].display;
    }
  }

  return {
    low,
    high,
    lowExclusive,
    highExclusive,
    text,
    matchedLabel: null,
    baselineRange: null,
    matchedBracket: null,
  };
}

/**
 * Central pure function to classify a test result against its reference ranges.
 *
 * @param val The measured or calculated test value (e.g. 145, "145", "< 50", "Positive")
 * @param testOrRange Test entity, reference range object, or bounds definition
 * @param patient Optional patient demographic context (sex, age, birthDate) for multi-range selection
 */
export function classifyResultRange(
  val: any,
  testOrRange?: any,
  patient?: PatientRangeContext
): RangeClassificationResult {
  const dynamicResolved = resolveDynamicReferenceRange(testOrRange, patient, val);

  const normalResult: RangeClassificationResult = {
    flag: 'NORMAL',
    status: 'NORMAL',
    displayFlag: '',
    badgeText: 'Normal',
    arrow: '',
    arrowSymbol: '',
    arrowSvg: '',
    color: '',
    uiColor: '',
    bgColor: '',
    isHigh: false,
    isLow: false,
    isAbnormal: false,
    lowBound: dynamicResolved.low,
    highBound: dynamicResolved.high,
    matchedRangeText: dynamicResolved.text,
    matchedCategoryLabel: dynamicResolved.matchedBracket?.label
      ? dynamicResolved.matchedBracket.label.trim()
      : dynamicResolved.matchedLabel,
    patientStateSummary: null,
    requiresClinicalContext: !!dynamicResolved.requiresClinicalContext,
    missingConditionGroups: dynamicResolved.missingConditionGroups || [],
    appliedConditionLabel: dynamicResolved.appliedConditionLabel ?? null,
    applicableRanges: dynamicResolved.applicableRanges,
  };

  if (val === null || val === undefined) {
    return { ...normalResult, flag: 'NONE', badgeText: '', patientStateSummary: null };
  }

  const cleanStr = normalizeLatinDigits(String(val)).trim();
  if (
    !cleanStr ||
    cleanStr === '-' ||
    cleanStr.toLowerCase() === 'pending' ||
    cleanStr.toLowerCase().includes('not calculated') ||
    cleanStr.toLowerCase().includes('غير صالح')
  ) {
    return { ...normalResult, flag: 'NONE', patientStateSummary: null };
  }

  // Pure Qualitative Check: if completely non-numeric without numeric comparison operator (<, <=, >, >=, ≤, ≥)
  // Per spec: "No flag for qualitative/non-numeric results or tests with no reference range."
  const parsedInput = parseClinicalNumericValue(cleanStr);
  const operator = parsedInput.operator;
  const num = parsedInput.value;

  if (!parsedInput.isNumeric || num === null || isNaN(num)) {
    // Pure text or qualitative result -> never flagged as HIGH/LOW
    return { ...normalResult, flag: 'NONE', patientStateSummary: null };
  }

  const low = dynamicResolved.low;
  const high = dynamicResolved.high;
  const lowExclusive = !!dynamicResolved.lowExclusive;
  const highExclusive = !!dynamicResolved.highExclusive;
  const matchedRangeText = dynamicResolved.text;
  const matchedCategoryLabel = dynamicResolved.matchedBracket?.label
    ? dynamicResolved.matchedBracket.label.trim()
    : dynamicResolved.matchedLabel;

  let availableCategories: string[] = [];
  if (testOrRange && Array.isArray(testOrRange.referenceRanges)) {
    availableCategories = Array.from(
      new Set(
        testOrRange.referenceRanges
          .map((r: any) => (r?.label || '').trim())
          .filter(Boolean)
      )
    );
  }

  // If no reference bounds exist anywhere, per spec: "No flag for tests with no reference range"
  if (low === null && high === null) {
    return {
      ...normalResult,
      flag: 'NONE',
      badgeText: '',
      matchedRangeText,
      matchedCategoryLabel,
      patientStateSummary: null,
      availableCategories,
    };
  }

  // Classify numeric value against resolved baseline bounds
  let isHigh = false;
  let isLow = false;

  if (operator) {
    // E.g. "> 200", ">= 200", "< 50", "<= 50" (≤/≥ already normalized)
    if (operator === '>' && high !== null && num >= high) {
      isHigh = true;
    } else if (operator === '>=' && high !== null && (highExclusive ? num >= high : num > high)) {
      isHigh = true;
    } else if (operator === '<' && low !== null && num <= low) {
      isLow = true;
    } else if (operator === '<=' && low !== null && (lowExclusive ? num <= low : num < low)) {
      isLow = true;
    } else if (operator === '<' && high !== null && (highExclusive ? num > high : num > high)) {
      // "< 100" when high is 100 is within normal; "< 500" when high is 100 is indeterminate
      isHigh = false;
    } else if (operator === '>' && low !== null && num < low) {
      isLow = false;
    }
  } else {
    // Standard direct numeric comparison respecting strict (< / >) vs inclusive (<= / >=) bounds
    if (high !== null && !isNaN(high) && (highExclusive ? num >= high : num > high)) {
      isHigh = true;
    } else if (low !== null && !isNaN(low) && (lowExclusive ? num <= low : num < low)) {
      isLow = true;
    }
  }

  const rawMatchedLabel = dynamicResolved.matchedBracket?.label
    ? dynamicResolved.matchedBracket.label.trim()
    : matchedCategoryLabel;

  let patientStateSummary: string | null = null;
  if (rawMatchedLabel) {
    if (isNormalcyLabel(rawMatchedLabel)) {
      if (isHigh) {
        patientStateSummary = `مرتفع عن (${rawMatchedLabel})`;
      } else if (isLow) {
        patientStateSummary = `منخفض عن (${rawMatchedLabel})`;
      } else {
        patientStateSummary = `ضمن (${rawMatchedLabel})`;
      }
    } else {
      patientStateSummary = rawMatchedLabel;
    }
  }

  if (isHigh) {
    return {
      flag: 'HIGH',
      status: 'HIGH',
      displayFlag: 'H ↑',
      badgeText: 'H ↑',
      arrow: '↑',
      arrowSymbol: '↑',
      arrowSvg: ARROW_SVG_HIGH,
      color: '#dc2626',
      uiColor: '#c62828',
      bgColor: '#fdecec',
      isHigh: true,
      isLow: false,
      isAbnormal: true,
      lowBound: low,
      highBound: high,
      matchedRangeText,
      matchedCategoryLabel,
      patientStateSummary,
      availableCategories,
      requiresClinicalContext: !!dynamicResolved.requiresClinicalContext,
      missingConditionGroups: dynamicResolved.missingConditionGroups || [],
      appliedConditionLabel: dynamicResolved.appliedConditionLabel ?? null,
      applicableRanges: dynamicResolved.applicableRanges,
    };
  }

  if (isLow) {
    return {
      flag: 'LOW',
      status: 'LOW',
      displayFlag: 'L ↓',
      badgeText: 'L ↓',
      arrow: '↓',
      arrowSymbol: '↓',
      arrowSvg: ARROW_SVG_LOW,
      color: '#2563eb',
      uiColor: '#1d4ed8',
      bgColor: '#e8effe',
      isHigh: false,
      isLow: true,
      isAbnormal: true,
      lowBound: low,
      highBound: high,
      matchedRangeText,
      matchedCategoryLabel,
      patientStateSummary,
      availableCategories,
      requiresClinicalContext: !!dynamicResolved.requiresClinicalContext,
      missingConditionGroups: dynamicResolved.missingConditionGroups || [],
      appliedConditionLabel: dynamicResolved.appliedConditionLabel ?? null,
      applicableRanges: dynamicResolved.applicableRanges,
    };
  }

  return {
    ...normalResult,
    flag: 'NORMAL',
    status: 'NORMAL',
    displayFlag: '',
    badgeText: 'Normal',
    lowBound: low,
    highBound: high,
    matchedRangeText,
    matchedCategoryLabel,
    patientStateSummary,
    availableCategories,
  };
}

/**
 * Helper to render flagged values with arrow symbol, colors, and bold styling.
 * Guaranteed to be visible on color displays, black-and-white printouts, and rasterized PDFs.
 */
export function formatFlaggedResultHtml(
  value: string | number,
  evaluation: RangeClassificationResult,
  options?: { showSvg?: boolean; customColor?: string }
): string {
  const cleanVal = normalizeLatinDigits(value);
  if (!evaluation.isAbnormal) {
    return `<span class="val-normal">${cleanVal}</span>`;
  }

  const color = options?.customColor || evaluation.color;
  const arrowHtml = options?.showSvg
    ? evaluation.arrowSvg
    : `<span class="flag-arrow" style="font-family: Arial, -apple-system, sans-serif; font-weight: 900; margin-left: 3px; font-size: 1.05em; line-height: 1;">${evaluation.arrow}</span>`;

  return `<strong class="val-abnormal val-${evaluation.flag.toLowerCase()}" style="color: ${color}; font-weight: 800; display: inline-flex; align-items: center; white-space: nowrap;"><span>${cleanVal}</span>${arrowHtml}</strong>`;
}
