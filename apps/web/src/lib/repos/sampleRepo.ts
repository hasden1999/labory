import crypto from 'crypto';
import { emptyResult, nextResultTimestamp, resultTag, staleResultMessage } from '../resultSafety';
import { hasAbnormalCustomSimpleFormResult } from '../customSimpleForms';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  calculateIndirectBilirubin,
  calculateLipidPanel,
  classifyResultRange,
  resolveDynamicReferenceRange,
  computeAllDerivedTests,
  computeHomaIrFromTestEntries,
  evaluateQualitativeClinicalResult,
  formatClinicalAge,
  isFastingGlucoseTest,
  isFastingInsulinTest,
  isHomaIrTest,
  normalizeClinicalGender,
  normalizeLipidUnit,
  normalizeSectionToEnglish,
  parseClinicalNumericValue,
  parseManualFlagOverride,
  parseSampleClinicalContext,
  serializeSampleClinicalContext,
  type SampleClinicalContext,
} from '@lab-manager/domain';
import {
  SYSTEM_KV_KEYS,
  incrementDailyFinancialSummaryInTx,
  incrementDailyTestUsageInTx,
  normalizeArabic,
  normalizePhone,
  recomputeDailyFinancialSummariesInTx,
  recomputeDailyTestUsageSummariesInTx,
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
import {
  getAuditActor,
  hasActiveAuditActorScope,
  requireClinicalAuditInTx,
} from '../auditContext';
import { recordAuditLogInTx } from './auditRepo';
import {
  getCatalogTestMapSql,
  getUserCategoryEditedIds,
  getUserRangeEditedIds,
} from './catalogRepo';
import {
  bumpEntityCountCacheEpoch,
  bumpFinancialCacheVersion,
  bumpSampleRepoCacheVersion,
  clampLimit,
  clampPage,
  ensureDbReady,
  ensureReadOnlyDbReady,
  getEntityCountCacheEpoch,
  isPatientFtsAvailable,
  parseJsonSafe,
  toIsoString,
} from './dbMode';
import { getSettingsSql } from './settingsLicenseRepo';
import { materializeInitialSampleTubesInTx, syncSampleTubesInTx } from './tubeRepo';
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
  summaryTests?: boolean;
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

/**
 * Batch 7B (AUD-31 / AUD-123): Typed clinical lock error raised when attempting
 * direct clinical mutation on a printed, verified, or delivered medical report.
 */
export class SampleLockedError extends Error {
  readonly code = 'LOCKED_AFTER_PRINT';
  readonly status = 409;
  readonly sampleId: string;
  readonly sampleNumber?: number;

  constructor(sampleId: string, sampleNumber?: number, detail?: string) {
    const label = sampleNumber != null ? `#${sampleNumber}` : sampleId;
    super(
      detail ||
        `التقرير الطبي للعينة ${label} مقفل بعد الطباعة أو الاعتماد. لتعديل النتائج يرجى استخدام التعديل الرسمي (Amend Report) مع ذكر السبب.`
    );
    this.name = 'SampleLockedError';
    this.sampleId = sampleId;
    this.sampleNumber = sampleNumber;
  }
}

export class InvalidAmendmentReasonError extends Error {
  readonly code: 'INVALID_AMENDMENT_REASON' | 'EMPTY_AMENDMENT';
  readonly status = 400;

  constructor(message: string, code: 'INVALID_AMENDMENT_REASON' | 'EMPTY_AMENDMENT' = 'INVALID_AMENDMENT_REASON') {
    super(message);
    this.name = 'InvalidAmendmentReasonError';
    this.code = code;
  }
}

export function isPostPrintLockEnabled(
  settings: { lockReportsAfterPrint?: boolean | null } | null | undefined
): boolean {
  return settings?.lockReportsAfterPrint === true;
}

export function isSampleClinicallyLocked(
  sample:
    | {
        printCount?: number | null;
        printedAt?: Date | string | null;
        verifiedAt?: Date | string | null;
        status?: string | null;
      }
    | null
    | undefined
): boolean {
  if (!sample) return false;
  const status = String(sample.status || '').toUpperCase();
  return (
    Number(sample.printCount || 0) > 0 ||
    Boolean(sample.printedAt) ||
    Boolean(sample.verifiedAt) ||
    status === 'VERIFIED' ||
    status === 'DELIVERED'
  );
}

export function buildPatientDemographicsSnapshot(
  patient: any,
  referenceDate?: Date | string | null
): { ageSnapshot: string; genderSnapshot: 'MALE' | 'FEMALE' } {
  const ageSnapshot = patient
    ? formatClinicalAge(
        {
          birthDate: patient.birthDate,
          age: patient.age,
          ageMonths: patient.ageMonths,
          ageDays: patient.ageDays,
        },
        referenceDate || new Date()
      )
    : '-';
  const normGender = normalizeClinicalGender(patient?.gender);
  const genderSnapshot: 'MALE' | 'FEMALE' = normGender === 'FEMALE' ? 'FEMALE' : 'MALE';
  return {
    ageSnapshot: String(ageSnapshot || '-'),
    genderSnapshot,
  };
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
    modifiedById: st.modifiedById ?? null,
    modifiedAt: toIsoString(st.modifiedAt),
    verifiedById: st.verifiedById ?? null,
    verifiedAt: toIsoString(st.verifiedAt),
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
        ...(s.patient.referringDoctor
          ? {
              referringDoctor: {
                id: String(s.patient.referringDoctor.id),
                name: String(s.patient.referringDoctor.name || ''),
                phone: s.patient.referringDoctor.phone ?? null,
                specialty: s.patient.referringDoctor.specialty ?? null,
              },
            }
          : {}),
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
    printedAt: toIsoString(s.printedAt),
    printCount: Number(s.printCount ?? 0),
    verifiedAt: toIsoString(s.verifiedAt),
    verifiedById: s.verifiedById ?? null,
    reportVersion: Number(s.reportVersion ?? 1),
    lastAmendmentReason: s.lastAmendmentReason ?? null,
    patientAgeSnapshot: s.patientAgeSnapshot ?? null,
    patientGenderSnapshot: s.patientGenderSnapshot ?? null,
    clinicalContextJson: s.clinicalContextJson ?? null,
    clinicalContext: parseSampleClinicalContext(s.clinicalContextJson ?? s.clinicalContext),
    ...(Array.isArray(s.amendments)
      ? {
          amendments: s.amendments.map((am: any) => ({
            id: String(am.id),
            sampleId: String(am.sampleId),
            version: Number(am.version),
            reason: String(am.reason || ''),
            previousSnapshotJson: String(am.previousSnapshotJson || '{}'),
            changesJson: String(am.changesJson || '[]'),
            amendedById: am.amendedById ?? null,
            amendedByName: am.amendedByName ?? null,
            createdAt: toIsoString(am.createdAt) || new Date().toISOString(),
          })),
        }
      : {}),
    isDeleted: Boolean(s.isDeleted),
    createdAt: toIsoString(s.createdAt) || new Date().toISOString(),
    updatedAt: toIsoString(s.updatedAt),
    ...(patientVisitCount !== undefined ? { patientVisitCount } : {}),
    tests: Array.isArray(s.tests)
      ? s.tests
          .filter((st: any) => String(st?.status || '').toUpperCase() !== 'CANCELLED')
          .map((st: any) => formatSampleTestRow(st, locks))
      : [],
    ...(Array.isArray(s.tests) && s.tests.some((st: any) => String(st?.status || '').toUpperCase() === 'CANCELLED')
      ? {
          cancelledTests: s.tests
            .filter((st: any) => String(st?.status || '').toUpperCase() === 'CANCELLED')
            .map((st: any) => formatSampleTestRow(st, locks)),
        }
      : {}),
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

  const client = await ensureReadOnlyDbReady();
  const pPlaceholders = patientIds.map(() => '?').join(',');
  const tPlaceholders = testIds.map(() => '?').join(',');

  // AUD-78: Bound Delta Check lookback to 365 days before oldest sample in batch (uses Sample_patientId_createdAt_idx)
  let oldestSampleMs = Date.now();
  for (const s of samples) {
    const ms = toEpochMs(s.createdAt);
    if (ms !== null && ms < oldestSampleMs) oldestSampleMs = ms;
  }
  const deltaLookbackStartMs = oldestSampleMs - 365 * 86_400_000;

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
           AND s."createdAt" >= ?
           AND st."testId" IN (${tPlaceholders})
           AND st."resultValue" IS NOT NULL
           AND TRIM(st."resultValue") != ''
         ORDER BY s."createdAt" DESC, s."sampleNumber" DESC;`,
        ...patientIds,
        deltaLookbackStartMs,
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
    const minDeltaMs = sampleMs - 365 * 86_400_000;
    for (const st of sample.tests || []) {
      const key = `${sample.patientId}::${st.testId}`;
      const history = byKey.get(key);
      if (!history) continue;

      const prev = history.find(
        (h) =>
          h.sampleId !== sample.id &&
          h.createdAtMs >= minDeltaMs &&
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
 * Lightweight indexed query for historical prior results used exclusively by the Print Report renderer (AUD-116).
 * Replaces full 25-sample hydration (`listSamplesSql`) with 2 narrow indexed queries on `Sample_patientId_createdAt_idx`,
 * returning only `(sampleId, sampleNumber, patientId, createdAt, tests[].{ testId, resultValue, unit, test.{ id, code, name } })`.
 */
export async function getPatientPriorResultsForPrintSql(params: {
  patientId: string;
  currentSampleId: string;
  testIds?: string[];
  testCodes?: string[];
  currentSampleCreatedAt?: Date | string | number | null;
  limitVisits?: number;
}): Promise<{ samples: any[] }> {
  if (!params.patientId) return { samples: [] };

  const client = await ensureReadOnlyDbReady();
  const limitVisits = Math.max(1, Math.min(25, Math.trunc(params.limitVisits ?? 10)));
  const currentCreatedMs = toEpochMs(params.currentSampleCreatedAt as any);
  const timeClause = currentCreatedMs !== null ? 'AND s."createdAt" <= ?' : '';
  const timeParams = currentCreatedMs !== null ? [currentCreatedMs] : [];

  const priorSampleRows = await withSqliteRetry(
    () =>
      client.$queryRawUnsafe<
        Array<{
          id: string;
          sampleNumber: number;
          patientId: string;
          createdAt: number | string;
        }>
      >(
        `SELECT s."id" AS id, s."sampleNumber" AS sampleNumber, s."patientId" AS patientId, s."createdAt" AS createdAt
         FROM "Sample" s
         WHERE s."patientId" = ?
           AND s."isDeleted" = 0
           AND s."id" != ?
           ${timeClause}
         ORDER BY s."createdAt" DESC, s."sampleNumber" DESC
         LIMIT ?;`,
        params.patientId,
        params.currentSampleId,
        ...timeParams,
        limitVisits
      ),
    'print-prior-samples-index'
  );

  if (!priorSampleRows || priorSampleRows.length === 0) {
    return { samples: [] };
  }

  const priorIds = priorSampleRows.map((r) => String(r.id));
  const idPlaceholders = priorIds.map(() => '?').join(', ');

  const cleanTestIds = Array.from(new Set((params.testIds || []).filter(Boolean).map(String)));
  const cleanTestCodes = Array.from(
    new Set(
      (params.testCodes || [])
        .map((c) => String(c || '').trim().toUpperCase())
        .filter(Boolean)
    )
  );

  const matchPredicates: string[] = [];
  const matchParams: any[] = [];
  if (cleanTestIds.length > 0) {
    matchPredicates.push(`st."testId" IN (${cleanTestIds.map(() => '?').join(', ')})`);
    matchParams.push(...cleanTestIds);
  }
  if (cleanTestCodes.length > 0) {
    matchPredicates.push(`UPPER(COALESCE(tc."code", '')) IN (${cleanTestCodes.map(() => '?').join(', ')})`);
    matchParams.push(...cleanTestCodes);
  }
  const testFilterClause =
    matchPredicates.length > 0 ? `AND (${matchPredicates.join(' OR ')})` : '';

  const testRows = await withSqliteRetry(
    () =>
      client.$queryRawUnsafe<
        Array<{
          sampleId: string;
          testId: string;
          resultValue: string;
          unit: string | null;
          code: string | null;
          name: string | null;
        }>
      >(
        `SELECT
           st."sampleId" AS sampleId,
           st."testId" AS testId,
           st."resultValue" AS resultValue,
           st."unit" AS unit,
           tc."code" AS code,
           tc."name" AS name
         FROM "SampleTest" st
         LEFT JOIN "TestCatalog" tc ON tc."id" = st."testId"
         WHERE st."sampleId" IN (${idPlaceholders})
           AND st."resultValue" IS NOT NULL
           AND TRIM(st."resultValue") != ''
           ${testFilterClause};`,
        ...priorIds,
        ...matchParams
      ),
    'print-prior-tests-narrow'
  );

  const testsBySample = new Map<string, any[]>();
  for (const t of testRows || []) {
    const sid = String(t.sampleId);
    const arr = testsBySample.get(sid) || [];
    arr.push({
      testId: String(t.testId),
      resultValue: String(t.resultValue),
      unit: t.unit ?? null,
      code: t.code ?? null,
      name: t.name ?? null,
      test: {
        id: String(t.testId),
        code: t.code ?? null,
        name: t.name ?? null,
      },
    });
    testsBySample.set(sid, arr);
  }

  return {
    samples: priorSampleRows.map((s) => ({
      id: String(s.id),
      sampleNumber: Number(s.sampleNumber),
      patientId: String(s.patientId),
      createdAt: toIsoString(s.createdAt) || new Date().toISOString(),
      tests: testsBySample.get(String(s.id)) || [],
    })),
  };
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

  const client = await ensureReadOnlyDbReady();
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
          amendments: {
            orderBy: { version: 'desc' },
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

interface ActiveSampleTotalCache {
  dbUrl: string;
  maxRowId: number;
  epoch: number;
  count: number;
  expiresAt: number;
}

let _queueStatsCache: QueueStatsCacheEntry | null = null;
let _activeSampleTotalCache: ActiveSampleTotalCache | null = null;

export function invalidateSampleQueueStatsCache(): void {
  _queueStatsCache = null;
  bumpSampleRepoCacheVersion();
  bumpFinancialCacheVersion();
}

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

  const client = await ensureReadOnlyDbReady();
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
      const shortTokens = tokens.filter((t) => t.length > 0 && t.length < 3);
      joinPatientSql = 'JOIN "Patient" p ON p."id" = s."patientId"';
      clauses.push('p."isDeleted" = 0');
      clauses.push(
        shortTokens.length === 0
          ? 'p.rowid IN (SELECT rowid FROM "patient_fts" WHERE "patient_fts" MATCH ? ORDER BY rowid DESC LIMIT 1500)'
          : 'p.rowid IN (SELECT rowid FROM "patient_fts" WHERE "patient_fts" MATCH ?)'
      );
      params.push(ftsQuery);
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

  const resolveActiveSampleTotal = async (): Promise<number> => {
    const epoch = getEntityCountCacheEpoch();
    const maxRows = await client.$queryRawUnsafe<Array<{ maxId: number | bigint | null }>>(
      'SELECT COALESCE(MAX(rowid), 0) AS maxId FROM "Sample";'
    );
    const maxRowId = Number(maxRows?.[0]?.maxId || 0);
    if (
      maxRowId > 50_000 &&
      _activeSampleTotalCache &&
      _activeSampleTotalCache.dbUrl === currentDbUrl &&
      _activeSampleTotalCache.maxRowId === maxRowId &&
      _activeSampleTotalCache.epoch === epoch &&
      Date.now() < _activeSampleTotalCache.expiresAt
    ) {
      return _activeSampleTotalCache.count;
    }
    const cntRows = await client.$queryRawUnsafe<Array<{ cnt: number | bigint }>>(
      'SELECT COUNT(*) AS cnt FROM "Sample" WHERE "isDeleted" = 0;'
    );
    const count = Number(cntRows?.[0]?.cnt || 0);
    if (maxRowId > 50_000) {
      _activeSampleTotalCache = {
        dbUrl: currentDbUrl,
        maxRowId,
        epoch,
        count,
        expiresAt: Date.now() + 10 * 60_000,
      };
    }
    return count;
  };

  let [countRows, idRows, queueStatsRows, cachedActiveTotal] = await withSqliteRetry(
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
        isPureUnpaidOnly
          ? client
              .$queryRawUnsafe<Array<{ id: string }>>(
                `SELECT s."id"
                 FROM "Sample" s INDEXED BY "Sample_unpaid_createdAt_id_idx"
                 WHERE ${whereSql}
                 ORDER BY s."createdAt" DESC, s."id" DESC
                 LIMIT ? OFFSET ?;`,
                ...params,
                limit,
                offset
              )
              .catch(() =>
                client.$queryRawUnsafe<Array<{ id: string }>>(
                  `SELECT s."id"
                   FROM "Sample" s
                   WHERE ${whereSql}
                   ORDER BY s."createdAt" DESC, s."id" DESC
                   LIMIT ? OFFSET ?;`,
                  ...params,
                  limit,
                  offset
                )
              )
          : client.$queryRawUnsafe<Array<{ id: string }>>(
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
                }>
              >(
                `SELECT
                   (SELECT COUNT(*) FROM "Sample" WHERE "isDeleted" = 0 AND "createdAt" >= ? AND "createdAt" <= ?) AS todayCount,
                   (SELECT COUNT(*) FROM "Sample" WHERE "isDeleted" = 0 AND "status" IN ('RECEIVED', 'IN_PROGRESS', 'PENDING')) AS pendingCount,
                   (SELECT COALESCE(SUM("remainingAmount"), 0) FROM "Sample" INDEXED BY "Sample_unpaid_debt_idx" WHERE "isDeleted" = 0 AND "remainingAmount" > 0 AND "status" != 'REJECTED') AS debtTotal;`,
                todayBounds.startMs,
                todayBounds.endMs
              )
              .catch(() =>
                client.$queryRawUnsafe<
                  Array<{
                    todayCount: number | bigint;
                    pendingCount: number | bigint;
                    debtTotal: number | null;
                  }>
                >(
                  `SELECT
                     (SELECT COUNT(*) FROM "Sample" WHERE "isDeleted" = 0 AND "createdAt" >= ? AND "createdAt" <= ?) AS todayCount,
                     (SELECT COUNT(*) FROM "Sample" WHERE "isDeleted" = 0 AND "status" IN ('RECEIVED', 'IN_PROGRESS', 'PENDING')) AS pendingCount,
                     (SELECT COALESCE(SUM("remainingAmount"), 0) FROM "Sample" WHERE "isDeleted" = 0 AND "remainingAmount" > 0 AND "status" != 'REJECTED') AS debtTotal;`,
                  todayBounds.startMs,
                  todayBounds.endMs
                )
              ),
        hasFreshStats ? Promise.resolve<number>(0) : resolveActiveSampleTotal(),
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
      allActiveTotal: Number(cachedActiveTotal || 0),
    };
  }

  const resolvedStats = _queueStatsCache ?? {
    todayCount: Number(queueStatsRows?.[0]?.todayCount || 0),
    pendingCount: Number(queueStatsRows?.[0]?.pendingCount || 0),
    debtTotal: Number(queueStatsRows?.[0]?.debtTotal || 0),
    allActiveTotal: Number(cachedActiveTotal || 0),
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
  const isSummaryTests = !isLite && Boolean(filter.summaryTests);
  const [rows, catalogTestMap, catalogLocks] = await Promise.all([
    withSqliteRetry(
      () =>
        client.sample.findMany({
          where: { id: { in: pageIds } },
          include: isLite
            ? {
                patient: true,
                doctor: true,
              }
            : isSummaryTests
              ? {
                  patient: true,
                  doctor: true,
                  tests: {
                    select: {
                      id: true,
                      sampleId: true,
                      testId: true,
                      status: true,
                      resultValue: true,
                    },
                  },
                }
              : {
                  patient: { include: { referringDoctor: true } },
                  doctor: true,
                  tests: true,
                },
          orderBy: [{ createdAt: 'desc' }, { sampleNumber: 'desc' }],
        }),
      'sample-list-rows'
    ),
    isLite || isSummaryTests ? Promise.resolve<Map<string, any> | null>(null) : getCatalogTestMapSql(),
    isLite || isSummaryTests ? Promise.resolve(undefined) : loadCatalogLockSets(client),
  ]);

  if (!isLite && !isSummaryTests && catalogTestMap) {
    const missingTestIds = new Set<string>();
    for (const r of rows as any[]) {
      if (!Array.isArray(r.tests)) continue;
      for (const st of r.tests) {
        const tid = String(st.testId);
        const cachedTest = catalogTestMap.get(tid);
        if (cachedTest) {
          st.test = cachedTest;
        } else if (tid) {
          missingTestIds.add(tid);
        }
      }
    }
    if (missingTestIds.size > 0) {
      const fallbackRows = await withSqliteRetry(
        () =>
          client.testCatalog.findMany({
            where: { id: { in: Array.from(missingTestIds) } },
            include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } },
          }),
        'sample-list-missing-tests'
      );
      const fallbackById = new Map<string, any>();
      for (const tr of fallbackRows || []) {
        fallbackById.set(String(tr.id), tr);
      }
      for (const r of rows as any[]) {
        if (!Array.isArray(r.tests)) continue;
        for (const st of r.tests) {
          if (!st.test) {
            const fb = fallbackById.get(String(st.testId));
            if (fb) st.test = fb;
          }
        }
      }
    }
  }

  const patIds = Array.from(new Set(rows.map((r) => r.patientId)));
  const visitMap = new Map<string, number>();
  if (!isLite && !isSummaryTests && patIds.length > 0) {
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

  const formatted = rows.map((r) => formatSampleRow(r, isLite || isSummaryTests ? undefined : visitMap, catalogLocks));
  if (!isLite && !isSummaryTests && filter.includeDeltaCheck !== false) {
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
  const [tubeSettings, catalogLocks] = await Promise.all([
    getSettingsSql().catch(() => null),
    loadCatalogLockSets(client),
  ]);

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
            clinicalContextJson: serializeSampleClinicalContext(
              input.clinicalContext ?? input.clinicalContextJson
            ),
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
            {
              birthDate: patientRow.birthDate,
              targetDate: now,
              clinicalContext: createdSample.clinicalContextJson,
            },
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
              refRangeLow: resolvedRange.low,
              refRangeHigh: resolvedRange.high,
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
        await incrementDailyTestUsageInTx(
          tx,
          toLocalDayString(now),
          createdSampleTests.map((st) => ({
            testId: st.testId,
            countDelta: 1,
            revenueDelta: Number(st.priceAtTime ?? st.test?.price ?? 0),
            costDelta: Number(st.costAtTime ?? st.test?.costEstimate ?? 0),
          }))
        );

        // Fold audit log write into the SAME SQLite transaction (1 fsync instead of 2 under synchronous=FULL)
        await recordAuditLogInTx(tx, {
          action: 'CREATE',
          entity: 'SAMPLE',
          entityId: createdSample.id,
          details: `تسجيل عينة جديدة #${createdSample.sampleNumber} للمريض ${patientRow?.name || ''}`,
        });

        // AUD-77 / AUD-98: Materialize CLSI-ordered SampleTube rows atomically inside the sample creation transaction
        let createdTubes: any[] = [];
        try {
          const tubeCatalogById = new Map<string, any>();
          for (const t of catalogTests) {
            tubeCatalogById.set(t.id, {
              ...t,
              categoryUserEdited: catalogLocks.editedCategoryIds.has(t.id),
            });
          }
          createdTubes = await materializeInitialSampleTubesInTx(tx, {
            sampleId: createdSample.id,
            sampleNumber: createdSample.sampleNumber,
            sampleTests: createdSampleTests,
            catalogById: tubeCatalogById,
            settings: tubeSettings,
          });
        } catch (tubeErr) {
          console.warn('[sampleRepo.createSampleSql] Tube materialization note:', tubeErr);
        }

        // Assemble hydrated sample directly from already-loaded/created records (avoids redundant 5-table findUniqueOrThrow)
        const hydratedSample = {
          ...createdSample,
          patient: patientRow,
          doctor: doctorRow,
          tests: createdSampleTests,
        };

        return { hydratedSample, reagentAlerts, createdTubes };
      }, SQLITE_TX_OPTIONS),
    'sample-create'
  );

  bumpEntityCountCacheEpoch();
  invalidateSampleQueueStatsCache();

  const formatted = formatSampleRow(result.hydratedSample, undefined, catalogLocks);
  formatted.reagentAlerts = result.reagentAlerts;
  if (Array.isArray(result.createdTubes) && result.createdTubes.length > 0) {
    formatted.tubes = result.createdTubes;
  }
  await enrichSamplesWithDeltaCheckSql([formatted]);
  return formatted;
}

export async function updateSampleSql(id: string, patch: Record<string, any>): Promise<any | null> {
  const client = await ensureDbReady();
  const lockSettings = await getSettingsSql().catch(() => null);
  const touchedDays = new Set<string>();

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
        const now = new Date();
        const paymentMethod = String(patch.paymentMethod ?? existing.paymentMethod ?? 'نقداً');
        const nextStatus = patch.status !== undefined ? String(patch.status) : existing.status;

        // Batch 7B (AUD-31 / AUD-123): Enforce post-print / post-verification clinical lock.
        // Financial updates (debt payment, discount, paymentMethod, doctor) and forward status
        // transitions (e.g. printed -> VERIFIED -> DELIVERED) remain permitted; downgrades or
        // clinical note mutations require the formal amendment endpoint.
        const locked = isPostPrintLockEnabled(lockSettings) && isSampleClinicallyLocked(existing);
        const incomingClinicalContext =
          patch.clinicalContext !== undefined
            ? serializeSampleClinicalContext(patch.clinicalContext)
            : patch.clinicalContextJson !== undefined
              ? serializeSampleClinicalContext(patch.clinicalContextJson)
              : undefined;
        const clinicalContextChanged =
          incomingClinicalContext !== undefined &&
          incomingClinicalContext !== ((existing as any).clinicalContextJson ?? null);

        if (locked) {
          const prevStatusUpper = String(existing.status || '').toUpperCase();
          const nextStatusUpper = String(nextStatus || '').toUpperCase();
          if (patch.status !== undefined && nextStatusUpper !== prevStatusUpper) {
            const allowedForwardTransition =
              (nextStatusUpper === 'DELIVERED' && prevStatusUpper !== 'REJECTED') ||
              (nextStatusUpper === 'VERIFIED' &&
                prevStatusUpper !== 'DELIVERED' &&
                prevStatusUpper !== 'REJECTED');
            if (!allowedForwardTransition) {
              throw new SampleLockedError(existing.id, existing.sampleNumber);
            }
          }
          if (patch.notes !== undefined && (patch.notes ?? null) !== (existing.notes ?? null)) {
            throw new SampleLockedError(existing.id, existing.sampleNumber);
          }
          if (clinicalContextChanged) {
            throw new SampleLockedError(existing.id, existing.sampleNumber);
          }
        }

        const verifierId = hasActiveAuditActorScope()
          ? (getAuditActor().userId ?? 'single_operator')
          : 'single_operator';
        const isVerifyingNow = nextStatus === 'VERIFIED' && existing.status !== 'VERIFIED';
        const isDeliveringNow = nextStatus === 'DELIVERED' && existing.status !== 'DELIVERED';
        const shouldFreezeDemographics =
          (isVerifyingNow || isDeliveringNow) &&
          (!existing.patientAgeSnapshot || !existing.patientGenderSnapshot);
        const frozenSnap = shouldFreezeDemographics
          ? buildPatientDemographicsSnapshot(existing.patient, existing.createdAt)
          : null;

        // Batch 3B (AUD-33): Stamp verifiedById / verifiedAt on sample tests BEFORE reloading `saved`
        if (isVerifyingNow) {
          await tx.sampleTest.updateMany({
            where: { sampleId: existing.id, status: { not: 'CANCELLED' } },
            data: {
              verifiedById: verifierId,
              verifiedAt: now,
            },
          });
        }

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
            ...(isVerifyingNow
              ? {
                  verifiedAt: existing.verifiedAt ?? now,
                  verifiedById: existing.verifiedById ?? verifierId,
                }
              : {}),
            ...(frozenSnap
              ? {
                  patientAgeSnapshot: existing.patientAgeSnapshot ?? frozenSnap.ageSnapshot,
                  patientGenderSnapshot: existing.patientGenderSnapshot ?? frozenSnap.genderSnapshot,
                }
              : {}),
            isUrgent: patch.isUrgent !== undefined ? Boolean(patch.isUrgent) : existing.isUrgent,
            notes: patch.notes !== undefined ? (patch.notes ?? null) : existing.notes,
            ...(incomingClinicalContext !== undefined
              ? { clinicalContextJson: incomingClinicalContext }
              : {}),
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
            amendments: { orderBy: { version: 'desc' } },
          },
        });

        if (clinicalContextChanged && Array.isArray(saved.tests) && saved.tests.length > 0) {
          for (const st of saved.tests) {
            const rawVal = st.resultValue != null ? String(st.resultValue).trim() : '';
            const resolved = resolveDynamicReferenceRange(
              st.test,
              {
                gender: saved.patient.gender,
                age: saved.patient.age,
                birthDate: saved.patient.birthDate,
                targetDate: saved.createdAt,
                clinicalContext: saved.clinicalContextJson,
              },
              rawVal || undefined
            );
            const manualFlagOverride = parseManualFlagOverride(st.technicianNotes);
            const numericEvalFlags = rawVal
              ? evaluateAbnormalFlags(
                  rawVal,
                  resolved.low,
                  resolved.high,
                  st.test?.criticalLow ?? null,
                  st.test?.criticalHigh ?? null,
                  resolved.lowExclusive,
                  resolved.highExclusive
                )
              : { isAbnormal: false, isCritical: false };
            const qualEval = rawVal
              ? evaluateQualitativeClinicalResult(rawVal, st.test, {
                  manualOverride: manualFlagOverride,
                  technicianNotes: st.technicianNotes,
                })
              : null;
            const nextIsAbnormal =
              numericEvalFlags.isCritical ||
              (manualFlagOverride === 'ABNORMAL'
                ? true
                : manualFlagOverride === 'NORMAL'
                  ? false
                  : numericEvalFlags.isAbnormal || Boolean(qualEval?.isAbnormal));
            await tx.sampleTest.update({
              where: { id: st.id },
              data: {
                refRangeLow: resolved.low,
                refRangeHigh: resolved.high,
                refRangeText: resolved.text ?? st.test?.refRangeText ?? st.refRangeText ?? null,
                isAbnormal: nextIsAbnormal,
                isCritical: numericEvalFlags.isCritical,
              },
            });
            st.refRangeLow = resolved.low;
            st.refRangeHigh = resolved.high;
            st.refRangeText = resolved.text ?? st.test?.refRangeText ?? st.refRangeText ?? null;
            st.isAbnormal = nextIsAbnormal;
            st.isCritical = numericEvalFlags.isCritical;
          }
          await applyDerivedClinicalCalculations(tx, saved, now);
        }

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
          // AUD-20 / AUD-103: Never delete or mutate prior FinancialTransaction rows; append an immutable REFUND reversal entry.
          const refundVoucher = await allocateNextVoucherInTx(tx);
          const refundAmount = Math.abs(paymentDelta);
          touchedDays.add(toLocalDayString(now));
          await tx.financialTransaction.create({
            data: {
              voucherNumber: refundVoucher,
              type: 'REFUND',
              category: 'استرداد / تعديل دفعة',
              amount: refundAmount,
              paymentMethod,
              patientId: existing.patientId,
              sampleId: existing.id,
              doctorId: nextDoctorId,
              description: `تعديل/استرداد دفعة للعينة #${existing.sampleNumber} (من ${oldPaid} إلى ${fin.paidAmount})`,
              notes: `سند عكس/استرداد #${refundVoucher}`,
              createdAt: now,
            },
          });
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

        const touchedDaysArr = Array.from(touchedDays).filter(Boolean);
        if (touchedDaysArr.length > 0) {
          await recomputeDailyFinancialSummariesInTx(tx, touchedDaysArr);
          await recomputeDailyTestUsageSummariesInTx(tx, touchedDaysArr);
        }

        await requireClinicalAuditInTx(tx, {
          action: paymentDelta !== 0 ? 'PAYMENT' : patch.status !== undefined ? 'STATUS_CHANGE' : 'UPDATE',
          entity: 'SAMPLE',
          entityId: saved.id,
          details: {
            summary:
              paymentDelta > 0
                ? `استلام دفعة ${paymentDelta} للعينة #${saved.sampleNumber}`
                : paymentDelta < 0
                ? `تعديل المبلغ المستلم للعينة #${saved.sampleNumber} من ${oldPaid} إلى ${fin.paidAmount} (المتبقي: ${fin.remainingAmount})`
                : patch.status !== undefined
                ? `تغيير حالة العينة #${saved.sampleNumber} من ${existing.status} إلى ${saved.status}`
                : `تحديث بيانات/حالة العينة #${saved.sampleNumber}`,
            sampleNumber: saved.sampleNumber,
            oldData: {
              status: existing.status,
              paidAmount: oldPaid,
              discount: Number(existing.discount || 0),
              remainingAmount: oldRemaining,
              notes: existing.notes ?? null,
            },
            newData: {
              status: saved.status,
              paidAmount: fin.paidAmount,
              discount: fin.discount,
              remainingAmount: fin.remainingAmount,
              notes: saved.notes ?? null,
            },
          },
        });

        return saved;
      }, SQLITE_TX_OPTIONS),
    'sample-update'
  );

  if (!updated) return null;

  invalidateSampleQueueStatsCache();
  bumpFinancialCacheVersion();

  const catalogLocks = await loadCatalogLockSets(client);
  const formatted = formatSampleRow(updated, undefined, catalogLocks);
  await enrichSamplesWithDeltaCheckSql([formatted]);
  return formatted;
}

/**
 * AUD-56 / AUD-60 / AUD-103: Atomically soft-deletes a sample, refunds reagents, appends an
 * immutable `REFUND` reversal voucher if paidAmount > 0, recomputes DailyFinancialSummary &
 * DailyTestUsageSummary, and writes AuditLog inside ONE transaction.
 */
export async function deleteSampleSql(id: string): Promise<boolean> {
  const client = await ensureDbReady();
  const lockSettings = await getSettingsSql().catch(() => null);

  const removed = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.sample.findFirst({
          where: { id: String(id), isDeleted: false },
          include: { tests: { select: { id: true } } },
        });
        if (!existing) return false;

        if (isPostPrintLockEnabled(lockSettings) && isSampleClinicallyLocked(existing)) {
          throw new SampleLockedError(existing.id, existing.sampleNumber);
        }

        const now = new Date();
        const deletedDay = toLocalDayString(existing.createdAt);
        const nowDay = toLocalDayString(now);
        const touchedDays = new Set<string>([deletedDay].filter(Boolean));

        const stIds = (existing.tests || []).map((t) => t.id);
        if (stIds.length > 0) {
          await refundReagentsForSampleTestsInTx(
            tx,
            { sampleId: existing.id, sampleNumber: existing.sampleNumber },
            stIds,
            'استرجاع تلقائي عند حذف العينة'
          );
        }

        const paid = Math.max(0, Number(existing.paidAmount || 0));
        let reversalVoucher: number | null = null;
        if (paid > 0) {
          touchedDays.add(nowDay);
          reversalVoucher = await allocateNextVoucherInTx(tx);
          await tx.financialTransaction.create({
            data: {
              voucherNumber: reversalVoucher,
              type: 'REFUND',
              category: 'إلغاء عينة',
              amount: paid,
              paymentMethod: existing.paymentMethod || 'نقداً',
              patientId: existing.patientId,
              sampleId: existing.id,
              doctorId: existing.doctorId ?? null,
              description: `إلغاء/عكس إيراد العينة المحذوفة #${existing.sampleNumber}`,
              notes: `VOID_SAMPLE_DELETE:${existing.id} | سند عكس #${reversalVoucher}`,
              createdAt: now,
            },
          });
        }

        await tx.sample.update({
          where: { id: existing.id },
          data: { isDeleted: true, deletedAt: now },
        });

        const daysArr = Array.from(touchedDays).filter(Boolean);
        if (daysArr.length > 0) {
          await recomputeDailyFinancialSummariesInTx(tx, daysArr);
          await recomputeDailyTestUsageSummariesInTx(tx, daysArr);
        }

        await requireClinicalAuditInTx(tx, {
          action: 'DELETE',
          entity: 'SAMPLE',
          entityId: existing.id,
          details: {
            summary: `حذف العينة #${existing.sampleNumber}${reversalVoucher ? ` (قيد عكسي #${reversalVoucher} بمبلغ ${paid})` : ''}`,
            sampleNumber: existing.sampleNumber,
            reversedPaidAmount: paid,
            reversalVoucherNumber: reversalVoucher,
          },
        });

        return true;
      }, SQLITE_TX_OPTIONS),
    'sample-soft-delete'
  );

  if (!removed) return false;

  bumpEntityCountCacheEpoch();
  invalidateSampleQueueStatsCache();
  bumpFinancialCacheVersion();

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
    allowAddOnAfterPrint?: boolean;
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
  const [tubeSettings, catalogLocks] = await Promise.all([
    getSettingsSql().catch(() => null),
    loadCatalogLockSets(client),
  ]);

  const txOutcome = await withSqliteRetry(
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

        const postPrintLockActive =
          isPostPrintLockEnabled(tubeSettings) && isSampleClinicallyLocked(sample);
        if (postPrintLockActive && !params.allowAddOnAfterPrint) {
          throw new SampleLockedError(sample.id, sample.sampleNumber);
        }

        const activeExistingTestIds = new Set(
          sample.tests
            .filter((t) => String(t.status || '').toUpperCase() !== 'CANCELLED')
            .map((t) => t.testId)
        );
        const cancelledByTestId = new Map(
          sample.tests
            .filter((t) => String(t.status || '').toUpperCase() === 'CANCELLED')
            .map((t) => [t.testId, t])
        );
        const toAddIds = incomingIds.filter((tid) => !activeExistingTestIds.has(tid));

        if (toAddIds.length === 0 && params.rejectAllDuplicates) {
          const duplicateTestNames = sample.tests
            .filter(
              (st) =>
                String(st.status || '').toUpperCase() !== 'CANCELLED' &&
                incomingIds.includes(st.testId)
            )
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
        const prevRemainingAmount = Math.max(0, Number(sample.remainingAmount || 0));

        if (toAddIds.length > 0) {
          const catalogTests = await tx.testCatalog.findMany({
            where: { id: { in: toAddIds } },
            include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } },
          });

          let addedPrice = 0;
          const recipeCostMap = await computeTestRecipeCostMapInTx(tx, toAddIds);

          for (const cat of catalogTests) {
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

            const previouslyCancelled = cancelledByTestId.get(cat.id);
            if (previouslyCancelled) {
              await tx.sampleTest.update({
                where: { id: previouslyCancelled.id },
                data: {
                  status: 'PENDING',
                  resultValue: null,
                  isAbnormal: false,
                  isCritical: false,
                  isCalculated: cat.sampleType === 'محسوب' && effectivePrice === 0,
                  priceAtTime: effectivePrice,
                  costAtTime: effectiveCost,
                  refRangeLow: range.low,
                  refRangeHigh: range.high,
                  refRangeText: range.text ?? cat.refRangeText ?? null,
                  unit: cat.unit ?? null,
                },
              });
            } else {
              const stId = `st-${crypto.randomUUID()}`;
              await tx.sampleTest.create({
                data: {
                  id: stId,
                  sampleId: sample.id,
                  testId: cat.id,
                  status: 'PENDING',
                  isCalculated: cat.sampleType === 'محسوب' && effectivePrice === 0,
                  priceAtTime: effectivePrice,
                  costAtTime: effectiveCost,
                  refRangeLow: range.low,
                  refRangeHigh: range.high,
                  refRangeText: range.text ?? cat.refRangeText ?? null,
                  unit: cat.unit ?? null,
                },
              });
            }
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
          } else {
            // AUD-60: When adding tests on DEBT (credit), atomically record DebtRecord in the SAME transaction
            const addedDebt = Math.max(0, finalRemainingAmount - prevRemainingAmount);
            if (addedDebt > 0) {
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
                    type: 'DEBT',
                    amount: addedDebt,
                    paymentMethod: 'آجل',
                    notes: `إضافة فحوصات (${toAddIds.length}) بالدين للعينة #${sample.sampleNumber}`,
                    createdAt: now,
                  },
                });
              }
            }
          }

          const reopenStatus = ['READY', 'DELIVERED', 'COMPLETED', 'VERIFIED'].includes(sample.status)
            ? 'IN_PROGRESS'
            : sample.status;

          const nextAddOnReportVersion = postPrintLockActive
            ? Number(sample.reportVersion || 1) + 1
            : Number(sample.reportVersion || 1);
          const addOnReason = `إضافة فحوصات إلحاقية (Add-On) بعد الطباعة (${toAddIds.length})`;

          if (postPrintLockActive) {
            const addOnActor = hasActiveAuditActorScope() ? getAuditActor() : null;
            const addOnSnapshotPayload = {
              reportVersion: Number(sample.reportVersion || 1),
              status: sample.status,
              notes: sample.notes ?? null,
              printedAt: toIsoString(sample.printedAt),
              printCount: Number(sample.printCount || 0),
              verifiedAt: toIsoString(sample.verifiedAt),
              verifiedById: sample.verifiedById ?? null,
              patientAgeSnapshot: sample.patientAgeSnapshot ?? null,
              patientGenderSnapshot: sample.patientGenderSnapshot ?? null,
              tests: sample.tests
                .filter((row) => String(row.status || '').toUpperCase() !== 'CANCELLED')
                .map((row) => ({
                  sampleTestId: row.id,
                  testId: row.testId,
                  code: row.test?.code ?? null,
                  name: row.test?.name ?? null,
                  resultValue: row.resultValue ?? null,
                  unit: row.unit ?? row.test?.unit ?? null,
                  status: row.status,
                })),
            };
            const addOnChanges = toAddIds.map((tid) => {
              const cat = catalogTests.find((c) => c.id === tid);
              return {
                testId: tid,
                code: cat?.code ?? null,
                name: cat?.name ?? null,
                oldValue: null,
                newValue: 'ADD_ON_TEST',
                source: 'ADD_ON',
              };
            });
            await tx.sampleAmendment.create({
              data: {
                sampleId: sample.id,
                version: nextAddOnReportVersion,
                reason: addOnReason,
                previousSnapshotJson: JSON.stringify(addOnSnapshotPayload),
                changesJson: JSON.stringify(addOnChanges),
                amendedById: addOnActor?.userId ?? 'single_operator',
                amendedByName: addOnActor?.userName ?? 'مدير المختبر',
                createdAt: now,
              },
            });
          }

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
              ...(postPrintLockActive
                ? {
                    reportVersion: nextAddOnReportVersion,
                    lastAmendmentReason: addOnReason,
                  }
                : {}),
            },
          });

          const addedDay = toLocalDayString(sample.createdAt);
          if (addedDay) {
            await recomputeDailyTestUsageSummariesInTx(tx, [addedDay]);
          }

          // Fold audit log write into the SAME SQLite transaction (single fsync)
          await recordAuditLogInTx(tx, {
            action: postPrintLockActive ? 'AMEND' : 'UPDATE',
            entity: 'SAMPLE',
            entityId: sample.id,
            details: postPrintLockActive
              ? cashPayAmount > 0 && cashVoucherNumber != null
                ? `إضافة فحوصات إلحاقية (Add-On) بعد الطباعة (${toAddIds.length}) للعينة #${sample.sampleNumber} + قبض ${cashPayAmount} (سند #${cashVoucherNumber})`
                : `إضافة فحوصات إلحاقية (Add-On) بعد الطباعة (${toAddIds.length}) للعينة #${sample.sampleNumber}`
              : cashPayAmount > 0 && cashVoucherNumber != null
                ? `إضافة فحوصات (${toAddIds.length}) للعينة #${sample.sampleNumber} + قبض ${cashPayAmount} (سند #${cashVoucherNumber})`
                : `إضافة فحوصات (${toAddIds.length}) للعينة #${sample.sampleNumber}`,
          });
        }

        const refreshed = await tx.sample.findUniqueOrThrow({
          where: { id: sample.id },
          include: {
            patient: true,
            doctor: true,
            tests: { include: { test: { include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } } } } },
          },
        });

        // AUD-98: Atomically sync SampleTube rows inside the same transaction
        const tubeCatalogById = new Map<string, any>();
        for (const st of refreshed.tests || []) {
          if (st.test) {
            tubeCatalogById.set(st.test.id, {
              ...st.test,
              categoryUserEdited: catalogLocks.editedCategoryIds.has(st.test.id),
            });
          }
        }
        const syncedTubes = await syncSampleTubesInTx(tx, {
          sampleId: refreshed.id,
          sampleNumber: refreshed.sampleNumber,
          sampleTests: refreshed.tests,
          catalogById: tubeCatalogById,
          settings: tubeSettings,
        });

        return { refreshed, syncedTubes };
      }, SQLITE_TX_OPTIONS),
    'sample-add-tests'
  );

  if (!txOutcome) return null;
  invalidateSampleQueueStatsCache();
  bumpFinancialCacheVersion();

  const formatted = formatSampleRow(txOutcome.refreshed, undefined, catalogLocks);
  formatted.tubes = txOutcome.syncedTubes;
  if (params.includeDeltaCheck !== false) {
    await enrichSamplesWithDeltaCheckSql([formatted]);
  }
  return formatted;
}

/**
 * AUD-20 / AUD-56 / AUD-60 / AUD-98 / AUD-103:
 * - Soft-cancels (`status = 'CANCELLED'`) any SampleTest that already carries a resultValue or is
 *   VERIFIED (or belongs to a VERIFIED/DELIVERED sample) instead of hard-deleting it, preserving
 *   forensic clinical audit history. Unresulted PENDING tests may still be cleanly removed.
 * - Refunds deducted reagents, appends an immutable `REFUND` voucher if paidAmount exceeds the new
 *   net total, syncs SampleTube rows, updates DailyFinancialSummary & DailyTestUsageSummary, and
 *   records AuditLog all inside ONE atomic transaction.
 */
export async function removeSampleTestSql(sampleId: string, sampleTestId: string): Promise<any | null> {
  const client = await ensureDbReady();
  const now = new Date();
  const [tubeSettings, catalogLocks] = await Promise.all([
    getSettingsSql().catch(() => null),
    loadCatalogLockSets(client),
  ]);

  const txOutcome = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const sample = await tx.sample.findFirst({
          where: { id: String(sampleId), isDeleted: false },
          include: {
            patient: true,
            doctor: true,
            tests: { include: { test: true } },
          },
        });
        if (!sample) return null;

        if (isPostPrintLockEnabled(tubeSettings) && isSampleClinicallyLocked(sample)) {
          throw new SampleLockedError(sample.id, sample.sampleNumber);
        }

        const target = sample.tests.find(
          (st) =>
            String(st.status || '').toUpperCase() !== 'CANCELLED' &&
            (st.id === sampleTestId || st.testId === sampleTestId)
        );
        if (!target) return null;

        const sampleDay = toLocalDayString(sample.createdAt);
        const nowDay = toLocalDayString(now);
        const touchedDays = new Set<string>([sampleDay].filter(Boolean));

        await refundReagentsForSampleTestsInTx(
          tx,
          { sampleId: sample.id, sampleNumber: sample.sampleNumber },
          [target.id],
          'استرجاع تلقائي عند حذف الفحص من العينة'
        );

        const hasResultOrVerified =
          (target.resultValue != null && String(target.resultValue).trim() !== '') ||
          String(target.status || '').toUpperCase() === 'VERIFIED' ||
          sample.status === 'VERIFIED' ||
          sample.status === 'DELIVERED';

        let removalMode: 'CANCELLED' | 'DELETED' = 'DELETED';
        if (hasResultOrVerified) {
          removalMode = 'CANCELLED';
          const actorId = hasActiveAuditActorScope()
            ? (getAuditActor().userId ?? 'single_operator')
            : 'single_operator';
          await tx.sampleTest.update({
            where: { id: target.id },
            data: {
              status: 'CANCELLED',
              modifiedById: actorId,
              modifiedAt: now,
            },
          });
        } else {
          await tx.sampleTest.delete({ where: { id: target.id } });
        }

        const remainingTests = sample.tests.filter(
          (st) => st.id !== target.id && String(st.status || '').toUpperCase() !== 'CANCELLED'
        );
        const removedPrice = Number(target.priceAtTime ?? target.test?.price ?? 0);
        const nextPriceTotal = Math.max(0, Number(sample.priceTotal || 0) - removedPrice);
        const oldPaid = Math.max(0, Number(sample.paidAmount || 0));
        const fin = computeSampleFinancials({
          priceTotal: nextPriceTotal,
          discount: Math.min(nextPriceTotal, Number(sample.discount || 0)),
          discountPercent: sample.discountPercent,
          paidAmount: oldPaid,
          commissionPercent: sample.doctor?.commissionPercent || 0,
        });

        // If removing/cancelling the test caused an overpayment, record an immutable REFUND voucher
        const overpaymentRefund = Math.max(0, oldPaid - fin.paidAmount);
        let refundVoucherNumber: number | null = null;
        if (overpaymentRefund > 0) {
          touchedDays.add(nowDay);
          refundVoucherNumber = await allocateNextVoucherInTx(tx);
          await tx.financialTransaction.create({
            data: {
              voucherNumber: refundVoucherNumber,
              type: 'REFUND',
              category: 'استرداد حذف فحص',
              amount: overpaymentRefund,
              paymentMethod: sample.paymentMethod || 'نقداً',
              patientId: sample.patientId,
              sampleId: sample.id,
              doctorId: sample.doctorId ?? null,
              description: `استرداد فرق حذف فحص (${target.test?.code || target.test?.name || target.testId}) من العينة #${sample.sampleNumber}`,
              notes: `سند استرداد #${refundVoucherNumber}`,
              createdAt: now,
            },
          });
        }

        const nextStatus =
          remainingTests.length > 0 && isOrderComplete(remainingTests, {}) && sample.status === 'IN_PROGRESS'
            ? 'READY'
            : sample.status;

        const savedSample = await tx.sample.update({
          where: { id: sample.id },
          data: {
            status: nextStatus,
            priceTotal: fin.priceTotal,
            discount: fin.discount,
            paidAmount: fin.paidAmount,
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

        // AUD-98: Atomically sync SampleTube rows inside the same transaction
        const tubeCatalogById = new Map<string, any>();
        for (const st of savedSample.tests || []) {
          if (st.test) {
            tubeCatalogById.set(st.test.id, {
              ...st.test,
              categoryUserEdited: catalogLocks.editedCategoryIds.has(st.test.id),
            });
          }
        }
        const syncedTubes = await syncSampleTubesInTx(tx, {
          sampleId: savedSample.id,
          sampleNumber: savedSample.sampleNumber,
          sampleTests: savedSample.tests,
          catalogById: tubeCatalogById,
          settings: tubeSettings,
        });

        const daysArr = Array.from(touchedDays).filter(Boolean);
        if (daysArr.length > 0) {
          await recomputeDailyFinancialSummariesInTx(tx, daysArr);
          await recomputeDailyTestUsageSummariesInTx(tx, daysArr);
        }

        await requireClinicalAuditInTx(tx, {
          action: 'UPDATE',
          entity: 'SAMPLE',
          entityId: savedSample.id,
          details: {
            summary: `${removalMode === 'CANCELLED' ? 'إلغاء فحص بنتيجة' : 'حذف فحص'} (${target.test?.code || target.test?.name || target.testId}) من العينة #${savedSample.sampleNumber}${refundVoucherNumber ? ` + استرداد ${overpaymentRefund} (سند #${refundVoucherNumber})` : ''}`,
            sampleNumber: savedSample.sampleNumber,
            removalMode,
            overpaymentRefund,
            refundVoucherNumber,
            removedTest: {
              sampleTestId: target.id,
              testId: target.testId,
              code: target.test?.code ?? null,
              name: target.test?.name ?? null,
              oldValue: target.resultValue ?? null,
              oldStatus: target.status,
              priceAtTime: removedPrice,
            },
          },
        });

        return { savedSample, syncedTubes };
      }, SQLITE_TX_OPTIONS),
    'sample-remove-test'
  );

  if (!txOutcome) return null;
  invalidateSampleQueueStatsCache();
  bumpFinancialCacheVersion();

  const formatted = formatSampleRow(txOutcome.savedSample, undefined, catalogLocks);
  formatted.tubes = txOutcome.syncedTubes;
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
    () =>
      client.$transaction(async (tx) => {
        const st = await tx.sampleTest.findFirst({
          where: { id: String(sampleTestId), sampleId: String(sampleId) },
          include: { test: true },
        });
        if (!st) return null;
        const nextIncludePrevious = Boolean(includePrevious);
        const saved = await tx.sampleTest.update({
          where: { id: st.id },
          data: { includePrevious: nextIncludePrevious },
          include: { test: true },
        });
        await requireClinicalAuditInTx(tx, {
          action: 'UPDATE',
          entity: 'SAMPLE',
          entityId: String(sampleId),
          details: {
            summary: `تعديل إظهار النتيجة السابقة للفحص (${saved.test?.code || saved.testId})`,
            sampleTestId: saved.id,
            testId: saved.testId,
            code: saved.test?.code ?? null,
            oldData: { includePrevious: Boolean(st.includePrevious) },
            newData: { includePrevious: nextIncludePrevious },
          },
        });
        return saved;
      }, SQLITE_TX_OPTIONS),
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
  critHigh: number | null,
  lowExclusive = false,
  highExclusive = false
): { isAbnormal: boolean; isCritical: boolean } {
  const parsed = parseClinicalNumericValue(valStr);
  if (!parsed.isNumeric || parsed.value === null) {
    return { isAbnormal: false, isCritical: false };
  }
  const num = parsed.value;
  const op = parsed.operator;

  const isCritLow = op === '>' || op === '>=' ? false : critLow != null && num <= critLow;
  const isCritHigh = op === '<' || op === '<=' ? false : critHigh != null && num >= critHigh;
  const isCritical = isCritLow || isCritHigh;

  let isLow = false;
  let isHigh = false;
  if (op === '>') {
    isHigh = high != null && num >= high;
  } else if (op === '>=') {
    isHigh = high != null && (highExclusive ? num >= high : num > high);
  } else if (op === '<') {
    isLow = low != null && num <= low;
  } else if (op === '<=') {
    isLow = low != null && (lowExclusive ? num <= low : num < low);
  } else {
    isLow = low != null && (lowExclusive ? num <= low : num < low);
    isHigh = high != null && (highExclusive ? num >= high : num > high);
  }

  const isAbnormal = isCritical || isLow || isHigh;
  return { isAbnormal, isCritical };
}

async function applyDerivedClinicalCalculations(
  tx: Prisma.TransactionClient,
  sample: any,
  now: Date
): Promise<void> {
  const rows = await tx.sampleTest.findMany({
    where: { sampleId: sample.id, status: { not: 'CANCELLED' } },
    include: { test: { include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } } } },
  });

  const findSlot = (slot: Parameters<typeof matchLipidSlot>[1]) =>
    rows.find((st) => matchLipidSlot(st, slot));
  const parseVal = (st: any): number | null => {
    const parsed = parseClinicalNumericValue(st?.resultValue);
    return parsed.isNumeric && parsed.value !== null && !parsed.operator ? parsed.value : null;
  };
  const patientCtx = sample.patient
    ? {
        gender: sample.patient.gender,
        age: sample.patient.age,
        ageYears: sample.patient.ageYears,
        ageMonths: sample.patient.ageMonths,
        ageDays: sample.patient.ageDays,
        birthDate: sample.patient.birthDate,
        targetDate: sample.createdAt || now,
        clinicalContext: sample.clinicalContextJson ?? sample.clinicalContext ?? null,
      }
    : undefined;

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
    const measuredLipidUnits = [tcRow, hdlRow, tgRow]
      .filter((r) => parseVal(r) !== null)
      .map((r) => normalizeLipidUnit(r?.unit || r?.test?.unit));
    const hasUnitMismatch = new Set(measuredLipidUnits).size > 1;
    const unit = getLipidUnit(rows);
    const ldlOverrideVal =
      ldlRow && (ldlRow.isDirectOverride || (ldlRow.notes || '').includes('مباشر'))
        ? parseVal(ldlRow)
        : null;
    const panel = hasUnitMismatch
      ? {
          unit: normalizeLipidUnit(unit),
          ldl: { value: null, invalidReason: 'Not calculated (Lipid unit mismatch: mg/dL vs mmol/L)', isCalculated: true },
          vldl: { value: null, invalidReason: 'Not calculated (Lipid unit mismatch)', isCalculated: true },
          nonHdl: { value: null, isCalculated: true },
          tcHdlRatio: { value: null, isCalculated: true },
          ldlHdlRatio: { value: null, isCalculated: true },
        }
      : calculateLipidPanel(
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
        const valStr = String(calc.value);
        const cls = targetRow.test
          ? classifyResultRange(valStr, targetRow.test, patientCtx)
          : { isAbnormal: false };
        const critLow = (targetRow.test as any)?.criticalLow ?? null;
        const critHigh = (targetRow.test as any)?.criticalHigh ?? null;
        const isCritical =
          (critLow != null && calc.value <= critLow) || (critHigh != null && calc.value >= critHigh);
        await tx.sampleTest.update({
          where: { id: targetRow.id },
          data: {
            resultValue: valStr,
            status: 'COMPLETED',
            isCalculated: calc.isCalculated,
            isAbnormal: cls.isAbnormal || isCritical,
            isCritical,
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
            isCritical: false,
            enteredAt: now,
          },
        });
      } else if (calc.isCalculated && targetRow.isCalculated && targetRow.resultValue) {
        // Inputs were cleared or became invalid: clear stale derived value
        await tx.sampleTest.update({
          where: { id: targetRow.id },
          data: {
            resultValue: '',
            status: 'PENDING',
            isAbnormal: false,
            isCritical: false,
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
  const tbilRow = rows.find((st) => {
    const n = String(st.test?.name || '').toLowerCase();
    return !n.includes('ratio') && matchBili(st, ['TBIL', 'TSB', 'T.BIL', 'BIL-T'], ['total bilirubin']);
  });
  const dbilRow = rows.find((st) => {
    const n = String(st.test?.name || '').toLowerCase();
    return !n.includes('indirect') && !n.includes('ratio') && matchBili(st, ['DBIL', 'DIR-BIL', 'D.BIL', 'BIL-D'], ['direct bilirubin']);
  });
  const ibilRow = rows.find((st) =>
    matchBili(st, ['IBIL', 'INDIR-BIL', 'I.BIL', 'BIL-I'], ['indirect bilirubin'])
  );

  const tbVal = parseVal(tbilRow);
  const dbVal = parseVal(dbilRow);
  if (ibilRow && !ibilRow.isDirectOverride) {
    if (tbVal !== null && dbVal !== null) {
      const bili = calculateIndirectBilirubin(tbVal, dbVal);
      if (!bili.invalidReason && bili.value !== null) {
        const valStr = String(bili.value);
        const cls = ibilRow.test
          ? classifyResultRange(valStr, ibilRow.test, patientCtx)
          : { isAbnormal: false };
        const critLow = (ibilRow.test as any)?.criticalLow ?? null;
        const critHigh = (ibilRow.test as any)?.criticalHigh ?? null;
        const isCritical =
          (critLow != null && bili.value <= critLow) || (critHigh != null && bili.value >= critHigh);
        await tx.sampleTest.update({
          where: { id: ibilRow.id },
          data: {
            resultValue: valStr,
            status: 'COMPLETED',
            isCalculated: true,
            isAbnormal: cls.isAbnormal || isCritical,
            isCritical,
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
            isCritical: false,
          },
        });
      }
    } else if ((tbilRow || dbilRow) && ibilRow.isCalculated && ibilRow.resultValue) {
      await tx.sampleTest.update({
        where: { id: ibilRow.id },
        data: {
          resultValue: '',
          status: 'PENDING',
          isAbnormal: false,
          isCritical: false,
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
          : { low: 0.5, high: 2.0 };
        const low = resolved.low ?? 0.5;
        const high = resolved.high ?? 2.0;
        const highExclusive = resolved.high == null; // default "< 2.0" is strict upper bound matching clinicalIntelligence
        const critLow = (homaRow.test as any)?.criticalLow ?? null;
        const critHigh = (homaRow.test as any)?.criticalHigh ?? null;
        const { isAbnormal, isCritical } = evaluateAbnormalFlags(
          homaSummary.formattedValue,
          low,
          high,
          critLow,
          critHigh,
          false,
          highExclusive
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

  // 4. Unified Multi-Pass Clinical Formula Engine (eGFR, Globulin, A/G, Anion Gap, Corrected Ca/Na/AG,
  //    De Ritis, FIB-4, APRI, MELD, ALBI, TSAT/TIBC/UIBC, Urea<->BUN, BUN/Cr, Urea/Cr, UACR, UPCR,
  //    eAG, HbA1c-IFCC, HOMA-B/S, QUICKI, TyG, AIP, Sampson/Martin LDL, Remnant-C, TG/HDL, ApoB/A1,
  //    CK-MB RI, Mentzer/RDWI/Green-King/Shine-Lal, CRC/RPI/ARC, WBC-Corr, NLR/PLR/MLR/SII/SIRI,
  //    LH/FSH, FAI, Vermeulen Free/Bio Testo, ARR, Free/Total PSA, ROMA, Free Copper, Corrected Phenytoin, etc.)
  const handledIds = new Set<string>(
    [ldlRow, vldlRow, nonHdlRow, tcHdlRow, ldlHdlRow, ibilRow, ...homaRows]
      .filter(Boolean)
      .map((r: any) => String(r.id))
  );
  // Reload fresh rows so Pass 4 sees updated Lipid/Bilirubin/HOMA values for downstream formulas (e.g. Remnant-C, HOMA-S)
  const freshRows = await tx.sampleTest.findMany({
    where: { sampleId: sample.id, status: { not: 'CANCELLED' } },
    include: { test: { include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } } } },
  });
  const derivedMap = computeAllDerivedTests(
    freshRows.map((st: any) => ({
      ...st,
      key: String(st.id),
      value: st.resultValue,
      unit: st.unit || st.test?.unit || '',
    })),
    patientCtx
  );

  for (const st of freshRows) {
    if (handledIds.has(String(st.id))) continue;
    if (st.isDirectOverride) continue;
    const calc = derivedMap.get(String(st.id));
    if (!calc) continue;

    if (calc.formattedValue !== '' && !calc.isInvalidPlaceholder) {
      const cls = st.test
        ? classifyResultRange(calc.formattedValue, st.test, patientCtx)
        : { isAbnormal: false };
      const critLow = (st.test as any)?.criticalLow ?? null;
      const critHigh = (st.test as any)?.criticalHigh ?? null;
      const isCritical =
        calc.value !== null &&
        ((critLow != null && calc.value <= critLow) || (critHigh != null && calc.value >= critHigh));
      await tx.sampleTest.update({
        where: { id: st.id },
        data: {
          resultValue: calc.formattedValue,
          status: 'COMPLETED',
          isCalculated: true,
          isAbnormal: cls.isAbnormal || isCritical,
          isCritical,
          ...(calc.interpretation ? { interpretation: calc.interpretation } : {}),
          enteredAt: now,
        },
      });
    } else if (calc.isInvalidPlaceholder && calc.invalidReason) {
      await tx.sampleTest.update({
        where: { id: st.id },
        data: {
          resultValue: calc.formattedValue || calc.invalidReason,
          status: 'COMPLETED',
          isCalculated: true,
          isAbnormal: false,
          isCritical: false,
          enteredAt: now,
        },
      });
    } else if (calc.hasRequiredInputsInSample && st.isCalculated && st.resultValue) {
      await tx.sampleTest.update({
        where: { id: st.id },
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
  const derivedInMem = computeAllDerivedTests(
    (smp.tests || []).map((st: any) => ({
      ...st,
      key: String(st.id || st.testId),
      value: st.resultValue,
      unit: st.unit || st.test?.unit || '',
    })),
    smp.patient
      ? {
          gender: smp.patient.gender,
          age: smp.patient.ageYears ?? smp.patient.age,
          ageYears: smp.patient.ageYears ?? smp.patient.age,
          birthDate: smp.patient.birthDate,
        }
      : undefined
  );
  for (const st of smp.tests || []) {
    if (st.isDirectOverride) continue;
    const calc = derivedInMem.get(String(st.id || st.testId));
    if (!calc) continue;
    if (calc.formattedValue !== '') {
      st.resultValue = calc.formattedValue;
      st.status = 'COMPLETED';
      st.isCalculated = true;
      if (isHomaIrTest(st) && calc.value !== null) {
        st.isAbnormal = calc.value >= 2.0 || calc.value < 0.5;
      }
      if (calc.interpretation) st.interpretation = calc.interpretation;
    }
  }
  if (notes !== undefined) smp.notes = notes ?? undefined;
  if (markReady) smp.status = 'READY';
  return smp;
}

async function executeSaveOrAmendResultsSql(
  sampleId: string,
  input: {
    expectedResultTag?: string;
    conditionalWrite?: boolean;
    tests?: SaveSampleResultEntry[] | Record<string, SaveSampleResultEntry>;
    results?: SaveSampleResultEntry[] | Record<string, SaveSampleResultEntry>;
    markReady?: boolean;
    targetStatus?: string;
    enteredById?: string;
    notes?: string;
    clinicalContext?: SampleClinicalContext | string | null;
  },
  amendmentCtx: { reason: string } | null
): Promise<any | null> {
  const rawEntries = input.tests ?? input.results ?? [];
  const entries: SaveSampleResultEntry[] = Array.isArray(rawEntries)
    ? rawEntries
    : Object.entries(rawEntries).map(([key, val]) => ({ id: key, ...val }));

  const client = await ensureDbReady();
  const [lockSettings, catalogLocks] = await Promise.all([
    getSettingsSql().catch(() => null),
    loadCatalogLockSets(client),
  ]);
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

        // Check inside the transaction, including on SQLite retries. Never rebase an old
        // browser draft on a newer API lookup or on a later device import.
        if (input.expectedResultTag !== undefined && input.expectedResultTag !== resultTag(sample)) {
          throw Object.assign(new Error(staleResultMessage), { code: 'STALE_RESULTS', status: 412 });
        }
        const effectiveClinicalContextJson =
          input.clinicalContext !== undefined
            ? serializeSampleClinicalContext(input.clinicalContext)
            : ((sample as any).clinicalContextJson ?? null);
        const clinicalContextMutated =
          input.clinicalContext !== undefined &&
          effectiveClinicalContextJson !== ((sample as any).clinicalContextJson ?? null);

        // Batch 7B (AUD-31 / AUD-123): Block direct post-print / post-verification clinical edits.
        // Automatic writes and imported results always require a formal post-print
        // amendment. The existing setting also covers legacy direct manual edits.
        const protectPrintedResults =
          isPostPrintLockEnabled(lockSettings) || sample.tests.some((t) => t.isAutoImported);
        if (!amendmentCtx && protectPrintedResults && isSampleClinicallyLocked(sample)) {
          const explicitTarget =
            typeof input.targetStatus === 'string' ? input.targetStatus.trim().toUpperCase() : '';
          const prevStatusUpper = String(sample.status || '').toUpperCase();
          const isPureForwardStatusTransition =
            entries.length === 0 &&
            input.notes === undefined &&
            !clinicalContextMutated &&
            Boolean(explicitTarget) &&
            ((explicitTarget === 'DELIVERED' && prevStatusUpper !== 'REJECTED') ||
              (explicitTarget === 'VERIFIED' &&
                prevStatusUpper !== 'DELIVERED' &&
                prevStatusUpper !== 'REJECTED'));

          // Permit entering first-time results ONLY for newly added / previously blank Add-On tests
          // without altering any already-resulted test value or clinical sample notes.
          let isPureAddOnFirstEntry = false;
          if (!isPureForwardStatusTransition && entries.length > 0 && input.notes === undefined && !clinicalContextMutated) {
            let hasNewBlankEntry = false;
            let mutatesExistingResultedTest = false;
            for (const entry of entries) {
              const matched = sample.tests.find(
                (t) =>
                  (entry.sampleTestId && t.id === entry.sampleTestId) ||
                  (entry.id && (t.id === entry.id || t.testId === entry.id)) ||
                  (entry.testId && t.testId === entry.testId)
              );
              if (!matched) continue;
              const existingVal = String(matched.resultValue ?? '').trim();
              const incomingVal =
                entry.resultValue !== undefined
                  ? String(entry.resultValue ?? '').trim()
                  : existingVal;
              if (existingVal !== '') {
                const valueChanged = incomingVal !== existingVal;
                const notesChanged =
                  entry.notes !== undefined &&
                  String(entry.notes ?? '').trim() !== String(matched.notes ?? '').trim();
                if (valueChanged || notesChanged) {
                  mutatesExistingResultedTest = true;
                  break;
                }
              } else if (incomingVal !== '') {
                hasNewBlankEntry = true;
              }
            }
            isPureAddOnFirstEntry = hasNewBlankEntry && !mutatesExistingResultedTest;
          }

          if (!isPureForwardStatusTransition && !isPureAddOnFirstEntry) {
            throw new SampleLockedError(sample.id, sample.sampleNumber);
          }
        }

        const previousSnapshotPayload = amendmentCtx
          ? {
              reportVersion: Number(sample.reportVersion || 1),
              status: sample.status,
              notes: sample.notes ?? null,
              printedAt: toIsoString(sample.printedAt),
              printCount: Number(sample.printCount || 0),
              verifiedAt: toIsoString(sample.verifiedAt),
              verifiedById: sample.verifiedById ?? null,
              patientAgeSnapshot: sample.patientAgeSnapshot ?? null,
              patientGenderSnapshot: sample.patientGenderSnapshot ?? null,
              tests: sample.tests
                .filter((row) => String(row.status || '').toUpperCase() !== 'CANCELLED')
                .map((row) => ({
                  sampleTestId: row.id,
                  testId: row.testId,
                  code: row.test?.code ?? null,
                  name: row.test?.name ?? null,
                  resultValue: row.resultValue ?? null,
                  unit: row.unit ?? row.test?.unit ?? null,
                  refRangeLow: row.refRangeLow ?? null,
                  refRangeHigh: row.refRangeHigh ?? null,
                  refRangeText: row.refRangeText ?? null,
                  isAbnormal: Boolean(row.isAbnormal),
                  isCritical: Boolean(row.isCritical),
                  status: row.status,
                  notes: row.notes ?? null,
                  interpretation: row.interpretation ?? null,
                  enteredById: row.enteredById ?? null,
                  modifiedById: row.modifiedById ?? null,
                  verifiedById: row.verifiedById ?? null,
                })),
            }
          : null;

        const completedForDeduction: Array<{
          sampleTestId: string;
          testId: string;
          code: string | null;
          isCalculated: boolean;
        }> = [];
        const clearedForRefund: string[] = [];

        // AUD-33: Derive enteredById strictly from verified request audit actor whenever inside
        // an HTTP request scope — never trust client-supplied body.enteredById.
        const actorInfo = hasActiveAuditActorScope() ? getAuditActor() : null;
        const verifiedActorId = actorInfo
          ? (actorInfo.userId ?? 'single_operator')
          : (input.enteredById ?? null);
        const verifiedActorName = actorInfo?.userName ?? null;

        const initialSnapshotByTestId = new Map(
          sample.tests.map((row) => [
            row.id,
            {
              resultValue: row.resultValue ?? null,
              isAbnormal: Boolean(row.isAbnormal),
              isCritical: Boolean(row.isCritical),
              status: row.status,
              includePrevious: Boolean(row.includePrevious),
              testId: row.testId,
              code: row.test?.code ?? null,
            },
          ])
        );

        const auditedChanges: Array<{
          sampleTestId: string;
          testId: string;
          code: string | null;
          oldValue: string | null;
          newValue: string | null;
          oldFlag: { isAbnormal: boolean; isCritical: boolean };
          newFlag: { isAbnormal: boolean; isCritical: boolean };
          oldStatus: string;
          newStatus: string;
          oldIncludePrevious?: boolean;
          newIncludePrevious?: boolean;
          source: 'MANUAL' | 'DERIVED';
        }> = [];
        const manuallyAuditedIds = new Set<string>();

        for (const entry of entries) {
          const st = sample.tests.find(
            (row) =>
              row.id === entry.id ||
              row.id === entry.sampleTestId ||
              (entry.testId && row.testId === entry.testId)
          );
          if (!st) continue;

          const nextValue = entry.resultValue === undefined ? st.resultValue :
            emptyResult(entry.resultValue) ? '' : entry.resultValue;
          const hasValue = nextValue != null && String(nextValue).trim() !== '';
          // An explicit reset carries PENDING. HTTP resets also need the reviewed
          // revision. Internal formal amendments already carry a validated reason.
          const confirmedReset = entry.status === 'PENDING' && input.conditionalWrite !== false;
          const formalReset = amendmentCtx && input.conditionalWrite === undefined;
          if (String(st.resultValue ?? '').trim() && !hasValue && !confirmedReset && !formalReset) {
            throw Object.assign(new Error('لم تُمسح النتيجة المحفوظة. استخدم الحفظ اليدوي وأكّد المسح صراحةً.'), {
              code: 'RESULT_CLEAR_CONFIRMATION', status: 422,
            });
          }
          if (input.conditionalWrite === false && st.isAutoImported &&
              String(st.resultValue ?? '') !== String(nextValue ?? '') && !amendmentCtx) {
            throw Object.assign(new Error(staleResultMessage), { code: 'STALE_RESULTS', status: 412 });
          }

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

          const resolved = resolveDynamicReferenceRange(
            liveTest,
            {
              gender: sample.patient.gender,
              age: sample.patient.age,
              birthDate: sample.patient.birthDate,
              targetDate: sample.createdAt,
              clinicalContext: effectiveClinicalContextJson,
            },
            nextValue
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

          // A null bound is intentional for unresolved contexts and one-sided ranges.
          const low = liveHasCustomRangeOrText
            ? resolved.low
            : (st.refRangeLow ?? null);
          const high = liveHasCustomRangeOrText
            ? resolved.high
            : (st.refRangeHigh ?? null);
          const resolvedRangeText = liveHasCustomRangeOrText
            ? (resolved.text ?? st.test?.refRangeText ?? null)
            : (st.refRangeText ?? null);

          const nextTechNotes =
            entry.technicianNotes !== undefined
              ? (entry.technicianNotes ?? null)
              : st.technicianNotes;
          const manualFlagOverride = parseManualFlagOverride(nextTechNotes);

          const numericEvalFlags = hasValue
            ? evaluateAbnormalFlags(
                String(nextValue),
                low,
                high,
                st.test?.criticalLow ?? null,
                st.test?.criticalHigh ?? null,
                resolved.lowExclusive,
                resolved.highExclusive
              )
            : { isAbnormal: false, isCritical: false };

          const qualEval = hasValue
            ? evaluateQualitativeClinicalResult(String(nextValue), liveTest || st.test, {
                manualOverride: manualFlagOverride,
                technicianNotes: nextTechNotes,
              })
            : null;

          const customSimpleAbnormal = hasValue
            ? hasAbnormalCustomSimpleFormResult(String(nextValue))
            : false;

          const evalFlags = {
            isAbnormal:
              manualFlagOverride === 'ABNORMAL'
                ? true
                : manualFlagOverride === 'NORMAL'
                  ? false
                  : numericEvalFlags.isAbnormal || Boolean(qualEval?.isAbnormal) || customSimpleAbnormal,
            isCritical: numericEvalFlags.isCritical,
          };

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

          const nextIsAbnormal =
            numericEvalFlags.isCritical ||
            (entry.isAbnormal !== undefined ? Boolean(entry.isAbnormal) : evalFlags.isAbnormal);
          const nextIsCritical =
            evalFlags.isCritical || Boolean(entry.isCritical);
          const nextIncludePrevious =
            entry.includePrevious !== undefined
              ? Boolean(entry.includePrevious)
              : st.includePrevious;

          const hadExistingResult =
            st.resultValue != null && String(st.resultValue).trim() !== '';
          const isModifyingExistingResult =
            hadExistingResult &&
            ((st.resultValue ?? null) !== (nextValue ?? null) ||
              Boolean(st.isAbnormal) !== nextIsAbnormal ||
              Boolean(st.isCritical) !== nextIsCritical ||
              (entry.notes !== undefined && (entry.notes ?? null) !== st.notes) ||
              (entry.interpretation !== undefined &&
                (entry.interpretation ?? null) !== st.interpretation));
          const resolvedActorId = verifiedActorId ?? 'single_operator';
          const nextEnteredById = hadExistingResult
            ? (st.enteredById ?? resolvedActorId)
            : hasValue
              ? resolvedActorId
              : (st.enteredById ?? null);
          const nextEnteredAt = hadExistingResult
            ? (st.enteredAt ?? now)
            : hasValue
              ? now
              : st.enteredAt;
          const nextModifiedById = isModifyingExistingResult
            ? resolvedActorId
            : (st.modifiedById ?? null);
          const nextModifiedAt = isModifyingExistingResult ? now : (st.modifiedAt ?? null);
          const isTransitioningToVerified =
            (nextStatus === 'VERIFIED' ||
              (Boolean(amendmentCtx) && (sample.status === 'VERIFIED' || sample.status === 'DELIVERED'))) &&
            (st.status !== 'VERIFIED' || isModifyingExistingResult || !st.verifiedAt || Boolean(amendmentCtx));
          const nextVerifiedById = isTransitioningToVerified
            ? resolvedActorId
            : (st.verifiedById ?? null);
          const nextVerifiedAt = isTransitioningToVerified ? now : (st.verifiedAt ?? null);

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
              includePrevious: nextIncludePrevious,
              isDirectOverride:
                entry.isDirectOverride !== undefined
                  ? Boolean(entry.isDirectOverride)
                  : st.isDirectOverride,
              isAbnormal: nextIsAbnormal,
              isCritical: nextIsCritical,
              refRangeLow: low,
              refRangeHigh: high,
              refRangeText: resolvedRangeText,
              enteredById: nextEnteredById,
              enteredAt: nextEnteredAt,
              modifiedById: nextModifiedById,
              modifiedAt: nextModifiedAt,
              verifiedById: nextVerifiedById,
              verifiedAt: nextVerifiedAt,
            },
          });

          const oldVal = st.resultValue ?? null;
          const newVal = nextValue ?? null;
          if (
            oldVal !== newVal ||
            Boolean(st.isAbnormal) !== nextIsAbnormal ||
            Boolean(st.isCritical) !== nextIsCritical ||
            st.status !== nextStatus ||
            Boolean(st.includePrevious) !== nextIncludePrevious
          ) {
            manuallyAuditedIds.add(st.id);
            auditedChanges.push({
              sampleTestId: st.id,
              testId: st.testId,
              code: st.test?.code ?? null,
              oldValue: oldVal,
              newValue: newVal,
              oldFlag: { isAbnormal: Boolean(st.isAbnormal), isCritical: Boolean(st.isCritical) },
              newFlag: { isAbnormal: nextIsAbnormal, isCritical: nextIsCritical },
              oldStatus: st.status,
              newStatus: nextStatus,
              ...(Boolean(st.includePrevious) !== nextIncludePrevious
                ? {
                    oldIncludePrevious: Boolean(st.includePrevious),
                    newIncludePrevious: nextIncludePrevious,
                  }
                : {}),
              source: 'MANUAL',
            });
          }
        }

        if (clinicalContextMutated) {
          // Ensure tests not explicitly included in `entries` also re-evaluate against the new clinicalContext
          const touchedTestIds = new Set(entries.map((e) => e.id || e.sampleTestId || e.testId).filter(Boolean));
          for (const st of sample.tests) {
            if (touchedTestIds.has(st.id) || touchedTestIds.has(st.testId)) continue;
            const rawVal = st.resultValue != null ? String(st.resultValue).trim() : '';
            const resolved = resolveDynamicReferenceRange(
              st.test,
              {
                gender: sample.patient.gender,
                age: sample.patient.age,
                birthDate: sample.patient.birthDate,
                targetDate: sample.createdAt,
                clinicalContext: effectiveClinicalContextJson,
              },
              rawVal || undefined
            );
            const manualFlagOverride = parseManualFlagOverride(st.technicianNotes);
            const numericEvalFlags = rawVal
              ? evaluateAbnormalFlags(
                  rawVal,
                  resolved.low,
                  resolved.high,
                  st.test?.criticalLow ?? null,
                  st.test?.criticalHigh ?? null,
                  resolved.lowExclusive,
                  resolved.highExclusive
                )
              : { isAbnormal: false, isCritical: false };
            const qualEval = rawVal
              ? evaluateQualitativeClinicalResult(rawVal, st.test, {
                  manualOverride: manualFlagOverride,
                  technicianNotes: st.technicianNotes,
                })
              : null;
            const nextIsAbnormal =
              numericEvalFlags.isCritical ||
              (manualFlagOverride === 'ABNORMAL'
                ? true
                : manualFlagOverride === 'NORMAL'
                  ? false
                  : numericEvalFlags.isAbnormal || Boolean(qualEval?.isAbnormal));
            await tx.sampleTest.update({
              where: { id: st.id },
              data: {
                refRangeLow: resolved.low,
                refRangeHigh: resolved.high,
                refRangeText: resolved.text ?? st.test?.refRangeText ?? st.refRangeText ?? null,
                isAbnormal: nextIsAbnormal,
                isCritical: numericEvalFlags.isCritical,
              },
            });
          }
        }

        await applyDerivedClinicalCalculations(
          tx,
          { ...sample, clinicalContextJson: effectiveClinicalContextJson },
          now
        );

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

        // Capture any auto-derived/calculated changes (e.g. LDL, VLDL, Non-HDL, Indirect Bilirubin, HOMA-IR)
        for (const rt of refreshedTests) {
          if (manuallyAuditedIds.has(rt.id)) continue;
          const prev = initialSnapshotByTestId.get(rt.id);
          if (!prev) continue;
          const nextVal = rt.resultValue ?? null;
          if (
            prev.resultValue !== nextVal ||
            prev.isAbnormal !== Boolean(rt.isAbnormal) ||
            prev.isCritical !== Boolean(rt.isCritical)
          ) {
            auditedChanges.push({
              sampleTestId: rt.id,
              testId: rt.testId,
              code: rt.test?.code ?? prev.code,
              oldValue: prev.resultValue,
              newValue: nextVal,
              oldFlag: { isAbnormal: prev.isAbnormal, isCritical: prev.isCritical },
              newFlag: { isAbnormal: Boolean(rt.isAbnormal), isCritical: Boolean(rt.isCritical) },
              oldStatus: prev.status,
              newStatus: rt.status,
              source: 'DERIVED',
            });
          }
        }

        const activeRefreshedTests = refreshedTests.filter(
          (t) => String(t.status || '').toUpperCase() !== 'CANCELLED'
        );
        const allDone =
          activeRefreshedTests.length > 0 &&
          isOrderComplete(
            activeRefreshedTests.filter((t) => isBlockingOrderTest(t)),
            {}
          );

        let nextSampleStatus = sample.status;
        const explicitTargetStatus =
          typeof input.targetStatus === 'string' && input.targetStatus.trim()
            ? input.targetStatus.trim().toUpperCase()
            : '';

        if (explicitTargetStatus) {
          // AUD-98: Apply explicit requested status transition atomically in the SAME transaction
          nextSampleStatus = explicitTargetStatus;
        } else if (input.markReady || allDone) {
          // Never downgrade VERIFIED or DELIVERED samples back to READY/COMPLETED
          if (sample.status !== 'DELIVERED' && sample.status !== 'VERIFIED' && sample.status !== 'REJECTED') {
            nextSampleStatus = input.markReady ? 'READY' : 'COMPLETED';
          }
        } else if (activeRefreshedTests.some((t) => t.status === 'COMPLETED')) {
          if (sample.status === 'RECEIVED' || sample.status === 'PENDING') {
            nextSampleStatus = 'IN_PROGRESS';
          }
        }

        const verifierId = verifiedActorId ?? 'single_operator';
        const isVerifyingNow = nextSampleStatus === 'VERIFIED' && sample.status !== 'VERIFIED';
        const isDeliveringNow = nextSampleStatus === 'DELIVERED' && sample.status !== 'DELIVERED';
        const shouldFreezeDemographics =
          (isVerifyingNow || isDeliveringNow || Boolean(amendmentCtx)) &&
          (!sample.patientAgeSnapshot || !sample.patientGenderSnapshot);
        const frozenSnap = shouldFreezeDemographics
          ? buildPatientDemographicsSnapshot(sample.patient, sample.createdAt)
          : null;

        // Batch 3B (AUD-33): Stamp verifiedById / verifiedAt on active tests when sample transitions to VERIFIED
        if (isVerifyingNow) {
          await tx.sampleTest.updateMany({
            where: { sampleId: sample.id, status: { not: 'CANCELLED' } },
            data: {
              verifiedById: verifierId,
              verifiedAt: now,
            },
          });
        }

        const nextReportVersion = amendmentCtx
          ? Number(sample.reportVersion || 1) + 1
          : Number(sample.reportVersion || 1);

        if (amendmentCtx) {
          await tx.sampleAmendment.create({
            data: {
              sampleId: sample.id,
              version: nextReportVersion,
              reason: amendmentCtx.reason,
              previousSnapshotJson: JSON.stringify(previousSnapshotPayload),
              changesJson: JSON.stringify(auditedChanges),
              amendedById: verifierId,
              amendedByName: verifiedActorName,
              createdAt: now,
            },
          });
        }

        const savedSample = await tx.sample.update({
          where: { id: sample.id },
          data: {
            updatedAt: nextResultTimestamp(sample),
            status: nextSampleStatus,
            ...(nextSampleStatus === 'DELIVERED' ? { deliveredAt: sample.deliveredAt ?? now } : {}),
            ...(isVerifyingNow || (amendmentCtx && (nextSampleStatus === 'VERIFIED' || nextSampleStatus === 'DELIVERED'))
              ? {
                  verifiedAt: amendmentCtx ? now : (sample.verifiedAt ?? now),
                  verifiedById: amendmentCtx ? verifierId : (sample.verifiedById ?? verifierId),
                }
              : {}),
            ...(amendmentCtx
              ? {
                  reportVersion: nextReportVersion,
                  lastAmendmentReason: amendmentCtx.reason,
                }
              : {}),
            ...(frozenSnap
              ? {
                  patientAgeSnapshot: sample.patientAgeSnapshot ?? frozenSnap.ageSnapshot,
                  patientGenderSnapshot: sample.patientGenderSnapshot ?? frozenSnap.genderSnapshot,
                }
              : {}),
            notes: input.notes !== undefined ? (input.notes ?? null) : sample.notes,
            ...(input.clinicalContext !== undefined
              ? { clinicalContextJson: effectiveClinicalContextJson }
              : {}),
          },
          include: {
            patient: true,
            doctor: true,
            tests: {
              include: { test: { include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } } } },
            },
            amendments: { orderBy: { version: 'desc' } },
          },
        });

        await requireClinicalAuditInTx(tx, {
          action: amendmentCtx ? 'AMEND' : 'UPDATE',
          entity: 'SAMPLE',
          entityId: savedSample.id,
          details: {
            summary: amendmentCtx
              ? `تعديل رسمي للتقرير الطبي للعينة #${savedSample.sampleNumber} (إصدار #${nextReportVersion}) — السبب: ${amendmentCtx.reason}`
              : `حفظ نتائج تحاليل العينة #${savedSample.sampleNumber} (الحالة: ${savedSample.status})`,
            sampleNumber: savedSample.sampleNumber,
            previousStatus: sample.status,
            nextStatus: savedSample.status,
            ...(amendmentCtx
              ? {
                  reportVersion: nextReportVersion,
                  reason: amendmentCtx.reason,
                }
              : {}),
            changes: auditedChanges,
          },
        });

        return savedSample;
      }, SQLITE_TX_OPTIONS),
    amendmentCtx ? 'sample-amend-results' : 'sample-save-results'
  );

  if (!updated) {
    if (amendmentCtx) return null;
    const g = globalThis as any;
    const memSamples: any[] = Array.isArray(g.__labStore?.samples) ? g.__labStore.samples : [];
    const memSample = memSamples.find(
      (s) => s && (String(s.id) === String(sampleId) || String(s.sampleNumber) === String(sampleId))
    );
    if (!memSample) return null;
    applyResultsToInMemorySample(memSample, rawEntries, input.markReady, input.notes);
    return memSample;
  }
  invalidateSampleQueueStatsCache();

  const formatted = formatSampleRow(updated, undefined, catalogLocks);
  formatted.reagentAlerts = resultReagentAlerts;
  await enrichSamplesWithDeltaCheckSql([formatted]);
  return formatted;
}

export async function saveSampleResultsSql(
  sampleId: string,
  input: {
    tests?: SaveSampleResultEntry[] | Record<string, SaveSampleResultEntry>;
    results?: SaveSampleResultEntry[] | Record<string, SaveSampleResultEntry>;
    markReady?: boolean;
    targetStatus?: string;
    enteredById?: string;
    notes?: string;
    clinicalContext?: SampleClinicalContext | string | null;
    expectedResultTag?: string;
    conditionalWrite?: boolean;
  }
): Promise<any | null> {
  return executeSaveOrAmendResultsSql(sampleId, input, null);
}

/**
 * Batch 7B (AUD-31 / AUD-123): Formal post-print / post-verification report amendment.
 * Requires a documented reason (>= 5 chars), freezes full previous snapshot into SampleAmendment,
 * increments reportVersion, updates results atomically, and records an immutable AMEND audit row.
 */
export async function amendSampleResultsSql(
  sampleId: string,
  input: {
    reason: string;
    tests?: SaveSampleResultEntry[] | Record<string, SaveSampleResultEntry>;
    results?: SaveSampleResultEntry[] | Record<string, SaveSampleResultEntry>;
    targetStatus?: string;
    notes?: string;
    clinicalContext?: SampleClinicalContext | string | null;
    expectedResultTag?: string;
    conditionalWrite?: boolean;
  }
): Promise<any | null> {
  const cleanReason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (cleanReason.length < 5) {
    throw new InvalidAmendmentReasonError(
      'يجب إدخال سبب واضح ومفصل للتعديل الرسمي (5 أحرف على الأقل).'
    );
  }
  const rawEntries = input.tests ?? input.results ?? [];
  const hasEntries = Array.isArray(rawEntries)
    ? rawEntries.length > 0
    : rawEntries && typeof rawEntries === 'object' && Object.keys(rawEntries).length > 0;
  if (!hasEntries && input.notes === undefined && input.clinicalContext === undefined && !input.targetStatus) {
    throw new InvalidAmendmentReasonError(
      'يجب تحديد نتيجة واحدة على الأقل أو ملاحظة لتعديلها ضمن التقرير المنقّح.',
      'EMPTY_AMENDMENT'
    );
  }
  return executeSaveOrAmendResultsSql(sampleId, input, { reason: cleanReason });
}

/**
 * Batch 7B (AUD-31 / AUD-123): Marks a sample report as printed, increments printCount,
 * stamps printedAt, freezes patientAgeSnapshot/patientGenderSnapshot on first print,
 * and writes an immutable REPORT_PRINTED audit row.
 */
export async function markSamplePrintedSql(
  sampleId: string,
  opts?: {
    source?: string;
    section?: string;
    paperSize?: string;
    hidePrevious?: boolean;
    customReportDate?: string;
  }
): Promise<any | null> {
  const client = await ensureDbReady();
  const now = new Date();
  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.sample.findFirst({
          where: { id: String(sampleId), isDeleted: false },
          include: { patient: true, doctor: true },
        });
        if (!existing) return null;

        const needsSnap = !existing.patientAgeSnapshot || !existing.patientGenderSnapshot;
        const snap = needsSnap
          ? buildPatientDemographicsSnapshot(existing.patient, existing.createdAt)
          : null;

        const saved = await tx.sample.update({
          where: { id: existing.id },
          data: {
            printedAt: existing.printedAt ?? now,
            printCount: { increment: 1 },
            ...(snap
              ? {
                  patientAgeSnapshot: existing.patientAgeSnapshot ?? snap.ageSnapshot,
                  patientGenderSnapshot: existing.patientGenderSnapshot ?? snap.genderSnapshot,
                }
              : {}),
          },
          include: {
            patient: true,
            doctor: true,
            tests: {
              include: { test: { include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } } } },
            },
            amendments: { orderBy: { version: 'desc' } },
          },
        });

        await requireClinicalAuditInTx(tx, {
          action: 'REPORT_PRINTED',
          entity: 'SAMPLE',
          entityId: saved.id,
          details: {
            summary: `طباعة التقرير الطبي للعينة #${saved.sampleNumber} (الطبعة #${saved.printCount}، إصدار #${saved.reportVersion})`,
            sampleNumber: saved.sampleNumber,
            printCount: saved.printCount,
            reportVersion: saved.reportVersion,
            source: opts?.source || 'direct',
            section: opts?.section || 'all',
            paperSize: opts?.paperSize || 'A4',
            ...(opts?.hidePrevious !== undefined ? { hidePrevious: Boolean(opts.hidePrevious) } : {}),
            ...(opts?.customReportDate ? { customReportDate: opts.customReportDate } : {}),
          },
        });

        return saved;
      }, SQLITE_TX_OPTIONS),
    'sample-mark-printed'
  );

  if (!updated) return null;
  invalidateSampleQueueStatsCache();
  const catalogLocks = await loadCatalogLockSets(client);
  return formatSampleRow(updated, undefined, catalogLocks);
}

/**
 * Batch 7B (AUD-31 / AUD-123): Marks a sample report as delivered (e.g. WhatsApp share or desk handover),
 * transitions status to DELIVERED, freezes demographic snapshots if not yet frozen,
 * and writes an immutable REPORT_DELIVERED audit row.
 */
export async function markSampleDeliveredSql(
  sampleId: string,
  opts?: {
    channel?: string;
    recipient?: string;
  }
): Promise<any | null> {
  const client = await ensureDbReady();
  const now = new Date();
  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.sample.findFirst({
          where: { id: String(sampleId), isDeleted: false },
          include: { patient: true, doctor: true },
        });
        if (!existing) return null;

        const needsSnap = !existing.patientAgeSnapshot || !existing.patientGenderSnapshot;
        const snap = needsSnap
          ? buildPatientDemographicsSnapshot(existing.patient, existing.createdAt)
          : null;
        const nextStatus = existing.status === 'REJECTED' ? 'REJECTED' : 'DELIVERED';

        const saved = await tx.sample.update({
          where: { id: existing.id },
          data: {
            status: nextStatus,
            deliveredAt: existing.deliveredAt ?? now,
            ...(snap
              ? {
                  patientAgeSnapshot: existing.patientAgeSnapshot ?? snap.ageSnapshot,
                  patientGenderSnapshot: existing.patientGenderSnapshot ?? snap.genderSnapshot,
                }
              : {}),
          },
          include: {
            patient: true,
            doctor: true,
            tests: {
              include: { test: { include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } } } },
            },
            amendments: { orderBy: { version: 'desc' } },
          },
        });

        await requireClinicalAuditInTx(tx, {
          action: 'REPORT_DELIVERED',
          entity: 'SAMPLE',
          entityId: saved.id,
          details: {
            summary: `تسليم التقرير الطبي للعينة #${saved.sampleNumber} عبر ${opts?.channel || 'DIRECT'} (إصدار #${saved.reportVersion})`,
            sampleNumber: saved.sampleNumber,
            channel: opts?.channel || 'DIRECT',
            reportVersion: saved.reportVersion,
          },
        });

        return saved;
      }, SQLITE_TX_OPTIONS),
    'sample-mark-delivered'
  );

  if (!updated) return null;
  invalidateSampleQueueStatsCache();
  const catalogLocks = await loadCatalogLockSets(client);
  return formatSampleRow(updated, undefined, catalogLocks);
}

export async function rejectSampleSql(
  sampleId: string,
  params: { reason: string; notes?: string; rejectedBy?: string }
): Promise<any | null> {
  const client = await ensureDbReady();
  const lockSettings = await getSettingsSql().catch(() => null);
  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.sample.findFirst({
          where: { id: String(sampleId), isDeleted: false },
          include: { tests: { select: { id: true } } },
        });
        if (!existing) return null;

        if (isPostPrintLockEnabled(lockSettings) && isSampleClinicallyLocked(existing)) {
          throw new SampleLockedError(existing.id, existing.sampleNumber);
        }

        const stIds = (existing.tests || []).map((t) => t.id);
        if (stIds.length > 0) {
          await refundReagentsForSampleTestsInTx(
            tx,
            { sampleId: existing.id, sampleNumber: existing.sampleNumber },
            stIds,
            'استرجاع تلقائي عند رفض العينة'
          );
        }

        const savedRejected = await tx.sample.update({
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

        const rejectedDay = toLocalDayString(savedRejected.createdAt);
        if (rejectedDay) {
          await recomputeDailyFinancialSummariesInTx(tx, [rejectedDay]);
          await recomputeDailyTestUsageSummariesInTx(tx, [rejectedDay]);
        }

        await requireClinicalAuditInTx(tx, {
          action: 'STATUS_CHANGE',
          entity: 'SAMPLE',
          entityId: savedRejected.id,
          details: `رفض العينة #${savedRejected.sampleNumber}: ${params.reason}`,
        });

        return savedRejected;
      }, SQLITE_TX_OPTIONS),
    'sample-reject'
  );

  if (!updated) return null;
  invalidateSampleQueueStatsCache();
  bumpFinancialCacheVersion();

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
        const saved = await tx.sample.update({
          where: { id: existing.id },
          data: { criticalCallLogsJson: JSON.stringify(nextLogs) },
          include: {
            patient: true,
            doctor: true,
            tests: { include: { test: true } },
          },
        });
        await requireClinicalAuditInTx(tx, {
          action: 'UPDATE',
          entity: 'SAMPLE',
          entityId: saved.id,
          details: `توثيق تبليغ قيمة حرجة (${newLog.testName}: ${newLog.resultValue}) للطبيب ${newLog.physicianName}`,
        });
        return saved;
      }, SQLITE_TX_OPTIONS),
    'sample-critical-call-log'
  );

  if (!updated) return null;

  const catalogLocks = await loadCatalogLockSets(client);
  return { sample: formatSampleRow(updated, undefined, catalogLocks), log: newLog };
}
