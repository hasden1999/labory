import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import zlib from 'zlib';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';
import { once } from 'events';
import { PrismaClient } from '@prisma/client';
import { getOrCreateBackupSecret } from './backupAuth';
import { withSqliteRetry } from './sqliteLock';
import {
  dropAuditLogImmutabilityTriggers,
  ensureAuditLogImmutabilityTriggers,
  normalizeArabic,
  normalizePhone,
  recomputeDailyFinancialSummaries,
  recomputeDailyTestUsageSummaries,
  runScaleSchemaMigrations,
  SCALE_SCHEMA_VERSION,
  SYSTEM_KV_KEYS,
} from './dbMigration';
import { validateSqliteFileHeader } from './prisma';
import {
  bumpEntityCountCacheEpoch,
  bumpFinancialCacheVersion,
  bumpSampleRepoCacheVersion,
  ensureDbReady,
  isBuildPhase,
  isSqlitePrimaryEnabled,
} from './repos/dbMode';
import { recordAuditLogSql } from './repos/auditRepo';
import {
  CATEGORY_OVERRIDES_KV_KEY,
  DELETED_TESTS_KV_KEY,
  RANGE_OVERRIDES_KV_KEY,
  getUserCategoryEditedIds,
  getUserDeletedIds,
  getUserRangeEditedIds,
  invalidateCatalogRepoCache,
} from './repos/catalogRepo';
import { hydrateSettingsFromRow, readLicenseFromKvWithClient } from './repos/settingsLicenseRepo';
import { broadcastEvent } from './networkDeviceManager';
import { captureConfigLockSnapshot } from './configLockSnapshot';
import { writeFileAtomicDurable } from './atomicFile';
import { assertSufficientSpaceForBackup } from './diskSpaceMonitor';
import { computeFileSha256, mirrorBackupFile } from './backupMirror';

export const LABBAK_MAGIC = Buffer.from('LABRYOBK', 'ascii');
export const LABBAK_FORMAT_VERSION = 1;
export const LABBAK_FLAG_ENCRYPTED = 0x01;
export const LABBAK_FLAG_GZIP = 0x02;
export const MAX_BACKUP_PAYLOAD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB in-memory/default compat cap
export const MAX_STREAMING_LABBAK_BYTES = 8 * 1024 * 1024 * 1024; // 8 GiB streaming .labbak limit for multi-year DBs
export const MAX_JSON_BUFFER_BYTES = 512 * 1024 * 1024; // 512 MiB V8-safe UTF-8 JSON buffer limit
const FULL_QUICK_CHECK_BACKUP_THRESHOLD_BYTES = 256 * 1024 * 1024; // 256 MiB: skip redundant post-VACUUM full scan above this
export const DEFAULT_BACKUP_MAX_KEEP = 15;
export const DEFAULT_MAX_TOTAL_BACKUP_BYTES = 5 * 1024 * 1024 * 1024; // 5 GiB base cap (AUD-109)
export const MIN_PROTECTED_LABBAK_COUNT = 3;
export const MAX_SAFETY_RESTORE_KEEP = 2;

export interface BackupCoreCounts {
  Patient: number;
  Sample: number;
  FinancialTransaction: number;
}

export interface BackupSnapshotInfo {
  fileName: string;
  sizeBytes: number;
  createdAt: string;
  format: 'labbak' | 'json';
  encrypted: boolean;
  compression?: 'gzip' | 'none';
  quickCheck?: string;
  counts?: BackupCoreCounts;
}

export interface BackupJobInfo {
  id: string;
  label: string;
  trigger: 'manual' | 'shift_close' | 'export' | 'api' | 'auto_daily' | 'shutdown';
  status: 'RUNNING' | 'COMPLETED' | 'FAILED' | 'SKIPPED';
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  fileName?: string;
  sizeBytes?: number;
  format?: 'labbak' | 'json';
  encrypted?: boolean;
  quickCheck?: string;
  counts?: BackupCoreCounts;
  prunedCount?: number;
  error?: string;
}

export interface CreateBackupOptions {
  label?: string;
  trigger?: 'manual' | 'shift_close' | 'export' | 'api' | 'auto_daily' | 'shutdown';
  encrypt?: boolean;
  password?: string;
  maxKeep?: number;
  compress?: boolean;
  secondaryBackupDir?: string | null;
}

export interface CreateBackupResult {
  success: boolean;
  fileName: string;
  filePath: string;
  sizeBytes: number;
  createdAt: string;
  format: 'labbak' | 'json';
  encrypted: boolean;
  compression?: 'gzip' | 'none';
  quickCheck: string;
  counts: BackupCoreCounts;
  sourceCounts: BackupCoreCounts;
  prunedCount: number;
  secondaryMirror?: {
    attempted: boolean;
    copied: boolean;
    destPath?: string;
    warning?: string;
  };
}

export interface RestoreBackupResult {
  success: boolean;
  message: string;
  format?: 'labbak' | 'json';
  encrypted?: boolean;
  counts?: BackupCoreCounts;
  safetyBackupFileName?: string;
}

interface LabbakHeaderMeta {
  version: number;
  format: 'sqlite-vacuum';
  compression?: 'gzip' | 'none';
  digestLocation?: 'header' | 'trailer-sha256';
  encrypted: boolean;
  algorithm?: 'aes-256-gcm';
  kdf?: 'scrypt-passphrase' | 'hkdf-backup-secret';
  saltHex?: string;
  ivHex?: string;
  createdAt: string;
  schemaVersion: number;
  quickCheck: string;
  counts: BackupCoreCounts;
  sha256Plain?: string;
}

interface BackupJobRuntimeState {
  activeJob: BackupJobInfo | null;
  activePromise: Promise<BackupJobInfo> | null;
  jobs: BackupJobInfo[];
  vacuumMutex: Promise<void>;
}

const globalForBackup = globalThis as unknown as {
  __labryoBackupJobState?: BackupJobRuntimeState;
};

function getBackupRuntimeState(): BackupJobRuntimeState {
  if (!globalForBackup.__labryoBackupJobState) {
    globalForBackup.__labryoBackupJobState = {
      activeJob: null,
      activePromise: null,
      jobs: [],
      vacuumMutex: Promise.resolve(),
    };
  }
  return globalForBackup.__labryoBackupJobState;
}

async function runWithVacuumMutex<T>(fn: () => Promise<T>): Promise<T> {
  const state = getBackupRuntimeState();
  const prev = state.vacuumMutex.catch(() => {});
  let release!: () => void;
  state.vacuumMutex = new Promise<void>((res) => {
    release = res;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

export function resolveBackupDataDir(): string {
  if (process.env.LABRYO_DATA_DIR) {
    return path.resolve(process.env.LABRYO_DATA_DIR);
  }
  if (process.env.VERCEL) {
    return path.join('/tmp', 'labryo_data');
  }
  return path.resolve(
    process.cwd().includes('apps')
      ? process.cwd()
      : path.join(process.cwd(), 'apps', 'web'),
    'data'
  );
}

export function resolveBackupDir(): string {
  return path.join(resolveBackupDataDir(), 'backups');
}

export function getActiveBackupMaxKeep(override?: number): number {
  if (override !== undefined && Number.isFinite(override) && override >= 1) {
    return Math.min(200, Math.trunc(override));
  }
  const envVal = Number(process.env.LABRYO_BACKUP_MAX_KEEP);
  if (Number.isFinite(envVal) && envVal >= 1) {
    return Math.min(200, Math.trunc(envVal));
  }
  return DEFAULT_BACKUP_MAX_KEEP;
}

export function resolveSafeBackupSnapshotPath(fileName: string): string | null {
  const raw = String(fileName || '').trim();
  if (!raw || raw.includes('..') || raw.includes('/') || raw.includes('\\')) {
    return null;
  }
  const clean = path.basename(raw);
  if (!clean || clean !== raw) return null;
  const lower = clean.toLowerCase();
  if (!lower.endsWith('.labbak') && !lower.endsWith('.json')) {
    return null;
  }
  const backupDir = path.resolve(resolveBackupDir());
  const fullPath = path.resolve(backupDir, clean);
  if (path.dirname(fullPath) !== backupDir) return null;
  if (!fs.existsSync(fullPath)) return null;
  return fullPath;
}

function escapeSqliteString(value: string): string {
  return value.replace(/'/g, "''");
}

function toPrismaSqliteUrl(filePath: string): string {
  const normalized = path.resolve(filePath).replace(/\\/g, '/');
  // Batch 4 (AUD-10): 10-minute socket timeout so 5-10 year (>1GB) quick_check & restore never abort prematurely
  return `file:${normalized}?connection_limit=1&socket_timeout=600000&busy_timeout=15000`;
}

export async function getLiveSqliteDbPath(client: PrismaClient): Promise<string | null> {
  const rows = await withSqliteRetry(
    () =>
      client.$queryRawUnsafe<Array<{ seq: number; name: string; file: string }>>(
        'PRAGMA database_list;'
      ),
    'backup-database-list'
  );
  const main = Array.isArray(rows)
    ? rows.find((r) => String(r.name) === 'main' && r.file)
    : undefined;
  return main?.file ? path.resolve(String(main.file)) : null;
}

async function getTableSet(client: Pick<PrismaClient, '$queryRawUnsafe'>): Promise<Set<string>> {
  const rows = await client.$queryRawUnsafe<Array<{ name: string }>>(
    "SELECT name FROM sqlite_master WHERE type='table';"
  );
  return new Set(Array.isArray(rows) ? rows.map((r) => String(r.name)) : []);
}

export async function queryBackupCoreCounts(
  client: Pick<PrismaClient, '$queryRawUnsafe'>
): Promise<BackupCoreCounts> {
  const tables = await getTableSet(client);
  const countTable = async (name: string): Promise<number> => {
    if (!tables.has(name)) return 0;
    const rows = await client.$queryRawUnsafe<Array<{ c: number | bigint }>>(
      `SELECT COUNT(*) AS c FROM "${name}";`
    );
    return Number(rows?.[0]?.c ?? 0);
  };

  return {
    Patient: await countTable('Patient'),
    Sample: await countTable('Sample'),
    FinancialTransaction: await countTable('FinancialTransaction'),
  };
}

function cleanupTempSqliteSidecars(dbPath: string): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try {
      const target = `${dbPath}${suffix}`;
      if (fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
    } catch {}
  }
}

export async function verifySqliteFileIntegrity(
  dbFilePath: string,
  options?: { afterVacuumInto?: boolean }
): Promise<{
  quickCheck: string;
  counts: BackupCoreCounts;
  schemaVersion: number;
  hasCoreTables: boolean;
}> {
  if (!fs.existsSync(dbFilePath)) {
    throw new Error('ملف قاعدة البيانات المؤقت للتحقق غير موجود');
  }

  const headerErr = validateSqliteFileHeader(dbFilePath);
  if (headerErr) {
    throw new Error(`ملف قاعدة البيانات تالف (ترويسة SQLite غير صالحة): ${headerErr}`);
  }

  const fileSizeBytes = fs.statSync(dbFilePath).size;
  const skipRedundantFullQuickCheck =
    Boolean(options?.afterVacuumInto) && fileSizeBytes > FULL_QUICK_CHECK_BACKUP_THRESHOLD_BYTES;

  const verifier = new PrismaClient({
    datasources: { db: { url: toPrismaSqliteUrl(dbFilePath) } },
    log: ['error'],
  });

  try {
    await verifier.$connect();
    let quickCheck = 'ok';
    if (skipRedundantFullQuickCheck) {
      // VACUUM INTO just read, rebuilt, and validated 100% of every B-Tree page from scratch;
      // verify schema readability in O(1) instead of re-reading 4+ GiB on 4 GB RAM hosts.
      await verifier.$queryRawUnsafe('PRAGMA schema_version;');
    } else {
      const qcRows = await verifier.$queryRawUnsafe<Array<{ quick_check?: string }>>(
        'PRAGMA quick_check;'
      );
      quickCheck =
        Array.isArray(qcRows) && qcRows.length === 1 && qcRows[0]?.quick_check
          ? String(qcRows[0].quick_check)
          : Array.isArray(qcRows)
            ? qcRows.map((r) => r?.quick_check || JSON.stringify(r)).join('; ')
            : 'unknown';

      if (quickCheck.toLowerCase() !== 'ok') {
        throw new Error(`فشل فحص سلامة قاعدة البيانات (PRAGMA quick_check): ${quickCheck}`);
      }
    }

    const verRows = await verifier.$queryRawUnsafe<Array<{ user_version: number | bigint }>>(
      'PRAGMA user_version;'
    );
    const schemaVersion = Number(verRows?.[0]?.user_version ?? 0);

    const tables = await getTableSet(verifier);
    const hasCoreTables = tables.has('Patient') && tables.has('Sample') && tables.has('Settings');
    const counts = await queryBackupCoreCounts(verifier);

    return {
      quickCheck,
      counts,
      schemaVersion,
      hasCoreTables,
    };
  } finally {
    try {
      await verifier.$disconnect();
    } catch {}
  }
}


function deriveEncryptionKey(
  kdf: 'scrypt-passphrase' | 'hkdf-backup-secret',
  salt: Buffer,
  password?: string
): Buffer {
  if (kdf === 'scrypt-passphrase') {
    if (!password || password.trim().length === 0) {
      throw new Error('مطلوب إدخال كلمة مرور التشفير لاستعادة هذه النسخة المشفّرة');
    }
    return crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  }
  const rootSecret = (process.env.BACKUP_ENCRYPTION_KEY || getOrCreateBackupSecret() || '').trim();
  if (!rootSecret) {
    throw new Error('مفتاح التشفير المحلي للنسخ الاحتياطي غير متوفر');
  }
  return Buffer.from(
    crypto.hkdfSync(
      'sha256',
      Buffer.from(rootSecret, 'utf8'),
      salt,
      Buffer.from('labryo-labbak-v1', 'utf8'),
      32
    )
  );
}

export function isLabbakBuffer(buf: Buffer): boolean {
  return buf.length >= LABBAK_MAGIC.length && buf.subarray(0, LABBAK_MAGIC.length).equals(LABBAK_MAGIC);
}

export function readLabbakHeader(filePath: string): {
  version: number;
  flags: number;
  encrypted: boolean;
  compressed: boolean;
  header: LabbakHeaderMeta;
  headerBytes: Buffer;
  dataOffset: number;
  fileSize: number;
} | null {
  let fd: number | null = null;
  try {
    const stat = fs.statSync(filePath);
    if (stat.size < 14) return null;
    fd = fs.openSync(filePath, 'r');
    const prefix = Buffer.alloc(14);
    fs.readSync(fd, prefix, 0, 14, 0);
    if (!prefix.subarray(0, 8).equals(LABBAK_MAGIC)) {
      return null;
    }
    const version = prefix.readUInt8(8);
    const flags = prefix.readUInt8(9);
    const headerLen = prefix.readUInt32BE(10);
    if (version !== LABBAK_FORMAT_VERSION || headerLen <= 0 || headerLen > 1024 * 1024) {
      return null;
    }
    if (14 + headerLen > stat.size) {
      return null;
    }
    const headerBytes = Buffer.alloc(headerLen);
    fs.readSync(fd, headerBytes, 0, headerLen, 14);
    const header = JSON.parse(headerBytes.toString('utf8')) as LabbakHeaderMeta;
    const compressed = Boolean(flags & LABBAK_FLAG_GZIP) || header.compression === 'gzip';
    return {
      version,
      flags,
      encrypted: Boolean(flags & LABBAK_FLAG_ENCRYPTED) || Boolean(header.encrypted),
      compressed,
      header,
      headerBytes,
      dataOffset: 14 + headerLen,
      fileSize: stat.size,
    };
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

/**
 * Streams a Web `ReadableStream<Uint8Array>` chunk-by-chunk directly into a temporary file
 * inside `os.tmpdir()` with backpressure and a hard byte cap (default 2 GB).
 * Captures the first 8 magic bytes so callers can classify `.labbak` vs `.json` without RAM buffering.
 */
export async function streamReadableToTempFile(
  readable: ReadableStream<Uint8Array>,
  maxBytes: number = MAX_BACKUP_PAYLOAD_BYTES
): Promise<{
  tempFilePath: string;
  cleanupDir: string;
  sizeBytes: number;
  headerMagic: Buffer;
}> {
  const cleanupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-upload-'));
  const tempFilePath = path.join(cleanupDir, 'upload.bin');
  const out = fs.createWriteStream(tempFilePath, { flags: 'w' });
  let writeStreamError: Error | null = null;
  out.on('error', (streamErr) => {
    writeStreamError = streamErr;
  });
  const reader = readable.getReader();

  let sizeBytes = 0;
  const magicChunks: Buffer[] = [];
  let magicLen = 0;

  try {
    while (true) {
      if (writeStreamError) throw writeStreamError;
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      sizeBytes += value.byteLength;
      if (sizeBytes > maxBytes) {
        const limitErr: any = new Error(`حجم ملف النسخة يتجاوز الحد الأقصى المسموح (${maxBytes} bytes)`);
        limitErr.code = 'PAYLOAD_TOO_LARGE';
        throw limitErr;
      }

      const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      if (magicLen < LABBAK_MAGIC.length) {
        const take = Math.min(buf.length, LABBAK_MAGIC.length - magicLen);
        magicChunks.push(Buffer.from(buf.subarray(0, take)));
        magicLen += take;
      }

      if (!out.write(buf)) {
        await once(out, 'drain');
      }
      if (writeStreamError) throw writeStreamError;
    }

    await new Promise<void>((resolve, reject) => {
      if (writeStreamError) return reject(writeStreamError);
      out.once('error', reject);
      out.end(() => resolve());
    });

    const headerMagic = magicChunks.length > 0 ? Buffer.concat(magicChunks) : Buffer.alloc(0);
    return { tempFilePath, cleanupDir, sizeBytes, headerMagic };
  } catch (err) {
    try {
      await reader.cancel().catch(() => {});
    } catch {}
    try {
      const closedPromise = out.closed
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            out.once('close', () => resolve());
          });
      out.destroy();
      await closedPromise;
    } catch {}
    try {
      fs.rmSync(cleanupDir, { recursive: true, force: true });
    } catch {}
    throw err;
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }
}

export async function sealSqliteToLabbakFile(
  sqliteDbPath: string,
  destLabbakPath: string,
  meta: {
    quickCheck: string;
    counts: BackupCoreCounts;
    schemaVersion: number;
  },
  options: {
    encrypt?: boolean;
    password?: string;
    compress?: boolean;
  } = {}
): Promise<{ encrypted: boolean; sha256Plain: string; sizeBytes: number; compression: 'gzip' | 'none' }> {
  const password = options.password?.trim() || undefined;
  // Batch 4 (AUD-13): Default AES-256-GCM encryption ON unless explicitly disabled (`encrypt: false` without password)
  const encrypt = options.encrypt !== false || Boolean(password);
  const useGzip = options.compress !== false;

  const kdf: LabbakHeaderMeta['kdf'] = encrypt
    ? password
      ? 'scrypt-passphrase'
      : 'hkdf-backup-secret'
    : undefined;
  const salt = encrypt ? crypto.randomBytes(16) : undefined;
  const iv = encrypt ? crypto.randomBytes(12) : undefined;

  // Legacy uncompressed mode (only when options.compress === false) writes sha256Plain in header.
  // Default gzip mode computes SHA-256 + gzip + AES-256-GCM in a SINGLE pass over sqliteDbPath
  // and appends the authenticated 32-byte SHA-256 digest trailer at stream end.
  let sha256Plain = useGzip ? '' : await computeFileSha256(sqliteDbPath);

  const headerMeta: LabbakHeaderMeta = {
    version: LABBAK_FORMAT_VERSION,
    format: 'sqlite-vacuum',
    ...(useGzip
      ? {
          compression: 'gzip' as const,
          digestLocation: 'trailer-sha256' as const,
        }
      : {
          sha256Plain,
        }),
    encrypted: encrypt,
    ...(encrypt
      ? {
          algorithm: 'aes-256-gcm' as const,
          kdf,
          saltHex: salt!.toString('hex'),
          ivHex: iv!.toString('hex'),
        }
      : {}),
    createdAt: new Date().toISOString(),
    schemaVersion: meta.schemaVersion,
    quickCheck: meta.quickCheck,
    counts: meta.counts,
  };

  const headerBytes = Buffer.from(JSON.stringify(headerMeta), 'utf8');
  const flags = (encrypt ? LABBAK_FLAG_ENCRYPTED : 0) | (useGzip ? LABBAK_FLAG_GZIP : 0);
  const prefix = Buffer.alloc(14);
  LABBAK_MAGIC.copy(prefix, 0);
  prefix.writeUInt8(LABBAK_FORMAT_VERSION, 8);
  prefix.writeUInt8(flags, 9);
  prefix.writeUInt32BE(headerBytes.length, 10);

  const destDir = path.dirname(destLabbakPath);
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }
  const tmpDest = `${destLabbakPath}.${process.pid}.${Date.now()}.tmp`;

  try {
    let cipher: crypto.CipherGCM | null = null;
    if (encrypt) {
      const key = deriveEncryptionKey(kdf!, salt!, password);
      cipher = crypto.createCipheriv('aes-256-gcm', key, iv!);
      cipher.setAAD(headerBytes);
    }

    const out = fs.createWriteStream(tmpDest, { flags: 'w' });
    out.write(prefix);
    out.write(headerBytes);

    const inp = fs.createReadStream(sqliteDbPath, { highWaterMark: 64 * 1024 });

    if (useGzip) {
      const plainHash = crypto.createHash('sha256');
      const hashTap = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          plainHash.update(chunk);
          callback(null, chunk);
        },
      });
      const gzip = zlib.createGzip({ level: 6 });

      const sealTrailerAndCipher = new Transform({
        transform(gzChunk: Buffer, _encoding, callback) {
          try {
            const outChunk = cipher ? cipher.update(gzChunk) : gzChunk;
            callback(null, outChunk.length > 0 ? outChunk : undefined);
          } catch (err: any) {
            callback(err);
          }
        },
        flush(callback) {
          try {
            const digestBuf = plainHash.digest();
            sha256Plain = digestBuf.toString('hex');
            if (cipher) {
              const encDigest = cipher.update(digestBuf);
              const finalChunk = cipher.final();
              const authTag = cipher.getAuthTag();
              this.push(Buffer.concat([encDigest, finalChunk, authTag]));
            } else {
              this.push(digestBuf);
            }
            callback();
          } catch (err: any) {
            callback(err);
          }
        },
      });

      await pipeline(inp, hashTap, gzip, sealTrailerAndCipher, out);
    } else {
      const cipherTransform = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          try {
            const outChunk = cipher ? cipher.update(chunk) : chunk;
            callback(null, outChunk.length > 0 ? outChunk : undefined);
          } catch (err: any) {
            callback(err);
          }
        },
        flush(callback) {
          try {
            if (cipher) {
              const finalChunk = cipher.final();
              const authTag = cipher.getAuthTag();
              this.push(Buffer.concat([finalChunk, authTag]));
            }
            callback();
          } catch (err: any) {
            callback(err);
          }
        },
      });

      await pipeline(inp, cipherTransform, out);
    }

    // Batch 4 (AUD-55 / AUD-16): Fsync temp file before atomic rename without pre-unlinking destination
    let tmpFd: number | null = null;
    try {
      tmpFd = fs.openSync(tmpDest, 'r+');
      fs.fsyncSync(tmpFd);
    } catch {
      // Best-effort fsync on platforms restricting r+ sync
    } finally {
      if (tmpFd !== null) {
        try {
          fs.closeSync(tmpFd);
        } catch {}
      }
    }
    fs.renameSync(tmpDest, destLabbakPath);
    const stat = fs.statSync(destLabbakPath);
    return {
      encrypted: encrypt,
      sha256Plain,
      sizeBytes: stat.size,
      compression: useGzip ? 'gzip' : 'none',
    };
  } catch (err) {
    try {
      if (fs.existsSync(tmpDest)) fs.unlinkSync(tmpDest);
    } catch {}
    throw err;
  }
}

export async function extractLabbakToTempDb(
  labbakPath: string,
  destTempDbPath: string,
  password?: string
): Promise<{
  header: LabbakHeaderMeta;
  encrypted: boolean;
  compressed: boolean;
  integrity: {
    quickCheck: string;
    counts: BackupCoreCounts;
    schemaVersion: number;
    hasCoreTables: boolean;
  };
}> {
  const parsed = readLabbakHeader(labbakPath);
  if (!parsed) {
    throw new Error('صيغة ملف .labbak غير صالحة أو تالفة (ترويسة مفقودة)');
  }

  const { encrypted, compressed, header, headerBytes, dataOffset, fileSize } = parsed;
  const hasTrailerDigest = header.digestLocation === 'trailer-sha256' && !header.sha256Plain;
  if (header.format !== 'sqlite-vacuum' || (!header.sha256Plain && !hasTrailerDigest)) {
    throw new Error('بيانات تعريف النسخة (.labbak) غير مكتملة أو تالفة');
  }

  let payloadEnd = fileSize;
  let expectedSha256Hex = header.sha256Plain || '';

  let decipher: crypto.DecipherGCM | null = null;
  if (encrypted) {
    payloadEnd = fileSize - 16;
    if (payloadEnd <= dataOffset || (hasTrailerDigest && payloadEnd - dataOffset <= 32)) {
      throw new Error('حجم ملف النسخة (.labbak) غير صالح أو مقطوع');
    }
    if (!header.saltHex || !header.ivHex || !header.kdf) {
      throw new Error('ترويسة التشفير في ملف .labbak ناقصة أو تالفة');
    }
    const salt = Buffer.from(header.saltHex, 'hex');
    const iv = Buffer.from(header.ivHex, 'hex');
    if (salt.length !== 16 || iv.length !== 12) {
      throw new Error('معاملات التشفير في ملف .labbak غير صالحة');
    }
    const authTag = Buffer.alloc(16);
    const fd = fs.openSync(labbakPath, 'r');
    try {
      fs.readSync(fd, authTag, 0, 16, fileSize - 16);
    } finally {
      fs.closeSync(fd);
    }
    const key = deriveEncryptionKey(header.kdf, salt, password);
    decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(headerBytes);
    decipher.setAuthTag(authTag);
  } else if (hasTrailerDigest) {
    payloadEnd = fileSize - 32;
    if (payloadEnd <= dataOffset) {
      throw new Error('حجم ملف النسخة (.labbak) غير صالح أو مقطوع');
    }
    const trailerBuf = Buffer.alloc(32);
    const fd = fs.openSync(labbakPath, 'r');
    try {
      fs.readSync(fd, trailerBuf, 0, 32, fileSize - 32);
    } finally {
      fs.closeSync(fd);
    }
    expectedSha256Hex = trailerBuf.toString('hex');
  } else if (payloadEnd <= dataOffset) {
    throw new Error('حجم ملف النسخة (.labbak) غير صالح أو مقطوع');
  }

  const hash = crypto.createHash('sha256');
  try {
    const inp = fs.createReadStream(labbakPath, {
      start: dataOffset,
      end: payloadEnd - 1,
      highWaterMark: 64 * 1024,
    });
    const out = fs.createWriteStream(destTempDbPath, { flags: 'w' });

    const stages: Array<NodeJS.ReadableStream | NodeJS.ReadWriteStream | NodeJS.WritableStream> = [inp];

    if (decipher) {
      stages.push(
        new Transform({
          transform(chunk: Buffer, _enc, callback) {
            try {
              const plain = decipher!.update(chunk);
              callback(null, plain.length > 0 ? plain : undefined);
            } catch (err: any) {
              callback(err);
            }
          },
          flush(callback) {
            try {
              const finalChunk = decipher!.final();
              callback(null, finalChunk.length > 0 ? finalChunk : undefined);
            } catch {
              callback(
                new Error('فشل التحقق من تشفير النسخة الاحتياطية: كلمة المرور خاطئة أو تم التلاعب بالملف')
              );
            }
          },
        })
      );

      if (hasTrailerDigest) {
        let tail: Buffer = Buffer.alloc(0);
        stages.push(
          new Transform({
            transform(chunk: Buffer, _enc, callback) {
              const combined = tail.length > 0 ? Buffer.concat([tail, chunk]) : chunk;
              if (combined.length <= 32) {
                tail = combined;
                callback();
              } else {
                const emitLen = combined.length - 32;
                tail = Buffer.from(combined.subarray(emitLen));
                callback(null, combined.subarray(0, emitLen));
              }
            },
            flush(callback) {
              if (tail.length !== 32) {
                callback(new Error('ملف النسخة الاحتياطية (.labbak) مقطوع أو تالف'));
                return;
              }
              expectedSha256Hex = tail.toString('hex');
              callback();
            },
          })
        );
      }
    }

    if (compressed) {
      stages.push(zlib.createGunzip());
    }

    stages.push(
      new Transform({
        transform(plainSqliteChunk: Buffer, _enc, callback) {
          hash.update(plainSqliteChunk);
          callback(null, plainSqliteChunk);
        },
      })
    );
    stages.push(out);

    try {
      await (pipeline as (...streams: any[]) => Promise<void>)(...stages);
    } catch (pipeErr: any) {
      // With encrypted+gzip streams, a wrong key or corrupted ciphertext causes gunzip
      // to reject invalid gzip header bytes before decipher.final() runs; normalize to auth error.
      if (encrypted) {
        throw new Error(
          'فشل التحقق من تشفير النسخة الاحتياطية: كلمة المرور خاطئة أو تم التلاعب بالملف'
        );
      }
      throw pipeErr;
    }

    const actualSha = hash.digest('hex');
    if (!expectedSha256Hex || actualSha !== expectedSha256Hex) {
      throw new Error('فشل التحقق من البصمة الرقمية (SHA-256) لملف النسخة الاحتياطية: تم التلاعب بالملف أو تلفه');
    }

    const integrity = await verifySqliteFileIntegrity(destTempDbPath);
    if (!integrity.hasCoreTables) {
      throw new Error('ملف النسخة الاحتياطية لا يحتوي على جداول المختبر الأساسية');
    }
    return { header, encrypted, compressed, integrity };
  } catch (err) {
    cleanupTempSqliteSidecars(destTempDbPath);
    throw err;
  }
}

export const unsealLabbakFile = extractLabbakToTempDb;

function toDedicatedVacuumSqliteUrl(filePath: string): string {
  const normalized = path.resolve(filePath).replace(/\\/g, '/');
  // Batch 4 (AUD-10): 10-minute socket timeout for multi-year VACUUM INTO operations
  return `file:${normalized}?connection_limit=1&socket_timeout=600000&busy_timeout=15000`;
}

async function createVerifiedVacuumTemp(
  client: PrismaClient,
  prefix = 'labryo-vac-'
): Promise<{
  tempDbPath: string;
  quickCheck: string;
  counts: BackupCoreCounts;
  sourceCounts: BackupCoreCounts;
  schemaVersion: number;
}> {
  // Open a dedicated short-lived PrismaClient so `VACUUM INTO` runs on its own WAL read snapshot
  // connection and NEVER blocks the singleton `prisma` (?connection_limit=1) API pool!
  const liveDbPath = await getLiveSqliteDbPath(client);

  // Batch 4 (AUD-10 / AUD-18): Stage VACUUM INTO inside backupDir/.tmp-vacuum after verifying disk space
  const vacuumBaseDir = path.join(resolveBackupDir(), '.tmp-vacuum');
  assertSufficientSpaceForBackup(vacuumBaseDir, liveDbPath);
  fs.mkdirSync(vacuumBaseDir, { recursive: true });
  const workDir = fs.mkdtempSync(path.join(vacuumBaseDir, prefix));
  const tempDbPath = path.join(workDir, 'snapshot.db');
  let dedicatedClient: PrismaClient | null = null;

  try {
    let runner: PrismaClient = client;
    if (liveDbPath && fs.existsSync(liveDbPath)) {
      dedicatedClient = new PrismaClient({
        datasources: { db: { url: toDedicatedVacuumSqliteUrl(liveDbPath) } },
        log: ['error'],
      });
      await dedicatedClient.$connect();
      await dedicatedClient.$queryRawUnsafe('PRAGMA busy_timeout = 15000;');
      runner = dedicatedClient;
    }

    const sourceBefore = await withSqliteRetry(
      () => queryBackupCoreCounts(runner),
      'backup-counts-before'
    );

    const escaped = escapeSqliteString(tempDbPath.replace(/\\/g, '/'));
    await withSqliteRetry(
      () => runner.$executeRawUnsafe(`VACUUM INTO '${escaped}';`),
      'backup-vacuum-into'
    );

    const sourceAfter = await withSqliteRetry(
      () => queryBackupCoreCounts(runner),
      'backup-counts-after'
    );

    const verified = await verifySqliteFileIntegrity(tempDbPath, { afterVacuumInto: true });
    if (!verified.hasCoreTables) {
      throw new Error('النسخة الناتجة عن VACUUM INTO تفتقد الجداول الأساسية');
    }

    for (const table of ['Patient', 'Sample', 'FinancialTransaction'] as const) {
      const minBound = Math.min(sourceBefore[table], sourceAfter[table]);
      const maxBound = Math.max(sourceBefore[table], sourceAfter[table]);
      const actual = verified.counts[table];
      if (actual < minBound || actual > maxBound) {
        throw new Error(
          `عدم تطابق عدد السجلات في ${table} بعد VACUUM INTO (النسخة=${actual}, الحي=[${minBound}..${maxBound}])`
        );
      }
    }

    return {
      tempDbPath,
      quickCheck: verified.quickCheck,
      counts: verified.counts,
      sourceCounts: sourceAfter,
      schemaVersion: verified.schemaVersion || SCALE_SCHEMA_VERSION,
    };
  } catch (err) {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {}
    throw err;
  } finally {
    if (dedicatedClient) {
      try {
        await dedicatedClient.$disconnect();
      } catch {}
    }
  }
}

function allocateMonotonicBackupSeq(backupDir: string): number {
  const seqPath = path.join(backupDir, '.backup_seq');
  let prev = 0;
  try {
    if (fs.existsSync(seqPath)) {
      const parsed = Number.parseInt(fs.readFileSync(seqPath, 'utf8').trim(), 10);
      if (Number.isFinite(parsed) && parsed > 0) prev = parsed;
    }
  } catch {}
  const next = prev + 1;
  try {
    writeFileAtomicDurable(seqPath, String(next), 'utf8');
  } catch {}
  return next;
}

function extractBackupSeqFromFileName(fileName: string): number | null {
  const m = /_s(\d{4,12})(?:_|\.)/i.exec(fileName);
  if (!m) return null;
  const n = Number.parseInt(m[1], 10);
  return Number.isFinite(n) ? n : null;
}

export function getActiveMaxTotalBackupBytes(override?: number): number {
  if (override !== undefined && Number.isFinite(override) && override > 0) {
    return Math.trunc(override);
  }
  const envVal = Number(process.env.LABRYO_MAX_TOTAL_BACKUP_BYTES);
  if (Number.isFinite(envVal) && envVal > 0) {
    return Math.trunc(envVal);
  }
  return DEFAULT_MAX_TOTAL_BACKUP_BYTES;
}

export function pruneBackupSnapshotsUnified(
  maxKeep?: number,
  options?: { protectedFileName?: string; maxTotalBytes?: number }
): number {
  const keepLimit = getActiveBackupMaxKeep(maxKeep);
  const maxTotalBytes = getActiveMaxTotalBackupBytes(options?.maxTotalBytes);
  const protectedName = options?.protectedFileName ? path.basename(options.protectedFileName) : null;
  const backupDir = resolveBackupDir();
  if (!fs.existsSync(backupDir)) return 0;

  let removed = 0;
  try {
    const entries = fs.readdirSync(backupDir);
    const now = Date.now();

    // Clean stale .tmp artifacts older than 1 hour
    for (const f of entries) {
      if (f.toLowerCase().endsWith('.tmp')) {
        const full = path.join(backupDir, f);
        try {
          const st = fs.statSync(full);
          if (now - st.mtimeMs > 60 * 60 * 1000) {
            fs.unlinkSync(full);
          }
        } catch {}
      }
    }

    // Clean stale .tmp-vacuum directories older than 1 hour
    const tmpVacDir = path.join(backupDir, '.tmp-vacuum');
    if (fs.existsSync(tmpVacDir)) {
      try {
        for (const sub of fs.readdirSync(tmpVacDir)) {
          const fullSub = path.join(tmpVacDir, sub);
          try {
            const st = fs.statSync(fullSub);
            if (now - st.mtimeMs > 60 * 60 * 1000) {
              fs.rmSync(fullSub, { recursive: true, force: true });
            }
          } catch {}
        }
      } catch {}
    }

    // Prune safety_restore_* artifacts keeping at most MAX_SAFETY_RESTORE_KEEP (2) newest (AUD-109)
    const safetyArtifacts = entries
      .filter((f) => f.toLowerCase().startsWith('safety_restore_'))
      .map((f) => {
        const fullPath = path.join(backupDir, f);
        try {
          const st = fs.statSync(fullPath);
          return { name: f, path: fullPath, time: st.mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((x): x is { name: string; path: string; time: number } => x !== null)
      .sort((a, b) => b.time - a.time);
    for (const oldSafety of safetyArtifacts.slice(MAX_SAFETY_RESTORE_KEEP)) {
      try {
        fs.rmSync(oldSafety.path, { recursive: true, force: true });
        removed += 1;
      } catch {}
    }

    const snapshots = entries
      .filter((f) => {
        const lower = f.toLowerCase();
        if (lower.startsWith('pre_update_') || lower.startsWith('safety_restore_')) {
          return false;
        }
        return lower.endsWith('.labbak') || lower.endsWith('.json');
      })
      .map((f) => {
        const fullPath = path.join(backupDir, f);
        try {
          const stat = fs.statSync(fullPath);
          return {
            name: f,
            path: fullPath,
            time: stat.mtimeMs,
            size: stat.size,
            seq: extractBackupSeqFromFileName(f),
            isProtected: Boolean(protectedName && f === protectedName),
          };
        } catch {
          return null;
        }
      })
      .filter(
        (
          x
        ): x is {
          name: string;
          path: string;
          time: number;
          size: number;
          seq: number | null;
          isProtected: boolean;
        } => x !== null
      )
      .sort((a, b) => {
        // Protected freshly-created snapshot ALWAYS ranks #1 even if CMOS clock rolled back (AUD-109)
        if (a.isProtected !== b.isProtected) return a.isProtected ? -1 : 1;
        // Prefer monotonic sequence number when both snapshots have one (clock-rollback immune)
        if (a.seq !== null && b.seq !== null && a.seq !== b.seq) {
          return b.seq - a.seq;
        }
        return b.time - a.time;
      });

    // 1. Count-based pruning (`keepLimit`)
    const kept: typeof snapshots = [];
    for (let i = 0; i < snapshots.length; i += 1) {
      const item = snapshots[i];
      if (i < keepLimit || item.isProtected) {
        kept.push(item);
      } else {
        try {
          fs.unlinkSync(item.path);
          removed += 1;
        } catch {}
      }
    }

    // 2. Total-size-cap pruning (`MAX_TOTAL_BACKUP_BYTES`), preserving at least MIN_PROTECTED_LABBAK_COUNT (3)
    // Scale total cap dynamically for multi-GB DBs when no explicit override/env cap was supplied.
    const hasExplicitCap =
      (options?.maxTotalBytes !== undefined && Number.isFinite(options.maxTotalBytes)) ||
      Number.isFinite(Number(process.env.LABRYO_MAX_TOTAL_BACKUP_BYTES));
    const newestSize = snapshots[0]?.size || 0;
    const effectiveMaxTotalBytes = hasExplicitCap
      ? maxTotalBytes
      : Math.max(maxTotalBytes, newestSize * (MIN_PROTECTED_LABBAK_COUNT + 1));
    const minKeepCount = Math.min(keepLimit, MIN_PROTECTED_LABBAK_COUNT);
    let totalBytes = kept.reduce((acc, s) => acc + s.size, 0);
    while (kept.length > minKeepCount && totalBytes > effectiveMaxTotalBytes) {
      const oldest = kept[kept.length - 1];
      if (oldest.isProtected) break;
      kept.pop();
      try {
        fs.unlinkSync(oldest.path);
        totalBytes -= oldest.size;
        removed += 1;
      } catch {}
    }
  } catch {
    return removed;
  }
  return removed;
}

export function listBackupSnapshotsUnified(): BackupSnapshotInfo[] {
  const backupDir = resolveBackupDir();
  if (!fs.existsSync(backupDir)) {
    return [];
  }

  return fs
    .readdirSync(backupDir)
    .filter((f) => {
      const lower = f.toLowerCase();
      if (lower.startsWith('pre_update_') || lower.startsWith('safety_restore_')) {
        return false;
      }
      return lower.endsWith('.labbak') || lower.endsWith('.json');
    })
    .map((f): BackupSnapshotInfo | null => {
      const fullPath = path.join(backupDir, f);
      try {
        const stat = fs.statSync(fullPath);
        if (f.toLowerCase().endsWith('.labbak')) {
          const parsed = readLabbakHeader(fullPath);
          return {
            fileName: f,
            sizeBytes: stat.size,
            createdAt: stat.mtime.toISOString(),
            format: 'labbak',
            encrypted: Boolean(parsed?.encrypted),
            compression: parsed?.compressed ? 'gzip' : 'none',
            quickCheck: parsed?.header?.quickCheck,
            counts: parsed?.header?.counts,
          };
        }
        return {
          fileName: f,
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString(),
          format: 'json',
          encrypted: false,
        };
      } catch {
        return null;
      }
    })
    .filter((item): item is BackupSnapshotInfo => item !== null)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

/**
 * Creates a verified atomic SQLite backup (.labbak via VACUUM INTO + quick_check + count match).
 */
export async function createBackupSnapshotUnified(
  options: CreateBackupOptions = {}
): Promise<CreateBackupResult> {
  if (!isSqlitePrimaryEnabled()) {
    throw new Error('النسخ الاحتياطي الذري متاح على قواعد بيانات SQLite فقط');
  }

  return runWithVacuumMutex(async () => {
    const client = await ensureDbReady();
    const backupDir = resolveBackupDir();
    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true });
    }

    const vacuum = await createVerifiedVacuumTemp(client);
    const workDir = path.dirname(vacuum.tempDbPath);

    try {
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      const seq = allocateMonotonicBackupSeq(backupDir);
      const seqTag = `_s${String(seq).padStart(6, '0')}`;
      const cleanLabel = options.label
        ? `_${String(options.label).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)}`
        : '_manual';
      const prefix =
        options.trigger === 'shift_close'
          ? 'shift_backup'
          : options.trigger === 'auto_daily'
            ? 'auto_daily'
            : 'backup';
      const fileName = `${prefix}_${ts}${seqTag}${cleanLabel}.labbak`;
      const destPath = path.join(backupDir, fileName);

      const sealed = await sealSqliteToLabbakFile(
        vacuum.tempDbPath,
        destPath,
        {
          quickCheck: vacuum.quickCheck,
          counts: vacuum.counts,
          schemaVersion: vacuum.schemaVersion,
        },
        {
          encrypt: options.encrypt,
          password: options.password,
          compress: options.compress,
        }
      );

      const prunedCount = pruneBackupSnapshotsUnified(options.maxKeep, {
        protectedFileName: fileName,
      });
      const stat = fs.statSync(destPath);

      // Batch 4 (AUD-43): Best-effort secondary backup directory mirror (e.g. D:\LabBackups or USB)
      let secondaryMirror: CreateBackupResult['secondaryMirror'];
      let secondaryDir =
        (typeof options.secondaryBackupDir === 'string' && options.secondaryBackupDir.trim()) ||
        (process.env.LABRYO_SECONDARY_BACKUP_DIR && process.env.LABRYO_SECONDARY_BACKUP_DIR.trim()) ||
        '';
      if (!secondaryDir) {
        try {
          const settingsRow = await client.settings.findUnique({ where: { id: 'singleton' } });
          const hydrated = hydrateSettingsFromRow(settingsRow);
          if (typeof hydrated?.secondaryBackupDir === 'string' && hydrated.secondaryBackupDir.trim()) {
            secondaryDir = hydrated.secondaryBackupDir.trim();
          }
        } catch {}
      }
      if (secondaryDir) {
        const resolvedSecondary = path.resolve(secondaryDir);
        try {
          const secDest = await mirrorBackupFile(destPath, resolvedSecondary);
          secondaryMirror = { attempted: true, copied: true, destPath: secDest };
        } catch (mirrorErr: any) {
          secondaryMirror = {
            attempted: true,
            copied: false,
            warning: `تعذر نسخ النسخة الاحتياطية إلى الوجهة الثانوية (${resolvedSecondary}): ${mirrorErr?.message || mirrorErr}`,
          };
          console.warn('[Backup] Secondary mirror warning:', secondaryMirror.warning);
        }
      }

      await recordAuditLogSql({
        action: 'CREATE',
        entity: 'BACKUP',
        entityId: fileName,
        details: {
          trigger: options.trigger || 'manual',
          encrypted: sealed.encrypted,
          compression: sealed.compression,
          quickCheck: vacuum.quickCheck,
          counts: vacuum.counts,
          sizeBytes: stat.size,
          ...(secondaryMirror ? { secondaryMirrorCopied: secondaryMirror.copied } : {}),
        },
      });

      return {
        success: true,
        fileName,
        filePath: destPath,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
        format: 'labbak',
        encrypted: sealed.encrypted,
        compression: sealed.compression,
        quickCheck: vacuum.quickCheck,
        counts: vacuum.counts,
        sourceCounts: vacuum.sourceCounts,
        prunedCount,
        ...(secondaryMirror ? { secondaryMirror } : {}),
      };
    } finally {
      try {
        fs.rmSync(workDir, { recursive: true, force: true });
      } catch {}
    }
  });
}

/**
 * Exports a verified atomic `.labbak` file (gzip-compressed, optionally AES-256-GCM encrypted)
 * to a temporary path for streaming HTTP download without leaving duplicate clutter inside `backups/`.
 */
export async function exportLabbakToTempFile(options: {
  encrypt?: boolean;
  password?: string;
  compress?: boolean;
} = {}): Promise<{
  tempFilePath: string;
  cleanupDir: string;
  fileName: string;
  sizeBytes: number;
  encrypted: boolean;
  compression: 'gzip' | 'none';
  quickCheck: string;
  counts: BackupCoreCounts;
}> {
  if (!isSqlitePrimaryEnabled()) {
    throw new Error('تصدير .labbak الذري متاح على قواعد بيانات SQLite 64-bit فقط');
  }

  return runWithVacuumMutex(async () => {
    const client = await ensureDbReady();
    const settingsRow = await withSqliteRetry(
      () => client.settings.findUnique({ where: { id: 'singleton' } }),
      'backup-export-settings'
    );
    const settings = hydrateSettingsFromRow(settingsRow);
    const labNameClean = (settings?.labName || 'Labryo')
      .replace(/[^a-zA-Z0-9\u0600-\u06FF_-]/g, '_')
      .substring(0, 30);
    const dateStr = new Date().toISOString().split('T')[0];
    const fileName = `Labryo_Backup_${labNameClean || 'Labryo'}_${dateStr}.labbak`;

    const vacuum = await createVerifiedVacuumTemp(client, 'labryo-export-');
    const workDir = path.dirname(vacuum.tempDbPath);
    const outPath = path.join(workDir, fileName);

    try {
      const sealed = await sealSqliteToLabbakFile(
        vacuum.tempDbPath,
        outPath,
        {
          quickCheck: vacuum.quickCheck,
          counts: vacuum.counts,
          schemaVersion: vacuum.schemaVersion,
        },
        {
          encrypt: options.encrypt,
          password: options.password,
          compress: options.compress,
        }
      );

      return {
        tempFilePath: outPath,
        cleanupDir: workDir,
        fileName,
        sizeBytes: sealed.sizeBytes,
        encrypted: sealed.encrypted,
        compression: sealed.compression,
        quickCheck: vacuum.quickCheck,
        counts: vacuum.counts,
      };
    } catch (err) {
      try {
        fs.rmSync(workDir, { recursive: true, force: true });
      } catch {}
      throw err;
    } finally {
      cleanupTempSqliteSidecars(vacuum.tempDbPath);
    }
  });
}

/**
 * Exports full JSON snapshot from SQLite on 64-bit runtime.
 */
export async function exportFullStoreJsonFromSqlite(): Promise<{
  store: Record<string, any>;
  labName: string;
}> {
  if (!isSqlitePrimaryEnabled()) {
    throw new Error('تصدير النسخة الاحتياطية يتطلب تفعيل قاعدة بيانات SQLite');
  }

  const client = await ensureDbReady();
  const [
    settingsRow,
    license,
    patients,
    samples,
    doctors,
    tests,
    panels,
    specialties,
    testGroups,
    devices,
    incomingResults,
    deviceRawLogs,
    debtors,
    financialTransactions,
    shifts,
    inventoryItems,
    expenses,
    staff,
    userCategoryEditedIds,
    userRangeEditedIds,
    userDeletedIds,
  ] = await withSqliteRetry(
    () =>
      Promise.all([
        client.settings.findUnique({ where: { id: 'singleton' } }),
        readLicenseFromKvWithClient(client),
        client.patient.findMany({ orderBy: { createdAt: 'desc' } }),
        client.sample.findMany({
          include: { tests: true },
          orderBy: [{ createdAt: 'desc' }, { sampleNumber: 'desc' }],
        }),
        client.referringDoctor.findMany(),
        client.testCatalog.findMany({ include: { referenceRanges: true } }),
        client.testPanel.findMany(),
        client.specialty.findMany(),
        client.testGroup.findMany(),
        client.labDevice.findMany({ include: { mappings: true } }),
        client.incomingResult.findMany({ take: 2000, orderBy: { receivedAt: 'desc' } }),
        client.deviceRawLog.findMany({ take: 2000, orderBy: { createdAt: 'desc' } }),
        client.debtor.findMany({ include: { transactions: true } }),
        client.financialTransaction.findMany({ orderBy: { createdAt: 'desc' } }),
        client.cashDrawerShift.findMany({ orderBy: { openedAt: 'desc' } }),
        client.inventoryItem.findMany(),
        client.expense.findMany({ orderBy: { date: 'desc' } }),
        client.staff.findMany(),
        getUserCategoryEditedIds(client),
        getUserRangeEditedIds(client),
        getUserDeletedIds(client),
      ]),
    'backup-export-json'
  );

  const settings = hydrateSettingsFromRow(settingsRow);
  const store = {
    patients,
    samples,
    doctors,
    tests,
    panels,
    specialties,
    testGroups,
    settings,
    license,
    catalogLocks: {
      userCategoryEditedIds: Array.from(userCategoryEditedIds),
      userRangeEditedIds: Array.from(userRangeEditedIds),
      userDeletedIds: Array.from(userDeletedIds),
    },
    devices,
    incomingResults,
    deviceRawLogs,
    debtors,
    debtTransactions: debtors.flatMap((d) => d.transactions || []),
    financialTransactions,
    shifts,
    inventoryItems,
    expenses,
    // Batch 4 (AUD-15): NEVER expose staff passwordHash in legacy JSON exports
    staff: staff.map(({ passwordHash: _redacted, ...safeStaff }) => safeStaff),
    exportedAt: new Date().toISOString(),
  };

  return {
    store,
    labName: settings.labName || 'Labryo',
  };
}

// Foreign-key safe restore ordering for live ATTACH DATABASE swap
const RESTORE_DELETE_ORDER = [
  'TestReagentRecipe',
  'InventoryTransaction',
  'InventoryLot',
  'InventoryItem',
  'FinancialTransaction',
  'DebtRecord',
  'Debtor',
  'SampleHistogram',
  'SampleAmendment',
  'SampleTube',
  'SampleTest',
  'Sample',
  'PatientArchiveIndex',
  'Patient',
  'ReferringDoctor',
  'IncomingResult',
  'DeviceRawLog',
  'DeviceTestMapping',
  'LabDevice',
  'TestPanelItem',
  'ReferenceRange',
  'TestCatalog',
  'TestGroup',
  'Specialty',
  'TestPanel',
  'CashDrawerShift',
  'Expense',
  'OutboxJob',
  'TotalTestUsageSummary',
  'DailyTestUsageSummary',
  'DailyFinancialSummary',
  'ResultArchive',
  'AuditLog',
  'Session',
  'Staff',
  'Settings',
  'License',
  'SystemKV',
] as const;

const RESTORE_INSERT_ORDER = [
  'SystemKV',
  'License',
  'Settings',
  'Staff',
  'Session',
  'AuditLog',
  'ResultArchive',
  'DailyFinancialSummary',
  'DailyTestUsageSummary',
  'TotalTestUsageSummary',
  'OutboxJob',
  'Expense',
  'CashDrawerShift',
  'Specialty',
  'TestGroup',
  'TestCatalog',
  'ReferenceRange',
  'TestPanel',
  'TestPanelItem',
  'ReferringDoctor',
  'Patient',
  'PatientArchiveIndex',
  'Sample',
  'SampleTest',
  'SampleTube',
  'SampleAmendment',
  'SampleHistogram',
  'LabDevice',
  'DeviceTestMapping',
  'IncomingResult',
  'DeviceRawLog',
  'Debtor',
  'DebtRecord',
  'FinancialTransaction',
  'InventoryItem',
  'InventoryLot',
  'InventoryTransaction',
  'TestReagentRecipe',
] as const;

async function getColumnNamesForSchemaTable(
  client: Pick<PrismaClient, '$queryRawUnsafe'>,
  schema: 'main' | 'restore_src',
  table: string
): Promise<string[]> {
  const rows = await client.$queryRawUnsafe<Array<{ name: string }>>(
    `PRAGMA ${schema}.table_info("${table}");`
  );
  return Array.isArray(rows) ? rows.map((r) => String(r.name)) : [];
}

async function restoreSqliteDbFileIntoLiveDb(
  client: PrismaClient,
  verifiedTempDbPath: string
): Promise<BackupCoreCounts> {
  // Verify incoming counts vs live DB before replacing data (blank-wipe protection)
  const liveCounts = await queryBackupCoreCounts(client);
  const incomingInfo = await verifySqliteFileIntegrity(verifiedTempDbPath);
  if (
    (liveCounts.Sample > 5 || liveCounts.Patient > 5) &&
    incomingInfo.counts.Sample === 0 &&
    incomingInfo.counts.Patient === 0
  ) {
    throw new Error('تم رفض الاسترجاع: محاولة تفريغ قاعدة بيانات المختبر بملف فارغ غير مصرح بها');
  }

  const escaped = escapeSqliteString(path.resolve(verifiedTempDbPath).replace(/\\/g, '/'));
  let attached = false;

  try {
    await withSqliteRetry(
      () => client.$executeRawUnsafe(`ATTACH DATABASE '${escaped}' AS restore_src;`),
      'restore-attach-src'
    );
    attached = true;

    const mainTablesRaw = await client.$queryRawUnsafe<Array<{ name: string }>>(
      `SELECT name FROM main.sqlite_master WHERE type='table';`
    );
    const srcTablesRaw = await client.$queryRawUnsafe<Array<{ name: string }>>(
      `SELECT name FROM restore_src.sqlite_master WHERE type='table';`
    );
    const mainTables = new Set(mainTablesRaw.map((r) => String(r.name)));
    const srcTables = new Set(srcTablesRaw.map((r) => String(r.name)));

    const columnIntersectionMap = new Map<string, string[]>();
    for (const table of RESTORE_INSERT_ORDER) {
      if (mainTables.has(table) && srcTables.has(table)) {
        const mainCols = await getColumnNamesForSchemaTable(client, 'main', table);
        const srcCols = new Set(await getColumnNamesForSchemaTable(client, 'restore_src', table));
        const common = mainCols.filter((c) => srcCols.has(c));
        if (common.length > 0) {
          columnIntersectionMap.set(table, common);
        }
      }
    }

    await withSqliteRetry(
      () =>
        client.$transaction(
          async (tx) => {
            // Batch 4 (AUD-16): Defer FK checks until all tables finish copying, then verify with PRAGMA foreign_key_check
            await tx.$queryRawUnsafe('PRAGMA defer_foreign_keys = ON;');
            // Temporarily drop AuditLog immutability triggers inside the atomic restore
            // transaction and re-arm them immediately after restore_src rows are copied.
            if (mainTables.has('AuditLog')) {
              await dropAuditLogImmutabilityTriggers(tx);
            }
            // Batch 4 (AUD-16): Wipe ALL tables present in `mainTables` (even if absent from an older `srcTables`)
            // so restoring an older backup never leaves ghost rows in newer tables (e.g. SampleTube/InventoryLot/Session).
            for (const table of RESTORE_DELETE_ORDER) {
              if (mainTables.has(table)) {
                await tx.$executeRawUnsafe(`DELETE FROM main."${table}";`);
              }
            }
            for (const table of RESTORE_INSERT_ORDER) {
              const cols = columnIntersectionMap.get(table);
              if (!cols || cols.length === 0) continue;
              const colList = cols.map((c) => `"${c}"`).join(', ');
              await tx.$executeRawUnsafe(
                `INSERT INTO main."${table}" (${colList}) SELECT ${colList} FROM restore_src."${table}";`
              );
            }
            const fkViolations = await tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
              'PRAGMA foreign_key_check;'
            );
            if (Array.isArray(fkViolations) && fkViolations.length > 0) {
              throw new Error(
                `فشل فحص سلامة العلاقات المرجعية (foreign_key_check) بعد الاستعادة (${fkViolations.length} مخالفة)`
              );
            }
            if (mainTables.has('AuditLog')) {
              await ensureAuditLogImmutabilityTriggers(tx);
            }
          },
          { maxWait: 15000, timeout: 30 * 60 * 1000 }
        ),
      'restore-atomic-swap'
    );
  } finally {
    if (attached) {
      try {
        await client.$executeRawUnsafe('DETACH DATABASE restore_src;');
      } catch {}
    }
  }

  // Upgrade/normalize any older backup schemas cleanly and rebuild FTS5 + daily summaries
  await runScaleSchemaMigrations(client, { forceBackfill: false });
  try {
    const tables = await getTableSet(client);
    if (tables.has('patient_fts')) {
      await withSqliteRetry(
        () => client.$executeRawUnsafe('INSERT INTO "patient_fts"("patient_fts") VALUES(\'rebuild\');'),
        'restore-fts-rebuild'
      );
    }
  } catch {}
  try {
    await recomputeDailyFinancialSummaries(client);
    await recomputeDailyTestUsageSummaries(client);
  } catch {}
  try {
    await withSqliteRetry(() => client.$queryRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE);'), 'restore-wal-truncate');
  } catch {}
  (globalThis as any).__labryoPatientFtsCache?.clear?.();
  bumpEntityCountCacheEpoch();
  bumpSampleRepoCacheVersion();
  bumpFinancialCacheVersion();

  return queryBackupCoreCounts(client);
}

async function normalizeAndRebuildAfterJsonRestore(client: PrismaClient): Promise<void> {
  // Ensure normalizedName / normalizedPhone exist on all restored patients
  const patients = await client.patient.findMany({
    select: { id: true, name: true, phone: true },
  });
  for (let i = 0; i < patients.length; i += 500) {
    const slice = patients.slice(i, i + 500);
    await withSqliteRetry(
      () =>
        client.$transaction(async (tx) => {
          for (const p of slice) {
            await tx.$executeRawUnsafe(
              `UPDATE "Patient" SET "normalizedName" = ?, "normalizedPhone" = ? WHERE "id" = ?;`,
              normalizeArabic(p.name || ''),
              normalizePhone(p.phone),
              p.id
            );
          }
        }),
      'restore-json-norm-patients'
    );
  }

  try {
    const tables = await getTableSet(client);
    if (tables.has('patient_fts')) {
      await withSqliteRetry(
        () => client.$executeRawUnsafe('INSERT INTO "patient_fts"("patient_fts") VALUES(\'rebuild\');'),
        'restore-json-fts-rebuild'
      );
    }
  } catch {}

  await recomputeDailyFinancialSummaries(client);
}

async function syncAdditionalJsonCollectionsToSqlite(
  client: PrismaClient,
  parsed: Record<string, any>
): Promise<void> {
  if (parsed.license && typeof parsed.license === 'object') {
    await withSqliteRetry(
      () =>
        client.$executeRawUnsafe(
          `INSERT INTO "SystemKV" ("key", "valueJson", "updatedAt") VALUES (?, ?, ?)
           ON CONFLICT("key") DO UPDATE SET "valueJson" = excluded."valueJson", "updatedAt" = excluded."updatedAt";`,
          SYSTEM_KV_KEYS.LICENSE_META,
          JSON.stringify(parsed.license),
          Date.now()
        ),
      'restore-json-license'
    );
  }

  if (parsed.catalogLocks && typeof parsed.catalogLocks === 'object') {
    const locks = parsed.catalogLocks as Record<string, any>;
    const lockPairs: Array<[string, unknown]> = [
      [
        CATEGORY_OVERRIDES_KV_KEY,
        locks.userCategoryEditedIds ?? locks[CATEGORY_OVERRIDES_KV_KEY],
      ],
      [
        RANGE_OVERRIDES_KV_KEY,
        locks.userRangeEditedIds ?? locks[RANGE_OVERRIDES_KV_KEY],
      ],
      [
        DELETED_TESTS_KV_KEY,
        locks.userDeletedIds ?? locks[DELETED_TESTS_KV_KEY],
      ],
    ];
    for (const [kvKey, rawVal] of lockPairs) {
      if (!Array.isArray(rawVal)) continue;
      const cleaned = Array.from(new Set(rawVal.map((x) => String(x || '').trim()).filter(Boolean)));
      await withSqliteRetry(
        () =>
          client.$executeRawUnsafe(
            `INSERT INTO "SystemKV" ("key", "valueJson", "updatedAt") VALUES (?, ?, ?)
             ON CONFLICT("key") DO UPDATE SET "valueJson" = excluded."valueJson", "updatedAt" = excluded."updatedAt";`,
            kvKey,
            JSON.stringify(cleaned),
            Date.now()
          ),
        `restore-json-lock-${kvKey}`
      ).catch(() => {});
    }
  }

  if (Array.isArray(parsed.staff)) {
    for (const s of parsed.staff) {
      if (!s?.id || !s?.username) continue;
      await client.staff
        .upsert({
          where: { id: String(s.id) },
          update: {
            name: String(s.name || s.username),
            role: String(s.role || 'TECH'),
            active: s.active !== false,
            email: s.email ?? null,
          },
          create: {
            id: String(s.id),
            name: String(s.name || s.username),
            username: String(s.username),
            passwordHash: String(s.passwordHash || ''),
            role: String(s.role || 'TECH'),
            active: s.active !== false,
            email: s.email ?? null,
          },
        })
        .catch(() => {});
    }
  }
}

// The daily snapshot includes the index, not the separate annual databases.
// Validate the incoming index before changing any live records.
async function checkRestoreArchives(dbFile: string): Promise<string | null> {
  const source = new PrismaClient({ datasources: { db: { url: toPrismaSqliteUrl(dbFile) } } });
  try {
    if (!(await getTableSet(source)).has('PatientArchiveIndex')) return null;
    const years = await source.$queryRawUnsafe<Array<{ archiveYear: number }>>(
      'SELECT DISTINCT "archiveYear" FROM "PatientArchiveIndex" ORDER BY "archiveYear"'
    );
    const directory = process.env.LABRYO_ARCHIVE_DIR?.trim() || path.join(resolveBackupDataDir(), 'archives');
    for (const row of years) {
      const year = Number(row.archiveYear);
      if (!Number.isInteger(year)) return 'سنة أرشيف غير صالحة';
      const archive = path.resolve(directory, `archive_${year}.db`);
      const manifest = archive + '.sha256.json';
      if (!fs.existsSync(archive) || !fs.existsSync(manifest)) {
        return `أرشيف سنة ${year} أو ملف التحقق مفقود. انقل ملفات الأرشيف من النسخة الخارجية ثم أعد المحاولة.`;
      }
      try {
        const metadata = JSON.parse(await fs.promises.readFile(manifest, 'utf8'));
        if (metadata.year !== year || metadata.sha256 !== await computeFileSha256(archive)) {
          return `فشل التحقق من سلامة أرشيف سنة ${year}.`;
        }
        await source.$executeRawUnsafe('ATTACH DATABASE ? AS yearly', archive);
        const missing = await source.$queryRawUnsafe(
          'SELECT 1 FROM PatientArchiveIndex i LEFT JOIN yearly.Sample s ON s.id=i.sampleId ' +
          'AND s.patientId=i.patientId AND s.sampleNumber=i.sampleNumber ' +
          'WHERE i.archiveYear=? AND s.id IS NULL LIMIT 1', year
        );
        await source.$executeRawUnsafe('DETACH DATABASE yearly');
        if (Array.isArray(missing) && missing.length) return `أرشيف سنة ${year} لا يطابق الزيارات في النسخة.`;
      } catch {
        return `تعذّر فحص أرشيف سنة ${year}. تحقق من الملفات ثم أعد المحاولة.`;
      }
    }
    return null;
  } finally {
    await source.$disconnect();
  }
}

export async function restoreBackupUnified(input: {
  kind: 'fileName' | 'labbakBuffer' | 'labbakFile' | 'jsonText';
  fileName?: string;
  filePath?: string;
  buffer?: Buffer;
  jsonText?: string;
  password?: string;
}): Promise<RestoreBackupResult> {
  try {
    let kind = input.kind;
    let resolvedFilePath: string | null = null;
    let labbakBuffer = input.buffer;
    let jsonText = input.jsonText;

    if (kind === 'fileName') {
      resolvedFilePath = resolveSafeBackupSnapshotPath(input.fileName || '');
      if (!resolvedFilePath) {
        return { success: false, message: 'ملف النسخة الاحتياطية المطلوب غير موجود' };
      }
      if (resolvedFilePath.toLowerCase().endsWith('.labbak')) {
        kind = 'labbakFile';
      } else {
        const stJson = fs.statSync(resolvedFilePath);
        if (stJson.size > MAX_JSON_BUFFER_BYTES) {
          return { success: false, message: 'ملف النسخة بصيغة JSON كبير جداً؛ استخدم صيغة .labbak' };
        }
        kind = 'jsonText';
        jsonText = fs.readFileSync(resolvedFilePath, 'utf8');
      }
    } else if (kind === 'labbakFile') {
      resolvedFilePath = input.filePath ? path.resolve(input.filePath) : null;
      if (!resolvedFilePath || !fs.existsSync(resolvedFilePath)) {
        return { success: false, message: 'ملف النسخة الاحتياطية (.labbak) غير موجود' };
      }
      const st = fs.statSync(resolvedFilePath);
      if (st.size <= 0) {
        return { success: false, message: 'ملف النسخة الاحتياطية (.labbak) فارغ' };
      }
      if (st.size > MAX_STREAMING_LABBAK_BYTES) {
        return { success: false, message: 'ملف النسخة كبير جداً (الحد 8GB)' };
      }
    }

    if (kind === 'labbakBuffer' || kind === 'labbakFile') {
      if (!isSqlitePrimaryEnabled()) {
        return {
          success: false,
          message: 'استعادة ملفات .labbak متاحة فقط على أنظمة SQLite 64-bit',
        };
      }

      const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-restore-'));
      try {
        let sourceLabbakPath = resolvedFilePath;
        if (!sourceLabbakPath) {
          if (!labbakBuffer || labbakBuffer.length === 0) {
            return { success: false, message: 'ملف النسخة الاحتياطية (.labbak) فارغ' };
          }
          if (labbakBuffer.length > MAX_BACKUP_PAYLOAD_BYTES) {
            return { success: false, message: 'ملف النسخة كبير جداً (الحد 2GB)' };
          }
          sourceLabbakPath = path.join(workDir, 'upload.labbak');
          fs.writeFileSync(sourceLabbakPath, labbakBuffer);
        }

        const tempRestoredDb = path.join(workDir, 'decrypted.db');
        const extracted = await extractLabbakToTempDb(
          sourceLabbakPath,
          tempRestoredDb,
          input.password
        );
        const archiveError = await checkRestoreArchives(tempRestoredDb);
        if (archiveError) return { success: false, message: archiveError };

        const client = await ensureDbReady();
        const liveCounts = await queryBackupCoreCounts(client);
        if (
          (liveCounts.Sample > 5 || liveCounts.Patient > 5) &&
          extracted.integrity.counts.Sample === 0 &&
          extracted.integrity.counts.Patient === 0
        ) {
          return {
            success: false,
            message:
              'تم رفض الاسترجاع: محاولة تفريغ قاعدة بيانات المختبر بملف فارغ غير مصرح بها',
          };
        }

        const safetySnap = await createBackupSnapshotUnified({
          label: 'pre_restore_safety',
          trigger: 'manual',
        });

        const counts = await runWithVacuumMutex(() =>
          restoreSqliteDbFileIntoLiveDb(client, tempRestoredDb)
        );

        await recordAuditLogSql({
          action: 'RESTORE',
          entity: 'BACKUP',
          entityId: input.fileName || 'uploaded.labbak',
          details: {
            format: 'labbak',
            encrypted: extracted.encrypted,
            compressed: extracted.compressed,
            counts,
            safetyBackupFileName: safetySnap.fileName,
          },
        });

        // Clear/refresh cached catalog & settings in legacy memory mirror without storing PHI arrays
        invalidateCatalogRepoCache();
        try {
          const sqliteSyncMod = await import('./sqliteSync');
          await sqliteSyncMod.loadStoreFromSqlite();
        } catch {}
        await captureConfigLockSnapshot(client).catch(() => {});
        try {
          broadcastEvent('SETTING', 'UPDATE', 'lab_settings');
        } catch {}

        return {
          success: true,
          format: 'labbak',
          encrypted: extracted.encrypted,
          counts,
          safetyBackupFileName: safetySnap.fileName,
          message: `تم استعادة النسخة الاحتياطية بنجاح! تم استرجاع (${counts.Patient}) مريض و(${counts.Sample}) عينة فحص.`,
        };
      } finally {
        try {
          fs.rmSync(workDir, { recursive: true, force: true });
        } catch {}
      }
    }

    // Legacy .json restore (validated structure + SQLite-aware blank-wipe guard)
    const rawJson = String(jsonText || '');
    if (!rawJson.trim()) {
      return { success: false, message: 'ملف النسخة الاحتياطية فارغ' };
    }
    if (Buffer.byteLength(rawJson, 'utf8') > MAX_BACKUP_PAYLOAD_BYTES) {
      return { success: false, message: 'ملف النسخة كبير جداً (الحد 2GB)' };
    }

    let parsed: any;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return { success: false, message: 'ملف النسخة الاحتياطية غير صالح أو ليس بصيغة JSON' };
    }

    // Support wrapped `{ format: 'labbak-ref', fileName }` or `{ format: 'labbak', dataBase64 }`
    if (parsed && typeof parsed === 'object') {
      if (parsed.format === 'labbak-ref' && typeof parsed.fileName === 'string') {
        return restoreBackupUnified({
          kind: 'fileName',
          fileName: parsed.fileName,
          password: input.password ?? parsed.password,
        });
      }
      if (
        (parsed.format === 'labbak' && typeof parsed.dataBase64 === 'string') ||
        typeof parsed.labbakBase64 === 'string'
      ) {
        const b64 = String(parsed.dataBase64 || parsed.labbakBase64);
        const buf = Buffer.from(b64, 'base64');
        return restoreBackupUnified({
          kind: 'labbakBuffer',
          buffer: buf,
          password: input.password ?? parsed.password,
        });
      }
    }

    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !Array.isArray(parsed.patients) ||
      !Array.isArray(parsed.samples) ||
      !parsed.settings ||
      typeof parsed.settings !== 'object'
    ) {
      return {
        success: false,
        message: 'ملف النسخة الاحتياطية غير صالح أو بنيته غير مطابقة للنظام',
      };
    }

    const invalidSample = parsed.samples.some(
      (s: any) => !s || typeof s !== 'object' || (!s.id && !s.sampleNumber)
    );
    const invalidPatient = parsed.patients.some(
      (p: any) => !p || typeof p !== 'object' || (!p.id && !p.name)
    );
    if (invalidSample || invalidPatient) {
      return {
        success: false,
        message: 'بيانات المرضى أو العينات في ملف النسخة الاحتياطية تالفة أو ناقصة',
      };
    }

    const sqliteSyncMod = await import('./sqliteSync');

    if (!isSqlitePrimaryEnabled()) {
      return {
        success: false,
        message: 'استرجاع النسخة الاحتياطية يتطلب تفعيل قاعدة بيانات SQLite',
      };
    }

    const client = await ensureDbReady();
    const liveCounts = await queryBackupCoreCounts(client);
    const totalLiveSamples = liveCounts.Sample;
    const totalLivePatients = liveCounts.Patient;

    if (
      (totalLiveSamples > 5 || totalLivePatients > 5) &&
      parsed.samples.length === 0 &&
      parsed.patients.length === 0
    ) {
      return {
        success: false,
        message: 'تم رفض الاسترجاع: محاولة تفريغ قاعدة بيانات المختبر بملف فارغ غير مصرح بها',
      };
    }

    const safetySnap = await createBackupSnapshotUnified({
      label: 'pre_restore_safety',
      trigger: 'manual',
    });

    const sqliteResult = await sqliteSyncMod.syncFullStoreToSqlite(parsed);
    if (!sqliteResult.success) {
      return {
        success: false,
        message:
          'فشل استرجاع النسخة: تعذر ترحيل البيانات إلى قاعدة SQLite (' +
          (sqliteResult.error || 'خطأ غير معروف') +
          ')',
      };
    }

    await syncAdditionalJsonCollectionsToSqlite(client, parsed);
    await normalizeAndRebuildAfterJsonRestore(client);
    const afterCounts = await queryBackupCoreCounts(client);

    await recordAuditLogSql({
      action: 'RESTORE',
      entity: 'BACKUP',
      entityId: input.fileName || 'uploaded.json',
      details: {
        format: 'json',
        counts: afterCounts,
        safetyBackupFileName: safetySnap.fileName,
      },
    });

    invalidateCatalogRepoCache();
    try {
      await sqliteSyncMod.loadStoreFromSqlite();
    } catch {}
    await captureConfigLockSnapshot(client).catch(() => {});
    try {
      broadcastEvent('SETTING', 'UPDATE', 'lab_settings');
    } catch {}

    return {
      success: true,
      format: 'json',
      encrypted: false,
      counts: afterCounts,
      safetyBackupFileName: safetySnap.fileName,
      message: `تم استعادة النسخة الاحتياطية بنجاح! تم استرجاع (${parsed.patients.length}) مريض و(${parsed.samples.length}) عينة فحص.`,
    };
  } catch (err: any) {
    return {
      success: false,
      message: 'فشل استرجاع النسخة الاحتياطية: ' + (err?.message || 'خطأ غير معروف'),
    };
  }
}

/**
 * Triggers a non-blocking background backup job (used by shift-close & async backup APIs).
 * Responds immediately without awaiting VACUUM INTO; status is queryable via `getBackupStatusSnapshot()`.
 */
export function triggerAsyncBackupJob(
  options: CreateBackupOptions = {}
): { accepted: boolean; deduplicated: boolean; job: BackupJobInfo } {
  const state = getBackupRuntimeState();
  if (state.activeJob && state.activeJob.status === 'RUNNING') {
    return {
      accepted: true,
      deduplicated: true,
      job: { ...state.activeJob },
    };
  }

  const job: BackupJobInfo = {
    id: `bak-${crypto.randomUUID()}`,
    label: options.label || 'background',
    trigger: options.trigger || 'api',
    status: 'RUNNING',
    startedAt: new Date().toISOString(),
  };

  if (isBuildPhase() || process.env.LAB_LAN_CLIENT_MODE === '1') {
    job.status = 'SKIPPED';
    job.finishedAt = new Date().toISOString();
    job.durationMs = 0;
    job.error = isBuildPhase() ? 'build_phase' : 'lan_client_mode';
    state.jobs.unshift(job);
    if (state.jobs.length > 25) state.jobs.length = 25;
    return { accepted: false, deduplicated: false, job: { ...job } };
  }

  state.activeJob = job;
  state.jobs.unshift(job);
  if (state.jobs.length > 25) state.jobs.length = 25;

  const t0 = Date.now();
  const promise = createBackupSnapshotUnified(options)
    .then((res) => {
      job.status = 'COMPLETED';
      job.finishedAt = new Date().toISOString();
      job.durationMs = Math.max(0, Date.now() - t0);
      job.fileName = res.fileName;
      job.sizeBytes = res.sizeBytes;
      job.format = res.format;
      job.encrypted = res.encrypted;
      job.quickCheck = res.quickCheck;
      job.counts = res.counts;
      job.prunedCount = res.prunedCount;
      return job;
    })
    .catch((err: any) => {
      job.status = 'FAILED';
      job.finishedAt = new Date().toISOString();
      job.durationMs = Math.max(0, Date.now() - t0);
      job.error = err?.message || String(err);
      console.error(`[Backup] Async job ${job.id} (${job.label}) failed:`, job.error);
      return job;
    })
    .finally(() => {
      if (state.activeJob?.id === job.id) {
        state.activeJob = null;
      }
      if (state.activePromise === promise) {
        state.activePromise = null;
      }
    });

  state.activePromise = promise;
  return { accepted: true, deduplicated: false, job: { ...job } };
}

export function getBackupStatusSnapshot(jobId?: string) {
  const state = getBackupRuntimeState();
  const queriedJob = jobId ? state.jobs.find((j) => j.id === jobId) || null : null;
  return {
    isRunning: Boolean(state.activeJob && state.activeJob.status === 'RUNNING'),
    activeJob: state.activeJob ? { ...state.activeJob } : null,
    latestJob: state.jobs[0] ? { ...state.jobs[0] } : null,
    queriedJob: queriedJob ? { ...queriedJob } : null,
    recentJobs: state.jobs.slice(0, 10).map((j) => ({ ...j })),
  };
}
