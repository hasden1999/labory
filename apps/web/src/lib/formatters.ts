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
 * Returns the local calendar day string (YYYY-MM-DD) in Western/English digits (AUD-68).
 * Prevents UTC midnight drift (e.g. 00:00–02:59 Asia/Baghdad UTC+3 shifting dates backward to yesterday).
 * Optionally accepts an explicit IANA timeZone (e.g. 'Asia/Baghdad') for deterministic formatting.
 */
export function toLocalDayString(
  date: Date | string | number = new Date(),
  timeZone?: string
): string {
  const d = date instanceof Date ? date : new Date(date);
  if (isNaN(d.getTime())) {
    const now = new Date();
    return toEnglishDigits(
      `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    );
  }
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        numberingSystem: 'latn',
      } as Intl.DateTimeFormatOptions).formatToParts(d);
      const y = parts.find((p) => p.type === 'year')?.value;
      const m = parts.find((p) => p.type === 'month')?.value;
      const day = parts.find((p) => p.type === 'day')?.value;
      if (y && m && day) {
        return toEnglishDigits(`${y}-${m}-${day}`);
      }
    } catch {
      // Fallback to local calendar fields
    }
  }
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return toEnglishDigits(`${year}-${month}-${day}`);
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
 * delegating to the unified @lab-manager/domain qualitative engine (respecting
 * Blood Groups, Pregnancy, Immunity, explicit catalog policies, titer cutoffs,
 * subfield IgG/IgM semantics, and technician manual overrides).
 */
export function evaluateQualitativeAbnormality(
  val: string,
  test: any,
  options?: {
    manualOverride?: ManualFlagOverride | null;
    technicianNotes?: string | null;
    subfield?: string | null;
  }
): boolean {
  if (!val || typeof val !== 'string') return false;
  const cleanVal = toEnglishDigits(val).trim();
  if (cleanVal === '') return false;

  const qualEval = evaluateQualitativeClinicalResult(cleanVal, test, options);
  return Boolean(qualEval?.isAbnormal);
}

export type {
  RangeClassificationResult,
  PatientRangeContext,
  ManualFlagOverride,
} from '@lab-manager/domain';
export {
  classifyResultRange,
  formatFlaggedResultHtml,
} from '@lab-manager/domain';
import {
  classifyResultRange,
  evaluateQualitativeClinicalResult,
  parseManualFlagOverride,
  type ManualFlagOverride,
  type PatientRangeContext,
} from '@lab-manager/domain';

export interface ClinicalRangeEvaluation {
  status: 'HIGH' | 'LOW' | 'NORMAL';
  arrow: '▲' | '▼' | '';
  color: string; // '#dc2626' for High/Abnormal, '#2563eb' for Low, '#d97706' for Borderline, '' for Normal
  isAbnormal: boolean;
  isBorderline?: boolean;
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

export function evaluateClinicalResult(
  val: any,
  test: any,
  patientContext?: PatientRangeContext,
  options?: {
    manualOverride?: ManualFlagOverride | null;
    technicianNotes?: string | null;
    subfield?: string | null;
  }
): ClinicalRangeEvaluation {
  if (val === null || val === undefined) {
    return { status: 'NORMAL', arrow: '', color: '', isAbnormal: false };
  }
  const cleanVal = toEnglishDigits(String(val)).trim();
  if (!cleanVal || cleanVal === '-' || cleanVal.toLowerCase() === 'pending') {
    return { status: 'NORMAL', arrow: '', color: '', isAbnormal: false };
  }

  const manualOverride: ManualFlagOverride =
    options?.manualOverride && options.manualOverride !== 'AUTO'
      ? options.manualOverride
      : parseManualFlagOverride(options?.technicianNotes ?? test?.technicianNotes);

  if (manualOverride === 'ABNORMAL') {
    return { status: 'HIGH', arrow: '▲', color: '#dc2626', isAbnormal: true };
  }
  if (manualOverride === 'NORMAL') {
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

  // Unified qualitative evaluation (explicit catalog policies, titer cutoffs, pregnancy/immunity/blood group, IgG/IgM subfields)
  const qualEval = evaluateQualitativeClinicalResult(cleanVal, test, options);
  if (qualEval) {
    if (qualEval.isAbnormal) {
      return {
        status: qualEval.printArrow === '↓' ? 'LOW' : 'HIGH',
        arrow: qualEval.printArrow === '↓' ? '▼' : '▲',
        color: qualEval.printColor || '#dc2626',
        isAbnormal: true,
      };
    }
    if (qualEval.status === 'BORDERLINE' && qualEval.printColor) {
      return {
        status: 'NORMAL',
        arrow: '',
        color: qualEval.printColor,
        isAbnormal: false,
        isBorderline: true,
      };
    }
  }

  return { status: 'NORMAL', arrow: '', color: '', isAbnormal: false };
}

export interface ParsedReportDateOverride {
  /** Local ISO-like value safe for <input type="datetime-local"> and local Date parsing (YYYY-MM-DDTHH:mm) */
  localDateTime: string;
  /** Calendar day part (YYYY-MM-DD) */
  localDate: string;
  /** Report display text matching PrintHeader formatEnglishDate (YYYY-MM-DD HH:mm) */
  displayText: string;
  /** Local Date instance */
  date: Date;
}

/**
 * Formats a Date/timestamp to local `YYYY-MM-DDTHH:mm` in strict Western/English digits
 * for `<input type="datetime-local">` without UTC timezone shift.
 */
export function toDateTimeLocalInputValue(
  dateInput: Date | string | number | null | undefined
): string {
  if (!dateInput) return '';
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return toEnglishDigits(`${y}-${m}-${day}T${hh}:${mm}`);
}

const REPORT_DATE_OVERRIDE_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2})?)?$/;

/**
 * Strictly validates an ephemeral print-time `reportDate` query override
 * (`YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`). Never mutates DB state; rejects invalid
 * calendar dates (e.g. Feb 30) or out-of-range years and prevents UTC drift.
 */
export function parseReportDateOverride(
  raw: string | null | undefined,
  fallbackTimeFrom?: Date | string | number | null
): ParsedReportDateOverride | null {
  if (!raw || typeof raw !== 'string') return null;
  const clean = toEnglishDigits(raw).trim();
  if (!clean || clean.length > 32) return null;

  const match = REPORT_DATE_OVERRIDE_RE.exec(clean);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  let hour = 0;
  let minute = 0;
  if (match[4] !== undefined && match[5] !== undefined) {
    hour = Number(match[4]);
    minute = Number(match[5]);
  } else if (fallbackTimeFrom) {
    const fb = fallbackTimeFrom instanceof Date ? fallbackTimeFrom : new Date(fallbackTimeFrom);
    if (!isNaN(fb.getTime())) {
      hour = fb.getHours();
      minute = fb.getMinutes();
    }
  }

  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }

  const d = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (
    isNaN(d.getTime()) ||
    d.getFullYear() !== year ||
    d.getMonth() !== month - 1 ||
    d.getDate() !== day ||
    d.getHours() !== hour ||
    d.getMinutes() !== minute
  ) {
    return null;
  }

  const yyyy = String(year).padStart(4, '0');
  const mmStr = String(month).padStart(2, '0');
  const ddStr = String(day).padStart(2, '0');
  const hhStr = String(hour).padStart(2, '0');
  const minStr = String(minute).padStart(2, '0');

  return {
    localDateTime: `${yyyy}-${mmStr}-${ddStr}T${hhStr}:${minStr}`,
    localDate: `${yyyy}-${mmStr}-${ddStr}`,
    displayText: `${yyyy}-${mmStr}-${ddStr} ${hhStr}:${minStr}`,
    date: d,
  };
}
