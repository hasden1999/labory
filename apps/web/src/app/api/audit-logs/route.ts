import { NextRequest, NextResponse } from 'next/server';
import {
  ensureReadOnlyDbReady,
  isSqlitePrimaryEnabled,
  listAuditLogsSql,
  verifyAuditLogChainSql,
} from '../../../lib/repos';
import { withSqliteRetry } from '../../../lib/sqliteLock';
import { enforceApiRbac } from '../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

const DEFAULT_AUDIT_WINDOW_DAYS = 30;

export async function GET(request: NextRequest) {
  try {
    const guard = await enforceApiRbac(request, { routePath: '/api/audit-logs', method: 'GET' });
    if (!guard.ok) return guard.response;

    const { searchParams } = new URL(request.url);
    const view = (searchParams.get('view') || '').trim().toLowerCase();
    const reportFilter = (searchParams.get('reportFilter') || 'ALL').trim().toUpperCase();
    const verifyChain =
      searchParams.get('verifyChain') === '1' || searchParams.get('verifyChain') === 'true';
    const action = searchParams.get('action');
    const entity = searchParams.get('entity');
    const entityId = searchParams.get('entityId');
    const userId = searchParams.get('userId');
    const query = searchParams.get('query');
    const startDateParam = searchParams.get('startDate');
    const endDateParam = searchParams.get('endDate');
    const showAll = searchParams.get('all') === '1' || searchParams.get('all') === 'true';
    const limitParam = searchParams.get('limit');
    const offsetParam = searchParams.get('offset');
    const pageParam = searchParams.get('page');

    const take = Math.min(Math.max(parseInt(limitParam || '50', 10) || 50, 1), 200);
    const skip =
      offsetParam !== null
        ? Math.max(parseInt(offsetParam || '0', 10) || 0, 0)
        : pageParam !== null
          ? (Math.max(1, parseInt(pageParam || '1', 10) || 1) - 1) * take
          : 0;

    // AUD-119: Bound default AuditLog scan to last 30 days using AuditLog_createdAt_idx
    // unless caller explicitly requests ?all=1, specific entityId, or custom startDate/endDate.
    let appliedStartDate: string | null = null;
    const createdAtFilter: { gte?: Date; lte?: Date } = {};
    if (startDateParam && startDateParam.trim()) {
      const ms = Date.parse(startDateParam.trim());
      if (Number.isFinite(ms)) {
        createdAtFilter.gte = new Date(ms);
        appliedStartDate = createdAtFilter.gte.toISOString();
      }
    } else if (!showAll && !endDateParam && !entityId) {
      createdAtFilter.gte = new Date(Date.now() - DEFAULT_AUDIT_WINDOW_DAYS * 86_400_000);
      appliedStartDate = createdAtFilter.gte.toISOString();
    }
    if (endDateParam && endDateParam.trim()) {
      const trimmed = endDateParam.trim();
      const ms = Date.parse(trimmed);
      if (Number.isFinite(ms)) {
        const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(trimmed);
        createdAtFilter.lte = new Date(isDateOnly ? ms + 86_399_999 : ms);
      }
    }

    // Issued & Amended Reports Registry View (`?view=reports`) — OWNER-only, Read-Only pool
    if (view === 'reports' && isSqlitePrimaryEnabled()) {
      const client = await ensureReadOnlyDbReady();
      const issuedClause: any = {
        OR: [
          { printCount: { gt: 0 } },
          { printedAt: { not: null } },
          { reportVersion: { gt: 1 } },
          { status: { in: ['VERIFIED', 'DELIVERED'] } },
        ],
      };

      const whereAnd: any[] = [{ isDeleted: false }, issuedClause];

      if (reportFilter === 'AMENDED') {
        whereAnd.push({ reportVersion: { gt: 1 } });
      } else if (reportFilter === 'PRINTED') {
        whereAnd.push({ OR: [{ printCount: { gt: 0 } }, { printedAt: { not: null } }] });
      } else if (reportFilter === 'DELIVERED') {
        whereAnd.push({ OR: [{ status: 'DELIVERED' }, { deliveredAt: { not: null } }] });
      } else if (reportFilter === 'VERIFIED') {
        whereAnd.push({ OR: [{ status: 'VERIFIED' }, { verifiedAt: { not: null } }] });
      }

      if (createdAtFilter.gte || createdAtFilter.lte) {
        whereAnd.push({ createdAt: createdAtFilter });
      }

      if (query && query.trim()) {
        const q = query.trim();
        const num = /^\d+$/.test(q) ? Number(q) : null;
        whereAnd.push({
          OR: [
            ...(num !== null && Number.isFinite(num) ? [{ sampleNumber: num }] : []),
            { patient: { name: { contains: q } } },
            { lastAmendmentReason: { contains: q } },
          ],
        });
      }

      const where = { AND: whereAnd };
      const statsBaseWhere = {
        AND: [
          { isDeleted: false },
          issuedClause,
          ...(createdAtFilter.gte || createdAtFilter.lte ? [{ createdAt: createdAtFilter }] : []),
        ],
      };

      const [rows, total, totalIssued, totalAmended, totalDelivered] = await withSqliteRetry(
        () =>
          Promise.all([
            client.sample.findMany({
              where,
              orderBy: [{ printedAt: 'desc' }, { createdAt: 'desc' }],
              take,
              skip,
              select: {
                id: true,
                sampleNumber: true,
                status: true,
                createdAt: true,
                printedAt: true,
                printCount: true,
                deliveredAt: true,
                verifiedAt: true,
                verifiedById: true,
                reportVersion: true,
                lastAmendmentReason: true,
                patientAgeSnapshot: true,
                patientGenderSnapshot: true,
                patient: {
                  select: { id: true, name: true, phone: true, age: true, gender: true },
                },
                amendments: {
                  orderBy: { version: 'desc' },
                  select: {
                    id: true,
                    version: true,
                    reason: true,
                    previousSnapshotJson: true,
                    changesJson: true,
                    amendedById: true,
                    amendedByName: true,
                    createdAt: true,
                  },
                },
              },
            }),
            client.sample.count({ where }),
            client.sample.count({ where: statsBaseWhere }),
            client.sample.count({
              where: { AND: [...statsBaseWhere.AND, { reportVersion: { gt: 1 } }] },
            }),
            client.sample.count({
              where: {
                AND: [
                  ...statsBaseWhere.AND,
                  { OR: [{ status: 'DELIVERED' }, { deliveredAt: { not: null } }] },
                ],
              },
            }),
          ]),
        'audit-issued-reports-api'
      );

      return NextResponse.json({
        reports: rows.map((r) => ({
          id: r.id,
          sampleNumber: r.sampleNumber,
          status: r.status,
          createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
          printedAt: r.printedAt instanceof Date ? r.printedAt.toISOString() : r.printedAt,
          printCount: Number(r.printCount || 0),
          deliveredAt: r.deliveredAt instanceof Date ? r.deliveredAt.toISOString() : r.deliveredAt,
          verifiedAt: r.verifiedAt instanceof Date ? r.verifiedAt.toISOString() : r.verifiedAt,
          verifiedById: r.verifiedById ?? null,
          reportVersion: Number(r.reportVersion || 1),
          lastAmendmentReason: r.lastAmendmentReason ?? null,
          patientAgeSnapshot: r.patientAgeSnapshot ?? null,
          patientGenderSnapshot: r.patientGenderSnapshot ?? null,
          patient: r.patient,
          amendments: (r.amendments || []).map((am) => ({
            id: am.id,
            version: Number(am.version),
            reason: am.reason,
            previousSnapshotJson: am.previousSnapshotJson,
            changesJson: am.changesJson,
            amendedById: am.amendedById ?? null,
            amendedByName: am.amendedByName ?? null,
            createdAt: am.createdAt instanceof Date ? am.createdAt.toISOString() : am.createdAt,
          })),
        })),
        total,
        limit: take,
        offset: skip,
        windowDays: !showAll && !startDateParam && !endDateParam ? DEFAULT_AUDIT_WINDOW_DAYS : null,
        appliedStartDate,
        stats: {
          totalIssued,
          totalAmended,
          totalDelivered,
        },
      });
    }

    if (isSqlitePrimaryEnabled()) {
      const client = await ensureReadOnlyDbReady();
      const where: any = {};
      if (action && action !== 'ALL') {
        where.action = action;
      }
      if (entity && entity !== 'ALL') {
        where.entity = entity;
      }
      if (entityId && entityId.trim()) {
        where.entityId = entityId.trim();
      }
      if (userId && userId.trim()) {
        where.userId = userId.trim();
      }
      if (createdAtFilter.gte || createdAtFilter.lte) {
        where.createdAt = createdAtFilter;
      }
      if (query && query.trim()) {
        where.OR = [
          { details: { contains: query.trim() } },
          { entityId: { contains: query.trim() } },
          { userName: { contains: query.trim() } },
        ];
      }

      const [logs, total] = await withSqliteRetry(
        () =>
          Promise.all([
            client.auditLog.findMany({
              where,
              orderBy: { createdAt: 'desc' },
              take,
              skip,
            }),
            client.auditLog.count({ where }),
          ]),
        'audit-logs-api'
      );

      const chainIntegrity = verifyChain ? await verifyAuditLogChainSql() : undefined;

      return NextResponse.json({
        logs,
        total,
        limit: take,
        offset: skip,
        windowDays: !showAll && !startDateParam && !endDateParam && !entityId ? DEFAULT_AUDIT_WINDOW_DAYS : null,
        appliedStartDate,
        ...(chainIntegrity ? { chainIntegrity } : {}),
      });
    }

    // Fallback for ia32 / LAN client mode
    const fallbackRes = await listAuditLogsSql({
      action: action || undefined,
      entity: entity || undefined,
      entityId: entityId || undefined,
      userId: userId || undefined,
      search: query || undefined,
      startDate: appliedStartDate || undefined,
      endDate: endDateParam || undefined,
      page: Math.floor(skip / take) + 1,
      limit: take,
    });

    return NextResponse.json({
      logs: fallbackRes.logs,
      total: fallbackRes.total,
      limit: take,
      offset: skip,
      appliedStartDate,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل جلب سجل التدقيق', { logTag: 'AuditLogsAPI' });
  }
}
