/**
 * Centralized Clinical Number & Gender Parser
 *
 * Single source of truth used across Domain, Backend Repos, Print Templates,
 * Panic Values, and Delta Check to prevent parsing divergence on:
 * - Thousands separators ("1,200" -> 1200, never 1)
 * - Arabic-Indic / Persian digits (٠-٩, ۰-۹) and Arabic decimal separator (٫)
 * - Comparison operators (<, <=, >, >=, ≤, ≥)
 * - Arabic gender variants including hamza-less 'انثى'
 */

export type ClinicalComparisonOperator = '<' | '<=' | '>' | '>=' | null;

export interface ParsedClinicalNumber {
  raw: string;
  normalized: string;
  operator: ClinicalComparisonOperator;
  value: number | null;
  isNumeric: boolean;
}

/**
 * Normalizes Eastern Arabic / Persian digits, Arabic decimal separator (٫),
 * and Unicode inequality symbols (≤, ≥) to ASCII equivalents without mangling
 * English thousands separators like "1,200".
 */
export function normalizeArabicClinicalDigits(input: unknown): string {
  if (input === null || input === undefined) return '';
  return String(input)
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\u066C/g, ',')
    .replace(/٫/g, '.')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/−|–|—/g, '-')
    .trim();
}

/**
 * Parses a clinical result string or number safely.
 * Handles:
 * - "1,200" or "12,345.67" -> value: 1200 / 12345.67
 * - "١٬٢٠٠" / "١٢٣٫٤" / "١٢٣،٤" -> normalized numeric value
 * - "> 120", "< 0.50", "≤ 100", ">= 5.5" -> operator + numeric value
 * - Non-numeric qualitative values ("Positive", "Nil", "O+") -> isNumeric: false
 */
export function parseClinicalNumericValue(rawInput: unknown): ParsedClinicalNumber {
  if (typeof rawInput === 'number') {
    if (Number.isNaN(rawInput)) {
      return { raw: 'NaN', normalized: 'NaN', operator: null, value: null, isNumeric: false };
    }
    return {
      raw: String(rawInput),
      normalized: String(rawInput),
      operator: null,
      value: rawInput,
      isNumeric: Number.isFinite(rawInput),
    };
  }

  const raw = rawInput === null || rawInput === undefined ? '' : String(rawInput);
  let normalized = normalizeArabicClinicalDigits(raw);
  if (!normalized) {
    return { raw, normalized, operator: null, value: null, isNumeric: false };
  }

  // Handle Arabic comma (،) used as decimal separator (e.g. "3،5") vs thousands (e.g. "1،200")
  if (normalized.includes('،')) {
    if (/^[<>=\s]*[-+]?\d{1,3}(،\d{3})+(\.\d+)?$/.test(normalized)) {
      normalized = normalized.replace(/،/g, ',');
    } else {
      normalized = normalized.replace(/،/g, '.');
    }
  }

  const opMatch = normalized.match(/^(<=|>=|<|>)\s*(.+)$/);
  const operator: ClinicalComparisonOperator = opMatch
    ? (opMatch[1] as ClinicalComparisonOperator)
    : null;
  const body = (opMatch ? opMatch[2] : normalized).trim();

  // Strip English thousands separators only when properly grouped: 1,200 or 12,345.6
  const numericToken = /^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(body)
    ? body.replace(/,/g, '')
    : body;

  if (!/^[-+]?(\d+(\.\d+)?|\.\d+)$/.test(numericToken)) {
    return { raw, normalized, operator, value: null, isNumeric: false };
  }

  const value = Number(numericToken);
  if (!Number.isFinite(value)) {
    return { raw, normalized, operator, value: null, isNumeric: false };
  }

  return { raw, normalized, operator, value, isNumeric: true };
}

/**
 * Normalizes gender strings across English and Arabic spellings (including hamza-less 'انثى').
 */
export function normalizeClinicalGender(gender: unknown): 'MALE' | 'FEMALE' | 'UNKNOWN' {
  if (gender === null || gender === undefined) return 'UNKNOWN';
  const raw = String(gender)
    .trim()
    .replace(/[\u064B-\u065F\u0670]/g, '') // strip Arabic diacritics
    .toUpperCase();
  if (!raw) return 'UNKNOWN';
  if (
    raw === 'FEMALE' ||
    raw === 'F' ||
    raw === 'WOMAN' ||
    raw === 'GIRL' ||
    raw === 'أنثى' ||
    raw === 'انثى' ||
    raw === 'أنثي' ||
    raw === 'انثي' ||
    raw === 'أُنثى' ||
    raw === 'إناث' ||
    raw === 'اناث'
  ) {
    return 'FEMALE';
  }
  if (
    raw === 'MALE' ||
    raw === 'M' ||
    raw === 'MAN' ||
    raw === 'BOY' ||
    raw === 'ذكر' ||
    raw === 'ذكور'
  ) {
    return 'MALE';
  }
  return 'UNKNOWN';
}
