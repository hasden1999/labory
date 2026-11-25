import { prisma, initDbWAL } from '../prisma';

/**
 * Shared mode & SQLite helper utilities for repositories under `src/lib/repos/`.
 */

export function isBuildPhase(): boolean {
  return process.env.NEXT_PHASE === 'phase-production-build';
}

export function isLegacyOrLanMode(): boolean {
  return process.arch === 'ia32' || process.env.LAB_LAN_CLIENT_MODE === '1';
}

export function isSqlitePrimaryEnabled(): boolean {
  return !isBuildPhase() && !isLegacyOrLanMode();
}

export async function ensureDbReady() {
  if (isSqlitePrimaryEnabled()) {
    await initDbWAL();
  }
  return prisma;
}

export function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function toIsoString(val: Date | number | string | null | undefined): string | null {
  if (val === undefined || val === null || val === '') return null;
  if (val instanceof Date) {
    return Number.isFinite(val.getTime()) ? val.toISOString() : null;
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
