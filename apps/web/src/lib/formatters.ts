/**
 * Labryo Clinical Formatters & International Numeric Standards
 * 
 * Enforces Western/English numerals (0-9) across the entire system:
 * - Patient Age
 * - Diagnostic Results
 * - Dates and Timestamps
 * - Financial amounts and currency
 * - Blood Group validation & options
 */

export { formatClinicalAge } from '@lab-manager/domain';

const NON_LATIN_DIGITS_REGEX = /[\u0660-\u0669\u06F0-\u06F9\u066B\uFF10-\uFF19]/;
const NON_LATIN_DIGITS_GLOBAL_REGEX = /[\u0660-\u0669\u06F0-\u06F9\u066B\uFF10-\uFF19]/g;

/**
 * Checks whether a string contains any non-Latin digits or Arabic decimal separator
 * (Eastern Arabic ٠-٩, Persian/Kurdish ۰-۹, Arabic decimal ٫, Fullwidth ０-９).
 */
export function hasNonLatinDigits(str: string | null | undefined): boolean {
  if (!str) return false;
  return NON_LATIN_DIGITS_REGEX.test(str);
}

/**
 * Converts Eastern Arabic numerals (٠-٩), Persian/Kurdish numerals (۰-۹),
 * Arabic decimal separator (٫), and Fullwidth numerals (０-９) to standard English numerals (0-9).
 */
export function toEnglishDigits(str: any): string {
  if (str === null || str === undefined) return '';
  const s = String(str);
  if (!NON_LATIN_DIGITS_REGEX.test(s)) return s;
  return s.replace(NON_LATIN_DIGITS_GLOBAL_REGEX, (ch) => {
    const code = ch.charCodeAt(0);
    if (code >= 0x0660 && code <= 0x0669) return String(code - 0x0660);
    if (code >= 0x06f0 && code <= 0x06f9) return String(code - 0x06f0);
    if (code === 0x066b) return '.';
    if (code >= 0xff10 && code <= 0xff19) return String(code - 0xff10);
    return ch;
  });
}

/**
 * Formats any numeric value using strict Western/English digits ('en-US').
 */
export function formatEnglishNumber(
  val: number | string | null | undefined,
  options?: Intl.NumberFormatOptions
): string {
  if (val === null || val === undefined || val === '') return '0';
  const num =
    typeof val === 'number'
      ? val
      : Number(toEnglishDigits(val).replace(/,/g, '').trim());
  if (!Number.isFinite(num)) return '0';
  return toEnglishDigits(num.toLocaleString('en-US', options));
}

/**
 * Formats any Date or timestamp using strict Western/English digits (YYYY-MM-DD, DD/MM/YYYY, or custom Intl options)
 */
export function formatEnglishDate(
  date: Date | string | number | null | undefined,
  formatOrOptions: 'ISO' | 'DMY' | Intl.DateTimeFormatOptions = 'DMY'
): string {
  if (!date) return '-';
  const d = new Date(date);
  if (isNaN(d.getTime())) return '-';

  if (typeof formatOrOptions === 'object' && formatOrOptions !== null) {
    return toEnglishDigits(
      new Intl.DateTimeFormat('en-GB', {
        ...formatOrOptions,
        numberingSystem: 'latn',
      } as Intl.DateTimeFormatOptions).format(d)
    );
  }

  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');

  if (formatOrOptions === 'ISO') {
    return toEnglishDigits(`${year}-${month}-${day}`);
  }
  return toEnglishDigits(`${day}/${month}/${year}`);
}

/**
 * Formats any Date or timestamp to English Date + Time (DD/MM/YYYY hh:mm AM/PM or custom Intl options)
 */
export function formatEnglishDateTime(
  date: Date | string | number | null | undefined,
  options?: Intl.DateTimeFormatOptions
): string {
  if (!date) return '-';
  const d = new Date(date);
  if (isNaN(d.getTime())) return '-';

  if (options) {
    return toEnglishDigits(
      new Intl.DateTimeFormat('en-GB', {
        ...options,
        numberingSystem: 'latn',
      } as Intl.DateTimeFormatOptions).format(d)
    );
  }

  const datePart = formatEnglishDate(d, 'DMY');
  let hours = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12;
  const hoursStr = String(hours).padStart(2, '0');

  return toEnglishDigits(`${datePart} ${hoursStr}:${minutes} ${ampm}`);
}

/**
 * Formats any Date or timestamp to English Time (hh:mm AM/PM, hh:mm:ss AM/PM, or custom Intl options)
 */
export function formatEnglishTime(
  date: Date | string | number | null | undefined,
  includeSecondsOrOptions: boolean | Intl.DateTimeFormatOptions = false
): string {
  if (!date) return '-';
  const d = new Date(date);
  if (isNaN(d.getTime())) return '-';

  if (typeof includeSecondsOrOptions === 'object' && includeSecondsOrOptions !== null) {
    return toEnglishDigits(
      new Intl.DateTimeFormat('en-GB', {
        ...includeSecondsOrOptions,
        numberingSystem: 'latn',
      } as Intl.DateTimeFormatOptions).format(d)
    );
  }

  let hours = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const seconds = String(d.getSeconds()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12;
  const hoursStr = String(hours).padStart(2, '0');

  return toEnglishDigits(
    includeSecondsOrOptions
      ? `${hoursStr}:${minutes}:${seconds} ${ampm}`
      : `${hoursStr}:${minutes} ${ampm}`
  );
}

/**
 * Formats numeric currency with thousands separators using strict English digits
 */
export function formatEnglishCurrency(amount: any, currency = 'د.ع'): string {
  if (amount === null || amount === undefined || amount === '') {
    return `0 ${currency}`;
  }
  const cleanNum = Number(toEnglishDigits(amount).replace(/,/g, '').trim());
  if (!Number.isFinite(cleanNum)) {
    return `0 ${currency}`;
  }
  return `${formatEnglishNumber(cleanNum)} ${currency}`;
}

/**
 * Complete standard Blood Group Options for clinical selection
 */
export const BLOOD_GROUP_OPTIONS = [
  { value: 'A+ (A Positive)', label: 'A+ (A Positive)', short: 'A+' },
  { value: 'A- (A Negative)', label: 'A- (A Negative)', short: 'A-' },
  { value: 'B+ (B Positive)', label: 'B+ (B Positive)', short: 'B+' },
  { value: 'B- (B Negative)', label: 'B- (B Negative)', short: 'B-' },
  { value: 'O+ (O Positive)', label: 'O+ (O Positive)', short: 'O+' },
  { value: 'O- (O Negative)', label: 'O- (O Negative)', short: 'O-' },
  { value: 'AB+ (AB Positive)', label: 'AB+ (AB Positive)', short: 'AB+' },
  { value: 'AB- (AB Negative)', label: 'AB- (AB Negative)', short: 'AB-' },
] as const;

/**
 * Determines whether a given test is a Blood Group / Rh test
 */
export function isBloodGroupTest(test: any): boolean {
  if (!test) return false;
  const code = (test.code || test.testCode || '').toUpperCase().trim();
  const name = (test.name || '').toLowerCase();
  const arabic = (test.arabicName || '');

  return (
    code === 'BG' ||
    code === 'BLOOD_GROUP' ||
    code === 'RH' ||
    code === 'ABO' ||
    code === 'ABO-RH' ||
    code === 'T-BG' ||
    name.includes('blood group') ||
    name.includes('rh factor') ||
    name.includes('blood typing') ||
    arabic.includes('فصيلة') ||
    arabic.includes('زمرة')
  );
}

/**
 * Evaluates whether a qualitative or non-numeric result is truly abnormal,
 * protecting physiological normal values like Blood Groups and negative screenings.
 */
export function evaluateQualitativeAbnormality(val: string, test: any): boolean {
  if (!val || typeof val !== 'string') return false;
  const cleanVal = toEnglishDigits(val).trim();
  if (cleanVal === '') return false;

  // 1. Blood Group is a normal physiological trait, NEVER abnormal
  if (isBloodGroupTest(test)) {
    return false;
  }

  // 2. Normal physiological strings
  const lower = cleanVal.toLowerCase();
  const normalKeywords = [
    'negative',
    'non-reactive',
    'non reactive',
    'normal',
    'nil',
    'none',
    'clear',
    'yellow',
    'pale yellow',
    'straw',
    'not seen',
    'absent',
    'سالب',
    'طبيعي',
    'غير موجود',
    'لا يوجد'
  ];

  if (normalKeywords.some(kw => lower === kw || lower.startsWith(kw))) {
    return false;
  }

  // 3. Tests where Positive is disease/pathological
  const positiveKeywords = ['positive', 'reactive', 'pos', 'موجب', 'إيجابي', 'abnormal'];
  if (positiveKeywords.some(kw => lower.includes(kw))) {
    return true;
  }

  // 4. Semiquantitative pathological findings (1+, 2+, 3+, 4+, +++, ++)
  if (/^[1-4]\+$/.test(cleanVal) || cleanVal === '+++' || cleanVal === '++') {
    return true;
  }

  return false;
}

export type {
  RangeClassificationResult,
  PatientRangeContext,
} from '@lab-manager/domain';
export {
  classifyResultRange,
  formatFlaggedResultHtml,
} from '@lab-manager/domain';
import { classifyResultRange, type PatientRangeContext } from '@lab-manager/domain';

export interface ClinicalRangeEvaluation {
  status: 'HIGH' | 'LOW' | 'NORMAL';
  arrow: '▲' | '▼' | '';
  color: string; // '#dc2626' for High, '#2563eb' for Low, '' for Normal
  isAbnormal: boolean;
}

/**
 * Evaluates a clinical test result against its reference ranges:
 * - High: Red (#dc2626) with up arrow (▲)
 * - Low: Blue (#2563eb) with down arrow (▼)
 * - Normal: No color, no arrow
 *
 * Backed by the central pure domain function classifyResultRange.
 */
export function formatTestDisplayName(name?: string | null, fallbackCode?: string | null): string {
  const raw = String(name || '').trim();
  if (!raw) return String(fallbackCode || '').trim();

  const arabicCharRegex = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
  if (!arabicCharRegex.test(raw)) {
    return raw;
  }

  const cleaned = raw
    .replace(/\s*[-–—]\s*[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF].*$/, '')
    .replace(/^[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\s]+\s*[-–—]\s*/, '')
    .replace(/\s*\(\s*[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF][^)]*\)\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (cleaned && !arabicCharRegex.test(cleaned) && /[A-Za-z0-9]/.test(cleaned)) {
    return cleaned;
  }

  const parenMatch = raw.match(/\(([A-Za-z0-9\s&,.'\/\-+]+)\)/);
  if (parenMatch && parenMatch[1].trim().length > 1) {
    return parenMatch[1].trim();
  }

  const stripped = cleaned
    .replace(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+/g, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/^\s*[-–—]\s*|\s*[-–—]\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (stripped && /[A-Za-z0-9]/.test(stripped)) {
    return stripped;
  }

  return String(fallbackCode || '').trim() || raw;
}

export function evaluateClinicalResult(val: any, test: any, patientContext?: PatientRangeContext): ClinicalRangeEvaluation {
  if (val === null || val === undefined || isBloodGroupTest(test)) {
    return { status: 'NORMAL', arrow: '', color: '', isAbnormal: false };
  }
  const cleanVal = toEnglishDigits(String(val)).trim();
  if (!cleanVal || cleanVal === '-' || cleanVal.toLowerCase() === 'pending') {
    return { status: 'NORMAL', arrow: '', color: '', isAbnormal: false };
  }

  const domainRes = classifyResultRange(cleanVal, test, patientContext);
  if (domainRes.isAbnormal) {
    return {
      status: domainRes.status,
      arrow: domainRes.arrow === '↑' ? '▲' : domainRes.arrow === '↓' ? '▼' : '',
      color: domainRes.color,
      isAbnormal: true,
    };
  }

  // Fallback check for qualitative abnormality (e.g. positive culture or pathological qualitative text)
  if (evaluateQualitativeAbnormality(cleanVal, test)) {
    return { status: 'HIGH', arrow: '▲', color: '#dc2626', isAbnormal: true };
  }

  return { status: 'NORMAL', arrow: '', color: '', isAbnormal: false };
}
