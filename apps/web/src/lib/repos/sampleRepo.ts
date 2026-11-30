import crypto from 'crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  calculateIndirectBilirubin,
  calculateLipidPanel,
  computeHomaIrFromTestEntries,
  isFastingGlucoseTest,
  isFastingInsulinTest,
  isHomaIrTest,
  normalizeSectionToEnglish,
} from '@lab-manager/domain';
import {
  SYSTEM_KV_KEYS,
  incrementDailyFinancialSummaryInTx,
  normalizeArabic,
  normalizePhone,
  recomputeDailyFinancialSummaries,
  toEpochMs,
  toLocalDayString,
} from '../dbMigration';
import { isElectronicPaymentMethod } from './normalization';
import {
  getLipidUnit,
  isBlockingOrderTest,
  isOrderComplete,
  matchLipidSlot,
  resolveReferenceRange,
} from '../orderHelpers';
import { SQLITE_TX_OPTIONS, withSqliteRetry } from '../sqliteLock';
import { recordAuditLogInTx, recordAuditLogSql } from './auditRepo';
import {
  getUserCategoryEditedIds,
  getUserRangeEditedIds,
} from './catalogRepo';
import {
  bumpFinancialCacheVersion,
  bumpSampleRepoCacheVersion,
  clampLimit,
  clampPage,
  ensureDbReady,
  isPatientFtsAvailable,
  parseJsonSafe,
  toIsoString,
} from './dbMode';
import {
  computeTestRecipeCostMapInTx,
  deductReagentsForCompletedTestsInTx,
  refundReagentsForSampleTestsInTx,
  type ReagentDeductionAlert,
} from './inventoryRepo';
import {
  buildFtsMatchStringFromTokens,
  buildLocalDayRange,
  escapeFts5TrigramQuery,
  escapeSqlLike,
  nextLexPrefix,
} from './normalization';

export interface ListSamplesFilter {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
  urgent?: boolean;
  activePendingOnly?: boolean;
  debtOnly?: boolean;
  hasDebt?: boolean;
  doctorId?: string;
  patientId?: string;
  dateFilter?: string;
  customDate?: string;
  includeDeltaCheck?: boolean;
  lite?: boolean;
}

export interface SaveSampleResultEntry {
  id?: string;
  sampleTestId?: string;
  testId?: string;
  resultValue?: string | null;
  notes?: string | null;
  technicianNotes?: string | null;
  crystals?: string | null;
  interpretation?: string | null;
  isAbnormal?: boolean;
  isCritical?: boolean;
  includePrevious?: boolean;
  isDirectOverride?: boolean;
  status?: string;
}

interface CatalogLockSets {
  editedCategoryIds: Set<string>;
  editedRangeIds: Set<string>;
}

async function loadCatalogLockSets(client: any): Promise<CatalogLockSets> {
  const [editedCategoryIds, editedRangeIds] = await Promise.all([
    getUserCategoryEditedIds(client),
    getUserRangeEditedIds(client),
  ]);
  return { editedCategoryIds, editedRangeIds };
}

function formatSampleTestRow(st: any, locks?: CatalogLockSets): any {
  const testIdStr = st.test ? String(st.test.id) : String(st.testId);
  return {
    id: String(st.id),
    sampleId: String(st.sampleId),
    testId: String(st.testId),
    resultValue: st.resultValue ?? null,
    status: String(st.status || 'PENDING'),
    notes: st.notes ?? null,
    isAbnormal: Boolean(st.isAbnormal),
    isCritical: Boolean(st.isCritical),
    interpretation: st.interpretation ?? null,
    technicianNotes: st.technicianNotes ?? null,
    crystals: st.crystals ?? null,
    includePrevious: st.includePrevious !== false,
    isCalculated: Boolean(st.isCalculated),
    isDirectOverride: Boolean(st.isDirectOverride),
    priceAtTime: Number(st.priceAtTime ?? st.test?.price ?? 0),
    costAtTime: Number(st.costAtTime ?? st.test?.costEstimate ?? 0),
    refRangeLow: st.refRangeLow != null ? Number(st.refRangeLow) : null,
    refRangeHigh: st.refRangeHigh != null ? Number(st.refRangeHigh) : null,
    refRangeText: st.refRangeText ?? null,
    unit: st.unit ?? st.test?.unit ?? null,
    isAutoImported: Boolean(st.isAutoImported),
    importedFrom: st.importedFrom ?? null,
    importedAt: toIsoString(st.importedAt),
    enteredById: st.enteredById ?? null,
    enteredAt: toIsoString(st.enteredAt),
    completedAt: st.status === 'COMPLETED' ? toIsoString(st.enteredAt ?? st.createdAt) : null,
    createdAt: toIsoString(st.createdAt),
    previousValue: st.previousValue ?? null,
    previousDate: st.previousDate ?? null,
    previousSampleNumber: st.previousSampleNumber ?? null,
    test: st.test
      ? {
          ...st.test,
          category: st.test.category || 'General',
          cost: Number(st.test.costEstimate ?? 0),
          normalRange: st.test.refRangeText ?? null,
          categoryUserEdited: Boolean(
            st.test.categoryUserEdited || locks?.editedCategoryIds?.has(testIdStr)
          ),
          isUserEdited: Boolean(
            st.test.isUserEdited ||
              locks?.editedRangeIds?.has(testIdStr) ||
              (Array.isArray(st.test.referenceRanges) &&
                st.test.referenceRanges.some((rr: any) => Boolean(rr?.isUserEdited)))
          ),
        }
      : undefined,
  };
}

function formatSampleRow(
  s: any,
  visitCountMap?: Map<string, number>,
  locks?: CatalogLockSets
): any {
  const criticalCallLogs = parseJsonSafe<any[]>(s.criticalCallLogsJson, []);
  const patientVisitCount = visitCountMap ? visitCountMap.get(String(s.patientId)) ?? undefined : undefined;
  const patientFormatted = s.patient
    ? {
        id: String(s.patient.id),
        name: String(s.patient.name || ''),
        phone: s.patient.phone ?? null,
        age: s.patient.age != null ? Number(s.patient.age) : null,
        ageMonths: s.patient.ageMonths != null ? Number(s.patient.ageMonths) : null,
        ageDays: s.patient.ageDays != null ? Number(s.patient.ageDays) : null,
        birthDate: toIsoString(s.patient.birthDate),
        birthDateEstimated: Boolean(s.patient.birthDateEstimated),
        gender: s.patient.gender ?? 'ذكر',
        referringDoctorId: s.patient.referringDoctorId ?? null,
        referringDoctorName: s.patient.referringDoctorName ?? null,
        companyName: s.patient.companyName ?? null,
        address: s.patient.address ?? null,
        notes: s.patient.notes ?? null,
        createdAt: toIsoString(s.patient.createdAt),
        ...(patientVisitCount !== undefined ? { visitCount: patientVisitCount } : {}),
      }
    : undefined;

  return {
    id: String(s.id),
    sampleNumber: Number(s.sampleNumber),
    patientId: String(s.patientId),
    patient: patientFormatted,
    doctorId: s.doctorId ?? null,
    doctor: s.doctor ?? null,
    referringDoctorName: s.referringDoctorName ?? s.doctor?.name ?? null,
    companyName: s.companyName ?? null,
    doctorCommission: Number(s.doctorCommission ?? 0),
    status: String(s.status || 'RECEIVED'),
    isUrgent: Boolean(s.isUrgent),
    priceTotal: Number(s.priceTotal ?? 0),
    discount: Number(s.discount ?? 0),
    discountPercent: Number(s.discountPercent ?? 0),
    paidAmount: Number(s.paidAmount ?? 0),
    remainingAmount: Number(s.remainingAmount ?? 0),
    paymentStatus: s.paymentStatus ?? null,
    paymentMethod: String(s.paymentMethod || 'نقداً'),
    notes: s.notes ?? null,
    rejectionReason: s.rejectionReason ?? null,
    rejectionNotes: s.rejectionNotes ?? null,
    rejectedAt: toIsoString(s.rejectedAt),
    rejectedBy: s.rejectedBy ?? null,
    criticalCallLogs,
    createdById: s.createdById ?? 'single_operator',
    collectionTime: toIsoString(s.collectionTime),
    deliveredAt: toIsoString(s.deliveredAt),
    isDeleted: Boolean(s.isDeleted),
    createdAt: toIsoString(s.createdAt) || new Date().toISOString(),
    updatedAt: toIsoString(s.updatedAt),
    ...(patientVisitCount !== undefined ? { patientVisitCount } : {}),
    tests: Array.isArray(s.tests) ? s.tests.map((st: any) => formatSampleTestRow(st, locks)) : [],
  };
}

/**
 * Generates the next sequential voucher number atomically using SystemKV.
 * Trusts `counter:lastVoucherNumber` in SystemKV when present (O(1) PK lookup),
 * only scanning MAX(voucherNumber) across the 3 tables once to seed a missing counter.
 */
export async function allocateNextVoucherInTx(tx: Prisma.TransactionClient): Promise<number> {
  const kvRows = await tx.$queryRawUnsafe<Array<{ valueJson: string }>>(
    'SELECT "valueJson" FROM "SystemKV" WHERE "key" = ? LIMIT 1;',
    SYSTEM_KV_KEYS.COUNTER_LAST_VOUCHER_NUMBER
  );

  const hasKv = Array.isArray(kvRows) && kvRows.length > 0 && kvRows[0]?.valueJson != null;
  const kvVal = hasKv ? Number(parseJsonSafe<number>(kvRows[0].valueJson, 0)) : NaN;

  let baseVoucher: number;
  if (hasKv && Number.isFinite(kvVal) && kvVal >= 1000) {
    baseVoucher = Math.trunc(kvVal);
  } else {
    const maxRows = await tx.$queryRawUnsafe<Array<{ maxV: number | bigint | null }>>(`
      SELECT MAX(v) AS maxV FROM (
        SELECT COALESCE(MAX("voucherNumber"), 0) AS v FROM "FinancialTransaction"
        UNION ALL
        SELECT COALESCE(MAX("voucherNumber"), 0) AS v FROM "DebtRecord"
        UNION ALL
        SELECT COALESCE(MAX("voucherNumber"), 0) AS v FROM "Expense"
      );
    `);
    const dbMax = Number(maxRows?.[0]?.maxV || 0);
    baseVoucher = Math.max(1000, dbMax, Number.isFinite(kvVal) ? Math.trunc(kvVal) : 0);
  }

  const nextVoucher = baseVoucher + 1;

  await tx.$executeRawUnsafe(
    `INSERT INTO "SystemKV" ("key", "valueJson", "updatedAt") VALUES (?, ?, ?)
     ON CONFLICT("key") DO UPDATE SET "valueJson" = excluded."valueJson", "updatedAt" = excluded."updatedAt";`,
    SYSTEM_KV_KEYS.COUNTER_LAST_VOUCHER_NUMBER,
    JSON.stringify(nextVoucher),
    Date.now()
  );

  return nextVoucher;
}

function computeSampleFinancials(params: {
  priceTotal: number;
  discount?: number;
  discountPercent?: number;
  paidAmount?: number;
  commissionPercent?: number;
}) {
  const priceTotal = Math.max(0, Number(params.priceTotal || 0));
  const rawPct = Math.max(0, Math.min(100, Number(params.discountPercent || 0)));
  let discount = Number(params.discount || 0);
  if (discount <= 0 && rawPct > 0) {
    discount = Math.round((priceTotal * rawPct) / 100);
  }
  discount = Math.max(0, Math.min(priceTotal, discount));
  const netTotal = Math.max(0, priceTotal - discount);
  const paidAmount = Math.min(netTotal, Math.max(0, Number(params.paidAmount ?? netTotal)));
  const remainingAmount = Math.max(0, netTotal - paidAmount);
  const paymentStatus = remainingAmount <= 0 ? 'PAID' : paidAmount > 0 ? 'PARTIAL' : 'PENDING';
  const commissionPct = Math.max(0, Number(params.commissionPercent || 0));
  const doctorCommission = Math.round((netTotal * commissionPct) / 100);

  return {
    priceTotal,
    discount,
    discountPercent: rawPct,
    paidAmount,
    remainingAmount,
    paymentStatus,
    doctorCommission,
  };
}

export async function computeNextSampleNumberSql(): Promise<number> {
  const g = globalThis as any;
  let maxSynthetic = 1000;
  if (Array.isArray(g.__labStore?.samples)) {
    for (const s of g.__labStore.samples) {
      const n = Number(s?.sampleNumber || 0);
      if (Number.isFinite(n) && n > maxSynthetic) maxSynthetic = Math.trunc(n);
    }
  }

  const client = await ensureDbReady();
  const rows = await withSqliteRetry(
    () =>
      client.$queryRawUnsafe<Array<{ maxN: number | bigint | null }>>(
        'SELECT COALESCE(MAX("sampleNumber"), 1000) AS maxN FROM "Sample";'
      ),
    'sample-next-number'
  );
  const maxDb = Number(rows?.[0]?.maxN || 1000);
  return Math.max(1000, maxDb, maxSynthetic) + 1;
}

/**
 * Enriches an array of samples with each test's immediately preceding result (Delta Check)
 * using a single patient-scoped indexed SQLite query (zero N+1 scans).
 */
export async function enrichSamplesWithDeltaCheckSql<T extends { id: string; patientId: string; createdAt: string; sampleNumber: number; tests?: any[] }>(
  samples: T[]
): Promise<T[]> {
  if (!samples || samples.length === 0) return samples;

  const patientIds = Array.from(new Set(samples.map((s) => String(s.patientId)).filter(Boolean)));
  const testIds = Array.from(
    new Set(
      samples.flatMap((s) => (s.tests || []).map((st: any) => String(st.testId)).filter(Boolean))
    )
  );
  if (patientIds.length === 0 || testIds.length === 0) return samples;

  const client = await ensureDbReady();
  const pPlaceholders = patientIds.map(() => '?').join(',');
  const tPlaceholders = testIds.map(() => '?').join(',');

  const historyRows = await withSqliteRetry(
    () =>
      client.$queryRawUnsafe<
        Array<{
          sampleId: string;
          patientId: string;
          sampleNumber: number;
          createdAt: number | string;
          testId: string;
          resultValue: string;
        }>
      >(
        `SELECT
           s."id" AS sampleId,
           s."patientId" AS patientId,
           s."sampleNumber" AS sampleNumber,
           s."createdAt" AS createdAt,
           st."testId" AS testId,
           st."resultValue" AS resultValue
         FROM "Sample" s
         JOIN "SampleTest" st ON st."sampleId" = s."id"
         WHERE s."isDeleted" = 0
           AND s."patientId" IN (${pPlaceholders})
           AND st."testId" IN (${tPlaceholders})
           AND st."resultValue" IS NOT NULL
           AND TRIM(st."resultValue") != ''
         ORDER BY s."createdAt" DESC, s."sampleNumber" DESC;`,
        ...patientIds,
        ...testIds
      ),
    'sample-delta-check-batch'
  );

  const byKey = new Map<
    string,
    Array<{ sampleId: string; sampleNumber: number; createdAtMs: number; createdAtIso: string; resultValue: string }>
  >();

  for (const r of historyRows || []) {
    const key = `${r.patientId}::${r.testId}`;
    const ms = toEpochMs(r.createdAt) ?? 0;
    const arr = byKey.get(key) || [];
    arr.push({
      sampleId: String(r.sampleId),
      sampleNumber: Number(r.sampleNumber),
      createdAtMs: ms,
      createdAtIso: new Date(ms).toISOString(),
      resultValue: String(r.resultValue),
    });
    byKey.set(key, arr);
  }

  for (const sample of samples) {
    const sampleMs = toEpochMs(sample.createdAt) ?? Date.now();
    for (const st of sample.tests || []) {
      const key = `${sample.patientId}::${st.testId}`;
      const history = byKey.get(key);
      if (!history) continue;

      const prev = history.find(
        (h) =>
          h.sampleId !== sample.id &&
          (h.createdAtMs < sampleMs ||
            (h.createdAtMs === sampleMs && h.sampleNumber < Number(sample.sampleNumber)))
      );
      if (prev) {
        st.previousValue = prev.resultValue;
        st.previousDate = prev.createdAtIso;
        st.previousSampleNumber = prev.sampleNumber;
      }
    }
  }

  return samples;
}

/**
 * Looks up a single active sample by ID or sampleNumber with SQLite primary lookup
 * and safe synthetic in-memory test-double lookup when explicitly injected on `__labStore.samples`.
 */
export async function lookupSampleByIdOrNumber(idOrNumber: string): Promise<any | null> {
  const raw = String(idOrNumber || '').trim();
  if (!raw) return null;

  // Prefer synthetic in-memory sample doubles when explicitly injected onto __labStore.samples (always [] in production).
  const g = globalThis as any;
  const memSamples: any[] = Array.isArray(g.__labStore?.samples) ? g.__labStore.samples : [];
  if (memSamples.length > 0) {
    const memMatch = memSamples.find(
      (s) => s && (String(s.id) === raw || String(s.sampleNumber) === raw)
    );
    if (memMatch) return memMatch;
  }

  const client = await ensureDbReady();
  const numeric = /^\d+$/.test(raw) ? Math.trunc(Number(raw)) : null;

  const row = await withSqliteRetry(
    () =>
      client.sample.findFirst({
        where: {
          isDeleted: false,
          OR: [
            { id: raw },
            ...(numeric !== null ? [{ sampleNumber: numeric }] : []),
          ],
        },
        include: {
          patient: { include: { referringDoctor: true } },
          doctor: true,
          tests: {
            include: {
              test: {
                include: {
                  referenceRanges: { orderBy: { sortOrder: 'asc' } },
                  specialty: true,
                  group: true,
                },
              },
            },
          },
        },
      }),
    'sample-lookup-id-or-num'
  );

  if (row) {
    const [visitRows, catalogLocks] = await Promise.all([
      withSqliteRetry(
        () =>
          client.$queryRawUnsafe<Array<{ cnt: number | bigint }>>(
            'SELECT COUNT(*) AS cnt FROM "Sample" WHERE "isDeleted" = 0 AND "patientId" = ?;',
            row.patientId
          ),
        'sample-lookup-visit-count'
      ),
      loadCatalogLockSets(client),
    ]);
    const visitMap = new Map<string, number>([[row.patientId, Number(visitRows?.[0]?.cnt || 0)]]);
    const formatted = formatSampleRow(row, visitMap, catalogLocks);
    await enrichSamplesWithDeltaCheckSql([formatted]);
    return formatted;
  }

  return null;
}

interface QueueStatsCacheEntry {
  dbUrl: string;
  dayKey: string;
  expiresAt: number;
  todayCount: number;
  pendingCount: number;
  debtTotal: number;
  allActiveTotal: number;
}

let _queueStatsCache: QueueStatsCacheEntry | null = null;

export function invalidateSampleQueueStatsCache(): void {
  _queueStatsCache = null;
  bumpSampleRepoCacheVersion();
  bumpFinancialCacheVersion();
}

/**
 * Paginated sample query executed directly inside SQLite with bounded limit (1..200),
 * clean FTS5 / indexed prefix search (never combining FTS5 with OR LIKE),
 * and zero-N+1 hydration of patient visit counts and delta-check values.
 */
export async function listSamplesSql(filter: ListSamplesFilter = {}): Promise<{
  samples: any[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  stats: { todayCount: number; pendingCount: number; debtTotal: number };
}> {
  const page = clampPage(filter.page, 1);
  const limit = clampLimit(filter.limit, 50, 200);
  const offset = (page - 1) * limit;

  const client = await ensureDbReady();
  const baseClauses: string[] = ['s."isDeleted" = 0'];
  const baseParams: any[] = [];

  if (filter.status && filter.status !== 'ALL') {
    baseClauses.push('s."status" = ?');
    baseParams.push(String(filter.status));
  }
  if (filter.urgent) {
    baseClauses.push('s."isUrgent" = 1');
  }
  if (filter.activePendingOnly) {
    baseClauses.push(`s."status" IN ('RECEIVED', 'IN_PROGRESS', 'PENDING')`);
  }
  if (filter.debtOnly || filter.hasDebt) {
    baseClauses.push(`s."remainingAmount" > 0 AND s."status" != 'REJECTED'`);
  }
  if (filter.doctorId) {
    baseClauses.push('s."doctorId" = ?');
    baseParams.push(String(filter.doctorId));
  }
  if (filter.patientId) {
    baseClauses.push('s."patientId" = ?');
    baseParams.push(String(filter.patientId));
  }

  const dayRange = buildLocalDayRange(filter.dateFilter, filter.customDate);
  if (dayRange) {
    baseClauses.push('s."createdAt" >= ? AND s."createdAt" <= ?');
    baseParams.push(dayRange.startMs, dayRange.endMs);
  }

  const clauses = [...baseClauses];
  const params = [...baseParams];
  let joinPatientSql = '';
  let canFallbackToDoctorSearch = false;

  const rawSearch = String(filter.search || '').trim();
  if (rawSearch) {
    const cleanNum = rawSearch.replace(/^#/, '');
    const normSearch = normalizeArabic(rawSearch);
    const digitsSearch = normalizePhone(rawSearch) || '';
    const tokens = normSearch.split(/\s+/).filter(Boolean);
    const ftsQuery = normSearch.length >= 3 ? buildFtsMatchStringFromTokens(tokens) : null;
    const isPureNumeric = /^\d+$/.test(cleanNum);
    const isPurePhoneDigits =
      digitsSearch.length >= 2 && digitsSearch.length >= rawSearch.replace(/[\s\-+()]/g, '').length;

    if (rawSearch.toLowerCase().startsWith('smp-')) {
      clauses.push('s."id" >= ? AND s."id" < ?');
      params.push(rawSearch, nextLexPrefix(rawSearch));
    } else if (rawSearch.toLowerCase().startsWith('pat-')) {
      clauses.push('s."patientId" >= ? AND s."patientId" < ?');
      params.push(rawSearch, nextLexPrefix(rawSearch));
    } else if (isPureNumeric || isPurePhoneDigits) {
      // Pure sample number and/or phone digits: resolve matching patientIds via indexed phone prefix (zero OR LIKE)
      const matchedPatientIds: string[] = [];
      if (digitsSearch.length >= 2) {
        const phoneRows = await withSqliteRetry(
          () =>
            !digitsSearch.startsWith('0')
              ? client.$queryRawUnsafe<Array<{ id: string }>>(
                  `SELECT "id" FROM "Patient"
                   WHERE "isDeleted" = 0
                     AND (
                       ("normalizedPhone" >= ? AND "normalizedPhone" < ?)
                       OR ("normalizedPhone" >= ? AND "normalizedPhone" < ?)
                     )
                   LIMIT 50;`,
                  digitsSearch,
                  nextLexPrefix(digitsSearch),
                  `0${digitsSearch}`,
                  nextLexPrefix(`0${digitsSearch}`)
                )
              : client.$queryRawUnsafe<Array<{ id: string }>>(
                  `SELECT "id" FROM "Patient"
                   WHERE "isDeleted" = 0
                     AND "normalizedPhone" >= ? AND "normalizedPhone" < ?
                   LIMIT 50;`,
                  digitsSearch,
                  nextLexPrefix(digitsSearch)
                ),
          'sample-list-phone-prefix'
        );
        for (const r of phoneRows || []) matchedPatientIds.push(String(r.id));

        if (matchedPatientIds.length === 0 && digitsSearch.length >= 3 && (await isPatientFtsAvailable(client))) {
          try {
            const ftsPhoneRows = await withSqliteRetry(
              () =>
                client.$queryRawUnsafe<Array<{ id: string }>>(
                  `SELECT p."id" FROM "patient_fts" f
                   JOIN "Patient" p ON p.rowid = f.rowid
                   WHERE "patient_fts" MATCH ? AND p."isDeleted" = 0
                   LIMIT 50;`,
                  escapeFts5TrigramQuery(digitsSearch)
                ),
              'sample-list-phone-fts'
            );
            for (const r of ftsPhoneRows || []) matchedPatientIds.push(String(r.id));
          } catch {}
        }
      }

      if (isPureNumeric && matchedPatientIds.length > 0) {
        const pPlace = matchedPatientIds.map(() => '?').join(',');
        clauses.push(`(s."sampleNumber" = ? OR s."patientId" IN (${pPlace}))`);
        params.push(Math.trunc(Number(cleanNum)), ...matchedPatientIds);
      } else if (isPureNumeric) {
        clauses.push('s."sampleNumber" = ?');
        params.push(Math.trunc(Number(cleanNum)));
      } else if (matchedPatientIds.length > 0) {
        const pPlace = matchedPatientIds.map(() => '?').join(',');
        clauses.push(`s."patientId" IN (${pPlace})`);
        params.push(...matchedPatientIds);
      } else {
        // No phone matched — impossible condition so we avoid a full table scan
        clauses.push('1 = 0');
      }
    } else if (ftsQuery && (await isPatientFtsAvailable(client))) {
      // Pure FTS5 plan on Patient (NEVER combined with OR LIKE on Sample columns!)
      joinPatientSql = 'JOIN "Patient" p ON p."id" = s."patientId"';
      clauses.push('p."isDeleted" = 0');
      clauses.push('p.rowid IN (SELECT rowid FROM "patient_fts" WHERE "patient_fts" MATCH ?)');
      params.push(ftsQuery);
      const shortTokens = tokens.filter((t) => t.length > 0 && t.length < 3);
      for (const st of shortTokens) {
        clauses.push('p."normalizedName" LIKE ? ESCAPE \'\\\'');
        params.push(`%${escapeSqlLike(st)}%`);
      }
      canFallbackToDoctorSearch = true;
    } else if (normSearch.length >= 1 && normSearch.length < 3) {
      // 1-2 char Arabic/text query: indexed normalizedName prefix range on Patient
      joinPatientSql = 'JOIN "Patient" p ON p."id" = s."patientId"';
      clauses.push('p."isDeleted" = 0');
      clauses.push('p."normalizedName" >= ? AND p."normalizedName" < ?');
      params.push(normSearch, nextLexPrefix(normSearch));
      canFallbackToDoctorSearch = true;
    } else {
      // Fallback only when patient_fts is unavailable on an isolated schema
      joinPatientSql = 'JOIN "Patient" p ON p."id" = s."patientId"';
      const likeNorm = `%${escapeSqlLike(normSearch || rawSearch)}%`;
      const likeRaw = `%${escapeSqlLike(rawSearch)}%`;
      clauses.push(
        '(p."normalizedName" LIKE ? ESCAPE \'\\\' OR p."name" LIKE ? ESCAPE \'\\\')'
      );
      params.push(likeNorm, likeRaw);
      canFallbackToDoctorSearch = true;
    }
  }

  let whereSql = clauses.join(' AND ');
  const todayBounds = buildLocalDayRange('today')!;
  const isUnfiltered = clauses.length === 1;
  const currentDbUrl = process.env.DATABASE_URL || '';
  const todayKey = toLocalDayString(new Date());
  const nowMs = Date.now();
  const hasFreshStats =
    _queueStatsCache !== null &&
    _queueStatsCache.dbUrl === currentDbUrl &&
    _queueStatsCache.dayKey === todayKey &&
    nowMs < _queueStatsCache.expiresAt;

  const isPureUnpaidOnly =
    Boolean(filter.debtOnly || filter.hasDebt) &&
    clauses.length === 2 &&
    !joinPatientSql;

  let [countRows, idRows, queueStatsRows] = await withSqliteRetry(
    () =>
      Promise.all([
        isUnfiltered
          ? Promise.resolve<Array<{ total: number | bigint }>>([])
          : isPureUnpaidOnly
            ? client
                .$queryRawUnsafe<Array<{ total: number | bigint }>>(
                  `SELECT COUNT(*) AS total
                   FROM "Sample" s INDEXED BY "Sample_unpaid_debt_idx"
                   WHERE ${whereSql};`,
                  ...params
                )
                .catch(() =>
                  client.$queryRawUnsafe<Array<{ total: number | bigint }>>(
                    `SELECT COUNT(*) AS total FROM "Sample" s WHERE ${whereSql};`,
                    ...params
                  )
                )
            : client.$queryRawUnsafe<Array<{ total: number | bigint }>>(
                `SELECT COUNT(*) AS total
                 FROM "Sample" s
                 ${joinPatientSql}
                 WHERE ${whereSql};`,
                ...params
              ),
        client.$queryRawUnsafe<Array<{ id: string }>>(
          `SELECT s."id"
           FROM "Sample" s
           ${joinPatientSql}
           WHERE ${whereSql}
           ORDER BY s."createdAt" DESC, s."id" DESC
           LIMIT ? OFFSET ?;`,
          ...params,
          limit,
          offset
        ),
        hasFreshStats
          ? Promise.resolve<null>(null)
          : client
              .$queryRawUnsafe<
                Array<{
                  todayCount: number | bigint;
                  pendingCount: number | bigint;
                  debtTotal: number | null;
                  allActiveTotal: number | bigint;
                }>
              >(
                `SELECT
                   (SELECT COUNT(*) FROM "Sample" WHERE "isDeleted" = 0 AND "createdAt" >= ? AND "createdAt" <= ?) AS todayCount,
                   (SELECT COUNT(*) FROM "Sample" WHERE "isDeleted" = 0 AND "status" IN ('RECEIVED', 'IN_PROGRESS', 'PENDING')) AS pendingCount,
                   (SELECT COALESCE(SUM("remainingAmount"), 0) FROM "Sample" INDEXED BY "Sample_unpaid_debt_idx" WHERE "isDeleted" = 0 AND "remainingAmount" > 0 AND "status" != 'REJECTED') AS debtTotal,
                   (SELECT COUNT(*) FROM "Sample" WHERE "isDeleted" = 0) AS allActiveTotal;`,
                todayBounds.startMs,
                todayBounds.endMs
              )
              .catch(() =>
                client.$queryRawUnsafe<
                  Array<{
                    todayCount: number | bigint;
                    pendingCount: number | bigint;
                    debtTotal: number | null;
                    allActiveTotal: number | bigint;
                  }>
                >(
                  `SELECT
                     (SELECT COUNT(*) FROM "Sample" WHERE "isDeleted" = 0 AND "createdAt" >= ? AND "createdAt" <= ?) AS todayCount,
                     (SELECT COUNT(*) FROM "Sample" WHERE "isDeleted" = 0 AND "status" IN ('RECEIVED', 'IN_PROGRESS', 'PENDING')) AS pendingCount,
                     (SELECT COALESCE(SUM("remainingAmount"), 0) FROM "Sample" WHERE "isDeleted" = 0 AND "remainingAmount" > 0 AND "status" != 'REJECTED') AS debtTotal,
                     (SELECT COUNT(*) FROM "Sample" WHERE "isDeleted" = 0) AS allActiveTotal;`,
                  todayBounds.startMs,
                  todayBounds.endMs
                )
              ),
      ]),
    'sample-list-paged'
  );

  // If pure patient FTS5/prefix search found 0 results, check tiny ReferringDoctor table (uses Sample_active_doctor_idx)
  if (canFallbackToDoctorSearch && Number(countRows?.[0]?.total || 0) === 0 && rawSearch.length >= 2) {
    const likeRaw = `%${escapeSqlLike(rawSearch)}%`;
    const matchedDocs = await withSqliteRetry(
      () =>
        client.$queryRawUnsafe<Array<{ id: string }>>(
          `SELECT "id" FROM "ReferringDoctor" WHERE "name" LIKE ? ESCAPE '\\' LIMIT 20;`,
          likeRaw
        ),
      'sample-list-doctor-fallback'
    );
    if (matchedDocs && matchedDocs.length > 0) {
      const docIds = matchedDocs.map((d) => String(d.id));
      const dPlace = docIds.map(() => '?').join(',');
      const docClauses = [...baseClauses, `s."doctorId" IN (${dPlace})`];
      const docParams = [...baseParams, ...docIds];
      whereSql = docClauses.join(' AND ');
      const [docCountRows, docIdRows] = await withSqliteRetry(
        () =>
          Promise.all([
            client.$queryRawUnsafe<Array<{ total: number | bigint }>>(
              `SELECT COUNT(*) AS total FROM "Sample" s WHERE ${whereSql};`,
              ...docParams
            ),
            client.$queryRawUnsafe<Array<{ id: string }>>(
              `SELECT s."id" FROM "Sample" s
               WHERE ${whereSql}
               ORDER BY s."createdAt" DESC, s."id" DESC
               LIMIT ? OFFSET ?;`,
              ...docParams,
              limit,
              offset
            ),
          ]),
        'sample-list-doctor-query'
      );
      countRows = docCountRows;
      idRows = docIdRows;
    }
  }

  if (!hasFreshStats && queueStatsRows && queueStatsRows[0]) {
    const q = queueStatsRows[0];
    _queueStatsCache = {
      dbUrl: currentDbUrl,
      dayKey: todayKey,
      expiresAt: Date.now() + 60000,
      todayCount: Number(q.todayCount || 0),
      pendingCount: Number(q.pendingCount || 0),
      debtTotal: Number(q.debtTotal || 0),
      allActiveTotal: Number(q.allActiveTotal || 0),
    };
  }

  const resolvedStats = _queueStatsCache ?? {
    todayCount: Number(queueStatsRows?.[0]?.todayCount || 0),
    pendingCount: Number(queueStatsRows?.[0]?.pendingCount || 0),
    debtTotal: Number(queueStatsRows?.[0]?.debtTotal || 0),
    allActiveTotal: Number(queueStatsRows?.[0]?.allActiveTotal || 0),
  };

  const total = isUnfiltered
    ? resolvedStats.allActiveTotal
    : Number(countRows?.[0]?.total || 0);
  const stats = {
    todayCount: resolvedStats.todayCount,
    pendingCount: resolvedStats.pendingCount,
    debtTotal: resolvedStats.debtTotal,
  };

  const pageIds = (idRows || []).map((r) => String(r.id));
  if (pageIds.length === 0) {
    return {
      samples: [],
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      stats,
    };
  }

  const isLite = Boolean(filter.lite);
  const [rows, catalogLocks] = await Promise.all([
    withSqliteRetry(
      () =>
        client.sample.findMany({
          where: { id: { in: pageIds } },
          include: isLite
            ? {
                patient: true,
                doctor: true,
              }
            : {
                patient: true,
                doctor: true,
                tests: {
                  include: {
                    test: {
                      include: {
                        referenceRanges: { orderBy: { sortOrder: 'asc' } },
                      },
                    },
                  },
                },
              },
          orderBy: [{ createdAt: 'desc' }, { sampleNumber: 'desc' }],
        }),
      'sample-list-rows'
    ),
    isLite ? Promise.resolve(undefined) : loadCatalogLockSets(client),
  ]);

  const patIds = Array.from(new Set(rows.map((r) => r.patientId)));
  const visitMap = new Map<string, number>();
  if (!isLite && patIds.length > 0) {
    const pPlace = patIds.map(() => '?').join(',');
    const vRows = await withSqliteRetry(
      () =>
        client.$queryRawUnsafe<Array<{ patientId: string; cnt: number | bigint }>>(
          `SELECT "patientId" AS patientId, COUNT(*) AS cnt
           FROM "Sample"
           WHERE "isDeleted" = 0 AND "patientId" IN (${pPlace})
           GROUP BY "patientId";`,
          ...patIds
        ),
      'sample-list-visit-counts'
    );
    for (const vr of vRows || []) {
      visitMap.set(String(vr.patientId), Number(vr.cnt || 0));
    }
  }

  const formatted = rows.map((r) => formatSampleRow(r, isLite ? undefined : visitMap, catalogLocks));
  if (!isLite && filter.includeDeltaCheck !== false) {
    await enrichSamplesWithDeltaCheckSql(formatted);
  }

  return {
    samples: formatted,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    stats,
  };
}

export async function createSampleSql(input: Record<string, any>): Promise<any> {
  const rawTestIds: string[] = Array.isArray(input.testIds)
    ? Array.from(new Set(input.testIds.map(String).filter(Boolean)))
    : Array.isArray(input.tests)
      ? Array.from(
          new Set(
            input.tests
              .map((t: any) => (typeof t === 'string' ? t : t?.id || t?.testId || t?.code))
              .filter(Boolean)
              .map(String)
          )
        )
      : [];
  const rawPanelIds: string[] = Array.isArray(input.panelIds)
    ? Array.from(new Set(input.panelIds.map(String).filter(Boolean)))
    : [];
  if (rawTestIds.length === 0 && rawPanelIds.length === 0) {
    throw new Error('يجب اختيار فحص واحد على الأقل لإنشاء العينة');
  }

  const client = await ensureDbReady();
  const createdId = input.id ? String(input.id) : `smp-${crypto.randomUUID()}`;

  const result = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        // Resolve or create patient atomically inside the same transaction
        const patientIdCandidate = input.patient?.id || input.patientId;
        let patientRow = patientIdCandidate
          ? await tx.patient.findFirst({ where: { id: String(patientIdCandidate), isDeleted: false } })
          : null;

        if (!patientRow) {
          const pData = input.patient && typeof input.patient === 'object' ? input.patient : {};
          const pName = String(pData.name ?? input.patientName ?? input.name ?? '').trim();
          if (!pName) {
            throw new Error('بيانات المريض مطلوبة');
          }
          const rawPhone = pData.phone ?? input.patientPhone ?? input.phone;
          const phone = rawPhone ? String(rawPhone).trim() : null;
          const rawAge = pData.age ?? input.patientAge ?? input.age;
          const rawAgeMonths = pData.ageMonths ?? input.patientAgeMonths ?? input.ageMonths;
          const rawAgeDays = pData.ageDays ?? input.patientAgeDays ?? input.ageDays;
          const rawBirthDate = pData.birthDate ?? input.patientBirthDate ?? input.birthDate;
          const rawBirthDateEstimated =
            pData.birthDateEstimated ?? input.patientBirthDateEstimated ?? input.birthDateEstimated;
          const rawGender = pData.gender ?? input.patientGender ?? input.gender;
          const birthMs = toEpochMs(rawBirthDate);
          const normName = normalizeArabic(pName);
          const normPhone = normalizePhone(phone);
          const parsedAge =
            rawAge != null && rawAge !== '' && Number.isFinite(Number(rawAge))
              ? Math.trunc(Number(rawAge))
              : null;
          const normalizeGenderKey = (g: unknown): string => {
            const s = String(g || '').trim().toLowerCase();
            if (s === 'female' || s === 'f' || s === 'أنثى' || s === 'انثى') return 'F';
            if (s === 'male' || s === 'm' || s === 'ذكر') return 'M';
            return '';
          };
          const incomingGenderKey = normalizeGenderKey(rawGender);

          // Prevent duplicate Patient records: reuse an existing active patient matching name + (phone or gender/age)
          if (normName && !input.forceNewPatient) {
            const existingCandidates = await tx.patient.findMany({
              where: { isDeleted: false, normalizedName: normName },
              orderBy: { createdAt: 'desc' },
              take: 10,
            });
            const matchedExisting = existingCandidates.find((cand) => {
              const candPhone = normalizePhone(cand.normalizedPhone || cand.phone);
              if (normPhone && candPhone) {
                return normPhone === candPhone;
              }
              const candGenderKey = normalizeGenderKey(cand.gender);
              const genderConflict = Boolean(incomingGenderKey && candGenderKey && incomingGenderKey !== candGenderKey);
              if (genderConflict) return false;
              const ageConflict =
                parsedAge !== null &&
                cand.age !== null &&
                cand.age !== undefined &&
                Math.abs(Number(cand.age) - parsedAge) > 2;
              return !ageConflict;
            });

            if (matchedExisting) {
              const patchData: Record<string, any> = {};
              if (phone && !matchedExisting.phone) {
                patchData.phone = phone;
                patchData.normalizedPhone = normPhone;
              }
              if (parsedAge !== null && (matchedExisting.age === null || matchedExisting.age === undefined)) {
                patchData.age = parsedAge;
              }
              if (birthMs != null && !matchedExisting.birthDate) {
                patchData.birthDate = new Date(birthMs);
                patchData.birthDateEstimated = Boolean(rawBirthDateEstimated);
              }
              if (input.doctorId && !matchedExisting.referringDoctorId) {
                patchData.referringDoctorId = input.doctorId;
              }
              if (input.referringDoctorName && !matchedExisting.referringDoctorName) {
                patchData.referringDoctorName = input.referringDoctorName;
              }
              if (input.companyName && !matchedExisting.companyName) {
                patchData.companyName = input.companyName;
              }
              patientRow =
                Object.keys(patchData).length > 0
                  ? await tx.patient.update({ where: { id: matchedExisting.id }, data: patchData })
                  : matchedExisting;
            }
          }

          if (!patientRow) {
            patientRow = await tx.patient.create({
              data: {
                id: pData.id ? String(pData.id) : `pat-${crypto.randomUUID()}`,
                name: pName,
                normalizedName: normName,
                phone,
                normalizedPhone: normPhone,
                age: parsedAge,
                ageMonths:
                  rawAgeMonths != null && rawAgeMonths !== '' && Number.isFinite(Number(rawAgeMonths))
                    ? Math.trunc(Number(rawAgeMonths))
                    : null,
                ageDays:
                  rawAgeDays != null && rawAgeDays !== '' && Number.isFinite(Number(rawAgeDays))
                    ? Math.trunc(Number(rawAgeDays))
                    : null,
                birthDate: birthMs != null ? new Date(birthMs) : null,
                birthDateEstimated: Boolean(rawBirthDateEstimated),
                gender: rawGender ? String(rawGender) : 'ذكر',
                referringDoctorId: input.doctorId || pData.referringDoctorId || null,
                referringDoctorName: input.referringDoctorName ?? pData.referringDoctorName ?? null,
                companyName: input.companyName ?? pData.companyName ?? null,
                address: pData.address ?? input.patientAddress ?? input.address ?? null,
                notes: pData.notes ?? input.patientNotes ?? null,
                isDeleted: false,
              },
            });
          }
        }

        // Expand any selected panels into canonical testIds + panel pricing
        const expandedTestIds = new Set<string>(rawTestIds);
        let panelsPriceOverride = 0;
        const panelCoveredTestIds = new Set<string>();
        if (rawPanelIds.length > 0) {
          const panels = await tx.testPanel.findMany({
            where: { id: { in: rawPanelIds } },
            include: { items: true },
          });
          for (const pnl of panels) {
            panelsPriceOverride += Number(pnl.price || 0);
            for (const pi of pnl.items) {
              expandedTestIds.add(pi.testId);
              panelCoveredTestIds.add(pi.testId);
            }
          }
        }

        const orderedTestIds = Array.from(expandedTestIds);
        const catalogTests = await tx.testCatalog.findMany({
          where: { id: { in: orderedTestIds } },
          include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } },
        });
        if (catalogTests.length === 0) {
          throw new Error('لم يتم العثور على الفحوصات المختارة في الكتالوج');
        }

        // 3-minute duplicate order guard unless explicitly bypassed
        if (!input.allowDuplicate) {
          const threeMinAgo = new Date(Date.now() - 180_000);
          const recentSamples = await tx.sample.findMany({
            where: {
              patientId: patientRow.id,
              isDeleted: false,
              createdAt: { gte: threeMinAgo },
            },
            include: { tests: { select: { testId: true } } },
            take: 5,
          });
          const incomingSorted = [...orderedTestIds].sort().join(',');
          const dup = recentSamples.find(
            (rs) => [...rs.tests.map((t) => t.testId)].sort().join(',') === incomingSorted
          );
          if (dup) {
            const dupErr: any = new Error(
              `تم تسجيل نفس التحاليل لهذا المريض قبل قليل (عينة #${dup.sampleNumber})! لتأكيد التكرار يرجى تفعيل خيار تجاوز التكرار.`
            );
            dupErr.code = 'DUPLICATE_SAMPLE';
            dupErr.existingSampleNumber = dup.sampleNumber;
            throw dupErr;
          }
        }

        const testMap = new Map(catalogTests.map((t) => [t.id, t]));
        let rawCatalogSum = 0;
        for (const tid of orderedTestIds) {
          const cat = testMap.get(tid);
          if (!cat) continue;
          if (!panelCoveredTestIds.has(tid)) {
            rawCatalogSum += Number(cat.price || 0);
          }
        }
        const computedPriceTotal =
          input.priceTotal !== undefined && Number.isFinite(Number(input.priceTotal))
            ? Number(input.priceTotal)
            : panelsPriceOverride + rawCatalogSum;

        let doctorRow: any = null;
        if (input.doctorId) {
          doctorRow = await tx.referringDoctor.findUnique({ where: { id: String(input.doctorId) } });
        }

        const fin = computeSampleFinancials({
          priceTotal: computedPriceTotal,
          discount: input.discount,
          discountPercent: input.discountPercent,
          paidAmount: input.paidAmount,
          commissionPercent: doctorRow?.commissionPercent || 0,
        });

        const maxNumRows = await tx.$queryRawUnsafe<Array<{ maxN: number | bigint | null }>>(
          'SELECT COALESCE(MAX("sampleNumber"), 1000) AS maxN FROM "Sample";'
        );
        const sampleNumber = Math.max(1000, Number(maxNumRows?.[0]?.maxN || 1000)) + 1;

        const now = new Date();
        const paymentMethod = String(input.paymentMethod || 'نقداً');
        const createdSample = await tx.sample.create({
          data: {
            id: createdId,
            sampleNumber,
            patientId: patientRow.id,
            doctorId: doctorRow ? doctorRow.id : null,
            referringDoctorName: input.referringDoctorName ?? doctorRow?.name ?? null,
            companyName: input.companyName ?? null,
            doctorCommission: fin.doctorCommission,
            status: 'RECEIVED',
            isUrgent: Boolean(input.isUrgent),
            priceTotal: fin.priceTotal,
            discount: fin.discount,
            discountPercent: fin.discountPercent,
            paidAmount: fin.paidAmount,
            remainingAmount: fin.remainingAmount,
            paymentStatus: fin.paymentStatus,
            paymentMethod,
            notes: input.notes ?? null,
            createdById: String(input.createdById || 'single_operator'),
            collectionTime: now,
            createdAt: now,
            isDeleted: false,
          },
        });

        const recipeCostMap = await computeTestRecipeCostMapInTx(tx, orderedTestIds);
        const createdSampleTests: any[] = [];
        for (const tid of orderedTestIds) {
          const cat = testMap.get(tid);
          if (!cat) continue;
          const resolvedRange = resolveReferenceRange(
            cat,
            patientRow.gender,
            patientRow.age,
            patientRow.birthDate,
            now
          );
          const stId = `st-${crypto.randomUUID()}`;
          const recipeCost = recipeCostMap.get(cat.id);
          const effectiveCost =
            recipeCost !== undefined && recipeCost > 0 ? recipeCost : Number(cat.costEstimate || 0);
          const createdSt = await tx.sampleTest.create({
            data: {
              id: stId,
              sampleId: createdSample.id,
              testId: cat.id,
              status: 'PENDING',
              isCalculated: cat.sampleType === 'محسوب' && Number(cat.price || 0) === 0,
              priceAtTime: Number(cat.price || 0),
              costAtTime: effectiveCost,
              refRangeLow: resolvedRange.low ?? cat.refRangeLow ?? null,
              refRangeHigh: resolvedRange.high ?? cat.refRangeHigh ?? null,
              refRangeText: resolvedRange.text ?? cat.refRangeText ?? null,
              unit: cat.unit ?? null,
            },
          });
          createdSampleTests.push({ ...createdSt, test: cat });
        }

        // Reagents are deducted upon result completion/verification (idempotent per SampleTest)
        const reagentAlerts: ReagentDeductionAlert[] = [];

        if (fin.paidAmount > 0) {
          const voucherNumber = await allocateNextVoucherInTx(tx);
          await tx.financialTransaction.create({
            data: {
              voucherNumber,
              type: 'INCOME_SAMPLE',
              category: 'فحوصات مخبرية',
              amount: fin.paidAmount,
              paymentMethod,
              patientId: patientRow.id,
              sampleId: createdSample.id,
              doctorId: doctorRow ? doctorRow.id : null,
              createdById: String(input.createdById || 'single_operator'),
              description: `إيراد فحوصات عينة #${sampleNumber} - ${patientRow.name}`,
              notes: `سند قبض #${voucherNumber}`,
              createdAt: now,
            },
          });
        }

        if (fin.remainingAmount > 0) {
          let debtor = await tx.debtor.findUnique({ where: { patientId: patientRow.id } });
          if (!debtor) {
            debtor = await tx.debtor.create({
              data: {
                id: `debtor-pat-${patientRow.id}`,
                name: patientRow.name,
                phone: patientRow.phone ?? null,
                type: 'PATIENT',
                patientId: patientRow.id,
              },
            });
          }
          await tx.debtRecord.create({
            data: {
              debtorId: debtor.id,
              sampleId: createdSample.id,
              type: 'DEBT',
              amount: fin.remainingAmount,
              paymentMethod,
              notes: `رصيد متبقي من عينة #${sampleNumber}`,
              createdAt: now,
            },
          });
        }

        const isDebtMethod = ['debt', 'آجل'].includes(paymentMethod.trim().toLowerCase());
        const isElecMethod = isElectronicPaymentMethod(paymentMethod);
        await incrementDailyFinancialSummaryInTx(tx, {
          day: toLocalDayString(now),
          revenue: fin.paidAmount,
          cashTotal: fin.paidAmount > 0 && !isDebtMethod && !isElecMethod ? fin.paidAmount : 0,
          electronicTotal: fin.paidAmount > 0 && isElecMethod ? fin.paidAmount : 0,
          sampleCount: 1,
        });

        // Fold audit log write into the SAME SQLite transaction (1 fsync instead of 2 under synchronous=FULL)
        await recordAuditLogInTx(tx, {
          action: 'CREATE',
          entity: 'SAMPLE',
          entityId: createdSample.id,
          details: `تسجيل عينة جديدة #${createdSample.sampleNumber} للمريض ${patientRow?.name || ''}`,
        });

        // Assemble hydrated sample directly from already-loaded/created records (avoids redundant 5-table findUniqueOrThrow)
        const hydratedSample = {
          ...createdSample,
          patient: patientRow,
          doctor: doctorRow,
          tests: createdSampleTests,
        };

        return { hydratedSample, reagentAlerts };
      }, SQLITE_TX_OPTIONS),
    'sample-create'
  );

  invalidateSampleQueueStatsCache();

  const catalogLocks = await loadCatalogLockSets(client);
  const formatted = formatSampleRow(result.hydratedSample, undefined, catalogLocks);
  formatted.reagentAlerts = result.reagentAlerts;
  await enrichSamplesWithDeltaCheckSql([formatted]);
  return formatted;
}

export async function updateSampleSql(id: string, patch: Record<string, any>): Promise<any | null> {
  const client = await ensureDbReady();
  const touchedDays = new Set<string>();
  let paymentDeltaLog = 0;
  let oldPaidLog = 0;
  let newPaidLog = 0;
  let newRemainingLog = 0;

  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.sample.findFirst({
          where: { id: String(id), isDeleted: false },
          include: { patient: true, doctor: true },
        });
        if (!existing) return null;

        touchedDays.add(toLocalDayString(existing.createdAt));

        let doctorCommissionPct = existing.doctor?.commissionPercent || 0;
        let nextDoctorId = existing.doctorId;
        let nextDoctorName = existing.referringDoctorName;

        if (patch.doctorId !== undefined) {
          nextDoctorId = patch.doctorId || null;
          if (nextDoctorId) {
            const doc = await tx.referringDoctor.findUnique({ where: { id: nextDoctorId } });
            doctorCommissionPct = doc?.commissionPercent || 0;
            nextDoctorName = patch.referringDoctorName ?? doc?.name ?? null;
          } else {
            doctorCommissionPct = 0;
            nextDoctorName = patch.referringDoctorName ?? null;
          }
        } else if (patch.referringDoctorName !== undefined) {
          nextDoctorName = patch.referringDoctorName;
        }

        const nextPriceTotal =
          patch.priceTotal !== undefined ? Number(patch.priceTotal) : existing.priceTotal;
        const fin = computeSampleFinancials({
          priceTotal: nextPriceTotal,
          discount: patch.discount !== undefined ? Number(patch.discount) : existing.discount,
          discountPercent:
            patch.discountPercent !== undefined
              ? Number(patch.discountPercent)
              : existing.discountPercent,
          paidAmount:
            patch.paidAmount !== undefined ? Number(patch.paidAmount) : existing.paidAmount,
          commissionPercent: doctorCommissionPct,
        });

        const oldPaid = Number(existing.paidAmount || 0);
        const oldRemaining = Number(existing.remainingAmount || 0);
        const paymentDelta = fin.paidAmount - oldPaid;
        const remainingDelta = fin.remainingAmount - oldRemaining;
        paymentDeltaLog = paymentDelta;
        oldPaidLog = oldPaid;
        newPaidLog = fin.paidAmount;
        newRemainingLog = fin.remainingAmount;
        const now = new Date();
        const paymentMethod = String(patch.paymentMethod ?? existing.paymentMethod ?? 'نقداً');
        const nextStatus = patch.status !== undefined ? String(patch.status) : existing.status;

        const saved = await tx.sample.update({
          where: { id: existing.id },
          data: {
            doctorId: nextDoctorId,
            referringDoctorName: nextDoctorName,
            companyName:
              patch.companyName !== undefined ? (patch.companyName ?? null) : existing.companyName,
            status: nextStatus,
            deliveredAt:
              nextStatus === 'DELIVERED'
                ? existing.deliveredAt ?? now
                : patch.deliveredAt !== undefined
                ? (patch.deliveredAt ? new Date(patch.deliveredAt) : null)
                : existing.deliveredAt,
            isUrgent: patch.isUrgent !== undefined ? Boolean(patch.isUrgent) : existing.isUrgent,
            notes: patch.notes !== undefined ? (patch.notes ?? null) : existing.notes,
            priceTotal: fin.priceTotal,
            discount: fin.discount,
            discountPercent: fin.discountPercent,
            paidAmount: fin.paidAmount,
            remainingAmount: fin.remainingAmount,
            paymentStatus: fin.paymentStatus,
            paymentMethod,
            doctorCommission: fin.doctorCommission,
          },
          include: {
            patient: true,
            doctor: true,
            tests: {
              include: { test: { include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } } } },
            },
          },
        });

        if (paymentDelta > 0) {
          const voucherNumber = await allocateNextVoucherInTx(tx);
          touchedDays.add(toLocalDayString(now));
          await tx.financialTransaction.create({
            data: {
              voucherNumber,
              type: oldPaid > 0 ? 'DEBT_PAYMENT' : 'INCOME_SAMPLE',
              category: oldPaid > 0 ? 'سداد دين' : 'فحوصات مخبرية',
              amount: paymentDelta,
              paymentMethod,
              patientId: existing.patientId,
              sampleId: existing.id,
              doctorId: nextDoctorId,
              description: `تسديد دفعة للعينة #${existing.sampleNumber}`,
              notes: `سند قبض #${voucherNumber}`,
              createdAt: now,
            },
          });

          const debtor = await tx.debtor.findUnique({ where: { patientId: existing.patientId } });
          if (debtor) {
            await tx.debtRecord.create({
              data: {
                debtorId: debtor.id,
                sampleId: existing.id,
                type: 'PAYMENT',
                amount: paymentDelta,
                paymentMethod,
                voucherNumber,
                notes: `دفعة على العينة #${existing.sampleNumber}`,
                createdAt: now,
              },
            });
          }
        } else if (paymentDelta < 0) {
          touchedDays.add(toLocalDayString(now));
          const revenueTxs = await tx.financialTransaction.findMany({
            where: {
              sampleId: existing.id,
              type: { in: ['INCOME_SAMPLE', 'DEBT_PAYMENT', 'INCOME', 'PAYMENT'] },
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          });

          let toReduce = Math.abs(paymentDelta);
          for (const ft of revenueTxs) {
            if (toReduce <= 0) break;
            touchedDays.add(toLocalDayString(ft.createdAt));
            const ftAmount = Math.max(0, Number(ft.amount || 0));
            if (ftAmount <= toReduce) {
              await tx.financialTransaction.delete({ where: { id: ft.id } });
              toReduce -= ftAmount;
            } else {
              await tx.financialTransaction.update({
                where: { id: ft.id },
                data: { amount: ftAmount - toReduce },
              });
              toReduce = 0;
            }
          }
        }

        if (remainingDelta > 0) {
          let debtor = await tx.debtor.findUnique({ where: { patientId: existing.patientId } });
          if (!debtor && existing.patient) {
            debtor = await tx.debtor.create({
              data: {
                id: `debtor-pat-${existing.patientId}`,
                name: existing.patient.name,
                phone: existing.patient.phone ?? null,
                type: 'PATIENT',
                patientId: existing.patientId,
              },
            });
          }
          if (debtor) {
            await tx.debtRecord.create({
              data: {
                debtorId: debtor.id,
                sampleId: existing.id,
                type: 'DEBT',
                amount: remainingDelta,
                paymentMethod,
                notes: `رصيد متبقي بعد تعديل الدفع للعينة #${existing.sampleNumber}`,
                createdAt: now,
              },
            });
          }
        }

        return saved;
      }, SQLITE_TX_OPTIONS),
    'sample-update'
  );

  if (!updated) return null;

  invalidateSampleQueueStatsCache();
  await recomputeDailyFinancialSummaries(client, Array.from(touchedDays));
  await recordAuditLogSql({
    action: paymentDeltaLog !== 0 ? 'PAYMENT' : patch.status !== undefined ? 'STATUS_CHANGE' : 'UPDATE',
    entity: 'SAMPLE',
    entityId: updated.id,
    details:
      paymentDeltaLog > 0
        ? `استلام دفعة ${paymentDeltaLog} للعينة #${updated.sampleNumber}`
        : paymentDeltaLog < 0
        ? `تعديل المبلغ المستلم للعينة #${updated.sampleNumber} من ${oldPaidLog} إلى ${newPaidLog} (المتبقي: ${newRemainingLog})`
        : `تحديث بيانات/حالة العينة #${updated.sampleNumber}`,
  });

  const catalogLocks = await loadCatalogLockSets(client);
  const formatted = formatSampleRow(updated, undefined, catalogLocks);
  await enrichSamplesWithDeltaCheckSql([formatted]);
  return formatted;
}

export async function deleteSampleSql(id: string): Promise<boolean> {
  const client = await ensureDbReady();
  let deletedDay = '';
  let sampleNumber = 0;

  const removed = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.sample.findFirst({
          where: { id: String(id), isDeleted: false },
          include: { tests: { select: { id: true } } },
        });
        if (!existing) return false;
        deletedDay = toLocalDayString(existing.createdAt);
        sampleNumber = existing.sampleNumber;
        const stIds = (existing.tests || []).map((t) => t.id);
        if (stIds.length > 0) {
          await refundReagentsForSampleTestsInTx(
            tx,
            { sampleId: existing.id, sampleNumber: existing.sampleNumber },
            stIds,
            'استرجاع تلقائي عند حذف العينة'
          );
        }
        await tx.sample.update({
          where: { id: existing.id },
          data: { isDeleted: true, deletedAt: new Date() },
        });
        return true;
      }, SQLITE_TX_OPTIONS),
    'sample-soft-delete'
  );

  if (!removed) return false;

  invalidateSampleQueueStatsCache();
  if (deletedDay) {
    await recomputeDailyFinancialSummaries(client, [deletedDay]);
  }
  await recordAuditLogSql({
    action: 'DELETE',
    entity: 'SAMPLE',
    entityId: String(id),
    details: `حذف العينة #${sampleNumber}`,
  });

  return true;
}

export async function addSampleTestsSql(
  sampleId: string,
  params: {
    testIds: string[];
    discountPercent?: number;
    extraDiscount?: number;
    priceOverrides?: Record<string, number>;
    paymentMode?: 'CASH' | 'DEBT';
    rejectAllDuplicates?: boolean;
    includeDeltaCheck?: boolean;
  }
): Promise<any | null> {
  const incomingIds = Array.from(new Set((params.testIds || []).map(String).filter(Boolean)));
  if (incomingIds.length === 0) return lookupSampleByIdOrNumber(sampleId);
  const priceOverrides =
    params.priceOverrides && typeof params.priceOverrides === 'object' ? params.priceOverrides : {};

  const client = await ensureDbReady();
  const rawLookup = String(sampleId || '').trim();
  const numericLookup = /^\d+$/.test(rawLookup) ? Math.trunc(Number(rawLookup)) : null;
  const now = new Date();

  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const sample = await tx.sample.findFirst({
          where: {
            isDeleted: false,
            OR: [
              { id: rawLookup },
              ...(numericLookup !== null ? [{ sampleNumber: numericLookup }] : []),
            ],
          },
          include: {
            patient: true,
            doctor: true,
            tests: { include: { test: true } },
          },
        });
        if (!sample) return null;

        const existingTestIds = new Set(sample.tests.map((t) => t.testId));
        const toAddIds = incomingIds.filter((tid) => !existingTestIds.has(tid));

        if (toAddIds.length === 0 && params.rejectAllDuplicates) {
          const duplicateTestNames = sample.tests
            .filter((st) => incomingIds.includes(st.testId))
            .map((st) => st.test?.name || 'فحص')
            .join('، ');
          const dupErr: any = new Error(
            `⚠️ تنبيه: الفحص (${duplicateTestNames}) تم اختياره مسبقاً لهذا المريض في نفس الزيارة!`
          );
          dupErr.code = 'DUPLICATE_TEST';
          dupErr.duplicateTestNames = duplicateTestNames;
          throw dupErr;
        }

        const prevNetTotal = Math.max(0, Number(sample.priceTotal || 0) - Number(sample.discount || 0));

        if (toAddIds.length > 0) {
          const catalogTests = await tx.testCatalog.findMany({
            where: { id: { in: toAddIds } },
            include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } },
          });

          let addedPrice = 0;
          const recipeCostMap = await computeTestRecipeCostMapInTx(tx, toAddIds);

          for (const cat of catalogTests) {
            const stId = `st-${crypto.randomUUID()}`;
            const range = resolveReferenceRange(
              cat,
              sample.patient.gender,
              sample.patient.age,
              sample.patient.birthDate,
              sample.createdAt
            );
            const effectivePrice =
              priceOverrides[cat.id] !== undefined && Number.isFinite(Number(priceOverrides[cat.id]))
                ? Math.max(0, Number(priceOverrides[cat.id]))
                : Number(cat.price || 0);
            const recipeCost = recipeCostMap.get(cat.id);
            const effectiveCost =
              recipeCost !== undefined && recipeCost > 0 ? recipeCost : Number(cat.costEstimate || 0);
            await tx.sampleTest.create({
              data: {
                id: stId,
                sampleId: sample.id,
                testId: cat.id,
                status: 'PENDING',
                isCalculated: cat.sampleType === 'محسوب' && effectivePrice === 0,
                priceAtTime: effectivePrice,
                costAtTime: effectiveCost,
                refRangeLow: range.low ?? cat.refRangeLow ?? null,
                refRangeHigh: range.high ?? cat.refRangeHigh ?? null,
                refRangeText: range.text ?? cat.refRangeText ?? null,
                unit: cat.unit ?? null,
              },
            });
            addedPrice += effectivePrice;
          }

          const nextPriceTotal = Number(sample.priceTotal || 0) + addedPrice;
          const nextDiscount =
            Number(sample.discount || 0) + Number(params.extraDiscount || 0);
          const fin = computeSampleFinancials({
            priceTotal: nextPriceTotal,
            discount: nextDiscount,
            discountPercent: params.discountPercent ?? sample.discountPercent,
            paidAmount: sample.paidAmount,
            commissionPercent: sample.doctor?.commissionPercent || 0,
          });

          let finalPaidAmount = fin.paidAmount;
          let finalRemainingAmount = fin.remainingAmount;
          let finalPaymentStatus = fin.paymentStatus;
          let cashPayAmount = 0;
          let cashVoucherNumber: number | null = null;

          // Fold immediate CASH collection into the SAME SQLite transaction (1 fsync instead of 5-6)
          if (params.paymentMode === 'CASH') {
            const nextNetTotal = Math.max(0, fin.priceTotal - fin.discount);
            const addedNet = Math.max(0, nextNetTotal - prevNetTotal);
            if (addedNet > 0 && fin.remainingAmount > 0) {
              cashPayAmount = Math.min(addedNet, fin.remainingAmount);
              finalPaidAmount = Number(sample.paidAmount || 0) + cashPayAmount;
              finalRemainingAmount = Math.max(0, nextNetTotal - finalPaidAmount);
              finalPaymentStatus = finalRemainingAmount <= 0 ? 'PAID' : 'PARTIAL';
              cashVoucherNumber = await allocateNextVoucherInTx(tx);

              await tx.financialTransaction.create({
                data: {
                  voucherNumber: cashVoucherNumber,
                  type: 'DEBT_PAYMENT',
                  category: 'سداد دين',
                  amount: cashPayAmount,
                  paymentMethod: 'CASH',
                  patientId: sample.patientId,
                  sampleId: sample.id,
                  doctorId: sample.doctorId ?? null,
                  description: `تسديد متبقي عينة #${sample.sampleNumber} - ${sample.patient?.name || ''}`,
                  notes: `قبض فوري لإضافة فحوصات للعينة #${sample.sampleNumber}`,
                  createdAt: now,
                },
              });

              let debtor = await tx.debtor.findUnique({ where: { patientId: sample.patientId } });
              if (!debtor && sample.patient) {
                debtor = await tx.debtor.create({
                  data: {
                    id: `debtor-pat-${sample.patientId}`,
                    name: sample.patient.name,
                    phone: sample.patient.phone ?? null,
                    type: 'PATIENT',
                    patientId: sample.patientId,
                  },
                });
              }
              if (debtor) {
                await tx.debtRecord.create({
                  data: {
                    debtorId: debtor.id,
                    sampleId: sample.id,
                    type: 'PAYMENT',
                    amount: cashPayAmount,
                    paymentMethod: 'CASH',
                    voucherNumber: cashVoucherNumber,
                    notes: `قبض فوري لإضافة فحوصات للعينة #${sample.sampleNumber}`,
                    createdAt: now,
                  },
                });
              }

              await incrementDailyFinancialSummaryInTx(tx, {
                day: toLocalDayString(now),
                revenue: cashPayAmount,
                cashTotal: cashPayAmount,
                electronicTotal: 0,
                sampleCount: 0,
              });
            }
          }

          const reopenStatus = ['READY', 'DELIVERED', 'COMPLETED'].includes(sample.status)
            ? 'IN_PROGRESS'
            : sample.status;

          await tx.sample.update({
            where: { id: sample.id },
            data: {
              status: reopenStatus,
              priceTotal: fin.priceTotal,
              discount: fin.discount,
              discountPercent: fin.discountPercent,
              paidAmount: finalPaidAmount,
              remainingAmount: finalRemainingAmount,
              paymentStatus: finalPaymentStatus,
              doctorCommission: fin.doctorCommission,
            },
          });

          // Fold audit log write into the SAME SQLite transaction (single fsync)
          await recordAuditLogInTx(tx, {
            action: 'UPDATE',
            entity: 'SAMPLE',
            entityId: sample.id,
            details:
              cashPayAmount > 0 && cashVoucherNumber != null
                ? `إضافة فحوصات (${toAddIds.length}) للعينة #${sample.sampleNumber} + قبض ${cashPayAmount} (سند #${cashVoucherNumber})`
                : `إضافة فحوصات (${toAddIds.length}) للعينة #${sample.sampleNumber}`,
          });
        }

        return tx.sample.findUniqueOrThrow({
          where: { id: sample.id },
          include: {
            patient: true,
            doctor: true,
            tests: { include: { test: { include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } } } } },
          },
        });
      }, SQLITE_TX_OPTIONS),
    'sample-add-tests'
  );

  if (!updated) return null;
  invalidateSampleQueueStatsCache();

  const catalogLocks = await loadCatalogLockSets(client);
  const formatted = formatSampleRow(updated, undefined, catalogLocks);
  if (params.includeDeltaCheck !== false) {
    await enrichSamplesWithDeltaCheckSql([formatted]);
  }
  return formatted;
}

export async function removeSampleTestSql(sampleId: string, sampleTestId: string): Promise<any | null> {
  const client = await ensureDbReady();
  let sampleDay = '';

  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const sample = await tx.sample.findFirst({
          where: { id: String(sampleId), isDeleted: false },
          include: { doctor: true, tests: { include: { test: true } } },
        });
        if (!sample) return null;

        const target = sample.tests.find(
          (st) => st.id === sampleTestId || st.testId === sampleTestId
        );
        if (!target) return null;

        sampleDay = toLocalDayString(sample.createdAt);
        await refundReagentsForSampleTestsInTx(
          tx,
          { sampleId: sample.id, sampleNumber: sample.sampleNumber },
          [target.id],
          'استرجاع تلقائي عند حذف الفحص من العينة'
        );
        await tx.sampleTest.delete({ where: { id: target.id } });

        const remainingTests = sample.tests.filter((st) => st.id !== target.id);
        const removedPrice = Number(target.priceAtTime ?? target.test?.price ?? 0);
        const nextPriceTotal = Math.max(0, Number(sample.priceTotal || 0) - removedPrice);
        const fin = computeSampleFinancials({
          priceTotal: nextPriceTotal,
          discount: Math.min(nextPriceTotal, Number(sample.discount || 0)),
          discountPercent: sample.discountPercent,
          paidAmount: sample.paidAmount,
          commissionPercent: sample.doctor?.commissionPercent || 0,
        });

        const nextStatus =
          remainingTests.length > 0 && isOrderComplete(remainingTests, {}) && sample.status === 'IN_PROGRESS'
            ? 'READY'
            : sample.status;

        return tx.sample.update({
          where: { id: sample.id },
          data: {
            status: nextStatus,
            priceTotal: fin.priceTotal,
            discount: fin.discount,
            remainingAmount: fin.remainingAmount,
            paymentStatus: fin.paymentStatus,
            doctorCommission: fin.doctorCommission,
          },
          include: {
            patient: true,
            doctor: true,
            tests: { include: { test: { include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } } } } },
          },
        });
      }, SQLITE_TX_OPTIONS),
    'sample-remove-test'
  );

  if (!updated) return null;
  invalidateSampleQueueStatsCache();
  if (sampleDay) await recomputeDailyFinancialSummaries(client, [sampleDay]);
  await recordAuditLogSql({
    action: 'UPDATE',
    entity: 'SAMPLE',
    entityId: updated.id,
    details: `حذف فحص من العينة #${updated.sampleNumber}`,
  });

  const catalogLocks = await loadCatalogLockSets(client);
  const formatted = formatSampleRow(updated, undefined, catalogLocks);
  await enrichSamplesWithDeltaCheckSql([formatted]);
  return formatted;
}

export async function updateSampleTestIncludePreviousSql(
  sampleId: string,
  sampleTestId: string,
  includePrevious: boolean
): Promise<any | null> {
  const client = await ensureDbReady();
  const updated = await withSqliteRetry(
    async () => {
      const st = await client.sampleTest.findFirst({
        where: { id: String(sampleTestId), sampleId: String(sampleId) },
      });
      if (!st) return null;
      return client.sampleTest.update({
        where: { id: st.id },
        data: { includePrevious: Boolean(includePrevious) },
        include: { test: true },
      });
    },
    'sample-test-include-prev'
  );

  if (updated) {
    invalidateSampleQueueStatsCache();
  }
  if (!updated) return null;
  const catalogLocks = await loadCatalogLockSets(client);
  return formatSampleTestRow(updated, catalogLocks);
}

function evaluateAbnormalFlags(
  valStr: string,
  low: number | null,
  high: number | null,
  critLow: number | null,
  critHigh: number | null
): { isAbnormal: boolean; isCritical: boolean } {
  const clean = String(valStr || '').trim().replace(/^[<>≤≥]\s*/, '');
  const num = Number(clean);
  if (!clean || !Number.isFinite(num)) {
    return { isAbnormal: false, isCritical: false };
  }
  const isCritical =
    (critLow != null && num <= critLow) || (critHigh != null && num >= critHigh);
  const isAbnormal =
    isCritical || (low != null && num < low) || (high != null && num > high);
  return { isAbnormal, isCritical };
}

async function applyDerivedClinicalCalculations(
  tx: Prisma.TransactionClient,
  sample: any,
  now: Date
): Promise<void> {
  const rows = await tx.sampleTest.findMany({
    where: { sampleId: sample.id },
    include: { test: { include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } } } },
  });

  const findSlot = (slot: Parameters<typeof matchLipidSlot>[1]) =>
    rows.find((st) => matchLipidSlot(st, slot));
  const parseVal = (st: any): number | null => {
    const n = Number(String(st?.resultValue || '').trim());
    return st?.resultValue && Number.isFinite(n) ? n : null;
  };

  // 1. Lipid Panel auto-derived calculations
  const tcRow = findSlot('TC');
  const hdlRow = findSlot('HDL');
  const tgRow = findSlot('TG');
  const ldlRow = findSlot('LDL');
  const vldlRow = findSlot('VLDL');
  const nonHdlRow = findSlot('NON_HDL');
  const tcHdlRow = findSlot('TC_HDL_RATIO');
  const ldlHdlRow = findSlot('LDL_HDL_RATIO');

  const hasAnyLipidTarget = ldlRow || vldlRow || nonHdlRow || tcHdlRow || ldlHdlRow;
  if (hasAnyLipidTarget && (tcRow || hdlRow || tgRow)) {
    const unit = getLipidUnit(rows);
    const ldlOverrideVal =
      ldlRow && (ldlRow.isDirectOverride || (ldlRow.notes || '').includes('مباشر'))
        ? parseVal(ldlRow)
        : null;
    const panel = calculateLipidPanel(
      parseVal(tcRow),
      parseVal(hdlRow),
      parseVal(tgRow),
      unit,
      ldlOverrideVal
    );

    const writeCalculated = async (
      targetRow: any,
      calc: { value: number | null; invalidReason?: string; isCalculated: boolean }
    ) => {
      if (!targetRow) return;
      if (calc.value !== null) {
        await tx.sampleTest.update({
          where: { id: targetRow.id },
          data: {
            resultValue: String(calc.value),
            status: 'COMPLETED',
            isCalculated: calc.isCalculated,
            enteredAt: now,
          },
        });
      } else if (calc.invalidReason && calc.isCalculated) {
        await tx.sampleTest.update({
          where: { id: targetRow.id },
          data: {
            resultValue: calc.invalidReason,
            status: 'COMPLETED',
            isCalculated: true,
            isAbnormal: false,
            enteredAt: now,
          },
        });
      }
    };

    await Promise.all([
      ldlRow && !ldlRow.isDirectOverride ? writeCalculated(ldlRow, panel.ldl) : Promise.resolve(),
      writeCalculated(vldlRow, panel.vldl),
      writeCalculated(nonHdlRow, panel.nonHdl),
      writeCalculated(tcHdlRow, panel.tcHdlRatio),
      writeCalculated(ldlHdlRow, panel.ldlHdlRatio),
    ]);
  }

  // 2. Indirect Bilirubin calculation (Total - Direct)
  const matchBili = (st: any, codes: string[], names: string[]) => {
    const code = String(st.test?.code || '').toUpperCase().trim();
    const name = String(st.test?.name || '').toLowerCase();
    return codes.includes(code) || names.some((n) => name.includes(n));
  };
  const tbilRow = rows.find((st) => matchBili(st, ['TBIL', 'T.BIL', 'BIL-T'], ['total bilirubin']));
  const dbilRow = rows.find((st) => matchBili(st, ['DBIL', 'D.BIL', 'BIL-D'], ['direct bilirubin']));
  const ibilRow = rows.find((st) =>
    matchBili(st, ['IBIL', 'I.BIL', 'BIL-I'], ['indirect bilirubin'])
  );

  const tbVal = parseVal(tbilRow);
  const dbVal = parseVal(dbilRow);
  if (ibilRow && tbVal !== null && dbVal !== null && !ibilRow.isDirectOverride) {
    const bili = calculateIndirectBilirubin(tbVal, dbVal);
    if (!bili.invalidReason && bili.value !== null) {
      await tx.sampleTest.update({
        where: { id: ibilRow.id },
        data: {
          resultValue: String(bili.value),
          status: 'COMPLETED',
          isCalculated: true,
          notes: ibilRow.notes,
          enteredAt: now,
        },
      });
    } else if (bili.invalidReason) {
      await tx.sampleTest.update({
        where: { id: ibilRow.id },
        data: {
          resultValue: bili.invalidReason || 'غير صالح (المباشر > الكلي)',
          status: 'PENDING',
          isCalculated: true,
          isAbnormal: true,
        },
      });
    }
  }

  // 3. HOMA-IR calculation: (FBS [mg/dL] * Fasting Insulin [uIU/mL]) / 405 (or / 22.5 for mmol/L)
  const homaRows = rows.filter((st) => isHomaIrTest(st));
  if (homaRows.length > 0) {
    const hasFbsInSample = rows.some((st) => isFastingGlucoseTest(st));
    const hasInsulinInSample = rows.some((st) => isFastingInsulinTest(st));
    const homaSummary = computeHomaIrFromTestEntries(rows);

    for (const homaRow of homaRows) {
      if (homaRow.isDirectOverride) continue;
      if (homaSummary.value !== null) {
        const resolved = homaRow.test
          ? resolveReferenceRange(homaRow.test as any, sample.patient || {})
          : { low: 0.5, high: 1.9 };
        const low = resolved.low ?? 0.5;
        const high = resolved.high ?? 1.9;
        const critLow = (homaRow.test as any)?.criticalLow ?? null;
        const critHigh = (homaRow.test as any)?.criticalHigh ?? null;
        const { isAbnormal, isCritical } = evaluateAbnormalFlags(
          homaSummary.formattedValue,
          low,
          high,
          critLow,
          critHigh
        );
        await tx.sampleTest.update({
          where: { id: homaRow.id },
          data: {
            resultValue: homaSummary.formattedValue,
            status: 'COMPLETED',
            isCalculated: true,
            isAbnormal,
            isCritical,
            interpretation: homaSummary.interpretation,
            enteredAt: now,
          },
        });
      } else if (hasFbsInSample && hasInsulinInSample && homaRow.isCalculated && homaRow.resultValue) {
        await tx.sampleTest.update({
          where: { id: homaRow.id },
          data: {
            resultValue: '',
            status: 'PENDING',
            isAbnormal: false,
            isCritical: false,
            interpretation: null,
          },
        });
      }
    }
  }
}

/**
 * Persists laboratory result entries, resolves demographic reference ranges, computes derived
 * Lipid/Bilirubin panels atomically, updates sample workflow status, and writes an audit record.
 */
function applyResultsToInMemorySample(
  smp: any,
  rawEntries: SaveSampleResultEntry[] | Record<string, SaveSampleResultEntry>,
  markReady?: boolean,
  notes?: string
): any {
  const list: SaveSampleResultEntry[] = Array.isArray(rawEntries)
    ? rawEntries
    : Object.entries(rawEntries).map(([k, v]) => ({ id: k, ...v }));
  for (const entry of list) {
    const target = (smp.tests || []).find(
      (t: any) =>
        t.id === entry.id ||
        t.id === entry.sampleTestId ||
        (entry.testId && t.testId === entry.testId)
    );
    if (!target) continue;
    if (entry.resultValue !== undefined) target.resultValue = entry.resultValue;
    if (entry.notes !== undefined) target.notes = entry.notes ?? undefined;
    if (entry.technicianNotes !== undefined) target.technicianNotes = entry.technicianNotes ?? undefined;
    if (entry.crystals !== undefined) target.crystals = entry.crystals;
    if (entry.interpretation !== undefined) target.interpretation = entry.interpretation ?? undefined;
    if (entry.isAbnormal !== undefined) target.isAbnormal = entry.isAbnormal;
    if (entry.isCritical !== undefined) target.isCritical = entry.isCritical;
    if (entry.includePrevious !== undefined) target.includePrevious = Boolean(entry.includePrevious);
    if (entry.status !== undefined) target.status = entry.status as any;
    else if (entry.resultValue && String(entry.resultValue).trim()) target.status = 'COMPLETED';
    if (entry.isDirectOverride !== undefined) target.isDirectOverride = Boolean(entry.isDirectOverride);
  }
  const homaSummary = computeHomaIrFromTestEntries(smp.tests || []);
  if (homaSummary.value !== null) {
    for (const st of smp.tests || []) {
      if (isHomaIrTest(st) && !st.isDirectOverride) {
        st.resultValue = homaSummary.formattedValue;
        st.status = 'COMPLETED';
        st.isCalculated = true;
        st.isAbnormal = homaSummary.value > 1.9 || homaSummary.value < 0.5;
        st.interpretation = homaSummary.interpretation;
      }
    }
  }
  if (notes !== undefined) smp.notes = notes ?? undefined;
  if (markReady) smp.status = 'READY';
  return smp;
}

export async function saveSampleResultsSql(
  sampleId: string,
  input: {
    tests?: SaveSampleResultEntry[] | Record<string, SaveSampleResultEntry>;
    results?: SaveSampleResultEntry[] | Record<string, SaveSampleResultEntry>;
    markReady?: boolean;
    enteredById?: string;
    notes?: string;
  }
): Promise<any | null> {
  const rawEntries = input.tests ?? input.results ?? [];
  const entries: SaveSampleResultEntry[] = Array.isArray(rawEntries)
    ? rawEntries
    : Object.entries(rawEntries).map(([key, val]) => ({ id: key, ...val }));

  const client = await ensureDbReady();
  const catalogLocks = await loadCatalogLockSets(client);
  const now = new Date();

  let resultReagentAlerts: ReagentDeductionAlert[] = [];

  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const sample = await tx.sample.findFirst({
          where: { id: String(sampleId), isDeleted: false },
          include: {
            patient: true,
            doctor: true,
            tests: {
              include: { test: { include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } } } },
            },
          },
        });
        if (!sample) return null;

        const completedForDeduction: Array<{
          sampleTestId: string;
          testId: string;
          code: string | null;
          isCalculated: boolean;
        }> = [];
        const clearedForRefund: string[] = [];

        for (const entry of entries) {
          const st = sample.tests.find(
            (row) =>
              row.id === entry.id ||
              row.id === entry.sampleTestId ||
              (entry.testId && row.testId === entry.testId)
          );
          if (!st) continue;

          const nextValue = entry.resultValue !== undefined ? entry.resultValue : st.resultValue;
          const hasValue = nextValue != null && String(nextValue).trim() !== '';

          const liveTest = st.test
            ? {
                ...st.test,
                categoryUserEdited: catalogLocks.editedCategoryIds.has(String(st.test.id)),
                isUserEdited: Boolean(
                  catalogLocks.editedRangeIds.has(String(st.test.id)) ||
                    (Array.isArray(st.test.referenceRanges) &&
                      st.test.referenceRanges.some((rr: any) => Boolean(rr?.isUserEdited)))
                ),
              }
            : st.test;

          const resolved = resolveReferenceRange(
            liveTest,
            sample.patient.gender,
            sample.patient.age,
            {
              birthDate: sample.patient.birthDate,
              targetDate: sample.createdAt,
              resultValue: nextValue ?? undefined,
            }
          );

          const liveHasCustomRangeOrText = Boolean(
            resolved.low != null ||
              resolved.high != null ||
              (resolved.text && String(resolved.text).trim() !== '') ||
              st.test?.refRangeLow != null ||
              st.test?.refRangeHigh != null ||
              st.test?.normalMaleLow != null ||
              st.test?.normalMaleHigh != null ||
              st.test?.normalFemaleLow != null ||
              st.test?.normalFemaleHigh != null ||
              (st.test?.refRangeText && String(st.test.refRangeText).trim() !== '') ||
              (Array.isArray(st.test?.referenceRanges) && st.test.referenceRanges.length > 0)
          );

          const low = liveHasCustomRangeOrText
            ? (resolved.low ?? st.test?.refRangeLow ?? null)
            : (st.refRangeLow ?? null);
          const high = liveHasCustomRangeOrText
            ? (resolved.high ?? st.test?.refRangeHigh ?? null)
            : (st.refRangeHigh ?? null);
          const resolvedRangeText = liveHasCustomRangeOrText
            ? (resolved.text ?? st.test?.refRangeText ?? null)
            : (st.refRangeText ?? null);

          const evalFlags = hasValue
            ? evaluateAbnormalFlags(
                String(nextValue),
                low,
                high,
                st.test?.criticalLow ?? null,
                st.test?.criticalHigh ?? null
              )
            : { isAbnormal: false, isCritical: false };

          const nextStatus =
            entry.status || (hasValue ? 'COMPLETED' : 'PENDING');

          if (hasValue && (nextStatus === 'COMPLETED' || nextStatus === 'VERIFIED')) {
            completedForDeduction.push({
              sampleTestId: st.id,
              testId: st.testId,
              code: st.test?.code ?? null,
              isCalculated: Boolean(st.isCalculated),
            });
          } else if (
            !hasValue &&
            nextStatus === 'PENDING' &&
            (st.status === 'COMPLETED' || st.status === 'VERIFIED')
          ) {
            clearedForRefund.push(st.id);
          }

          await tx.sampleTest.update({
            where: { id: st.id },
            data: {
              resultValue: nextValue ?? null,
              status: nextStatus,
              notes: entry.notes !== undefined ? (entry.notes ?? null) : st.notes,
              technicianNotes:
                entry.technicianNotes !== undefined
                  ? (entry.technicianNotes ?? null)
                  : st.technicianNotes,
              crystals: entry.crystals !== undefined ? (entry.crystals ?? null) : st.crystals,
              interpretation:
                entry.interpretation !== undefined
                  ? (entry.interpretation ?? null)
                  : st.interpretation,
              includePrevious:
                entry.includePrevious !== undefined
                  ? Boolean(entry.includePrevious)
                  : st.includePrevious,
              isDirectOverride:
                entry.isDirectOverride !== undefined
                  ? Boolean(entry.isDirectOverride)
                  : st.isDirectOverride,
              isAbnormal:
                entry.isAbnormal !== undefined ? Boolean(entry.isAbnormal) : evalFlags.isAbnormal,
              isCritical:
                entry.isCritical !== undefined ? Boolean(entry.isCritical) : evalFlags.isCritical,
              refRangeLow: low,
              refRangeHigh: high,
              refRangeText: resolvedRangeText,
              enteredById: input.enteredById ?? st.enteredById ?? 'single_operator',
              enteredAt: hasValue ? now : st.enteredAt,
            },
          });
        }

        await applyDerivedClinicalCalculations(tx, sample, now);

        if (clearedForRefund.length > 0) {
          await refundReagentsForSampleTestsInTx(
            tx,
            { sampleId: sample.id, sampleNumber: sample.sampleNumber },
            clearedForRefund,
            'استرجاع تلقائي عند مسح النتيجة'
          );
        }
        if (completedForDeduction.length > 0) {
          const recipeCosts = await computeTestRecipeCostMapInTx(
            tx,
            completedForDeduction.map((c) => c.testId)
          );
          for (const item of completedForDeduction) {
            const rc = recipeCosts.get(item.testId);
            if (rc !== undefined && rc > 0) {
              await tx.sampleTest.update({
                where: { id: item.sampleTestId },
                data: { costAtTime: rc },
              });
            }
          }
          resultReagentAlerts = await deductReagentsForCompletedTestsInTx(
            tx,
            { sampleId: sample.id, sampleNumber: sample.sampleNumber },
            completedForDeduction
          );
        }

        const refreshedTests = await tx.sampleTest.findMany({
          where: { sampleId: sample.id },
          include: { test: true },
        });

        const allDone =
          refreshedTests.length > 0 &&
          isOrderComplete(
            refreshedTests.filter((t) => isBlockingOrderTest(t)),
            {}
          );

        let nextSampleStatus = sample.status;
        if (input.markReady || allDone) {
          if (sample.status !== 'DELIVERED') nextSampleStatus = 'READY';
        } else if (refreshedTests.some((t) => t.status === 'COMPLETED')) {
          if (sample.status === 'RECEIVED') nextSampleStatus = 'IN_PROGRESS';
        }

        return tx.sample.update({
          where: { id: sample.id },
          data: {
            status: nextSampleStatus,
            notes: input.notes !== undefined ? (input.notes ?? null) : sample.notes,
          },
          include: {
            patient: true,
            doctor: true,
            tests: {
              include: { test: { include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } } } },
            },
          },
        });
      }, SQLITE_TX_OPTIONS),
    'sample-save-results'
  );

  if (!updated) {
    const g = globalThis as any;
    const memSamples: any[] = Array.isArray(g.__labStore?.samples) ? g.__labStore.samples : [];
    const memSample = memSamples.find(
      (s) => s && (String(s.id) === String(sampleId) || String(s.sampleNumber) === String(sampleId))
    );
    if (!memSample) return null;
    applyResultsToInMemorySample(memSample, rawEntries, input.markReady, input.notes);
    return memSample;
  }
  await recordAuditLogSql({
    action: 'UPDATE',
    entity: 'SAMPLE',
    entityId: updated.id,
    details: `حفظ نتائج تحاليل العينة #${updated.sampleNumber} (الحالة: ${updated.status})`,
  });
  invalidateSampleQueueStatsCache();

  const formatted = formatSampleRow(updated, undefined, catalogLocks);
  formatted.reagentAlerts = resultReagentAlerts;
  await enrichSamplesWithDeltaCheckSql([formatted]);
  return formatted;
}

export async function rejectSampleSql(
  sampleId: string,
  params: { reason: string; notes?: string; rejectedBy?: string }
): Promise<any | null> {
  const client = await ensureDbReady();
  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.sample.findFirst({
          where: { id: String(sampleId), isDeleted: false },
          include: { tests: { select: { id: true } } },
        });
        if (!existing) return null;

        const stIds = (existing.tests || []).map((t) => t.id);
        if (stIds.length > 0) {
          await refundReagentsForSampleTestsInTx(
            tx,
            { sampleId: existing.id, sampleNumber: existing.sampleNumber },
            stIds,
            'استرجاع تلقائي عند رفض العينة'
          );
        }

        return tx.sample.update({
          where: { id: existing.id },
          data: {
            status: 'REJECTED',
            rejectionReason: String(params.reason || '').trim(),
            rejectionNotes: params.notes ?? null,
            rejectedAt: new Date(),
            rejectedBy: params.rejectedBy || 'المختبر',
          },
          include: {
            patient: true,
            doctor: true,
            tests: { include: { test: true } },
          },
        });
      }, SQLITE_TX_OPTIONS),
    'sample-reject'
  );

  if (!updated) return null;
  invalidateSampleQueueStatsCache();
  await recordAuditLogSql({
    action: 'STATUS_CHANGE',
    entity: 'SAMPLE',
    entityId: updated.id,
    details: `رفض العينة #${updated.sampleNumber}: ${params.reason}`,
  });

  const catalogLocks = await loadCatalogLockSets(client);
  return formatSampleRow(updated, undefined, catalogLocks);
}

export async function addCriticalCallLogSql(
  sampleId: string,
  entry: {
    testName: string;
    resultValue: string;
    physicianName: string;
    physicianPhone?: string;
    callerName: string;
    readBackConfirmed: boolean;
    actionTaken?: string;
    notes?: string;
  }
): Promise<{ sample: any; log: any } | null> {
  const newLog = {
    id: `crit-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    sampleId,
    testName: String(entry.testName || ''),
    resultValue: String(entry.resultValue || ''),
    physicianName: String(entry.physicianName || ''),
    physicianPhone: entry.physicianPhone,
    callerName: String(entry.callerName || ''),
    calledAt: new Date().toISOString(),
    readBackConfirmed: Boolean(entry.readBackConfirmed),
    actionTaken: entry.actionTaken,
    notes: entry.notes,
  };

  const client = await ensureDbReady();
  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.sample.findFirst({
          where: { id: String(sampleId), isDeleted: false },
        });
        if (!existing) return null;
        const currentLogs = parseJsonSafe<any[]>(existing.criticalCallLogsJson, []);
        const nextLogs = [newLog, ...currentLogs];
        return tx.sample.update({
          where: { id: existing.id },
          data: { criticalCallLogsJson: JSON.stringify(nextLogs) },
          include: {
            patient: true,
            doctor: true,
            tests: { include: { test: true } },
          },
        });
      }, SQLITE_TX_OPTIONS),
    'sample-critical-call-log'
  );

  if (!updated) return null;
  await recordAuditLogSql({
    action: 'UPDATE',
    entity: 'SAMPLE',
    entityId: updated.id,
    details: `توثيق تبليغ قيمة حرجة (${newLog.testName}: ${newLog.resultValue}) للطبيب ${newLog.physicianName}`,
  });

  const catalogLocks = await loadCatalogLockSets(client);
  return { sample: formatSampleRow(updated, undefined, catalogLocks), log: newLog };
}
