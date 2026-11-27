import { prisma, initDbWAL } from './prisma';
import {
  HEADER_STYLE_TO_TEMPLATE_MAP,
  TEMPLATE_TO_HEADER_STYLE_MAP,
  normalizeSectionToEnglish,
} from '@lab/domain';
import { resolveLabSupervisors } from './supervisors';
import { SYSTEM_KV_KEYS, normalizeArabic, normalizePhone } from './dbMigration';
import { withSqliteRetry } from './sqliteLock';
import {
  hydrateSettingsFromRow,
  readLicenseFromKvWithClient,
} from './repos/settingsLicenseRepo';
import {
  INITIAL_TESTS_CATALOG,
  CATALOG_SYNC_VERSION,
  LEGACY_TEST_ID_ALIASES,
  buildTestLookupIndexes,
  findCatalogTestMatch,
  computeMissingCatalogTests,
  computeCatalogRangeUpdates,
  toCatalogDbRecord,
  toNullableNumber,
  toReferenceRangeDbRecord,
} from './catalogData';

const CATALOG_RANGES_SYNC_KV_KEY = 'catalog:rangesSyncVersion';
const CATALOG_CATEGORY_EDITED_KV_KEY = 'catalog:userCategoryEditedIds';
const CATALOG_RANGE_EDITED_KV_KEY = 'catalog:userRangeEditedIds';
const CATALOG_DELETED_KV_KEY = 'catalog:userDeletedIds';

let syncedCatalogVersionInSqlite: string | null = null;
let activeCatalogSyncPromise: Promise<{ inserted: number; updatedRanges?: number }> | null = null;

async function readCatalogKvIdSet(db: any, key: string): Promise<Set<string>> {
  try {
    if (!db?.systemKV?.findUnique) return new Set();
    const row = await db.systemKV.findUnique({ where: { key } });
    if (!row?.valueJson) return new Set();
    const parsed = JSON.parse(row.valueJson);
    return Array.isArray(parsed) ? new Set(parsed.map(String).filter(Boolean)) : new Set();
  } catch {
    return new Set();
  }
}

async function persistCatalogKvIdSet(tx: any, key: string, ids: ReadonlySet<string>): Promise<void> {
  if (!tx?.systemKV?.upsert || ids.size === 0) return;
  const serialized = JSON.stringify(Array.from(ids));
  await tx.systemKV.upsert({
    where: { key },
    update: { valueJson: serialized },
    create: { key, valueJson: serialized },
  });
}

function normalizeOptionalText(val: unknown): string | null {
  if (val === undefined || val === null) return null;
  const trimmed = String(val).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isPlaceholderRangeText(val: unknown): boolean {
  const txt = normalizeOptionalText(val);
  return !txt || txt === 'Normal' || txt === '—' || txt === '-';
}

function rowHasSubstantiveScalarRange(row: any): boolean {
  return (
    toNullableNumber(row.refRangeLow) !== null ||
    toNullableNumber(row.refRangeHigh) !== null ||
    toNullableNumber(row.normalMaleLow) !== null ||
    toNullableNumber(row.normalMaleHigh) !== null ||
    toNullableNumber(row.normalFemaleLow) !== null ||
    toNullableNumber(row.normalFemaleHigh) !== null ||
    !isPlaceholderRangeText(row.refRangeText)
  );
}

function scalarRangesDifferFromCanonical(existing: any, canonical: any): boolean {
  const target = toCatalogDbRecord(canonical);
  return (
    toNullableNumber(existing.refRangeLow) !== target.refRangeLow ||
    toNullableNumber(existing.refRangeHigh) !== target.refRangeHigh ||
    toNullableNumber(existing.normalMaleLow) !== target.normalMaleLow ||
    toNullableNumber(existing.normalMaleHigh) !== target.normalMaleHigh ||
    toNullableNumber(existing.normalFemaleLow) !== target.normalFemaleLow ||
    toNullableNumber(existing.normalFemaleHigh) !== target.normalFemaleHigh ||
    normalizeOptionalText(existing.refRangeText) !== normalizeOptionalText(target.refRangeText)
  );
}

async function syncTestReferenceRangesToSqlite(
  t: any,
  db: any = prisma,
  purgeRemoved = true
): Promise<void> {
  if (!Array.isArray(t.referenceRanges)) return;
  const activeIds: string[] = [];
  for (const rr of t.referenceRanges) {
    const rrId = rr.id || `rr-${t.id}-${rr.sortOrder || 0}`;
    activeIds.push(rrId);
    const rrFields = toReferenceRangeDbRecord(rr);
    await (db as any).referenceRange
      .upsert({
        where: { id: rrId },
        update: rrFields,
        create: { id: rrId, testId: t.id, ...rrFields },
      })
      .catch((err: any) =>
        console.warn('[SQLite Sync] ReferenceRange upsert warning:', err?.message)
      );
  }

  if (purgeRemoved) {
    if (activeIds.length > 0) {
      await (db as any).referenceRange
        .deleteMany({ where: { testId: t.id, id: { notIn: activeIds } } })
        .catch(() => {});
    } else {
      await (db as any).referenceRange
        .deleteMany({ where: { testId: t.id } })
        .catch(() => {});
    }
  }
}

/**
 * Non-destructively inserts any missing canonical catalog tests into SQLite lab.db
 * and synchronizes normal ranges for non-user-edited tests once per CATALOG_SYNC_VERSION.
 * Never overwrites existing user prices, custom edits (`isUserEdited`), or deactivated (`active: false`) tests.
 */
export async function ensureSqliteCatalogSynced(
  db: any = prisma,
  catalog: readonly any[] = INITIAL_TESTS_CATALOG
): Promise<{ inserted: number; updatedRanges?: number }> {
  const isDefaultPrisma = db === prisma;
  const isDefaultCatalog = catalog === INITIAL_TESTS_CATALOG;
  if (
    isDefaultPrisma &&
    (process.arch === 'ia32' ||
      process.env.LAB_LAN_CLIENT_MODE === '1' ||
      process.env.NEXT_PHASE === 'phase-production-build')
  ) {
    return { inserted: 0 };
  }
  if (isDefaultPrisma && isDefaultCatalog && syncedCatalogVersionInSqlite === CATALOG_SYNC_VERSION) {
    return { inserted: 0 };
  }
  if (isDefaultPrisma && isDefaultCatalog && activeCatalogSyncPromise) {
    return activeCatalogSyncPromise;
  }

  const runSync = async (): Promise<{ inserted: number; updatedRanges?: number }> => {
    try {
      if (isDefaultPrisma) await initDbWAL();

      // Fast ~0.1ms check: skip full catalog scan if SystemKV already recorded this CATALOG_SYNC_VERSION
      if (isDefaultCatalog && db.systemKV?.findUnique) {
        try {
          const kv = await db.systemKV.findUnique({
            where: { key: CATALOG_RANGES_SYNC_KV_KEY },
          });
          if (kv?.valueJson === JSON.stringify(CATALOG_SYNC_VERSION)) {
            if (isDefaultPrisma) syncedCatalogVersionInSqlite = CATALOG_SYNC_VERSION;
            return { inserted: 0, updatedRanges: 0 };
          }
        } catch {
          // Proceed safely if SystemKV is unavailable on a minimal/mock DB
        }
      }

      const [existingRows, userCategoryEditedIds, userRangeEditedIds, userDeletedIds] =
        await Promise.all([
          db.testCatalog.findMany({
            select: {
              id: true,
              code: true,
              name: true,
              category: true,
              active: true,
              refRangeLow: true,
              refRangeHigh: true,
              normalMaleLow: true,
              normalMaleHigh: true,
              normalFemaleLow: true,
              normalFemaleHigh: true,
              refRangeText: true,
            },
          }),
          readCatalogKvIdSet(db, CATALOG_CATEGORY_EDITED_KV_KEY),
          readCatalogKvIdSet(db, CATALOG_RANGE_EDITED_KV_KEY),
          readCatalogKvIdSet(db, CATALOG_DELETED_KV_KEY),
        ]);

      // Before inserting missing tests or updating ranges, detect pre-existing customer
      // customizations on upgraded DBs (scalar ranges or normalized category differing from
      // canonical INITIAL_TESTS_CATALOG) and backfill their IDs into SystemKV lock sets so
      // customer normal ranges and sections are NEVER overwritten during upgrade sync!
      let backfilledRangeLocks = false;
      let backfilledCategoryLocks = false;
      if (isDefaultCatalog && existingRows.length > 0) {
        const existingIndexes = buildTestLookupIndexes(existingRows, LEGACY_TEST_ID_ALIASES);
        const matchedExistingIds = new Set<string>();
        for (const catalogItem of catalog) {
          const existing = findCatalogTestMatch(catalogItem, existingIndexes, LEGACY_TEST_ID_ALIASES);
          if (!existing || matchedExistingIds.has(existing.id)) continue;
          matchedExistingIds.add(existing.id);

          if (existing.active === false) continue;

          if (
            !userRangeEditedIds.has(existing.id) &&
            rowHasSubstantiveScalarRange(existing) &&
            scalarRangesDifferFromCanonical(existing, catalogItem)
          ) {
            userRangeEditedIds.add(existing.id);
            backfilledRangeLocks = true;
          }

          const existingCat = normalizeSectionToEnglish(existing.category);
          const canonicalCat = normalizeSectionToEnglish(catalogItem.category);
          if (
            !userCategoryEditedIds.has(existing.id) &&
            existing.category &&
            existingCat !== canonicalCat
          ) {
            userCategoryEditedIds.add(existing.id);
            backfilledCategoryLocks = true;
          }
        }
      }

      const missing = computeMissingCatalogTests(
        existingRows,
        catalog,
        LEGACY_TEST_ID_ALIASES,
        userDeletedIds
      );

      if (missing.length > 0) {
        const CHUNK_SIZE = 100;
        for (let i = 0; i < missing.length; i += CHUNK_SIZE) {
          const batch = missing.slice(i, i + CHUNK_SIZE);
          try {
            await db.$transaction(
              batch.map((t) => {
                const fields = toCatalogDbRecord(t);
                return db.testCatalog.upsert({
                  where: { id: t.id },
                  update: {},
                  create: { id: t.id, ...fields },
                });
              })
            );
          } catch {
            for (const t of batch) {
              const fields = toCatalogDbRecord(t);
              await db.testCatalog
                .upsert({
                  where: { id: t.id },
                  update: {},
                  create: { id: t.id, ...fields },
                })
                .catch((err: any) =>
                  console.warn(`[SQLite Sync] Skipped test ${t.id}:`, err?.message)
                );
            }
          }
        }

        for (const t of missing) {
          if (Array.isArray(t.referenceRanges) && t.referenceRanges.length > 0) {
            await syncTestReferenceRangesToSqlite(t, db, false);
          }
        }
      }

      const existingRanges = db.referenceRange?.findMany
        ? await db.referenceRange.findMany({
            select: {
              id: true,
              testId: true,
              label: true,
              sex: true,
              ageMin: true,
              ageMax: true,
              ageUnit: true,
              low: true,
              high: true,
              text: true,
              unit: true,
              sortOrder: true,
              isUserEdited: true,
            },
            orderBy: { sortOrder: 'asc' },
          })
        : [];

      const userEditedTestIds = new Set<string>(userRangeEditedIds);
      const existingRangesByTestId = new Map<string, any[]>();
      for (const rr of existingRanges) {
        if (rr.isUserEdited) {
          userEditedTestIds.add(rr.testId);
          if (!userRangeEditedIds.has(rr.testId)) {
            userRangeEditedIds.add(rr.testId);
            backfilledRangeLocks = true;
          }
        }
        const arr = existingRangesByTestId.get(rr.testId) || [];
        arr.push(rr);
        existingRangesByTestId.set(rr.testId, arr);
      }

      if (typeof db.$queryRawUnsafe === 'function') {
        try {
          const cols: Array<{ name: string }> = await db.$queryRawUnsafe(
            'PRAGMA table_info("TestCatalog")'
          );
          if (Array.isArray(cols) && cols.some((c) => c.name === 'isUserEdited')) {
            const editedRows: Array<{ id: string }> = await db.$queryRawUnsafe(
              'SELECT "id" FROM "TestCatalog" WHERE "isUserEdited" = 1'
            );
            for (const row of editedRows) {
              if (row?.id) {
                userEditedTestIds.add(String(row.id));
                if (!userRangeEditedIds.has(String(row.id))) {
                  userRangeEditedIds.add(String(row.id));
                  backfilledRangeLocks = true;
                }
              }
            }
          }
        } catch {
          // Ignore PRAGMA errors on mocked clients
        }
      }

      const rangeUpdates = computeCatalogRangeUpdates(
        existingRows,
        existingRangesByTestId,
        userEditedTestIds,
        catalog,
        LEGACY_TEST_ID_ALIASES,
        userRangeEditedIds
      );

      if (
        rangeUpdates.length > 0 ||
        backfilledRangeLocks ||
        backfilledCategoryLocks ||
        (isDefaultCatalog && db.systemKV?.upsert)
      ) {
        await withSqliteRetry(
          () =>
            db.$transaction(
              async (tx: any) => {
                if (backfilledRangeLocks) {
                  await persistCatalogKvIdSet(tx, CATALOG_RANGE_EDITED_KV_KEY, userRangeEditedIds);
                }
                if (backfilledCategoryLocks) {
                  await persistCatalogKvIdSet(tx, CATALOG_CATEGORY_EDITED_KV_KEY, userCategoryEditedIds);
                }

                for (const item of rangeUpdates) {
                  if (item.scalarChanged) {
                    await tx.testCatalog.update({
                      where: { id: item.testId },
                      data: item.scalarData,
                    });
                  }
                  if (item.rangesChanged && tx.referenceRange) {
                    await tx.referenceRange.deleteMany({
                      where: { testId: item.testId, isUserEdited: false },
                    });
                    for (let idx = 0; idx < item.targetRanges.length; idx++) {
                      const rr = item.targetRanges[idx];
                      const rrId = rr.id || `rr-${item.testId}-${rr.sortOrder ?? idx}`;
                      const rrFields = toReferenceRangeDbRecord({
                        ...rr,
                        sortOrder: rr.sortOrder ?? idx,
                      });
                      await tx.referenceRange.upsert({
                        where: { id: rrId },
                        update: { testId: item.testId, ...rrFields, isUserEdited: false },
                        create: { id: rrId, testId: item.testId, ...rrFields, isUserEdited: false },
                      });
                    }
                  }
                }

                if (isDefaultCatalog && tx.systemKV?.upsert) {
                  await tx.systemKV.upsert({
                    where: { key: CATALOG_RANGES_SYNC_KV_KEY },
                    update: { valueJson: JSON.stringify(CATALOG_SYNC_VERSION) },
                    create: {
                      key: CATALOG_RANGES_SYNC_KV_KEY,
                      valueJson: JSON.stringify(CATALOG_SYNC_VERSION),
                    },
                  });
                }
              },
              { maxWait: 10000, timeout: 30000 }
            ),
          'sqlite-catalog-range-sync'
        );
      }

      if (isDefaultPrisma && isDefaultCatalog) {
        syncedCatalogVersionInSqlite = CATALOG_SYNC_VERSION;
      }
      if (missing.length > 0 || rangeUpdates.length > 0) {
        console.log(
          `🧩 [SQLite Sync] Reconciled catalog (${CATALOG_SYNC_VERSION}): +${missing.length} tests, ~${rangeUpdates.length} normal-range updates.`
        );
      }
      return { inserted: missing.length, updatedRanges: rangeUpdates.length };
    } catch (err: any) {
      console.warn('[SQLite Sync] Catalog reconciliation warning:', err?.message);
      return { inserted: 0, updatedRanges: 0 };
    }
  };

  if (isDefaultPrisma && isDefaultCatalog) {
    activeCatalogSyncPromise = runSync().finally(() => {
      activeCatalogSyncPromise = null;
    });
    return activeCatalogSyncPromise;
  }

  return runSync();
}

export async function loadStoreFromSqlite(): Promise<any | null> {
  if (
    process.arch === 'ia32' ||
    process.env.LAB_LAN_CLIENT_MODE === '1' ||
    process.env.NEXT_PHASE === 'phase-production-build'
  ) {
    return null;
  }
  try {
    await initDbWAL();

    // Check if tests exist in SQLite
    const testsCount = await prisma.testCatalog.count();
    if (testsCount === 0) {
      return null;
    }

    await ensureSqliteCatalogSynced(prisma);

    // Phase 2 Strangler Mode: hydrate ONLY <5K configuration/catalog/small operational tables.
    // High-volume transactional tables (Patient, Sample, Debtor, Expense, FinancialTransaction,
    // AuditLog, DeviceRawLog) are queried exclusively via SQLite repos and never loaded into RAM,
    // and lab_store.json is never read here.
    const [
      dbTests,
      dbPanels,
      dbDoctors,
      dbSettings,
      dbDevices,
      dbSpecialties,
      dbGroups,
      dbInventoryItems,
      dbStaff,
      license,
      editedCategoryIds,
      editedRangeIds,
    ] = await Promise.all([
      prisma.testCatalog.findMany({
        where: { active: true },
        include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } },
        orderBy: { name: 'asc' },
      }),
      prisma.testPanel.findMany({ include: { items: true }, orderBy: { name: 'asc' } }),
      prisma.referringDoctor.findMany({ orderBy: { name: 'asc' } }),
      prisma.settings.findUnique({ where: { id: 'singleton' } }),
      prisma.labDevice.findMany({ include: { mappings: true } }),
      prisma.specialty.findMany({ include: { groups: true }, orderBy: { sortOrder: 'asc' } }),
      prisma.testGroup.findMany({ orderBy: { sortOrder: 'asc' } }),
      prisma.inventoryItem.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }),
      prisma.staff.findMany({ orderBy: { name: 'asc' } }),
      readLicenseFromKvWithClient(prisma).catch(() => null),
      readCatalogKvIdSet(prisma, CATALOG_CATEGORY_EDITED_KV_KEY),
      readCatalogKvIdSet(prisma, CATALOG_RANGE_EDITED_KV_KEY),
    ]);

    // Format tests
    const tests = dbTests.map((t: any) => ({
      id: t.id,
      code: t.code || t.id.replace(/^t-/, '').toUpperCase(),
      name: t.name,
      arabicName: t.arabicName || t.name,
      category: normalizeSectionToEnglish(t.category),
      price: t.price,
      cost: t.costEstimate,
      costEstimate: t.costEstimate,
      refRangeLow: t.refRangeLow,
      refRangeHigh: t.refRangeHigh,
      normalMaleLow: t.normalMaleLow,
      normalMaleHigh: t.normalMaleHigh,
      normalFemaleLow: t.normalFemaleLow,
      normalFemaleHigh: t.normalFemaleHigh,
      criticalLow: t.criticalLow,
      criticalHigh: t.criticalHigh,
      refRangeText: t.refRangeText,
      normalRange: t.refRangeText,
      unit: t.unit,
      sampleType: t.sampleType || 'Serum',
      tubeType: t.tubeType ?? null,
      active: t.active,
      specialtyId: t.specialtyId || null,
      groupId: t.groupId || null,
      categoryUserEdited: Boolean(editedCategoryIds.has(String(t.id))),
      isUserEdited: Boolean(
        editedRangeIds.has(String(t.id)) ||
          (Array.isArray(t.referenceRanges) &&
            t.referenceRanges.some((rr: any) => Boolean(rr?.isUserEdited)))
      ),
      sortOrder: t.sortOrder ?? null,
      referenceRanges: t.referenceRanges || [],
    }));

    // Format panels
    const panels = dbPanels.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      price: p.price,
      testIds: p.items.map((i) => i.testId),
    }));

    // Format doctors
    const doctors = dbDoctors.map((d) => ({
      id: d.id,
      name: d.name,
      phone: d.phone || '',
      clinic: d.clinic || '',
      clinicAddress: d.clinic || '',
      specialty: d.specialty || '',
      commissionPercent: d.commissionPercent,
      isActive: (d as any).isActive !== false,
    }));

    // Format settings exclusively from Settings row + extendedJson (never reading lab_store.json)
    const settings = dbSettings
      ? (() => {
          const hydrated = hydrateSettingsFromRow(dbSettings) as any;
          if (!hydrated.headerStyle && hydrated.reportTemplate) {
            hydrated.headerStyle = TEMPLATE_TO_HEADER_STYLE_MAP[hydrated.reportTemplate] || 'default';
          }
          hydrated.isConfigured = Boolean(
            hydrated.isConfigured || (hydrated.labName && String(hydrated.labName).trim().length > 0)
          );
          return hydrated;
        })()
      : null;

    // Format devices
    const devices = dbDevices.map((d) => ({
      id: d.id,
      name: d.name,
      brand: d.brand,
      model: d.model,
      category: d.category as any,
      connectionType: d.connectionType as any,
      protocol: d.protocol as any,
      ipAddress: d.ipAddress,
      port: d.port,
      comPort: d.comPort,
      baudRate: d.baudRate,
      apiKey: d.apiKey,
      isActive: d.isActive !== false,
      status: d.status as any,
      autoMatchSample: d.autoMatchSample,
      mappings: d.mappings.map((m) => ({
        id: m.id,
        deviceId: m.deviceId,
        deviceTestCode: m.deviceTestCode,
        deviceTestName: m.deviceTestName || '',
        testCatalogId: m.testCatalogId,
        unit: m.unit || '',
        multiplier: m.multiplier,
        createdAt: m.createdAt.toISOString(),
      })),
    }));

    // Format specialties and test groups
    const specialties = (dbSpecialties || []).map((s: any) => ({
      id: s.id,
      nameEn: s.nameEn,
      nameAr: s.nameAr || null,
      sortOrder: s.sortOrder,
      isActive: s.isActive !== false,
      createdAt: s.createdAt ? s.createdAt.toISOString() : undefined,
      groups: (s.groups || []).map((g: any) => ({
        id: g.id,
        specialtyId: g.specialtyId,
        nameEn: g.nameEn,
        nameAr: g.nameAr || null,
        sortOrder: g.sortOrder,
        isActive: g.isActive !== false,
        createdAt: g.createdAt ? g.createdAt.toISOString() : undefined,
      })),
    }));

    const testGroups = (dbGroups || []).map((g: any) => ({
      id: g.id,
      specialtyId: g.specialtyId,
      nameEn: g.nameEn,
      nameAr: g.nameAr || null,
      sortOrder: g.sortOrder,
      isActive: g.isActive !== false,
      createdAt: g.createdAt ? g.createdAt.toISOString() : undefined,
    }));

    const inventoryItems = (dbInventoryItems || []).map((item: any) => ({
      id: item.id,
      catalogCode: item.catalogCode || null,
      name: item.name,
      category: item.category,
      unit: item.unit,
      quantity: Number(item.quantity || 0),
      reorderThreshold: Number(item.reorderThreshold || 0),
      minStockLevel: Number(item.reorderThreshold || 0),
      expiryDate: item.expiryDate ? item.expiryDate.toISOString() : null,
      receivedDate: item.receivedDate ? item.receivedDate.toISOString() : undefined,
      openVialDays: item.openVialDays ?? null,
      onBoardStabilityDays: item.openVialDays ?? null,
      openedAt: item.openedAt ? item.openedAt.toISOString() : null,
      alertThresholdDays: Number(item.alertThresholdDays || 30),
      storageCondition: item.storageCondition || '2-8°C',
      supplier: item.supplier || null,
      supplierName: item.supplier || '',
      costPerUnit: Number(item.costPerUnit || 0),
      lotNumber: item.lotNumber || null,
      isActive: item.isActive !== false,
      calculatedStabilityExpiry: item.calculatedStabilityExpiry
        ? item.calculatedStabilityExpiry.toISOString()
        : null,
    }));

    const staff = (dbStaff || []).map((s: any) => ({
      id: s.id,
      name: s.name,
      username: s.username,
      email: s.email || '',
      passwordHash: s.passwordHash,
      role: s.role,
      phone: s.phone || '',
      active: s.active !== false,
      createdAt: s.createdAt ? s.createdAt.toISOString() : new Date().toISOString(),
    }));

    console.log('⚡ [SQLite Store] Successfully hydrated small tables from lab.db');
    console.log(
      `   Tests: ${tests.length}, Panels: ${panels.length}, Doctors: ${doctors.length}, Devices: ${devices.length}, Inventory: ${inventoryItems.length}, Staff: ${staff.length}`
    );

    return {
      tests,
      panels,
      doctors,
      patients: [],
      samples: [],
      settings,
      devices,
      debtors: [],
      expenses: [],
      inventoryItems,
      staff,
      ...(license ? { license } : {}),
      specialties,
      testGroups,
    };
  } catch (err: any) {
    console.error('[SQLite Store] Failed to load store from SQLite:', err?.message);
    return null;
  }
}

// -------------------------------------------------------------
// Asynchronous Write Synchronization to SQLite lab.db
// -------------------------------------------------------------

export async function syncPatientToSqlite(pat: any, db: any = prisma, strict = false): Promise<void> {
  if (!pat || !pat.id) return;
  try {
    if (db === prisma) await initDbWAL();
    const gender = (pat.gender === 'FEMALE' || pat.gender === 'أنثى') ? 'أنثى' : 'ذكر';
    const normalizedName = pat.normalizedName || normalizeArabic(pat.name || '') || null;
    const normalizedPhone = pat.normalizedPhone || normalizePhone(pat.phone || '') || null;
    await db.patient.upsert({
      where: { id: pat.id },
      update: {
        name: pat.name,
        normalizedName,
        phone: pat.phone || null,
        normalizedPhone,
        age: pat.age != null ? Number(pat.age) : null,
        ageMonths: pat.ageMonths != null ? Number(pat.ageMonths) : null,
        ageDays: pat.ageDays != null ? Number(pat.ageDays) : null,
        gender,
        birthDate: pat.birthDate ? new Date(pat.birthDate) : null,
        birthDateEstimated: pat.birthDateEstimated != null ? Boolean(pat.birthDateEstimated) : null,
        referringDoctorId: pat.referringDoctorId || null,
        referringDoctorName: pat.referringDoctorName || null,
        companyName: pat.companyName || null,
        address: pat.address || null,
        notes: pat.notes || null,
        isDeleted: false,
      },
      create: {
        id: pat.id,
        name: pat.name,
        normalizedName,
        phone: pat.phone || null,
        normalizedPhone,
        age: pat.age != null ? Number(pat.age) : null,
        ageMonths: pat.ageMonths != null ? Number(pat.ageMonths) : null,
        ageDays: pat.ageDays != null ? Number(pat.ageDays) : null,
        gender,
        birthDate: pat.birthDate ? new Date(pat.birthDate) : null,
        birthDateEstimated: pat.birthDateEstimated != null ? Boolean(pat.birthDateEstimated) : null,
        referringDoctorId: pat.referringDoctorId || null,
        referringDoctorName: pat.referringDoctorName || null,
        companyName: pat.companyName || null,
        address: pat.address || null,
        notes: pat.notes || null,
        createdAt: pat.createdAt ? new Date(pat.createdAt) : new Date(),
      }
    });
  } catch (e: any) {
    if (strict) throw e;
    console.error('[SQLite Sync] Failed to sync patient:', e?.message);
  }
}

export async function syncDoctorToSqlite(doc: any, db: any = prisma, strict = false): Promise<void> {
  if (!doc || !doc.id) return;
  try {
    if (db === prisma) await initDbWAL();
    await db.referringDoctor.upsert({
      where: { id: doc.id },
      update: {
        name: doc.name,
        phone: doc.phone || null,
        clinic: doc.clinic || doc.clinicAddress || null,
        specialty: doc.specialty || null,
        commissionPercent: Number(doc.commissionPercent) || 0,
        isActive: doc.isActive !== false,
      },
      create: {
        id: doc.id,
        name: doc.name,
        phone: doc.phone || null,
        clinic: doc.clinic || doc.clinicAddress || null,
        specialty: doc.specialty || null,
        commissionPercent: Number(doc.commissionPercent) || 0,
        isActive: doc.isActive !== false,
      }
    });
  } catch (e: any) {
    if (strict) throw e;
    console.error('[SQLite Sync] Failed to sync doctor:', e?.message);
  }
}

export async function syncSampleToSqlite(smp: any, db: any = prisma, strict = false): Promise<void> {
  if (!smp || !smp.id) return;
  try {
    if (db === prisma) await initDbWAL();
    const sampleNum = Number(smp.sampleNumber || smp.sampleNum || 0);

    // Guarantee patient exists in SQLite first
    const patientId = smp.patientId || smp.patient?.id;
    if (patientId) {
      let pRecord = await db.patient.findUnique({ where: { id: patientId }, select: { id: true } });
      if (!pRecord && smp.patient?.id) {
        await syncPatientToSqlite(smp.patient, db, strict);
        pRecord = await db.patient.findUnique({ where: { id: patientId }, select: { id: true } });
      }
      if (!pRecord && !strict) {
        // Synthetic / in-memory sample whose patient is absent from SQLite: skip sync without FK failure.
        return;
      }
    }

    let validDoctorId: string | null = smp.doctorId || null;
    if (validDoctorId) {
      const docExists = await db.referringDoctor.findUnique({ where: { id: validDoctorId }, select: { id: true } });
      if (!docExists) validDoctorId = null;
    }

    // Upsert sample by sampleNumber
    const existing = await db.sample.findUnique({ where: { sampleNumber: sampleNum } });
    let sampleRecord;

    const criticalCallLogsJson = Array.isArray(smp.criticalCallLogs)
      ? JSON.stringify(smp.criticalCallLogs)
      : (typeof smp.criticalCallLogsJson === 'string' ? smp.criticalCallLogsJson : null);
    const sharedSampleFields = {
      doctorId: validDoctorId,
      referringDoctorName: smp.referringDoctorName || smp.doctor?.name || null,
      companyName: smp.companyName || null,
      doctorCommission: Number(smp.doctorCommission || 0),
      status: smp.status || 'RECEIVED',
      isUrgent: Boolean(smp.isUrgent),
      priceTotal: Number(smp.totalPrice || smp.priceTotal || 0),
      discount: Number(smp.discount || 0),
      discountPercent: Number(smp.discountPercent || 0),
      paidAmount: Number(smp.paidAmount || 0),
      remainingAmount: Number(smp.remainingAmount || 0),
      paymentStatus: smp.paymentStatus || null,
      paymentMethod: smp.paymentMethod || 'نقداً',
      notes: smp.notes || null,
      rejectionReason: smp.rejectionReason || null,
      rejectionNotes: smp.rejectionNotes || null,
      rejectedAt: smp.rejectedAt ? new Date(smp.rejectedAt) : null,
      rejectedBy: smp.rejectedBy || null,
      criticalCallLogsJson,
      createdById: smp.createdById || 'single_operator',
      deliveredAt: smp.deliveredAt ? new Date(smp.deliveredAt) : null,
    };

    if (existing) {
      sampleRecord = await db.sample.update({
        where: { sampleNumber: sampleNum },
        data: {
          patientId: patientId || existing.patientId,
          ...sharedSampleFields,
        }
      });
    } else {
      sampleRecord = await db.sample.create({
        data: {
          id: smp.id,
          sampleNumber: sampleNum,
          patientId: patientId || 'pat-unknown',
          ...sharedSampleFields,
          collectionTime: smp.collectionTime ? new Date(smp.collectionTime) : new Date(),
          createdAt: smp.createdAt ? new Date(smp.createdAt) : new Date(),
        }
      });
    }

    // Sync tests
    if (Array.isArray(smp.tests)) {
      for (const t of smp.tests) {
        const testId = t.testId || t.id;
        if (!testId) continue;

        // Ensure testCatalog exists
        const testCat = await db.testCatalog.findUnique({ where: { id: testId } });
        if (!testCat) {
          await db.testCatalog.create({
            data: {
              id: testId,
              name: t.name || testId,
              code: t.code || testId.toUpperCase(),
              category: normalizeSectionToEnglish(t.category),
              price: Number(t.price) || 0,
            }
          });
        }

        const stId = t.sampleTestId || `${sampleRecord.id}_${testId}`;
        const rawVal = t.resultValue != null ? String(t.resultValue) : (t.value != null ? String(t.value) : null);
        const testFields = {
          resultValue: rawVal,
          status: t.status || (rawVal !== null && rawVal.trim() !== '' ? 'COMPLETED' : 'PENDING'),
          notes: t.notes || null,
          isAbnormal: Boolean(t.isAbnormal),
          isCritical: Boolean(t.isCritical),
          interpretation: t.interpretation || null,
          technicianNotes: t.technicianNotes || null,
          crystals: t.crystals || null,
          includePrevious: t.includePrevious !== false,
          isCalculated: Boolean(t.isCalculated),
          isDirectOverride: Boolean(t.isDirectOverride),
          priceAtTime: Number(t.priceAtTime || t.price || 0),
          costAtTime: Number(t.costAtTime || t.cost || 0),
          refRangeLow: t.refRangeLow != null ? Number(t.refRangeLow) : null,
          refRangeHigh: t.refRangeHigh != null ? Number(t.refRangeHigh) : null,
          refRangeText: t.refRangeText || t.normalRange || null,
          unit: t.unit || null,
        };
        await db.sampleTest.upsert({
          where: { id: stId },
          update: testFields,
          create: {
            id: stId,
            sampleId: sampleRecord.id,
            testId,
            ...testFields,
            createdAt: t.createdAt ? new Date(t.createdAt) : new Date(),
          }
        });
      }

      // Clean up any tests removed from this sample
      try {
        const remainingTestIds = smp.tests.map((t: any) => t.testId || t.id).filter(Boolean);
        const remainingStIds = smp.tests.map((t: any) => t.sampleTestId || t.id).filter(Boolean);
        await db.sampleTest.deleteMany({
          where: {
            sampleId: sampleRecord.id,
            NOT: {
              OR: [
                { id: { in: remainingStIds } },
                { testId: { in: remainingTestIds } },
              ],
            },
          },
        });
      } catch (cleanErr: any) {
        if (strict) throw cleanErr;
        console.warn('[SQLite Sync] Sample tests cleanup notice:', cleanErr?.message);
      }
    }
  } catch (e: any) {
    if (strict) throw e;
    console.error('[SQLite Sync] Failed to sync sample:', e?.message);
  }
}

export async function syncSettingsToSqlite(s: any, db: any = prisma, strict = false): Promise<void> {
  if (!s) return;
  try {
    if (db === prisma) await initDbWAL();
    const primarySupervisor = resolveLabSupervisors(s)[0];
    const resolvedDoctorName = primarySupervisor?.name || s.doctorName || '';
    const resolvedDoctorTitle = primarySupervisor?.title || s.doctorTitle || '';
    const cleanedLabLicense = s.labLicense === 'MOH-IQ-2026-8842' ? '' : (s.labLicense || '');
    const extendedJson = JSON.stringify({
      ...s,
      doctorName: resolvedDoctorName,
      doctorTitle: resolvedDoctorTitle,
      labLicense: cleanedLabLicense,
    });
    const sharedSettingsFields = {
      labName: s.labName || '',
      labSubtitle: s.labSubtitle || '',
      doctorName: resolvedDoctorName,
      doctorTitle: resolvedDoctorTitle,
      labLicense: cleanedLabLicense,
      phone: s.phone || '',
      whatsappNumber: s.whatsappNumber || '',
      address: s.address || '',
      currency: s.currency || 'د.ع',
      logoPath: s.logoPath ?? null,
      logoUrl: s.logoUrl ?? null,
      enableWatermark: Boolean(s.enableWatermark),
      reportHeader: s.reportHeader || s.labName || '',
      reportFooter: s.reportFooter || '',
      reportTemplate: s.reportTemplate || (s.headerStyle ? HEADER_STYLE_TO_TEMPLATE_MAP[s.headerStyle] : null) || 'CLASSIC',
      cbcLayoutTemplate: s.cbcLayoutTemplate || 'WITH_HISTOGRAMS',
      showPanicFlags: s.showPanicFlags !== false,
      showClinicalComments: s.showClinicalComments !== false,
      showReferenceRanges: s.showReferenceRanges !== false,
      fontFamily: s.fontFamily || 'Tajawal',
      fontSize: s.fontSize || 'MEDIUM',
      installedVersion: s.installedVersion || 'v1.0.9',
      printRangeScope: s.printRangeScope || 'ALL',
      groupingStyle: s.groupingStyle || 'category',
      logoWidthMm: s.logoWidthMm != null ? Number(s.logoWidthMm) : null,
      logoAlign: s.logoAlign || null,
      logoOffsetXMm: s.logoOffsetXMm != null ? Number(s.logoOffsetXMm) : null,
      logoOffsetYMm: s.logoOffsetYMm != null ? Number(s.logoOffsetYMm) : null,
      extendedJson,
    };

    await db.settings.upsert({
      where: { id: 'singleton' },
      update: sharedSettingsFields,
      create: {
        id: 'singleton',
        ...sharedSettingsFields,
      },
    });
  } catch (e: any) {
    if (strict) throw e;
    console.error('[SQLite Sync] Failed to sync settings:', e?.message);
  }
}

export async function deletePatientFromSqlite(id: string): Promise<void> {
  if (!id) return;
  try {
    await initDbWAL();
    await prisma.patient.update({
      where: { id },
      data: { isDeleted: true, deletedAt: new Date() },
    });
  } catch (e: any) {
    console.error('[SQLite Sync] Failed to soft-delete patient:', e?.message);
  }
}

export async function deleteDoctorFromSqlite(id: string): Promise<void> {
  if (!id) return;
  try {
    await initDbWAL();
    await prisma.referringDoctor.delete({
      where: { id },
    });
  } catch (e: any) {
    console.error('[SQLite Sync] Failed to delete doctor:', e?.message);
  }
}

export async function deleteSampleFromSqlite(id: string): Promise<void> {
  if (!id) return;
  try {
    await initDbWAL();
    await prisma.sample.update({
      where: { id },
      data: { isDeleted: true, deletedAt: new Date() },
    });
  } catch (e: any) {
    console.error('[SQLite Sync] Failed to soft-delete sample:', e?.message);
  }
}

export async function syncExpenseToSqlite(exp: any, db: any = prisma, strict = false): Promise<void> {
  if (!exp || !exp.id) return;
  try {
    if (db === prisma) await initDbWAL();
    await db.expense.upsert({
      where: { id: exp.id },
      update: {
        description: exp.description || '',
        amount: Number(exp.amount) || 0,
        category: exp.category || 'مصاريف تشغيلية',
        paymentMethod: exp.paymentMethod || 'نقداً',
        date: exp.date ? new Date(exp.date) : new Date(),
      },
      create: {
        id: exp.id,
        description: exp.description || '',
        amount: Number(exp.amount) || 0,
        category: exp.category || 'مصاريف تشغيلية',
        paymentMethod: exp.paymentMethod || 'نقداً',
        date: exp.date ? new Date(exp.date) : new Date(),
      },
    });
  } catch (e: any) {
    if (strict) throw e;
    console.error('[SQLite Sync] Failed to sync expense:', e?.message);
  }
}

export async function deleteExpenseFromSqlite(id: string): Promise<void> {
  if (!id) return;
  try {
    await initDbWAL();
    await prisma.expense.delete({
      where: { id },
    });
  } catch (e: any) {
    console.error('[SQLite Sync] Failed to delete expense:', e?.message);
  }
}

export async function syncTestToSqlite(t: any): Promise<void> {
  if (!t || !t.id) return;
  try {
    await initDbWAL();
    const fields = toCatalogDbRecord(t);
    await prisma.testCatalog.upsert({
      where: { id: t.id },
      update: fields,
      create: {
        id: t.id,
        ...fields,
      },
    });

    await syncTestReferenceRangesToSqlite(t, prisma, true);
  } catch (e: any) {
    console.error('[SQLite Sync] Failed to sync test to SQLite:', e?.message);
  }
}

export async function deleteTestFromSqlite(id: string): Promise<void> {
  if (!id) return;
  try {
    await initDbWAL();
    await prisma.testCatalog.update({
      where: { id },
      data: { active: false },
    });
  } catch (e: any) {
    console.error('[SQLite Sync] Failed to deactivate test in SQLite:', e?.message);
  }
}

export async function syncPanelToSqlite(p: any): Promise<void> {
  if (!p || !p.id) return;
  try {
    await initDbWAL();
    await prisma.testPanel.upsert({
      where: { id: p.id },
      update: {
        name: p.name,
        description: p.description || null,
        price: Number(p.price) || 0,
      },
      create: {
        id: p.id,
        name: p.name,
        description: p.description || null,
        price: Number(p.price) || 0,
      },
    });
    if (p.testIds && Array.isArray(p.testIds)) {
      await prisma.testPanelItem.deleteMany({ where: { panelId: p.id } });
      for (const tId of p.testIds) {
        try {
          const testExists = await prisma.testCatalog.findUnique({ where: { id: tId }, select: { id: true } });
          if (testExists) {
            await prisma.testPanelItem.create({
              data: {
                panelId: p.id,
                testId: tId,
              }
            });
          }
        } catch {}
      }
    }
  } catch (e: any) {
    console.error('[SQLite Sync] Failed to sync panel to SQLite:', e?.message);
  }
}

export async function deletePanelFromSqlite(id: string): Promise<void> {
  if (!id) return;
  try {
    await initDbWAL();
    await prisma.testPanelItem.deleteMany({ where: { panelId: id } });
    await prisma.testPanel.delete({ where: { id } });
  } catch (e: any) {
    console.error('[SQLite Sync] Failed to delete panel from SQLite:', e?.message);
  }
}

export async function syncSpecialtyToSqlite(spec: any): Promise<void> {
  if (!spec || !spec.id) return;
  try {
    await initDbWAL();
    await prisma.specialty.upsert({
      where: { id: spec.id },
      update: {
        nameEn: spec.nameEn,
        nameAr: spec.nameAr || null,
        sortOrder: spec.sortOrder ?? 0,
        isActive: spec.isActive !== false,
      },
      create: {
        id: spec.id,
        nameEn: spec.nameEn,
        nameAr: spec.nameAr || null,
        sortOrder: spec.sortOrder ?? 0,
        isActive: spec.isActive !== false,
      },
    });
  } catch (e: any) {
    console.error('[SQLite Sync] Failed to sync specialty:', e?.message);
  }
}

export async function deleteSpecialtyFromSqlite(id: string): Promise<void> {
  if (!id) return;
  try {
    await initDbWAL();
    await prisma.specialty.delete({ where: { id } });
  } catch (e: any) {
    console.error('[SQLite Sync] Failed to delete specialty:', e?.message);
  }
}

export async function syncTestGroupToSqlite(grp: any): Promise<void> {
  if (!grp || !grp.id) return;
  try {
    await initDbWAL();
    await prisma.testGroup.upsert({
      where: { id: grp.id },
      update: {
        specialtyId: grp.specialtyId,
        nameEn: grp.nameEn,
        nameAr: grp.nameAr || null,
        sortOrder: grp.sortOrder ?? 0,
        isActive: grp.isActive !== false,
      },
      create: {
        id: grp.id,
        specialtyId: grp.specialtyId,
        nameEn: grp.nameEn,
        nameAr: grp.nameAr || null,
        sortOrder: grp.sortOrder ?? 0,
        isActive: grp.isActive !== false,
      },
    });
  } catch (e: any) {
    console.error('[SQLite Sync] Failed to sync test group:', e?.message);
  }
}

export async function deleteTestGroupFromSqlite(id: string): Promise<void> {
  if (!id) return;
  try {
    await initDbWAL();
    await prisma.testGroup.delete({ where: { id } });
  } catch (e: any) {
    console.error('[SQLite Sync] Failed to delete test group:', e?.message);
  }
}

export async function syncTestSpecialtyAssignmentToSqlite(
  testId: string,
  specialtyId: string | null,
  groupId: string | null,
  sortOrder: number | null
): Promise<void> {
  if (!testId) return;
  try {
    await initDbWAL();
    await prisma.testCatalog.update({
      where: { id: testId },
      data: {
        specialtyId,
        groupId,
        sortOrder,
      },
    });
  } catch (e: any) {
    console.error('[SQLite Sync] Failed to sync test specialty assignment:', e?.message);
  }
}

export async function deleteSampleTestFromSqlite(
  sampleId: string,
  testIdOrSampleTestId: string,
  newPriceTotal?: number,
  newRemaining?: number,
  newPaidAmount?: number,
  newStatus?: string
): Promise<void> {
  if (!sampleId || !testIdOrSampleTestId) return;
  try {
    await initDbWAL();
    await prisma.sampleTest.deleteMany({
      where: {
        OR: [
          { id: testIdOrSampleTestId },
          { sampleId: sampleId, testId: testIdOrSampleTestId },
          { sample: { id: sampleId }, testId: testIdOrSampleTestId },
          { sample: { sampleNumber: Number(sampleId) || -1 }, testId: testIdOrSampleTestId },
        ],
      },
    });
    if (
      newPriceTotal !== undefined ||
      newRemaining !== undefined ||
      newPaidAmount !== undefined ||
      newStatus !== undefined
    ) {
      await prisma.sample.update({
        where: { id: sampleId },
        data: {
          ...(newPriceTotal !== undefined ? { priceTotal: newPriceTotal } : {}),
          ...(newRemaining !== undefined ? { remainingAmount: newRemaining } : {}),
          ...(newPaidAmount !== undefined ? { paidAmount: newPaidAmount } : {}),
          ...(newStatus ? { status: newStatus } : {}),
        },
      });
    }
  } catch (err: any) {
    console.warn('[SQLite Sync] deleteSampleTestFromSqlite warning:', err?.message);
  }
}

/**
 * Restores the complete in-memory store into SQLite atomically.
 *
 * The previous implementation ran one independent transaction per row and
 * swallowed every error, so a failed restore could leave the database half
 * written while the API still reported success. This version runs inside a
 * single interactive transaction, propagates errors, removes rows that are no
 * longer present in the backup, and logs progress.
 */
export async function syncFullStoreToSqlite(store: any): Promise<{ success: boolean; sampleCount: number; deleted?: number; error?: string }> {
  if (process.arch === 'ia32' || !store) return { success: true, sampleCount: 0 };

  const samples = Array.isArray(store.samples) ? store.samples : [];
  const patients = Array.isArray(store.patients) ? store.patients : [];
  const doctors = Array.isArray(store.doctors) ? store.doctors : [];
  const expenses = Array.isArray(store.expenses) ? store.expenses : [];

  const keepSampleNumbers = new Set<number>();
  samples.forEach((s: any) => {
    const n = Number(s?.sampleNumber);
    if (Number.isFinite(n) && n > 0) keepSampleNumbers.add(n);
  });
  const keepPatientIds = new Set<string>(patients.map((p: any) => String(p?.id || '')).filter(Boolean));
  const keepDoctorIds = new Set<string>(doctors.map((d: any) => String(d?.id || '')).filter(Boolean));
  const keepExpenseIds = new Set<string>(expenses.map((e: any) => String(e?.id || '')).filter(Boolean));

  // Samples can embed a patient that is missing from the patients array.
  const embeddedPatients = new Map<string, any>();
  samples.forEach((s: any) => {
    const pid = s?.patientId || s?.patient?.id;
    if (pid && !keepPatientIds.has(String(pid)) && s.patient && !embeddedPatients.has(String(pid))) {
      embeddedPatients.set(String(pid), { ...s.patient, id: String(pid) });
    }
  });

  const chunkArray = <T>(items: T[], size: number): T[][] => {
    const parts: T[][] = [];
    for (let i = 0; i < items.length; i += size) parts.push(items.slice(i, i + size));
    return parts;
  };

  const deleteMissingById = async (db: any, model: string, keep: Set<string>): Promise<number> => {
    const rows: Array<{ id: string }> = await db[model].findMany({ select: { id: true } });
    const toDelete = rows.map((r) => r.id).filter((id) => !keep.has(id));
    for (const part of chunkArray(toDelete, 400)) {
      await db[model].deleteMany({ where: { id: { in: part } } });
    }
    return toDelete.length;
  };

  const deleteMissingSamples = async (db: any): Promise<number> => {
    const rows: Array<{ id: string; sampleNumber: number }> = await db.sample.findMany({ select: { id: true, sampleNumber: true } });
    const toDelete = rows.filter((r) => !keepSampleNumbers.has(Number(r.sampleNumber))).map((r) => r.id);
    for (const part of chunkArray(toDelete, 400)) {
      await db.sample.deleteMany({ where: { id: { in: part } } });
    }
    return toDelete.length;
  };

  try {
    await initDbWAL();
    let deleted = 0;

    await prisma.$transaction(async (tx) => {
      if (store.settings) {
        await syncSettingsToSqlite(store.settings, tx, true);
      }
      for (const doc of doctors) {
        await syncDoctorToSqlite(doc, tx, true);
      }
      for (const pat of patients) {
        await syncPatientToSqlite(pat, tx, true);
      }
      for (const pat of Array.from(embeddedPatients.values())) {
        await syncPatientToSqlite(pat, tx, true);
      }

      // Make sure every referenced test exists before inserting sample tests.
      // Doing this once (instead of per sample) removes thousands of lookups.
      const testRefs = new Map<string, any>();
      samples.forEach((smp: any) => {
        (smp.tests || []).forEach((t: any) => {
          const testId = t?.testId || t?.test?.id || t?.id;
          if (testId && !testRefs.has(String(testId))) {
            testRefs.set(String(testId), t.test || t);
          }
        });
      });
      const allTestIds = Array.from(testRefs.keys());
      const existingTestIds = new Set<string>();
      for (const part of chunkArray(allTestIds, 400)) {
        const rows = await tx.testCatalog.findMany({ where: { id: { in: part } }, select: { id: true } });
        rows.forEach((r: any) => existingTestIds.add(String(r.id)));
      }
      const missingTests = allTestIds
        .filter((id) => !existingTestIds.has(id))
        .map((id) => {
          const t = testRefs.get(id) || {};
          return {
            id,
            name: t.name || id,
            code: t.code || id.toUpperCase(),
            category: normalizeSectionToEnglish(t.category),
            price: Number(t.price) || 0,
          };
        });
      for (const part of chunkArray(missingTests, 400)) {
        await tx.testCatalog.createMany({ data: part });
      }

      // Preload existing sample ids so each sample needs a single write query.
      const existingSamples = await tx.sample.findMany({ select: { id: true, sampleNumber: true } });
      const sampleIdByNumber = new Map<number, string>();
      existingSamples.forEach((r: any) => sampleIdByNumber.set(Number(r.sampleNumber), String(r.id)));

      const SAMPLE_CHUNK = 200;
      let processed = 0;
      for (const chunkSamples of chunkArray(samples, SAMPLE_CHUNK)) {
        const chunkSampleIds: string[] = [];

        for (const smp of chunkSamples as any[]) {
          const sampleNum = Number(smp.sampleNumber || smp.sampleNum || 0);
          const patientId = smp.patientId || smp.patient?.id || 'pat-unknown';
          const sampleData = {
            patientId,
            doctorId: smp.doctorId || null,
            status: smp.status || 'RECEIVED',
            isUrgent: Boolean(smp.isUrgent),
            priceTotal: Number(smp.totalPrice || smp.priceTotal || 0),
            discount: Number(smp.discount || 0),
            discountPercent: Number(smp.discountPercent || 0),
            paidAmount: Number(smp.paidAmount || 0),
            remainingAmount: Number(smp.remainingAmount || 0),
            paymentMethod: smp.paymentMethod || 'نقداً',
            notes: smp.notes || null,
          };

          let sampleRecord: any;
          if (sampleIdByNumber.has(sampleNum)) {
            sampleRecord = await tx.sample.update({ where: { sampleNumber: sampleNum }, data: sampleData });
          } else {
            sampleRecord = await tx.sample.create({
              data: {
                id: smp.id,
                sampleNumber: sampleNum,
                ...sampleData,
                collectionTime: smp.collectionTime ? new Date(smp.collectionTime) : new Date(),
                createdAt: smp.createdAt ? new Date(smp.createdAt) : new Date(),
              },
            });
            sampleIdByNumber.set(sampleNum, String(sampleRecord.id));
          }
          chunkSampleIds.push(String(sampleRecord.id));
        }

        // Replace the tests of this chunk in two bulk statements instead of
        // one upsert per test.
        await tx.sampleTest.deleteMany({ where: { sampleId: { in: chunkSampleIds } } });
        const rows: any[] = [];
        const seenRows = new Set<string>();
        const seenIds = new Set<string>();
        for (let i = 0; i < chunkSamples.length; i++) {
          const smp: any = chunkSamples[i];
          const sampleId = chunkSampleIds[i];
          (smp.tests || []).forEach((t: any) => {
            const testId = t?.testId || t?.test?.id || t?.id;
            if (!testId) return;
            const dedupeKey = `${sampleId}:${testId}`;
            if (seenRows.has(dedupeKey)) return;
            // A backup may reuse a sampleTestId across samples; fall back to a
            // deterministic per-sample id so no test row is silently dropped.
            let rowId = t.sampleTestId || `${sampleId}_${testId}`;
            if (seenIds.has(rowId)) rowId = `${sampleId}_${testId}`;
            if (seenIds.has(rowId)) return;
            seenRows.add(dedupeKey);
            seenIds.add(rowId);
            rows.push({
              id: rowId,
              sampleId,
              testId,
              resultValue: t.resultValue != null ? String(t.resultValue) : (t.value != null ? String(t.value) : null),
              notes: t.notes || null,
              isAbnormal: Boolean(t.isAbnormal),
              isCritical: Boolean(t.isCritical),
              interpretation: t.interpretation || null,
              priceAtTime: Number(t.priceAtTime || t.price || 0),
              costAtTime: Number(t.costAtTime || t.cost || 0),
              refRangeLow: t.refRangeLow != null ? Number(t.refRangeLow) : null,
              refRangeHigh: t.refRangeHigh != null ? Number(t.refRangeHigh) : null,
              refRangeText: t.refRangeText || t.normalRange || null,
              unit: t.unit || null,
              createdAt: t.createdAt ? new Date(t.createdAt) : new Date(),
            });
          });
        }
        for (const part of chunkArray(rows, 400)) {
          await tx.sampleTest.createMany({ data: part });
        }

        processed += chunkSamples.length;
        if (processed % 1000 === 0 || processed === samples.length) {
          console.log(`[SQLite Sync] Restore progress: ${processed}/${samples.length} samples`);
        }
      }

      for (const exp of expenses) {
        await syncExpenseToSqlite(exp, tx, true);
      }

      // Remove records that existed before the restore but are absent from the
      // backup. Samples first (cascade), then patients, doctors and expenses.
      deleted += await deleteMissingSamples(tx);
      deleted += await deleteMissingById(tx, 'patient', keepPatientIds);
      deleted += await deleteMissingById(tx, 'referringDoctor', keepDoctorIds);
      deleted += await deleteMissingById(tx, 'expense', keepExpenseIds);
    }, { maxWait: 15000, timeout: 30 * 60 * 1000 });

    console.log(`💎 [SQLite Sync] Full store restoration committed (${samples.length} samples, ${deleted} stale rows removed).`);
    return { success: true, sampleCount: samples.length, deleted };
  } catch (err: any) {
    console.error('[SQLite Sync] Full store restore failed and was rolled back:', err?.message);
    return { success: false, sampleCount: 0, error: err?.message };
  }
}

export async function recordAuditLogToSqlite(params: {
  action: string;
  entity: string;
  entityId: string;
  details?: string;
  userId?: string | null;
  userName?: string | null;
  ipAddress?: string | null;
}): Promise<void> {
  if (process.arch === 'ia32') return;
  try {
    await initDbWAL();
    await prisma.auditLog.create({
      data: {
        action: params.action,
        entity: params.entity.toUpperCase(),
        entityId: String(params.entityId),
        details: params.details || null,
        userId: params.userId || null,
        userName: params.userName || null,
        ipAddress: params.ipAddress || null,
      },
    });
  } catch (err: any) {
    console.warn('[SQLite Sync] Failed to record audit log:', err?.message);
  }
}




