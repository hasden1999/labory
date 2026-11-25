import { NextRequest, NextResponse } from 'next/server';
import { prisma, initDbWAL } from '../../../lib/prisma';
import { isSqlitePrimaryEnabled, listAuditLogsSql } from '../../../lib/repos';
import { withSqliteRetry } from '../../../lib/sqliteLock';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const action = searchParams.get('action');
    const entity = searchParams.get('entity');
    const query = searchParams.get('query');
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

    if (isSqlitePrimaryEnabled()) {
      await initDbWAL();
      const where: any = {};
      if (action && action !== 'ALL') {
        where.action = action;
      }
      if (entity && entity !== 'ALL') {
        where.entity = entity;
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
            prisma.auditLog.findMany({
              where,
              orderBy: { createdAt: 'desc' },
              take,
              skip,
            }),
            prisma.auditLog.count({ where }),
          ]),
        'audit-logs-api'
      );

      return NextResponse.json({
        logs,
        total,
        limit: take,
        offset: skip,
      });
    }

    // Fallback for ia32 / LAN client mode
    const fallbackRes = await listAuditLogsSql({
      action: action || undefined,
      entity: entity || undefined,
      search: query || undefined,
      page: Math.floor(skip / take) + 1,
      limit: take,
    });

    return NextResponse.json({
      logs: fallbackRes.logs,
      total: fallbackRes.total,
      limit: take,
      offset: skip,
    });
  } catch (err: any) {
    console.error('Failed to query audit logs:', err);
    return NextResponse.json(
      { logs: [], total: 0, limit: 50, offset: 0, error: err?.message },
      { status: 500 }
    );
  }
}
