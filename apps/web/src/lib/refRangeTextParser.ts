/**
 * refRangeTextParser.ts
 * Pure utility for parsing multi-segment reference range text strings
 * (e.g. "Male: 20 - 250 | Female: 10 - 120" or
 *  "Normal: < 2.0 | Borderline: 2.0 - 2.9 | High: >= 3.0")
 * into individual editable ReferenceRangeItem rows for CatalogManagerView.
 */

import { normalizeStandardRangeLabelToEnglish } from '@lab-manager/domain';

export interface ParsedRefRangeRow {
  id: string;
  label: string;
  sex: 'any' | 'M' | 'F';
  ageMin: number | null;
  ageMax: number | null;
  ageUnit: 'years' | 'months' | 'days';
  low: number | null;
  high: number | null;
  text: string | null;
  valueType: 'numeric' | 'text';
  unit: string | null;
  isUserEdited: boolean;
  sortOrder: number;
}

function normalizeDigits(input: string): string {
  return String(input || '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

function inferSexFromLabel(label: string): 'any' | 'M' | 'F' {
  const clean = label.trim().toLowerCase();
  if (!clean) return 'any';
  if (
    /^(?:f|female|females|women|woman|girls|أنثى|اناث|إناث|نساء)$/i.test(clean) ||
    /\bfemale\b|\bwomen\b|نساء|أنثى|إناث/.test(clean)
  ) {
    return 'F';
  }
  if (
    /^(?:m|male|males|men|man|boys|ذكر|ذكور|رجال)$/i.test(clean) ||
    /\bmale\b|\bmen\b|رجال|ذكر|ذكور/.test(clean)
  ) {
    return 'M';
  }
  return 'any';
}

function isPureBoundExpr(str: string): boolean {
  const s = normalizeDigits(str).trim();
  if (!s) return false;
  return /^(?:(?:<=?|>=?|≤|≥|up\s*to)\s*)?\d+(?:\.\d+)?(?:\s*(?:-|–|—|to)\s*\d+(?:\.\d+)?)?(?:\s*%|\s*[a-zA-Zµμ/0-9^*]+)?$/i.test(
    s
  );
}

/**
 * Splits a multi-segment refRangeText (`|`, `;`, or newline separated, >= 2 segments)
 * into individual ReferenceRangeItem rows.
 * Returns null if the string has fewer than 2 non-empty segments.
 */
export function parseMultiSegmentRefRangeText(
  rawText: string | null | undefined,
  unit: string | null = null
): ParsedRefRangeRow[] | null {
  const text = String(rawText || '').trim();
  if (!text) return null;

  const segments = text
    .split(/\s*[|;\n]+\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length < 2) return null;

  const baseTs = Date.now();

  return segments.map((segment, idx): ParsedRefRangeRow => {
    let rawLabel = '';
    let valuePart = segment;

    const colonIdx = segment.indexOf(':');
    if (colonIdx > 0 && colonIdx < segment.length - 1) {
      const left = segment.slice(0, colonIdx).trim();
      const right = segment.slice(colonIdx + 1).trim();
      if (isPureBoundExpr(left) && !isPureBoundExpr(right)) {
        // Reversed format like "< 0.5: Low"
        rawLabel = right;
        valuePart = left;
      } else {
        rawLabel = left;
        valuePart = right;
      }
    }

    const sex = inferSexFromLabel(rawLabel);
    const normalizedLabel = rawLabel
      ? normalizeStandardRangeLabelToEnglish(rawLabel) || rawLabel
      : sex === 'M'
        ? 'Male'
        : sex === 'F'
          ? 'Female'
          : 'General';

    const valNorm = normalizeDigits(valuePart).trim();

    // 1. Numeric range: "20 - 250", "1.5-3.5%", "2.0 to 2.9 mg/dL"
    const rangeMatch = valNorm.match(
      /^(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)(?:\s*(?:%|[^\d,;:|()]+))?$/i
    );
    if (rangeMatch) {
      const low = parseFloat(rangeMatch[1]);
      const high = parseFloat(rangeMatch[2]);
      if (Number.isFinite(low) && Number.isFinite(high)) {
        return {
          id: `rr_seg_${baseTs}_${idx}`,
          label: normalizedLabel,
          sex,
          ageMin: 0,
          ageMax: null,
          ageUnit: 'years',
          low,
          high,
          text: `${low} - ${high}`,
          valueType: 'numeric',
          unit: unit || null,
          isUserEdited: true,
          sortOrder: idx,
        };
      }
    }

    // 2. Upper-bound only: "< 2.0", "<= 5.0", "≤ 140 mg/dL", "up to 35"
    const upperMatch = valNorm.match(
      /^(?:<=?|≤|up\s*to)\s*(\d+(?:\.\d+)?)(?:\s*(?:%|[^\d,;:|()]+))?$/i
    );
    if (upperMatch) {
      const high = parseFloat(upperMatch[1]);
      if (Number.isFinite(high)) {
        return {
          id: `rr_seg_${baseTs}_${idx}`,
          label: normalizedLabel,
          sex,
          ageMin: 0,
          ageMax: null,
          ageUnit: 'years',
          low: null,
          high,
          text: valuePart,
          valueType: 'numeric',
          unit: unit || null,
          isUserEdited: true,
          sortOrder: idx,
        };
      }
    }

    // 3. Lower-bound only: "> 10", ">= 3.0", "≥ 60"
    const lowerMatch = valNorm.match(
      /^(?:>=?|≥)\s*(\d+(?:\.\d+)?)(?:\s*(?:%|[^\d,;:|()]+))?$/i
    );
    if (lowerMatch) {
      const low = parseFloat(lowerMatch[1]);
      if (Number.isFinite(low)) {
        return {
          id: `rr_seg_${baseTs}_${idx}`,
          label: normalizedLabel,
          sex,
          ageMin: 0,
          ageMax: null,
          ageUnit: 'years',
          low,
          high: null,
          text: valuePart,
          valueType: 'numeric',
          unit: unit || null,
          isUserEdited: true,
          sortOrder: idx,
        };
      }
    }

    // 4. Text / qualitative / descriptive segment
    return {
      id: `rr_seg_${baseTs}_${idx}`,
      label: normalizedLabel,
      sex,
      ageMin: 0,
      ageMax: null,
      ageUnit: 'years',
      low: null,
      high: null,
      text: valuePart,
      valueType: 'text',
      unit: unit || null,
      isUserEdited: true,
      sortOrder: idx,
    };
  });
}
