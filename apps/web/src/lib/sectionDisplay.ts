/**
 * Internal web-layer display section helpers (Items 1 & 2).
 * Delegates grouping resolution to the existing `@lab-manager/domain` public API
 * (`groupTests` + `normalizeSectionToEnglish`) without adding new public exports
 * to `packages/domain`.
 */

import { groupTests, normalizeSectionToEnglish } from '@lab-manager/domain';

export const UNRESOLVED_RENAL_ELECTROLYTE_CODES = new Set<string>([
  'AG-CORR',
  'TRP',
  'DELTA-GAP',
  'DELTA-RATIO',
  'TONICITY',
]);

export interface DisplaySectionTestLike {
  id: string;
  name?: string | null;
  code?: string | null;
  category?: string | null;
  categoryUserEdited?: boolean | null;
  test?: {
    id?: string;
    name?: string | null;
    code?: string | null;
    category?: string | null;
    categoryUserEdited?: boolean | null;
    [key: string]: any;
  } | null;
  [key: string]: any;
}

export function resolveDisplayCategorySection(test: DisplaySectionTestLike): string {
  const normalizedInput = {
    id: String(test?.id || 'tmp'),
    name: test?.name ?? undefined,
    code: test?.code ?? undefined,
    category: test?.category ?? null,
    categoryUserEdited: test?.categoryUserEdited ?? null,
    test: test?.test
      ? {
          id: test.test.id,
          name: test.test.name ?? undefined,
          code: test.test.code ?? undefined,
          category: test.test.category ?? null,
          categoryUserEdited: test.test.categoryUserEdited ?? null,
        }
      : null,
  };
  const grouped = groupTests([normalizedInput], 'category');
  return grouped.sections[0]?.nameEn || normalizeSectionToEnglish(test?.category ?? test?.test?.category);
}

export function matchesLegacySectionSearch(test: DisplaySectionTestLike, query: string): boolean {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return false;
  const displayCat = resolveDisplayCategorySection(test).toLowerCase();
  const rawCat = String(test?.category ?? test?.test?.category ?? '').trim().toLowerCase();
  if (displayCat.includes(q) || rawCat.includes(q)) return true;
  if (displayCat === 'hormones') {
    return (
      'thyroid & hormones'.includes(q) ||
      'الغدة الدرقية والهرمونات'.includes(q) ||
      'هرمونات'.includes(q)
    );
  }
  if (displayCat === 'renal function' || displayCat === 'electrolytes') {
    return (
      'renal function & electrolytes'.includes(q) ||
      'وظائف الكلى والأملاح'.includes(q) ||
      (displayCat === 'renal function' && 'وظائف الكلى'.includes(q)) ||
      (displayCat === 'electrolytes' && ('الأملاح'.includes(q) || 'الشوارد'.includes(q)))
    );
  }
  return false;
}
