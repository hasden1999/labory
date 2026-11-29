import crypto from 'crypto';
import {
  recomputeDailyFinancialSummaries,
  toLocalDayString,
} from '../dbMigration';
import { withSqliteRetry } from '../sqliteLock';
import { recordAuditLogSql } from './auditRepo';
import {
  bumpFinancialCacheVersion,
  ensureDbReady,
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

export async function getDoctorsCommissionSummarySql(
  options: DoctorsCommissionListOptions = {}
): Promise<DoctorsCommissionListResult> {
  const client = await ensureDbReady();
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

  const [doctorRows, periodSampleRows, allTimeSampleRows, periodPayoutRows, allTimePayoutRows] =
    await withSqliteRetry(
      () =>
        Promise.all([
          client.referringDoctor.findMany({
            orderBy: { name: 'asc' },
          }),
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
             FROM "Sample" s
             WHERE s."isDeleted" = 0
               AND s."status" != 'REJECTED'
               AND s."doctorId" IS NOT NULL
               ${samplePeriodWhere}
             GROUP BY s."doctorId";`,
            ...samplePeriodParams
          ),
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
             FROM "Sample" s
             WHERE s."isDeleted" = 0
               AND s."status" != 'REJECTED'
               AND s."doctorId" IS NOT NULL
             GROUP BY s."doctorId";`
          ),
          client.$queryRawUnsafe<
            Array<{
              doctorId: string;
              payoutTotal: number | null;
            }>
          >(
            `SELECT
               ft."doctorId" AS doctorId,
               COALESCE(SUM(COALESCE(ft."amount", 0)), 0) AS payoutTotal
             FROM "FinancialTransaction" ft
             WHERE ft."doctorId" IS NOT NULL
               AND UPPER(TRIM(ft."type")) = 'DOCTOR_COMMISSION'
               ${ftPeriodWhere}
             GROUP BY ft."doctorId";`,
            ...ftPeriodParams
          ),
          client.$queryRawUnsafe<
            Array<{
              doctorId: string;
              payoutTotal: number | null;
              lastMs: number | string | null;
            }>
          >(
            `SELECT
               ft."doctorId" AS doctorId,
               COALESCE(SUM(COALESCE(ft."amount", 0)), 0) AS payoutTotal,
               MAX(${sqlEpochMs('ft."createdAt"')}) AS lastMs
             FROM "FinancialTransaction" ft
             WHERE ft."doctorId" IS NOT NULL
               AND UPPER(TRIM(ft."type")) = 'DOCTOR_COMMISSION'
             GROUP BY ft."doctorId";`
          ),
        ]),
      'doctors-commission-summary'
    );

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

  const client = await ensureDbReady();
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
    type: 'DOCTOR_COMMISSION',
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

  const payouts: DoctorCommissionPayoutItem[] = periodPayoutRows.map((ft) => ({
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
  const periodPayoutTotal = payouts.reduce((acc, p) => acc + p.amount, 0);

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
  const allTimePayoutTotal = Number(allTimePayoutAgg._sum.amount || 0);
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

        const [sampleAgg, payoutAgg] = await Promise.all([
          tx.sample.aggregate({
            where: { doctorId: doc.id, isDeleted: false, status: { not: 'REJECTED' } },
            _count: { _all: true },
            _sum: { priceTotal: true, discount: true, doctorCommission: true },
          }),
          tx.financialTransaction.aggregate({
            where: { doctorId: doc.id, type: 'DOCTOR_COMMISSION' },
            _sum: { amount: true },
          }),
        ]);

        const allTimeCommission = Number(sampleAgg._sum.doctorCommission || 0);
        const allTimePayoutTotal = Number(payoutAgg._sum.amount || 0);
        const signedBalance = allTimeCommission - allTimePayoutTotal;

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
      }),
    'doctor-commission-payout-create'
  );

  await recomputeDailyFinancialSummaries(client, [toLocalDayString(paidDate)]);
  bumpFinancialCacheVersion();

  await recordAuditLogSql({
    action: 'PAYMENT',
    entity: 'DOCTOR_COMMISSION',
    entityId: txResult.doc.id,
    details: `صرف نسبة الطبيب ${formatDoctorDisplayName(txResult.doc.name)} بمبلغ ${amount} (${paymentMethod}) - سند #${txResult.created.voucherNumber}`,
  });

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

export async function deleteDoctorCommissionPayoutSql(
  doctorId: string,
  transactionId: string
): Promise<{ deleted: boolean; voucherNumber: number | null; amount: number }> {
  if (!doctorId || !transactionId) {
    return { deleted: false, voucherNumber: null, amount: 0 };
  }

  const client = await ensureDbReady();
  let affectedDay = '';
  let deletedAmount = 0;
  let deletedVoucher: number | null = null;
  let deletedDesc = '';

  const removed = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.financialTransaction.findFirst({
          where: {
            id: String(transactionId),
            doctorId: String(doctorId),
            type: 'DOCTOR_COMMISSION',
          },
        });
        if (!existing) return false;
        affectedDay = toLocalDayString(existing.createdAt);
        deletedAmount = Number(existing.amount || 0);
        deletedVoucher = existing.voucherNumber ?? null;
        deletedDesc = existing.description || '';
        await tx.financialTransaction.delete({ where: { id: existing.id } });
        return true;
      }),
    'doctor-commission-payout-delete'
  );

  if (!removed) {
    return { deleted: false, voucherNumber: null, amount: 0 };
  }

  if (affectedDay) {
    await recomputeDailyFinancialSummaries(client, [affectedDay]);
  }
  bumpFinancialCacheVersion();

  await recordAuditLogSql({
    action: 'DELETE',
    entity: 'DOCTOR_COMMISSION',
    entityId: String(doctorId),
    details: `إلغاء سند صرف عمولة الطبيب #${deletedVoucher ?? transactionId} بمبلغ ${deletedAmount} (${deletedDesc})`,
  });

  return { deleted: true, voucherNumber: deletedVoucher, amount: deletedAmount };
}
