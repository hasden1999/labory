import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import {
  recomputeDailyFinancialSummaries,
  toLocalDayString,
} from '../dbMigration';
import { withSqliteRetry } from '../sqliteLock';
import { recordAuditLogSql } from './auditRepo';
import {
  clampLimit,
  clampPage,
  ensureDbReady,
  isSqlitePrimaryEnabled,
  toIsoString,
} from './dbMode';
import { getInventoryAlertsSql } from './inventoryStaffRepo';
import {
  buildLocalDayRange,
  escapeSqlLike,
  isElectronicPaymentMethod,
} from './normalization';
import { allocateNextVoucherInTx } from './sampleRepo';

function sqlEpochMs(colExpr: string): string {
  return `(CASE WHEN typeof(${colExpr}) IN ('integer', 'real') THEN CAST(${colExpr} AS REAL) ELSE unixepoch(${colExpr}) * 1000.0 END)`;
}

function sqlElectronicPredicate(colExpr: string): string {
  return `(
    LOWER(COALESCE(${colExpr}, '')) LIKE '%zain%'
    OR LOWER(COALESCE(${colExpr}, '')) LIKE '%card%'
    OR LOWER(COALESCE(${colExpr}, '')) LIKE '%pos%'
    OR LOWER(COALESCE(${colExpr}, '')) LIKE '%transfer%'
    OR LOWER(COALESCE(${colExpr}, '')) LIKE '%electronic%'
    OR COALESCE(${colExpr}, '') LIKE '%زين%'
    OR COALESCE(${colExpr}, '') LIKE '%بطاقة%'
    OR COALESCE(${colExpr}, '') LIKE '%تحويل%'
  )`;
}

function parseDateBounds(params: { timeframe?: string; startDate?: string; endDate?: string }): { startMs: number; endMs: number } | null {
  if (params.startDate || params.endDate) {
    const startMs = params.startDate ? Date.parse(params.startDate) : 0;
    let endMs = Number.MAX_SAFE_INTEGER;
    if (params.endDate) {
      const trimmed = params.endDate.trim();
      const parsed = Date.parse(trimmed);
      if (Number.isFinite(parsed)) {
        endMs = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? parsed + 86_399_999 : parsed;
      }
    }
    return {
      startMs: Number.isFinite(startMs) ? startMs : 0,
      endMs,
    };
  }
  return buildLocalDayRange(params.timeframe);
}

export async function getNextVoucherNumberSql(): Promise<number> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.getNextVoucherNumber();
  }

  const client = await ensureDbReady();
  return withSqliteRetry(
    () => client.$transaction((tx) => allocateNextVoucherInTx(tx)),
    'voucher-next-number'
  );
}

/**
 * Computes comprehensive financial summary from SQLite using indexed aggregates
 * without double-counting Sample/Expense-linked FinancialTransaction mirror rows.
 */
export async function getFinancialSummarySql(timeframe = 'all'): Promise<any> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.getFinancialSummary();
  }

  const client = await ensureDbReady();
  const range = buildLocalDayRange(timeframe);
  const directSampleDateFilter = range
    ? `AND s."createdAt" >= ? AND s."createdAt" <= ?`
    : '';
  const sampleDateParams = range ? [range.startMs, range.endMs] : [];

  const expDateCol = sqlEpochMs('COALESCE("date", "createdAt")');
  const expDateFilter = range ? `WHERE ${expDateCol} >= ? AND ${expDateCol} <= ?` : '';
  const ftDirectDateFilter = range
    ? `AND "createdAt" >= ? AND "createdAt" <= ?`
    : '';

  // Fast O(days) path via DailyFinancialSummary when querying large all-time datasets (>15K samples)
  if (!range) {
    const [liveCntRows, dailyTotalsRows, debtRows, expCatRows, nonPatDebtRows, dailyRows] =
      await withSqliteRetry(
        () =>
          Promise.all([
            client.$queryRawUnsafe<Array<{ cnt: number | bigint }>>(
              'SELECT COUNT(*) AS cnt FROM "Sample" WHERE "isDeleted" = 0;'
            ),
            client.$queryRawUnsafe<
              Array<{
                daysCnt: number | bigint;
                sampleCount: number | bigint | null;
                revenue: number | null;
                expenses: number | null;
                cashTotal: number | null;
                electronicTotal: number | null;
              }>
            >(
              `SELECT
                 COUNT(*) AS daysCnt,
                 COALESCE(SUM("sampleCount"), 0) AS sampleCount,
                 COALESCE(SUM("revenue"), 0) AS revenue,
                 COALESCE(SUM("expenses"), 0) AS expenses,
                 COALESCE(SUM("cashTotal"), 0) AS cashTotal,
                 COALESCE(SUM("electronicTotal"), 0) AS electronicTotal
               FROM "DailyFinancialSummary";`
            ),
            client.$queryRawUnsafe<Array<{ totalDebt: number | null }>>(
              `SELECT COALESCE(SUM("remainingAmount"), 0) AS totalDebt
               FROM "Sample"
               WHERE "isDeleted" = 0 AND "remainingAmount" > 0 AND "status" != 'REJECTED';`
            ),
            client.$queryRawUnsafe<Array<{ category: string; total: number | null }>>(
              `SELECT COALESCE("category", 'مصاريف تشغيلية') AS category, COALESCE(SUM("amount"), 0) AS total
               FROM "Expense"
               GROUP BY COALESCE("category", 'مصاريف تشغيلية')
               ORDER BY total DESC;`
            ),
            client.$queryRawUnsafe<Array<{ nonPatientDebt: number | null }>>(
              `SELECT COALESCE(SUM(
                 CASE
                   WHEN d."type" IN ('PATIENT', 'CLINIC') THEN MAX(0, net)
                   ELSE 0
                 END
               ), 0) AS nonPatientDebt
               FROM (
                 SELECT d."id", d."type",
                   COALESCE(SUM(CASE WHEN dr."type" = 'DEBT' THEN dr."amount" ELSE -dr."amount" END), 0) AS net
                 FROM "Debtor" d
                 LEFT JOIN "DebtRecord" dr ON dr."debtorId" = d."id" AND dr."sampleId" IS NULL
                 WHERE d."patientId" IS NULL
                 GROUP BY d."id", d."type"
               ) d;`
            ),
            client.dailyFinancialSummary.findMany({
              orderBy: { day: 'desc' },
              take: 30,
            }),
          ]),
        'financial-summary-rollup-check'
      );

    const liveCount = Number(liveCntRows?.[0]?.cnt || 0);
    const dt = dailyTotalsRows?.[0];
    if (liveCount > 15_000 && Number(dt?.daysCnt || 0) > 0) {
      const income = Number(dt?.revenue || 0);
      const cashIncome = Number(dt?.cashTotal || 0);
      const electronicIncome = Number(dt?.electronicTotal || 0);
      const totalExpenses = Number(dt?.expenses || 0);
      const sampleDebt = Number(debtRows?.[0]?.totalDebt || 0);
      const totalDebt = sampleDebt + Number(nonPatDebtRows?.[0]?.nonPatientDebt || 0);
      const totalRevenue = income + sampleDebt;
      const net = income - totalExpenses;
      return {
        timeframe,
        sampleCount: Number(dt?.sampleCount || liveCount),
        totalGross: totalRevenue,
        totalRevenue,
        totalPaid: income,
        income,
        cashIncome,
        electronicIncome,
        totalDiscounts: 0,
        totalDebt,
        totalExpenses,
        expense: totalExpenses,
        doctorCommissions: 0,
        totalCommissions: 0,
        reagentCost: 0,
        totalReagentCost: 0,
        net,
        netProfit: net,
        expenseByCategory: (expCatRows || []).map((r) => ({
          category: String(r.category || 'مصاريف تشغيلية'),
          amount: Number(r.total || 0),
        })),
        dailySummaries: (dailyRows || []).reverse().map((d) => ({
          day: d.day,
          revenue: Number(d.revenue || 0),
          expenses: Number(d.expenses || 0),
          refunds: Number(d.refunds || 0),
          cashTotal: Number(d.cashTotal || 0),
          electronicTotal: Number(d.electronicTotal || 0),
          sampleCount: Number(d.sampleCount || 0),
        })),
      };
    }
  }

  const [sampleAgg, reagentAgg, expAgg, ftExtraIncomeAgg, ftExtraExpAgg, expCatRows, nonPatDebtRows, dailyRows] =
    await withSqliteRetry(
      () =>
        Promise.all([
          client.$queryRawUnsafe<
            Array<{
              sampleCount: number | bigint;
              totalGross: number | null;
              totalDiscounts: number | null;
              totalRevenue: number | null;
              totalPaid: number | null;
              cashIncome: number | null;
              electronicIncome: number | null;
              totalDebt: number | null;
              doctorCommissions: number | null;
            }>
          >(
            `SELECT
               COUNT(*) AS sampleCount,
               COALESCE(SUM(COALESCE(s."priceTotal", 0)), 0) AS totalGross,
               COALESCE(SUM(COALESCE(s."discount", 0)), 0) AS totalDiscounts,
               COALESCE(SUM(MAX(0, COALESCE(s."priceTotal", 0) - COALESCE(s."discount", 0))), 0) AS totalRevenue,
               COALESCE(SUM(COALESCE(s."paidAmount", 0)), 0) AS totalPaid,
               COALESCE(SUM(CASE WHEN NOT ${sqlElectronicPredicate('s."paymentMethod"')} THEN COALESCE(s."paidAmount", 0) ELSE 0 END), 0) AS cashIncome,
               COALESCE(SUM(CASE WHEN ${sqlElectronicPredicate('s."paymentMethod"')} THEN COALESCE(s."paidAmount", 0) ELSE 0 END), 0) AS electronicIncome,
               COALESCE(SUM(MAX(0, COALESCE(s."remainingAmount", 0))), 0) AS totalDebt,
               COALESCE(SUM(COALESCE(s."doctorCommission", 0)), 0) AS doctorCommissions
             FROM "Sample" s
             WHERE s."isDeleted" = 0
               AND COALESCE(s."status", '') != 'REJECTED'
               ${directSampleDateFilter};`,
            ...sampleDateParams
          ),
          client.$queryRawUnsafe<Array<{ reagentCost: number | null }>>(
            `SELECT COALESCE(SUM(COALESCE(st."costAtTime", 0)), 0) AS reagentCost
             FROM "SampleTest" st
             JOIN "Sample" s ON s."id" = st."sampleId"
             WHERE s."isDeleted" = 0
               AND COALESCE(s."status", '') != 'REJECTED'
               ${directSampleDateFilter};`,
            ...sampleDateParams
          ),
          client.$queryRawUnsafe<Array<{ totalExpenses: number | null }>>(
            `SELECT COALESCE(SUM(COALESCE("amount", 0)), 0) AS totalExpenses
             FROM "Expense"
             ${expDateFilter};`,
            ...sampleDateParams
          ),
          client.$queryRawUnsafe<Array<{ extraIncome: number | null; cashExtra: number | null; elecExtra: number | null }>>(
            `SELECT
               COALESCE(SUM(COALESCE("amount", 0)), 0) AS extraIncome,
               COALESCE(SUM(CASE WHEN NOT ${sqlElectronicPredicate('"paymentMethod"')} THEN COALESCE("amount", 0) ELSE 0 END), 0) AS cashExtra,
               COALESCE(SUM(CASE WHEN ${sqlElectronicPredicate('"paymentMethod"')} THEN COALESCE("amount", 0) ELSE 0 END), 0) AS elecExtra
             FROM "FinancialTransaction"
             WHERE "sampleId" IS NULL
               AND "id" NOT LIKE 'ft-exp-%'
               AND UPPER(TRIM("type")) IN ('INCOME', 'INCOME_SAMPLE', 'DEBT_PAYMENT', 'PAYMENT')
               ${ftDirectDateFilter};`,
            ...sampleDateParams
          ),
          client.$queryRawUnsafe<Array<{ extraExp: number | null }>>(
            `SELECT COALESCE(SUM(COALESCE("amount", 0)), 0) AS extraExp
             FROM "FinancialTransaction"
             WHERE "sampleId" IS NULL
               AND "id" NOT LIKE 'ft-exp-%'
               AND UPPER(TRIM("type")) IN ('EXPENSE', 'SUPPLIER_PAYMENT', 'DOCTOR_COMMISSION')
               ${ftDirectDateFilter};`,
            ...sampleDateParams
          ),
          client.$queryRawUnsafe<Array<{ category: string; total: number | null }>>(
            `SELECT COALESCE("category", 'مصاريف تشغيلية') AS category, COALESCE(SUM("amount"), 0) AS total
             FROM "Expense"
             ${expDateFilter}
             GROUP BY COALESCE("category", 'مصاريف تشغيلية')
             ORDER BY total DESC;`,
            ...sampleDateParams
          ),
          client.$queryRawUnsafe<Array<{ nonPatientDebt: number | null }>>(
            `SELECT COALESCE(SUM(
               CASE
                 WHEN d."type" IN ('PATIENT', 'CLINIC') THEN MAX(0, net)
                 ELSE 0
               END
             ), 0) AS nonPatientDebt
             FROM (
               SELECT d."id", d."type",
                 COALESCE(SUM(CASE WHEN dr."type" = 'DEBT' THEN dr."amount" ELSE -dr."amount" END), 0) AS net
               FROM "Debtor" d
               LEFT JOIN "DebtRecord" dr ON dr."debtorId" = d."id" AND dr."sampleId" IS NULL
               WHERE d."patientId" IS NULL
               GROUP BY d."id", d."type"
             ) d;`
          ),
          client.dailyFinancialSummary.findMany({
            orderBy: { day: 'desc' },
            take: 30,
          }),
        ]),
      'financial-summary'
    );

  const sa = sampleAgg?.[0];
  const samplePaid = Number(sa?.totalPaid || 0);
  const extraIncome = Number(ftExtraIncomeAgg?.[0]?.extraIncome || 0);
  const income = samplePaid + extraIncome;
  const cashIncome = Number(sa?.cashIncome || 0) + Number(ftExtraIncomeAgg?.[0]?.cashExtra || 0);
  const electronicIncome =
    Number(sa?.electronicIncome || 0) + Number(ftExtraIncomeAgg?.[0]?.elecExtra || 0);

  const totalExpenses = Number(expAgg?.[0]?.totalExpenses || 0) + Number(ftExtraExpAgg?.[0]?.extraExp || 0);
  const doctorCommissions = Number(sa?.doctorCommissions || 0);
  const reagentCost = Number(reagentAgg?.[0]?.reagentCost || 0);
  const totalRevenue = Number(sa?.totalRevenue || 0);
  const totalDiscounts = Number(sa?.totalDiscounts || 0);
  const totalDebt = Number(sa?.totalDebt || 0) + Number(nonPatDebtRows?.[0]?.nonPatientDebt || 0);
  const net = income - totalExpenses;
  const netProfit = income - totalExpenses - doctorCommissions - reagentCost;

  return {
    timeframe,
    sampleCount: Number(sa?.sampleCount || 0),
    totalGross: Number(sa?.totalGross || 0),
    totalRevenue,
    totalPaid: income,
    income,
    cashIncome,
    electronicIncome,
    totalDiscounts,
    totalDebt,
    totalExpenses,
    expense: totalExpenses,
    doctorCommissions,
    totalCommissions: doctorCommissions,
    reagentCost,
    totalReagentCost: reagentCost,
    net,
    netProfit,
    expenseByCategory: (expCatRows || []).map((r) => ({
      category: String(r.category || 'مصاريف تشغيلية'),
      amount: Number(r.total || 0),
    })),
    dailySummaries: (dailyRows || []).reverse().map((d) => ({
      day: d.day,
      revenue: Number(d.revenue || 0),
      expenses: Number(d.expenses || 0),
      refunds: Number(d.refunds || 0),
      cashTotal: Number(d.cashTotal || 0),
      electronicTotal: Number(d.electronicTotal || 0),
      sampleCount: Number(d.sampleCount || 0),
    })),
  };
}

/**
 * Returns unified paginated cash ledger without double-counting Sample-linked or Expense-mirror FinancialTransaction rows.
 */
export async function listLedgerSql(filter: {
  page?: number;
  limit?: number;
  type?: string;
  search?: string;
  timeframe?: string;
  startDate?: string;
  endDate?: string;
  paymentMethod?: string;
} = {}): Promise<{
  items: any[];
  transactions: any[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  totals: { totalIncome: number; totalExpense: number; net: number };
}> {
  const page = clampPage(filter.page, 1);
  const limit = clampLimit(filter.limit, 50, 200);
  const offset = (page - 1) * limit;

  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const store = mod.getStore();
    const entries: any[] = [];
    for (const s of store.samples || []) {
      if (Number(s.paidAmount || 0) > 0) {
        entries.push({
          id: `smp-${s.id}`,
          source: 'SAMPLE',
          type: 'INCOME',
          category: 'فحوصات مخبرية',
          amount: Number(s.paidAmount),
          paymentMethod: s.paymentMethod || 'نقداً',
          description: `عينة #${s.sampleNumber} - ${s.patient?.name || ''}`,
          createdAt: s.createdAt,
        });
      }
    }
    for (const e of store.expenses || []) {
      entries.push({
        id: e.id,
        source: 'EXPENSE',
        type: 'EXPENSE',
        category: e.category || 'مصاريف تشغيلية',
        amount: Number(e.amount || 0),
        paymentMethod: (e as any).paymentMethod || 'نقداً',
        description: e.description,
        createdAt: e.date || e.createdAt,
      });
    }
    entries.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const total = entries.length;
    const sliced = entries.slice(offset, offset + limit);
    const totalIncome = entries.filter((x) => x.type === 'INCOME').reduce((s, x) => s + x.amount, 0);
    const totalExpense = entries.filter((x) => x.type === 'EXPENSE').reduce((s, x) => s + x.amount, 0);
    return {
      items: sliced,
      transactions: sliced,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      totals: { totalIncome, totalExpense, net: totalIncome - totalExpense },
    };
  }

  const client = await ensureDbReady();
  const bounds = parseDateBounds(filter);
  const outerClauses: string[] = ['1=1'];
  const params: any[] = [];

  if (filter.type && filter.type !== 'ALL') {
    outerClauses.push('u."type" = ?');
    params.push(String(filter.type).toUpperCase());
  }
  if (filter.paymentMethod && filter.paymentMethod !== 'ALL') {
    outerClauses.push('u."paymentMethod" = ?');
    params.push(String(filter.paymentMethod));
  }
  if (bounds) {
    outerClauses.push('u."createdAtMs" >= ? AND u."createdAtMs" <= ?');
    params.push(bounds.startMs, bounds.endMs);
  }
  if (filter.search?.trim()) {
    const q = `%${escapeSqlLike(filter.search.trim())}%`;
    outerClauses.push(
      '(COALESCE(u."description", \'\') LIKE ? ESCAPE \'\\\' OR COALESCE(u."category", \'\') LIKE ? ESCAPE \'\\\' OR COALESCE(u."patientName", \'\') LIKE ? ESCAPE \'\\\' OR CAST(COALESCE(u."voucherNumber", \'\') AS TEXT) LIKE ? ESCAPE \'\\\')'
    );
    params.push(q, q, q, q);
  }

  const hasSearch = Boolean(filter.search?.trim());
  const buildUnifiedCte = (includeSampleVoucherInScan: boolean) => `
    WITH unified AS (
      SELECT
        'smp-' || s."id" AS "id",
        'SAMPLE' AS "source",
        'INCOME' AS "type",
        'فحوصات مخبرية' AS "category",
        CAST(COALESCE(s."paidAmount", 0) AS REAL) AS "amount",
        COALESCE(s."paymentMethod", 'نقداً') AS "paymentMethod",
        'عينة #' || s."sampleNumber" || COALESCE(' - ' || p."name", '') AS "description",
        s."id" AS "sampleId",
        s."sampleNumber" AS "sampleNumber",
        p."name" AS "patientName",
        ${
          includeSampleVoucherInScan
            ? '(SELECT MAX("voucherNumber") FROM "FinancialTransaction" ft WHERE ft."sampleId" = s."id")'
            : 'NULL'
        } AS "voucherNumber",
        ${sqlEpochMs('s."createdAt"')} AS "createdAtMs"
      FROM "Sample" s
      LEFT JOIN "Patient" p ON p."id" = s."patientId"
      WHERE COALESCE(s."isDeleted", 0) = 0
        AND COALESCE(s."status", '') != 'REJECTED'
        AND COALESCE(s."paidAmount", 0) > 0

      UNION ALL

      SELECT
        e."id" AS "id",
        'EXPENSE' AS "source",
        'EXPENSE' AS "type",
        COALESCE(e."category", 'مصاريف تشغيلية') AS "category",
        CAST(COALESCE(e."amount", 0) AS REAL) AS "amount",
        COALESCE(e."paymentMethod", 'نقداً') AS "paymentMethod",
        e."description" AS "description",
        NULL AS "sampleId",
        NULL AS "sampleNumber",
        e."staffName" AS "patientName",
        e."voucherNumber" AS "voucherNumber",
        ${sqlEpochMs('COALESCE(e."date", e."createdAt")')} AS "createdAtMs"
      FROM "Expense" e
      WHERE COALESCE(e."amount", 0) > 0

      UNION ALL

      SELECT
        ft."id" AS "id",
        'TRANSACTION' AS "source",
        CASE
          WHEN UPPER(TRIM(ft."type")) IN ('INCOME_SAMPLE', 'INCOME', 'DEBT_PAYMENT', 'PAYMENT') THEN 'INCOME'
          ELSE 'EXPENSE'
        END AS "type",
        COALESCE(ft."category", ft."type") AS "category",
        CAST(COALESCE(ft."amount", 0) AS REAL) AS "amount",
        COALESCE(ft."paymentMethod", 'نقداً') AS "paymentMethod",
        COALESCE(ft."description", ft."notes", ft."type") AS "description",
        ft."sampleId" AS "sampleId",
        NULL AS "sampleNumber",
        p."name" AS "patientName",
        ft."voucherNumber" AS "voucherNumber",
        ${sqlEpochMs('ft."createdAt"')} AS "createdAtMs"
      FROM "FinancialTransaction" ft
      LEFT JOIN "Patient" p ON p."id" = ft."patientId"
      WHERE ft."sampleId" IS NULL
        AND ft."id" NOT LIKE 'ft-exp-%'
        AND COALESCE(ft."amount", 0) > 0
    )
  `;

  const whereSql = outerClauses.join(' AND ');
  const aggCte = buildUnifiedCte(hasSearch);
  const pageSql = hasSearch
    ? `${buildUnifiedCte(true)}
       SELECT u.*
       FROM unified u
       WHERE ${whereSql}
       ORDER BY u."createdAtMs" DESC, u."id" DESC
       LIMIT ? OFFSET ?;`
    : `${buildUnifiedCte(false)},
       paged AS (
         SELECT u.*
         FROM unified u
         WHERE ${whereSql}
         ORDER BY u."createdAtMs" DESC, u."id" DESC
         LIMIT ? OFFSET ?
       )
       SELECT
         p."id", p."source", p."type", p."category", p."amount", p."paymentMethod",
         p."description", p."sampleId", p."sampleNumber", p."patientName",
         CASE
           WHEN p."source" = 'SAMPLE' AND p."sampleId" IS NOT NULL THEN (
             SELECT MAX(ft."voucherNumber") FROM "FinancialTransaction" ft WHERE ft."sampleId" = p."sampleId"
           )
           ELSE p."voucherNumber"
         END AS "voucherNumber",
         p."createdAtMs"
       FROM paged p;`;

  const [aggRows, pageRows] = await withSqliteRetry(
    () =>
      Promise.all([
        client.$queryRawUnsafe<
          Array<{ total: number | bigint; totalIncome: number | null; totalExpense: number | null }>
        >(
          `${aggCte}
           SELECT
             COUNT(*) AS total,
             COALESCE(SUM(CASE WHEN u."type" = 'INCOME' THEN u."amount" ELSE 0 END), 0) AS totalIncome,
             COALESCE(SUM(CASE WHEN u."type" = 'EXPENSE' THEN u."amount" ELSE 0 END), 0) AS totalExpense
           FROM unified u
           WHERE ${whereSql};`,
          ...params
        ),
        client.$queryRawUnsafe<Array<any>>(
          pageSql,
          ...params,
          limit,
          offset
        ),
      ]),
    'financial-ledger-query'
  );

  const total = Number(aggRows?.[0]?.total || 0);
  const totalIncome = Number(aggRows?.[0]?.totalIncome || 0);
  const totalExpense = Number(aggRows?.[0]?.totalExpense || 0);

  const items = (pageRows || []).map((r) => ({
    id: String(r.id),
    source: String(r.source),
    type: String(r.type),
    category: String(r.category || ''),
    amount: Number(r.amount || 0),
    paymentMethod: String(r.paymentMethod || 'نقداً'),
    description: String(r.description || ''),
    sampleId: r.sampleId ?? null,
    sampleNumber: r.sampleNumber != null ? Number(r.sampleNumber) : null,
    patientName: r.patientName ?? null,
    voucherNumber: r.voucherNumber != null ? Number(r.voucherNumber) : null,
    createdAt: new Date(Number(r.createdAtMs || Date.now())).toISOString(),
  }));

  return {
    items,
    transactions: items,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    totals: {
      totalIncome,
      totalExpense,
      net: totalIncome - totalExpense,
    },
  };
}

export async function listExpensesSql(filter: {
  page?: number;
  limit?: number;
  category?: string;
  search?: string;
  timeframe?: string;
} = {}): Promise<{ expenses: any[]; total: number; totalAmount: number; page: number; limit: number; totalPages: number }> {
  const page = clampPage(filter.page, 1);
  const limit = clampLimit(filter.limit, 100, 200);
  const offset = (page - 1) * limit;

  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const exps = [...(mod.getStore().expenses || [])].sort(
      (a, b) => Date.parse(b.date || b.createdAt) - Date.parse(a.date || a.createdAt)
    );
    const total = exps.length;
    const totalAmount = exps.reduce((s, e) => s + Number(e.amount || 0), 0);
    return {
      expenses: exps.slice(offset, offset + limit),
      total,
      totalAmount,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  const client = await ensureDbReady();
  const where: Record<string, any> = {};
  if (filter.category && filter.category !== 'ALL') where.category = String(filter.category);
  if (filter.search?.trim()) {
    const q = filter.search.trim();
    where.OR = [{ description: { contains: q } }, { staffName: { contains: q } }, { category: { contains: q } }];
  }
  const range = buildLocalDayRange(filter.timeframe);
  if (range) {
    where.date = { gte: new Date(range.startMs), lte: new Date(range.endMs) };
  }

  const [rows, total, sumAgg] = await withSqliteRetry(
    () =>
      Promise.all([
        client.expense.findMany({
          where,
          orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
          skip: offset,
          take: limit,
        }),
        client.expense.count({ where }),
        client.expense.aggregate({ where, _sum: { amount: true } }),
      ]),
    'expenses-list'
  );

  return {
    expenses: rows.map((e) => ({
      id: e.id,
      voucherNumber: e.voucherNumber ?? null,
      description: e.description,
      amount: Number(e.amount || 0),
      category: e.category,
      paymentMethod: e.paymentMethod,
      staffName: e.staffName ?? null,
      staff: e.staffName ? { name: e.staffName } : undefined,
      date: toIsoString(e.date),
      createdAt: toIsoString(e.createdAt),
    })),
    total,
    totalAmount: Number(sumAgg._sum.amount || 0),
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

export async function createExpenseSql(data: {
  description: string;
  amount: number;
  category?: string;
  paymentMethod?: string;
  staffName?: string;
  date?: string;
}): Promise<any> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.addExpense(data);
  }

  const description = String(data?.description || '').trim();
  const amount = Number(data?.amount || 0);
  if (!description || !Number.isFinite(amount) || amount <= 0) {
    throw new Error('بيانات المصروف غير صالحة');
  }

  const client = await ensureDbReady();
  const dateObj = data.date && Number.isFinite(Date.parse(data.date)) ? new Date(data.date) : new Date();
  const id = `exp-${crypto.randomUUID()}`;

  const created = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const voucherNumber = await allocateNextVoucherInTx(tx);
        const category = String(data.category || 'مصاريف تشغيلية');
        const paymentMethod = String(data.paymentMethod || 'نقداً');
        const exp = await tx.expense.create({
          data: {
            id,
            voucherNumber,
            description,
            amount,
            category,
            paymentMethod,
            staffName: data.staffName ?? null,
            date: dateObj,
            createdAt: dateObj,
          },
        });

        await tx.financialTransaction.create({
          data: {
            id: `ft-exp-${id}`,
            voucherNumber,
            type: 'EXPENSE',
            category,
            amount,
            paymentMethod,
            description,
            notes: data.staffName ? `بواسطة: ${data.staffName}` : description,
            createdAt: dateObj,
          },
        });

        return exp;
      }),
    'expense-create'
  );

  await recomputeDailyFinancialSummaries(client, [toLocalDayString(dateObj)]);
  await recordAuditLogSql({
    action: 'CREATE',
    entity: 'EXPENSE',
    entityId: created.id,
    details: `تسجيل مصروف: ${created.description} (${created.amount})`,
  });

  return {
    id: created.id,
    voucherNumber: created.voucherNumber,
    description: created.description,
    amount: Number(created.amount),
    category: created.category,
    paymentMethod: created.paymentMethod,
    staffName: created.staffName,
    staff: created.staffName ? { name: created.staffName } : undefined,
    date: toIsoString(created.date),
    createdAt: toIsoString(created.createdAt),
  };
}

export async function deleteExpenseSql(id: string): Promise<boolean> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.deleteExpense(id);
  }

  const client = await ensureDbReady();
  let expDay = '';
  let desc = '';

  const deleted = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.expense.findUnique({ where: { id: String(id) } });
        if (!existing) return false;
        expDay = toLocalDayString(existing.date ?? existing.createdAt);
        desc = existing.description;
        await tx.financialTransaction.deleteMany({ where: { id: `ft-exp-${existing.id}` } });
        await tx.expense.delete({ where: { id: existing.id } });
        return true;
      }),
    'expense-delete'
  );

  if (!deleted) return false;
  if (expDay) await recomputeDailyFinancialSummaries(client, [expDay]);
  await recordAuditLogSql({
    action: 'DELETE',
    entity: 'EXPENSE',
    entityId: String(id),
    details: `حذف مصروف: ${desc}`,
  });

  return true;
}

export async function getDoctorsWithStatsSql(): Promise<any[]> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const store = mod.getStore();
    return (store.doctors || []).map((doc: any) => {
      const docSamples = (store.samples || []).filter((s: any) => s.doctorId === doc.id);
      return {
        ...doc,
        sampleCount: docSamples.length,
        totalRevenue: docSamples.reduce((sum, s) => sum + Math.max(0, s.priceTotal - (s.discount || 0)), 0),
        totalCommission: docSamples.reduce((sum, s) => sum + Number(s.doctorCommission || 0), 0),
      };
    });
  }

  const client = await ensureDbReady();
  const rows = await withSqliteRetry(
    () =>
      client.$queryRawUnsafe<Array<any>>(`
        SELECT
          d.*,
          COUNT(s."id") AS sampleCount,
          COALESCE(SUM(MAX(0, COALESCE(s."priceTotal", 0) - COALESCE(s."discount", 0))), 0) AS totalRevenue,
          COALESCE(SUM(COALESCE(s."paidAmount", 0)), 0) AS paidRevenue,
          COALESCE(SUM(COALESCE(s."doctorCommission", 0)), 0) AS totalCommission
        FROM "ReferringDoctor" d
        LEFT JOIN "Sample" s
          ON s."doctorId" = d."id"
         AND COALESCE(s."isDeleted", 0) = 0
         AND COALESCE(s."status", '') != 'REJECTED'
        GROUP BY d."id"
        ORDER BY d."name" ASC;
      `),
    'doctors-with-stats'
  );

  return (rows || []).map((d) => ({
    id: String(d.id),
    name: String(d.name || ''),
    phone: d.phone ?? null,
    clinic: d.clinic ?? null,
    clinicAddress: d.clinic ?? null,
    specialty: d.specialty ?? null,
    commissionPercent: Number(d.commissionPercent || 0),
    isActive: d.isActive !== 0 && d.isActive !== false,
    createdAt: toIsoString(d.createdAt),
    sampleCount: Number(d.sampleCount || 0),
    totalRevenue: Number(d.totalRevenue || 0),
    paidRevenue: Number(d.paidRevenue || 0),
    totalCommission: Number(d.totalCommission || 0),
  }));
}

export async function findDoctorSql(id: string): Promise<any | null> {
  if (!id) return null;
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return (mod.getStore().doctors || []).find((d: any) => d.id === id) || null;
  }

  const client = await ensureDbReady();
  const row = await withSqliteRetry(
    () => client.referringDoctor.findUnique({ where: { id: String(id) } }),
    'doctor-find'
  );
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    clinic: row.clinic,
    clinicAddress: row.clinic,
    specialty: row.specialty,
    commissionPercent: Number(row.commissionPercent || 0),
    isActive: row.isActive,
    createdAt: toIsoString(row.createdAt),
  };
}

export async function getDoctorWithSamplesSql(
  id: string,
  options: { limit?: number; dateFilter?: string } = {}
): Promise<any | null> {
  const doctor = await findDoctorSql(id);
  if (!doctor) return null;
  const limit = clampLimit(options.limit, 50, 200);

  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const samples = (mod.getStore().samples || [])
      .filter((s: any) => s.doctorId === id)
      .sort((a: any, b: any) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return {
      ...doctor,
      samples: samples.slice(0, limit),
      stats: {
        sampleCount: samples.length,
        totalRevenue: samples.reduce((sum, s) => sum + Math.max(0, s.priceTotal - (s.discount || 0)), 0),
        totalCommission: samples.reduce((sum, s) => sum + Number(s.doctorCommission || 0), 0),
      },
    };
  }

  const client = await ensureDbReady();
  const range = buildLocalDayRange(options.dateFilter);
  const where: Record<string, any> = { doctorId: String(id), isDeleted: false };
  if (range) where.createdAt = { gte: new Date(range.startMs), lte: new Date(range.endMs) };

  const [samples, agg] = await withSqliteRetry(
    () =>
      Promise.all([
        client.sample.findMany({
          where,
          include: { patient: true, tests: { include: { test: true } } },
          orderBy: { createdAt: 'desc' },
          take: limit,
        }),
        client.sample.aggregate({
          where,
          _count: { _all: true },
          _sum: { priceTotal: true, discount: true, paidAmount: true, doctorCommission: true },
        }),
      ]),
    'doctor-detail-samples'
  );

  const gross = Number(agg._sum.priceTotal || 0);
  const disc = Number(agg._sum.discount || 0);
  return {
    ...doctor,
    samples: samples.map((s) => ({
      id: s.id,
      sampleNumber: s.sampleNumber,
      patientId: s.patientId,
      patient: s.patient,
      status: s.status,
      priceTotal: Number(s.priceTotal || 0),
      discount: Number(s.discount || 0),
      paidAmount: Number(s.paidAmount || 0),
      remainingAmount: Number(s.remainingAmount || 0),
      doctorCommission: Number(s.doctorCommission || 0),
      createdAt: toIsoString(s.createdAt),
      tests: s.tests,
    })),
    stats: {
      sampleCount: Number(agg._count._all || 0),
      totalRevenue: Math.max(0, gross - disc),
      totalPaid: Number(agg._sum.paidAmount || 0),
      totalCommission: Number(agg._sum.doctorCommission || 0),
    },
  };
}

export async function createDoctorSql(data: Record<string, any>): Promise<any> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.addDoctor({ ...data, name: String(data.name || '').trim() });
  }

  const name = String(data?.name || '').trim();
  if (!name) throw new Error('اسم الطبيب مطلوب');

  const client = await ensureDbReady();
  const created = await withSqliteRetry(
    () =>
      client.referringDoctor.create({
        data: {
          id: data.id ? String(data.id) : `doc-${crypto.randomUUID()}`,
          name,
          phone: data.phone ?? null,
          clinic: data.clinic ?? data.clinicAddress ?? null,
          specialty: data.specialty ?? null,
          commissionPercent: Number(data.commissionPercent ?? 0),
          isActive: data.isActive !== false,
        },
      }),
    'doctor-create'
  );

  return {
    ...created,
    clinicAddress: created.clinic,
    createdAt: toIsoString(created.createdAt),
  };
}

export async function updateDoctorSql(id: string, data: Record<string, any>): Promise<any | null> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.updateDoctor(id, data);
  }

  const client = await ensureDbReady();
  const updated = await withSqliteRetry(
    async () => {
      const existing = await client.referringDoctor.findUnique({ where: { id: String(id) } });
      if (!existing) return null;
      return client.referringDoctor.update({
        where: { id: existing.id },
        data: {
          name: data.name !== undefined ? String(data.name).trim() : existing.name,
          phone: data.phone !== undefined ? (data.phone ?? null) : existing.phone,
          clinic:
            data.clinic !== undefined || data.clinicAddress !== undefined
              ? (data.clinic ?? data.clinicAddress ?? null)
              : existing.clinic,
          specialty: data.specialty !== undefined ? (data.specialty ?? null) : existing.specialty,
          commissionPercent:
            data.commissionPercent !== undefined
              ? Number(data.commissionPercent)
              : existing.commissionPercent,
          isActive: data.isActive !== undefined ? Boolean(data.isActive) : existing.isActive,
        },
      });
    },
    'doctor-update'
  );

  return updated
    ? { ...updated, clinicAddress: updated.clinic, createdAt: toIsoString(updated.createdAt) }
    : null;
}

export async function deleteDoctorSql(id: string): Promise<boolean> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const res = mod.deleteDoctor(id);
    if (res.inUse) {
      throw new Error('لا يمكن حذف الطبيب لوجود عينات مرتبطة به');
    }
    return Boolean(res.success);
  }

  const client = await ensureDbReady();
  return withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.referringDoctor.findUnique({ where: { id: String(id) } });
        if (!existing) return false;
        await tx.sample.updateMany({ where: { doctorId: existing.id }, data: { doctorId: null } });
        await tx.patient.updateMany({
          where: { referringDoctorId: existing.id },
          data: { referringDoctorId: null },
        });
        await tx.referringDoctor.delete({ where: { id: existing.id } });
        return true;
      }),
    'doctor-delete'
  );
}

/**
 * Generates dashboard KPIs directly via indexed SQLite aggregates (no O(N) table scans).
 */
export async function getDashboardReportSql(): Promise<any> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const summary = mod.getFinancialSummary();
    const store = mod.getStore();
    return {
      today: summary,
      overall: summary,
      counts: {
        patients: (store.patients || []).length,
        samples: (store.samples || []).length,
        tests: (store.tests || []).length,
        doctors: (store.doctors || []).length,
      },
      recentSamples: (store.samples || []).slice(0, 10),
    };
  }

  const client = await ensureDbReady();
  const todayBounds = buildLocalDayRange('today')!;
  const thirtyDaysAgoMs = Date.now() - 30 * 86_400_000;
  const [
    todaySummary,
    allSummary,
    countsRow,
    topTests,
    recentSamples,
    inventoryAlerts,
  ] = await Promise.all([
    getFinancialSummarySql('today'),
    getFinancialSummarySql('all'),
    withSqliteRetry(
      () =>
        client.$queryRawUnsafe<
          Array<{
            patientCount: number | bigint;
            sampleCount: number | bigint;
            testCount: number | bigint;
            doctorCount: number | bigint;
            pendingSamplesCount: number | bigint;
            criticalSamplesCount: number | bigint;
          }>
        >(
          `SELECT
             (SELECT COUNT(*) FROM "Patient" WHERE "isDeleted" = 0) AS patientCount,
             (SELECT COUNT(*) FROM "Sample" WHERE "isDeleted" = 0) AS sampleCount,
             (SELECT COUNT(*) FROM "TestCatalog" WHERE "active" = 1) AS testCount,
             (SELECT COUNT(*) FROM "ReferringDoctor" WHERE "isActive" = 1) AS doctorCount,
             (SELECT COUNT(*) FROM "Sample" WHERE "isDeleted" = 0 AND "status" IN ('RECEIVED', 'IN_PROGRESS', 'PENDING')) AS pendingSamplesCount,
             (SELECT COUNT(DISTINCT st."sampleId")
              FROM "Sample" s
              JOIN "SampleTest" st ON st."sampleId" = s."id"
              WHERE s."isDeleted" = 0
                AND s."createdAt" >= ? AND s."createdAt" <= ?
                AND st."isCritical" = 1) AS criticalSamplesCount;`,
          todayBounds.startMs,
          todayBounds.endMs
        ),
      'dash-scalar-counts'
    ),
    withSqliteRetry(
      () =>
        client.$queryRawUnsafe<Array<{ testId: string; name: string; code: string | null; cnt: number | bigint }>>(
          `WITH recent_s AS (
             SELECT "id"
             FROM "Sample"
             WHERE "isDeleted" = 0
               AND "createdAt" >= ?
             ORDER BY "createdAt" DESC
             LIMIT 1000
           )
           SELECT st."testId" AS testId, tc."name" AS name, tc."code" AS code, COUNT(*) AS cnt
           FROM recent_s rs
           JOIN "SampleTest" st ON st."sampleId" = rs."id"
           JOIN "TestCatalog" tc ON tc."id" = st."testId"
           GROUP BY st."testId", tc."name", tc."code"
           ORDER BY cnt DESC
           LIMIT 10;`,
          thirtyDaysAgoMs
        ),
      'dash-top-tests'
    ),
    withSqliteRetry(
      () =>
        client.sample.findMany({
          where: { isDeleted: false },
          include: { patient: true, tests: { include: { test: true } } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 10,
        }),
      'dash-recent-samples'
    ),
    getInventoryAlertsSql(),
  ]);

  const cRow = countsRow?.[0];
  return {
    today: todaySummary,
    overall: allSummary,
    counts: {
      patients: Number(cRow?.patientCount || 0),
      samples: Number(cRow?.sampleCount || 0),
      tests: Number(cRow?.testCount || 0),
      doctors: Number(cRow?.doctorCount || 0),
      pendingSamples: Number(cRow?.pendingSamplesCount || 0),
      criticalToday: Number(cRow?.criticalSamplesCount || 0),
    },
    inventoryAlerts: inventoryAlerts.summary,
    topTests: (topTests || []).map((t) => ({
      testId: String(t.testId),
      name: String(t.name),
      code: t.code ?? null,
      count: Number(t.cnt || 0),
    })),
    recentSamples: recentSamples.map((s) => ({
      id: s.id,
      sampleNumber: s.sampleNumber,
      patientName: s.patient?.name || '',
      status: s.status,
      isUrgent: Boolean(s.isUrgent),
      priceTotal: Number(s.priceTotal || 0),
      remainingAmount: Number(s.remainingAmount || 0),
      testCount: s.tests?.length || 0,
      createdAt: toIsoString(s.createdAt),
    })),
  };
}

export async function getTestProfitabilitySql(timeframe = 'all'): Promise<any[]> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.getTestProfitability(timeframe);
  }

  const client = await ensureDbReady();
  const range = buildLocalDayRange(timeframe);
  const dateClause = range
    ? `AND ${sqlEpochMs('s."createdAt"')} >= ? AND ${sqlEpochMs('s."createdAt"')} <= ?`
    : '';
  const params = range ? [range.startMs, range.endMs] : [];

  const rows = await withSqliteRetry(
    () =>
      client.$queryRawUnsafe<
        Array<{
          testId: string;
          code: string | null;
          name: string;
          category: string;
          count: number | bigint;
          totalRevenue: number | null;
          totalCost: number | null;
        }>
      >(
        `SELECT
           st."testId" AS testId,
           tc."code" AS code,
           tc."name" AS name,
           COALESCE(tc."category", 'عام') AS category,
           COUNT(*) AS count,
           COALESCE(SUM(COALESCE(st."priceAtTime", tc."price", 0)), 0) AS totalRevenue,
           COALESCE(SUM(COALESCE(st."costAtTime", tc."costEstimate", 0)), 0) AS totalCost
         FROM "SampleTest" st
         JOIN "Sample" s ON s."id" = st."sampleId"
         JOIN "TestCatalog" tc ON tc."id" = st."testId"
         WHERE COALESCE(s."isDeleted", 0) = 0
           AND COALESCE(s."status", '') != 'REJECTED'
           ${dateClause}
         GROUP BY st."testId", tc."code", tc."name", tc."category"
         ORDER BY totalRevenue DESC;`,
        ...params
      ),
    'financial-test-profitability'
  );

  return (rows || []).map((r) => {
    const totalRevenue = Number(r.totalRevenue || 0);
    const totalCost = Number(r.totalCost || 0);
    const netProfit = totalRevenue - totalCost;
    const marginPercent = totalRevenue > 0 ? Math.round((netProfit / totalRevenue) * 100) : 0;
    return {
      testId: String(r.testId),
      code: r.code ?? null,
      name: String(r.name),
      category: String(r.category),
      count: Number(r.count || 0),
      totalRevenue,
      totalCost,
      netProfit,
      marginPercent,
    };
  });
}

export async function syncPatientDebtorsSql(): Promise<number> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    mod.syncPatientDebtors();
    return 0;
  }

  const client = await ensureDbReady();
  return withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const missingPatients = await tx.$queryRawUnsafe<Array<{ id: string; name: string; phone: string | null }>>(`
          SELECT DISTINCT p."id", p."name", p."phone"
          FROM "Sample" s
          JOIN "Patient" p ON p."id" = s."patientId"
          LEFT JOIN "Debtor" d ON d."patientId" = p."id"
          WHERE COALESCE(s."isDeleted", 0) = 0
            AND COALESCE(s."remainingAmount", 0) > 0
            AND d."id" IS NULL;
        `);

        let created = 0;
        for (const p of missingPatients || []) {
          await tx.debtor.create({
            data: {
              id: `debtor-pat-${p.id}`,
              name: p.name,
              phone: p.phone ?? null,
              type: 'PATIENT',
              patientId: p.id,
            },
          });
          created += 1;
        }
        return created;
      }),
    'debtors-sync-patients'
  );
}

export async function getDebtorsSummarySql(
  type?: string,
  status?: string,
  query?: string
): Promise<{
  debtors: any[];
  summary: {
    totalReceivables: number;
    totalPayables: number;
    netBalance: number;
    activeDebtorsCount: number;
  };
}> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const res = mod.getDebtorsSummary(type, status, query);
    const totalReceivables = Number(res.totals?.totalReceivables || 0);
    const totalPayables = Number(res.totals?.totalPayables || 0);
    return {
      debtors: res.debtors || [],
      summary: {
        totalReceivables,
        totalPayables,
        netBalance: totalReceivables - totalPayables,
        activeDebtorsCount: Number(res.totals?.activeAccounts || 0),
      },
    };
  }

  await syncPatientDebtorsSql();
  const client = await ensureDbReady();

  const [debtorRows, sampleAggRows, standaloneRecRows, lastRecRows] = await withSqliteRetry(
    () =>
      Promise.all([
        client.debtor.findMany({ orderBy: { createdAt: 'desc' } }),
        client.$queryRawUnsafe<
          Array<{ patientId: string; totalBilled: number | null; totalPaid: number | null }>
        >(`
          SELECT
            "patientId" AS patientId,
            COALESCE(SUM(MAX(0, COALESCE("priceTotal", 0) - COALESCE("discount", 0))), 0) AS totalBilled,
            COALESCE(SUM(COALESCE("paidAmount", 0)), 0) AS totalPaid
          FROM "Sample"
          WHERE COALESCE("isDeleted", 0) = 0
            AND COALESCE("status", '') != 'REJECTED'
            AND "patientId" IS NOT NULL
          GROUP BY "patientId";
        `),
        client.$queryRawUnsafe<
          Array<{
            debtorId: string;
            sampleIdNullDebt: number | null;
            sampleIdNullPay: number | null;
            allDebt: number | null;
            allPay: number | null;
            txCount: number | bigint;
          }>
        >(`
          SELECT
            "debtorId" AS debtorId,
            COALESCE(SUM(CASE WHEN "sampleId" IS NULL AND "type" = 'DEBT' THEN "amount" ELSE 0 END), 0) AS sampleIdNullDebt,
            COALESCE(SUM(CASE WHEN "sampleId" IS NULL AND "type" = 'PAYMENT' THEN "amount" ELSE 0 END), 0) AS sampleIdNullPay,
            COALESCE(SUM(CASE WHEN "type" = 'DEBT' THEN "amount" ELSE 0 END), 0) AS allDebt,
            COALESCE(SUM(CASE WHEN "type" = 'PAYMENT' THEN "amount" ELSE 0 END), 0) AS allPay,
            COUNT(*) AS txCount
          FROM "DebtRecord"
          GROUP BY "debtorId";
        `),
        client.$queryRawUnsafe<Array<{ debtorId: string; lastMs: number | string | null }>>(`
          SELECT "debtorId" AS debtorId, MAX(${sqlEpochMs('"createdAt"')}) AS lastMs
          FROM "DebtRecord"
          GROUP BY "debtorId";
        `),
      ]),
    'debtors-summary-query'
  );

  const sampleMap = new Map<string, { billed: number; paid: number }>();
  for (const s of sampleAggRows || []) {
    sampleMap.set(String(s.patientId), {
      billed: Number(s.totalBilled || 0),
      paid: Number(s.totalPaid || 0),
    });
  }

  const recMap = new Map<
    string,
    { nullDebt: number; nullPay: number; allDebt: number; allPay: number; txCount: number }
  >();
  for (const r of standaloneRecRows || []) {
    recMap.set(String(r.debtorId), {
      nullDebt: Number(r.sampleIdNullDebt || 0),
      nullPay: Number(r.sampleIdNullPay || 0),
      allDebt: Number(r.allDebt || 0),
      allPay: Number(r.allPay || 0),
      txCount: Number(r.txCount || 0),
    });
  }

  const lastMap = new Map<string, string>();
  for (const l of lastRecRows || []) {
    const ms = Number(l.lastMs);
    if (Number.isFinite(ms) && ms > 0) lastMap.set(String(l.debtorId), new Date(ms).toISOString());
  }

  let totalReceivables = 0;
  let totalPayables = 0;
  let activeDebtorsCount = 0;

  let enriched = debtorRows.map((d) => {
    const rec = recMap.get(d.id) || { nullDebt: 0, nullPay: 0, allDebt: 0, allPay: 0, txCount: 0 };
    let totalDebt = 0;
    let totalPaid = 0;

    if (d.patientId) {
      const sa = sampleMap.get(d.patientId) || { billed: 0, paid: 0 };
      totalDebt = sa.billed + rec.nullDebt;
      totalPaid = sa.paid + rec.nullPay;
    } else {
      totalDebt = rec.allDebt;
      totalPaid = rec.allPay;
    }

    const remainingBalance = Math.max(0, totalDebt - totalPaid);
    const derivedStatus = remainingBalance <= 0 ? 'PAID' : totalPaid > 0 ? 'PARTIAL' : 'PENDING';

    if (d.type === 'SUPPLIER') {
      totalPayables += remainingBalance;
    } else {
      totalReceivables += remainingBalance;
    }
    if (remainingBalance > 0) activeDebtorsCount += 1;

    return {
      id: d.id,
      name: d.name,
      phone: d.phone ?? null,
      notes: d.notes ?? null,
      type: d.type,
      patientId: d.patientId ?? null,
      createdAt: toIsoString(d.createdAt),
      totalDebt,
      totalPaid,
      remainingBalance,
      status: derivedStatus,
      transactionCount: rec.txCount,
      lastTransactionAt: lastMap.get(d.id) ?? toIsoString(d.createdAt),
    };
  });

  if (type && type !== 'ALL') enriched = enriched.filter((d) => d.type === type);
  if (status && status !== 'ALL') {
    if (status === 'UNPAID' || status === 'PENDING_ONLY') {
      enriched = enriched.filter((d) => d.remainingBalance > 0);
    } else {
      enriched = enriched.filter((d) => d.status === status);
    }
  }
  if (query?.trim()) {
    const q = query.trim().toLowerCase();
    enriched = enriched.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        (d.phone || '').toLowerCase().includes(q) ||
        (d.notes || '').toLowerCase().includes(q)
    );
  }

  enriched.sort((a, b) => b.remainingBalance - a.remainingBalance);

  return {
    debtors: enriched,
    summary: {
      totalReceivables,
      totalPayables,
      netBalance: totalReceivables - totalPayables,
      activeDebtorsCount,
    },
  };
}

export async function createDebtorSql(data: {
  name: string;
  phone?: string;
  notes?: string;
  type: 'PATIENT' | 'SUPPLIER' | 'CLINIC' | 'OTHER';
  patientId?: string;
  initialAmount?: number;
}): Promise<any> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.createDebtor(data);
  }

  const name = String(data?.name || '').trim();
  if (!name) throw new Error('اسم الحساب مطلوب');

  const client = await ensureDbReady();
  const created = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        if (data.patientId) {
          const existing = await tx.debtor.findUnique({ where: { patientId: String(data.patientId) } });
          if (existing) return existing;
        }
        const debtor = await tx.debtor.create({
          data: {
            id: `debtor-${crypto.randomUUID()}`,
            name,
            phone: data.phone ?? null,
            notes: data.notes ?? null,
            type: String(data.type || 'OTHER'),
            patientId: data.patientId ?? null,
          },
        });
        if (data.initialAmount && Number(data.initialAmount) > 0) {
          const voucherNumber = await allocateNextVoucherInTx(tx);
          await tx.debtRecord.create({
            data: {
              debtorId: debtor.id,
              type: 'DEBT',
              amount: Number(data.initialAmount),
              paymentMethod: 'آجل',
              voucherNumber,
              notes: 'رصيد افتتاحي',
            },
          });
        }
        return debtor;
      }),
    'debtor-create'
  );

  return { ...created, createdAt: toIsoString(created.createdAt) };
}

export async function getDebtorStatementSql(debtorId: string): Promise<any> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.getDebtorStatement(debtorId);
  }

  const client = await ensureDbReady();
  const debtor = await withSqliteRetry(
    () =>
      client.debtor.findUnique({
        where: { id: String(debtorId) },
        include: {
          transactions: {
            orderBy: { createdAt: 'desc' },
            take: 100,
          },
        },
      }),
    'debtor-statement-lookup'
  );
  if (!debtor) throw new Error('الحساب غير موجود');

  let patientSamples: any[] = [];
  let totalDebt = 0;
  let totalPaid = 0;

  if (debtor.patientId) {
    const [samples, aggRows, extraTxs] = await withSqliteRetry(
      () =>
        Promise.all([
          client.sample.findMany({
            where: { patientId: debtor.patientId!, isDeleted: false, status: { not: 'REJECTED' } },
            orderBy: { createdAt: 'desc' },
            take: 100,
          }),
          client.$queryRawUnsafe<Array<{ totalBilled: number | null; totalPaid: number | null }>>(
            `SELECT
               COALESCE(SUM(MAX(0, COALESCE("priceTotal", 0) - COALESCE("discount", 0))), 0) AS totalBilled,
               COALESCE(SUM(COALESCE("paidAmount", 0)), 0) AS totalPaid
             FROM "Sample"
             WHERE COALESCE("isDeleted", 0) = 0
               AND COALESCE("status", '') != 'REJECTED'
               AND "patientId" = ?;`,
            debtor.patientId
          ),
          client.$queryRawUnsafe<Array<{ debt: number | null; pay: number | null }>>(
            `SELECT
               COALESCE(SUM(CASE WHEN "type" = 'DEBT' THEN "amount" ELSE 0 END), 0) AS debt,
               COALESCE(SUM(CASE WHEN "type" = 'PAYMENT' THEN "amount" ELSE 0 END), 0) AS pay
             FROM "DebtRecord"
             WHERE "debtorId" = ? AND "sampleId" IS NULL;`,
            debtor.id
          ),
        ]),
      'debtor-statement-patient-agg'
    );

    patientSamples = samples.map((s) => ({
      ...s,
      createdAt: toIsoString(s.createdAt),
    }));
    totalDebt = Number(aggRows?.[0]?.totalBilled || 0) + Number(extraTxs?.[0]?.debt || 0);
    totalPaid = Number(aggRows?.[0]?.totalPaid || 0) + Number(extraTxs?.[0]?.pay || 0);
  } else {
    const sumRows = await withSqliteRetry(
      () =>
        client.$queryRawUnsafe<Array<{ debt: number | null; pay: number | null }>>(
          `SELECT
             COALESCE(SUM(CASE WHEN "type" = 'DEBT' THEN "amount" ELSE 0 END), 0) AS debt,
             COALESCE(SUM(CASE WHEN "type" = 'PAYMENT' THEN "amount" ELSE 0 END), 0) AS pay
           FROM "DebtRecord"
           WHERE "debtorId" = ?;`,
          debtor.id
        ),
      'debtor-statement-standalone-agg'
    );
    totalDebt = Number(sumRows?.[0]?.debt || 0);
    totalPaid = Number(sumRows?.[0]?.pay || 0);
  }

  return {
    debtor: {
      id: debtor.id,
      name: debtor.name,
      phone: debtor.phone,
      notes: debtor.notes,
      type: debtor.type,
      patientId: debtor.patientId,
      createdAt: toIsoString(debtor.createdAt),
      transactions: debtor.transactions.map((t) => ({
        ...t,
        createdAt: toIsoString(t.createdAt),
      })),
    },
    patientSamples,
    summary: {
      totalDebt,
      totalPaid,
      remainingBalance: Math.max(0, totalDebt - totalPaid),
      transactionCount: debtor.transactions.length,
    },
  };
}

export async function recordDebtTransactionSql(
  debtorId: string,
  params: {
    type: 'DEBT' | 'PAYMENT';
    amount: number;
    paymentMethod?: string;
    sampleId?: string;
    notes?: string;
  }
): Promise<any> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.recordDebtTransaction(debtorId, params);
  }

  const amount = Number(params.amount || 0);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('المبلغ يجب أن يكون أكبر من صفر');
  }

  const client = await ensureDbReady();
  const now = new Date();
  const touchedDays = new Set<string>([toLocalDayString(now)]);

  const result = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const debtor = await tx.debtor.findUnique({ where: { id: String(debtorId) } });
        if (!debtor) throw new Error('الحساب غير موجود');

        const voucherNumber = await allocateNextVoucherInTx(tx);
        const paymentMethod = String(params.paymentMethod || 'نقداً');
        let remainingToDistribute = amount;

        if (params.type === 'PAYMENT' && debtor.patientId) {
          if (params.sampleId) {
            const smp = await tx.sample.findFirst({
              where: { id: String(params.sampleId), isDeleted: false },
            });
            if (smp) {
              touchedDays.add(toLocalDayString(smp.createdAt));
              const nextPaid = Number(smp.paidAmount || 0) + amount;
              const nextRem = Math.max(
                0,
                Number(smp.priceTotal || 0) - Number(smp.discount || 0) - nextPaid
              );
              await tx.sample.update({
                where: { id: smp.id },
                data: {
                  paidAmount: nextPaid,
                  remainingAmount: nextRem,
                  paymentStatus: nextRem <= 0 ? 'PAID' : 'PARTIAL',
                },
              });
              remainingToDistribute = 0;
            }
          } else {
            const unpaid = await tx.sample.findMany({
              where: {
                patientId: debtor.patientId,
                isDeleted: false,
                remainingAmount: { gt: 0 },
              },
              orderBy: { createdAt: 'asc' },
            });
            for (const s of unpaid) {
              if (remainingToDistribute <= 0) break;
              const toPay = Math.min(Number(s.remainingAmount || 0), remainingToDistribute);
              touchedDays.add(toLocalDayString(s.createdAt));
              const nextPaid = Number(s.paidAmount || 0) + toPay;
              const nextRem = Math.max(
                0,
                Number(s.priceTotal || 0) - Number(s.discount || 0) - nextPaid
              );
              await tx.sample.update({
                where: { id: s.id },
                data: {
                  paidAmount: nextPaid,
                  remainingAmount: nextRem,
                  paymentStatus: nextRem <= 0 ? 'PAID' : 'PARTIAL',
                },
              });
              remainingToDistribute -= toPay;
            }
          }
        }

        const record = await tx.debtRecord.create({
          data: {
            debtorId: debtor.id,
            sampleId: params.sampleId ?? null,
            type: params.type,
            amount,
            paymentMethod,
            voucherNumber,
            notes: params.notes || (params.type === 'PAYMENT' ? 'استلام دفعة مالية' : 'إضافة دَيْن مالي'),
            createdAt: now,
          },
        });

        // Create a FinancialTransaction when collecting cash or paying a supplier
        if (params.type === 'PAYMENT') {
          const isSupplier = debtor.type === 'SUPPLIER';
          await tx.financialTransaction.create({
            data: {
              voucherNumber,
              type: isSupplier ? 'SUPPLIER_PAYMENT' : 'DEBT_PAYMENT',
              category: isSupplier ? 'مدفوعات موردين' : 'سداد دين',
              amount,
              paymentMethod,
              patientId: debtor.patientId ?? null,
              sampleId: params.sampleId ?? null,
              debtorId: debtor.id,
              description: `${isSupplier ? 'دفعة للمورد' : 'تحصيل ذمة'}: ${debtor.name}`,
              notes: params.notes ?? `سند #${voucherNumber}`,
              createdAt: now,
            },
          });
        }

        return { record, voucherNumber, amount };
      }),
    'debtor-record-tx'
  );

  await recomputeDailyFinancialSummaries(client, Array.from(touchedDays));
  await recordAuditLogSql({
    action: 'PAYMENT',
    entity: 'DEBT',
    entityId: String(debtorId),
    details: `${params.type === 'PAYMENT' ? 'تحصيل دفعة' : 'تسجيل دين'} (${amount}) - سند #${result.voucherNumber}`,
  });

  return {
    transaction: { ...result.record, createdAt: toIsoString(result.record.createdAt) },
    voucherNumber: result.voucherNumber,
    amount: result.amount,
  };
}

export async function settleAllDebtorSql(
  debtorId: string,
  params: { amount?: number; paymentMethod?: string; notes?: string } = {}
): Promise<{ success: boolean; voucherNumber: number; paidAmount: number; newBalance: number }> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    return mod.settleAllDebtor(debtorId, params);
  }

  const statement = await getDebtorStatementSql(debtorId);
  const currentRemaining = Number(statement.summary.remainingBalance || 0);
  if (currentRemaining <= 0) {
    throw new Error('هذا الحساب مسدد بالكامل ولا يوجد عليه رصيد متبقي');
  }

  const payAmount =
    params.amount && Number(params.amount) > 0
      ? Math.min(Number(params.amount), currentRemaining)
      : currentRemaining;

  const res = await recordDebtTransactionSql(debtorId, {
    type: 'PAYMENT',
    amount: payAmount,
    paymentMethod: params.paymentMethod || 'نقداً',
    notes: params.notes || `تسوية وتصفير حساب (${statement.debtor.name})`,
  });

  return {
    success: true,
    voucherNumber: res.voucherNumber,
    paidAmount: payAmount,
    newBalance: Math.max(0, currentRemaining - payAmount),
  };
}

/**
 * Atomically records a single sample's debt payment (full or partial), allocates a monotonic
 * voucher number, creates FinancialTransaction & DebtRecord entries, and updates DailyFinancialSummary.
 */
export async function paySampleRemainingSql(
  sampleId: string,
  params: { amount?: number; paymentMethod?: string; notes?: string } = {}
): Promise<any> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const store = mod.getStore();
    const smp = (store.samples || []).find((s: any) => s.id === sampleId);
    const remaining = smp
      ? Math.max(0, Number(smp.priceTotal || 0) - Number(smp.discount || 0) - Number(smp.paidAmount || 0))
      : 0;
    return mod.paySampleRemaining(sampleId, {
      paidAmount: params.amount != null ? Number(params.amount) : remaining,
      paymentMethod: params.paymentMethod,
      notes: params.notes,
    });
  }

  const client = await ensureDbReady();
  const now = new Date();
  const touchedDays = new Set<string>([toLocalDayString(now)]);

  const result = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const sample = await tx.sample.findFirst({
          where: { id: String(sampleId), isDeleted: false },
          include: { patient: true },
        });
        if (!sample) throw new Error('العينة غير موجودة');

        touchedDays.add(toLocalDayString(sample.createdAt));
        const netTotal = Math.max(0, Number(sample.priceTotal || 0) - Number(sample.discount || 0));
        const currentRemaining = Math.max(
          0,
          netTotal - Number(sample.paidAmount || 0)
        );
        if (currentRemaining <= 0) {
          throw new Error('العينة مسددة بالكامل');
        }

        const requested = params.amount != null ? Number(params.amount) : currentRemaining;
        if (!Number.isFinite(requested) || requested <= 0) {
          throw new Error('مبلغ الدفعة غير صالح');
        }
        const payAmount = Math.min(requested, currentRemaining);
        const nextPaid = Number(sample.paidAmount || 0) + payAmount;
        const nextRemaining = Math.max(0, netTotal - nextPaid);
        const paymentMethod = String(params.paymentMethod || sample.paymentMethod || 'نقداً');
        const voucherNumber = await allocateNextVoucherInTx(tx);

        const updatedSample = await tx.sample.update({
          where: { id: sample.id },
          data: {
            paidAmount: nextPaid,
            remainingAmount: nextRemaining,
            paymentStatus: nextRemaining <= 0 ? 'PAID' : 'PARTIAL',
          },
          include: { patient: true, doctor: true },
        });

        await tx.financialTransaction.create({
          data: {
            voucherNumber,
            type: 'DEBT_PAYMENT',
            category: 'سداد دين',
            amount: payAmount,
            paymentMethod,
            patientId: sample.patientId,
            sampleId: sample.id,
            doctorId: sample.doctorId ?? null,
            description: `تسديد متبقي عينة #${sample.sampleNumber} - ${sample.patient?.name || ''}`,
            notes: params.notes || `سند قبض #${voucherNumber}`,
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
              amount: payAmount,
              paymentMethod,
              voucherNumber,
              notes: params.notes || `سداد عينة #${sample.sampleNumber}`,
              createdAt: now,
            },
          });
        }

        return { updatedSample, voucherNumber, payAmount, nextRemaining };
      }),
    'sample-pay-remaining'
  );

  await recomputeDailyFinancialSummaries(client, Array.from(touchedDays));
  await recordAuditLogSql({
    action: 'PAYMENT',
    entity: 'SAMPLE',
    entityId: String(sampleId),
    details: `تحصيل دفعة ${result.payAmount} للعينة #${result.updatedSample.sampleNumber} (سند #${result.voucherNumber})`,
  });

  return {
    success: true,
    voucherNumber: result.voucherNumber,
    paidAmount: result.payAmount,
    remainingAmount: result.nextRemaining,
    sample: {
      ...result.updatedSample,
      createdAt: toIsoString(result.updatedSample.createdAt),
    },
  };
}

async function computeShiftLiveTotals(client: any, openedAt: Date, closedAt: Date | null) {
  const startMs = openedAt.getTime();
  const endMs = (closedAt ?? new Date()).getTime();
  const electronicSql = sqlElectronicPredicate('"paymentMethod"');

  const [sampleTotals, extraIncomeTotals, expTotals] = await Promise.all([
    client.$queryRawUnsafe(
      `SELECT
         COALESCE(SUM(CASE WHEN NOT ${electronicSql} THEN COALESCE("paidAmount", 0) ELSE 0 END), 0) AS cashSales,
         COALESCE(SUM(CASE WHEN ${electronicSql} THEN COALESCE("paidAmount", 0) ELSE 0 END), 0) AS electronicSales
       FROM "Sample"
       WHERE COALESCE("isDeleted", 0) = 0
         AND COALESCE("status", '') != 'REJECTED'
         AND ${sqlEpochMs('"createdAt"')} >= ? AND ${sqlEpochMs('"createdAt"')} <= ?;`,
      startMs,
      endMs
    ),
    client.$queryRawUnsafe(
      `SELECT
         COALESCE(SUM(CASE WHEN NOT ${electronicSql} THEN COALESCE("amount", 0) ELSE 0 END), 0) AS cashExtra,
         COALESCE(SUM(CASE WHEN ${electronicSql} THEN COALESCE("amount", 0) ELSE 0 END), 0) AS electronicExtra
       FROM "FinancialTransaction"
       WHERE "sampleId" IS NULL
         AND "id" NOT LIKE 'ft-exp-%'
         AND UPPER(TRIM("type")) IN ('DEBT_PAYMENT', 'INCOME', 'INCOME_SAMPLE', 'PAYMENT')
         AND ${sqlEpochMs('"createdAt"')} >= ? AND ${sqlEpochMs('"createdAt"')} <= ?;`,
      startMs,
      endMs
    ),
    client.$queryRawUnsafe(
      `SELECT COALESCE(SUM(COALESCE("amount", 0)), 0) AS expenses
       FROM "Expense"
       WHERE NOT ${electronicSql}
         AND ${sqlEpochMs('COALESCE("date", "createdAt")')} >= ? AND ${sqlEpochMs('COALESCE("date", "createdAt")')} <= ?;`,
      startMs,
      endMs
    ),
  ]);

  const cashSales =
    Number(sampleTotals?.[0]?.cashSales || 0) + Number(extraIncomeTotals?.[0]?.cashExtra || 0);
  const electronicSales =
    Number(sampleTotals?.[0]?.electronicSales || 0) +
    Number(extraIncomeTotals?.[0]?.electronicExtra || 0);
  const expenses = Number(expTotals?.[0]?.expenses || 0);

  return { cashSales, electronicSales, expenses };
}

export async function getCurrentShiftSql(): Promise<any | null> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const store = mod.getStore();
    return (store.shifts || []).find((s: any) => s.status === 'OPEN') || null;
  }

  const client = await ensureDbReady();
  const shift = await withSqliteRetry(
    () =>
      client.cashDrawerShift.findFirst({
        where: { status: 'OPEN' },
        orderBy: { openedAt: 'desc' },
      }),
    'shift-current'
  );
  if (!shift) return null;

  const totals = await withSqliteRetry(
    () => computeShiftLiveTotals(client, shift.openedAt, null),
    'shift-live-totals'
  );
  const expectedCash = Number(shift.startingCash || 0) + totals.cashSales - totals.expenses;

  return {
    id: shift.id,
    shiftNumber: shift.shiftNumber,
    openedById: shift.openedById,
    closedById: shift.closedById,
    openedAt: toIsoString(shift.openedAt),
    closedAt: toIsoString(shift.closedAt),
    startingCash: Number(shift.startingCash || 0),
    cashSales: totals.cashSales,
    electronicSales: totals.electronicSales,
    expenses: totals.expenses,
    expectedCash,
    actualCash: shift.actualCash,
    discrepancy: shift.discrepancy,
    status: shift.status,
    notes: shift.notes,
    createdAt: toIsoString(shift.createdAt),
  };
}

export async function getShiftHistorySql(limit = 50): Promise<any[]> {
  const safeLimit = clampLimit(limit, 50, 200);
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const store = mod.getStore();
    return (store.shifts || []).slice(0, safeLimit);
  }

  const client = await ensureDbReady();
  const rows = await withSqliteRetry(
    () =>
      client.cashDrawerShift.findMany({
        orderBy: { openedAt: 'desc' },
        take: safeLimit,
      }),
    'shift-history'
  );

  return rows.map((s) => ({
    ...s,
    openedAt: toIsoString(s.openedAt),
    closedAt: toIsoString(s.closedAt),
    createdAt: toIsoString(s.createdAt),
  }));
}

export async function openShiftSql(data: {
  startingCash?: number;
  openedById?: string;
  notes?: string;
}): Promise<any> {
  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const store = mod.getStore();
    if (!store.shifts) store.shifts = [];
    const existing = store.shifts.find((s: any) => s.status === 'OPEN');
    if (existing) throw new Error('يوجد وردية صندوق مفتوحة حالياً');
    const shift = {
      id: `shift-${Date.now()}`,
      shiftNumber: store.shifts.length + 1,
      openedById: data.openedById || 'single_operator',
      openedAt: new Date().toISOString(),
      startingCash: Number(data.startingCash || 0),
      status: 'OPEN' as const,
      notes: data.notes ?? null,
      createdAt: new Date().toISOString(),
    };
    store.shifts.unshift(shift);
    mod.saveStoreToFile();
    return shift;
  }

  const client = await ensureDbReady();
  const created = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existingOpen = await tx.cashDrawerShift.findFirst({ where: { status: 'OPEN' } });
        if (existingOpen) {
          throw new Error('يوجد وردية صندوق مفتوحة حالياً');
        }
        const maxRows = await tx.$queryRawUnsafe<Array<{ maxN: number | bigint | null }>>(
          'SELECT COALESCE(MAX("shiftNumber"), 0) AS maxN FROM "CashDrawerShift";'
        );
        const shiftNumber = Number(maxRows?.[0]?.maxN || 0) + 1;

        return tx.cashDrawerShift.create({
          data: {
            id: `shift-${crypto.randomUUID()}`,
            shiftNumber,
            openedById: data.openedById || 'single_operator',
            openedAt: new Date(),
            startingCash: Number(data.startingCash || 0),
            status: 'OPEN',
            notes: data.notes ?? null,
          },
        });
      }),
    'shift-open'
  );

  await recordAuditLogSql({
    action: 'CREATE',
    entity: 'SHIFT',
    entityId: created.id,
    details: `فتح وردية صندوق #${created.shiftNumber} برصيد افتتاحي ${created.startingCash}`,
  });

  return {
    ...created,
    openedAt: toIsoString(created.openedAt),
    closedAt: null,
    createdAt: toIsoString(created.createdAt),
  };
}

export async function closeShiftSql(data: {
  shiftId?: string;
  actualCash: number;
  closedById?: string;
  notes?: string;
}): Promise<any> {
  const actualCash = Number(data.actualCash);
  if (!Number.isFinite(actualCash) || actualCash < 0) {
    throw new Error('قيمة الجرد الفعلي غير صالحة');
  }

  if (!isSqlitePrimaryEnabled()) {
    const mod = await import('../serverStore');
    const store = mod.getStore();
    const shift = (store.shifts || []).find(
      (s: any) => (data.shiftId ? s.id === data.shiftId : s.status === 'OPEN')
    );
    if (!shift || shift.status === 'CLOSED') throw new Error('لا توجد وردية مفتوحة لإغلاقها');
    const summary = mod.getFinancialSummary();
    const expectedCash = Number(shift.startingCash || 0) + Number(summary.todayRevenue || 0) - Number(summary.totalExpenses || 0);
    shift.status = 'CLOSED';
    shift.closedAt = new Date().toISOString();
    shift.closedById = data.closedById || 'single_operator';
    shift.expectedCash = expectedCash;
    shift.actualCash = actualCash;
    shift.discrepancy = actualCash - expectedCash;
    if (data.notes) shift.notes = data.notes;
    mod.saveStoreToFile();
    return shift;
  }

  const client = await ensureDbReady();
  const closedAt = new Date();

  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const shift = await tx.cashDrawerShift.findFirst({
          where: data.shiftId ? { id: String(data.shiftId), status: 'OPEN' } : { status: 'OPEN' },
          orderBy: { openedAt: 'desc' },
        });
        if (!shift) throw new Error('لا توجد وردية مفتوحة لإغلاقها');

        const totals = await computeShiftLiveTotals(tx, shift.openedAt, closedAt);
        const expectedCash = Number(shift.startingCash || 0) + totals.cashSales - totals.expenses;
        const discrepancy = actualCash - expectedCash;

        return tx.cashDrawerShift.update({
          where: { id: shift.id },
          data: {
            status: 'CLOSED',
            closedAt,
            closedById: data.closedById || 'single_operator',
            expectedCash,
            actualCash,
            discrepancy,
            notes: data.notes !== undefined ? data.notes : shift.notes,
          },
        });
      }),
    'shift-close'
  );

  await recordAuditLogSql({
    action: 'UPDATE',
    entity: 'SHIFT',
    entityId: updated.id,
    details: `إغلاق وردية #${updated.shiftNumber} (المتوقع: ${updated.expectedCash}، الفعلي: ${updated.actualCash}، الفرق: ${updated.discrepancy})`,
  });

  return {
    ...updated,
    openedAt: toIsoString(updated.openedAt),
    closedAt: toIsoString(updated.closedAt),
    createdAt: toIsoString(updated.createdAt),
  };
}
