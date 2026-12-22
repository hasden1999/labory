import { prisma, initDbWAL, getReadOnlyPrisma } from '../prisma';

/**
 * Shared mode & SQLite helper utilities for repositories under `src/lib/repos/`.
 */

export function isBuildPhase(): boolean {
  return process.env.NEXT_PHASE === 'phase-production-build';
}

export function isLegacyOrLanMode(): boolean {
  return process.arch === 'ia32' || process.env.LAB_LAN_CLIENT_MODE === '1';
}

/**
 * AUD-96: Single source of truth aligned with `apps/web/src/lib/prisma.ts`.
 * SQLite primary storage is active only outside build phase AND outside legacy ia32 / LAN Client mode.
 */
export function isSqlitePrimaryEnabled(): boolean {
  return !isBuildPhase() && !isLegacyOrLanMode();
}

export async function ensureDbReady() {
  if (isSqlitePrimaryEnabled()) {
    await initDbWAL();
  }
  return prisma;
}

/**
 * Ensures SQLite WAL & schema migrations are ready, then returns the dedicated read-only
 * `PrismaClient` (`PRAGMA query_only = ON`) so heavy reports never block the writer pool.
 */
export async function ensureReadOnlyDbReady() {
  if (isSqlitePrimaryEnabled()) {
    await initDbWAL();
    return getReadOnlyPrisma();
  }
  return prisma;
}

const globalForFtsCache = globalThis as unknown as {
  __labryoPatientFtsCache?: Map<string, boolean>;
  __labryoSampleCacheVersion?: number;
  __labryoFinancialCacheVersion?: number;
  prismaDbPath?: string;
};

export function getSampleRepoCacheVersion(): number {
  if (typeof globalForFtsCache.__labryoSampleCacheVersion !== 'number') {
    globalForFtsCache.__labryoSampleCacheVersion = 1;
  }
  return globalForFtsCache.__labryoSampleCacheVersion;
}

export function bumpSampleRepoCacheVersion(): number {
  const next = getSampleRepoCacheVersion() + 1;
  globalForFtsCache.__labryoSampleCacheVersion = next;
  return next;
}

export function getFinancialCacheVersion(): number {
  if (typeof globalForFtsCache.__labryoFinancialCacheVersion !== 'number') {
    globalForFtsCache.__labryoFinancialCacheVersion = 1;
  }
  return globalForFtsCache.__labryoFinancialCacheVersion;
}

export function bumpFinancialCacheVersion(): number {
  const next = getFinancialCacheVersion() + 1;
  globalForFtsCache.__labryoFinancialCacheVersion = next;
  return next;
}

export function getEntityCountCacheEpoch(): number {
  const g = globalThis as any;
  if (typeof g.__labryoEntityCountEpoch !== 'number') {
    g.__labryoEntityCountEpoch = 1;
  }
  return g.__labryoEntityCountEpoch;
}

export function bumpEntityCountCacheEpoch(): number {
  const g = globalThis as any;
  const next = getEntityCountCacheEpoch() + 1;
  g.__labryoEntityCountEpoch = next;
  return next;
}

function getPatientFtsCacheMap(): Map<string, boolean> {
  if (!globalForFtsCache.__labryoPatientFtsCache) {
    globalForFtsCache.__labryoPatientFtsCache = new Map<string, boolean>();
  }
  return globalForFtsCache.__labryoPatientFtsCache;
}

function resolveFtsCacheKey(): string {
  return process.env.DATABASE_URL || globalForFtsCache.prismaDbPath || 'default';
}

/**
 * Checks whether the `patient_fts` FTS5 virtual table is available, cached in memory per DB path
 * to avoid running `SELECT 1 FROM patient_fts LIMIT 1` on every patient or sample search.
 */
export async function isPatientFtsAvailable(client: {
  $queryRawUnsafe: <T = unknown>(query: string, ...values: any[]) => Promise<T>;
}): Promise<boolean> {
  const cache = getPatientFtsCacheMap();
  const key = resolveFtsCacheKey();
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  try {
    await client.$queryRawUnsafe('SELECT 1 FROM "patient_fts" LIMIT 1;');
    cache.set(key, true);
    return true;
  } catch {
    cache.set(key, false);
    return false;
  }
}

export function resetPatientFtsCache(dbKey?: string): void {
  const cache = getPatientFtsCacheMap();
  if (dbKey) cache.delete(dbKey);
  else cache.clear();
}

export function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function toIsoString(val: Date | number | bigint | string | null | undefined): string | null {
  if (val === undefined || val === null || val === '') return null;
  if (val instanceof Date) {
    return Number.isFinite(val.getTime()) ? val.toISOString() : null;
  }
  if (typeof val === 'bigint') {
    const num = Number(val);
    const ms = num > 0 && num < 1e11 ? num * 1000 : num;
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }
  if (typeof val === 'number') {
    const ms = val > 0 && val < 1e11 ? val * 1000 : val;
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }
  const parsed = new Date(val);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

export function clampLimit(limit: unknown, fallback = 50, max = 200): number {
  const n = typeof limit === 'number' ? limit : parseInt(String(limit ?? ''), 10);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(max, Math.max(1, Math.trunc(n)));
}

export function clampPage(page: unknown, fallback = 1): number {
  const n = typeof page === 'number' ? page : parseInt(String(page ?? ''), 10);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(1, Math.trunc(n));
}

export function clampOffset(offset: unknown, fallback = 0): number {
  const n = typeof offset === 'number' ? offset : parseInt(String(offset ?? ''), 10);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.max(0, Math.trunc(n));
}
