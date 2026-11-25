import crypto from 'crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  calculateIndirectBilirubin,
  calculateLipidPanel,
  computeHomaIrFromTestEntries,
  isFastingGlucoseTest,
  isFastingInsulinTest,
  isHomaIrTest,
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
import { recordAuditLogSql } from './auditRepo';
import {
  clampLimit,
  clampPage,
  ensureDbReady,
  isSqlitePrimaryEnabled,
  parseJsonSafe,
  toIsoString,
} from './dbMode';
import { deductReagentsInTx } from './inventoryStaffRepo';
import {
  buildFtsMatchStringFromTokens,
  buildLocalDayRange,
  escapeSqlLike,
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

function formatSampleTestRow(st: any): any {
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
          cost: Number(st.test.costEstimate ?? 0),
          normalRange: st.test.refRangeText ?? null,
        }
      : undefined,
  };
}

function formatSampleRow(s: any, visitCountMap?: Map<string, number>): any {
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
    tests: Array.isArray(s.tests) ? s.tests.map(formatSampleTestRow) : [],
  };
}

/**
 * Generates the next sequential voucher number atomically using SystemKV and historical maxima.
 */
export async function allocateNextVoucherInTx(tx: Prisma.TransactionClient): Promise<number> {
  const [maxRows, kvRows] = await Promise.all([
    tx.$queryRawUnsafe<Array<{ maxV: number | bigint | null }>>(`
      SELECT MAX(v) AS maxV FROM (
        SELECT COALESCE(MAX("voucherNumber"), 0) AS v FROM "FinancialTransaction"
        UNION ALL
        SELECT COALESCE(MAX("voucherNumber"), 0) AS v FROM "DebtRecord"
        UNION ALL
        SELECT COALESCE(MAX("voucherNumber"), 0) AS v FROM "Expense"
      );
    `),
    tx.$queryRawUnsafe<Array<{ valueJson: string }>>(
      'SELECT "valueJson" FROM "SystemKV" WHERE "key" = ? LIMIT 1;',
      SYSTEM_KV_KEYS.COUNTER_LAST_VOUCHER_NUMBER
    ),
  ]);

  const dbMax = Number(maxRows?.[0]?.maxV || 0);
  const kvVal =
    Array.isArray(kvRows) && kvRows[0]?.valueJson
      ? parseJsonSafe<number>(kvRows[0].valueJson, 0)
      : 0;
  const nextVoucher = Math.max(1000, dbMax, Number(kvVal || 0)) + 1;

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
  const paidAmount = Math.max(0, Number(params.paidAmount ?? netTotal));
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

  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.computeNextSampleNumber();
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

  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.enrichSamplesWithDeltaCheck(samples as any) as unknown as T[];
  }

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
         WHERE COALESCE(s."isDeleted", 0) = 0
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
 * and safe synthetic in-memory fallback (used by print/image/WhatsApp pipelines and APIs).
 */
export async function lookupSampleByIdOrNumber(idOrNumber: string): Promise<any | null> {
  const raw = String(idOrNumber || '').trim();
  if (!raw) return null;

  // Prefer synthetic/legacy in-memory sample doubles when explicitly injected onto __labStore.samples (always [] in 64-bit SQLite runtime).
  const g = globalThis as any;
  const memSamples: any[] = Array.isArray(g.__labStore?.samples) ? g.__labStore.samples : [];
  if (memSamples.length > 0) {
    const memMatch = memSamples.find(
      (s) => s && (String(s.id) === raw || String(s.sampleNumber) === raw)
    );
    if (memMatch) return memMatch;
  }

  if (isSqlitePrimaryEnabled()) {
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
      const visitRows = await withSqliteRetry(
        () =>
          client.$queryRawUnsafe<Array<{ cnt: number | bigint }>>(
            'SELECT COUNT(*) AS cnt FROM "Sample" WHERE COALESCE("isDeleted", 0) = 0 AND "patientId" = ?;',
            row.patientId
          ),
        'sample-lookup-visit-count'
      );
      const visitMap = new Map<string, number>([[row.patientId, Number(visitRows?.[0]?.cnt || 0)]]);
      const formatted = formatSampleRow(row, visitMap);
      await enrichSamplesWithDeltaCheckSql([formatted]);
      return formatted;
    }
  }

  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const store = mod.getStore();
    return (
      (store.samples || []).find(
        (s: any) => String(s.id) === raw || String(s.sampleNumber) === raw
      ) || null
    );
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
}

/**
 * Paginated sample query executed directly inside SQLite with bounded limit (1..200)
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

  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const store = mod.getStore();
    const todayStr = toLocalDayString(new Date());
    const q = (filter.search || '').trim().toLowerCase();

    let all = [...(store.samples || [])];
    const todayCount = all.filter((s) => toLocalDayString(s.createdAt) === todayStr).length;
    const pendingCount = all.filter(
      (s) => !['COMPLETED', 'READY', 'DELIVERED', 'REJECTED'].includes(String(s.status || ''))
    ).length;
    const debtTotal = all.reduce((sum, s) => sum + Math.max(0, Number(s.remainingAmount || 0)), 0);

    if (filter.status && filter.status !== 'ALL') {
      all = all.filter((s) => s.status === filter.status);
    }
    if (filter.urgent) all = all.filter((s) => Boolean(s.isUrgent));
    if (filter.activePendingOnly) {
      all = all.filter(
        (s) => !['COMPLETED', 'READY', 'DELIVERED'].includes(String(s.status || ''))
      );
    }
    if (filter.debtOnly || filter.hasDebt) {
      all = all.filter((s) => Number(s.remainingAmount || 0) > 0);
    }
    if (filter.doctorId) all = all.filter((s) => s.doctorId === filter.doctorId);
    if (filter.patientId) all = all.filter((s) => s.patientId === filter.patientId);

    const dayRange = buildLocalDayRange(filter.dateFilter, filter.customDate);
    if (dayRange) {
      all = all.filter((s) => {
        const ms = Date.parse(s.createdAt);
        return ms >= dayRange.startMs && ms <= dayRange.endMs;
      });
    }

    if (q) {
      all = all.filter(
        (s) =>
          String(s.sampleNumber).includes(q.replace(/^#/, '')) ||
          (s.patient?.name || '').toLowerCase().includes(q) ||
          (s.patient?.phone || '').includes(q) ||
          (s.referringDoctorName || '').toLowerCase().includes(q)
      );
    }

    all.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    const total = all.length;
    const sliced = all.slice(offset, offset + limit);
    return {
      samples: filter.includeDeltaCheck === false ? sliced : mod.enrichSamplesWithDeltaCheck(sliced),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      stats: { todayCount, pendingCount, debtTotal },
    };
  }

  const client = await ensureDbReady();
  const clauses: string[] = ['s."isDeleted" = 0'];
  const params: any[] = [];

  if (filter.status && filter.status !== 'ALL') {
    clauses.push('s."status" = ?');
    params.push(String(filter.status));
  }
  if (filter.urgent) {
    clauses.push('COALESCE(s."isUrgent", 0) = 1');
  }
  if (filter.activePendingOnly) {
    clauses.push(`COALESCE(s."status", 'RECEIVED') NOT IN ('COMPLETED', 'READY', 'DELIVERED')`);
  }
  if (filter.debtOnly || filter.hasDebt) {
    clauses.push('COALESCE(s."remainingAmount", 0) > 0');
  }
  if (filter.doctorId) {
    clauses.push('s."doctorId" = ?');
    params.push(String(filter.doctorId));
  }
  if (filter.patientId) {
    clauses.push('s."patientId" = ?');
    params.push(String(filter.patientId));
  }

  const dayRange = buildLocalDayRange(filter.dateFilter, filter.customDate);
  if (dayRange) {
    clauses.push('s."createdAt" >= ? AND s."createdAt" <= ?');
    params.push(dayRange.startMs, dayRange.endMs);
  }

  const rawSearch = String(filter.search || '').trim();
  if (rawSearch) {
    const cleanNum = rawSearch.replace(/^#/, '');
    const normSearch = normalizeArabic(rawSearch);
    const digitsSearch = normalizePhone(rawSearch) || '';
    const tokens = normSearch.split(/\s+/).filter(Boolean);
    const ftsQuery = normSearch.length >= 3 ? buildFtsMatchStringFromTokens(tokens) : null;
    const likeRaw = `%${escapeSqlLike(rawSearch)}%`;

    let useFts = false;
    if (
      ftsQuery &&
      digitsSearch.length === 0 &&
      !/^\d+$/.test(cleanNum) &&
      !rawSearch.toLowerCase().startsWith('pat-') &&
      !rawSearch.toLowerCase().startsWith('smp-')
    ) {
      try {
        await client.$queryRawUnsafe('SELECT 1 FROM "patient_fts" LIMIT 1;');
        useFts = true;
      } catch {
        useFts = false;
      }
    }

    const searchParts: string[] = [];
    if (useFts && ftsQuery) {
      searchParts.push('p.rowid IN (SELECT rowid FROM "patient_fts" WHERE "patient_fts" MATCH ?)');
      params.push(ftsQuery);
      searchParts.push(
        's."id" LIKE ? ESCAPE \'\\\'',
        'COALESCE(s."referringDoctorName", \'\') LIKE ? ESCAPE \'\\\'',
        'COALESCE(s."companyName", \'\') LIKE ? ESCAPE \'\\\''
      );
      params.push(`${escapeSqlLike(rawSearch)}%`, likeRaw, likeRaw);
    } else {
      const likeNorm = `%${escapeSqlLike(normSearch || rawSearch)}%`;
      searchParts.push(
        'p."normalizedName" LIKE ? ESCAPE \'\\\'',
        'p."name" LIKE ? ESCAPE \'\\\'',
        's."id" LIKE ? ESCAPE \'\\\'',
        'COALESCE(s."referringDoctorName", \'\') LIKE ? ESCAPE \'\\\'',
        'COALESCE(s."companyName", \'\') LIKE ? ESCAPE \'\\\''
      );
      params.push(likeNorm, likeRaw, `${escapeSqlLike(rawSearch)}%`, likeRaw, likeRaw);
    }

    if (/^\d+$/.test(cleanNum)) {
      searchParts.push('s."sampleNumber" = ?');
      params.push(Math.trunc(Number(cleanNum)));
    }
    if (digitsSearch.length >= 2) {
      searchParts.push('p."normalizedPhone" LIKE ? ESCAPE \'\\\'');
      params.push(`%${escapeSqlLike(digitsSearch)}%`);
    }

    clauses.push(`(${searchParts.join(' OR ')})`);
  }

  const whereSql = clauses.join(' AND ');
  const todayBounds = buildLocalDayRange('today')!;
  const joinPatientSql = rawSearch ? 'JOIN "Patient" p ON p."id" = s."patientId"' : '';
  const isUnfiltered = clauses.length === 1;
  const currentDbUrl = process.env.DATABASE_URL || '';
  const todayKey = toLocalDayString(new Date());
  const nowMs = Date.now();
  const hasFreshStats =
    _queueStatsCache !== null &&
    _queueStatsCache.dbUrl === currentDbUrl &&
    _queueStatsCache.dayKey === todayKey &&
    nowMs < _queueStatsCache.expiresAt;

  const [countRows, idRows, queueStatsRows] = await withSqliteRetry(
    () =>
      Promise.all([
        isUnfiltered
          ? Promise.resolve<Array<{ total: number | bigint }>>([])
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
          : client.$queryRawUnsafe<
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
                 (SELECT COALESCE(SUM("remainingAmount"), 0) FROM "Sample" WHERE "isDeleted" = 0 AND "remainingAmount" > 0) AS debtTotal,
                 (SELECT COUNT(*) FROM "Sample" WHERE "isDeleted" = 0) AS allActiveTotal;`,
              todayBounds.startMs,
              todayBounds.endMs
            ),
      ]),
    'sample-list-paged'
  );

  if (!hasFreshStats && queueStatsRows && queueStatsRows[0]) {
    const q = queueStatsRows[0];
    _queueStatsCache = {
      dbUrl: currentDbUrl,
      dayKey: todayKey,
      expiresAt: Date.now() + 2500,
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

  const rows = await withSqliteRetry(
    () =>
      client.sample.findMany({
        where: { id: { in: pageIds } },
        include: {
          patient: true,
          doctor: true,
          tests: { include: { test: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { sampleNumber: 'desc' }],
      }),
    'sample-list-rows'
  );

  const patIds = Array.from(new Set(rows.map((r) => r.patientId)));
  const visitMap = new Map<string, number>();
  if (patIds.length > 0) {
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

  const formatted = rows.map((r) => formatSampleRow(r, visitMap));
  if (filter.includeDeltaCheck !== false) {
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
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.addSample(input);
  }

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

        const deductionItems: Array<{ sampleTestId: string; code: string | null }> = [];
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
          await tx.sampleTest.create({
            data: {
              id: stId,
              sampleId: createdSample.id,
              testId: cat.id,
              status: 'PENDING',
              isCalculated: cat.sampleType === 'محسوب' && Number(cat.price || 0) === 0,
              priceAtTime: Number(cat.price || 0),
              costAtTime: Number(cat.costEstimate || 0),
              refRangeLow: resolvedRange.low ?? cat.refRangeLow ?? null,
              refRangeHigh: resolvedRange.high ?? cat.refRangeHigh ?? null,
              refRangeText: resolvedRange.text ?? cat.refRangeText ?? null,
              unit: cat.unit ?? null,
            },
          });
          deductionItems.push({ sampleTestId: stId, code: cat.code ?? null });
        }

        const reagentAlerts = await deductReagentsInTx(tx, createdSample.id, deductionItems);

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

        const hydratedSample = await tx.sample.findUniqueOrThrow({
          where: { id: createdSample.id },
          include: {
            patient: true,
            doctor: true,
            tests: {
              include: {
                test: { include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } } },
              },
            },
          },
        });

        return { hydratedSample, reagentAlerts };
      }, SQLITE_TX_OPTIONS),
    'sample-create'
  );

  invalidateSampleQueueStatsCache();
  await recordAuditLogSql({
    action: 'CREATE',
    entity: 'SAMPLE',
    entityId: result.hydratedSample.id,
    details: `تسجيل عينة جديدة #${result.hydratedSample.sampleNumber} للمريض ${result.hydratedSample.patient?.name || ''}`,
  });

  const formatted = formatSampleRow(result.hydratedSample);
  formatted.reagentAlerts = result.reagentAlerts;
  await enrichSamplesWithDeltaCheckSql([formatted]);
  return formatted;
}

export async function updateSampleSql(id: string, patch: Record<string, any>): Promise<any | null> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.updateSample(id, patch);
  }

  const client = await ensureDbReady();
  const touchedDays = new Set<string>();
  let paymentDeltaLog = 0;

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

        const paymentDelta = fin.paidAmount - existing.paidAmount;
        paymentDeltaLog = paymentDelta;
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
              type: existing.paidAmount > 0 ? 'DEBT_PAYMENT' : 'INCOME_SAMPLE',
              category: existing.paidAmount > 0 ? 'سداد دين' : 'فحوصات مخبرية',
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
        }

        return saved;
      }, SQLITE_TX_OPTIONS),
    'sample-update'
  );

  if (!updated) return null;

  invalidateSampleQueueStatsCache();
  await recomputeDailyFinancialSummaries(client, Array.from(touchedDays));
  await recordAuditLogSql({
    action: paymentDeltaLog > 0 ? 'PAYMENT' : patch.status !== undefined ? 'STATUS_CHANGE' : 'UPDATE',
    entity: 'SAMPLE',
    entityId: updated.id,
    details:
      paymentDeltaLog > 0
        ? `استلام دفعة ${paymentDeltaLog} للعينة #${updated.sampleNumber}`
        : `تحديث بيانات/حالة العينة #${updated.sampleNumber}`,
  });

  const formatted = formatSampleRow(updated);
  await enrichSamplesWithDeltaCheckSql([formatted]);
  return formatted;
}

export async function deleteSampleSql(id: string): Promise<boolean> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.deleteSample(id);
  }

  const client = await ensureDbReady();
  let deletedDay = '';
  let sampleNumber = 0;

  const removed = await withSqliteRetry(
    async () => {
      const existing = await client.sample.findFirst({ where: { id: String(id), isDeleted: false } });
      if (!existing) return false;
      deletedDay = toLocalDayString(existing.createdAt);
      sampleNumber = existing.sampleNumber;
      await client.sample.update({
        where: { id: existing.id },
        data: { isDeleted: true, deletedAt: new Date() },
      });
      return true;
    },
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
  }
): Promise<any | null> {
  const incomingIds = Array.from(new Set((params.testIds || []).map(String).filter(Boolean)));
  if (incomingIds.length === 0) return lookupSampleByIdOrNumber(sampleId);
  const priceOverrides =
    params.priceOverrides && typeof params.priceOverrides === 'object' ? params.priceOverrides : {};

  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const store = mod.getStore();
    const smp = store.samples.find((s: any) => s.id === sampleId);
    if (!smp) return null;
    const existingSet = new Set((smp.tests || []).map((t: any) => t.testId));
    for (const tid of incomingIds) {
      if (existingSet.has(tid)) continue;
      const cat = store.tests.find((t: any) => t.id === tid);
      if (!cat) continue;
      const effPrice =
        priceOverrides[cat.id] !== undefined && Number.isFinite(Number(priceOverrides[cat.id]))
          ? Math.max(0, Number(priceOverrides[cat.id]))
          : Number(cat.price || 0);
      smp.tests.push({
        id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        sampleId: smp.id,
        testId: cat.id,
        test: cat,
        status: 'PENDING',
        priceAtTime: effPrice,
      });
      smp.priceTotal = Number(smp.priceTotal || 0) + effPrice;
    }
    smp.remainingAmount = Math.max(0, smp.priceTotal - (smp.discount || 0) - (smp.paidAmount || 0));
    mod.saveStoreToFile();
    return smp;
  }

  const client = await ensureDbReady();
  let sampleDay = '';

  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const sample = await tx.sample.findFirst({
          where: { id: String(sampleId), isDeleted: false },
          include: { patient: true, doctor: true, tests: true },
        });
        if (!sample) return null;

        sampleDay = toLocalDayString(sample.createdAt);
        const existingTestIds = new Set(sample.tests.map((t) => t.testId));
        const toAddIds = incomingIds.filter((tid) => !existingTestIds.has(tid));

        if (toAddIds.length > 0) {
          const catalogTests = await tx.testCatalog.findMany({
            where: { id: { in: toAddIds } },
            include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } },
          });

          let addedPrice = 0;
          const deductionItems: Array<{ sampleTestId: string; code: string | null }> = [];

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
            await tx.sampleTest.create({
              data: {
                id: stId,
                sampleId: sample.id,
                testId: cat.id,
                status: 'PENDING',
                isCalculated: cat.sampleType === 'محسوب' && effectivePrice === 0,
                priceAtTime: effectivePrice,
                costAtTime: Number(cat.costEstimate || 0),
                refRangeLow: range.low ?? cat.refRangeLow ?? null,
                refRangeHigh: range.high ?? cat.refRangeHigh ?? null,
                refRangeText: range.text ?? cat.refRangeText ?? null,
                unit: cat.unit ?? null,
              },
            });
            addedPrice += effectivePrice;
            deductionItems.push({ sampleTestId: stId, code: cat.code ?? null });
          }

          await deductReagentsInTx(tx, sample.id, deductionItems);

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
              remainingAmount: fin.remainingAmount,
              paymentStatus: fin.paymentStatus,
              doctorCommission: fin.doctorCommission,
            },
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
  if (sampleDay) await recomputeDailyFinancialSummaries(client, [sampleDay]);
  await recordAuditLogSql({
    action: 'UPDATE',
    entity: 'SAMPLE',
    entityId: updated.id,
    details: `إضافة فحوصات (${incomingIds.length}) للعينة #${updated.sampleNumber}`,
  });

  const formatted = formatSampleRow(updated);
  await enrichSamplesWithDeltaCheckSql([formatted]);
  return formatted;
}

export async function removeSampleTestSql(sampleId: string, sampleTestId: string): Promise<any | null> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const store = mod.getStore();
    const smp = store.samples.find((s: any) => s.id === sampleId);
    if (!smp) return null;
    const target = smp.tests.find((t: any) => t.id === sampleTestId || t.testId === sampleTestId);
    if (!target) return null;
    smp.tests = smp.tests.filter((t: any) => t.id !== target.id);
    smp.priceTotal = Math.max(0, Number(smp.priceTotal || 0) - Number(target.priceAtTime ?? target.test?.price ?? 0));
    smp.remainingAmount = Math.max(0, smp.priceTotal - (smp.discount || 0) - (smp.paidAmount || 0));
    mod.saveStoreToFile();
    return smp;
  }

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
  if (sampleDay) await recomputeDailyFinancialSummaries(client, [sampleDay]);
  await recordAuditLogSql({
    action: 'UPDATE',
    entity: 'SAMPLE',
    entityId: updated.id,
    details: `حذف فحص من العينة #${updated.sampleNumber}`,
  });

  const formatted = formatSampleRow(updated);
  await enrichSamplesWithDeltaCheckSql([formatted]);
  return formatted;
}

export async function updateSampleTestIncludePreviousSql(
  sampleId: string,
  sampleTestId: string,
  includePrevious: boolean
): Promise<any | null> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const store = mod.getStore();
    const smp = store.samples.find((s: any) => s.id === sampleId);
    const st = smp?.tests.find((t: any) => t.id === sampleTestId);
    if (!st) return null;
    st.includePrevious = Boolean(includePrevious);
    mod.saveStoreToFile();
    return st;
  }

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

  return updated ? formatSampleTestRow(updated) : null;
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
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const store = mod.getStore();
    const smp = store.samples.find((s: any) => s.id === sampleId);
    if (!smp) return null;
    applyResultsToInMemorySample(smp, input.tests ?? input.results ?? [], input.markReady, input.notes);
    mod.saveStoreToFile();
    return smp;
  }

  const rawEntries = input.tests ?? input.results ?? [];
  const entries: SaveSampleResultEntry[] = Array.isArray(rawEntries)
    ? rawEntries
    : Object.entries(rawEntries).map(([key, val]) => ({ id: key, ...val }));

  const client = await ensureDbReady();
  const now = new Date();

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

          const resolved = resolveReferenceRange(
            st.test,
            sample.patient.gender,
            sample.patient.age,
            {
              birthDate: sample.patient.birthDate,
              targetDate: sample.createdAt,
              resultValue: nextValue ?? undefined,
            }
          );

          const low = resolved.low ?? st.refRangeLow ?? st.test?.refRangeLow ?? null;
          const high = resolved.high ?? st.refRangeHigh ?? st.test?.refRangeHigh ?? null;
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
              refRangeText: resolved.text ?? st.refRangeText ?? st.test?.refRangeText ?? null,
              enteredById: input.enteredById ?? st.enteredById ?? 'single_operator',
              enteredAt: hasValue ? now : st.enteredAt,
            },
          });
        }

        await applyDerivedClinicalCalculations(tx, sample, now);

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

  const formatted = formatSampleRow(updated);
  await enrichSamplesWithDeltaCheckSql([formatted]);
  return formatted;
}

export async function rejectSampleSql(
  sampleId: string,
  params: { reason: string; notes?: string; rejectedBy?: string }
): Promise<any | null> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const store = mod.getStore();
    const smp = store.samples.find((s: any) => s.id === sampleId);
    if (!smp) return null;
    smp.status = 'REJECTED';
    smp.rejectionReason = params.reason;
    smp.rejectionNotes = params.notes ?? null;
    smp.rejectedAt = new Date().toISOString();
    smp.rejectedBy = params.rejectedBy || 'المختبر';
    mod.saveStoreToFile();
    return smp;
  }

  const client = await ensureDbReady();
  const updated = await withSqliteRetry(
    async () => {
      const existing = await client.sample.findFirst({
        where: { id: String(sampleId), isDeleted: false },
      });
      if (!existing) return null;

      return client.sample.update({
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
    },
    'sample-reject'
  );

  if (!updated) return null;
  await recordAuditLogSql({
    action: 'STATUS_CHANGE',
    entity: 'SAMPLE',
    entityId: updated.id,
    details: `رفض العينة #${updated.sampleNumber}: ${params.reason}`,
  });

  return formatSampleRow(updated);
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

  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const store = mod.getStore();
    const smp = store.samples.find((s: any) => s.id === sampleId);
    if (!smp) return null;
    if (!Array.isArray(smp.criticalCallLogs)) smp.criticalCallLogs = [];
    smp.criticalCallLogs.unshift(newLog);
    mod.saveStoreToFile();
    return { sample: smp, log: newLog };
  }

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

  return { sample: formatSampleRow(updated), log: newLog };
}
