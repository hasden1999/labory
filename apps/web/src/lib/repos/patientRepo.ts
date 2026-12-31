import crypto from 'crypto';
import { PrismaClient } from '@prisma/client';
import {
  normalizeArabic,
  normalizePhone,
  recomputeDailyFinancialSummariesInTx,
  recomputeDailyTestUsageSummariesInTx,
  toEpochMs,
  toLocalDayString,
} from '../dbMigration';
import { SQLITE_TX_OPTIONS, withSqliteRetry } from '../sqliteLock';
import { requireClinicalAuditInTx } from '../auditContext';
import { recordAuditLogSql } from './auditRepo';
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
  toIsoString,
} from './dbMode';
import { refundReagentsForSampleTestsInTx } from './inventoryRepo';
import { allocateNextVoucherInTx } from './sampleRepo';
import {
  buildFtsMatchStringFromTokens,
  escapeFts5TrigramQuery,
  escapeSqlLike,
  nextLexPrefix,
} from './normalization';

export interface ListPatientsFilter {
  page?: number;
  limit?: number;
  search?: string;
  onlyWithDebt?: boolean;
  referringDoctorId?: string;
}

export interface SearchPatientsOptions {
  limit?: number;
}

interface PatientAggregateStats {
  visitCount: number;
  totalBilled: number;
  totalPaid: number;
  outstandingDebt: number;
  lastVisitDate: string | null;
}

function formatPatientBase(row: any): any {
  return {
    id: String(row.id),
    name: String(row.name || ''),
    phone: row.phone ?? null,
    age: row.age != null ? Number(row.age) : null,
    ageMonths: row.ageMonths != null ? Number(row.ageMonths) : null,
    ageDays: row.ageDays != null ? Number(row.ageDays) : null,
    birthDate: toIsoString(row.birthDate),
    birthDateEstimated: row.birthDateEstimated != null ? Boolean(row.birthDateEstimated) : false,
    gender: row.gender ?? 'ذكر',
    referringDoctorId: row.referringDoctorId ?? null,
    referringDoctorName: row.referringDoctorName ?? row.referringDoctor?.name ?? null,
    companyName: row.companyName ?? null,
    address: row.address ?? null,
    notes: row.notes ?? null,
    isDeleted: Boolean(row.isDeleted),
    createdAt: toIsoString(row.createdAt) || new Date().toISOString(),
    updatedAt: toIsoString(row.updatedAt),
  };
}

function formatPriorVisit(sample: any): any {
  return {
    id: String(sample.id),
    sampleNumber: Number(sample.sampleNumber),
    status: String(sample.status || 'RECEIVED'),
    createdAt: toIsoString(sample.createdAt) || new Date().toISOString(),
    referringDoctorName: sample.referringDoctorName ?? null,
    priceTotal: Number(sample.priceTotal ?? 0),
    discount: Number(sample.discount ?? 0),
    paidAmount: Number(sample.paidAmount ?? 0),
    remainingAmount: Number(sample.remainingAmount ?? 0),
    tests: Array.isArray(sample.tests)
      ? sample.tests.map((st: any) => ({
          id: String(st.id),
          testId: String(st.testId),
          testName: st.test?.name || '',
          arabicName: st.test?.arabicName ?? null,
          code: st.test?.code ?? null,
          unit: st.unit ?? st.test?.unit ?? null,
          resultValue: st.resultValue ?? null,
          isAbnormal: Boolean(st.isAbnormal),
          isCritical: Boolean(st.isCritical),
          status: String(st.status || 'PENDING'),
          notes: st.notes ?? null,
        }))
      : [],
  };
}

/**
 * Fetches aggregate visit/debt stats and up to 5 recent visits per patient
 * in bounded SQL queries (zero N+1 loops).
 */
async function hydratePatientsBatch(client: PrismaClient, rows: any[]): Promise<any[]> {
  if (!rows || rows.length === 0) return [];
  const ids = rows.map((r) => String(r.id));
  const placeholders = ids.map(() => '?').join(',');

  const [aggRows, rankedSampleIds] = await withSqliteRetry(
    () =>
      Promise.all([
        client.$queryRawUnsafe<
          Array<{
            patientId: string;
            visitCount: number | bigint;
            totalBilled: number | null;
            totalPaid: number | null;
            outstandingDebt: number | null;
            lastVisitMs: number | string | null;
          }>
        >(
          `SELECT
             "patientId" AS patientId,
             COUNT(*) AS visitCount,
             SUM(MAX(0, COALESCE("priceTotal", 0) - COALESCE("discount", 0))) AS totalBilled,
             SUM(COALESCE("paidAmount", 0)) AS totalPaid,
             SUM(MAX(0, COALESCE("remainingAmount", 0))) AS outstandingDebt,
             MAX(
               CASE
                 WHEN typeof("createdAt") IN ('integer', 'real') THEN CAST("createdAt" AS REAL)
                 ELSE unixepoch("createdAt") * 1000.0
               END
             ) AS lastVisitMs
           FROM "Sample"
           WHERE "isDeleted" = 0
             AND "patientId" IN (${placeholders})
           GROUP BY "patientId";`,
          ...ids
        ),
        client.$queryRawUnsafe<Array<{ id: string }>>(
          `SELECT "id" FROM (
             SELECT
               "id",
               ROW_NUMBER() OVER (
                 PARTITION BY "patientId"
                 ORDER BY "createdAt" DESC, "sampleNumber" DESC
               ) AS rn
             FROM "Sample"
             WHERE "isDeleted" = 0
               AND "patientId" IN (${placeholders})
           )
           WHERE rn <= 5;`,
          ...ids
        ),
      ]),
    'patient-batch-stats'
  );

  const statsMap = new Map<string, PatientAggregateStats>();
  for (const a of aggRows || []) {
    const ms = Number(a.lastVisitMs);
    statsMap.set(String(a.patientId), {
      visitCount: Number(a.visitCount || 0),
      totalBilled: Number(a.totalBilled || 0),
      totalPaid: Number(a.totalPaid || 0),
      outstandingDebt: Math.max(0, Number(a.outstandingDebt || 0)),
      lastVisitDate: Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null,
    });
  }

  const recentIds = (rankedSampleIds || []).map((r) => String(r.id));
  const recentSamples =
    recentIds.length > 0
      ? await withSqliteRetry(
          () =>
            client.sample.findMany({
              where: { id: { in: recentIds } },
              include: {
                tests: {
                  include: { test: true },
                },
              },
              orderBy: [{ createdAt: 'desc' }, { sampleNumber: 'desc' }],
            }),
          'patient-batch-recent-samples'
        )
      : [];

  const visitsByPatient = new Map<string, any[]>();
  for (const s of recentSamples) {
    const pid = String(s.patientId);
    const arr = visitsByPatient.get(pid) || [];
    arr.push(s);
    visitsByPatient.set(pid, arr);
  }

  return rows.map((row) => {
    const pid = String(row.id);
    const stats = statsMap.get(pid) || {
      visitCount: 0,
      totalBilled: 0,
      totalPaid: 0,
      outstandingDebt: 0,
      lastVisitDate: null,
    };
    const prior = (visitsByPatient.get(pid) || []).slice(0, 5);
    const latest = prior[0];

    const lastTestIds: string[] = [];
    const lastTestNames: string[] = [];
    if (latest && Array.isArray(latest.tests)) {
      for (const st of latest.tests) {
        if (st.testId) lastTestIds.push(String(st.testId));
        const label = st.test?.name || st.test?.code;
        if (label) lastTestNames.push(String(label));
      }
    }

    const abnormalList: string[] = [];
    for (const s of prior) {
      for (const st of s.tests || []) {
        if (st.isAbnormal || st.isCritical) {
          const flag = st.test?.code || st.test?.name;
          if (flag) abnormalList.push(String(flag));
        }
      }
    }

    return {
      ...formatPatientBase(row),
      visitCount: stats.visitCount,
      totalBilled: stats.totalBilled,
      totalPaid: stats.totalPaid,
      outstandingDebt: stats.outstandingDebt,
      lastVisitDate: stats.lastVisitDate,
      lastTestIds,
      lastTestNames,
      abnormalFlags: Array.from(new Set(abnormalList)),
      priorVisits: prior.map(formatPriorVisit),
    };
  });
}

function matchesSearchTokens(candidate: any, normQ: string, rawQ: string, digitsQ: string): boolean {
  const tokens = normQ.split(/\s+/).filter(Boolean);
  const normName = normalizeArabic(String(candidate.name || ''));
  const rawName = String(candidate.name || '').toLowerCase();
  const idLower = String(candidate.id || '').toLowerCase();
  const normPhone = normalizePhone(candidate.phone) || '';
  const rawPhone = String(candidate.phone || '').toLowerCase();

  if (idLower === rawQ.toLowerCase() || idLower.startsWith(rawQ.toLowerCase())) return true;
  if (digitsQ.length >= 2 && (normPhone.includes(digitsQ) || rawPhone.includes(rawQ.toLowerCase()))) return true;
  if (rawName.includes(rawQ.toLowerCase())) return true;
  if (tokens.length > 0 && tokens.every((tk) => normName.includes(tk))) return true;
  return false;
}

export async function findPatientSql(id: string): Promise<any | null> {
  if (!id) return null;

  const client = await ensureReadOnlyDbReady();
  const row = await withSqliteRetry(
    () =>
      client.patient.findFirst({
        where: { id: String(id), isDeleted: false },
        include: { referringDoctor: true },
      }),
    'patient-find-by-id'
  );
  if (!row) return null;
  const hydrated = await hydratePatientsBatch(client, [row]);
  return hydrated[0] || null;
}

export async function getPatientDetailSql(id: string): Promise<any | null> {
  if (!id) return null;

  const client = await ensureReadOnlyDbReady();
  const row = await withSqliteRetry(
    () =>
      client.patient.findFirst({
        where: { id: String(id), isDeleted: false },
        include: { referringDoctor: true },
      }),
    'patient-detail-lookup'
  );
  if (!row) return null;

  const [aggRows, samples] = await Promise.all([
    withSqliteRetry(
      () =>
        client.$queryRaw<Array<{
          patientId: string;
          totalVisits: number | bigint;
          totalBilled: number | null;
          totalPaid: number | null;
          lastVisitAt: string | null;
        }>>`
          SELECT
            patientId,
            COUNT(*) AS totalVisits,
            COALESCE(SUM(priceTotal), 0) AS totalBilled,
            COALESCE(SUM(paidAmount), 0) AS totalPaid,
            MAX(createdAt) AS lastVisitAt
          FROM Sample
          WHERE isDeleted = 0 AND patientId = ${row.id}
          GROUP BY patientId
        `,
      'patient-detail-agg'
    ),
    withSqliteRetry(
      () =>
        client.sample.findMany({
          where: { patientId: row.id, isDeleted: false },
          include: {
            doctor: true,
            tests: { include: { test: true } },
          },
          orderBy: [{ createdAt: 'desc' }, { sampleNumber: 'desc' }],
          take: 50,
        }),
      'patient-detail-samples'
    ),
  ]);

  const agg = aggRows[0];
  const mappedSamples = samples.map((s) => ({
    id: s.id,
    sampleNumber: s.sampleNumber,
    patientId: s.patientId,
    doctorId: s.doctorId,
    doctor: s.doctor
      ? {
          id: s.doctor.id,
          name: s.doctor.name,
          phone: s.doctor.phone ?? null,
          specialty: s.doctor.specialty ?? null,
        }
      : null,
    referringDoctorName: s.referringDoctorName ?? s.doctor?.name ?? null,
    companyName: s.companyName ?? null,
    status: s.status,
    isUrgent: Boolean(s.isUrgent),
    priceTotal: Number(s.priceTotal || 0),
    discount: Number(s.discount || 0),
    discountPercent: Number(s.discountPercent || 0),
    paidAmount: Number(s.paidAmount || 0),
    remainingAmount: Number(s.remainingAmount || 0),
    paymentStatus: s.paymentStatus ?? null,
    paymentMethod: s.paymentMethod,
    notes: s.notes ?? null,
    clinicalContextJson: s.clinicalContextJson ?? null,
    printedAt: toIsoString(s.printedAt),
    printCount: Number(s.printCount ?? 0),
    verifiedAt: toIsoString(s.verifiedAt),
    reportVersion: Number(s.reportVersion ?? 1),
    lastAmendmentReason: s.lastAmendmentReason ?? null,
    createdAt: toIsoString(s.createdAt),
    updatedAt: toIsoString(s.updatedAt),
    tests: (s.tests || []).map((st) => ({
      id: st.id,
      testId: st.testId,
      resultValue: st.resultValue,
      isAbnormal: Boolean(st.isAbnormal),
      isCritical: Boolean(st.isCritical),
      isAutoImported: Boolean(st.isAutoImported),
      isDirectOverride: Boolean(st.isDirectOverride),
      technicianNotes: st.technicianNotes ?? null,
      notes: st.notes ?? null,
      status: st.status,
      priceAtTime: Number(st.priceAtTime || 0),
      unit: st.unit ?? st.test?.unit ?? null,
      refRangeLow: st.refRangeLow,
      refRangeHigh: st.refRangeHigh,
      refRangeText: st.refRangeText,
      test: st.test,
    })),
  }));

  const priorVisits = mappedSamples.slice(0, 5).map(formatPriorVisit);
  const latestVisit = priorVisits[0];
  const abnormalSet = new Set<string>();
  for (const visit of priorVisits) {
    for (const st of visit.tests || []) {
      if (st.isAbnormal || st.isCritical) {
        const flag = st.code || st.testName;
        if (flag) abnormalSet.add(String(flag));
      }
    }
  }
  const totalBilled = Number(agg?.totalBilled ?? 0);
  const totalPaid = Number(agg?.totalPaid ?? 0);

  return {
    ...formatPatientBase(row),
    totalVisits: Number(agg?.totalVisits ?? mappedSamples.length),
    totalBilled,
    totalPaid,
    balanceDue: Math.max(0, totalBilled - totalPaid),
    lastVisitAt: agg?.lastVisitAt ? toIsoString(agg.lastVisitAt) : (mappedSamples[0]?.createdAt ?? null),
    lastTestIds: latestVisit ? latestVisit.tests.map((t: any) => t.testId) : [],
    lastTestNames: latestVisit ? latestVisit.tests.map((t: any) => t.testName) : [],
    abnormalFlags: Array.from(abnormalSet),
    priorVisits,
    samples: mappedSamples,
  };
}

/**
 * High-speed autocomplete patient search:
 * - < 2 chars -> []
 * - 2 chars -> indexed normalizedName/normalizedPhone prefix range first, bounded recent fallback only if needed
 * - >= 3 chars -> indexed prefix + clean patient_fts trigram index (never combined with OR LIKE)
 * Hydrates ONLY the deduplicated top `limit` matching patients (never over-hydrating 3x).
 */
export async function searchPatientsSql(
  query: string,
  options: SearchPatientsOptions = {}
): Promise<any[]> {
  const rawQ = String(query || '').trim();
  if (rawQ.length < 2) return [];

  const limit = clampLimit(options.limit, 7, 25);
  const normQ = normalizeArabic(rawQ);
  const digitsQ = normalizePhone(rawQ) || '';
  const tokens = normQ.split(/\s+/).filter(Boolean);
  const client = await ensureReadOnlyDbReady();
  const hasFts = await isPatientFtsAvailable(client);

  const candidateIds: string[] = [];
  const seenIds = new Set<string>();
  const addId = (id: unknown) => {
    const sid = id ? String(id) : '';
    if (sid && !seenIds.has(sid)) {
      seenIds.add(sid);
      candidateIds.push(sid);
    }
  };

  if (rawQ.toLowerCase().startsWith('pat-')) {
    // AUD-79: Bounded primary-key range subquery prevents Patient_isDeleted_createdAt_idx scan
    const idPrefixRows = await withSqliteRetry(
      () =>
        client.$queryRawUnsafe<Array<{ id: string }>>(
          `SELECT "id" FROM (
             SELECT "id", "isDeleted"
             FROM "Patient"
             WHERE "id" >= ? AND "id" < ?
             ORDER BY "id" ASC
             LIMIT 50
           )
           WHERE "isDeleted" = 0
           LIMIT 10;`,
          rawQ,
          nextLexPrefix(rawQ)
        ),
      'patient-search-id-prefix'
    );
    for (const r of idPrefixRows || []) addId(r.id);
  }

  if (digitsQ.length >= 2) {
    // Indexed prefix range scan on Patient_isDeleted_normalizedPhone_idx (zero full-table LIKE scan)
    const phonePrefixRows = await withSqliteRetry(
      () =>
        client.$queryRawUnsafe<Array<{ id: string }>>(
          `SELECT "id" FROM "Patient"
           WHERE "isDeleted" = 0
             AND "normalizedPhone" >= ? AND "normalizedPhone" < ?
           LIMIT 20;`,
          digitsQ,
          nextLexPrefix(digitsQ)
        ),
      'patient-search-phone-prefix'
    );
    for (const r of phonePrefixRows || []) addId(r.id);

    // Iraqi numbers are commonly typed without leading 0 (e.g. 770... -> 0770...)
    if (!digitsQ.startsWith('0') && candidateIds.length < limit) {
      const zeroPrefix = `0${digitsQ}`;
      const zeroPhoneRows = await withSqliteRetry(
        () =>
          client.$queryRawUnsafe<Array<{ id: string }>>(
            `SELECT "id" FROM "Patient"
             WHERE "isDeleted" = 0
               AND "normalizedPhone" >= ? AND "normalizedPhone" < ?
             LIMIT 20;`,
            zeroPrefix,
            nextLexPrefix(zeroPrefix)
          ),
        'patient-search-phone-zero-prefix'
      );
      for (const r of zeroPhoneRows || []) addId(r.id);
    }

    // For >=3 digit substrings (e.g. last 4 digits of a phone), use clean FTS5 trigram index
    if (digitsQ.length >= 3 && candidateIds.length < limit && hasFts) {
      try {
        const ftsPhoneRows = await withSqliteRetry(
          () =>
            client.$queryRawUnsafe<Array<{ id: string }>>(
              `SELECT p."id"
               FROM "patient_fts" f
               JOIN "Patient" p ON p.rowid = f.rowid
               WHERE "patient_fts" MATCH ?
                 AND p."isDeleted" = 0
               LIMIT 30;`,
              escapeFts5TrigramQuery(digitsQ)
            ),
          'patient-search-phone-fts5'
        );
        for (const r of ftsPhoneRows || []) addId(r.id);
      } catch {
        // Ignore FTS error and rely on bounded fallback below if needed
      }
    }

    // Bounded recent-window fallback ONLY when indexed prefix & FTS found zero hits
    if (candidateIds.length === 0) {
      const likeDigits = `%${escapeSqlLike(digitsQ)}%`;
      const boundedPhoneRows = await withSqliteRetry(
        () =>
          client.$queryRawUnsafe<Array<{ id: string }>>(
            `SELECT "id" FROM (
               SELECT "id", "normalizedPhone", "phone"
               FROM "Patient"
               WHERE "isDeleted" = 0
               ORDER BY "createdAt" DESC
               LIMIT 3000
             )
             WHERE "normalizedPhone" LIKE ? ESCAPE '\\' OR "phone" LIKE ? ESCAPE '\\'
             LIMIT 20;`,
            likeDigits,
            likeDigits
          ),
        'patient-search-phone-bounded-fallback'
      );
      for (const r of boundedPhoneRows || []) addId(r.id);
    }
  }

  const isPureDigitsQuery =
    digitsQ.length >= 2 && digitsQ.length >= rawQ.replace(/[\s\-+()]/g, '').length;

  if (!isPureDigitsQuery && normQ.length >= 1) {
    // Fast O(log N) prefix range on Patient_isDeleted_normalizedName_idx
    const upperBound = nextLexPrefix(normQ);
    const prefixLimit = Math.max(limit * 3, 24);
    const prefixRows = await withSqliteRetry(
      () =>
        client.$queryRawUnsafe<Array<{ id: string }>>(
          `SELECT "id" FROM "Patient"
           WHERE "isDeleted" = 0
             AND "normalizedName" >= ? AND "normalizedName" < ?
           LIMIT ?;`,
          normQ,
          upperBound,
          prefixLimit
        ),
      'patient-search-norm-prefix'
    );
    for (const r of prefixRows || []) addId(r.id);
  }

  if (!isPureDigitsQuery && normQ.length >= 3 && hasFts && candidateIds.length < Math.max(limit * 2, 16)) {
    const ftsQuery = buildFtsMatchStringFromTokens(tokens);
    if (ftsQuery) {
      try {
        const ftsRows = await withSqliteRetry(
          () =>
            client.$queryRawUnsafe<Array<{ id: string }>>(
              `SELECT p."id"
               FROM "patient_fts" f
               JOIN "Patient" p ON p.rowid = f.rowid
               WHERE "patient_fts" MATCH ?
                 AND p."isDeleted" = 0
               LIMIT 40;`,
              ftsQuery
            ),
          'patient-search-fts5'
        );
        for (const r of ftsRows || []) addId(r.id);
      } catch {
        // Fallback safely below if patient_fts is unavailable
      }
    }
  }

  // Bounded fallback ONLY when needed:
  // - 2-char Arabic queries with < limit prefix hits (checks newest 3000 active patients via index, <3ms even at 200K!)
  // - >=3-char queries only when FTS5 is unavailable or returned 0 candidates
  const needsBoundedTextFallback =
    !isPureDigitsQuery &&
    ((normQ.length < 3 && candidateIds.length < limit) ||
      (normQ.length >= 3 && (!hasFts || candidateIds.length === 0)));

  if (needsBoundedTextFallback) {
    const likeNorm = `%${escapeSqlLike(normQ || rawQ)}%`;
    const likeRaw = `%${escapeSqlLike(rawQ)}%`;
    const likeRows = await withSqliteRetry(
      () =>
        client.$queryRawUnsafe<Array<{ id: string }>>(
          `SELECT "id" FROM (
             SELECT "id", "normalizedName", "name"
             FROM "Patient"
             WHERE "isDeleted" = 0
             ORDER BY "createdAt" DESC
             LIMIT 3000
           )
           WHERE "normalizedName" LIKE ? ESCAPE '\\' OR "name" LIKE ? ESCAPE '\\'
           LIMIT 25;`,
          likeNorm,
          likeRaw
        ),
      'patient-search-like-bounded-fallback'
    );
    for (const r of likeRows || []) addId(r.id);
  }

  if (candidateIds.length === 0) return [];

  const fetched = await withSqliteRetry(
    () =>
      client.patient.findMany({
        where: { id: { in: candidateIds.slice(0, 40) }, isDeleted: false },
        include: { referringDoctor: true },
      }),
    'patient-search-fetch-rows'
  );

  const filtered = fetched.filter((p) => matchesSearchTokens(p, normQ, rawQ, digitsQ));
  filtered.sort((a, b) => {
    const aNorm = a.normalizedName || normalizeArabic(a.name || '');
    const bNorm = b.normalizedName || normalizeArabic(b.name || '');
    const aStarts = normQ ? (aNorm.startsWith(normQ) ? 0 : 1) : 1;
    const bStarts = normQ ? (bNorm.startsWith(normQ) ? 0 : 1) : 1;
    if (aStarts !== bStarts) return aStarts - bStarts;
    return b.createdAt.getTime() - a.createdAt.getTime();
  });

  // Deduplicate legacy duplicate Patient rows BEFORE hydrating so we hydrate ONLY `limit` matching patients
  // (e.g. 7 patients instead of 21 patients x 5 samples = 105 samples).
  const normalizeGenderBucket = (g: unknown): string => {
    const s = String(g || '').trim().toLowerCase();
    if (s === 'female' || s === 'f' || s === 'أنثى' || s === 'انثى') return 'F';
    if (s === 'male' || s === 'm' || s === 'ذكر') return 'M';
    return '';
  };

  const isSamePatientIdentity = (a: any, b: any): boolean => {
    const aName = normalizeArabic(a.name || '');
    const bName = normalizeArabic(b.name || '');
    if (!aName || aName !== bName) return false;
    const aPhone = normalizePhone(a.phone) || '';
    const bPhone = normalizePhone(b.phone) || '';
    if (aPhone && bPhone) return aPhone === bPhone;
    const aGender = normalizeGenderBucket(a.gender);
    const bGender = normalizeGenderBucket(b.gender);
    if (aGender && bGender && aGender !== bGender) return false;
    const aAge = a.age != null ? Number(a.age) : null;
    const bAge = b.age != null ? Number(b.age) : null;
    if (aAge !== null && bAge !== null && Math.abs(aAge - bAge) > 2) return false;
    return true;
  };

  const identityGroups: any[][] = [];
  for (const row of filtered) {
    const groupIdx = identityGroups.findIndex((grp) => isSamePatientIdentity(grp[0], row));
    if (groupIdx === -1) {
      if (identityGroups.length >= limit) continue;
      identityGroups.push([row]);
    } else if (identityGroups[groupIdx].length < 2) {
      identityGroups[groupIdx].push(row);
    }
  }

  const rowsToHydrate = identityGroups.flat();
  if (rowsToHydrate.length === 0) return [];

  const hydrated = await hydratePatientsBatch(client, rowsToHydrate);
  const hydratedById = new Map<string, any>(hydrated.map((h) => [String(h.id), h]));

  const deduped: any[] = [];
  for (const grp of identityGroups) {
    const members = grp
      .map((r) => hydratedById.get(String(r.id)))
      .filter(Boolean);
    if (members.length === 0) continue;
    let merged = members[0];
    for (let i = 1; i < members.length; i++) {
      const cand = members[i];
      const mergedVisits = Number(merged.visitCount || 0) + Number(cand.visitCount || 0);
      const mergedDebt = Number(merged.outstandingDebt || 0) + Number(cand.outstandingDebt || 0);
      const preferred = Number(cand.visitCount || 0) > Number(merged.visitCount || 0) ? cand : merged;
      const other = preferred === cand ? merged : cand;
      const combinedPrior = [...(preferred.priorVisits || []), ...(other.priorVisits || [])]
        .sort((a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
        .slice(0, 5);
      merged = {
        ...preferred,
        phone: preferred.phone || other.phone || null,
        age: preferred.age ?? other.age ?? null,
        visitCount: mergedVisits,
        outstandingDebt: mergedDebt,
        priorVisits: combinedPrior,
      };
    }
    deduped.push(merged);
  }

  return deduped.slice(0, limit);
}

interface ActivePatientCountCache {
  dbUrl: string;
  maxRowId: number;
  epoch: number;
  count: number;
  expiresAt: number;
}

let _activePatientCountCache: ActivePatientCountCache | null = null;

/**
 * Queries paginated patients directly from SQLite (clamped 1..200 per page) with batched visit stats.
 */
export async function listPatientsPagedSql(filter: ListPatientsFilter = {}): Promise<{
  patients: any[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> {
  const page = clampPage(filter.page, 1);
  const limit = clampLimit(filter.limit, 50, 200);
  const offset = (page - 1) * limit;

  const client = await ensureReadOnlyDbReady();
  const baseClauses: string[] = ['p."isDeleted" = 0'];
  const baseParams: any[] = [];

  if (filter.referringDoctorId) {
    baseClauses.push('p."referringDoctorId" = ?');
    baseParams.push(String(filter.referringDoctorId));
  }

  if (filter.onlyWithDebt) {
    // AUD-75: Inverted partial-index subquery hits Sample_unpaid_patient_covering_idx / Sample_unpaid_debt_idx
    baseClauses.push(
      `p."id" IN (SELECT DISTINCT s."patientId" FROM "Sample" s WHERE s."isDeleted" = 0 AND s."remainingAmount" > 0 AND s."status" != 'REJECTED' AND s."patientId" IS NOT NULL)`
    );
  }

  const resolveFastUnfilteredPatientTotal = async (): Promise<number> => {
    const dbUrl = process.env.DATABASE_URL || '';
    const epoch = getEntityCountCacheEpoch();
    const maxRows = await client.$queryRawUnsafe<Array<{ maxId: number | bigint | null }>>(
      'SELECT COALESCE(MAX(rowid), 0) AS maxId FROM "Patient";'
    );
    const maxRowId = Number(maxRows?.[0]?.maxId || 0);
    if (
      maxRowId > 50_000 &&
      _activePatientCountCache &&
      _activePatientCountCache.dbUrl === dbUrl &&
      _activePatientCountCache.maxRowId === maxRowId &&
      _activePatientCountCache.epoch === epoch &&
      Date.now() < _activePatientCountCache.expiresAt
    ) {
      return _activePatientCountCache.count;
    }
    const countRows = await client.$queryRawUnsafe<Array<{ total: number | bigint }>>(
      'SELECT COUNT(*) AS total FROM "Patient" p WHERE p."isDeleted" = 0;'
    );
    const count = Number(countRows?.[0]?.total || 0);
    if (maxRowId > 50_000) {
      _activePatientCountCache = {
        dbUrl,
        maxRowId,
        epoch,
        count,
        expiresAt: Date.now() + 10 * 60_000,
      };
    }
    return count;
  };

  const runPagedWhere = async (whereSql: string, params: any[]) => {
    const [countRows, idRows] = await withSqliteRetry(
      () =>
        Promise.all([
          client.$queryRawUnsafe<Array<{ total: number | bigint }>>(
            `SELECT COUNT(*) AS total FROM "Patient" p WHERE ${whereSql};`,
            ...params
          ),
          client.$queryRawUnsafe<Array<{ id: string }>>(
            `SELECT p."id" FROM "Patient" p
             WHERE ${whereSql}
             ORDER BY p."createdAt" DESC, p."id" DESC
             LIMIT ? OFFSET ?;`,
            ...params,
            limit,
            offset
          ),
        ]),
      'patient-paged-query'
    );
    return {
      total: Number(countRows?.[0]?.total || 0),
      pageIds: (idRows || []).map((r) => String(r.id)),
    };
  };

  const rawQ = String(filter.search || '').trim();
  let total = 0;
  let pageIds: string[] = [];

  if (!rawQ) {
    if (filter.onlyWithDebt) {
      const docClause = filter.referringDoctorId ? 'AND p."referringDoctorId" = ?' : '';
      const docParams = filter.referringDoctorId ? [String(filter.referringDoctorId)] : [];
      const fastDebtRes = await withSqliteRetry(
        () =>
          Promise.all([
            filter.referringDoctorId
              ? client.$queryRawUnsafe<Array<{ total: number | bigint }>>(
                  `SELECT COUNT(*) AS total
                   FROM (
                     SELECT DISTINCT s."patientId" AS patientId
                     FROM "Sample" s INDEXED BY "Sample_unpaid_patient_covering_idx"
                     WHERE s."isDeleted" = 0
                       AND s."remainingAmount" > 0
                       AND s."status" != 'REJECTED'
                       AND s."patientId" IS NOT NULL
                   ) u
                   JOIN "Patient" p ON p."id" = u.patientId
                   WHERE p."isDeleted" = 0 ${docClause};`,
                  ...docParams
                )
              : client.$queryRawUnsafe<Array<{ total: number | bigint }>>(
                  `SELECT COUNT(*) AS total
                   FROM (
                     SELECT DISTINCT s."patientId" AS patientId
                     FROM "Sample" s INDEXED BY "Sample_unpaid_patient_covering_idx"
                     WHERE s."isDeleted" = 0
                       AND s."remainingAmount" > 0
                       AND s."status" != 'REJECTED'
                       AND s."patientId" IS NOT NULL
                   ) u
                   WHERE u.patientId NOT IN (
                     SELECT "id" FROM "Patient" WHERE "isDeleted" = 1
                   );`
                ),
            client.$queryRawUnsafe<Array<{ id: string }>>(
              `SELECT p."id"
               FROM "Patient" p
               WHERE p."isDeleted" = 0
                 ${docClause}
                 AND EXISTS (
                   SELECT 1
                   FROM "Sample" s INDEXED BY "Sample_unpaid_patient_covering_idx"
                   WHERE s."patientId" = p."id"
                     AND s."isDeleted" = 0
                     AND s."remainingAmount" > 0
                     AND s."status" != 'REJECTED'
                 )
               ORDER BY p."createdAt" DESC, p."id" DESC
               LIMIT ? OFFSET ?;`,
              ...docParams,
              limit,
              offset
            ),
          ]),
        'patient-paged-debt-covering'
      ).catch(() => null);

      if (fastDebtRes) {
        total = Number(fastDebtRes[0]?.[0]?.total || 0);
        pageIds = (fastDebtRes[1] || []).map((r) => String(r.id));
      } else {
        const res = await runPagedWhere(baseClauses.join(' AND '), baseParams);
        total = res.total;
        pageIds = res.pageIds;
      }
    } else if (!filter.referringDoctorId) {
      const [fastTotal, idRows] = await withSqliteRetry(
        () =>
          Promise.all([
            resolveFastUnfilteredPatientTotal(),
            client.$queryRawUnsafe<Array<{ id: string }>>(
              `SELECT p."id" FROM "Patient" p
               WHERE p."isDeleted" = 0
               ORDER BY p."createdAt" DESC, p."id" DESC
               LIMIT ? OFFSET ?;`,
              limit,
              offset
            ),
          ]),
        'patient-paged-unfiltered'
      );
      total = fastTotal;
      pageIds = (idRows || []).map((r) => String(r.id));
    } else {
      const res = await runPagedWhere(baseClauses.join(' AND '), baseParams);
      total = res.total;
      pageIds = res.pageIds;
    }
  } else {
    const normQ = normalizeArabic(rawQ);
    const digitsQ = normalizePhone(rawQ) || '';
    const tokens = normQ.split(/\s+/).filter(Boolean);
    const ftsQuery = normQ.length >= 3 ? buildFtsMatchStringFromTokens(tokens) : null;
    const hasFts = await isPatientFtsAvailable(client);
    const isPureDigits =
      digitsQ.length >= 2 && digitsQ.length >= rawQ.replace(/[\s\-+()]/g, '').length;

    if (rawQ.toLowerCase().startsWith('pat-')) {
      // AUD-79: Materialized primary-key prefix range avoids scanning Patient_isDeleted_createdAt_idx
      const pkWhere = baseClauses.join(' AND ');
      const [countRows, idRows] = await withSqliteRetry(
        () =>
          Promise.all([
            client.$queryRawUnsafe<Array<{ total: number | bigint }>>(
              `WITH pk_hits AS MATERIALIZED (
                 SELECT "id" FROM "Patient"
                 WHERE "id" >= ? AND "id" < ?
                 ORDER BY "id" ASC
                 LIMIT 500
               )
               SELECT COUNT(*) AS total
               FROM pk_hits h
               JOIN "Patient" p ON p."id" = h."id"
               WHERE ${pkWhere};`,
              rawQ,
              nextLexPrefix(rawQ),
              ...baseParams
            ),
            client.$queryRawUnsafe<Array<{ id: string }>>(
              `WITH pk_hits AS MATERIALIZED (
                 SELECT "id" FROM "Patient"
                 WHERE "id" >= ? AND "id" < ?
                 ORDER BY "id" ASC
                 LIMIT 500
               )
               SELECT p."id"
               FROM pk_hits h
               JOIN "Patient" p ON p."id" = h."id"
               WHERE ${pkWhere}
               ORDER BY p."createdAt" DESC, p."id" DESC
               LIMIT ? OFFSET ?;`,
              rawQ,
              nextLexPrefix(rawQ),
              ...baseParams,
              limit,
              offset
            ),
          ]),
        'patient-paged-pk-prefix'
      );
      total = Number(countRows?.[0]?.total || 0);
      pageIds = (idRows || []).map((r) => String(r.id));
    } else if (isPureDigits) {
      // Indexed prefix range on normalizedPhone first (uses Patient_isDeleted_normalizedPhone_idx)
      const phoneClauses = [...baseClauses];
      const phoneParams = [...baseParams];
      if (!digitsQ.startsWith('0')) {
        const z = `0${digitsQ}`;
        phoneClauses.push(
          '((p."normalizedPhone" >= ? AND p."normalizedPhone" < ?) OR (p."normalizedPhone" >= ? AND p."normalizedPhone" < ?))'
        );
        phoneParams.push(digitsQ, nextLexPrefix(digitsQ), z, nextLexPrefix(z));
      } else {
        phoneClauses.push('(p."normalizedPhone" >= ? AND p."normalizedPhone" < ?)');
        phoneParams.push(digitsQ, nextLexPrefix(digitsQ));
      }
      let res = await runPagedWhere(phoneClauses.join(' AND '), phoneParams);

      // If prefix had 0 hits and >=3 digits, use pure FTS5 trigram match on phone (no OR LIKE)
      if (res.total === 0 && digitsQ.length >= 3 && hasFts) {
        const ftsClauses = [
          ...baseClauses,
          'p.rowid IN (SELECT rowid FROM "patient_fts" WHERE "patient_fts" MATCH ?)',
        ];
        res = await runPagedWhere(ftsClauses.join(' AND '), [
          ...baseParams,
          escapeFts5TrigramQuery(digitsQ),
        ]);
      }
      total = res.total;
      pageIds = res.pageIds;
    } else if (ftsQuery && hasFts) {
      // Pure FTS5 query (NEVER combined with OR LIKE, which would defeat SQLite's FTS5 plan!)
      const shortTokens = tokens.filter((t) => t.length > 0 && t.length < 3);
      const ftsSubquery =
        shortTokens.length === 0
          ? 'p.rowid IN (SELECT rowid FROM "patient_fts" WHERE "patient_fts" MATCH ? ORDER BY rowid DESC LIMIT 2500)'
          : 'p.rowid IN (SELECT rowid FROM "patient_fts" WHERE "patient_fts" MATCH ?)';
      const ftsClauses = [...baseClauses, ftsSubquery];
      const ftsParams = [...baseParams, ftsQuery];
      // If multi-word query includes extra 1-2 char tokens, filter them with AND (not OR)
      for (const st of shortTokens) {
        ftsClauses.push('p."normalizedName" LIKE ? ESCAPE \'\\\'');
        ftsParams.push(`%${escapeSqlLike(st)}%`);
      }
      const res = await runPagedWhere(ftsClauses.join(' AND '), ftsParams);
      total = res.total;
      pageIds = res.pageIds;
    } else if (normQ.length >= 1 && normQ.length < 3) {
      // 1-2 char Arabic/text query: indexed normalizedName prefix range first
      const prefixClauses = [
        ...baseClauses,
        'p."normalizedName" >= ? AND p."normalizedName" < ?',
      ];
      let res = await runPagedWhere(prefixClauses.join(' AND '), [
        ...baseParams,
        normQ,
        nextLexPrefix(normQ),
      ]);
      // Only if prefix yields zero matches, fall back to bounded recent scan
      if (res.total === 0) {
        const boundedClauses = [
          ...baseClauses,
          `p."id" IN (
             SELECT "id" FROM (
               SELECT "id", "normalizedName", "name"
               FROM "Patient"
               WHERE "isDeleted" = 0
               ORDER BY "createdAt" DESC
               LIMIT 3000
             )
             WHERE "normalizedName" LIKE ? ESCAPE '\\' OR "name" LIKE ? ESCAPE '\\'
           )`,
        ];
        res = await runPagedWhere(boundedClauses.join(' AND '), [
          ...baseParams,
          `%${escapeSqlLike(normQ)}%`,
          `%${escapeSqlLike(rawQ)}%`,
        ]);
      }
      total = res.total;
      pageIds = res.pageIds;
    } else {
      // Fallback only when patient_fts is missing on an isolated test schema
      const likeClauses = [
        ...baseClauses,
        '(p."normalizedName" LIKE ? ESCAPE \'\\\' OR p."name" LIKE ? ESCAPE \'\\\')',
      ];
      const res = await runPagedWhere(likeClauses.join(' AND '), [
        ...baseParams,
        `%${escapeSqlLike(normQ || rawQ)}%`,
        `%${escapeSqlLike(rawQ)}%`,
      ]);
      total = res.total;
      pageIds = res.pageIds;
    }
  }

  if (pageIds.length === 0) {
    return {
      patients: [],
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  const rows = await withSqliteRetry(
    () =>
      client.patient.findMany({
        where: { id: { in: pageIds } },
        include: { referringDoctor: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    'patient-paged-rows'
  );

  const hydrated = await hydratePatientsBatch(client, rows);
  return {
    patients: hydrated,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

export async function createPatientSql(data: Record<string, any>): Promise<any> {
  const name = String(data?.name || '').trim();
  if (!name) throw new Error('اسم المريض مطلوب');

  const client = await ensureDbReady();
  const id = data.id ? String(data.id) : `pat-${crypto.randomUUID()}`;
  const phone = data.phone ? String(data.phone).trim() : null;
  const birthMs = toEpochMs(data.birthDate);
  let referringDoctorName = data.referringDoctorName ?? null;
  const referringDoctorId = data.referringDoctorId ? String(data.referringDoctorId) : null;

  const created = await withSqliteRetry(
    async () => {
      if (referringDoctorId && !referringDoctorName) {
        const doc = await client.referringDoctor.findUnique({
          where: { id: referringDoctorId },
          select: { name: true },
        });
        if (doc) referringDoctorName = doc.name;
      }

      return client.patient.create({
        data: {
          id,
          name,
          normalizedName: normalizeArabic(name),
          phone,
          normalizedPhone: normalizePhone(phone),
          age: data.age != null && data.age !== '' ? Math.trunc(Number(data.age)) : null,
          ageMonths: data.ageMonths != null && data.ageMonths !== '' ? Math.trunc(Number(data.ageMonths)) : null,
          ageDays: data.ageDays != null && data.ageDays !== '' ? Math.trunc(Number(data.ageDays)) : null,
          birthDate: birthMs != null ? new Date(birthMs) : null,
          birthDateEstimated: data.birthDateEstimated != null ? Boolean(data.birthDateEstimated) : false,
          gender: data.gender ? String(data.gender) : 'ذكر',
          referringDoctorId,
          referringDoctorName,
          companyName: data.companyName ?? null,
          address: data.address ?? null,
          notes: data.notes ?? null,
          isDeleted: false,
        },
        include: { referringDoctor: true },
      });
    },
    'patient-create'
  );

  await recordAuditLogSql({
    action: 'CREATE',
    entity: 'PATIENT',
    entityId: created.id,
    details: `تسجيل مريض جديد: ${created.name}`,
  });

  bumpEntityCountCacheEpoch();

  return {
    ...formatPatientBase(created),
    visitCount: 0,
    totalBilled: 0,
    totalPaid: 0,
    outstandingDebt: 0,
    lastVisitDate: null,
    lastTestIds: [],
    lastTestNames: [],
    abnormalFlags: [],
    priorVisits: [],
  };
}

export async function updatePatientSql(id: string, data: Record<string, any>): Promise<any | null> {
  const client = await ensureDbReady();
  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.patient.findFirst({ where: { id: String(id), isDeleted: false } });
        if (!existing) return null;

        const patch: Record<string, any> = {};
        if (data.name !== undefined) {
          const nextName = String(data.name).trim();
          patch.name = nextName;
          patch.normalizedName = normalizeArabic(nextName);
        }
        if (data.phone !== undefined) {
          const nextPhone = data.phone ? String(data.phone).trim() : null;
          patch.phone = nextPhone;
          patch.normalizedPhone = normalizePhone(nextPhone);
        }
        if (data.age !== undefined) patch.age = data.age != null && data.age !== '' ? Math.trunc(Number(data.age)) : null;
        if (data.ageMonths !== undefined) {
          patch.ageMonths = data.ageMonths != null && data.ageMonths !== '' ? Math.trunc(Number(data.ageMonths)) : null;
        }
        if (data.ageDays !== undefined) {
          patch.ageDays = data.ageDays != null && data.ageDays !== '' ? Math.trunc(Number(data.ageDays)) : null;
        }
        if (data.birthDate !== undefined) {
          const bMs = toEpochMs(data.birthDate);
          patch.birthDate = bMs != null ? new Date(bMs) : null;
        }
        if (data.birthDateEstimated !== undefined) patch.birthDateEstimated = Boolean(data.birthDateEstimated);
        if (data.gender !== undefined) patch.gender = data.gender ? String(data.gender) : 'ذكر';
        if (data.referringDoctorId !== undefined) patch.referringDoctorId = data.referringDoctorId || null;
        if (data.referringDoctorName !== undefined) patch.referringDoctorName = data.referringDoctorName ?? null;
        if (data.companyName !== undefined) patch.companyName = data.companyName ?? null;
        if (data.address !== undefined) patch.address = data.address ?? null;
        if (data.notes !== undefined) patch.notes = data.notes ?? null;

        const saved = await tx.patient.update({
          where: { id: existing.id },
          data: patch,
          include: { referringDoctor: true },
        });

        const trackedFields = [
          'name',
          'phone',
          'age',
          'ageMonths',
          'ageDays',
          'birthDate',
          'birthDateEstimated',
          'gender',
          'referringDoctorId',
          'referringDoctorName',
          'companyName',
          'address',
          'notes',
        ] as const;
        const oldData: Record<string, any> = {};
        const newData: Record<string, any> = {};
        for (const field of trackedFields) {
          const prevRaw = (existing as any)[field];
          const nextRaw = (saved as any)[field];
          const prevVal = prevRaw instanceof Date ? prevRaw.toISOString() : prevRaw ?? null;
          const nextVal = nextRaw instanceof Date ? nextRaw.toISOString() : nextRaw ?? null;
          if (prevVal !== nextVal) {
            oldData[field] = prevVal;
            newData[field] = nextVal;
          }
        }

        await requireClinicalAuditInTx(tx, {
          action: 'UPDATE',
          entity: 'PATIENT',
          entityId: saved.id,
          details: {
            summary: `تعديل بيانات المريض: ${saved.name}`,
            oldData,
            newData,
          },
        });

        return saved;
      }, SQLITE_TX_OPTIONS),
    'patient-update'
  );

  if (!updated) return null;
  bumpSampleRepoCacheVersion();

  const hydrated = await hydratePatientsBatch(client, [updated]);
  return hydrated[0] || formatPatientBase(updated);
}

/**
 * AUD-56 / AUD-60 / AUD-99: Atomically soft-deletes a patient and all active samples, refunds
 * deducted reagents for every active sample, appends immutable `REFUND` reversals for any paid
 * samples, updates `DailyFinancialSummary` + `DailyTestUsageSummary`, and writes `AuditLog`
 * inside ONE SQLite transaction.
 */
export async function deletePatientSql(id: string): Promise<boolean> {
  const client = await ensureDbReady();

  const deleted = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.patient.findFirst({ where: { id: String(id), isDeleted: false } });
        if (!existing) return false;

        const now = new Date();
        const nowDay = toLocalDayString(now);
        const affectedDays = new Set<string>();
        const activeSamples = await tx.sample.findMany({
          where: { patientId: existing.id, isDeleted: false },
          include: { tests: { select: { id: true } } },
        });

        let reversedTotal = 0;
        for (const s of activeSamples) {
          affectedDays.add(toLocalDayString(s.createdAt));
          const stIds = (s.tests || []).map((t) => t.id);
          if (stIds.length > 0) {
            await refundReagentsForSampleTestsInTx(
              tx,
              { sampleId: s.id, sampleNumber: s.sampleNumber },
              stIds,
              'استرجاع تلقائي عند حذف ملف المريض'
            );
          }

          const paid = Math.max(0, Number(s.paidAmount || 0));
          if (paid > 0) {
            affectedDays.add(nowDay);
            const voucherNumber = await allocateNextVoucherInTx(tx);
            await tx.financialTransaction.create({
              data: {
                voucherNumber,
                type: 'REFUND',
                category: 'إلغاء عينة (حذف مريض)',
                amount: paid,
                paymentMethod: s.paymentMethod || 'نقداً',
                patientId: existing.id,
                sampleId: s.id,
                doctorId: s.doctorId ?? null,
                description: `عكس إيراد العينة #${s.sampleNumber} عند حذف المريض ${existing.name}`,
                notes: `VOID_SAMPLE_DELETE:${s.id} | سند عكس #${voucherNumber}`,
                createdAt: now,
              },
            });
            reversedTotal += paid;
          }
        }

        await tx.sample.updateMany({
          where: { patientId: existing.id, isDeleted: false },
          data: { isDeleted: true, deletedAt: now },
        });

        await tx.patient.update({
          where: { id: existing.id },
          data: { isDeleted: true, deletedAt: now },
        });

        const daysArr = Array.from(affectedDays).filter(Boolean);
        if (daysArr.length > 0) {
          await recomputeDailyFinancialSummariesInTx(tx, daysArr);
          await recomputeDailyTestUsageSummariesInTx(tx, daysArr);
        }

        await requireClinicalAuditInTx(tx, {
          action: 'DELETE',
          entity: 'PATIENT',
          entityId: existing.id,
          details: {
            summary: `حذف ملف المريض: ${existing.name} (${activeSamples.length} عينة)`,
            patientName: existing.name,
            affectedSampleCount: activeSamples.length,
            reversedPaidTotal: reversedTotal,
          },
        });

        return true;
      }, SQLITE_TX_OPTIONS),
    'patient-soft-delete'
  );

  if (!deleted) return false;
  bumpEntityCountCacheEpoch();
  bumpSampleRepoCacheVersion();
  bumpFinancialCacheVersion();

  return true;
}
