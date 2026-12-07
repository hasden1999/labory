import { NextResponse } from 'next/server';
import {
  buildLocalDayRange,
  ensureReadOnlyDbReady,
  getFinancialCacheVersion,
  getFinancialSummarySql,
  getInventoryAlertsSql,
  getSampleRepoCacheVersion,
  isSqlitePrimaryEnabled,
  listDevicesSql,
  listExpensesSql,
  listIncomingResultsSql,
  listSamplesSql,
  toEpochMs,
  toIsoString,
} from '../../../../lib/repos';
import { withSqliteRetry } from '../../../../lib/sqliteLock';
import { enforceOptionalRequestApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

const DASHBOARD_CACHE_TTL_MS = 60 * 1000;
const DASHBOARD_CACHE_MAX = 16;

interface DashboardCacheEntry {
  expiresAt: number;
  payload: any;
}

const globalForDashboardCache = globalThis as unknown as {
  __labryoDashboardCacheMap?: Map<string, DashboardCacheEntry>;
};

function getDashboardCacheMap(): Map<string, DashboardCacheEntry> {
  if (!globalForDashboardCache.__labryoDashboardCacheMap) {
    globalForDashboardCache.__labryoDashboardCacheMap = new Map();
  }
  return globalForDashboardCache.__labryoDashboardCacheMap;
}

type DashboardRangeKey = 'today' | 'week' | 'month' | 'year' | 'all';

function resolveDashboardAnalyticsBounds(
  rawRange: string | null,
  todayEndMs: number
): { rangeKey: DashboardRangeKey; startMs: number | null; endMs: number | null } {
  const normalized = String(rawRange || 'month').trim().toLowerCase();
  if (normalized === 'all') {
    return { rangeKey: 'all', startMs: null, endMs: null };
  }
  if (normalized === 'today') {
    const today = buildLocalDayRange('today')!;
    return { rangeKey: 'today', startMs: today.startMs, endMs: today.endMs };
  }
  if (normalized === 'week') {
    return { rangeKey: 'week', startMs: todayEndMs - 7 * 86_400_000, endMs: todayEndMs };
  }
  if (normalized === 'year') {
    return { rangeKey: 'year', startMs: todayEndMs - 365 * 86_400_000, endMs: todayEndMs };
  }
  // Default 'month' (rolling 30 days) avoids unbounded multi-year scans on SampleTest/Sample (AUD-27)
  return { rangeKey: 'month', startMs: todayEndMs - 30 * 86_400_000, endMs: todayEndMs };
}

export async function GET(request: Request) {
  const rbacGuard = await enforceOptionalRequestApiRbac(request, {
    routePath: '/api/reports/dashboard',
    method: 'GET',
  });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const todayBounds = buildLocalDayRange('today')!;

    if (!isSqlitePrimaryEnabled()) {
      const [allSum, todaySum, recentExpRes, devices, alertsRes, sampleRes, incomingRes] =
        await Promise.all([
          getFinancialSummarySql('all'),
          getFinancialSummarySql('today'),
          listExpensesSql({ limit: 8 }),
          listDevicesSql(),
          getInventoryAlertsSql().catch(() => null),
          listSamplesSql({ limit: 200, includeDeltaCheck: false }),
          listIncomingResultsSql({ limit: 200 }),
        ]);

      const samples = sampleRes.samples || [];
      const hourlyArrivals = new Array(24).fill(0);
      let tatMinutesSum = 0;
      let completedCount = 0;
      let delayedCount = 0;
      let readyCount = 0;
      let receivedCount = 0;
      let inProgressCount = 0;
      let deliveredCount = 0;
      let rejectedSamplesCount = 0;
      let urgentPendingCount = 0;
      const departmentCounts: Record<string, number> = {};
      const criticalAlerts: any[] = [];
      const commMap = new Map<
        string,
        { doctorId: string; doctorName: string; samplesCount: number; totalCommission: number }
      >();

      for (const s of samples) {
        if (s.status === 'READY') readyCount++;
        else if (s.status === 'RECEIVED') receivedCount++;
        else if (s.status === 'IN_PROGRESS') inProgressCount++;
        else if (s.status === 'DELIVERED') deliveredCount++;
        else if (s.status === 'REJECTED') rejectedSamplesCount++;
        if (s.isUrgent && s.status !== 'DELIVERED') urgentPendingCount++;

        const t = new Date(s.createdAt).getTime();
        if (t >= todayBounds.startMs && t <= todayBounds.endMs) {
          const hr = new Date(t).getHours();
          if (hr >= 0 && hr < 24) hourlyArrivals[hr]++;
          if (s.status === 'READY' || s.status === 'DELIVERED') {
            const duration = Math.round((new Date(s.updatedAt || s.createdAt).getTime() - t) / 60000);
            if (duration > 0) {
              tatMinutesSum += duration;
              completedCount++;
            }
          } else {
            const elapsed = Math.round((Date.now() - t) / 60000);
            if (elapsed > (s.isUrgent ? 45 : 90)) delayedCount++;
          }
        }

        const comm = Number(s.doctorCommission || 0);
        if (comm > 0) {
          const doctorId = String(s.doctorId || s.doctor?.id || 'unknown');
          const doctorName = s.doctor?.name || s.referringDoctorName || 'طبيب غير محدد';
          const entry = commMap.get(doctorId) || {
            doctorId,
            doctorName,
            samplesCount: 0,
            totalCommission: 0,
          };
          entry.samplesCount += 1;
          entry.totalCommission += comm;
          commMap.set(doctorId, entry);
        }

        for (const st of s.tests || []) {
          const cat = st.test?.category || 'عام';
          departmentCounts[cat] = (departmentCounts[cat] || 0) + 1;
          if (st.isCritical) {
            criticalAlerts.push({
              id: st.id || `${s.id}-${st.testId}`,
              testName: st.test?.name || 'فحص حرج',
              testCode: st.test?.code || '',
              resultValue: st.resultValue || '',
              unit: st.unit || '',
              refRange: st.refRangeText || '',
              sampleNumber: s.sampleNumber,
              sampleId: s.id,
              patientName: s.patient?.name || 'مريض غير معروف',
              patientPhone: s.patient?.phone || '',
              isUrgent: !!s.isUrgent,
              createdAt: s.createdAt,
            });
          }
        }
      }

      let todayIncomingTotal = 0;
      let todayIncomingApplied = 0;
      for (const inc of incomingRes || []) {
        const t = new Date(inc.createdAt || inc.receivedAt || 0).getTime();
        if (Number.isFinite(t) && t >= todayBounds.startMs) {
          todayIncomingTotal += 1;
          if (inc.status === 'APPLIED') todayIncomingApplied += 1;
        }
      }

      const averageTatMinutes = completedCount > 0 ? Math.round(tatMinutesSum / completedCount) : 0;
      const totalPaidCash = Number(allSum.totalPaid || 0);
      const totalExpenses = Number(allSum.totalExpenses || 0);
      const totalDoctorCommissions = Number(allSum.totalCommissions || 0);
      const inventoryAlerts = alertsRes?.summary
        ? {
            expiredCount: alertsRes.summary.expiredCount,
            expiringCount: alertsRes.summary.expiringSoonCount,
            expiringSoonCount: alertsRes.summary.expiringSoonCount,
            lowStockCount: alertsRes.summary.lowStockCount,
          }
        : { expiredCount: 0, expiringCount: 0, expiringSoonCount: 0, lowStockCount: 0 };

      return NextResponse.json({
        summary: {
          totalSamplesCount: Number(allSum.sampleCount || samples.length),
          todaySamplesCount: Number(todaySum.sampleCount || 0),
          totalRevenue: Number(allSum.totalGross || 0),
          todayRevenue: Number(todaySum.totalGross || 0),
          totalPaidCash,
          todayPaidCash: Number(todaySum.totalPaid || 0),
          totalRemainingDebts: Number(allSum.totalDebt || 0),
          totalExpenses,
          totalDoctorCommissions,
          netProfit: totalPaidCash - totalExpenses - totalDoctorCommissions,
          urgentPendingCount,
          criticalCount: criticalAlerts.length,
          averageTatMinutes,
          delayedCount,
          rejectedSamplesCount,
        },
        statusBreakdown: {
          RECEIVED: receivedCount,
          IN_PROGRESS: inProgressCount,
          READY: readyCount,
          DELIVERED: deliveredCount,
          REJECTED: rejectedSamplesCount,
        },
        departmentCounts,
        doctorCommissionsSummary: Array.from(commMap.values())
          .sort((a, b) => b.totalCommission - a.totalCommission)
          .slice(0, 10),
        inventoryAlerts,
        recentExpenses: recentExpRes.expenses || [],
        operationalCockpit: {
          averageTatMinutes,
          delayedCount,
          hourlyArrivals,
          criticalAlerts: criticalAlerts.slice(0, 6),
          deviceStatus: {
            totalDevices: devices.length,
            activeDevices: devices.filter((d: any) => d.isActive !== false).length,
            devices,
            todayIncomingTotal,
            todayIncomingApplied,
            automationRate:
              todayIncomingTotal > 0 ? Math.round((todayIncomingApplied / todayIncomingTotal) * 100) : 0,
          },
        },
      });
    }

    const reqUrl = request?.url ? new URL(request.url, 'http://localhost') : null;
    const analyticsBounds = resolveDashboardAnalyticsBounds(
      reqUrl?.searchParams.get('range') ?? null,
      todayBounds.endMs
    );
    const cacheKey = `${process.env.DATABASE_URL || ''}:${todayBounds.startMs}:${analyticsBounds.rangeKey}:${getSampleRepoCacheVersion()}:${getFinancialCacheVersion()}`;
    const cacheMap = getDashboardCacheMap();
    const cachedDash = cacheMap.get(cacheKey);
    if (cachedDash && Date.now() < cachedDash.expiresAt) {
      return NextResponse.json(cachedDash.payload);
    }

    const client = await ensureReadOnlyDbReady();
    const analyticsDateClause =
      analyticsBounds.startMs !== null && analyticsBounds.endMs !== null
        ? 'AND s."createdAt" >= ? AND s."createdAt" <= ?'
        : '';
    const analyticsDateParams =
      analyticsBounds.startMs !== null && analyticsBounds.endMs !== null
        ? [analyticsBounds.startMs, analyticsBounds.endMs]
        : [];

    const [
      allSum,
      todaySum,
      recentExpRes,
      devices,
      alertsRes,
      statusRows,
      todaySampleRows,
      criticalCountRows,
      criticalSampleRows,
      deptRows,
      doctorRows,
      incomingRows,
    ] = await Promise.all([
      getFinancialSummarySql('all'),
      getFinancialSummarySql('today'),
      listExpensesSql({ limit: 8 }),
      listDevicesSql(),
      getInventoryAlertsSql().catch(() => null),
      withSqliteRetry(
        () =>
          client.$queryRawUnsafe<
            Array<{ status: string; cnt: number | bigint; urgentPendingCnt: number | bigint }>
          >(
            `SELECT "status",
                    COUNT(*) AS cnt,
                    SUM(CASE WHEN "isUrgent" = 1 AND "status" <> 'DELIVERED' THEN 1 ELSE 0 END) AS urgentPendingCnt
             FROM "Sample"
             WHERE "isDeleted" = 0
             GROUP BY "status";`
          ),
        'dash-status-breakdown'
      ),
      withSqliteRetry(
        () =>
          client.$queryRawUnsafe<
            Array<{ createdAt: number | bigint; updatedAt: number | bigint; status: string; isUrgent: number }>
          >(
            `SELECT "createdAt", "updatedAt", "status", "isUrgent"
             FROM "Sample"
             WHERE "isDeleted" = 0
               AND "createdAt" >= ? AND "createdAt" <= ?;`,
            todayBounds.startMs,
            todayBounds.endMs
          ),
        'dash-today-samples'
      ),
      withSqliteRetry(
        () =>
          client.$queryRawUnsafe<Array<{ cnt: number | bigint }>>(
            `SELECT COUNT(*) AS cnt
             FROM "SampleTest" st
             JOIN "Sample" s ON s."id" = st."sampleId"
             WHERE s."isDeleted" = 0
               AND st."isCritical" = 1;`
          ),
        'dash-critical-count'
      ),
      withSqliteRetry(
        () =>
          client.$queryRawUnsafe<
            Array<{
              id: string;
              testId: string;
              resultValue: string | null;
              unit: string | null;
              refRangeText: string | null;
              testName: string | null;
              testCode: string | null;
              sampleId: string;
              sampleNumber: number;
              isUrgent: number;
              createdAt: number | bigint;
              patientName: string | null;
              patientPhone: string | null;
            }>
          >(
            `SELECT st."id" AS id, st."testId" AS testId, st."resultValue" AS resultValue,
                    st."unit" AS unit, st."refRangeText" AS refRangeText,
                    tc."name" AS testName, tc."code" AS testCode,
                    s."id" AS sampleId, s."sampleNumber" AS sampleNumber,
                    s."isUrgent" AS isUrgent, s."createdAt" AS createdAt,
                    p."name" AS patientName, p."phone" AS patientPhone
             FROM "SampleTest" st
             JOIN "Sample" s ON s."id" = st."sampleId"
             LEFT JOIN "TestCatalog" tc ON tc."id" = st."testId"
             LEFT JOIN "Patient" p ON p."id" = s."patientId"
             WHERE s."isDeleted" = 0
               AND st."isCritical" = 1
             ORDER BY s."createdAt" DESC
             LIMIT 6;`
          ),
        'dash-critical-top6'
      ),
      withSqliteRetry(
        () =>
          client.$queryRawUnsafe<Array<{ category: string; cnt: number | bigint }>>(
            `SELECT COALESCE(tc."category", 'عام') AS category, COUNT(*) AS cnt
             FROM "Sample" s
             JOIN "SampleTest" st ON st."sampleId" = s."id"
             LEFT JOIN "TestCatalog" tc ON tc."id" = st."testId"
             WHERE s."isDeleted" = 0
               ${analyticsDateClause}
             GROUP BY COALESCE(tc."category", 'عام');`,
            ...analyticsDateParams
          ),
        'dash-dept-counts'
      ),
      withSqliteRetry(
        () =>
          client.$queryRawUnsafe<
            Array<{
              doctorId: string;
              doctorName: string;
              samplesCount: number | bigint;
              totalCommission: number;
            }>
          >(
            `SELECT COALESCE(s."doctorId", 'unknown') AS doctorId,
                    COALESCE(rd."name", s."referringDoctorName", 'طبيب غير محدد') AS doctorName,
                    COUNT(*) AS samplesCount,
                    SUM(COALESCE(s."doctorCommission", 0)) AS totalCommission
             FROM "Sample" s
             LEFT JOIN "ReferringDoctor" rd ON rd."id" = s."doctorId"
             WHERE s."isDeleted" = 0
               AND s."doctorCommission" > 0
               ${analyticsDateClause}
             GROUP BY COALESCE(s."doctorId", 'unknown'),
                      COALESCE(rd."name", s."referringDoctorName", 'طبيب غير محدد')
             ORDER BY totalCommission DESC
             LIMIT 10;`,
            ...analyticsDateParams
          ),
        'dash-doc-commissions'
      ),
      withSqliteRetry(
        () =>
          client.$queryRawUnsafe<
            Array<{ totalCnt: number | bigint; appliedCnt: number | bigint | null }>
          >(
            `SELECT COUNT(*) AS totalCnt,
                    SUM(CASE WHEN "status" = 'APPLIED' THEN 1 ELSE 0 END) AS appliedCnt
             FROM "IncomingResult"
             WHERE "receivedAt" >= ?;`,
            todayBounds.startMs
          ),
        'dash-incoming-stats'
      ),
    ]);

    const statusCounts: Record<string, number> = {};
    let totalSamplesCount = 0;
    let urgentPendingCount = 0;
    for (const row of statusRows || []) {
      const cnt = Number(row.cnt || 0);
      totalSamplesCount += cnt;
      urgentPendingCount += Number(row.urgentPendingCnt || 0);
      statusCounts[String(row.status)] = (statusCounts[String(row.status)] || 0) + cnt;
    }

    const hourlyArrivals = new Array(24).fill(0);
    let tatMinutesSum = 0;
    let completedCount = 0;
    let delayedCount = 0;
    for (const row of todaySampleRows || []) {
      const createdMs = toEpochMs(row.createdAt as any);
      if (createdMs === null) continue;
      const hr = new Date(createdMs).getHours();
      if (hr >= 0 && hr < 24) hourlyArrivals[hr]++;
      if (row.status === 'READY' || row.status === 'DELIVERED') {
        const updatedMs = toEpochMs(row.updatedAt as any) ?? createdMs;
        const duration = Math.round((updatedMs - createdMs) / 60000);
        if (duration > 0) {
          tatMinutesSum += duration;
          completedCount++;
        }
      } else {
        const elapsed = Math.round((Date.now() - createdMs) / 60000);
        if (elapsed > (row.isUrgent ? 45 : 90)) delayedCount++;
      }
    }

    const averageTatMinutes = completedCount > 0 ? Math.round(tatMinutesSum / completedCount) : 0;
    const criticalAlerts = (criticalSampleRows || []).map((r) => ({
      id: r.id || `${r.sampleId}-${r.testId}`,
      testName: r.testName || 'فحص حرج',
      testCode: r.testCode || '',
      resultValue: r.resultValue || '',
      unit: r.unit || '',
      refRange: r.refRangeText || '',
      sampleNumber: r.sampleNumber,
      sampleId: r.sampleId,
      patientName: r.patientName || 'مريض غير معروف',
      patientPhone: r.patientPhone || '',
      isUrgent: Boolean(r.isUrgent),
      createdAt: toIsoString(r.createdAt as any),
    }));

    const departmentCounts: Record<string, number> = {};
    for (const d of deptRows || []) {
      departmentCounts[String(d.category || 'عام')] = Number(d.cnt || 0);
    }

    const doctorCommissionsSummary = (doctorRows || []).map((d) => ({
      doctorId: String(d.doctorId),
      doctorName: String(d.doctorName || 'طبيب غير محدد'),
      samplesCount: Number(d.samplesCount || 0),
      totalCommission: Number(d.totalCommission || 0),
    }));

    const inventoryAlerts = alertsRes?.summary
      ? {
          expiredCount: alertsRes.summary.expiredCount,
          expiringCount: alertsRes.summary.expiringSoonCount,
          expiringSoonCount: alertsRes.summary.expiringSoonCount,
          lowStockCount: alertsRes.summary.lowStockCount,
        }
      : { expiredCount: 0, expiringCount: 0, expiringSoonCount: 0, lowStockCount: 0 };

    const totalPaidCash = Number(allSum.totalPaid || 0);
    const totalExpenses = Number(allSum.totalExpenses || 0);
    const totalDoctorCommissions = Number(allSum.totalCommissions || 0);
    const netProfit = totalPaidCash - totalExpenses - totalDoctorCommissions;

    const todayIncomingTotal = Number(incomingRows?.[0]?.totalCnt || 0);
    const todayIncomingApplied = Number(incomingRows?.[0]?.appliedCnt || 0);
    const automationRate =
      todayIncomingTotal > 0 ? Math.round((todayIncomingApplied / todayIncomingTotal) * 100) : 0;

    const payload = {
      range: analyticsBounds.rangeKey,
      summary: {
        totalSamplesCount,
        todaySamplesCount: Number(todaySum.sampleCount || (todaySampleRows || []).length),
        totalRevenue: Number(allSum.totalGross || 0),
        todayRevenue: Number(todaySum.totalGross || 0),
        totalPaidCash,
        todayPaidCash: Number(todaySum.totalPaid || 0),
        totalRemainingDebts: Number(allSum.totalDebt || 0),
        totalExpenses,
        totalDoctorCommissions,
        netProfit,
        urgentPendingCount,
        criticalCount: Number(criticalCountRows?.[0]?.cnt || 0),
        averageTatMinutes,
        delayedCount,
        rejectedSamplesCount: statusCounts.REJECTED || 0,
      },
      statusBreakdown: {
        RECEIVED: statusCounts.RECEIVED || 0,
        IN_PROGRESS: statusCounts.IN_PROGRESS || 0,
        READY: statusCounts.READY || 0,
        DELIVERED: statusCounts.DELIVERED || 0,
        REJECTED: statusCounts.REJECTED || 0,
      },
      departmentCounts,
      doctorCommissionsSummary,
      inventoryAlerts,
      recentExpenses: recentExpRes.expenses || [],
      operationalCockpit: {
        averageTatMinutes,
        delayedCount,
        hourlyArrivals,
        criticalAlerts,
        deviceStatus: {
          totalDevices: devices.length,
          activeDevices: devices.filter((d: any) => d.isActive !== false).length,
          devices,
          todayIncomingTotal,
          todayIncomingApplied,
          automationRate,
        },
      },
    };
    if (cacheMap.size >= DASHBOARD_CACHE_MAX) {
      const oldestKey = cacheMap.keys().next().value;
      if (oldestKey !== undefined) cacheMap.delete(oldestKey);
    }
    cacheMap.set(cacheKey, {
      expiresAt: Date.now() + DASHBOARD_CACHE_TTL_MS,
      payload,
    });
    return NextResponse.json(payload);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل تحميل تقرير لوحة التحكم', { logTag: 'reports_dashboard' });
  }
}
