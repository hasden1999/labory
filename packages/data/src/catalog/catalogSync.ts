import {
  INITIAL_TESTS_CATALOG,
  LEGACY_TEST_ID_ALIASES,
  type TestItem,
} from './catalogData';
import { normalizeSectionToEnglish } from '../../../domain/src/index';

export interface MinimalTestRow {
  id: string;
  code?: string | null;
  name: string;
  active?: boolean | null;
  price?: number | null;
  loincCode?: string | null;
  isUserEdited?: boolean | null;
  isCalculated?: boolean | null;
  referenceRanges?: any[] | null;
  [key: string]: any;
}

export interface TestLookupIndexes<T extends MinimalTestRow = MinimalTestRow> {
  byId: Map<string, T>;
  byCode: Map<string, T>;
  byName: Map<string, T>;
  reverseAliases: Map<string, string[]>;
}

/**
 * Normalizes a code or test name for canonical deduplication matching.
 */
export function normalizeCatalogKey(value?: string | null): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function preferActive<T extends MinimalTestRow>(current: T | undefined, candidate: T): T {
  if (!current) return candidate;
  if (current.active === false && candidate.active !== false) return candidate;
  return current;
}

/**
 * Builds deterministic O(1) lookup maps over an existing catalog collection (active + inactive).
 */
export function buildTestLookupIndexes<T extends MinimalTestRow>(
  existingTests: readonly T[],
  aliases: Record<string, string> = LEGACY_TEST_ID_ALIASES
): TestLookupIndexes<T> {
  const byId = new Map<string, T>();
  const byCode = new Map<string, T>();
  const byName = new Map<string, T>();
  const reverseAliases = new Map<string, string[]>();

  for (const [legacyId, canonicalId] of Object.entries(aliases)) {
    const list = reverseAliases.get(canonicalId) || [];
    list.push(legacyId);
    reverseAliases.set(canonicalId, list);
  }

  for (const row of existingTests) {
    if (!row || !row.id) continue;
    byId.set(row.id, row);
    const codeKey = normalizeCatalogKey(row.code);
    if (codeKey) {
      byCode.set(codeKey, preferActive(byCode.get(codeKey), row));
    }
    const nameKey = normalizeCatalogKey(row.name);
    if (nameKey) {
      byName.set(nameKey, preferActive(byName.get(nameKey), row));
    }
  }

  return { byId, byCode, byName, reverseAliases };
}

function registerIndexedTest<T extends MinimalTestRow>(
  indexes: TestLookupIndexes<T>,
  item: T
): void {
  indexes.byId.set(item.id, item);
  const codeKey = normalizeCatalogKey(item.code);
  if (codeKey && !indexes.byCode.has(codeKey)) {
    indexes.byCode.set(codeKey, item);
  }
  const nameKey = normalizeCatalogKey(item.name);
  if (nameKey && !indexes.byName.has(nameKey)) {
    indexes.byName.set(nameKey, item);
  }
}

/**
 * Finds whether a canonical catalog item already exists in a user's store/DB
 * using strict precedence: canonical ID -> legacy alias ID -> normalized code -> normalized exact name.
 */
export function findCatalogTestMatch<T extends MinimalTestRow>(
  catalogItem: TestItem,
  indexes: TestLookupIndexes<T>,
  aliases: Record<string, string> = LEGACY_TEST_ID_ALIASES
): T | undefined {
  const direct = indexes.byId.get(catalogItem.id);
  if (direct) return direct;

  const mappedTarget = aliases[catalogItem.id];
  if (mappedTarget) {
    const aliased = indexes.byId.get(mappedTarget);
    if (aliased) return aliased;
  }

  const legacyIds = indexes.reverseAliases.get(catalogItem.id);
  if (legacyIds) {
    for (const oldId of legacyIds) {
      const legacyMatch = indexes.byId.get(oldId);
      if (legacyMatch) return legacyMatch;
    }
  }

  const codeKey = normalizeCatalogKey(catalogItem.code);
  if (codeKey) {
    const byCodeMatch = indexes.byCode.get(codeKey);
    if (byCodeMatch) return byCodeMatch;
  }

  const nameKey = normalizeCatalogKey(catalogItem.name);
  if (nameKey) {
    const byNameMatch = indexes.byName.get(nameKey);
    if (byNameMatch) return byNameMatch;
  }

  return undefined;
}

function buildNormalizedDeletedKeySet(
  userDeletedIds: ReadonlySet<string>,
  aliases: Record<string, string>
): Set<string> {
  const keys = new Set<string>();
  if (!userDeletedIds || userDeletedIds.size === 0) return keys;
  userDeletedIds.forEach((raw) => {
    if (!raw) return;
    keys.add(raw);
    const norm = normalizeCatalogKey(raw);
    if (norm) keys.add(norm);
    const aliased = aliases[raw];
    if (aliased) {
      keys.add(aliased);
      const aliasedNorm = normalizeCatalogKey(aliased);
      if (aliasedNorm) keys.add(aliasedNorm);
    }
  });
  return keys;
}

function isCatalogItemDeletedByUser(
  catalogItem: TestItem,
  deletedKeys: ReadonlySet<string>,
  reverseAliases: ReadonlyMap<string, string[]>,
  aliases: Record<string, string>
): boolean {
  if (deletedKeys.size === 0) return false;

  if (deletedKeys.has(catalogItem.id)) return true;
  const idNorm = normalizeCatalogKey(catalogItem.id);
  if (idNorm && deletedKeys.has(idNorm)) return true;

  const mappedTarget = aliases[catalogItem.id];
  if (mappedTarget) {
    if (deletedKeys.has(mappedTarget)) return true;
    const targetNorm = normalizeCatalogKey(mappedTarget);
    if (targetNorm && deletedKeys.has(targetNorm)) return true;
  }

  const legacyIds = reverseAliases.get(catalogItem.id);
  if (legacyIds) {
    for (const oldId of legacyIds) {
      if (deletedKeys.has(oldId)) return true;
      const oldNorm = normalizeCatalogKey(oldId);
      if (oldNorm && deletedKeys.has(oldNorm)) return true;
    }
  }

  const codeKey = normalizeCatalogKey(catalogItem.code);
  if (codeKey && (deletedKeys.has(catalogItem.code) || deletedKeys.has(codeKey))) {
    return true;
  }

  const nameKey = normalizeCatalogKey(catalogItem.name);
  if (nameKey && (deletedKeys.has(catalogItem.name) || deletedKeys.has(nameKey))) {
    return true;
  }

  return false;
}

/**
 * Computes the non-destructive set of catalog items missing from existing DB/store rows.
 * Never re-inserts a test whose ID, legacy alias, code, or exact name already exists (even if inactive)
 * or is present in `userDeletedIds`.
 */
export function computeMissingCatalogTests<T extends MinimalTestRow>(
  existingTests: readonly T[],
  catalog: readonly TestItem[] = INITIAL_TESTS_CATALOG,
  aliases: Record<string, string> = LEGACY_TEST_ID_ALIASES,
  userDeletedIds: ReadonlySet<string> = new Set()
): TestItem[] {
  const indexes = buildTestLookupIndexes(existingTests, aliases);
  const deletedKeys = buildNormalizedDeletedKeySet(userDeletedIds, aliases);
  const toInsert: TestItem[] = [];

  for (const catalogItem of catalog) {
    if (isCatalogItemDeletedByUser(catalogItem, deletedKeys, indexes.reverseAliases, aliases)) {
      continue;
    }
    const existing = findCatalogTestMatch(catalogItem, indexes, aliases);
    if (!existing) {
      const copy = JSON.parse(JSON.stringify(catalogItem)) as TestItem;
      toInsert.push(copy);
      registerIndexedTest(indexes, copy as unknown as T);
    }
  }

  return toInsert;
}

const SAFE_GAP_FILL_KEYS = [
  'refRangeLow',
  'refRangeHigh',
  'normalMaleLow',
  'normalMaleHigh',
  'normalFemaleLow',
  'normalFemaleHigh',
  'refRangeText',
  'normalRange',
  'unit',
  'referenceSource',
  'isCalculated',
  'sampleType',
] as const;

const NORMAL_RANGE_SYNC_KEYS = [
  'refRangeLow',
  'refRangeHigh',
  'normalMaleLow',
  'normalMaleHigh',
  'normalFemaleLow',
  'normalFemaleHigh',
  'refRangeText',
  'normalRange',
] as const;

function normNullableText(val: unknown): string | null {
  if (val === undefined || val === null || val === '') return null;
  return String(val);
}

export interface ReconcileStoreTestsOptions {
  /**
   * Explicit opt-in to overwrite/gap-fill scalar & structured ranges for non-user-edited tests.
   * Defaults to `false` (strictly append-only: existing rows are NEVER mutated).
   */
  allowRangeOverwrite?: boolean;
  /**
   * Explicit opt-in to reset calculated test prices to 0 when `!found.isUserEdited`.
   * Defaults to `false` (never silently overwrites existing prices).
   */
  allowCalculatedPriceReset?: boolean;
}

/**
 * Strictly append-only by default: inserts missing canonical tests into an in-memory store tests array
 * while leaving all existing rows untouched. Range gap-fill/overwrite and calculated-price reset
 * require explicit opt-in via `options` and NEVER touch `isUserEdited` or `active: false` rows.
 */
export function reconcileStoreTestsInMemory<T extends MinimalTestRow>(
  storeTests: T[],
  catalog: readonly TestItem[] = INITIAL_TESTS_CATALOG,
  needsCatalogUpgrade = true,
  aliases: Record<string, string> = LEGACY_TEST_ID_ALIASES,
  userDeletedIds: ReadonlySet<string> = new Set(),
  options: ReconcileStoreTestsOptions = {}
): { changed: boolean; insertedTests: TestItem[]; updatedExistingTests: T[] } {
  const allowRangeOverwrite = Boolean(options.allowRangeOverwrite);
  const allowCalculatedPriceReset = Boolean(options.allowCalculatedPriceReset);
  const indexes = buildTestLookupIndexes(storeTests, aliases);
  const deletedKeys = buildNormalizedDeletedKeySet(userDeletedIds, aliases);
  const insertedTests: TestItem[] = [];
  const updatedExistingTests: T[] = [];
  let changed = false;

  for (const catalogItem of catalog) {
    if (isCatalogItemDeletedByUser(catalogItem, deletedKeys, indexes.reverseAliases, aliases)) {
      continue;
    }
    const found = findCatalogTestMatch(catalogItem, indexes, aliases);
    if (!found) {
      const cloned = JSON.parse(JSON.stringify(catalogItem)) as T;
      storeTests.push(cloned);
      registerIndexedTest(indexes, cloned);
      insertedTests.push(cloned as unknown as TestItem);
      changed = true;
      continue;
    }

    if (found.active === false) {
      continue;
    }

    if (!allowRangeOverwrite && !allowCalculatedPriceReset) {
      continue;
    }

    let touched = false;
    const isUserEdited = Boolean(found.isUserEdited);
    const hasUserEditedSubRanges =
      Array.isArray(found.referenceRanges) &&
      found.referenceRanges.some((rr: any) => Boolean(rr?.isUserEdited));

    if (allowRangeOverwrite && catalogItem.loincCode && !found.loincCode) {
      found.loincCode = catalogItem.loincCode;
      touched = true;
    }

    if (allowRangeOverwrite && !isUserEdited && !hasUserEditedSubRanges && needsCatalogUpgrade) {
      for (const k of SAFE_GAP_FILL_KEYS) {
        const cv = (catalogItem as any)[k];
        const fv = (found as any)[k];
        if (cv !== undefined && cv !== null && cv !== '' && cv !== 'Normal' && cv !== '—') {
          if (fv === undefined || fv === null || fv === '' || fv === 'Normal' || fv === '—') {
            (found as any)[k] = cv;
            touched = true;
          }
        }
      }

      for (const k of NORMAL_RANGE_SYNC_KEYS) {
        const cv = (catalogItem as any)[k];
        const fv = (found as any)[k];
        if (cv !== undefined) {
          if (fv !== cv) {
            (found as any)[k] = cv;
            touched = true;
          }
        } else if (fv !== undefined && fv !== null) {
          (found as any)[k] = null;
          touched = true;
        }
      }

      const targetRanges = Array.isArray(catalogItem.referenceRanges)
        ? catalogItem.referenceRanges
        : [];
      const currentRanges = Array.isArray(found.referenceRanges) ? found.referenceRanges : [];
      if (targetRanges.length > 0) {
        if (JSON.stringify(currentRanges) !== JSON.stringify(targetRanges)) {
          found.referenceRanges = JSON.parse(JSON.stringify(targetRanges));
          touched = true;
        }
      } else if (currentRanges.length > 0) {
        delete found.referenceRanges;
        touched = true;
      }
    }

    if (allowCalculatedPriceReset && catalogItem.isCalculated && !isUserEdited && found.price !== 0) {
      found.price = 0;
      touched = true;
    }

    if (touched) {
      updatedExistingTests.push(found);
      changed = true;
    }
  }

  return { changed, insertedTests, updatedExistingTests };
}

export function toNullableNumber(val: unknown): number | null {
  if (val === undefined || val === null || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

/**
 * Normalizes a catalog/store test object into SQLite TestCatalog column values.
 */
export function toCatalogDbRecord(t: any) {
  return {
    code: t.code || null,
    name: t.name,
    arabicName: t.arabicName || null,
    category: normalizeSectionToEnglish(t.category),
    price: Number(t.price) || 0,
    costEstimate: toNullableNumber(t.costEstimate) ?? toNullableNumber(t.cost) ?? 0,
    refRangeLow: toNullableNumber(t.refRangeLow),
    refRangeHigh: toNullableNumber(t.refRangeHigh),
    normalMaleLow: toNullableNumber(t.normalMaleLow),
    normalMaleHigh: toNullableNumber(t.normalMaleHigh),
    normalFemaleLow: toNullableNumber(t.normalFemaleLow),
    normalFemaleHigh: toNullableNumber(t.normalFemaleHigh),
    criticalLow: toNullableNumber(t.criticalLow),
    criticalHigh: toNullableNumber(t.criticalHigh),
    refRangeText: t.refRangeText !== undefined ? (t.refRangeText || null) : (t.normalRange || null),
    unit: t.unit || null,
    sampleType: t.sampleType || 'مصل الدم (Serum)',
    active: t.active !== undefined ? Boolean(t.active) : true,
    specialtyId: t.specialtyId || null,
    groupId: t.groupId || null,
    sortOrder: toNullableNumber(t.sortOrder),
  };
}

/**
 * Normalizes a structured reference range entry into SQLite ReferenceRange column values.
 */
export function toReferenceRangeDbRecord(rr: any) {
  return {
    label: rr.label || 'المعدل العام',
    sex: rr.sex || 'any',
    ageMin: toNullableNumber(rr.ageMin),
    ageMax: toNullableNumber(rr.ageMax),
    ageUnit: rr.ageUnit || 'years',
    low: toNullableNumber(rr.low) ?? toNullableNumber(rr.min),
    high: toNullableNumber(rr.high) ?? toNullableNumber(rr.max),
    text: rr.text || null,
    unit: rr.unit || null,
    note: rr.note || null,
    source: rr.source || null,
    sourceUrl: rr.sourceUrl || null,
    isUserEdited: Boolean(rr.isUserEdited),
    sortOrder: Number(rr.sortOrder || 0),
  };
}

export interface CatalogRangeUpdateItem {
  testId: string;
  scalarChanged: boolean;
  scalarData: {
    refRangeLow: number | null;
    refRangeHigh: number | null;
    normalMaleLow: number | null;
    normalMaleHigh: number | null;
    normalFemaleLow: number | null;
    normalFemaleHigh: number | null;
    refRangeText: string | null;
  };
  rangesChanged: boolean;
  targetRanges: any[];
}

function referenceRangesDiffer(existingRanges: any[], targetRanges: any[]): boolean {
  if (existingRanges.length !== targetRanges.length) return true;
  for (let i = 0; i < targetRanges.length; i++) {
    const cur = existingRanges[i];
    const tgt = toReferenceRangeDbRecord({ ...targetRanges[i], sortOrder: targetRanges[i]?.sortOrder ?? i });
    if (
      normNullableText(cur.label) !== normNullableText(tgt.label) ||
      normNullableText(cur.sex) !== normNullableText(tgt.sex) ||
      toNullableNumber(cur.ageMin) !== tgt.ageMin ||
      toNullableNumber(cur.ageMax) !== tgt.ageMax ||
      normNullableText(cur.ageUnit) !== normNullableText(tgt.ageUnit) ||
      toNullableNumber(cur.low) !== tgt.low ||
      toNullableNumber(cur.high) !== tgt.high ||
      normNullableText(cur.text) !== normNullableText(tgt.text) ||
      normNullableText(cur.unit) !== normNullableText(tgt.unit) ||
      Number(cur.sortOrder ?? 0) !== Number(tgt.sortOrder ?? 0)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Computes non-destructive normal-range updates for SQLite `TestCatalog` & `ReferenceRange` rows.
 * Skips inactive tests and any test in `userEditedTestIds` or `userRangeEditedIds`
 * or marked `isUserEdited === true` (never overwrites customer customizations).
 */
export function computeCatalogRangeUpdates<T extends MinimalTestRow>(
  existingTests: readonly T[],
  existingRangesByTestId: ReadonlyMap<string, any[]>,
  userEditedTestIds: ReadonlySet<string>,
  catalog: readonly TestItem[] = INITIAL_TESTS_CATALOG,
  aliases: Record<string, string> = LEGACY_TEST_ID_ALIASES,
  userRangeEditedIds: ReadonlySet<string> = new Set()
): CatalogRangeUpdateItem[] {
  const indexes = buildTestLookupIndexes(existingTests, aliases);
  const updates: CatalogRangeUpdateItem[] = [];
  const seenDbIds = new Set<string>();

  for (const catalogItem of catalog) {
    const existing = findCatalogTestMatch(catalogItem, indexes, aliases);
    if (!existing || seenDbIds.has(existing.id)) continue;
    seenDbIds.add(existing.id);

    if (existing.active === false) continue;
    if (existing.isUserEdited === true) continue;
    if (userEditedTestIds.has(existing.id)) continue;
    if (userRangeEditedIds.has(existing.id)) continue;
    if (
      Array.isArray(existing.referenceRanges) &&
      existing.referenceRanges.some((rr: any) => Boolean(rr?.isUserEdited))
    ) {
      continue;
    }

    const currentRanges = existingRangesByTestId.get(existing.id) || [];
    if (currentRanges.some((rr) => Boolean(rr?.isUserEdited))) continue;

    const targetRecord = toCatalogDbRecord(catalogItem);
    const scalarData = {
      refRangeLow: targetRecord.refRangeLow,
      refRangeHigh: targetRecord.refRangeHigh,
      normalMaleLow: targetRecord.normalMaleLow,
      normalMaleHigh: targetRecord.normalMaleHigh,
      normalFemaleLow: targetRecord.normalFemaleLow,
      normalFemaleHigh: targetRecord.normalFemaleHigh,
      refRangeText: targetRecord.refRangeText,
    };

    const scalarChanged =
      toNullableNumber(existing.refRangeLow) !== scalarData.refRangeLow ||
      toNullableNumber(existing.refRangeHigh) !== scalarData.refRangeHigh ||
      toNullableNumber(existing.normalMaleLow) !== scalarData.normalMaleLow ||
      toNullableNumber(existing.normalMaleHigh) !== scalarData.normalMaleHigh ||
      toNullableNumber(existing.normalFemaleLow) !== scalarData.normalFemaleLow ||
      toNullableNumber(existing.normalFemaleHigh) !== scalarData.normalFemaleHigh ||
      normNullableText(existing.refRangeText) !== normNullableText(scalarData.refRangeText);

    const targetRanges = Array.isArray(catalogItem.referenceRanges)
      ? catalogItem.referenceRanges
      : [];
    const rangesChanged = referenceRangesDiffer(currentRanges, targetRanges);

    if (scalarChanged || rangesChanged) {
      updates.push({
        testId: existing.id,
        scalarChanged,
        scalarData,
        rangesChanged,
        targetRanges,
      });
    }
  }

  return updates;
}
