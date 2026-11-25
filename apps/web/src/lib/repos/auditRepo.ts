import { Prisma } from '@prisma/client';
import { getAuditActor } from '../auditContext';
import { withSqliteRetry } from '../sqliteLock';
import {
  clampLimit,
  clampPage,
  ensureDbReady,
  toIsoString,
} from './dbMode';

export interface AuditLogInput {
  action: string;
  entity: string;
  entityId: string;
  details?: string | Record<string, any> | null;
  userId?: string | null;
  userName?: string | null;
  ipAddress?: string | null;
}

export interface ListAuditLogsFilter {
  page?: number;
  limit?: number;
  entity?: string;
  action?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
  userId?: string;
  entityId?: string;
}

export interface AuditLogItem {
  id: string;
  action: string;
  entity: string;
  entityId: string;
  details: string | null;
  userId: string | null;
  userName: string | null;
  ipAddress: string | null;
  createdAt: string;
}

export interface AuditLogListResult {
  logs: AuditLogItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

function serializeAuditDetails(details: string | Record<string, any> | null | undefined): string | null {
  if (details == null) return null;
  if (typeof details === 'string') return details;
  try {
    return JSON.stringify(details);
  } catch {
    return String(details);
  }
}

function formatAuditRow(row: any): AuditLogItem {
  return {
    id: String(row.id),
    action: String(row.action || ''),
    entity: String(row.entity || ''),
    entityId: String(row.entityId || ''),
    details: row.details != null ? String(row.details) : null,
    userId: row.userId != null ? String(row.userId) : null,
    userName: row.userName != null ? String(row.userName) : null,
    ipAddress: row.ipAddress != null ? String(row.ipAddress) : null,
    createdAt: toIsoString(row.createdAt) || new Date().toISOString(),
  };
}

function buildAuditDateRange(startDate?: string, endDate?: string): { gte?: Date; lte?: Date } | undefined {
  const range: { gte?: Date; lte?: Date } = {};
  if (startDate && startDate.trim()) {
    const startMs = Date.parse(startDate.trim());
    if (Number.isFinite(startMs)) {
      range.gte = new Date(startMs);
    }
  }
  if (endDate && endDate.trim()) {
    const trimmed = endDate.trim();
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed)) {
      // Expand date-only end filter (YYYY-MM-DD) to end of day so inclusive filtering works.
      const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(trimmed);
      range.lte = new Date(isDateOnly ? parsed + 86_399_999 : parsed);
    }
  }
  return range.gte || range.lte ? range : undefined;
}

/**
 * Persists an audit trail entry inside an existing Prisma transaction so callers
 * (e.g. `createSampleSql`) only pay a single SQLite `synchronous=FULL` fsync.
 * Best-effort wrapper: logs a warning instead of aborting the clinical transaction.
 */
export async function recordAuditLogInTx(
  tx: Prisma.TransactionClient,
  input: AuditLogInput
): Promise<AuditLogItem | null> {
  const actor = getAuditActor();
  const userId = input.userId !== undefined ? input.userId : (actor?.userId ?? 'single_operator');
  const userName = input.userName !== undefined ? input.userName : (actor?.userName ?? 'مدير المختبر');
  const ipAddress = input.ipAddress !== undefined ? input.ipAddress : (actor?.ipAddress ?? '127.0.0.1');
  const details = serializeAuditDetails(input.details);

  try {
    const created = await tx.auditLog.create({
      data: {
        action: String(input.action),
        entity: String(input.entity),
        entityId: String(input.entityId),
        details,
        userId: userId ?? null,
        userName: userName ?? null,
        ipAddress: ipAddress ?? null,
      },
    });
    return formatAuditRow(created);
  } catch (err: any) {
    console.warn('[auditRepo] Failed to record audit log in tx:', err?.message || err);
    return null;
  }
}

/**
 * Persists an audit trail entry in SQLite.
 * Best-effort wrapper: logs a warning instead of crashing the main clinical mutation if audit insert fails.
 */
export async function recordAuditLogSql(input: AuditLogInput): Promise<AuditLogItem | null> {
  const actor = getAuditActor();
  const userId = input.userId !== undefined ? input.userId : (actor?.userId ?? 'single_operator');
  const userName = input.userName !== undefined ? input.userName : (actor?.userName ?? 'مدير المختبر');
  const ipAddress = input.ipAddress !== undefined ? input.ipAddress : (actor?.ipAddress ?? '127.0.0.1');
  const details = serializeAuditDetails(input.details);

  try {
    const client = await ensureDbReady();
    const created = await withSqliteRetry(
      () =>
        client.auditLog.create({
          data: {
            action: String(input.action),
            entity: String(input.entity),
            entityId: String(input.entityId),
            details,
            userId: userId ?? null,
            userName: userName ?? null,
            ipAddress: ipAddress ?? null,
          },
        }),
      'audit-log-create'
    );
    return formatAuditRow(created);
  } catch (err: any) {
    console.warn('[auditRepo] Failed to record audit log:', err?.message || err);
    return null;
  }
}

/**
 * Queries paginated audit logs directly from SQLite with bounded limit (max 200).
 */
export async function listAuditLogsSql(filter: ListAuditLogsFilter = {}): Promise<AuditLogListResult> {
  const page = clampPage(filter.page, 1);
  const limit = clampLimit(filter.limit, 50, 200);

  const client = await ensureDbReady();
  const where: Record<string, any> = {};
  if (filter.entity && filter.entity !== 'ALL') where.entity = String(filter.entity);
  if (filter.action && filter.action !== 'ALL') where.action = String(filter.action);
  if (filter.userId) where.userId = String(filter.userId);
  if (filter.entityId) where.entityId = String(filter.entityId);

  const createdAtRange = buildAuditDateRange(filter.startDate, filter.endDate);
  if (createdAtRange) {
    where.createdAt = createdAtRange;
  }

  const search = filter.search?.trim();
  if (search) {
    where.OR = [
      { details: { contains: search } },
      { entityId: { contains: search } },
      { userName: { contains: search } },
      { action: { contains: search } },
      { entity: { contains: search } },
    ];
  }

  const skip = (page - 1) * limit;
  const [rows, total] = await withSqliteRetry(
    () =>
      Promise.all([
        client.auditLog.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip,
          take: limit,
        }),
        client.auditLog.count({ where }),
      ]),
    'audit-log-list'
  );

  return {
    logs: rows.map(formatAuditRow),
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}
