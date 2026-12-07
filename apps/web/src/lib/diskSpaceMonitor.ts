import fs from 'node:fs';
import path from 'node:path';
import { DiskFullError } from './atomicFile';

export const DISK_WARNING_THRESHOLD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
export const DISK_CRITICAL_THRESHOLD_BYTES = 500 * 1024 * 1024; // 500 MiB
export const BACKUP_SPACE_SAFETY_MARGIN_BYTES = 200 * 1024 * 1024; // 200 MiB
export const BACKUP_SPACE_DB_MULTIPLIER = 2.2;

export type DiskSpaceLevel = 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';

export interface DiskSpaceInfo {
  targetDir: string;
  freeBytes: number | null;
  totalBytes: number | null;
  usedPercent: number | null;
  level: DiskSpaceLevel;
  message: string | null;
  checkedAt: string;
}

export function formatBytesHuman(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${Math.round(bytes)} B`;
}

function resolveExistingParentDir(targetDir: string): string {
  let current = path.resolve(targetDir);
  for (let i = 0; i < 12; i += 1) {
    if (fs.existsSync(current)) return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return path.resolve(targetDir);
}

/**
 * Inspects available disk space on the volume containing `targetDir` using `fs.statfsSync`
 * (Batch 4 / AUD-18). Supports test override via `LABRYO_TEST_SIMULATED_FREE_BYTES`.
 */
export function getDiskSpaceInfo(targetDir: string): DiskSpaceInfo {
  const checkedAt = new Date().toISOString();
  const resolved = path.resolve(targetDir);

  const simEnv = process.env.LABRYO_TEST_SIMULATED_FREE_BYTES;
  if (simEnv !== undefined && simEnv.trim() !== '') {
    const simFree = Number(simEnv);
    if (Number.isFinite(simFree) && simFree >= 0) {
      const simTotal = Math.max(simFree, 100 * 1024 * 1024 * 1024);
      return classifyDiskSpace(resolved, simFree, simTotal, checkedAt);
    }
  }

  try {
    const existingDir = resolveExistingParentDir(resolved);
    if (typeof (fs as any).statfsSync !== 'function') {
      return {
        targetDir: resolved,
        freeBytes: null,
        totalBytes: null,
        usedPercent: null,
        level: 'UNKNOWN',
        message: null,
        checkedAt,
      };
    }
    const stat = fs.statfsSync(existingDir);
    const bsize = Number(stat.bsize || 4096);
    const bavail = Number(stat.bavail ?? stat.bfree ?? 0);
    const blocks = Number(stat.blocks ?? 0);
    const freeBytes = Math.max(0, bavail * bsize);
    const totalBytes = Math.max(0, blocks * bsize);
    return classifyDiskSpace(resolved, freeBytes, totalBytes, checkedAt);
  } catch {
    return {
      targetDir: resolved,
      freeBytes: null,
      totalBytes: null,
      usedPercent: null,
      level: 'UNKNOWN',
      message: null,
      checkedAt,
    };
  }
}

function classifyDiskSpace(
  targetDir: string,
  freeBytes: number,
  totalBytes: number,
  checkedAt: string
): DiskSpaceInfo {
  const usedPercent =
    totalBytes > 0 ? Math.min(100, Math.max(0, Math.round(((totalBytes - freeBytes) / totalBytes) * 1000) / 10)) : null;

  let level: DiskSpaceLevel = 'OK';
  let message: string | null = null;
  if (freeBytes < DISK_CRITICAL_THRESHOLD_BYTES) {
    level = 'CRITICAL';
    message = `تحذير حرج: المساحة المتبقية على القرص منخفضة جداً (${formatBytesHuman(freeBytes)}). يرجى تفريغ مساحة فوراً لمنع توقف قاعدة البيانات أو فشل النسخ الاحتياطي.`;
  } else if (freeBytes < DISK_WARNING_THRESHOLD_BYTES) {
    level = 'WARNING';
    message = `تنبيه مساحة القرص: المساحة المتبقية أقل من 2 GB (${formatBytesHuman(freeBytes)}). يُنصح بتفريغ مساحة قريباً.`;
  }

  return {
    targetDir,
    freeBytes,
    totalBytes,
    usedPercent,
    level,
    message,
    checkedAt,
  };
}

/**
 * Ensures enough free disk space exists before running `VACUUM INTO`, schema upgrade backup,
 * or restore operations: requires `>= ceil(dbSize * 2.2) + 200 MiB` (Batch 4 / AUD-18).
 */
export function assertSufficientSpaceForBackup(
  targetDir: string,
  dbFilePath?: string | null,
  options?: { multiplier?: number; marginBytes?: number }
): { requiredBytes: number; freeBytes: number | null; info: DiskSpaceInfo } {
  const multiplier = options?.multiplier ?? BACKUP_SPACE_DB_MULTIPLIER;
  const marginBytes = options?.marginBytes ?? BACKUP_SPACE_SAFETY_MARGIN_BYTES;

  let dbSize = 0;
  if (dbFilePath && fs.existsSync(dbFilePath)) {
    try {
      dbSize = fs.statSync(dbFilePath).size;
      const walPath = `${dbFilePath}-wal`;
      if (fs.existsSync(walPath)) {
        dbSize += fs.statSync(walPath).size;
      }
    } catch {}
  }

  const requiredBytes = Math.ceil(dbSize * multiplier) + marginBytes;
  const info = getDiskSpaceInfo(targetDir);

  if (info.freeBytes !== null && info.freeBytes < requiredBytes) {
    throw new DiskFullError(
      targetDir,
      'ENOSPC',
      `المساحة المتوفرة على القرص غير كافية للنسخ الاحتياطي أو الترحيل: المتاح ${formatBytesHuman(info.freeBytes)} والمطلوب ${formatBytesHuman(requiredBytes)} على الأقل.`
    );
  }

  return { requiredBytes, freeBytes: info.freeBytes, info };
}
