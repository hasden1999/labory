import path from 'path';
import { mirrorBackupFile } from './backupMirror';
import { getSettingsSql } from './repos/settingsLicenseRepo';
import {
  createBackupSnapshotUnified,
  listBackupSnapshotsUnified,
  resolveBackupDir,
  resolveBackupDataDir,
} from './backupEngine';
import { getDiskSpaceInfo } from './diskSpaceMonitor';
import { ensureDbReady, isBuildPhase, isSqlitePrimaryEnabled } from './repos/dbMode';
import { withSqliteRetry } from './sqliteLock';

export const BACKUP_AUTO_STATUS_KV_KEY = 'backup:lastAutoStatus';
export const DAILY_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const SHUTDOWN_BACKUP_OVERDUE_MS = 12 * 60 * 60 * 1000;
export const BACKUP_ALERT_OVERDUE_MS = 48 * 60 * 60 * 1000;
export const SCHEDULER_POLL_INTERVAL_MS = 60 * 60 * 1000; // Hourly check (.unref())
export const SCHEDULER_INITIAL_DELAY_MS = 5 * 60 * 1000; // 5 min after cold boot
const MIRROR_FAILURE = 'حُفظت النسخة المحلية، وتعذّر إكمال النسخة الثانوية. تحقّق من اتصال القرص وتوفّر المساحة.';

export interface AutoBackupPersistedStatus {
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  lastStatus: 'SUCCESS' | 'FAILED' | 'SKIPPED' | 'NEVER';
  lastFileName?: string | null;
  lastError?: string | null;
  lastTrigger?: 'auto_daily' | 'shutdown' | 'manual' | null;
}

export interface AutoBackupHealthSummary extends AutoBackupPersistedStatus {
  overdue48h: boolean;
  hoursSinceLastBackup: number | null;
  warningMessage: string | null;
  schedulerRunning: boolean;
}

interface BackupSchedulerRuntimeState {
  intervalTimer: NodeJS.Timeout | null;
  initialTimer: NodeJS.Timeout | null;
  activePromise: Promise<AutoBackupPersistedStatus> | null;
}

const globalForBackupScheduler = globalThis as unknown as {
  __labryoBackupSchedulerState?: BackupSchedulerRuntimeState;
};

function getSchedulerState(): BackupSchedulerRuntimeState {
  if (!globalForBackupScheduler.__labryoBackupSchedulerState) {
    globalForBackupScheduler.__labryoBackupSchedulerState = {
      intervalTimer: null,
      initialTimer: null,
      activePromise: null,
    };
  }
  return globalForBackupScheduler.__labryoBackupSchedulerState;
}

async function readAutoBackupStatusKv(): Promise<AutoBackupPersistedStatus | null> {
  if (!isSqlitePrimaryEnabled() || isBuildPhase()) return null;
  try {
    const client = await ensureDbReady();
    const row = await withSqliteRetry(
      () => client.systemKV.findUnique({ where: { key: BACKUP_AUTO_STATUS_KV_KEY } }),
      'backup-scheduler-read-kv'
    );
    if (!row?.valueJson) return null;
    const parsed = JSON.parse(row.valueJson);
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      lastSuccessAt: typeof parsed.lastSuccessAt === 'string' ? parsed.lastSuccessAt : null,
      lastAttemptAt: typeof parsed.lastAttemptAt === 'string' ? parsed.lastAttemptAt : null,
      lastStatus:
        parsed.lastStatus === 'SUCCESS' ||
        parsed.lastStatus === 'FAILED' ||
        parsed.lastStatus === 'SKIPPED'
          ? parsed.lastStatus
          : 'NEVER',
      lastFileName: typeof parsed.lastFileName === 'string' ? parsed.lastFileName : null,
      lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
      lastTrigger: parsed.lastTrigger ?? null,
    };
  } catch {
    return null;
  }
}

async function writeAutoBackupStatusKv(status: AutoBackupPersistedStatus): Promise<void> {
  if (!isSqlitePrimaryEnabled() || isBuildPhase()) return;
  try {
    const client = await ensureDbReady();
    await withSqliteRetry(
      () =>
        client.systemKV.upsert({
          where: { key: BACKUP_AUTO_STATUS_KV_KEY },
          create: {
            key: BACKUP_AUTO_STATUS_KV_KEY,
            valueJson: JSON.stringify(status),
          },
          update: {
            valueJson: JSON.stringify(status),
          },
        }),
      'backup-scheduler-write-kv'
    );
  } catch {}
}

function resolveLatestHealthyBackupMs(kvStatus: AutoBackupPersistedStatus | null): number | null {
  let latestMs: number | null = null;
  if (kvStatus?.lastSuccessAt) {
    const t = Date.parse(kvStatus.lastSuccessAt);
    if (Number.isFinite(t)) latestMs = t;
  }
  try {
    const snaps = listBackupSnapshotsUnified().filter(
      (s) => s.format === 'labbak' && (!s.quickCheck || s.quickCheck === 'ok')
    );
    if (snaps.length > 0) {
      const snapMs = Date.parse(snaps[0].createdAt);
      if (Number.isFinite(snapMs) && (latestMs === null || snapMs > latestMs)) {
        latestMs = snapMs;
      }
    }
  } catch {}
  return latestMs;
}

function isFailureSupersededByNewerBackup(
  kv: AutoBackupPersistedStatus | null,
  latestMs: number | null
): boolean {
  if (!kv || kv.lastStatus !== 'FAILED' || latestMs === null) {
    return false;
  }
  // A local snapshot alone cannot prove the secondary copy succeeded.
  if (kv.lastError === MIRROR_FAILURE) return false;
  if (!kv.lastAttemptAt) {
    return true;
  }
  const attemptMs = Date.parse(kv.lastAttemptAt);
  return Number.isFinite(attemptMs) && latestMs > attemptMs;
}

/**
 * Evaluates whether an automatic encrypted `.labbak` backup is due (`>= maxAgeMs`) and runs it
 * safely with disk-space and single-flight guards (Batch 4 / AUD-12).
 */
export async function runAutoBackupIfDue(options?: {
  nowMs?: number;
  maxAgeMs?: number;
  trigger?: 'auto_daily' | 'shutdown';
  force?: boolean;
}): Promise<AutoBackupPersistedStatus> {
  const state = getSchedulerState();
  if (state.activePromise) {
    return state.activePromise;
  }

  const nowMs = options?.nowMs ?? Date.now();
  const maxAgeMs = options?.maxAgeMs ?? DAILY_BACKUP_INTERVAL_MS;
  const trigger = options?.trigger ?? 'auto_daily';

  const execute = async (): Promise<AutoBackupPersistedStatus> => {
    const prev = await readAutoBackupStatusKv();
    if (isBuildPhase() || !isSqlitePrimaryEnabled() || process.env.LAB_LAN_CLIENT_MODE === '1') {
      return (
        prev || {
          lastSuccessAt: null,
          lastAttemptAt: new Date(nowMs).toISOString(),
          lastStatus: 'SKIPPED',
          lastError: 'not_primary_sqlite',
          lastTrigger: trigger,
        }
      );
    }

    const latestMs = resolveLatestHealthyBackupMs(prev);
    if (!options?.force && latestMs !== null && nowMs - latestMs < maxAgeMs) {
      if (prev?.lastStatus === 'FAILED' && prev.lastError === MIRROR_FAILURE && prev.lastAttemptAt &&
          nowMs - Date.parse(prev.lastAttemptAt) >= SCHEDULER_POLL_INTERVAL_MS) {
        const retry = { ...prev, lastAttemptAt: new Date(nowMs).toISOString() };
        try {
          const directory = process.env.LABRYO_SECONDARY_BACKUP_DIR?.trim() ||
            (await getSettingsSql()).secondaryBackupDir?.trim();
          const file = prev.lastFileName;
          if (directory && file && path.basename(file) === file && file.endsWith('.labbak')) {
            await mirrorBackupFile(path.join(resolveBackupDir(), file), directory);
            retry.lastStatus = 'SUCCESS';
            retry.lastError = null;
          }
        } catch {
          console.warn('[BackupScheduler]', MIRROR_FAILURE);
        }
        await writeAutoBackupStatusKv(retry);
        return retry;
      }
      const recovered = isFailureSupersededByNewerBackup(prev, latestMs);
      return {
        lastSuccessAt: new Date(latestMs).toISOString(),
        lastAttemptAt: prev?.lastAttemptAt ?? new Date(latestMs).toISOString(),
        lastStatus: prev?.lastStatus === 'FAILED' && !recovered ? 'FAILED' : 'SUCCESS',
        lastFileName: prev?.lastFileName ?? null,
        lastError: recovered ? null : (prev?.lastError ?? null),
        lastTrigger: prev?.lastTrigger ?? trigger,
      };
    }

    const disk = getDiskSpaceInfo(resolveBackupDataDir());
    if (disk.level === 'CRITICAL') {
      const status: AutoBackupPersistedStatus = {
        lastSuccessAt: latestMs !== null ? new Date(latestMs).toISOString() : null,
        lastAttemptAt: new Date(nowMs).toISOString(),
        lastStatus: 'FAILED',
        lastFileName: prev?.lastFileName ?? null,
        lastError: disk.message || 'مساحة القرص حرجة (< 500 MB) — تم تأجيل النسخ الاحتياطي التلقائي',
        lastTrigger: trigger,
      };
      await writeAutoBackupStatusKv(status);
      return status;
    }

    try {
      const res = await createBackupSnapshotUnified({
        label: trigger === 'shutdown' ? 'auto_shutdown' : 'auto_daily',
        trigger,
        encrypt: true,
      });
      const mirrorFailed = res.secondaryMirror?.copied === false;
      const status: AutoBackupPersistedStatus = {
        lastSuccessAt: res.createdAt,
        lastAttemptAt: new Date(nowMs).toISOString(),
        lastStatus: mirrorFailed ? 'FAILED' : 'SUCCESS',
        lastFileName: res.fileName,
        lastError: mirrorFailed ? MIRROR_FAILURE : null,
        lastTrigger: trigger,
      };
      await writeAutoBackupStatusKv(status);
      if (mirrorFailed) console.warn('[BackupScheduler]', MIRROR_FAILURE);
      else console.log(`💾 [BackupScheduler] Automatic encrypted backup completed: ${res.fileName}`);
      return status;
    } catch (err: any) {
      const status: AutoBackupPersistedStatus = {
        lastSuccessAt: latestMs !== null ? new Date(latestMs).toISOString() : null,
        lastAttemptAt: new Date(nowMs).toISOString(),
        lastStatus: 'FAILED',
        lastFileName: prev?.lastFileName ?? null,
        lastError: String(err?.message || err).slice(0, 300),
        lastTrigger: trigger,
      };
      await writeAutoBackupStatusKv(status);
      console.warn('[BackupScheduler] Automatic backup failed:', status.lastError);
      return status;
    }
  };

  state.activePromise = execute().finally(() => {
    state.activePromise = null;
  });
  return state.activePromise;
}

/**
 * Starts the non-blocking hourly `.unref()` automatic daily backup scheduler (AUD-12).
 */
export function startBackupScheduler(options?: {
  intervalMs?: number;
  initialDelayMs?: number;
}): { started: boolean; intervalMs: number } {
  const intervalMs = Math.max(60_000, Math.trunc(options?.intervalMs ?? SCHEDULER_POLL_INTERVAL_MS));
  const initialDelayMs = Math.max(
    1_000,
    Math.trunc(options?.initialDelayMs ?? SCHEDULER_INITIAL_DELAY_MS)
  );

  if (isBuildPhase() || !isSqlitePrimaryEnabled() || process.env.LAB_LAN_CLIENT_MODE === '1') {
    return { started: false, intervalMs };
  }

  const state = getSchedulerState();
  if (state.intervalTimer) {
    return { started: false, intervalMs };
  }

  state.initialTimer = setTimeout(() => {
    state.initialTimer = null;
    void runAutoBackupIfDue({ trigger: 'auto_daily' }).catch(() => {});
  }, initialDelayMs);
  if (typeof state.initialTimer.unref === 'function') {
    state.initialTimer.unref();
  }

  state.intervalTimer = setInterval(() => {
    void runAutoBackupIfDue({ trigger: 'auto_daily' }).catch(() => {});
  }, intervalMs);
  if (typeof state.intervalTimer.unref === 'function') {
    state.intervalTimer.unref();
  }

  return { started: true, intervalMs };
}

export function stopBackupScheduler(): void {
  const state = getSchedulerState();
  if (state.initialTimer) {
    clearTimeout(state.initialTimer);
    state.initialTimer = null;
  }
  if (state.intervalTimer) {
    clearInterval(state.intervalTimer);
    state.intervalTimer = null;
  }
}

/**
 * Best-effort bounded backup on clean shutdown if more than 12 hours elapsed since last healthy backup.
 * Skipped automatically in test environments or when disabled via `LABRYO_SKIP_SHUTDOWN_BACKUP=1`.
 */
export async function runShutdownBackupIfOverdue(timeoutMs = 2500): Promise<void> {
  if (
    isBuildPhase() ||
    !isSqlitePrimaryEnabled() ||
    process.env.LAB_LAN_CLIENT_MODE === '1' ||
    process.env.LABRYO_SKIP_SHUTDOWN_BACKUP === '1' ||
    process.env.NODE_ENV === 'test'
  ) {
    return;
  }
  try {
    const prev = await readAutoBackupStatusKv();
    const latestMs = resolveLatestHealthyBackupMs(prev);
    // Only auto-backup on shutdown when there is already prior history >12h old (avoid stalling fresh test DB shutdowns)
    if (latestMs === null || Date.now() - latestMs < SHUTDOWN_BACKUP_OVERDUE_MS) {
      return;
    }
    await Promise.race([
      runAutoBackupIfDue({ trigger: 'shutdown', maxAgeMs: SHUTDOWN_BACKUP_OVERDUE_MS }),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch {}
}

export async function getAutoBackupHealthSummary(nowMs = Date.now()): Promise<AutoBackupHealthSummary> {
  const state = getSchedulerState();
  const kv = await readAutoBackupStatusKv();
  const latestMs = resolveLatestHealthyBackupMs(kv);
  const hoursSinceLastBackup =
    latestMs !== null ? Math.round(((nowMs - latestMs) / (60 * 60 * 1000)) * 10) / 10 : null;
  const overdue48h =
    latestMs === null
      ? kv?.lastStatus === 'FAILED'
      : nowMs - latestMs >= BACKUP_ALERT_OVERDUE_MS;

  const recoveredAfterFailure = isFailureSupersededByNewerBackup(kv, latestMs);
  const effectiveStatus: AutoBackupPersistedStatus['lastStatus'] = recoveredAfterFailure
    ? 'SUCCESS'
    : (kv?.lastStatus ?? (latestMs !== null ? 'SUCCESS' : 'NEVER'));
  const effectiveError = recoveredAfterFailure ? null : (kv?.lastError ?? null);

  let warningMessage: string | null = null;
  if (overdue48h) {
    warningMessage =
      hoursSinceLastBackup !== null
        ? `تنبيه النسخ الاحتياطي: مضى أكثر من ${Math.floor(hoursSinceLastBackup)} ساعة دون نسخة احتياطية سليمة. يرجى أخذ نسخة احتياطية الآن.`
        : 'تنبيه النسخ الاحتياطي: فشل آخر نسخ احتياطي تلقائي ولا توجد نسخة سليمة حديثة.';
  } else if (effectiveError === MIRROR_FAILURE) {
    warningMessage = MIRROR_FAILURE;
  } else if (effectiveStatus === 'FAILED' && effectiveError) {
    warningMessage = `فشلت آخر محاولة نسخ احتياطي تلقائي: ${effectiveError}`;
  }

  return {
    lastSuccessAt: latestMs !== null ? new Date(latestMs).toISOString() : null,
    lastAttemptAt: kv?.lastAttemptAt ?? null,
    lastStatus: effectiveStatus,
    lastFileName: kv?.lastFileName ?? null,
    lastError: effectiveError,
    lastTrigger: kv?.lastTrigger ?? null,
    overdue48h,
    hoursSinceLastBackup,
    warningMessage,
    schedulerRunning: Boolean(state.intervalTimer),
  };
}
