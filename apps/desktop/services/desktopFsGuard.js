'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DISK_WARNING_THRESHOLD_BYTES = 2 * 1024 * 1024 * 1024;
const DISK_CRITICAL_THRESHOLD_BYTES = 500 * 1024 * 1024;
const BACKUP_SPACE_SAFETY_MARGIN_BYTES = 200 * 1024 * 1024;
const BACKUP_SPACE_DB_MULTIPLIER = 2.2;

function isDiskFullError(err) {
  if (!err || typeof err !== 'object') return false;
  const code = String(err.code || err.causeCode || '').toUpperCase();
  if (code === 'ENOSPC' || code === 'DISK_FULL_ERROR' || code === 'SQLITE_FULL' || code === 'EDQUOT') {
    return true;
  }
  return /ENOSPC|DISK_FULL_ERROR|SQLITE_FULL|database or disk is full|no space left on device/i.test(
    String(err.message || '')
  );
}

function formatBytesHuman(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${Math.round(bytes)} B`;
}

/**
 * Power-loss-safe atomic file write for Electron main process & services (Batch 4 / AUD-55):
 * temp sibling -> write -> fsyncSync -> close -> renameSync. Never corrupts target on ENOSPC.
 */
function writeFileAtomicDurable(targetPath, data, encodingOrOptions) {
  const resolvedTarget = path.resolve(targetPath);
  const dir = path.dirname(resolvedTarget);
  const opts =
    typeof encodingOrOptions === 'string'
      ? { encoding: encodingOrOptions }
      : encodingOrOptions || {};
  const encoding = opts.encoding || 'utf8';
  const mode = opts.mode;

  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const rand = crypto.randomBytes(4).toString('hex');
  const tmpPath = `${resolvedTarget}.${process.pid}.${Date.now()}.${rand}.tmp`;
  const buf =
    typeof data === 'string'
      ? Buffer.from(data, encoding)
      : Buffer.isBuffer(data)
        ? data
        : Buffer.from(data);

  let fd = null;
  try {
    fd = fs.openSync(tmpPath, 'w', mode !== undefined ? mode : 0o666);
    let offset = 0;
    while (offset < buf.length) {
      const written = fs.writeSync(fd, buf, offset, buf.length - offset);
      if (written <= 0) throw new Error(`Short write while writing ${tmpPath}`);
      offset += written;
    }
    try {
      fs.fsyncSync(fd);
    } catch {}
    fs.closeSync(fd);
    fd = null;

    if (mode !== undefined) {
      try {
        fs.chmodSync(tmpPath, mode);
      } catch {}
    }

    fs.renameSync(tmpPath, resolvedTarget);

    if (mode !== undefined) {
      try {
        fs.chmodSync(resolvedTarget, mode);
      } catch {}
    }
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
      fd = null;
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    if (isDiskFullError(err)) {
      const diskErr = new Error(
        `مساحة القرص ممتلئة ولا يمكن حفظ الملف بأمان (${path.basename(resolvedTarget)}).`
      );
      diskErr.code = 'DISK_FULL_ERROR';
      diskErr.causeCode = String(err.code || 'ENOSPC');
      throw diskErr;
    }
    throw err;
  }
}

function resolveExistingParentDir(targetDir) {
  let current = path.resolve(targetDir);
  for (let i = 0; i < 12; i += 1) {
    if (fs.existsSync(current)) return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return path.resolve(targetDir);
}

function getDiskSpaceInfo(targetDir) {
  const resolved = path.resolve(targetDir);
  const simEnv = process.env.LABRYO_TEST_SIMULATED_FREE_BYTES;
  if (simEnv !== undefined && String(simEnv).trim() !== '') {
    const simFree = Number(simEnv);
    if (Number.isFinite(simFree) && simFree >= 0) {
      const simTotal = Math.max(simFree, 100 * 1024 * 1024 * 1024);
      const level =
        simFree < DISK_CRITICAL_THRESHOLD_BYTES
          ? 'CRITICAL'
          : simFree < DISK_WARNING_THRESHOLD_BYTES
            ? 'WARNING'
            : 'OK';
      return { targetDir: resolved, freeBytes: simFree, totalBytes: simTotal, level };
    }
  }
  try {
    if (typeof fs.statfsSync !== 'function') {
      return { targetDir: resolved, freeBytes: null, totalBytes: null, level: 'UNKNOWN' };
    }
    const stat = fs.statfsSync(resolveExistingParentDir(resolved));
    const bsize = Number(stat.bsize || 4096);
    const freeBytes = Math.max(0, Number(stat.bavail !== undefined ? stat.bavail : stat.bfree || 0) * bsize);
    const totalBytes = Math.max(0, Number(stat.blocks || 0) * bsize);
    const level =
      freeBytes < DISK_CRITICAL_THRESHOLD_BYTES
        ? 'CRITICAL'
        : freeBytes < DISK_WARNING_THRESHOLD_BYTES
          ? 'WARNING'
          : 'OK';
    return { targetDir: resolved, freeBytes, totalBytes, level };
  } catch {
    return { targetDir: resolved, freeBytes: null, totalBytes: null, level: 'UNKNOWN' };
  }
}

function assertSufficientSpaceForBackup(targetDir, dbFilePath, options = {}) {
  const multiplier = options.multiplier !== undefined ? options.multiplier : BACKUP_SPACE_DB_MULTIPLIER;
  const marginBytes = options.marginBytes !== undefined ? options.marginBytes : BACKUP_SPACE_SAFETY_MARGIN_BYTES;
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
    const err = new Error(
      `المساحة المتوفرة على القرص غير كافية للنسخ الاحتياطي: المتاح ${formatBytesHuman(info.freeBytes)} والمطلوب ${formatBytesHuman(requiredBytes)} على الأقل.`
    );
    err.code = 'DISK_FULL_ERROR';
    err.causeCode = 'ENOSPC';
    throw err;
  }
  return { requiredBytes, freeBytes: info.freeBytes, info };
}

module.exports = {
  DISK_WARNING_THRESHOLD_BYTES,
  DISK_CRITICAL_THRESHOLD_BYTES,
  BACKUP_SPACE_SAFETY_MARGIN_BYTES,
  BACKUP_SPACE_DB_MULTIPLIER,
  isDiskFullError,
  formatBytesHuman,
  writeFileAtomicDurable,
  getDiskSpaceInfo,
  assertSufficientSpaceForBackup,
};
