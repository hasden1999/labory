import crypto from 'crypto';
import {
  recomputeDailyFinancialSummariesInTx,
  toLocalDayString,
} from '../dbMigration';
import { SQLITE_TX_OPTIONS, withSqliteRetry } from '../sqliteLock';
import { recordAuditLogInTx } from './auditRepo';
import {
  bumpFinancialCacheVersion,
  ensureDbReady,
  ensureReadOnlyDbReady,
  getFinancialCacheVersion,
  getSampleRepoCacheVersion,
  toIsoString,
} from './dbMode';
import { allocateNextVoucherInTx } from './sampleRepo';
import { getSettingsSql } from './settingsLicenseRepo';
import {
  formatDoctorDisplayName,
  resolveDoctorReportPeriod,
  type DoctorCommissionAllTimeTotals,
  type DoctorCommissionPayoutItem,
  type DoctorCommissionPeriod,
  type DoctorCommissionPeriodTotals,
  type DoctorCommissionReportData,
  type DoctorCommissionSampleItem,
  type DoctorCommissionSummaryRow,
  type DoctorPeriodInput,
  type DoctorReportDetailMode,
} from '../doctorCommissionReport';

function sqlEpochMs(colExpr: string): string {
  return `(CASE WHEN typeof(${colExpr}) IN ('integer', 'real') THEN CAST(${colExpr} AS REAL) ELSE unixepoch(${colExpr}) * 1000.0 END)`;
}

export interface DoctorsCommissionListOptions extends DoctorPeriodInput {
  search?: string | null;
  activeOnly?: boolean;
}

export interface DoctorsCommissionListResult {
  period: DoctorCommissionPeriod;
  totals: {
    doctorCount: number;
    activeDoctorCount: number;
    doctorsWithActivityCount: number;
    periodSampleCount: number;
    periodGrossTotal: number;
    periodDiscountTotal: number;
    periodNetRevenue: number;
    periodPaidRevenue: number;
    periodCommission: number;
    periodPayoutTotal: number;
    periodNetDue: number;
    allTimeCommission: number;
    allTimePayoutTotal: number;
    allTimeRemainingBalance: number;
  };
  doctors: DoctorCommissionSummaryRow[];
}

interface DoctorAllTimeCacheEntry {
  allTimeSampleRows: Array<{
    doctorId: string;
    sampleCount: number | bigint;
    netRevenue: number | null;
    commissionTotal: number | null;
    lastMs: number | string | null;
  }>;
  allTimePayoutRows: Array<{
    doctorId: string;
    payoutTotal: number | null;
    lastMs: number | string | null;
  }>;
  expiresAt: number;
}

const globalForDocCommCache = globalThis as unknown as {
  __labryoDoctorAllTimeCache?: Map<string, DoctorAllTimeCacheEntry>;
};

function getDoctorAllTimeCache(): Map<string, DoctorAllTimeCacheEntry> {
  if (!globalForDocCommCache.__labryoDoctorAllTimeCache) {
    globalForDocCommCache.__labryoDoctorAllTimeCache = new Map();
  }
  return globalForDocCommCache.__labryoDoctorAllTimeCache;
}

export async function getDoctorsCommissionSummarySql(
  options: DoctorsCommissionListOptions = {}
): Promise<DoctorsCommissionListResult> {
  const client = await ensureReadOnlyDbReady();
  const period = resolveDoctorReportPeriod(options);
  const hasRange = period.startMs !== null && period.endMs !== null;

  const samplePeriodWhere = hasRange
    ? 'AND s."createdAt" >= ? AND s."createdAt" <= ?'
    : '';
  const samplePeriodParams = hasRange ? [period.startMs!, period.endMs!] : [];

  const ftPeriodWhere = hasRange
    ? 'AND ft."createdAt" >= ? AND ft."createdAt" <= ?'
    : '';
  const ftPeriodParams = hasRange ? [period.startMs!, period.endMs!] : [];

  // Cache all-time aggregates for 60s keyed by DB + mutation versions (AUD-74)
  const allTimeCacheKey = `${process.env.DATABASE_URL || ''}:${getSampleRepoCacheVersion()}:${getFinancialCacheVersion()}`;
  const allTimeCache = getDoctorAllTimeCache();
  const cachedAllTime = allTimeCache.get(allTimeCacheKey);
  const hasValidAllTimeCache = Boolean(cachedAllTime && Date.now() < cachedAllTime.expiresAt);

  const sampleIdxHint = hasRange
    ? 'INDEXED BY "Sample_doctor_period_covering_idx"'
    : 'INDEXED BY "Sample_doctor_alltime_covering_idx"';

  const queryPeriodSamples = (hint: string) =>
    client.$queryRawUnsafe<
      Array<{
        doctorId: string;
        sampleCount: number | bigint;
        grossTotal: number | null;
        discountTotal: number | null;
        netRevenue: number | null;
        paidRevenue: number | null;
        commissionTotal: number | null;
      }>
    >(
      `SELECT
         s."doctorId" AS doctorId,
         COUNT(*) AS sampleCount,
         COALESCE(SUM(COALESCE(s."priceTotal", 0)), 0) AS grossTotal,
         COALESCE(SUM(COALESCE(s."discount", 0)), 0) AS discountTotal,
         COALESCE(SUM(MAX(0, COALESCE(s."priceTotal", 0) - COALESCE(s."discount", 0))), 0) AS netRevenue,
         COALESCE(SUM(COALESCE(s."paidAmount", 0)), 0) AS paidRevenue,
         COALESCE(SUM(COALESCE(s."doctorCommission", 0)), 0) AS commissionTotal
       FROM "Sample" s ${hint}
       WHERE s."isDeleted" = 0
         AND s."status" != 'REJECTED'
         AND s."doctorId" IS NOT NULL
         ${samplePeriodWhere}
       GROUP BY s."doctorId";`,
      ...samplePeriodParams
    );

  const queryAllTimeSamples = (hint: string) =>
    client.$queryRawUnsafe<
      Array<{
        doctorId: string;
        sampleCount: number | bigint;
        netRevenue: number | null;
        commissionTotal: number | null;
        lastMs: number | string | null;
      }>
    >(
      `SELECT
         s."doctorId" AS doctorId,
         COUNT(*) AS sampleCount,
         COALESCE(SUM(MAX(0, COALESCE(s."priceTotal", 0) - COALESCE(s."discount", 0))), 0) AS netRevenue,
         COALESCE(SUM(COALESCE(s."doctorCommission", 0)), 0) AS commissionTotal,
         MAX(${sqlEpochMs('s."createdAt"')}) AS lastMs
       FROM "Sample" s ${hint}
       WHERE s."isDeleted" = 0
         AND s."status" != 'REJECTED'
         AND s."doctorId" IS NOT NULL
       GROUP BY s."doctorId";`
    );

  const queryPeriodPayouts = (useCoveringHint: boolean) =>
    client.$queryRawUnsafe<
      Array<{
        doctorId: string;
        payoutTotal: number | null;
      }>
    >(
      `SELECT
         ft."doctorId" AS doctorId,
         COALESCE(SUM(CASE WHEN ft."type" = 'DOCTOR_COMMISSION' THEN COALESCE(ft."amount", 0) WHEN ft."type" = 'COMMISSION_VOID' THEN -ABS(COALESCE(ft."amount", 0)) ELSE 0 END), 0) AS payoutTotal
       FROM "FinancialTransaction" ft ${useCoveringHint ? 'INDEXED BY "FinancialTransaction_doctor_payout_covering_idx"' : ''}
       WHERE ${useCoveringHint ? 'ft."doctorId" IS NOT NULL' : '+ft."doctorId" IS NOT NULL'}
         AND ft."type" IN ('DOCTOR_COMMISSION', 'COMMISSION_VOID')
         ${ftPeriodWhere}
       GROUP BY ft."doctorId";`,
      ...ftPeriodParams
    );

  const queryAllTimePayouts = (useCoveringHint: boolean) =>
    client.$queryRawUnsafe<
      Array<{
        doctorId: string;
        payoutTotal: number | null;
        lastMs: number | string | null;
      }>
    >(
      `SELECT
         ft."doctorId" AS doctorId,
         COALESCE(SUM(CASE WHEN ft."type" = 'DOCTOR_COMMISSION' THEN COALESCE(ft."amount", 0) WHEN ft."type" = 'COMMISSION_VOID' THEN -ABS(COALESCE(ft."amount", 0)) ELSE 0 END), 0) AS payoutTotal,
         MAX(CASE WHEN ft."type" = 'DOCTOR_COMMISSION' THEN ${sqlEpochMs('ft."createdAt"')} ELSE NULL END) AS lastMs
       FROM "FinancialTransaction" ft ${useCoveringHint ? 'INDEXED BY "FinancialTransaction_doctor_payout_covering_idx"' : ''}
       WHERE ${useCoveringHint ? 'ft."doctorId" IS NOT NULL' : '+ft."doctorId" IS NOT NULL'}
         AND ft."type" IN ('DOCTOR_COMMISSION', 'COMMISSION_VOID')
       GROUP BY ft."doctorId";`
    );

  const [doctorRows, periodSampleRows, allTimeSampleRows, periodPayoutRows, allTimePayoutRows] =
    await withSqliteRetry(
      () =>
        Promise.all([
          client.referringDoctor.findMany({
            orderBy: { name: 'asc' },
          }),
          queryPeriodSamples(sampleIdxHint).catch(() => queryPeriodSamples('')),
          hasValidAllTimeCache
            ? Promise.resolve(cachedAllTime!.allTimeSampleRows)
            : queryAllTimeSamples('INDEXED BY "Sample_doctor_alltime_covering_idx"').catch(() =>
                queryAllTimeSamples('')
              ),
          queryPeriodPayouts(true).catch(() => queryPeriodPayouts(false)),
          hasValidAllTimeCache
            ? Promise.resolve(cachedAllTime!.allTimePayoutRows)
            : queryAllTimePayouts(true).catch(() => queryAllTimePayouts(false)),
        ]),
      'doctors-commission-summary'
    );

  if (!hasValidAllTimeCache) {
    if (allTimeCache.size >= 8) {
      const oldest = allTimeCache.keys().next().value;
      if (oldest !== undefined) allTimeCache.delete(oldest);
    }
    allTimeCache.set(allTimeCacheKey, {
      allTimeSampleRows: allTimeSampleRows || [],
      allTimePayoutRows: allTimePayoutRows || [],
      expiresAt: Date.now() + 60_000,
    });
  }

  const periodSampleMap = new Map(
    (periodSampleRows || []).map((r) => [
      String(r.doctorId),
      {
        sampleCount: Number(r.sampleCount || 0),
        grossTotal: Number(r.grossTotal || 0),
        discountTotal: Number(r.discountTotal || 0),
        netRevenue: Number(r.netRevenue || 0),
        paidRevenue: Number(r.paidRevenue || 0),
        commissionTotal: Number(r.commissionTotal || 0),
      },
    ])
  );

  const allSampleMap = new Map(
    (allTimeSampleRows || []).map((r) => {
      const ms = Number(r.lastMs);
      return [
        String(r.doctorId),
        {
          sampleCount: Number(r.sampleCount || 0),
          netRevenue: Number(r.netRevenue || 0),
          commissionTotal: Number(r.commissionTotal || 0),
          lastReferralAt: Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null,
        },
      ];
    })
  );

  const periodPayoutMap = new Map(
    (periodPayoutRows || []).map((r) => [String(r.doctorId), Number(r.payoutTotal || 0)])
  );

  const allPayoutMap = new Map(
    (allTimePayoutRows || []).map((r) => {
      const ms = Number(r.lastMs);
      return [
        String(r.doctorId),
        {
          payoutTotal: Number(r.payoutTotal || 0),
          lastPayoutAt: Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null,
        },
      ];
    })
  );

  let rows: DoctorCommissionSummaryRow[] = doctorRows.map((d) => {
    const id = String(d.id);
    const pSmp = periodSampleMap.get(id) || {
      sampleCount: 0,
      grossTotal: 0,
      discountTotal: 0,
      netRevenue: 0,
      paidRevenue: 0,
      commissionTotal: 0,
    };
    const aSmp = allSampleMap.get(id) || {
      sampleCount: 0,
      netRevenue: 0,
      commissionTotal: 0,
      lastReferralAt: null,
    };
    const pPay = periodPayoutMap.get(id) || 0;
    const aPay = allPayoutMap.get(id) || { payoutTotal: 0, lastPayoutAt: null };
    const allTimeSignedBalance = aSmp.commissionTotal - aPay.payoutTotal;
    const allTimeRemainingBalance = Math.max(0, allTimeSignedBalance);

    return {
      id,
      name: String(d.name || ''),
      phone: d.phone ?? null,
      clinic: d.clinic ?? null,
      specialty: d.specialty ?? null,
      commissionPercent: Number(d.commissionPercent || 0),
      isActive: d.isActive !== false,
      createdAt: toIsoString(d.createdAt),
      periodSampleCount: pSmp.sampleCount,
      periodGrossTotal: pSmp.grossTotal,
      periodDiscountTotal: pSmp.discountTotal,
      periodNetRevenue: pSmp.netRevenue,
      periodPaidRevenue: pSmp.paidRevenue,
      periodCommission: pSmp.commissionTotal,
      periodPayoutTotal: pPay,
      periodNetDue: Math.max(0, pSmp.commissionTotal - pPay),
      allTimeSampleCount: aSmp.sampleCount,
      allTimeNetRevenue: aSmp.netRevenue,
      allTimeCommission: aSmp.commissionTotal,
      allTimePayoutTotal: aPay.payoutTotal,
      allTimeRemainingBalance,
      allTimeSignedBalance,
      lastReferralAt: aSmp.lastReferralAt,
      lastPayoutAt: aPay.lastPayoutAt,
    };
  });

  if (options.activeOnly) {
    rows = rows.filter((r) => r.isActive);
  }

  const q = String(options.search || '').trim().toLowerCase();
  if (q) {
    rows = rows.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        (r.specialty || '').toLowerCase().includes(q) ||
        (r.clinic || '').toLowerCase().includes(q) ||
        (r.phone || '').toLowerCase().includes(q)
    );
  }

  // Sort doctors with highest period commission first, then remaining balance, then name
  rows.sort((a, b) => {
    if (b.periodCommission !== a.periodCommission) return b.periodCommission - a.periodCommission;
    if (b.allTimeRemainingBalance !== a.allTimeRemainingBalance) {
      return b.allTimeRemainingBalance - a.allTimeRemainingBalance;
    }
    return a.name.localeCompare(b.name, 'ar');
  });

  const totals = {
    doctorCount: rows.length,
    activeDoctorCount: rows.filter((r) => r.isActive).length,
    doctorsWithActivityCount: rows.filter((r) => r.periodSampleCount > 0 || r.periodPayoutTotal > 0).length,
    periodSampleCount: 0,
    periodGrossTotal: 0,
    periodDiscountTotal: 0,
    periodNetRevenue: 0,
    periodPaidRevenue: 0,
    periodCommission: 0,
    periodPayoutTotal: 0,
    periodNetDue: 0,
    allTimeCommission: 0,
    allTimePayoutTotal: 0,
    allTimeRemainingBalance: 0,
  };

  for (const r of rows) {
    totals.periodSampleCount += r.periodSampleCount;
    totals.periodGrossTotal += r.periodGrossTotal;
    totals.periodDiscountTotal += r.periodDiscountTotal;
    totals.periodNetRevenue += r.periodNetRevenue;
    totals.periodPaidRevenue += r.periodPaidRevenue;
    totals.periodCommission += r.periodCommission;
    totals.periodPayoutTotal += r.periodPayoutTotal;
    totals.periodNetDue += r.periodNetDue;
    totals.allTimeCommission += r.allTimeCommission;
    totals.allTimePayoutTotal += r.allTimePayoutTotal;
    totals.allTimeRemainingBalance += r.allTimeRemainingBalance;
  }

  return {
    period,
    totals,
    doctors: rows,
  };
}

export interface DoctorReportQueryOptions extends DoctorPeriodInput {
  detailMode?: DoctorReportDetailMode | string | null;
  limit?: number;
}

export async function getDoctorCommissionReportSql(
  doctorId: string,
  options: DoctorReportQueryOptions = {}
): Promise<DoctorCommissionReportData | null> {
  if (!doctorId) return null;

  const client = await ensureReadOnlyDbReady();
  const docRow = await withSqliteRetry(
    () => client.referringDoctor.findUnique({ where: { id: String(doctorId) } }),
    'doctor-commission-report-doctor'
  );
  if (!docRow) return null;

  const period = resolveDoctorReportPeriod(options);
  const detailMode: DoctorReportDetailMode =
    String(options.detailMode || 'detailed').trim().toLowerCase() === 'summary'
      ? 'summary'
      : 'detailed';
  const hasRange = period.startMs !== null && period.endMs !== null;
  const maxSamples = Math.max(1, Math.min(1000, Math.trunc(Number(options.limit || 500))));

  const samplePeriodWhere: Record<string, any> = {
    doctorId: docRow.id,
    isDeleted: false,
    status: { not: 'REJECTED' },
  };
  if (hasRange) {
    samplePeriodWhere.createdAt = {
      gte: new Date(period.startMs!),
      lte: new Date(period.endMs!),
    };
  }

  const payoutPeriodWhere: Record<string, any> = {
    doctorId: docRow.id,
    type: { in: ['DOCTOR_COMMISSION', 'COMMISSION_VOID'] },
  };
  if (hasRange) {
    payoutPeriodWhere.createdAt = {
      gte: new Date(period.startMs!),
      lte: new Date(period.endMs!),
    };
  }

  const [
    periodSampleRows,
    periodSampleAgg,
    allTimeSampleAgg,
    periodPayoutRows,
    allTimePayoutAgg,
    allTimeVoidRows,
    settings,
  ] = await withSqliteRetry(
    () =>
      Promise.all([
        client.sample.findMany({
          where: samplePeriodWhere,
          include: {
            patient: {
              select: { name: true, phone: true },
            },
            tests: {
              select: {
                test: {
                  select: { code: true, name: true },
                },
              },
            },
          },
          orderBy: [{ createdAt: 'desc' }, { sampleNumber: 'desc' }],
          take: maxSamples,
        }),
        client.sample.aggregate({
          where: samplePeriodWhere,
          _count: { _all: true },
          _sum: {
            priceTotal: true,
            discount: true,
            paidAmount: true,
            remainingAmount: true,
            doctorCommission: true,
          },
        }),
        client.sample.aggregate({
          where: {
            doctorId: docRow.id,
            isDeleted: false,
            status: { not: 'REJECTED' },
          },
          _count: { _all: true },
          _sum: {
            priceTotal: true,
            discount: true,
            doctorCommission: true,
          },
        }),
        client.financialTransaction.findMany({
          where: payoutPeriodWhere,
          orderBy: [{ createdAt: 'desc' }, { voucherNumber: 'desc' }],
          take: 200,
        }),
        client.financialTransaction.aggregate({
          where: {
            doctorId: docRow.id,
            type: 'DOCTOR_COMMISSION',
          },
          _sum: { amount: true },
        }),
        client.financialTransaction.findMany({
          where: {
            doctorId: docRow.id,
            type: 'COMMISSION_VOID',
          },
          select: { id: true, amount: true, notes: true },
        }),
        getSettingsSql(),
      ]),
    'doctor-commission-report-data'
  );

  const samples: DoctorCommissionSampleItem[] = periodSampleRows.map((s) => {
    const priceTotal = Number(s.priceTotal || 0);
    const discount = Number(s.discount || 0);
    const netTotal = Math.max(0, priceTotal - discount);
    const paidAmount = Number(s.paidAmount || 0);
    const remainingAmount = Math.max(0, Number(s.remainingAmount || 0));
    const doctorCommission = Number(s.doctorCommission || 0);
    const effectiveCommissionPercent =
      netTotal > 0
        ? Math.round((doctorCommission / netTotal) * 1000) / 10
        : Number(docRow.commissionPercent || 0);

    const testLabels = (s.tests || [])
      .map((st) => String(st.test?.code || st.test?.name || '').trim())
      .filter(Boolean);
    const testsSummary =
      testLabels.length <= 5
        ? testLabels.join(', ')
        : `${testLabels.slice(0, 5).join(', ')} (+${testLabels.length - 5})`;

    return {
      sampleId: s.id,
      sampleNumber: Number(s.sampleNumber),
      createdAt: toIsoString(s.createdAt) || new Date().toISOString(),
      patientName: String(s.patient?.name || 'مراجع'),
      patientPhone: s.patient?.phone ?? null,
      testsSummary,
      testCount: s.tests?.length || 0,
      priceTotal,
      discount,
      netTotal,
      paidAmount,
      remainingAmount,
      doctorCommission,
      effectiveCommissionPercent,
    };
  });

  const voidedOrigIds = new Set<string>();
  let allTimeVoidTotal = 0;
  for (const v of allTimeVoidRows || []) {
    allTimeVoidTotal += Math.abs(Number(v.amount || 0));
    if (String(v.id || '').startsWith('ft-void-comm-')) {
      voidedOrigIds.add(String(v.id).slice('ft-void-comm-'.length));
    }
    const voidNoteMatch = String(v.notes || '').match(/^VOID_OF:([^|\s]+)/);
    if (voidNoteMatch?.[1]) {
      voidedOrigIds.add(voidNoteMatch[1]);
    }
  }

  const payouts: DoctorCommissionPayoutItem[] = periodPayoutRows
    .filter((ft) => ft.type === 'DOCTOR_COMMISSION' && !voidedOrigIds.has(ft.id))
    .map((ft) => ({
      id: ft.id,
      voucherNumber: ft.voucherNumber != null ? Number(ft.voucherNumber) : null,
      amount: Number(ft.amount || 0),
      paymentMethod: String(ft.paymentMethod || 'نقداً'),
      description: String(ft.description || ''),
      notes: ft.notes ?? null,
      createdAt: toIsoString(ft.createdAt) || new Date().toISOString(),
    }));

  const periodGross = Number(periodSampleAgg._sum.priceTotal || 0);
  const periodDiscount = Number(periodSampleAgg._sum.discount || 0);
  const periodNetRevenue = Math.max(0, periodGross - periodDiscount);
  const periodCommission = Number(periodSampleAgg._sum.doctorCommission || 0);
  const periodPayoutTotal = periodPayoutRows.reduce(
    (acc, ft) =>
      acc +
      (ft.type === 'COMMISSION_VOID'
        ? -Math.abs(Number(ft.amount || 0))
        : Number(ft.amount || 0)),
    0
  );

  const periodSummary: DoctorCommissionPeriodTotals = {
    sampleCount: Number(periodSampleAgg._count._all || 0),
    grossTotal: periodGross,
    discountTotal: periodDiscount,
    netRevenue: periodNetRevenue,
    paidRevenue: Number(periodSampleAgg._sum.paidAmount || 0),
    unpaidRevenue: Math.max(0, Number(periodSampleAgg._sum.remainingAmount || 0)),
    commissionTotal: periodCommission,
    payoutTotal: periodPayoutTotal,
    periodNetDue: Math.max(0, periodCommission - periodPayoutTotal),
  };

  const allTimeGross = Number(allTimeSampleAgg._sum.priceTotal || 0);
  const allTimeDiscount = Number(allTimeSampleAgg._sum.discount || 0);
  const allTimeCommission = Number(allTimeSampleAgg._sum.doctorCommission || 0);
  const allTimePayoutTotal = Math.max(
    0,
    Number(allTimePayoutAgg._sum.amount || 0) - allTimeVoidTotal
  );
  const signedBalance = allTimeCommission - allTimePayoutTotal;

  const allTimeSummary: DoctorCommissionAllTimeTotals = {
    sampleCount: Number(allTimeSampleAgg._count._all || 0),
    netRevenue: Math.max(0, allTimeGross - allTimeDiscount),
    commissionTotal: allTimeCommission,
    payoutTotal: allTimePayoutTotal,
    remainingBalance: Math.max(0, signedBalance),
    signedBalance,
  };

  return {
    doctor: {
      id: docRow.id,
      name: docRow.name,
      phone: docRow.phone ?? null,
      clinic: docRow.clinic ?? null,
      specialty: docRow.specialty ?? null,
      commissionPercent: Number(docRow.commissionPercent || 0),
      isActive: docRow.isActive !== false,
      createdAt: toIsoString(docRow.createdAt),
    },
    period,
    detailMode,
    periodSummary,
    allTimeSummary,
    samples,
    payouts,
    labProfile: {
      labName: settings?.labName || 'مختبر التحليلات الطبية',
      labSubtitle: settings?.labSubtitle ?? null,
      address: settings?.address ?? null,
      phone: settings?.phone ?? null,
      currency: settings?.currency || 'د.ع',
      doctorName: settings?.doctorName ?? null,
      logoUrl: settings?.logoUrl ?? null,
      primaryColor: (settings as any)?.primaryColor ?? null,
    },
    generatedAt: new Date().toISOString(),
  };
}

export async function recordDoctorCommissionPayoutSql(
  doctorId: string,
  params: {
    amount: number;
    paymentMethod?: string;
    notes?: string;
    periodLabel?: string;
    paidAt?: string;
    createdById?: string;
  }
): Promise<{
  payout: DoctorCommissionPayoutItem;
  doctorId: string;
  doctorName: string;
  allTimeSummary: DoctorCommissionAllTimeTotals;
}> {
  const amount = Math.round(Number(params.amount || 0));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('مبلغ الصرف يجب أن يكون أكبر من صفر');
  }

  const client = await ensureDbReady();
  const paidDate =
    params.paidAt && Number.isFinite(Date.parse(params.paidAt))
      ? new Date(params.paidAt)
      : new Date();
  const paymentMethod = String(params.paymentMethod || 'نقداً').trim() || 'نقداً';
  const periodLabel = String(params.periodLabel || '').trim();

  const txResult = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const doc = await tx.referringDoctor.findUnique({ where: { id: String(doctorId) } });
        if (!doc) {
          throw new Error('الطبيب غير موجود');
        }

        const voucherNumber = await allocateNextVoucherInTx(tx);
        const docLabel = formatDoctorDisplayName(doc.name);
        const description = periodLabel
          ? `صرف نسبة الطبيب: ${docLabel} (${periodLabel})`
          : `صرف نسبة الطبيب: ${docLabel}`;
        const notes = String(params.notes || '').trim() || `سند صرف عمولة #${voucherNumber}`;

        const created = await tx.financialTransaction.create({
          data: {
            id: `ft-doccomm-${crypto.randomUUID()}`,
            voucherNumber,
            type: 'DOCTOR_COMMISSION',
            category: 'عمولات الأطباء',
            amount,
            paymentMethod,
            doctorId: doc.id,
            sampleId: null,
            createdById: String(params.createdById || 'single_operator'),
            description,
            notes,
            createdAt: paidDate,
          },
        });

        const [sampleAgg, payoutAgg, voidAgg] = await Promise.all([
          tx.sample.aggregate({
            where: { doctorId: doc.id, isDeleted: false, status: { not: 'REJECTED' } },
            _count: { _all: true },
            _sum: { priceTotal: true, discount: true, doctorCommission: true },
          }),
          tx.financialTransaction.aggregate({
            where: { doctorId: doc.id, type: 'DOCTOR_COMMISSION' },
            _sum: { amount: true },
          }),
          tx.financialTransaction.aggregate({
            where: { doctorId: doc.id, type: 'COMMISSION_VOID' },
            _sum: { amount: true },
          }),
        ]);

        const allTimeCommission = Number(sampleAgg._sum.doctorCommission || 0);
        const allTimePayoutTotal = Math.max(
          0,
          Number(payoutAgg._sum.amount || 0) - Math.abs(Number(voidAgg._sum.amount || 0))
        );
        const signedBalance = allTimeCommission - allTimePayoutTotal;

        await recomputeDailyFinancialSummariesInTx(tx, [toLocalDayString(paidDate)]);

        await recordAuditLogInTx(tx, {
          action: 'PAYMENT',
          entity: 'DOCTOR_COMMISSION',
          entityId: doc.id,
          details: `صرف نسبة الطبيب ${formatDoctorDisplayName(doc.name)} بمبلغ ${amount} (${paymentMethod}) - سند #${created.voucherNumber}`,
        });

        return {
          doc,
          created,
          allTimeSummary: {
            sampleCount: Number(sampleAgg._count._all || 0),
            netRevenue: Math.max(
              0,
              Number(sampleAgg._sum.priceTotal || 0) - Number(sampleAgg._sum.discount || 0)
            ),
            commissionTotal: allTimeCommission,
            payoutTotal: allTimePayoutTotal,
            remainingBalance: Math.max(0, signedBalance),
            signedBalance,
          } as DoctorCommissionAllTimeTotals,
        };
      }, SQLITE_TX_OPTIONS),
    'doctor-commission-payout-create'
  );

  bumpFinancialCacheVersion();

  return {
    payout: {
      id: txResult.created.id,
      voucherNumber: txResult.created.voucherNumber,
      amount: Number(txResult.created.amount),
      paymentMethod: txResult.created.paymentMethod,
      description: txResult.created.description || '',
      notes: txResult.created.notes ?? null,
      createdAt: toIsoString(txResult.created.createdAt) || paidDate.toISOString(),
    },
    doctorId: txResult.doc.id,
    doctorName: txResult.doc.name,
    allTimeSummary: txResult.allTimeSummary,
  };
}

/**
 * AUD-20 / AUD-56 / AUD-103: Voids a doctor commission payout via an immutable offsetting
 * `COMMISSION_VOID` FinancialTransaction with a new monotonic voucherNumber instead of deleting
 * the original FinancialTransaction row.
 */
export async function deleteDoctorCommissionPayoutSql(
  doctorId: string,
  transactionId: string
): Promise<{ deleted: boolean; voucherNumber: number | null; reversalVoucherNumber?: number | null; amount: number }> {
  if (!doctorId || !transactionId) {
    return { deleted: false, voucherNumber: null, amount: 0 };
  }

  const client = await ensureDbReady();
  const now = new Date();

  const outcome = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.financialTransaction.findFirst({
          where: {
            id: String(transactionId),
            doctorId: String(doctorId),
            type: 'DOCTOR_COMMISSION',
          },
        });
        if (!existing) return null;

        const voidId = `ft-void-comm-${existing.id}`;
        const alreadyVoided = await tx.financialTransaction.findUnique({
          where: { id: voidId },
          select: { id: true },
        });
        if (alreadyVoided) return null;

        const reversalVoucher = await allocateNextVoucherInTx(tx);
        const amount = Math.abs(Number(existing.amount || 0));
        const affectedDays = Array.from(
          new Set([toLocalDayString(existing.createdAt), toLocalDayString(now)])
        );

        await tx.financialTransaction.create({
          data: {
            id: voidId,
            voucherNumber: reversalVoucher,
            type: 'COMMISSION_VOID',
            category: 'إلغاء صرف نسبة طبيب',
            amount,
            paymentMethod: existing.paymentMethod || 'نقداً',
            doctorId: existing.doctorId,
            sampleId: null,
            createdById: existing.createdById || 'single_operator',
            description: `إلغاء/عكس سند صرف عمولة #${existing.voucherNumber ?? existing.id}`,
            notes: `VOID_OF:${existing.id}${existing.notes ? ` | ${existing.notes}` : ''}`,
            createdAt: now,
          },
        });

        await recomputeDailyFinancialSummariesInTx(tx, affectedDays);

        await recordAuditLogInTx(tx, {
          action: 'DELETE',
          entity: 'DOCTOR_COMMISSION',
          entityId: String(doctorId),
          details: `إلغاء سند صرف عمولة الطبيب #${existing.voucherNumber ?? transactionId} بقيد عكسي #${reversalVoucher} بمبلغ ${amount} (${existing.description || ''})`,
        });

        return {
          voucherNumber: existing.voucherNumber ?? null,
          reversalVoucherNumber: reversalVoucher,
          amount,
        };
      }, SQLITE_TX_OPTIONS),
    'doctor-commission-payout-void'
  );

  if (!outcome) {
    return { deleted: false, voucherNumber: null, amount: 0 };
  }

  bumpFinancialCacheVersion();

  return {
    deleted: true,
    voucherNumber: outcome.voucherNumber,
    reversalVoucherNumber: outcome.reversalVoucherNumber,
    amount: outcome.amount,
  };
}
