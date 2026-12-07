import { PrismaClient } from '@prisma/client';
import { withSqliteRetry } from './sqliteLock';
import { ensureDbReady, isBuildPhase, isSqlitePrimaryEnabled } from './repos/dbMode';

export const RETENTION_POLICIES = {
  DEVICE_RAW_LOG_DAYS: 30,
  DEVICE_RAW_LOG_STUCK_PENDING_DAYS: 90,
  INCOMING_RESULT_DAYS: 90,
  SAMPLE_HISTOGRAM_DAYS: 365,
  SESSION_DAYS: 7,
  OUTBOX_JOB_DAYS: 14,
  OUTBOX_DEAD_LETTER_DAYS: 30,
  DEFAULT_BATCH_SIZE: 1000,
  DEFAULT_INTERVAL_MS: 24 * 60 * 60 * 1000,
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_EPOCH_MS = 100_000_000_000;

export interface RetentionPruningOptions {
  client?: PrismaClient;
  now?: Date | number;
  deviceRawLogDays?: number;
  incomingResultDays?: number;
  sampleHistogramDays?: number;
  sessionDays?: number;
  outboxJobDays?: number;
  outboxDeadLetterDays?: number;
  batchSize?: number;
}

export interface RetentionPruningReport {
  skipped?: boolean;
  reason?: string;
  ranAt: string;
  durationMs: number;
  deleted: {
    deviceRawLog: number;
    incomingResult: number;
    sampleHistogram: number;
    session: number;
    outboxJob: number;
    total: number;
  };
  cutoffs: {
    deviceRawLogBeforeIso: string;
    incomingResultBeforeIso: string;
    sampleHistogramBeforeIso: string;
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
 * Executes bounded, batch-wise SQLite retention pruning using index-friendly
 * integer epoch-ms and ISO-8601 string range predicates (avoiding full-table `sqlEpochMs` scans):
 * - DeviceRawLog: status IN ('APPLIED', 'DUPLICATE', 'ERROR', 'UNMATCHED_SAMPLE') older than 30 days
 * - Session: expired or revoked for more than 7 days
 * - OutboxJob: status = 'SENT' older than 14 days, and status = 'DEAD_LETTER' strictly older than 30 days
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
  const incomingResultDays = Math.max(
    1,
    Math.trunc(options.incomingResultDays ?? RETENTION_POLICIES.INCOMING_RESULT_DAYS)
  );
  const sampleHistogramDays = Math.max(
    1,
    Math.trunc(options.sampleHistogramDays ?? RETENTION_POLICIES.SAMPLE_HISTOGRAM_DAYS)
  );
  const sessionDays = Math.max(
    1,
    Math.trunc(options.sessionDays ?? RETENTION_POLICIES.SESSION_DAYS)
  );
  const outboxJobDays = Math.max(
    1,
    Math.trunc(options.outboxJobDays ?? RETENTION_POLICIES.OUTBOX_JOB_DAYS)
  );
  const outboxDeadLetterDays = Math.max(
    1,
    Math.trunc(options.outboxDeadLetterDays ?? RETENTION_POLICIES.OUTBOX_DEAD_LETTER_DAYS)
  );
  const batchSize = Math.max(
    50,
    Math.min(5000, Math.trunc(options.batchSize ?? RETENTION_POLICIES.DEFAULT_BATCH_SIZE))
  );

  const deviceRawLogCutoffMs = nowMs - deviceRawLogDays * DAY_MS;
  const deviceRawLogStuckPendingCutoffMs =
    nowMs - RETENTION_POLICIES.DEVICE_RAW_LOG_STUCK_PENDING_DAYS * DAY_MS;
  const incomingResultCutoffMs = nowMs - incomingResultDays * DAY_MS;
  const sampleHistogramCutoffMs = nowMs - sampleHistogramDays * DAY_MS;
  const sessionCutoffMs = nowMs - sessionDays * DAY_MS;
  const outboxJobCutoffMs = nowMs - outboxJobDays * DAY_MS;
  const outboxDeadLetterCutoffMs = nowMs - outboxDeadLetterDays * DAY_MS;

  const deviceRawLogCutoffIso = new Date(deviceRawLogCutoffMs).toISOString();
  const deviceRawLogStuckPendingCutoffIso = new Date(deviceRawLogStuckPendingCutoffMs).toISOString();
  const incomingResultCutoffIso = new Date(incomingResultCutoffMs).toISOString();
  const sampleHistogramCutoffIso = new Date(sampleHistogramCutoffMs).toISOString();
  const sessionCutoffIso = new Date(sessionCutoffMs).toISOString();
  const outboxJobCutoffIso = new Date(outboxJobCutoffMs).toISOString();
  const outboxDeadLetterCutoffIso = new Date(outboxDeadLetterCutoffMs).toISOString();

  const emptyReport = (reason?: string): RetentionPruningReport => ({
    skipped: Boolean(reason),
    reason,
    ranAt: new Date(nowMs).toISOString(),
    durationMs: 0,
    deleted: { deviceRawLog: 0, incomingResult: 0, sampleHistogram: 0, session: 0, outboxJob: 0, total: 0 },
    cutoffs: {
      deviceRawLogBeforeIso: deviceRawLogCutoffIso,
      incomingResultBeforeIso: incomingResultCutoffIso,
      sampleHistogramBeforeIso: sampleHistogramCutoffIso,
      sessionBeforeIso: sessionCutoffIso,
      outboxJobBeforeIso: outboxJobCutoffIso,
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

    // Indexed integer epoch-ms + indexed ISO-8601 string passes (never wrapping indexed columns in sqlEpochMs)
    let deviceRawLogDeleted = 0;
    if (tables.has('DeviceRawLog')) {
      const drlStatuses = `'APPLIED', 'DUPLICATE', 'ERROR', 'UNMATCHED_SAMPLE'`;
      deviceRawLogDeleted += await deleteInBatches(
        client,
        'DeviceRawLog-ms',
        'DeviceRawLog',
        `"status" IN (${drlStatuses}) AND "createdAt" >= ? AND "createdAt" < ?`,
        [MIN_EPOCH_MS, deviceRawLogCutoffMs],
        batchSize
      );
      deviceRawLogDeleted += await deleteInBatches(
        client,
        'DeviceRawLog-iso',
        'DeviceRawLog',
        `"status" IN (${drlStatuses}) AND "createdAt" >= '1970-01-01' AND "createdAt" < ?`,
        [deviceRawLogCutoffIso],
        batchSize
      );
      // AUD-66: Prune orphaned/stuck PENDING raw logs strictly older than 90 days (preserves <90d pending logs)
      deviceRawLogDeleted += await deleteInBatches(
        client,
        'DeviceRawLog-stuck-pending-ms',
        'DeviceRawLog',
        `"status" = 'PENDING' AND "createdAt" >= ? AND "createdAt" < ?`,
        [MIN_EPOCH_MS, deviceRawLogStuckPendingCutoffMs],
        batchSize
      );
      deviceRawLogDeleted += await deleteInBatches(
        client,
        'DeviceRawLog-stuck-pending-iso',
        'DeviceRawLog',
        `"status" = 'PENDING' AND "createdAt" >= '1970-01-01' AND "createdAt" < ?`,
        [deviceRawLogStuckPendingCutoffIso],
        batchSize
      );
    }

    let incomingResultDeleted = 0;
    if (tables.has('IncomingResult')) {
      // AUD-66: Prune resolved IncomingResult rows (APPLIED / DISMISSED) older than 90 days
      const incStatuses = `'APPLIED', 'DISMISSED'`;
      incomingResultDeleted += await deleteInBatches(
        client,
        'IncomingResult-ms',
        'IncomingResult',
        `"status" IN (${incStatuses}) AND "receivedAt" >= ? AND "receivedAt" < ?`,
        [MIN_EPOCH_MS, incomingResultCutoffMs],
        batchSize
      );
      incomingResultDeleted += await deleteInBatches(
        client,
        'IncomingResult-iso',
        'IncomingResult',
        `"status" IN (${incStatuses}) AND "receivedAt" >= '1970-01-01' AND "receivedAt" < ?`,
        [incomingResultCutoffIso],
        batchSize
      );
    }

    let sampleHistogramDeleted = 0;
    if (tables.has('SampleHistogram')) {
      // Batch 5B (AUD-66): Prune CBC histogram payloads older than 365 days
      sampleHistogramDeleted += await deleteInBatches(
        client,
        'SampleHistogram-ms',
        'SampleHistogram',
        `"createdAt" >= ? AND "createdAt" < ?`,
        [MIN_EPOCH_MS, sampleHistogramCutoffMs],
        batchSize
      );
      sampleHistogramDeleted += await deleteInBatches(
        client,
        'SampleHistogram-iso',
        'SampleHistogram',
        `"createdAt" >= '1970-01-01' AND "createdAt" < ?`,
        [sampleHistogramCutoffIso],
        batchSize
      );
    }

    let sessionDeleted = 0;
    if (tables.has('Session')) {
      sessionDeleted += await deleteInBatches(
        client,
        'Session-exp-ms',
        'Session',
        `"expiresAt" >= ? AND "expiresAt" < ?`,
        [MIN_EPOCH_MS, sessionCutoffMs],
        batchSize
      );
      sessionDeleted += await deleteInBatches(
        client,
        'Session-exp-iso',
        'Session',
        `"expiresAt" >= '1970-01-01' AND "expiresAt" < ?`,
        [sessionCutoffIso],
        batchSize
      );
      sessionDeleted += await deleteInBatches(
        client,
        'Session-revoked',
        'Session',
        `"revokedAt" IS NOT NULL AND (
           ("revokedAt" >= ? AND "revokedAt" < ?)
           OR ("revokedAt" >= '1970-01-01' AND "revokedAt" < ?)
         )`,
        [MIN_EPOCH_MS, sessionCutoffMs, sessionCutoffIso],
        batchSize
      );
    }

    let outboxJobDeleted = 0;
    if (tables.has('OutboxJob')) {
      // Prune completed SENT jobs older than 14 days
      outboxJobDeleted += await deleteInBatches(
        client,
        'OutboxJob-sent-ms',
        'OutboxJob',
        `"status" = 'SENT' AND (
           ("updatedAt" >= ? AND "updatedAt" < ?)
           OR ("updatedAt" IS NULL AND "createdAt" >= ? AND "createdAt" < ?)
         )`,
        [MIN_EPOCH_MS, outboxJobCutoffMs, MIN_EPOCH_MS, outboxJobCutoffMs],
        batchSize
      );
      outboxJobDeleted += await deleteInBatches(
        client,
        'OutboxJob-sent-iso',
        'OutboxJob',
        `"status" = 'SENT' AND (
           ("updatedAt" >= '1970-01-01' AND "updatedAt" < ?)
           OR ("updatedAt" IS NULL AND "createdAt" >= '1970-01-01' AND "createdAt" < ?)
         )`,
        [outboxJobCutoffIso, outboxJobCutoffIso],
        batchSize
      );

      // Prune aged DEAD_LETTER / FAILED / CANCELLED jobs strictly older than 30 days (< cutoffMs) (AUD-66)
      const terminalOutboxStatuses = `'DEAD_LETTER', 'FAILED', 'CANCELLED'`;
      outboxJobDeleted += await deleteInBatches(
        client,
        'OutboxJob-deadletter-ms',
        'OutboxJob',
        `"status" IN (${terminalOutboxStatuses}) AND (
           ("updatedAt" >= ? AND "updatedAt" < ?)
           OR ("updatedAt" IS NULL AND "createdAt" >= ? AND "createdAt" < ?)
         )`,
        [MIN_EPOCH_MS, outboxDeadLetterCutoffMs, MIN_EPOCH_MS, outboxDeadLetterCutoffMs],
        batchSize
      );
      outboxJobDeleted += await deleteInBatches(
        client,
        'OutboxJob-deadletter-iso',
        'OutboxJob',
        `"status" IN (${terminalOutboxStatuses}) AND (
           ("updatedAt" >= '1970-01-01' AND "updatedAt" < ?)
           OR ("updatedAt" IS NULL AND "createdAt" >= '1970-01-01' AND "createdAt" < ?)
         )`,
        [outboxDeadLetterCutoffIso, outboxDeadLetterCutoffIso],
        batchSize
      );
    }

    // AUD-66 / AUD-122: Reclaim freed pages incrementally when auto_vacuum=INCREMENTAL and refresh planner stats
    try {
      const avRows: any[] = await client.$queryRawUnsafe('PRAGMA auto_vacuum;');
      if (Number(avRows?.[0]?.auto_vacuum ?? 0) === 2) {
        await withSqliteRetry(
          () => client.$queryRawUnsafe('PRAGMA incremental_vacuum(500);'),
          'retention-incremental-vacuum'
        );
      }
    } catch {}
    try {
      await withSqliteRetry(() => client.$queryRawUnsafe('PRAGMA optimize;'), 'retention-pragma-optimize');
    } catch {}

    const total =
      deviceRawLogDeleted + incomingResultDeleted + sampleHistogramDeleted + sessionDeleted + outboxJobDeleted;
    const report: RetentionPruningReport = {
      ranAt: new Date(nowMs).toISOString(),
      durationMs: Math.max(0, Date.now() - t0),
      deleted: {
        deviceRawLog: deviceRawLogDeleted,
        incomingResult: incomingResultDeleted,
        sampleHistogram: sampleHistogramDeleted,
        session: sessionDeleted,
        outboxJob: outboxJobDeleted,
        total,
      },
      cutoffs: {
        deviceRawLogBeforeIso: deviceRawLogCutoffIso,
        incomingResultBeforeIso: incomingResultCutoffIso,
        sampleHistogramBeforeIso: sampleHistogramCutoffIso,
        sessionBeforeIso: sessionCutoffIso,
        outboxJobBeforeIso: outboxJobCutoffIso,
      },
    };

    if (!options.client) {
      state.lastRunAt = report.ranAt;
      state.lastReport = report;
    }

    if (total > 0) {
      console.log(
        `🧹 [Retention] Pruned ${total} old rows (DeviceRawLog=${deviceRawLogDeleted}, IncomingResult=${incomingResultDeleted}, SampleHistogram=${sampleHistogramDeleted}, Session=${sessionDeleted}, OutboxJob=${outboxJobDeleted}) in ${report.durationMs}ms.`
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
