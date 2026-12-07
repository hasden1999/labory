import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export class DiskFullError extends Error {
  public readonly code = 'DISK_FULL_ERROR';
  public readonly causeCode: string;
  public readonly targetPath: string;

  constructor(targetPath: string, causeCode = 'ENOSPC', detail?: string) {
    super(
      detail ||
        `مساحة القرص ممتلئة ولا يمكن حفظ الملف بأمان (${path.basename(targetPath)}). يرجى تفريغ مساحة كافية على القرص والمحاولة مجدداً.`
    );
    this.name = 'DiskFullError';
    this.causeCode = causeCode;
    this.targetPath = targetPath;
  }
}

export function isDiskFullError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown; causeCode?: unknown };
  const code = String(e.code || e.causeCode || '').toUpperCase();
  if (code === 'ENOSPC' || code === 'DISK_FULL_ERROR' || code === 'SQLITE_FULL' || code === 'EDQUOT') {
    return true;
  }
  const msg = String(e.message || '');
  return /ENOSPC|DISK_FULL_ERROR|SQLITE_FULL|database or disk is full|no space left on device/i.test(msg);
}

export interface AtomicWriteOptions {
  encoding?: BufferEncoding;
  mode?: number;
}

/**
 * Power-loss-safe atomic file write (Batch 4 / AUD-55):
 *   1. Writes full payload to a unique sibling temp file (`<target>.<pid>.<ts>.<rand>.tmp`)
 *   2. Calls `fs.fsyncSync(fd)` before closing so data reaches physical storage
 *   3. Atomically replaces target via `fs.renameSync`
 *   4. On `ENOSPC` / write failure, deletes the orphaned `.tmp` file without ever touching
 *      or truncating the existing target file, and throws a classified `DiskFullError`.
 */
export function writeFileAtomicDurable(
  targetPath: string,
  data: string | Buffer | Uint8Array,
  encodingOrOptions?: BufferEncoding | AtomicWriteOptions
): void {
  const resolvedTarget = path.resolve(targetPath);
  const dir = path.dirname(resolvedTarget);
  const opts: AtomicWriteOptions =
    typeof encodingOrOptions === 'string'
      ? { encoding: encodingOrOptions }
      : encodingOrOptions || {};
  const encoding: BufferEncoding = opts.encoding || 'utf8';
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
        : Buffer.from(data.buffer, data.byteOffset, data.byteLength);

  let fd: number | null = null;
  try {
    fd = fs.openSync(tmpPath, 'w', mode ?? 0o666);
    let offset = 0;
    while (offset < buf.length) {
      const written = fs.writeSync(fd, buf, offset, buf.length - offset);
      if (written <= 0) {
        throw new Error(`Short write while writing ${tmpPath}`);
      }
      offset += written;
    }
    try {
      fs.fsyncSync(fd);
    } catch {
      // Best-effort fsync on virtual/network filesystems that disallow fsync
    }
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
  } catch (err: any) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
      fd = null;
    }
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {}

    if (isDiskFullError(err)) {
      throw new DiskFullError(resolvedTarget, String(err?.code || 'ENOSPC'));
    }
    throw err;
  }
}
