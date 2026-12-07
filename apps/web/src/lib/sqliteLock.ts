import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { getSafeHostname } from './safeHostname';

export interface DbWriterLockInfo {
  pid: number;
  startedAt: string;
  hostname: string;
  arch: string;
  executable?: string;
}

export class DbWriterLockError extends Error {
  readonly code = 'SQLITE_WRITER_LOCK_HELD';
  readonly lockPath: string;
  readonly holderPid: number | null;

  constructor(message: string, lockPath: string, holderPid: number | null = null) {
    super(message);
    this.name = 'DbWriterLockError';
    this.lockPath = lockPath;
    this.holderPid = holderPid;
  }
}

interface LockRuntimeState {
  heldLocks: Map<string, DbWriterLockInfo>;
  handlersRegistered: boolean;
}

const globalForSqliteLock = globalThis as unknown as {
  __labryoSqliteLockState?: LockRuntimeState;
};

function getLockState(): LockRuntimeState {
  if (!globalForSqliteLock.__labryoSqliteLockState) {
    globalForSqliteLock.__labryoSqliteLockState = {
      heldLocks: new Map<string, DbWriterLockInfo>(),
      handlersRegistered: false,
    };
  }
  return globalForSqliteLock.__labryoSqliteLockState;
}

/**
 * Skips lock acquisition ONLY during Next.js production build, 32-bit legacy mode,
 * explicit LAN client mode, or explicit test opt-out.
 */
export function shouldSkipDbWriterLock(): boolean {
  return (
    process.env.NEXT_PHASE === 'phase-production-build' ||
    process.arch === 'ia32' ||
    process.env.LAB_LAN_CLIENT_MODE === '1' ||
    process.env.LAB_DISABLE_DB_LOCK === '1'
  );
}

export function resolveDbLockPath(dbPath: string): string {
  const clean = dbPath.startsWith('file:')
    ? dbPath.replace(/^file:/, '').split('?')[0]
    : dbPath;
  const resolved = path.resolve(clean);
  try {
    if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
      return path.join(resolved, 'lab.db.lock');
    }
  } catch {
    // Fall through to file-based lock path
  }
  return `${resolved}.lock`;
}

function sleepSync(ms: number): void {
  if (ms <= 0) return;
  try {
    const buf = new Int32Array(new SharedArrayBuffer(4));
    Atomics.wait(buf, 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // Bounded fallback busy-wait only if SharedArrayBuffer is unavailable
    }
  }
}

function queryWindowsTasklistEntry(pid: number): { alive: boolean; imageName: string | null } | null {
  try {
    const output = execFileSync(
      'tasklist',
      ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'],
      { encoding: 'utf8', timeout: 2000, windowsHide: true }
    );
    const needle = `,"${pid}",`;
    const line = output
      .split(/\r?\n/)
      .find((l) => l.includes(needle));
    if (!line) {
      return { alive: false, imageName: null };
    }
    const match = /^"([^"]+)"/.exec(line.trim());
    return {
      alive: true,
      imageName: match ? match[1] : null,
    };
  } catch {
    return null;
  }
}

export function isPidAlive(pid: number, expectedExecutable?: string): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  let signalAlive = false;
  try {
    process.kill(pid, 0);
    signalAlive = true;
  } catch (err: any) {
    if (err?.code === 'ESRCH') {
      return false;
    }
    signalAlive = true;
  }

  if (process.platform === 'win32') {
    const entry = queryWindowsTasklistEntry(pid);
    if (entry !== null) {
      if (!entry.alive) {
        return false;
      }
      if (
        expectedExecutable &&
        entry.imageName &&
        entry.imageName.toLowerCase() !== expectedExecutable.toLowerCase()
      ) {
        // PID was reassigned by Windows to an unrelated process (not node.exe / original writer)
        return false;
      }
    }
  }

  return signalAlive;
}

function readLockFileSafely(lockPath: string): Partial<DbWriterLockInfo> | null {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const raw = fs.readFileSync(lockPath, 'utf8').trim();
      if (raw.length > 0) {
        return JSON.parse(raw) as Partial<DbWriterLockInfo>;
      }
      // Guard against a fresh 0-byte file still being written by a concurrent opener
      const stat = fs.statSync(lockPath);
      if (Date.now() - stat.mtimeMs < 1000 && attempt < 2) {
        sleepSync(25);
        continue;
      }
      return null;
    } catch (err: any) {
      if (err?.code === 'ENOENT') {
        return null;
      }
      if (attempt < 2) {
        sleepSync(25);
        continue;
      }
      return null;
    }
  }
  return null;
}

function registerLockCleanupHandlers(): void {
  const state = getLockState();
  if (state.handlersRegistered || typeof process === 'undefined') return;
  state.handlersRegistered = true;

  process.on('exit', () => {
    releaseDbWriterLock();
  });

  const handleSignal = (signal: NodeJS.Signals) => {
    releaseDbWriterLock();
    // If no other listener handles termination (e.g. standalone CLI/script),
    // re-raise the signal so default termination still happens.
    if (process.listenerCount(signal) === 0) {
      try {
        process.kill(process.pid, signal);
      } catch {
        process.exit(signal === 'SIGINT' ? 130 : 143);
      }
    }
  };

  process.once('SIGINT', () => handleSignal('SIGINT'));
  process.once('SIGTERM', () => handleSignal('SIGTERM'));
}

/**
 * Acquires an exclusive single-writer lockfile (`lab.db.lock` alongside `dbPath`)
 * using atomic `O_CREAT | O_EXCL` (`'wx'`), recovering stale dead-PID locks and
 * failing closed if another live writer process holds the lock.
 */
export function acquireDbWriterLock(dbPath: string): boolean {
  if (shouldSkipDbWriterLock()) {
    return false;
  }

  const lockPath = resolveDbLockPath(dbPath);
  const state = getLockState();

  const existingHeld = state.heldLocks.get(lockPath);
  if (existingHeld) {
    const onDisk = readLockFileSafely(lockPath);
    if (
      onDisk &&
      Number(onDisk.pid) === process.pid &&
      onDisk.startedAt === existingHeld.startedAt
    ) {
      return true;
    }
    state.heldLocks.delete(lockPath);
  }

  const lockDir = path.dirname(lockPath);
  if (!fs.existsSync(lockDir)) {
    fs.mkdirSync(lockDir, { recursive: true });
  }

  const payload: DbWriterLockInfo = {
    pid: process.pid,
    startedAt: new Date().toISOString(),
    hostname: getSafeHostname(),
    arch: process.arch,
    executable: path.basename(process.execPath || 'node.exe'),
  };

  const MAX_STALE_RECOVERY_ATTEMPTS = 3;
  for (let attempt = 1; attempt <= MAX_STALE_RECOVERY_ATTEMPTS; attempt++) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      try {
        fs.writeSync(fd, JSON.stringify(payload, null, 2), 0, 'utf8');
        try {
          fs.fsyncSync(fd);
        } catch {
          // Best-effort fsync (may not be supported on all virtual filesystems)
        }
      } finally {
        fs.closeSync(fd);
      }

      state.heldLocks.set(lockPath, payload);
      registerLockCleanupHandlers();
      return true;
    } catch (err: any) {
      if (err?.code !== 'EEXIST') {
        throw new Error(
          `[SQLite Lock] Failed to acquire writer lock at "${lockPath}": ${err?.message || err}`
        );
      }

      const existing = readLockFileSafely(lockPath);
      const holderPid = existing && existing.pid !== undefined ? Number(existing.pid) : NaN;
      const expectedExecutable =
        typeof existing?.executable === 'string' && existing.executable.trim().length > 0
          ? existing.executable.trim()
          : undefined;

      if (Number.isInteger(holderPid) && holderPid > 0 && isPidAlive(holderPid, expectedExecutable)) {
        throw new DbWriterLockError(
          `[SQLite Lock] Refusing to open SQLite writer: another live process (PID ${holderPid}, host=${existing?.hostname || 'unknown'}, arch=${existing?.arch || 'unknown'}, startedAt=${existing?.startedAt || 'unknown'}) already holds "${lockPath}".`,
          lockPath,
          holderPid
        );
      }

      // Lockfile belongs to a dead PID or is permanently corrupt -> recover atomically
      console.warn(
        `⚠️ [SQLite Lock] Recovering stale writer lock at "${lockPath}" (dead/invalid PID: ${Number.isFinite(holderPid) ? holderPid : 'unknown'}).`
      );
      try {
        fs.unlinkSync(lockPath);
      } catch (unlinkErr: any) {
        if (unlinkErr?.code !== 'ENOENT') {
          throw new Error(
            `[SQLite Lock] Failed to remove stale lockfile "${lockPath}": ${unlinkErr?.message || unlinkErr}`
          );
        }
      }
    }
  }

  throw new DbWriterLockError(
    `[SQLite Lock] Unable to acquire exclusive writer lock at "${lockPath}" after ${MAX_STALE_RECOVERY_ATTEMPTS} stale-lock recovery attempts.`,
    lockPath,
    null
  );
}

/**
 * Waits briefly (`waitMs`) for a terminating previous writer to release `lab.db.lock`
 * before failing closed with `DbWriterLockError`.
 */
export async function acquireDbWriterLockWithWait(
  dbPath: string,
  waitMs = 2500
): Promise<boolean> {
  const deadline = Date.now() + Math.max(0, waitMs);
  while (true) {
    try {
      return acquireDbWriterLock(dbPath);
    } catch (err) {
      if (!(err instanceof DbWriterLockError) || Date.now() >= deadline) {
        throw err;
      }
      const remaining = deadline - Date.now();
      const delay = Math.min(150, Math.max(25, remaining));
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
    }
  }
}

/**
 * Releases any exclusive DB writer lockfiles owned by this process.
 * Safe to invoke multiple times and safe inside synchronous `'exit'` handlers.
 */
export function releaseDbWriterLock(): void {
  const state = getLockState();
  for (const [lockPath, heldInfo] of Array.from(state.heldLocks.entries())) {
    try {
      const onDisk = readLockFileSafely(lockPath);
      const canUnlink =
        !onDisk ||
        (Number(onDisk.pid) === process.pid &&
          (!onDisk.startedAt || onDisk.startedAt === heldInfo.startedAt));
      if (canUnlink) {
        fs.unlinkSync(lockPath);
      }
    } catch (err: any) {
      if (err?.code !== 'ENOENT') {
        console.warn(`[SQLite Lock] Warning releasing "${lockPath}":`, err?.message || err);
      }
    } finally {
      state.heldLocks.delete(lockPath);
    }
  }
}

export function isTransientSqliteLockError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as any;
  const code = String(anyErr.code || anyErr.cause?.code || '').toUpperCase();
  const metaCode = String(anyErr.meta?.code || '');

  if (
    code === 'SQLITE_BUSY' ||
    code === 'SQLITE_LOCKED' ||
    code === 'P1008' ||
    code === 'P2024' ||
    code === 'P2028'
  ) {
    return true;
  }

  if (code === 'P2010' && (metaCode === '5' || metaCode === '6')) {
    return true;
  }

  const combinedText = [
    anyErr.message,
    anyErr.meta?.message,
    anyErr.cause?.message,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  return (
    combinedText.includes('sqlite_busy') ||
    combinedText.includes('sqlite_locked') ||
    combinedText.includes('database is locked') ||
    combinedText.includes('database table is locked') ||
    combinedText.includes('database schema is locked') ||
    combinedText.includes('p1008') ||
    combinedText.includes('p2024') ||
    combinedText.includes('p2028') ||
    combinedText.includes('timed out fetching a new connection') ||
    combinedText.includes('unable to start a transaction')
  );
}

const SQLITE_RETRY_MAX_ATTEMPTS = 6;
const SQLITE_RETRY_MIN_DELAY_MS = 25;
const SQLITE_RETRY_MAX_DELAY_MS = 800;

/**
 * Shared Prisma interactive transaction bounds for high-scale SQLite desktop databases
 * (`connection_limit=1`): prevents premature P2028 failures during brief read overlap.
 */
export const SQLITE_TX_OPTIONS = {
  maxWait: 10000,
  timeout: 15000,
} as const;

/**
 * Retries transient SQLite lock/busy contention errors with bounded exponential
 * backoff and jitter (`25ms..800ms`, up to 6 retries) and logs contention metrics.
 */
export async function withSqliteRetry<T>(
  fn: () => Promise<T>,
  label?: string
): Promise<T> {
  const tag = label ? ` (${label})` : '';
  const startedAtMs = Date.now();
  let retries = 0;

  while (true) {
    try {
      const result = await fn();
      if (retries > 0) {
        const totalLatencyMs = Date.now() - startedAtMs;
        console.log(
          `✅ [SQLite Contention]${tag} resolved after ${retries} retr${retries === 1 ? 'y' : 'ies'} (${totalLatencyMs}ms).`
        );
      }
      return result;
    } catch (err: any) {
      if (!isTransientSqliteLockError(err) || retries >= SQLITE_RETRY_MAX_ATTEMPTS) {
        if (retries > 0) {
          const totalLatencyMs = Date.now() - startedAtMs;
          console.error(
            `❌ [SQLite Contention]${tag} failed after ${retries} retries (${totalLatencyMs}ms): ${err?.message || err}`
          );
        }
        throw err;
      }

      retries += 1;
      const expDelay = Math.min(
        SQLITE_RETRY_MAX_DELAY_MS,
        SQLITE_RETRY_MIN_DELAY_MS * Math.pow(2, retries - 1)
      );
      const jitter = 0.75 + Math.random() * 0.5;
      const delayMs = Math.min(
        SQLITE_RETRY_MAX_DELAY_MS,
        Math.max(SQLITE_RETRY_MIN_DELAY_MS, Math.round(expDelay * jitter))
      );
      const elapsedMs = Date.now() - startedAtMs;

      console.warn(
        `⏳ [SQLite Contention]${tag} retry ${retries}/${SQLITE_RETRY_MAX_ATTEMPTS} in ${delayMs}ms (elapsed ${elapsedMs}ms): ${err?.code || ''} ${err?.message || err}`
      );

      await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    }
  }
}
