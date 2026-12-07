import crypto from 'crypto';
import { normalizeSectionToEnglish } from '@lab-manager/domain';
import { SQLITE_TX_OPTIONS, withSqliteRetry } from '../sqliteLock';
import { ensureSqliteCatalogSynced } from '../sqliteSync';
import { scheduleConfigLockSnapshotCapture } from '../configLockSnapshot';
import { recordAuditLogInTx } from './auditRepo';
import {
  clampLimit,
  ensureDbReady,
  ensureReadOnlyDbReady,
  parseJsonSafe,
  toIsoString,
} from './dbMode';
import { normalizeTestNameKey } from './normalization';

const BULK_CATALOG_TX_OPTIONS = { maxWait: 15000, timeout: 60000 } as const;

export interface ReferenceRangeInput {
  id?: string;
  label?: string;
  sex?: string;
  ageMin?: number | null;
  ageMax?: number | null;
  ageUnit?: string;
  low?: number | null;
  high?: number | null;
  text?: string | null;
  unit?: string | null;
  note?: string | null;
  source?: string | null;
  sourceUrl?: string | null;
  isUserEdited?: boolean;
  sortOrder?: number;
}

export interface CatalogTestFilter {
  search?: string;
  category?: string;
  activeOnly?: boolean;
  specialtyId?: string;
  groupId?: string;
  limit?: number;
}

export interface DuplicateGroupReport {
  key: string;
  keeper: { id: string; code: string | null; name: string; sampleType: string | null; usageCount: number };
  duplicates: Array<{ id: string; code: string | null; name: string; sampleType: string | null; usageCount: number }>;
}

export const CATEGORY_OVERRIDES_KV_KEY = 'catalog:userCategoryEditedIds';
export const RANGE_OVERRIDES_KV_KEY = 'catalog:userRangeEditedIds';
export const DELETED_TESTS_KV_KEY = 'catalog:userDeletedIds';

async function readKvIdSet(client: any, key: string): Promise<Set<string>> {
  try {
    if (!client?.systemKV?.findUnique) return new Set();
    const row = await client.systemKV.findUnique({ where: { key } });
    if (!row?.valueJson) return new Set();
    const parsed = JSON.parse(row.valueJson);
    return Array.isArray(parsed) ? new Set(parsed.map(String).filter(Boolean)) : new Set();
  } catch {
    return new Set();
  }
}

async function addIdsToKvSet(tx: any, key: string, idsToAdd: string[]): Promise<void> {
  const cleaned = idsToAdd.map((x) => String(x || '').trim()).filter(Boolean);
  if (cleaned.length === 0) return;
  try {
    if (!tx?.systemKV?.findUnique || !tx?.systemKV?.upsert) return;
    const row = await tx.systemKV.findUnique({ where: { key } });
    const parsed = row?.valueJson ? JSON.parse(row.valueJson) : [];
    const set = new Set<string>(Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : []);
    let changed = false;
    for (const id of cleaned) {
      if (!set.has(id)) {
        set.add(id);
        changed = true;
      }
    }
    if (!changed) return;
    const serialized = JSON.stringify(Array.from(set));
    await tx.systemKV.upsert({
      where: { key },
      update: { valueJson: serialized },
      create: { key, valueJson: serialized },
    });
  } catch {
    // Best-effort tracking in SystemKV
  }
}

export async function getUserCategoryEditedIds(client: any): Promise<Set<string>> {
  return readKvIdSet(client, CATEGORY_OVERRIDES_KV_KEY);
}

export async function getUserRangeEditedIds(client: any): Promise<Set<string>> {
  return readKvIdSet(client, RANGE_OVERRIDES_KV_KEY);
}

export async function getUserDeletedIds(client: any): Promise<Set<string>> {
  return readKvIdSet(client, DELETED_TESTS_KV_KEY);
}

async function markUserCategoryEditedId(tx: any, testId: string): Promise<void> {
  await addIdsToKvSet(tx, CATEGORY_OVERRIDES_KV_KEY, [testId]);
}

async function markUserRangeEditedId(tx: any, testId: string): Promise<void> {
  await addIdsToKvSet(tx, RANGE_OVERRIDES_KV_KEY, [testId]);
}

async function markUserDeletedId(tx: any, testId: string): Promise<void> {
  await addIdsToKvSet(tx, DELETED_TESTS_KV_KEY, [testId]);
}

async function resolveUniqueReferenceRangeId(
  tx: any,
  testId: string,
  rawId: unknown,
  index: number,
  usedIds: Set<string>
): Promise<string> {
  const candidate = typeof rawId === 'string' ? rawId.trim() : '';
  const isTempId =
    !candidate ||
    candidate.startsWith('new_r_') ||
    candidate.startsWith('temp_') ||
    usedIds.has(candidate);

  if (!isTempId) {
    try {
      const collision = await tx.referenceRange.findUnique({
        where: { id: candidate },
        select: { id: true },
      });
      if (!collision) {
        usedIds.add(candidate);
        return candidate;
      }
    } catch {
      // Fall through to fresh collision-proof UUID
    }
  }

  let fresh = `rr-${testId}-${index}-${crypto.randomUUID().slice(0, 8)}`;
  while (usedIds.has(fresh)) {
    fresh = `rr-${testId}-${index}-${crypto.randomUUID().slice(0, 8)}`;
  }
  usedIds.add(fresh);
  return fresh;
}

function formatCatalogTest(
  row: any,
  editedCategoryIds?: Set<string>,
  editedRangeIds?: Set<string>
): any {
  const idStr = String(row.id);
  const formattedRanges = Array.isArray(row.referenceRanges)
    ? row.referenceRanges.map((rr: any) => ({
        id: String(rr.id),
        testId: String(rr.testId),
        label: String(rr.label || 'Default'),
        sex: String(rr.sex || 'any'),
        ageMin: rr.ageMin != null ? Number(rr.ageMin) : null,
        ageMax: rr.ageMax != null ? Number(rr.ageMax) : null,
        ageUnit: String(rr.ageUnit || 'years'),
        low: rr.low != null ? Number(rr.low) : null,
        high: rr.high != null ? Number(rr.high) : null,
        text: rr.text ?? null,
        unit: rr.unit ?? null,
        note: rr.note ?? null,
        source: rr.source ?? null,
        sourceUrl: rr.sourceUrl ?? null,
        isUserEdited: Boolean(rr.isUserEdited),
        sortOrder: Number(rr.sortOrder ?? 0),
      }))
    : [];

  return {
    id: idStr,
    code: row.code ?? null,
    name: String(row.name || ''),
    arabicName: row.arabicName ?? null,
    category: row.category || 'General',
    price: Number(row.price ?? 0),
    costEstimate: Number(row.costEstimate ?? 0),
    cost: Number(row.costEstimate ?? 0),
    refRangeLow: row.refRangeLow != null ? Number(row.refRangeLow) : null,
    refRangeHigh: row.refRangeHigh != null ? Number(row.refRangeHigh) : null,
    normalMaleLow: row.normalMaleLow != null ? Number(row.normalMaleLow) : null,
    normalMaleHigh: row.normalMaleHigh != null ? Number(row.normalMaleHigh) : null,
    normalFemaleLow: row.normalFemaleLow != null ? Number(row.normalFemaleLow) : null,
    normalFemaleHigh: row.normalFemaleHigh != null ? Number(row.normalFemaleHigh) : null,
    criticalLow: row.criticalLow != null ? Number(row.criticalLow) : null,
    criticalHigh: row.criticalHigh != null ? Number(row.criticalHigh) : null,
    refRangeText: row.refRangeText ?? null,
    normalRange: row.refRangeText ?? null,
    unit: row.unit ?? null,
    sampleType: row.sampleType ?? 'Serum',
    tubeType: row.tubeType ?? null,
    active: row.active !== false,
    specialtyId: row.specialtyId ?? null,
    groupId: row.groupId ?? null,
    categoryUserEdited: Boolean(row.categoryUserEdited || editedCategoryIds?.has(idStr)),
    isUserEdited: Boolean(
      row.isUserEdited ||
        editedRangeIds?.has(idStr) ||
        formattedRanges.some((rr: any) => Boolean(rr?.isUserEdited))
    ),
    sortOrder: row.sortOrder != null ? Number(row.sortOrder) : null,
    specialty: row.specialty ?? undefined,
    group: row.group ?? undefined,
    referenceRanges: formattedRanges,
  };
}

function formatPanel(row: any): any {
  const items = Array.isArray(row.items) ? row.items : [];
  return {
    id: String(row.id),
    name: String(row.name || ''),
    description: row.description ?? null,
    price: Number(row.price ?? 0),
    testIds: items.map((i: any) => String(i.testId)),
    items: items.map((i: any) => ({
      id: String(i.id),
      panelId: String(i.panelId),
      testId: String(i.testId),
      test: i.test ? formatCatalogTest(i.test) : undefined,
    })),
  };
}

function formatSpecialty(row: any): any {
  return {
    id: String(row.id),
    nameEn: String(row.nameEn || ''),
    nameAr: row.nameAr ?? null,
    sortOrder: Number(row.sortOrder ?? 0),
    isActive: row.isActive !== false,
    createdAt: toIsoString(row.createdAt),
    groups: Array.isArray(row.groups) ? row.groups.map(formatTestGroup) : undefined,
  };
}

function formatTestGroup(row: any): any {
  return {
    id: String(row.id),
    specialtyId: String(row.specialtyId),
    nameEn: String(row.nameEn || ''),
    nameAr: row.nameAr ?? null,
    sortOrder: Number(row.sortOrder ?? 0),
    isActive: row.isActive !== false,
    createdAt: toIsoString(row.createdAt),
  };
}

function parseNullableNum(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const CATALOG_MEM_CACHE_TTL_MS = 30 * 60 * 1000;

interface CatalogRepoMemCache {
  version: number;
  dbUrl: string;
  tests?: { data: any[]; expiresAt: number };
  testsById?: { data: Map<string, any>; expiresAt: number };
  panels?: { data: any[]; expiresAt: number };
  specialties?: { data: any[]; expiresAt: number };
  testGroups?: { data: any[]; expiresAt: number };
}

const globalForCatalogRepo = globalThis as unknown as {
  __labryoCatalogRepoMemCache?: CatalogRepoMemCache;
};

function getCatalogMemCache(): CatalogRepoMemCache {
  const currentDbUrl = process.env.DATABASE_URL || '';
  let c = globalForCatalogRepo.__labryoCatalogRepoMemCache;
  if (!c) {
    c = { version: 1, dbUrl: currentDbUrl };
    globalForCatalogRepo.__labryoCatalogRepoMemCache = c;
  } else if (c.dbUrl !== currentDbUrl) {
    c.version += 1;
    c.dbUrl = currentDbUrl;
    c.tests = undefined;
    c.testsById = undefined;
    c.panels = undefined;
    c.specialties = undefined;
    c.testGroups = undefined;
  }
  return c;
}

export function getCatalogRepoCacheVersion(): number {
  return getCatalogMemCache().version;
}

export function invalidateCatalogRepoCache(): void {
  const c = getCatalogMemCache();
  c.version += 1;
  c.tests = undefined;
  c.testsById = undefined;
  c.panels = undefined;
  c.specialties = undefined;
  c.testGroups = undefined;
}

async function refreshGlobalCatalogCache(): Promise<void> {
  invalidateCatalogRepoCache();
  const g = globalThis as any;
  if (!g.__labStore || typeof g.__labStore !== 'object') return;
  try {
    const [tests, panels, specialties, testGroups] = await Promise.all([
      listCatalogTestsSql(),
      listPanelsSql(),
      listSpecialtiesSql(),
      listTestGroupsSql(),
    ]);
    g.__labStore.tests = tests;
    g.__labStore.panels = panels;
    g.__labStore.specialties = specialties;
    g.__labStore.testGroups = testGroups;
  } catch {
    // Cache refresh is strictly best-effort.
  }
}

export async function listCatalogTestsSql(filters: CatalogTestFilter = {}): Promise<any[]> {
  const mem = getCatalogMemCache();
  const now = Date.now();
  let allTests: any[];
  if (mem.tests && now < mem.tests.expiresAt) {
    allTests = mem.tests.data;
  } else {
    const client = await ensureDbReady();
    await ensureSqliteCatalogSynced(client);
    const [rows, editedCategoryIds, editedRangeIds] = await Promise.all([
      withSqliteRetry(
        () =>
          client.testCatalog.findMany({
            include: {
              referenceRanges: { orderBy: { sortOrder: 'asc' } },
            },
            orderBy: [{ sortOrder: 'asc' }, { category: 'asc' }, { name: 'asc' }],
          }),
        'catalog-tests-list'
      ),
      getUserCategoryEditedIds(client),
      getUserRangeEditedIds(client),
    ]);
    allTests = rows.map((r: any) => formatCatalogTest(r, editedCategoryIds, editedRangeIds));
    const expiresAt = Date.now() + CATALOG_MEM_CACHE_TTL_MS;
    mem.tests = { data: allTests, expiresAt };
    const byId = new Map<string, any>();
    for (let i = 0; i < allTests.length; i += 1) {
      const t = allTests[i];
      if (t && t.id) byId.set(String(t.id), t);
    }
    mem.testsById = { data: byId, expiresAt };
  }

  let filtered = allTests;
  if (filters.activeOnly) filtered = filtered.filter((t: any) => t.active !== false);
  if (filters.category && filters.category !== 'ALL') {
    const targetCategory = normalizeSectionToEnglish(filters.category);
    filtered = filtered.filter(
      (t: any) =>
        t.category === filters.category ||
        t.category === targetCategory ||
        normalizeSectionToEnglish(t.category) === targetCategory
    );
  }
  if (filters.specialtyId) filtered = filtered.filter((t: any) => t.specialtyId === filters.specialtyId);
  if (filters.groupId) filtered = filtered.filter((t: any) => t.groupId === filters.groupId);
  const search = filters.search?.trim().toLowerCase();
  if (search) {
    filtered = filtered.filter(
      (t: any) =>
        (t.name || '').toLowerCase().includes(search) ||
        (t.code || '').toLowerCase().includes(search) ||
        (t.arabicName || '').toLowerCase().includes(search)
    );
  }
  return filters.limit ? filtered.slice(0, clampLimit(filters.limit, 1000, 5000)) : filtered;
}

/**
 * O(1) in-memory Map of formatted catalog tests (including sorted referenceRanges) backed by
 * `CatalogRepoMemCache`. Eliminates repetitive 3-level Prisma nested includes on list queries.
 */
export async function getCatalogTestMapSql(): Promise<Map<string, any>> {
  const mem = getCatalogMemCache();
  const now = Date.now();
  if (mem.testsById && now < mem.testsById.expiresAt) {
    return mem.testsById.data;
  }
  const allTests = await listCatalogTestsSql();
  const freshMem = getCatalogMemCache();
  if (freshMem.testsById && Date.now() < freshMem.testsById.expiresAt) {
    return freshMem.testsById.data;
  }
  const byId = new Map<string, any>();
  for (let i = 0; i < allTests.length; i += 1) {
    const t = allTests[i];
    if (t && t.id) byId.set(String(t.id), t);
  }
  freshMem.testsById = { data: byId, expiresAt: Date.now() + CATALOG_MEM_CACHE_TTL_MS };
  return byId;
}

export async function getCatalogTestByIdOrCodeSql(idOrCode: string): Promise<any | null> {
  const key = String(idOrCode || '').trim();
  if (!key) return null;

  const client = await ensureDbReady();
  await ensureSqliteCatalogSynced(client);
  const [row, editedCategoryIds, editedRangeIds] = await Promise.all([
    withSqliteRetry(
      () =>
        client.testCatalog.findFirst({
          where: { OR: [{ id: key }, { code: key }] },
          orderBy: { active: 'desc' },
          include: {
            referenceRanges: { orderBy: { sortOrder: 'asc' } },
            specialty: true,
            group: true,
          },
        }),
      'catalog-test-lookup'
    ),
    getUserCategoryEditedIds(client),
    getUserRangeEditedIds(client),
  ]);

  return row ? formatCatalogTest(row, editedCategoryIds, editedRangeIds) : null;
}

export async function createTestSql(data: Record<string, any>): Promise<any> {
  const name = String(data?.name || '').trim();
  if (!name) throw new Error('اسم الفحص مطلوب');

  const client = await ensureDbReady();
  const requestedId = data.id ? String(data.id).trim() : '';
  const ranges: ReferenceRangeInput[] = Array.isArray(data.referenceRanges) ? data.referenceRanges : [];
  const rawCategory =
    typeof data.category === 'string' && data.category.trim().length > 0
      ? data.category.trim()
      : 'Clinical Chemistry & Diabetes';

  const created = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        // If requestedId already exists (e.g. a soft-deleted historical row with active: false),
        // preserve that historical row untouched so SampleTest references stay intact,
        // and create the new active test with a fresh unique ID.
        let id = requestedId || `test-${crypto.randomUUID()}`;
        if (requestedId) {
          const existingRow = await tx.testCatalog.findUnique({
            where: { id: requestedId },
            select: { id: true },
          });
          if (existingRow) {
            id = `test-${crypto.randomUUID()}`;
          }
        }

        await tx.testCatalog.create({
          data: {
            id,
            code: data.code != null && String(data.code).trim() !== '' ? String(data.code).trim() : null,
            name,
            arabicName: data.arabicName ?? null,
            category: rawCategory,
            price: Number(data.price ?? 0),
            costEstimate: Number(data.costEstimate ?? data.cost ?? 0),
            refRangeLow: parseNullableNum(data.refRangeLow),
            refRangeHigh: parseNullableNum(data.refRangeHigh),
            normalMaleLow: parseNullableNum(data.normalMaleLow),
            normalMaleHigh: parseNullableNum(data.normalMaleHigh),
            normalFemaleLow: parseNullableNum(data.normalFemaleLow),
            normalFemaleHigh: parseNullableNum(data.normalFemaleHigh),
            criticalLow: parseNullableNum(data.criticalLow),
            criticalHigh: parseNullableNum(data.criticalHigh),
            refRangeText: data.refRangeText ?? data.normalRange ?? null,
            unit: data.unit ?? null,
            sampleType: data.sampleType ?? 'Serum',
            tubeType: data.tubeType ?? null,
            active: data.active !== false,
            specialtyId: data.specialtyId || null,
            groupId: data.groupId || null,
            sortOrder: data.sortOrder != null ? Math.trunc(Number(data.sortOrder)) : null,
          },
        });

        const usedRangeIds = new Set<string>();
        for (let i = 0; i < ranges.length; i++) {
          const rr = ranges[i];
          if (!rr) continue;
          const rangeId = await resolveUniqueReferenceRangeId(tx, id, rr.id, i, usedRangeIds);
          await tx.referenceRange.create({
            data: {
              id: rangeId,
              testId: id,
              label: String(rr.label || 'Default'),
              sex: String(rr.sex || 'any'),
              ageMin: parseNullableNum(rr.ageMin),
              ageMax: parseNullableNum(rr.ageMax),
              ageUnit: String(rr.ageUnit || 'years'),
              low: parseNullableNum(rr.low),
              high: parseNullableNum(rr.high),
              text: rr.text ?? null,
              unit: rr.unit ?? null,
              note: rr.note ?? null,
              source: rr.source ?? null,
              sourceUrl: rr.sourceUrl ?? null,
              isUserEdited: rr.isUserEdited !== false,
              sortOrder: rr.sortOrder != null ? Math.trunc(Number(rr.sortOrder)) : i,
            },
          });
        }

        // Always lock both category & normal ranges on user-created / re-added tests
        // so canonical catalog sync / printing never overwrites customer definitions.
        await markUserCategoryEditedId(tx, id);
        await markUserRangeEditedId(tx, id);

        return tx.testCatalog.findUniqueOrThrow({
          where: { id },
          include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } },
        });
      }, SQLITE_TX_OPTIONS),
    'catalog-test-create'
  );

  await refreshGlobalCatalogCache();
  scheduleConfigLockSnapshotCapture(client);
  return formatCatalogTest({ ...created, categoryUserEdited: true, isUserEdited: true });
}

export async function updateTestSql(id: string, data: Record<string, any>): Promise<any | null> {
  const client = await ensureDbReady();
  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.testCatalog.findUnique({ where: { id } });
        if (!existing) return null;

        const patch: Record<string, any> = {};
        if (data.code !== undefined) patch.code = data.code ? String(data.code).trim() : null;
        if (data.name !== undefined) patch.name = String(data.name).trim();
        if (data.arabicName !== undefined) patch.arabicName = data.arabicName ?? null;

        let nextCategory: string | undefined;
        if (data.category !== undefined) {
          const trimmedCat = String(data.category || '').trim();
          nextCategory = trimmedCat.length > 0 ? trimmedCat : 'General';
          patch.category = nextCategory;
        }
        if (data.price !== undefined) patch.price = Number(data.price);
        if (data.costEstimate !== undefined || data.cost !== undefined) {
          patch.costEstimate = Number(data.costEstimate ?? data.cost ?? 0);
        }
        if (data.refRangeLow !== undefined) patch.refRangeLow = parseNullableNum(data.refRangeLow);
        if (data.refRangeHigh !== undefined) patch.refRangeHigh = parseNullableNum(data.refRangeHigh);
        if (data.normalMaleLow !== undefined) patch.normalMaleLow = parseNullableNum(data.normalMaleLow);
        if (data.normalMaleHigh !== undefined) patch.normalMaleHigh = parseNullableNum(data.normalMaleHigh);
        if (data.normalFemaleLow !== undefined) patch.normalFemaleLow = parseNullableNum(data.normalFemaleLow);
        if (data.normalFemaleHigh !== undefined) patch.normalFemaleHigh = parseNullableNum(data.normalFemaleHigh);
        if (data.criticalLow !== undefined) patch.criticalLow = parseNullableNum(data.criticalLow);
        if (data.criticalHigh !== undefined) patch.criticalHigh = parseNullableNum(data.criticalHigh);
        if (data.refRangeText !== undefined || data.normalRange !== undefined) {
          patch.refRangeText = data.refRangeText ?? data.normalRange ?? null;
        }
        if (data.unit !== undefined) patch.unit = data.unit ?? null;
        if (data.sampleType !== undefined) patch.sampleType = data.sampleType ?? 'Serum';
        if (data.tubeType !== undefined) patch.tubeType = data.tubeType ?? null;
        if (data.active !== undefined) patch.active = Boolean(data.active);
        if (data.specialtyId !== undefined) patch.specialtyId = data.specialtyId || null;
        if (data.groupId !== undefined) patch.groupId = data.groupId || null;
        if (data.sortOrder !== undefined) {
          patch.sortOrder = data.sortOrder != null ? Math.trunc(Number(data.sortOrder)) : null;
        }

        const categoryActuallyChanged =
          nextCategory !== undefined && nextCategory !== String(existing.category ?? '');

        // If user explicitly changed the category without specifying specialtyId/groupId,
        // clear stale legacy specialtyId/groupId so printing & grouping obey the new section.
        if (
          categoryActuallyChanged &&
          data.specialtyId === undefined &&
          data.groupId === undefined
        ) {
          patch.specialtyId = null;
          patch.groupId = null;
        }

        if (Object.keys(patch).length > 0) {
          await tx.testCatalog.update({ where: { id }, data: patch });
        }

        // Only lock category in SystemKV when the user actually changed it.
        if (categoryActuallyChanged) {
          await markUserCategoryEditedId(tx, id);
        }

        const rangeFieldTouched =
          Array.isArray(data.referenceRanges) ||
          data.refRangeText !== undefined ||
          data.normalRange !== undefined ||
          data.refRangeLow !== undefined ||
          data.refRangeHigh !== undefined ||
          data.normalMaleLow !== undefined ||
          data.normalMaleHigh !== undefined ||
          data.normalFemaleLow !== undefined ||
          data.normalFemaleHigh !== undefined ||
          data.criticalLow !== undefined ||
          data.criticalHigh !== undefined ||
          data.isUserEdited === true;

        if (rangeFieldTouched) {
          await markUserRangeEditedId(tx, id);
        }

        if (Array.isArray(data.referenceRanges)) {
          await tx.referenceRange.deleteMany({ where: { testId: id } });
          const usedRangeIds = new Set<string>();
          for (let i = 0; i < data.referenceRanges.length; i++) {
            const rr = data.referenceRanges[i];
            if (!rr) continue;
            const rangeId = await resolveUniqueReferenceRangeId(tx, id, rr.id, i, usedRangeIds);
            await tx.referenceRange.create({
              data: {
                id: rangeId,
                testId: id,
                label: String(rr.label || 'Default'),
                sex: String(rr.sex || 'any'),
                ageMin: parseNullableNum(rr.ageMin),
                ageMax: parseNullableNum(rr.ageMax),
                ageUnit: String(rr.ageUnit || 'years'),
                low: parseNullableNum(rr.low),
                high: parseNullableNum(rr.high),
                text: rr.text ?? null,
                unit: rr.unit ?? null,
                note: rr.note ?? null,
                source: rr.source ?? null,
                sourceUrl: rr.sourceUrl ?? null,
                isUserEdited: rr.isUserEdited !== false,
                sortOrder: rr.sortOrder != null ? Math.trunc(Number(rr.sortOrder)) : i,
              },
            });
          }
        }

        return tx.testCatalog.findUniqueOrThrow({
          where: { id },
          include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } },
        });
      }, SQLITE_TX_OPTIONS),
    'catalog-test-update'
  );

  if (!updated) return null;
  const [editedCategoryIds, editedRangeIds] = await Promise.all([
    getUserCategoryEditedIds(client),
    getUserRangeEditedIds(client),
  ]);
  await refreshGlobalCatalogCache();
  scheduleConfigLockSnapshotCapture(client);
  return formatCatalogTest(updated, editedCategoryIds, editedRangeIds);
}

export async function deleteTestSql(id: string): Promise<boolean> {
  const client = await ensureDbReady();
  const removed = await withSqliteRetry(
    async () =>
      client.$transaction(async (tx) => {
        const existing = await tx.testCatalog.findUnique({
          where: { id },
          select: { id: true, code: true, name: true },
        });
        if (!existing) return false;

        // Soft-delete instead of hard-delete so historical SampleTest records (which have
        // onDelete: Cascade in schema.prisma) are NEVER wiped, and record `id` in
        // catalog:userDeletedIds so ensureSqliteCatalogSynced never resurrects it.
        await tx.testCatalog.update({
          where: { id: existing.id },
          data: { active: false },
        });
        await markUserDeletedId(tx, existing.id);
        return true;
      }, SQLITE_TX_OPTIONS),
    'catalog-test-delete'
  );

  if (removed) {
    await refreshGlobalCatalogCache();
    scheduleConfigLockSnapshotCapture(client);
  }
  return removed;
}

export async function listPanelsSql(): Promise<any[]> {
  const mem = getCatalogMemCache();
  if (mem.panels && Date.now() < mem.panels.expiresAt) {
    return mem.panels.data;
  }

  const client = await ensureDbReady();
  const rows = await withSqliteRetry(
    () =>
      client.testPanel.findMany({
        include: {
          items: { include: { test: true } },
        },
        orderBy: { name: 'asc' },
      }),
    'catalog-panels-list'
  );

  const formatted = rows.map(formatPanel);
  mem.panels = { data: formatted, expiresAt: Date.now() + CATALOG_MEM_CACHE_TTL_MS };
  return formatted;
}

export async function createPanelSql(data: {
  id?: string;
  name: string;
  description?: string | null;
  price?: number;
  testIds?: string[];
}): Promise<any> {
  const name = String(data?.name || '').trim();
  if (!name) throw new Error('اسم الباقة مطلوب');

  const client = await ensureDbReady();
  const id = data.id ? String(data.id) : `panel_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const uniqueTestIds = Array.from(new Set((data.testIds || []).map(String).filter(Boolean)));

  const created = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        await tx.testPanel.create({
          data: {
            id,
            name,
            description: data.description ?? null,
            price: Number(data.price ?? 0),
          },
        });

        for (const testId of uniqueTestIds) {
          await tx.testPanelItem.create({
            data: {
              id: `${id}_${testId}`,
              panelId: id,
              testId,
            },
          });
        }

        return tx.testPanel.findUniqueOrThrow({
          where: { id },
          include: { items: { include: { test: true } } },
        });
      }, SQLITE_TX_OPTIONS),
    'catalog-panel-create'
  );

  await refreshGlobalCatalogCache();
  return formatPanel(created);
}

export async function updatePanelSql(
  id: string,
  data: Partial<{ name: string; description?: string | null; price: number; testIds: string[] }>
): Promise<any | null> {
  const client = await ensureDbReady();
  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.testPanel.findUnique({ where: { id } });
        if (!existing) return null;

        await tx.testPanel.update({
          where: { id },
          data: {
            name: data.name !== undefined ? String(data.name).trim() : existing.name,
            description: data.description !== undefined ? (data.description ?? null) : existing.description,
            price: data.price !== undefined ? Number(data.price) : existing.price,
          },
        });

        if (Array.isArray(data.testIds)) {
          await tx.testPanelItem.deleteMany({ where: { panelId: id } });
          const uniqueTestIds = Array.from(new Set(data.testIds.map(String).filter(Boolean)));
          for (const testId of uniqueTestIds) {
            await tx.testPanelItem.create({
              data: {
                id: `${id}_${testId}`,
                panelId: id,
                testId,
              },
            });
          }
        }

        return tx.testPanel.findUniqueOrThrow({
          where: { id },
          include: { items: { include: { test: true } } },
        });
      }, SQLITE_TX_OPTIONS),
    'catalog-panel-update'
  );

  if (!updated) return null;
  await refreshGlobalCatalogCache();
  return formatPanel(updated);
}

export async function deletePanelSql(id: string): Promise<boolean> {
  const client = await ensureDbReady();
  const removed = await withSqliteRetry(
    async () => {
      const existing = await client.testPanel.findUnique({ where: { id }, select: { id: true } });
      if (!existing) return false;
      await client.testPanel.delete({ where: { id } });
      return true;
    },
    'catalog-panel-delete'
  );

  if (removed) await refreshGlobalCatalogCache();
  return removed;
}

export async function listSpecialtiesSql(): Promise<any[]> {
  const mem = getCatalogMemCache();
  if (mem.specialties && Date.now() < mem.specialties.expiresAt) {
    return mem.specialties.data;
  }

  const client = await ensureDbReady();
  const rows = await withSqliteRetry(
    () =>
      client.specialty.findMany({
        include: { groups: { orderBy: { sortOrder: 'asc' } } },
        orderBy: { sortOrder: 'asc' },
      }),
    'catalog-specialties-list'
  );
  const formatted = rows.map(formatSpecialty);
  mem.specialties = { data: formatted, expiresAt: Date.now() + CATALOG_MEM_CACHE_TTL_MS };
  return formatted;
}

export async function createSpecialtySql(data: {
  nameEn: string;
  nameAr?: string;
  sortOrder?: number;
  isActive?: boolean;
}): Promise<any> {
  const client = await ensureDbReady();
  const count = await withSqliteRetry(() => client.specialty.count(), 'catalog-specialty-count');
  const created = await withSqliteRetry(
    () =>
      client.specialty.create({
        data: {
          id: `spec-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          nameEn: String(data.nameEn || '').trim(),
          nameAr: data.nameAr ? String(data.nameAr).trim() : null,
          sortOrder: data.sortOrder != null ? Math.trunc(Number(data.sortOrder)) : count + 1,
          isActive: data.isActive !== false,
        },
      }),
    'catalog-specialty-create'
  );

  await refreshGlobalCatalogCache();
  return formatSpecialty(created);
}

export async function updateSpecialtySql(
  id: string,
  data: Partial<{ nameEn: string; nameAr?: string | null; sortOrder?: number; isActive?: boolean }>
): Promise<any> {
  const client = await ensureDbReady();
  const existing = await withSqliteRetry(() => client.specialty.findUnique({ where: { id } }), 'catalog-specialty-find');
  if (!existing) throw new Error('الاختصاص غير موجود');

  const updated = await withSqliteRetry(
    () =>
      client.specialty.update({
        where: { id },
        data: {
          nameEn: data.nameEn !== undefined ? String(data.nameEn).trim() : existing.nameEn,
          nameAr: data.nameAr !== undefined ? (data.nameAr ? String(data.nameAr).trim() : null) : existing.nameAr,
          sortOrder: data.sortOrder !== undefined ? Math.trunc(Number(data.sortOrder)) : existing.sortOrder,
          isActive: data.isActive !== undefined ? Boolean(data.isActive) : existing.isActive,
        },
      }),
    'catalog-specialty-update'
  );

  await refreshGlobalCatalogCache();
  return formatSpecialty(updated);
}

export async function deleteSpecialtySql(id: string): Promise<{ success: boolean }> {
  const client = await ensureDbReady();
  await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.specialty.findUnique({ where: { id } });
        if (!existing) throw new Error('الاختصاص غير موجود');
        await tx.testCatalog.updateMany({
          where: { specialtyId: id },
          data: { specialtyId: null, groupId: null, sortOrder: null },
        });
        await tx.specialty.delete({ where: { id } });
      }, SQLITE_TX_OPTIONS),
    'catalog-specialty-delete'
  );

  await refreshGlobalCatalogCache();
  return { success: true };
}

export async function listTestGroupsSql(): Promise<any[]> {
  const mem = getCatalogMemCache();
  if (mem.testGroups && Date.now() < mem.testGroups.expiresAt) {
    return mem.testGroups.data;
  }

  const client = await ensureDbReady();
  const rows = await withSqliteRetry(
    () => client.testGroup.findMany({ orderBy: { sortOrder: 'asc' } }),
    'catalog-groups-list'
  );
  const formatted = rows.map(formatTestGroup);
  mem.testGroups = { data: formatted, expiresAt: Date.now() + CATALOG_MEM_CACHE_TTL_MS };
  return formatted;
}

export async function createTestGroupSql(data: {
  specialtyId: string;
  nameEn: string;
  nameAr?: string;
  sortOrder?: number;
  isActive?: boolean;
}): Promise<any> {
  const client = await ensureDbReady();
  const count = await withSqliteRetry(
    () => client.testGroup.count({ where: { specialtyId: data.specialtyId } }),
    'catalog-group-count'
  );
  const created = await withSqliteRetry(
    () =>
      client.testGroup.create({
        data: {
          id: `grp-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          specialtyId: String(data.specialtyId),
          nameEn: String(data.nameEn || '').trim(),
          nameAr: data.nameAr ? String(data.nameAr).trim() : null,
          sortOrder: data.sortOrder != null ? Math.trunc(Number(data.sortOrder)) : count + 1,
          isActive: data.isActive !== false,
        },
      }),
    'catalog-group-create'
  );

  await refreshGlobalCatalogCache();
  return formatTestGroup(created);
}

export async function updateTestGroupSql(
  id: string,
  data: Partial<{ nameEn: string; nameAr?: string | null; sortOrder?: number; isActive?: boolean }>
): Promise<any> {
  const client = await ensureDbReady();
  const existing = await withSqliteRetry(() => client.testGroup.findUnique({ where: { id } }), 'catalog-group-find');
  if (!existing) throw new Error('المجموعة غير موجودة');

  const updated = await withSqliteRetry(
    () =>
      client.testGroup.update({
        where: { id },
        data: {
          nameEn: data.nameEn !== undefined ? String(data.nameEn).trim() : existing.nameEn,
          nameAr: data.nameAr !== undefined ? (data.nameAr ? String(data.nameAr).trim() : null) : existing.nameAr,
          sortOrder: data.sortOrder !== undefined ? Math.trunc(Number(data.sortOrder)) : existing.sortOrder,
          isActive: data.isActive !== undefined ? Boolean(data.isActive) : existing.isActive,
        },
      }),
    'catalog-group-update'
  );

  await refreshGlobalCatalogCache();
  return formatTestGroup(updated);
}

export async function deleteTestGroupSql(id: string): Promise<{ success: boolean }> {
  const client = await ensureDbReady();
  await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.testGroup.findUnique({ where: { id } });
        if (!existing) throw new Error('المجموعة غير موجودة');
        await tx.testCatalog.updateMany({
          where: { groupId: id },
          data: { groupId: null, sortOrder: null },
        });
        await tx.testGroup.delete({ where: { id } });
      }, SQLITE_TX_OPTIONS),
    'catalog-group-delete'
  );

  await refreshGlobalCatalogCache();
  return { success: true };
}

export async function updateTestSpecialtySql(
  testId: string,
  specialtyId: string | null,
  groupId: string | null,
  sortOrder?: number | null
): Promise<any> {
  const client = await ensureDbReady();
  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.testCatalog.findUnique({ where: { id: testId } });
        if (!existing) throw new Error('الفحص غير موجود');

        const row = await tx.testCatalog.update({
          where: { id: testId },
          data: {
            specialtyId: specialtyId || null,
            groupId: groupId || null,
            sortOrder: sortOrder !== undefined ? sortOrder : existing.sortOrder,
          },
          include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } },
        });
        await markUserCategoryEditedId(tx, testId);
        return row;
      }, SQLITE_TX_OPTIONS),
    'catalog-test-spec-update'
  );

  const [editedCategoryIds, editedRangeIds] = await Promise.all([
    getUserCategoryEditedIds(client),
    getUserRangeEditedIds(client),
  ]);
  await refreshGlobalCatalogCache();
  scheduleConfigLockSnapshotCapture(client);
  return formatCatalogTest(updated, editedCategoryIds, editedRangeIds);
}

const TEST_USAGE_COUNTS_TTL_MS = 5 * 60 * 1000;

interface TestUsageCountsCacheEntry {
  dbUrl: string;
  expiresAt: number;
  counts: Record<string, { sampleCount: number; panelCount: number; deviceCount: number; total: number }>;
}

const globalForTestUsageCache = globalThis as unknown as {
  __labryoTestUsageCountsCache?: TestUsageCountsCacheEntry | null;
};

/**
 * Returns aggregated SampleTest, TestPanelItem, and DeviceTestMapping usage counts per testId
 * via indexed SQLite GROUP BY queries on the read-only pool, cached for 5 minutes (AUD-122).
 */
export async function getTestUsageCountsSql(options?: { forceRefresh?: boolean }): Promise<
  Record<string, { sampleCount: number; panelCount: number; deviceCount: number; total: number }>
> {
  const currentDbUrl = process.env.DATABASE_URL || '';
  const cached = globalForTestUsageCache.__labryoTestUsageCountsCache;
  if (
    !options?.forceRefresh &&
    cached &&
    cached.dbUrl === currentDbUrl &&
    Date.now() < cached.expiresAt
  ) {
    return cached.counts;
  }

  const client = await ensureReadOnlyDbReady();
  const [sampleRows, panelRows, deviceRows] = await withSqliteRetry(
    () =>
      Promise.all([
        client.$queryRawUnsafe<Array<{ testId: string; cnt: number | bigint }>>(
          'SELECT "testId", COUNT(*) AS cnt FROM "SampleTest" GROUP BY "testId";'
        ),
        client.$queryRawUnsafe<Array<{ testId: string; cnt: number | bigint }>>(
          'SELECT "testId", COUNT(*) AS cnt FROM "TestPanelItem" GROUP BY "testId";'
        ),
        client.$queryRawUnsafe<Array<{ testId: string; cnt: number | bigint }>>(
          'SELECT "testCatalogId" AS testId, COUNT(*) AS cnt FROM "DeviceTestMapping" GROUP BY "testCatalogId";'
        ),
      ]),
    'catalog-usage-counts'
  );

  const out: Record<string, { sampleCount: number; panelCount: number; deviceCount: number; total: number }> = {};
  const ensure = (id: string) => {
    if (!out[id]) out[id] = { sampleCount: 0, panelCount: 0, deviceCount: 0, total: 0 };
    return out[id];
  };

  for (const r of sampleRows || []) ensure(String(r.testId)).sampleCount = Number(r.cnt || 0);
  for (const r of panelRows || []) ensure(String(r.testId)).panelCount = Number(r.cnt || 0);
  for (const r of deviceRows || []) ensure(String(r.testId)).deviceCount = Number(r.cnt || 0);
  for (const entry of Object.values(out)) {
    entry.total = entry.sampleCount + entry.panelCount + entry.deviceCount;
  }

  globalForTestUsageCache.__labryoTestUsageCountsCache = {
    dbUrl: currentDbUrl,
    expiresAt: Date.now() + TEST_USAGE_COUNTS_TTL_MS,
    counts: out,
  };
  return out;
}

async function upsertCurrencyInTx(tx: any, currency: string): Promise<void> {
  const existingRow = await tx.settings.findUnique({ where: { id: 'singleton' } });
  const prevExt = parseJsonSafe<Record<string, any>>(existingRow?.extendedJson, {});
  const nextExt = {
    ...prevExt,
    currency,
    settingsRevision: Math.max(0, Number(prevExt?.settingsRevision || 0)) + 1,
  };
  await tx.settings.upsert({
    where: { id: 'singleton' },
    create: {
      id: 'singleton',
      currency,
      extendedJson: JSON.stringify(nextExt),
    },
    update: {
      currency,
      extendedJson: JSON.stringify(nextExt),
    },
  });
}

function mirrorCurrencyToGlobalStore(currency: string): void {
  const g = globalThis as any;
  if (g.__labStore?.settings && typeof g.__labStore.settings === 'object') {
    g.__labStore.settings.currency = currency;
  }
}

export async function convertAllTestPricesSql(
  targetCurrency: string,
  customMultiplier?: number
): Promise<{ updatedTests: number; updatedPanels: number; currency: string; multiplier: number }> {
  const normalizedTarget = targetCurrency === '$' || targetCurrency.toUpperCase() === 'USD' ? '$' : 'د.ع';
  const multiplier =
    typeof customMultiplier === 'number' && Number.isFinite(customMultiplier) && customMultiplier > 0
      ? customMultiplier
      : normalizedTarget === '$'
      ? 1 / 1500
      : 1500;

  const client = await ensureDbReady();

  // AUD-57 & AUD-99: Bulk SQL UPDATE + Settings.currency + AuditLog inside ONE atomic transaction (60s timeout)
  const result = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const updatedTests =
          normalizedTarget === '$'
            ? await tx.$executeRawUnsafe(
                `UPDATE "TestCatalog"
                 SET "price" = ROUND(COALESCE("price", 0) * ? * 100.0) / 100.0,
                     "costEstimate" = ROUND(COALESCE("costEstimate", 0) * ? * 100.0) / 100.0;`,
                multiplier,
                multiplier
              )
            : await tx.$executeRawUnsafe(
                `UPDATE "TestCatalog"
                 SET "price" = ROUND((COALESCE("price", 0) * ?) / 250.0) * 250.0,
                     "costEstimate" = ROUND((COALESCE("costEstimate", 0) * ?) / 250.0) * 250.0;`,
                multiplier,
                multiplier
              );

        const updatedPanels =
          normalizedTarget === '$'
            ? await tx.$executeRawUnsafe(
                `UPDATE "TestPanel"
                 SET "price" = ROUND(COALESCE("price", 0) * ? * 100.0) / 100.0;`,
                multiplier
              )
            : await tx.$executeRawUnsafe(
                `UPDATE "TestPanel"
                 SET "price" = ROUND((COALESCE("price", 0) * ?) / 250.0) * 250.0;`,
                multiplier
              );

        await upsertCurrencyInTx(tx, normalizedTarget);

        await recordAuditLogInTx(tx, {
          action: 'UPDATE',
          entity: 'SETTINGS',
          entityId: 'catalog-currency-conversion',
          details: `تحويل أسعار الكتالوج (${Number(updatedTests || 0)} فحص، ${Number(updatedPanels || 0)} باقة) إلى العملة (${normalizedTarget}) بمعامل ${multiplier}`,
        });

        return {
          updatedTests: Number(updatedTests || 0),
          updatedPanels: Number(updatedPanels || 0),
          currency: normalizedTarget,
          multiplier,
        };
      }, BULK_CATALOG_TX_OPTIONS),
    'catalog-convert-prices'
  );

  mirrorCurrencyToGlobalStore(normalizedTarget);
  await refreshGlobalCatalogCache();
  scheduleConfigLockSnapshotCapture(client);
  return result;
}

export async function resetAllTestPricesToDefaultSql(): Promise<{ updatedTests: number; updatedPanels: number }> {
  const catalogMod = await import('../catalogData');
  const defaultTests = new Map<string, number>();
  for (const t of catalogMod.INITIAL_TESTS_CATALOG || []) {
    defaultTests.set(String(t.id), Number(t.price || 0));
  }
  const defaultPanels = new Map<string, number>();
  for (const p of catalogMod.INITIAL_PANELS || []) {
    defaultPanels.set(String(p.id), Number(p.price || 0));
  }

  const client = await ensureDbReady();
  const res = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        let updatedTests = 0;
        let updatedPanels = 0;
        const tests = await tx.testCatalog.findMany({ select: { id: true } });
        for (const t of tests) {
          const defPrice = defaultTests.get(t.id);
          if (defPrice !== undefined) {
            await tx.testCatalog.update({ where: { id: t.id }, data: { price: defPrice } });
            updatedTests += 1;
          }
        }
        const panels = await tx.testPanel.findMany({ select: { id: true } });
        for (const p of panels) {
          const defPrice = defaultPanels.get(p.id);
          if (defPrice !== undefined) {
            await tx.testPanel.update({ where: { id: p.id }, data: { price: defPrice } });
            updatedPanels += 1;
          }
        }
        await upsertCurrencyInTx(tx, 'د.ع');
        await recordAuditLogInTx(tx, {
          action: 'UPDATE',
          entity: 'SETTINGS',
          entityId: 'catalog-reset-prices',
          details: `إعادة ضبط أسعار الكتالوج الافتراضية (${updatedTests} فحص، ${updatedPanels} باقة) والعملة إلى د.ع`,
        });
        return { updatedTests, updatedPanels };
      }, BULK_CATALOG_TX_OPTIONS),
    'catalog-reset-prices'
  );

  mirrorCurrencyToGlobalStore('د.ع');
  await refreshGlobalCatalogCache();
  scheduleConfigLockSnapshotCapture(client);
  return res;
}

/**
 * Scans TestCatalog for duplicate tests and optionally merges duplicate IDs into keeper IDs atomically,
 * resolving SampleTest/TestPanelItem uniqueness constraints cleanly before deleting duplicates.
 */
export async function scanAndMergeDuplicateTestsSql(options?: {
  dryRun?: boolean;
  merges?: Array<{ keeperId: string; duplicateIds: string[] }>;
}): Promise<{
  groups: DuplicateGroupReport[];
  mergedCount: number;
  reassignedSamples: number;
}> {
  const dryRun = Boolean(options?.dryRun);
  const client = await ensureDbReady();
  const usageCounts = await getTestUsageCountsSql();

  const tests = await listCatalogTestsSql();
  const byId = new Map<string, any>(tests.map((t) => [t.id, t]));

  const buildGroupsFromCatalog = (): DuplicateGroupReport[] => {
    const buckets = new Map<string, any[]>();
    for (const t of tests) {
      const nKey = normalizeTestNameKey(t.name) || normalizeTestNameKey(t.code);
      if (!nKey) continue;
      const groupKey = `${nKey}::${String(t.sampleType || 'Serum').trim().toLowerCase()}`;
      const list = buckets.get(groupKey) || [];
      list.push(t);
      buckets.set(groupKey, list);
    }

    const groups: DuplicateGroupReport[] = [];
    for (const [key, items] of Array.from(buckets.entries())) {
      if (items.length < 2) continue;
      const sorted = [...items].sort((a, b) => {
        const uDiff = (usageCounts[b.id]?.total || 0) - (usageCounts[a.id]?.total || 0);
        if (uDiff !== 0) return uDiff;
        const codeDiff = (b.code ? 1 : 0) - (a.code ? 1 : 0);
        if (codeDiff !== 0) return codeDiff;
        return a.id.localeCompare(b.id);
      });
      const keeper = sorted[0];
      groups.push({
        key,
        keeper: {
          id: keeper.id,
          code: keeper.code,
          name: keeper.name,
          sampleType: keeper.sampleType,
          usageCount: usageCounts[keeper.id]?.total || 0,
        },
        duplicates: sorted.slice(1).map((d) => ({
          id: d.id,
          code: d.code,
          name: d.name,
          sampleType: d.sampleType,
          usageCount: usageCounts[d.id]?.total || 0,
        })),
      });
    }
    return groups;
  };

  const detectedGroups = buildGroupsFromCatalog();
  if (dryRun) {
    return { groups: detectedGroups, mergedCount: 0, reassignedSamples: 0 };
  }

  const mergePlan =
    Array.isArray(options?.merges) && options!.merges.length > 0
      ? options!.merges
      : detectedGroups.map((g) => ({
          keeperId: g.keeper.id,
          duplicateIds: g.duplicates.map((d) => d.id),
        }));

  let mergedCount = 0;
  let reassignedSamples = 0;

  await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        for (const item of mergePlan) {
          const keeperId = String(item.keeperId || '').trim();
          if (!keeperId || !byId.has(keeperId)) continue;

          for (const rawDupId of item.duplicateIds || []) {
            const dupId = String(rawDupId || '').trim();
            if (!dupId || dupId === keeperId || !byId.has(dupId)) continue;

            // Avoid UNIQUE(sampleId, testId) collisions before reassigning SampleTest rows
            await tx.$executeRawUnsafe(
              `DELETE FROM "SampleTest"
               WHERE "testId" = ?
                 AND "sampleId" IN (SELECT "sampleId" FROM "SampleTest" WHERE "testId" = ?);`,
              dupId,
              keeperId
            );
            reassignedSamples += await tx.$executeRawUnsafe(
              'UPDATE "SampleTest" SET "testId" = ? WHERE "testId" = ?;',
              keeperId,
              dupId
            );

            // Deduplicate TestPanelItem memberships
            await tx.$executeRawUnsafe(
              `DELETE FROM "TestPanelItem"
               WHERE "testId" = ?
                 AND "panelId" IN (SELECT "panelId" FROM "TestPanelItem" WHERE "testId" = ?);`,
              dupId,
              keeperId
            );
            await tx.$executeRawUnsafe(
              'UPDATE "TestPanelItem" SET "testId" = ? WHERE "testId" = ?;',
              keeperId,
              dupId
            );

            await tx.$executeRawUnsafe(
              'UPDATE "DeviceTestMapping" SET "testCatalogId" = ? WHERE "testCatalogId" = ?;',
              keeperId,
              dupId
            );

            await tx.testCatalog.delete({ where: { id: dupId } });
            mergedCount += 1;
          }
        }
      }, BULK_CATALOG_TX_OPTIONS),
    'catalog-merge-duplicates'
  );

  await refreshGlobalCatalogCache();
  if (mergedCount > 0) {
    scheduleConfigLockSnapshotCapture(client);
  }
  return { groups: detectedGroups, mergedCount, reassignedSamples };
}
