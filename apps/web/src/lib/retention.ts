import { PrismaClient } from '@prisma/client';
import { withSqliteRetry } from './sqliteLock';
import { ensureDbReady, isBuildPhase, isSqlitePrimaryEnabled } from './repos/dbMode';

export const RETENTION_POLICIES = {
  DEVICE_RAW_LOG_DAYS: 30,
  SESSION_DAYS: 7,
  OUTBOX_JOB_DAYS: 14,
  DEFAULT_BATCH_SIZE: 1000,
  DEFAULT_INTERVAL_MS: 24 * 60 * 60 * 1000,
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface RetentionPruningOptions {
  client?: PrismaClient;
  now?: Date | number;
  deviceRawLogDays?: number;
  sessionDays?: number;
  outboxJobDays?: number;
  batchSize?: number;
}

export interface RetentionPruningReport {
  skipped?: boolean;
  reason?: string;
  ranAt: string;
  durationMs: number;
  deleted: {
    deviceRawLog: number;
    session: number;
    outboxJob: number;
    total: number;
  };
  cutoffs: {
    deviceRawLogBeforeIso: string;
    sessionBeforeIso: string;
    outboxJobBeforeIso: string;
  };
}

export interface RetentionSchedulerOptions {
  intervalMs?: number;
  initialDelayMs?: number;
}

interface RetentionRuntimeState {
  intervalTimer: NodeJS.Timeout | null;
  initialTimer: NodeJS.Timeout | null;
  activePromise: Promise<RetentionPruningReport> | null;
  lastRunAt: string | null;
  lastReport: RetentionPruningReport | null;
}

const globalForRetention = globalThis as unknown as {
  __labryoRetentionState?: RetentionRuntimeState;
};

function getRetentionState(): RetentionRuntimeState {
  if (!globalForRetention.__labryoRetentionState) {
    globalForRetention.__labryoRetentionState = {
      intervalTimer: null,
      initialTimer: null,
      activePromise: null,
      lastRunAt: null,
      lastReport: null,
    };
  }
  return globalForRetention.__labryoRetentionState;
}

function sqlEpochMs(columnSql: string): string {
  return `(
    CASE
      WHEN ${columnSql} IS NULL THEN NULL
      WHEN typeof(${columnSql}) = 'integer' THEN
        CASE WHEN ${columnSql} > 0 AND ${columnSql} < 100000000000 THEN ${columnSql} * 1000 ELSE ${columnSql} END
      WHEN typeof(${columnSql}) = 'real' THEN
        CAST(CASE WHEN ${columnSql} > 0 AND ${columnSql} < 100000000000 THEN ${columnSql} * 1000 ELSE ${columnSql} END AS INTEGER)
      WHEN typeof(${columnSql}) = 'text' AND TRIM(${columnSql}) != '' AND TRIM(${columnSql}) NOT GLOB '*[^0-9]*' THEN
        CASE WHEN CAST(TRIM(${columnSql}) AS INTEGER) < 100000000000
          THEN CAST(TRIM(${columnSql}) AS INTEGER) * 1000
          ELSE CAST(TRIM(${columnSql}) AS INTEGER)
        END
      ELSE CAST(strftime('%s', ${columnSql}) AS INTEGER) * 1000
    END
  )`;
}

async function getExistingTableSet(client: PrismaClient): Promise<Set<string>> {
  const rows = await withSqliteRetry(
    () =>
      client.$queryRawUnsafe<Array<{ name: string }>>(
        "SELECT name FROM sqlite_master WHERE type='table';"
      ),
    'retention-tables-list'
  );
  return new Set(Array.isArray(rows) ? rows.map((r) => String(r.name)) : []);
}

async function deleteInBatches(
  client: PrismaClient,
  label: string,
  tableName: string,
  whereSql: string,
  params: unknown[],
  batchSize: number
): Promise<number> {
  let totalDeleted = 0;
  while (true) {
    const affected = await withSqliteRetry(
      () =>
        client.$executeRawUnsafe(
          `DELETE FROM "${tableName}"
           WHERE rowid IN (
             SELECT rowid FROM "${tableName}"
             WHERE ${whereSql}
             LIMIT ?
           );`,
          ...params,
          batchSize
        ),
      `retention-${label}`
    );
    const count = Number(affected || 0);
    totalDeleted += count;
    if (count < batchSize) {
      break;
    }
  }
  return totalDeleted;
}

/**
 * Executes bounded, batch-wise SQLite retention pruning:
 * - DeviceRawLog: status IN ('APPLIED', 'DUPLICATE') older than 30 days
 * - Session: expired or revoked for more than 7 days
 * - OutboxJob: status = 'SENT' older than 14 days
 */
export async function runRetentionPruning(
  options: RetentionPruningOptions = {}
): Promise<RetentionPruningReport> {
  const state = getRetentionState();
  if (!options.client && state.activePromise) {
    return state.activePromise;
  }

  const nowMs =
    options.now instanceof Date
      ? options.now.getTime()
      : typeof options.now === 'number' && Number.isFinite(options.now)
        ? Math.trunc(options.now)
        : Date.now();

  const deviceRawLogDays = Math.max(
    1,
    Math.trunc(options.deviceRawLogDays ?? RETENTION_POLICIES.DEVICE_RAW_LOG_DAYS)
  );
  const sessionDays = Math.max(
    1,
    Math.trunc(options.sessionDays ?? RETENTION_POLICIES.SESSION_DAYS)
  );
  const outboxJobDays = Math.max(
    1,
    Math.trunc(options.outboxJobDays ?? RETENTION_POLICIES.OUTBOX_JOB_DAYS)
  );
  const batchSize = Math.max(
    50,
    Math.min(5000, Math.trunc(options.batchSize ?? RETENTION_POLICIES.DEFAULT_BATCH_SIZE))
  );

  const deviceRawLogCutoffMs = nowMs - deviceRawLogDays * DAY_MS;
  const sessionCutoffMs = nowMs - sessionDays * DAY_MS;
  const outboxJobCutoffMs = nowMs - outboxJobDays * DAY_MS;

  const emptyReport = (reason?: string): RetentionPruningReport => ({
    skipped: Boolean(reason),
    reason,
    ranAt: new Date(nowMs).toISOString(),
    durationMs: 0,
    deleted: { deviceRawLog: 0, session: 0, outboxJob: 0, total: 0 },
    cutoffs: {
      deviceRawLogBeforeIso: new Date(deviceRawLogCutoffMs).toISOString(),
      sessionBeforeIso: new Date(sessionCutoffMs).toISOString(),
      outboxJobBeforeIso: new Date(outboxJobCutoffMs).toISOString(),
    },
  });

  if (!options.client) {
    if (isBuildPhase()) return emptyReport('build_phase');
    if (!isSqlitePrimaryEnabled()) return emptyReport('legacy_or_lan_mode');
  }

  const execute = async (): Promise<RetentionPruningReport> => {
    const t0 = Date.now();
    const client = options.client ?? (await ensureDbReady());
    const tables = await getExistingTableSet(client);

    let deviceRawLogDeleted = 0;
    if (tables.has('DeviceRawLog')) {
      deviceRawLogDeleted = await deleteInBatches(
        client,
        'DeviceRawLog',
        'DeviceRawLog',
        `UPPER(TRIM("status")) IN ('APPLIED', 'DUPLICATE')
         AND ${sqlEpochMs('"createdAt"')} IS NOT NULL
         AND ${sqlEpochMs('"createdAt"')} < ?`,
        [deviceRawLogCutoffMs],
        batchSize
      );
    }

    let sessionDeleted = 0;
    if (tables.has('Session')) {
      sessionDeleted = await deleteInBatches(
        client,
        'Session',
        'Session',
        `(
           ("revokedAt" IS NOT NULL AND ${sqlEpochMs('"revokedAt"')} < ?)
           OR (${sqlEpochMs('"expiresAt"')} IS NOT NULL AND ${sqlEpochMs('"expiresAt"')} < ?)
         )`,
        [sessionCutoffMs, sessionCutoffMs],
        batchSize
      );
    }

    let outboxJobDeleted = 0;
    if (tables.has('OutboxJob')) {
      outboxJobDeleted = await deleteInBatches(
        client,
        'OutboxJob',
        'OutboxJob',
        `UPPER(TRIM("status")) = 'SENT'
         AND ${sqlEpochMs('COALESCE("updatedAt", "createdAt")')} IS NOT NULL
         AND ${sqlEpochMs('COALESCE("updatedAt", "createdAt")')} < ?`,
        [outboxJobCutoffMs],
        batchSize
      );
    }

    const total = deviceRawLogDeleted + sessionDeleted + outboxJobDeleted;
    const report: RetentionPruningReport = {
      ranAt: new Date(nowMs).toISOString(),
      durationMs: Math.max(0, Date.now() - t0),
      deleted: {
        deviceRawLog: deviceRawLogDeleted,
        session: sessionDeleted,
        outboxJob: outboxJobDeleted,
        total,
      },
      cutoffs: {
        deviceRawLogBeforeIso: new Date(deviceRawLogCutoffMs).toISOString(),
        sessionBeforeIso: new Date(sessionCutoffMs).toISOString(),
        outboxJobBeforeIso: new Date(outboxJobCutoffMs).toISOString(),
      },
    };

    if (!options.client) {
      state.lastRunAt = report.ranAt;
      state.lastReport = report;
    }

    if (total > 0) {
      console.log(
        `🧹 [Retention] Pruned ${total} old rows (DeviceRawLog=${deviceRawLogDeleted}, Session=${sessionDeleted}, OutboxJob=${outboxJobDeleted}) in ${report.durationMs}ms.`
      );
    }
    return report;
  };

  if (options.client) {
    return execute();
  }

  state.activePromise = execute().finally(() => {
    state.activePromise = null;
  });
  return state.activePromise;
}

/**
 * Starts the daily `.unref()`'d background retention scheduler (singleton across reloads).
 * Safe to invoke from server routes or startup hooks without blocking event-loop exit.
 */
export function startRetentionScheduler(options: RetentionSchedulerOptions = {}): () => void {
  if (isBuildPhase() || !isSqlitePrimaryEnabled()) {
    return () => {};
  }

  const state = getRetentionState();
  if (state.intervalTimer) {
    return stopRetentionScheduler;
  }

  const intervalMs = Math.max(
    1000,
    Math.trunc(options.intervalMs ?? RETENTION_POLICIES.DEFAULT_INTERVAL_MS)
  );
  const initialDelayMs = Math.max(
    100,
    Math.trunc(options.initialDelayMs ?? 60_000)
  );

  const runSafe = () => {
    void runRetentionPruning().catch((err: any) => {
      console.warn('[Retention] Scheduled pruning warning:', err?.message || err);
    });
  };

  state.initialTimer = setTimeout(() => {
    state.initialTimer = null;
    runSafe();
  }, initialDelayMs);
  state.initialTimer.unref();

  state.intervalTimer = setInterval(runSafe, intervalMs);
  state.intervalTimer.unref();

  return stopRetentionScheduler;
}

export function stopRetentionScheduler(): void {
  const state = getRetentionState();
  if (state.initialTimer) {
    clearTimeout(state.initialTimer);
    state.initialTimer = null;
  }
  if (state.intervalTimer) {
    clearInterval(state.intervalTimer);
    state.intervalTimer = null;
  }
}

export function getRetentionStatus() {
  const state = getRetentionState();
  return {
    schedulerActive: Boolean(state.intervalTimer),
    running: Boolean(state.activePromise),
    lastRunAt: state.lastRunAt,
    lastReport: state.lastReport,
    policies: { ...RETENTION_POLICIES },
  };
}

export const runRetentionCleanup = runRetentionPruning;
