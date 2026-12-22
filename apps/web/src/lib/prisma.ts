import { PrismaClient } from '@prisma/client';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';
import {
  acquireDbWriterLock,
  acquireDbWriterLockWithWait,
  releaseDbWriterLock,
  withSqliteRetry,
} from './sqliteLock';
import {
  SCALE_SCHEMA_VERSION,
  runBootUpgradeGuards,
  runScaleSchemaMigrations,
} from './dbMigration';
import { assertSufficientSpaceForBackup } from './diskSpaceMonitor';
import { registerGlobalProcessErrorHandlers } from './processErrorHandlers';

registerGlobalProcessErrorHandlers();

const SQLITE_HEADER_MAGIC = Buffer.from('SQLite format 3\0', 'ascii');
const WAL_PERIODIC_CHECKPOINT_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes
const QUICK_CHECK_MAX_DB_BYTES = 64 * 1024 * 1024; // 64 MiB: full quick_check(1) below this, O(1) root-page probe above

const TOTAL_HOST_RAM_BYTES = (() => {
  try {
    return os.totalmem();
  } catch {
    return 4 * 1024 * 1024 * 1024;
  }
})();
const IS_LOW_RAM_HOST = TOTAL_HOST_RAM_BYTES <= 4.6 * 1024 * 1024 * 1024;
const WRITER_CACHE_KB = -64000;
const READ_ONLY_POOL_SIZE = IS_LOW_RAM_HOST ? 2 : 3;
const READ_ONLY_CACHE_KB = IS_LOW_RAM_HOST ? -16000 : -24000;

/**
 * Verifies the 16-byte SQLite v3 file header before opening Prisma against an existing DB (AUD-17).
 * Returns null if valid or file is brand-new/0-byte; returns a diagnostic reason if corrupted.
 */
export function validateSqliteFileHeader(dbPath: string): string | null {
  if (!dbPath || !fs.existsSync(dbPath)) return null;
  try {
    const stat = fs.statSync(dbPath);
    if (stat.size === 0) return null;
    if (stat.size < 100) {
      return `SQLite database file is truncated (${stat.size} bytes < 100 bytes)`;
    }
    const header = Buffer.alloc(16);
    const fd = fs.openSync(dbPath, 'r');
    try {
      const read = fs.readSync(fd, header, 0, 16, 0);
      if (read < 16 || !header.equals(SQLITE_HEADER_MAGIC)) {
        return 'Invalid SQLite format 3 header (possible disk/power corruption)';
      }
    } finally {
      fs.closeSync(fd);
    }
    return null;
  } catch (err: any) {
    return `Unable to read SQLite header: ${err?.message || err}`;
  }
}

async function copyFileDurableFsync(
  srcPath: string,
  destPath: string,
  onProgress?: (copiedBytes: number) => void
): Promise<void> {
  const dir = path.dirname(destPath);
  await fs.promises.mkdir(dir, { recursive: true });
  const tmpPath = `${destPath}.${process.pid}.${Date.now()}.tmp`;
  try {
    let copiedBytes = 0;
    let lastReportedBytes = 0;
    const inp = fs.createReadStream(srcPath, { highWaterMark: 1024 * 1024 });
    const progressTap = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        copiedBytes += chunk.length;
        if (onProgress && copiedBytes - lastReportedBytes >= 16 * 1024 * 1024) {
          lastReportedBytes = copiedBytes;
          try {
            onProgress(copiedBytes);
          } catch {}
        }
        cb(null, chunk);
      },
    });
    const out = fs.createWriteStream(tmpPath, { flags: 'w', highWaterMark: 1024 * 1024 });
    await pipeline(inp, progressTap, out);
    if (onProgress) {
      try {
        onProgress(copiedBytes);
      } catch {}
    }

    let handle: fs.promises.FileHandle | null = null;
    try {
      handle = await fs.promises.open(tmpPath, 'r+');
      await handle.sync();
    } catch {
      // Best-effort fsync
    } finally {
      if (handle) {
        try {
          await handle.close();
        } catch {}
      }
    }
    await fs.promises.rename(tmpPath, destPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) await fs.promises.unlink(tmpPath);
    } catch {}
    throw err;
  }
}

export { acquireDbWriterLock, releaseDbWriterLock, withSqliteRetry };

function isLegacyOrLanClient(): boolean {
  return process.arch === 'ia32' || process.env.LAB_LAN_CLIENT_MODE === '1';
}

function isBuildPhase(): boolean {
  return process.env.NEXT_PHASE === 'phase-production-build';
}

function isSqlitePrimaryRuntime(): boolean {
  return !isBuildPhase() && !isLegacyOrLanClient();
}

function ensureSingleConnectionSqliteUrl(url: string): string {
  if (!url.startsWith('file:')) return url;
  const [base, rawQuery = ''] = url.split('?');
  const params = new URLSearchParams(rawQuery);
  params.set('connection_limit', '1');
  if (!params.has('socket_timeout')) {
    params.set('socket_timeout', '15000');
  }
  if (!params.has('busy_timeout')) {
    params.set('busy_timeout', '15000');
  }
  return `${base}?${params.toString()}`;
}

function resolveDatabaseFilePath(url: string): string {
  const rawPath = url.replace(/^file:/, '').split('?')[0];
  return path.resolve(rawPath);
}

function resolveDatabaseUrl(): string {
  if (process.env.DATABASE_URL && process.env.DATABASE_URL.startsWith('file:')) {
    const rawPath = process.env.DATABASE_URL.replace(/^file:/, '').split('?')[0];
    if (path.isAbsolute(rawPath) && fs.existsSync(rawPath)) {
      return ensureSingleConnectionSqliteUrl(process.env.DATABASE_URL);
    }
  }

  const candidates = [
    process.env.LABRYO_DATA_DIR ? path.resolve(process.env.LABRYO_DATA_DIR) : null,
    path.resolve(process.cwd(), 'prisma'),
    path.resolve(process.cwd(), 'apps', 'web', 'prisma'),
    path.resolve(process.cwd(), 'data'),
    path.resolve(process.cwd(), 'apps', 'web', 'data'),
  ].filter(Boolean) as string[];

  let dbFile = '';
  // First pass: find candidate that has content (> 10KB)
  for (const dir of candidates) {
    const candidate = path.join(dir, 'lab.db');
    if (fs.existsSync(candidate)) {
      try {
        const stat = fs.statSync(candidate);
        if (stat.size > 10000) {
          dbFile = candidate;
          break;
        }
      } catch {}
    }
  }
  // Second pass: fallback to any existing
  if (!dbFile) {
    for (const dir of candidates) {
      const candidate = path.join(dir, 'lab.db');
      if (fs.existsSync(candidate)) {
        dbFile = candidate;
        break;
      }
    }
  }

  if (!dbFile) {
    const defaultDir = process.env.VERCEL
      ? '/tmp'
      : (process.env.LABRYO_DATA_DIR
          ? path.resolve(process.env.LABRYO_DATA_DIR)
          : fs.existsSync(path.resolve(process.cwd(), 'prisma'))
            ? path.resolve(process.cwd(), 'prisma')
            : path.resolve(process.cwd(), 'apps', 'web', 'prisma'));
    if (!fs.existsSync(defaultDir)) {
      try { fs.mkdirSync(defaultDir, { recursive: true }); } catch {}
    }
    dbFile = path.join(defaultDir, 'lab.db');
  }

  const normalized = dbFile.replace(/\\/g, '/');
  return ensureSingleConnectionSqliteUrl(`file:${normalized}`);
}

export interface MigrationProgressState {
  active: boolean;
  step: string;
  startedAt: number;
  updatedAt: number;
}

interface ReadOnlyPoolSlot {
  rawClient: PrismaClient;
  client: PrismaClient;
  inFlight: number;
}

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  prismaDbPath?: string;
  readOnlyPrisma?: PrismaClient;
  readOnlyPool?: ReadOnlyPoolSlot[];
  readOnlyPoolCursor?: number;
  readOnlyPrismaDbPath?: string;
  readOnlyInitialized?: boolean;
  readOnlyInitPromise?: Promise<ReadOnlyPoolSlot[]> | null;
  walInitialized?: boolean;
  walInitError?: string | null;
  walInitPromise?: Promise<void> | null;
  migrationProgress?: MigrationProgressState | null;
  shutdownPromise?: Promise<void> | null;
  backgroundWorkersStarted?: boolean;
  walCheckpointTimer?: NodeJS.Timeout | null;
};

export function touchMigrationProgress(step: string): void {
  const now = Date.now();
  const prev = globalForPrisma.migrationProgress;
  globalForPrisma.migrationProgress = {
    active: true,
    step,
    startedAt: prev?.active ? prev.startedAt : now,
    updatedAt: now,
  };
}

function clearMigrationProgress(): void {
  globalForPrisma.migrationProgress = null;
}

function createLegacyFallbackProxy(): PrismaClient {
  return new Proxy({}, {
    get(_target, prop) {
      if (prop === 'then') return undefined;
      return new Proxy({}, {
        get(_target2, method) {
          if (method === 'then') return undefined;
          return async () => {
            if (method === 'count') return 0;
            if (method === 'findMany' || method === 'deleteMany') return [];
            return null;
          };
        }
      });
    }
  }) as unknown as PrismaClient;
}

function initPrismaClient(): PrismaClient | null {
  if (isLegacyOrLanClient()) {
    return null;
  }

  const dbUrl = resolveDatabaseUrl();
  const dbPath = resolveDatabaseFilePath(dbUrl);
  globalForPrisma.prismaDbPath = dbPath;

  if (globalForPrisma.prisma) {
    return globalForPrisma.prisma;
  }

  // Defer exclusive writer-lock acquisition to initDbWAL() so route module evaluation
  // never crashes with an unhandled Next.js HTML 500 before route try/catch handlers run.
  const instance = new PrismaClient({
    datasources: {
      db: {
        url: dbUrl,
      },
    },
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  });
  globalForPrisma.prisma = instance;
  return instance;
}

const rawPrisma = initPrismaClient();

// Legacy 32-bit (ia32) and LAN client mode intentionally use no local SQLite writer.
export const prisma: PrismaClient = rawPrisma ?? createLegacyFallbackProxy();

function createSecondaryPrismaClient(url: string): PrismaClient {
  const envSnapshot = new Map<string, string | undefined>();
  for (const k of Object.keys(process.env)) {
    envSnapshot.set(k, process.env[k]);
  }
  try {
    return new PrismaClient({
      datasources: {
        db: {
          url,
        },
      },
      log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
    });
  } finally {
    for (const k of Object.keys(process.env)) {
      if (!envSnapshot.has(k)) {
        delete process.env[k];
      }
    }
    for (const [k, v] of Array.from(envSnapshot.entries())) {
      if (v === undefined) {
        delete process.env[k];
      } else if (process.env[k] !== v) {
        process.env[k] = v;
      }
    }
  }
}

function wrapReadOnlySlotClient(rawClient: PrismaClient, slotRef: { inFlight: number }): PrismaClient {
  return new Proxy(rawClient, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if ((prop === '$queryRawUnsafe' || prop === '$queryRaw') && typeof value === 'function') {
        return (...args: any[]) => {
          slotRef.inFlight += 1;
          let decremented = false;
          const dec = () => {
            if (!decremented) {
              decremented = true;
              slotRef.inFlight = Math.max(0, slotRef.inFlight - 1);
            }
          };
          try {
            const p = value.apply(target, args);
            if (p && typeof p.then === 'function') {
              return p.then(
                (res: any) => {
                  dec();
                  return res;
                },
                (err: any) => {
                  dec();
                  throw err;
                }
              );
            }
            dec();
            return p;
          } catch (err) {
            dec();
            throw err;
          }
        };
      }
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as PrismaClient;
}

function pickLeastBusyReadOnlySlot(pool: ReadOnlyPoolSlot[]): PrismaClient {
  const n = pool.length;
  const startIdx = (globalForPrisma.readOnlyPoolCursor ?? 0) % n;
  globalForPrisma.readOnlyPoolCursor = (startIdx + 1) % n;
  let bestSlot = pool[startIdx];
  for (let i = 1; i < n; i++) {
    const candidate = pool[(startIdx + i) % n];
    if (candidate.inFlight < bestSlot.inFlight) {
      bestSlot = candidate;
    }
  }
  return bestSlot.client;
}

export async function disconnectReadOnlyPrismaPool(): Promise<void> {
  const pool = globalForPrisma.readOnlyPool;
  globalForPrisma.readOnlyPool = undefined;
  globalForPrisma.readOnlyPrisma = undefined;
  globalForPrisma.readOnlyPrismaDbPath = undefined;
  globalForPrisma.readOnlyInitialized = false;
  globalForPrisma.readOnlyInitPromise = null;
  if (Array.isArray(pool)) {
    await Promise.all(
      pool.map(async (slot) => {
        try {
          await slot.rawClient.$disconnect();
        } catch {}
      })
    );
  }
}

/**
 * Returns a least-in-flight dedicated read-only SQLite PrismaClient from a bounded pool
 * (`2` independent `connection_limit=1` readers on <=4.6GB RAM hosts, `3` on larger hosts),
 * each explicitly configured with `PRAGMA query_only = ON` so concurrent heavy reports/searches
 * never starve `/ready`, patient intake, or result writes under WAL concurrency (AUD-27, AUD-28).
 */
export async function getReadOnlyPrisma(): Promise<PrismaClient> {
  if (isLegacyOrLanClient() || isBuildPhase()) {
    return prisma;
  }

  const dbUrl = resolveDatabaseUrl();
  const dbPath = resolveDatabaseFilePath(dbUrl);

  if (
    globalForPrisma.readOnlyPool &&
    globalForPrisma.readOnlyPool.length > 0 &&
    globalForPrisma.readOnlyPrismaDbPath === dbPath &&
    globalForPrisma.readOnlyInitialized
  ) {
    return pickLeastBusyReadOnlySlot(globalForPrisma.readOnlyPool);
  }

  if (globalForPrisma.readOnlyInitPromise && globalForPrisma.readOnlyPrismaDbPath === dbPath) {
    const pool = await globalForPrisma.readOnlyInitPromise;
    return pickLeastBusyReadOnlySlot(pool);
  }

  const initReadOnlyPool = async (): Promise<ReadOnlyPoolSlot[]> => {
    if (
      globalForPrisma.readOnlyPool &&
      globalForPrisma.readOnlyPrismaDbPath !== dbPath
    ) {
      await disconnectReadOnlyPrismaPool();
    }

    const roMmapBytes = process.platform === 'win32' ? 0 : 268435456;
    const createdSlots: ReadOnlyPoolSlot[] = [];

    try {
      for (let i = 0; i < READ_ONLY_POOL_SIZE; i++) {
        const rawClient = createSecondaryPrismaClient(dbUrl);

        await withSqliteRetry(async () => {
          await rawClient.$queryRawUnsafe('PRAGMA query_only = ON;');
          await rawClient.$queryRawUnsafe('PRAGMA busy_timeout = 15000;');
          await rawClient.$queryRawUnsafe(`PRAGMA cache_size = ${READ_ONLY_CACHE_KB};`);
          await rawClient.$queryRawUnsafe(`PRAGMA mmap_size = ${roMmapBytes};`);
          await rawClient.$queryRawUnsafe('PRAGMA temp_store = MEMORY;');
        }, `readonly-prisma-init:${i}`);

        const slot: ReadOnlyPoolSlot = {
          rawClient,
          client: rawClient,
          inFlight: 0,
        };
        slot.client = wrapReadOnlySlotClient(rawClient, slot);
        createdSlots.push(slot);
      }
    } catch (err) {
      await Promise.all(
        createdSlots.map(async (s) => {
          try {
            await s.rawClient.$disconnect();
          } catch {}
        })
      );
      throw err;
    }

    globalForPrisma.readOnlyPool = createdSlots;
    globalForPrisma.readOnlyPrisma = createdSlots[0]?.client;
    globalForPrisma.readOnlyPoolCursor = 0;
    globalForPrisma.readOnlyPrismaDbPath = dbPath;
    globalForPrisma.readOnlyInitialized = true;
    return createdSlots;
  };

  globalForPrisma.readOnlyPrismaDbPath = dbPath;
  globalForPrisma.readOnlyInitPromise = initReadOnlyPool()
    .catch((err) => {
      globalForPrisma.readOnlyInitialized = false;
      throw err;
    })
    .finally(() => {
      globalForPrisma.readOnlyInitPromise = null;
    });

  const pool = await globalForPrisma.readOnlyInitPromise;
  return pickLeastBusyReadOnlySlot(pool);
}

async function ensureSessionTable(client: PrismaClient): Promise<void> {
  try {
    await client.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "Session" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "userId" TEXT NOT NULL,
        "userName" TEXT,
        "role" TEXT,
        "ipAddress" TEXT,
        "userAgent" TEXT,
        "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "expiresAt" DATETIME NOT NULL,
        "revokedAt" DATETIME
      );
    `);
    await client.$executeRawUnsafe(
      'CREATE INDEX IF NOT EXISTS "Session_userId_expiresAt_idx" ON "Session"("userId", "expiresAt");'
    );
    await client.$executeRawUnsafe(
      'CREATE INDEX IF NOT EXISTS "Session_expiresAt_idx" ON "Session"("expiresAt");'
    );
  } catch (err: any) {
    console.warn('[Prisma SQLite] Session table ensure notice:', err?.message);
  }
}

async function ensurePerformanceIndexes(client: PrismaClient): Promise<void> {
  try {
    const tblRows: any[] = await client.$queryRawUnsafe(
      "SELECT name FROM sqlite_master WHERE type='table';"
    );
    const tables = new Set(Array.isArray(tblRows) ? tblRows.map((r) => String(r.name)) : []);

    if (tables.has('Sample')) {
      touchMigrationProgress('index_Sample_core');
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Sample_isDeleted_createdAt_id_idx" ON "Sample"("isDeleted", "createdAt" DESC, "id" DESC);'
      );
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Sample_isDeleted_patientId_createdAt_idx" ON "Sample"("isDeleted", "patientId", "createdAt" DESC);'
      );
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Sample_isDeleted_urgent_createdAt_idx" ON "Sample"("isDeleted", "isUrgent" DESC, "createdAt" DESC);'
      );
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Sample_isDeleted_status_isUrgent_createdAt_idx" ON "Sample"("isDeleted", "status", "isUrgent", "createdAt" DESC);'
      );
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Sample_active_doctor_idx" ON "Sample"("isDeleted", "doctorId");'
      );
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Sample_pending_queue_idx" ON "Sample"("status", "createdAt" DESC) WHERE "isDeleted" = 0 AND "status" IN (\'RECEIVED\', \'IN_PROGRESS\', \'PENDING\');'
      );
      await client.$executeRawUnsafe('DROP INDEX IF EXISTS "Sample_isDeleted_remainingAmount_idx";');
      await client.$executeRawUnsafe('DROP INDEX IF EXISTS "Sample_isDeleted_createdAt_idx";');
      await client.$executeRawUnsafe('DROP INDEX IF EXISTS "Sample_isDeleted_doctorId_idx";');
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Sample_unpaid_debt_idx" ON "Sample"("remainingAmount") WHERE "isDeleted" = 0 AND "remainingAmount" > 0 AND "status" != \'REJECTED\';'
      );
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Sample_unpaid_createdAt_id_idx" ON "Sample"("createdAt" DESC, "id" DESC, "remainingAmount") WHERE "isDeleted" = 0 AND "remainingAmount" > 0 AND "status" != \'REJECTED\';'
      );
      touchMigrationProgress('index_Sample_unpaid_patient_covering');
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Sample_unpaid_patient_covering_idx" ON "Sample"("patientId", "remainingAmount", "priceTotal", "discount", "paidAmount", "createdAt" DESC) WHERE "isDeleted" = 0 AND "remainingAmount" > 0 AND "status" != \'REJECTED\';'
      );
      touchMigrationProgress('index_Sample_ledger_covering');
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Sample_ledger_covering_idx" ON "Sample"("isDeleted", "createdAt" DESC, "id" DESC, "status", "paidAmount", "paymentMethod");'
      );
      touchMigrationProgress('index_Sample_doctor_covering');
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Sample_doctor_period_covering_idx" ON "Sample"("createdAt" DESC, "doctorId", "priceTotal", "discount", "paidAmount", "doctorCommission") WHERE "isDeleted" = 0 AND "status" != \'REJECTED\' AND "doctorId" IS NOT NULL;'
      );
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Sample_doctor_alltime_covering_idx" ON "Sample"("doctorId", "createdAt" DESC, "priceTotal", "discount", "paidAmount", "doctorCommission") WHERE "isDeleted" = 0 AND "status" != \'REJECTED\' AND "doctorId" IS NOT NULL;'
      );
    }
    if (tables.has('SampleTest')) {
      touchMigrationProgress('index_SampleTest_critical');
      await client.$executeRawUnsafe('DROP INDEX IF EXISTS "SampleTest_sampleId_idx";');
      const critIdxRows: any[] = await client.$queryRawUnsafe(
        `SELECT sql FROM sqlite_master WHERE type='index' AND name='SampleTest_isCritical_sampleId_idx' LIMIT 1;`
      );
      const existingCritSql = String(critIdxRows?.[0]?.sql || '');
      if (existingCritSql && !existingCritSql.includes('"createdAt"')) {
        await client.$executeRawUnsafe('DROP INDEX IF EXISTS "SampleTest_isCritical_sampleId_idx";');
      }
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "SampleTest_isCritical_sampleId_idx" ON "SampleTest"("isCritical", "createdAt" DESC, "sampleId", "testId", "id") WHERE "isCritical" = 1;'
      );
    }
    if (tables.has('FinancialTransaction')) {
      touchMigrationProgress('index_FinancialTransaction');
      await client.$executeRawUnsafe('DROP INDEX IF EXISTS "FinancialTransaction_type_createdAt_idx";');
      await client.$executeRawUnsafe('DROP INDEX IF EXISTS "FinancialTransaction_paymentMethod_idx";');
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "FinancialTransaction_sampleId_voucherNumber_idx" ON "FinancialTransaction"("sampleId", "voucherNumber");'
      );
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "FinancialTransaction_doctor_commission_idx" ON "FinancialTransaction"("createdAt" DESC, "doctorId") WHERE "type" = \'DOCTOR_COMMISSION\';'
      );
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "FinancialTransaction_doctor_payout_covering_idx" ON "FinancialTransaction"("doctorId", "type", "createdAt" DESC, "amount") WHERE "doctorId" IS NOT NULL AND "type" IN (\'DOCTOR_COMMISSION\', \'COMMISSION_VOID\');'
      );
    }
    if (tables.has('Patient')) {
      await client.$executeRawUnsafe('DROP INDEX IF EXISTS "Patient_name_idx";');
      await client.$executeRawUnsafe('DROP INDEX IF EXISTS "Patient_isDeleted_createdAt_idx";');
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Patient_isDeleted_createdAt_id_idx" ON "Patient"("isDeleted", "createdAt" DESC, "id" DESC);'
      );
    }
    if (tables.has('InventoryTransaction')) {
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "InventoryTransaction_date_idx" ON "InventoryTransaction"("date" DESC);'
      );
    }
    if (tables.has('OutboxJob')) {
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "OutboxJob_createdAt_idx" ON "OutboxJob"("createdAt" DESC);'
      );
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "OutboxJob_status_updatedAt_idx" ON "OutboxJob"("status", "updatedAt");'
      );
    }
    if (tables.has('Expense')) {
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Expense_date_idx" ON "Expense"("date" DESC);'
      );
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Expense_voucherNumber_idx" ON "Expense"("voucherNumber");'
      );
    }
    if (tables.has('DebtRecord')) {
      touchMigrationProgress('index_DebtRecord');
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "DebtRecord_voucherNumber_idx" ON "DebtRecord"("voucherNumber");'
      );
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "DebtRecord_debtor_covering_idx" ON "DebtRecord"("debtorId", "type", "sampleId", "amount", "createdAt");'
      );
    }
    if (tables.has('Debtor')) {
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Debtor_type_createdAt_idx" ON "Debtor"("type", "createdAt" DESC);'
      );
    }
    if (tables.has('DailyTestUsageSummary')) {
      touchMigrationProgress('index_DailyTestUsageSummary');
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "DailyTestUsageSummary_day_covering_idx" ON "DailyTestUsageSummary"("day", "testId", "count", "totalRevenue", "totalCost");'
      );
    }
    if (tables.has('AuditLog')) {
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "AuditLog_entity_createdAt_idx" ON "AuditLog"("entity", "createdAt" DESC);'
      );
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "AuditLog_createdAt_idx" ON "AuditLog"("createdAt" DESC);'
      );
    }
    if (tables.has('IncomingResult')) {
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "IncomingResult_deviceId_status_receivedAt_idx" ON "IncomingResult"("deviceId", "status", "receivedAt" DESC);'
      );
    }
    if (tables.has('DeviceRawLog')) {
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "DeviceRawLog_deviceId_createdAt_idx" ON "DeviceRawLog"("deviceId", "createdAt" DESC);'
      );
    }

    // Batch 5B (AUD-66): Enable PRAGMA auto_vacuum = INCREMENTAL so deleted/archived pages can be reclaimed incrementally.
    // On small DBs (<= 25,000 pages ~100MB), apply immediately via VACUUM; on large DBs set flag for next maintenance/archive.
    try {
      const avRows: any[] = await client.$queryRawUnsafe('PRAGMA auto_vacuum;');
      const currentAv = Number(avRows?.[0]?.auto_vacuum ?? 0);
      if (currentAv !== 2) {
        const pcRows: any[] = await client.$queryRawUnsafe('PRAGMA page_count;');
        const pageCount = Number(pcRows?.[0]?.page_count ?? 0);
        await client.$queryRawUnsafe('PRAGMA auto_vacuum = INCREMENTAL;');
        if (pageCount > 0 && pageCount <= 25000) {
          await client.$executeRawUnsafe('VACUUM;');
        }
      }
    } catch (avErr: any) {
      console.warn('[Prisma SQLite] auto_vacuum setup notice:', avErr?.message);
    }

    // Keep query planner statistics accurate without scanning gigabytes on first upgrade:
    // PRAGMA analysis_limit = 400 bounds ANALYZE cleanly per index while keeping sqlite_stat1 accurate (AUD-66, AUD-122).
    if (tables.size > 0) {
      try {
        await client.$queryRawUnsafe('PRAGMA analysis_limit = 400;');
        await client.$executeRawUnsafe('ANALYZE;');
      } finally {
        try {
          await client.$queryRawUnsafe('PRAGMA analysis_limit = 0;');
        } catch {}
      }
      console.log('[Prisma SQLite] Query planner statistics refreshed (bounded ANALYZE).');
    }
  } catch (err: any) {
    console.warn('[Prisma SQLite] Performance index ensure notice:', err?.message);
  }
}

async function startBackgroundRuntimeWorkers(): Promise<void> {
  if (
    !isSqlitePrimaryRuntime() ||
    !globalForPrisma.walInitialized ||
    globalForPrisma.shutdownPromise ||
    globalForPrisma.backgroundWorkersStarted
  ) {
    return;
  }

  globalForPrisma.backgroundWorkersStarted = true;
  try {
    const [{ startRetentionScheduler }, { startOutboxWorker }, { startBackupScheduler }] = await Promise.all([
      import('./retention'),
      import('./outboxWorker'),
      import('./backupScheduler'),
    ]);

    if (!isSqlitePrimaryRuntime() || !globalForPrisma.walInitialized || globalForPrisma.shutdownPromise) {
      globalForPrisma.backgroundWorkersStarted = false;
      return;
    }

    startRetentionScheduler();
    startOutboxWorker();
    startBackupScheduler();
    if (!globalForPrisma.walCheckpointTimer) {
      globalForPrisma.walCheckpointTimer = setInterval(() => {
        if (!globalForPrisma.walInitialized || globalForPrisma.shutdownPromise) return;
        void checkpointDbWAL('PASSIVE').catch(() => {});
      }, WAL_PERIODIC_CHECKPOINT_INTERVAL_MS);
      if (typeof globalForPrisma.walCheckpointTimer.unref === 'function') {
        globalForPrisma.walCheckpointTimer.unref();
      }
    }
  } catch (err: any) {
    globalForPrisma.backgroundWorkersStarted = false;
    console.warn('[Prisma SQLite] Background workers startup notice:', err?.message || err);
  }
}

async function stopBackgroundRuntimeWorkers(): Promise<void> {
  if (globalForPrisma.walCheckpointTimer) {
    clearInterval(globalForPrisma.walCheckpointTimer);
    globalForPrisma.walCheckpointTimer = null;
  }
  if (!globalForPrisma.backgroundWorkersStarted) {
    return;
  }
  globalForPrisma.backgroundWorkersStarted = false;
  try {
    const [{ stopRetentionScheduler }, { stopOutboxWorker }, { stopBackupScheduler }] = await Promise.all([
      import('./retention'),
      import('./outboxWorker'),
      import('./backupScheduler'),
    ]);
    stopRetentionScheduler();
    stopOutboxWorker();
    stopBackupScheduler();
  } catch (err: any) {
    console.warn('[Prisma SQLite] Background workers stop notice:', err?.message || err);
  }
}

/**
 * Re-applies essential durability and integrity PRAGMAs on an active PrismaClient connection
 * (AUD-53 / AUD-95). Uses `mmap_size = 0` on Windows to eliminate NTFS crash/locking hazards.
 */
export async function ensureConnectionPragmas(client: PrismaClient = prisma): Promise<void> {
  if (!isSqlitePrimaryRuntime()) return;
  const mmapSize = process.platform === 'win32' ? 0 : 268435456;
  const pragmas = [
    'PRAGMA journal_mode = WAL;',
    'PRAGMA synchronous = FULL;',
    'PRAGMA foreign_keys = ON;',
    'PRAGMA busy_timeout = 15000;',
    `PRAGMA cache_size = ${WRITER_CACHE_KB};`,
    'PRAGMA journal_size_limit = 67108864;',
    'PRAGMA wal_autocheckpoint = 1000;',
    `PRAGMA mmap_size = ${mmapSize};`,
    'PRAGMA temp_store = MEMORY;',
  ];
  for (const p of pragmas) {
    await withSqliteRetry(() => client.$queryRawUnsafe(p), `initDbWAL:${p}`);
  }
}

async function verifyLargeSqliteRootPagesFast(client: PrismaClient): Promise<void> {
  await withSqliteRetry(
    () => client.$queryRawUnsafe('PRAGMA schema_version;'),
    'initDbWAL:schema_version'
  );
  const masterRows: any[] = await withSqliteRetry(
    () =>
      client.$queryRawUnsafe(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('Settings', 'Patient', 'Sample', 'FinancialTransaction');"
      ),
    'initDbWAL:sqlite_master'
  );
  for (const row of Array.isArray(masterRows) ? masterRows : []) {
    const tbl = String(row?.name || '');
    if (!tbl) continue;
    await withSqliteRetry(
      () => client.$queryRawUnsafe(`SELECT 1 AS ok FROM "${tbl}" LIMIT 1;`),
      `initDbWAL:root_probe:${tbl}`
    );
  }
}

export async function initDbWAL(): Promise<void> {
  if (!isSqlitePrimaryRuntime()) return;
  if (!rawPrisma) {
    throw new Error('[Prisma SQLite] PrismaClient is not initialized on 64-bit runtime.');
  }
  if (globalForPrisma.walInitialized) {
    await startBackgroundRuntimeWorkers();
    return;
  }
  if (globalForPrisma.walInitPromise) {
    return globalForPrisma.walInitPromise;
  }

  const client = rawPrisma;
  const runInit = async (): Promise<void> => {
    const dbPath = globalForPrisma.prismaDbPath || resolveDatabaseFilePath(resolveDatabaseUrl());
    globalForPrisma.prismaDbPath = dbPath;

    // Batch 4 (AUD-17 / AUD-54): Fail-closed header check BEFORE acquiring/mutating a corrupted DB
    const headerErr = validateSqliteFileHeader(dbPath);
    if (headerErr) {
      globalForPrisma.walInitError = `DB_CORRUPT: ${headerErr}`;
      globalForPrisma.walInitialized = false;
      throw new Error(globalForPrisma.walInitError);
    }

    await acquireDbWriterLockWithWait(dbPath, 2500);

    const isBench = process.env.LABRYO_STARTUP_BENCHMARK === '1' || process.env.DEBUG_STARTUP_BENCHMARK === '1';
    const t0Pragmas = isBench ? process.hrtime.bigint() : BigInt(0);
    // Every PRAGMA MUST run via $queryRawUnsafe because SQLite PRAGMAs returning rows crash $executeRawUnsafe in Prisma 5.
    try {
      await ensureConnectionPragmas(client);
      let dbSizeBytes = 0;
      try {
        if (dbPath && fs.existsSync(dbPath)) {
          dbSizeBytes = fs.statSync(dbPath).size;
        }
      } catch {}

      if (dbSizeBytes <= QUICK_CHECK_MAX_DB_BYTES) {
        // Full single-error B-tree probe on small/medium DBs (<= 64 MiB, < 80 ms)
        const qcRows: any[] = await withSqliteRetry(
          () => client.$queryRawUnsafe('PRAGMA quick_check(1);'),
          'initDbWAL:quick_check(1)'
        );
        const qcValues = (Array.isArray(qcRows) ? qcRows : []).map((r) =>
          String(Object.values(r || {})[0] || '').trim().toLowerCase()
        );
        if (qcValues.length === 0 || !qcValues.every((v) => v === 'ok')) {
          const reason = `DB_CORRUPT: PRAGMA quick_check(1) failed (${qcValues.join('; ') || 'empty'})`;
          globalForPrisma.walInitError = reason;
          globalForPrisma.walInitialized = false;
          throw new Error(reason);
        }
      } else {
        // Multi-hundred-MB / multi-GB DBs: O(1) sqlite_master + core B-tree root probe (< 5 ms)
        // prevents 6+ minute page-cache thrashing and Desktop Watchdog kill loops on 4 GB RAM hosts.
        try {
          await verifyLargeSqliteRootPagesFast(client);
        } catch (probeErr: any) {
          const reason = `DB_CORRUPT: Fast B-tree root probe failed (${probeErr?.message || probeErr})`;
          globalForPrisma.walInitError = reason;
          globalForPrisma.walInitialized = false;
          throw new Error(reason);
        }
      }
    } catch (pragmaErr: any) {
      const msg = pragmaErr?.message || String(pragmaErr);
      const isCorruptErr =
        msg.startsWith('DB_CORRUPT:') ||
        /malformed|not a database|corrupt|SQLITE_CORRUPT|SQLITE_NOTADB/i.test(msg);
      globalForPrisma.walInitError = isCorruptErr
        ? (msg.startsWith('DB_CORRUPT:') ? msg : `DB_CORRUPT: ${msg}`)
        : `DB_INIT_FAILED: ${msg}`;
      globalForPrisma.walInitialized = false;
      throw pragmaErr;
    }
    if (isBench) {
      const ms = Number(process.hrtime.bigint() - t0Pragmas) / 1e6;
      console.log(`⏱️ [BENCHMARK] الاتصال بقاعدة البيانات/Prisma: ${ms.toFixed(2)}ms`);
    }
    console.log('⚡ [Prisma SQLite] WAL mode & high-performance Pragmas initialized successfully.');

    // Fast cold-boot path: check PRAGMA user_version FIRST before executing 15+ DDL statements.
    // Whenever user_version < SCALE_SCHEMA_VERSION, ensureSessionTable, ensurePerformanceIndexes,
    // additive column checks, and runScaleSchemaMigrations all run once and bump user_version.
    const CURRENT_SCHEMA_VERSION = SCALE_SCHEMA_VERSION;
    const t0Mig = isBench ? process.hrtime.bigint() : BigInt(0);
    try {
      const vRes: any = await client.$queryRawUnsafe('PRAGMA user_version;');
      const currentV = Array.isArray(vRes) && vRes[0] ? Number(vRes[0].user_version) : 0;
      if (currentV >= CURRENT_SCHEMA_VERSION) {
        await runBootUpgradeGuards(client);
        globalForPrisma.walInitError = null;
        globalForPrisma.walInitialized = true;
        if (isBench) {
          const ms = Number(process.hrtime.bigint() - t0Mig) / 1e6;
          console.log(`⏱️ [BENCHMARK] migrations (مكتملة مسبقاً، تخطي فوري): ${ms.toFixed(2)}ms`);
        }
        return;
      }

      touchMigrationProgress(`preparing_v${currentV}_to_v${CURRENT_SCHEMA_VERSION}`);

      // Automatic pre-migration disk space check & non-blocking streaming safety backup before upgrading an existing schema version (AUD-18, AUD-19)
      const liveDbPath = globalForPrisma.prismaDbPath;
      if (currentV > 0 && liveDbPath && fs.existsSync(liveDbPath)) {
        const stat = fs.statSync(liveDbPath);
        if (stat.size > 0) {
          const bakDir = path.join(path.dirname(liveDbPath), 'backups');
          assertSufficientSpaceForBackup(bakDir, liveDbPath);
          touchMigrationProgress('pre_migration_wal_checkpoint');
          await withSqliteRetry(
            () => client.$queryRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE);'),
            'pre-migration-wal-checkpoint'
          ).catch(() => {});
          fs.mkdirSync(bakDir, { recursive: true });
          const stamp = new Date().toISOString().replace(/[:.]/g, '-');
          const bakFile = path.join(
            bakDir,
            `pre_schema_v${currentV}_to_v${CURRENT_SCHEMA_VERSION}_${stamp}.db`
          );
          touchMigrationProgress('pre_migration_safety_backup');
          await copyFileDurableFsync(liveDbPath, bakFile, (copiedBytes) => {
            const mb = Math.round(copiedBytes / (1024 * 1024));
            touchMigrationProgress(`pre_migration_safety_backup_${mb}MB`);
          });
          // Keep at most the 5 newest pre-migration backups to avoid unbounded disk growth
          const preBackups = fs
            .readdirSync(bakDir)
            .filter((f) => f.startsWith('pre_schema_') && f.endsWith('.db'))
            .map((f) => ({ f, mtime: fs.statSync(path.join(bakDir, f)).mtimeMs }))
            .sort((a, b) => b.mtime - a.mtime);
          for (const old of preBackups.slice(5)) {
            try {
              fs.unlinkSync(path.join(bakDir, old.f));
            } catch {}
          }
        }
      }

      // Session registry and performance indexes run whenever user_version < SCALE_SCHEMA_VERSION.
      touchMigrationProgress('ensuring_session_and_performance_indexes');
      await ensureSessionTable(client);
      await ensurePerformanceIndexes(client);

    const existingTblRows: any[] = await client.$queryRawUnsafe(
      "SELECT name FROM sqlite_master WHERE type='table';"
    );
    const existingTables = new Set(
      Array.isArray(existingTblRows) ? existingTblRows.map((r) => String(r.name)) : []
    );

    if (existingTables.has('TestCatalog')) {
      const catalogCols: any = await client.$queryRawUnsafe('PRAGMA table_info(TestCatalog);');
      const colNames = Array.isArray(catalogCols) ? catalogCols.map((c: any) => c.name) : [];
      if (!colNames.includes('specialtyId')) {
        await client.$queryRawUnsafe('ALTER TABLE "TestCatalog" ADD COLUMN "specialtyId" TEXT;');
      }
      if (!colNames.includes('groupId')) {
        await client.$queryRawUnsafe('ALTER TABLE "TestCatalog" ADD COLUMN "groupId" TEXT;');
      }
      if (!colNames.includes('sortOrder')) {
        await client.$queryRawUnsafe('ALTER TABLE "TestCatalog" ADD COLUMN "sortOrder" INTEGER;');
      }
      if (!colNames.includes('tubeType')) {
        await client.$queryRawUnsafe('ALTER TABLE "TestCatalog" ADD COLUMN "tubeType" TEXT;');
      }
    }

    if (existingTables.has('Settings')) {
      const settingsCols: any = await client.$queryRawUnsafe('PRAGMA table_info(Settings);');
      const setColNames = Array.isArray(settingsCols) ? settingsCols.map((c: any) => c.name) : [];
      if (!setColNames.includes('groupingStyle')) {
        await client.$queryRawUnsafe("ALTER TABLE \"Settings\" ADD COLUMN \"groupingStyle\" TEXT DEFAULT 'category';");
      }
      if (!setColNames.includes('logoWidthMm')) {
        await client.$queryRawUnsafe('ALTER TABLE "Settings" ADD COLUMN "logoWidthMm" REAL;');
      }
      if (!setColNames.includes('logoAlign')) {
        await client.$queryRawUnsafe('ALTER TABLE "Settings" ADD COLUMN "logoAlign" TEXT;');
      }
      if (!setColNames.includes('logoOffsetXMm')) {
        await client.$queryRawUnsafe('ALTER TABLE "Settings" ADD COLUMN "logoOffsetXMm" REAL;');
      }
      if (!setColNames.includes('logoOffsetYMm')) {
        await client.$queryRawUnsafe('ALTER TABLE "Settings" ADD COLUMN "logoOffsetYMm" REAL;');
      }
      if (!setColNames.includes('logoUrl')) {
        await client.$queryRawUnsafe('ALTER TABLE "Settings" ADD COLUMN "logoUrl" TEXT;');
      }
      if (!setColNames.includes('enableWatermark')) {
        await client.$queryRawUnsafe('ALTER TABLE "Settings" ADD COLUMN "enableWatermark" BOOLEAN DEFAULT 0;');
      }
      if (!setColNames.includes('printRangeScope')) {
        await client.$queryRawUnsafe('ALTER TABLE "Settings" ADD COLUMN "printRangeScope" TEXT DEFAULT \'ALL\';');
      }
      if (!setColNames.includes('extendedJson')) {
        await client.$queryRawUnsafe('ALTER TABLE "Settings" ADD COLUMN "extendedJson" TEXT;');
      }
    }

    if (existingTables.has('ReferringDoctor')) {
      const refDoctorCols: any = await client.$queryRawUnsafe('PRAGMA table_info(ReferringDoctor);');
      const refDoctorColNames = Array.isArray(refDoctorCols) ? refDoctorCols.map((c: any) => c.name) : [];
      if (!refDoctorColNames.includes('isActive')) {
        await client.$queryRawUnsafe('ALTER TABLE "ReferringDoctor" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT 1;');
      }
    }

    if (existingTables.has('Patient')) {
      const patientCols: any = await client.$queryRawUnsafe('PRAGMA table_info(Patient);');
      const patientColNames = Array.isArray(patientCols) ? patientCols.map((c: any) => c.name) : [];
      if (!patientColNames.includes('birthDate')) {
        await client.$queryRawUnsafe('ALTER TABLE "Patient" ADD COLUMN "birthDate" DATETIME;');
      }
      if (!patientColNames.includes('birthDateEstimated')) {
        await client.$queryRawUnsafe('ALTER TABLE "Patient" ADD COLUMN "birthDateEstimated" BOOLEAN DEFAULT 0;');
      }
      if (!patientColNames.includes('referringDoctorId')) {
        await client.$queryRawUnsafe('ALTER TABLE "Patient" ADD COLUMN "referringDoctorId" TEXT;');
      }
    }

    if (existingTables.has('SampleTest')) {
      const sampleTestCols: any = await client.$queryRawUnsafe('PRAGMA table_info(SampleTest);');
      const sampleTestColNames = Array.isArray(sampleTestCols) ? sampleTestCols.map((c: any) => c.name) : [];
      if (!sampleTestColNames.includes('crystals')) {
        await client.$queryRawUnsafe('ALTER TABLE "SampleTest" ADD COLUMN "crystals" TEXT;');
      }
      if (!sampleTestColNames.includes('modifiedById')) {
        await client.$queryRawUnsafe('ALTER TABLE "SampleTest" ADD COLUMN "modifiedById" TEXT;');
      }
      if (!sampleTestColNames.includes('modifiedAt')) {
        await client.$queryRawUnsafe('ALTER TABLE "SampleTest" ADD COLUMN "modifiedAt" DATETIME;');
      }
      if (!sampleTestColNames.includes('verifiedById')) {
        await client.$queryRawUnsafe('ALTER TABLE "SampleTest" ADD COLUMN "verifiedById" TEXT;');
      }
      if (!sampleTestColNames.includes('verifiedAt')) {
        await client.$queryRawUnsafe('ALTER TABLE "SampleTest" ADD COLUMN "verifiedAt" DATETIME;');
      }
    }

    if (existingTables.has('AuditLog')) {
      const auditCols: any = await client.$queryRawUnsafe('PRAGMA table_info(AuditLog);');
      const auditColNames = Array.isArray(auditCols) ? auditCols.map((c: any) => c.name) : [];
      if (!auditColNames.includes('prevHash')) {
        await client.$queryRawUnsafe('ALTER TABLE "AuditLog" ADD COLUMN "prevHash" TEXT;');
      }
      if (!auditColNames.includes('rowHash')) {
        await client.$queryRawUnsafe('ALTER TABLE "AuditLog" ADD COLUMN "rowHash" TEXT;');
      }
    }

    await client.$queryRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "Specialty" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "nameEn" TEXT NOT NULL,
        "nameAr" TEXT,
        "sortOrder" INTEGER NOT NULL DEFAULT 0,
        "isActive" BOOLEAN NOT NULL DEFAULT true,
        "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.$queryRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "TestGroup" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "specialtyId" TEXT NOT NULL,
        "nameEn" TEXT NOT NULL,
        "nameAr" TEXT,
        "sortOrder" INTEGER NOT NULL DEFAULT 0,
        "isActive" BOOLEAN NOT NULL DEFAULT true,
        "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "TestGroup_specialtyId_fkey" FOREIGN KEY ("specialtyId") REFERENCES "Specialty" ("id") ON DELETE CASCADE ON UPDATE CASCADE
      );
    `);

    await client.$queryRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "ReferenceRange" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "testId" TEXT NOT NULL,
        "label" TEXT NOT NULL,
        "sex" TEXT NOT NULL DEFAULT 'any',
        "ageMin" REAL,
        "ageMax" REAL,
        "ageUnit" TEXT NOT NULL DEFAULT 'years',
        "low" REAL,
        "high" REAL,
        "text" TEXT,
        "unit" TEXT,
        "note" TEXT,
        "source" TEXT,
        "sourceUrl" TEXT,
        "isUserEdited" BOOLEAN NOT NULL DEFAULT false,
        "sortOrder" INTEGER NOT NULL DEFAULT 0,
        "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "ReferenceRange_testId_fkey" FOREIGN KEY ("testId") REFERENCES "TestCatalog" ("id") ON DELETE CASCADE ON UPDATE CASCADE
      );
    `);

    touchMigrationProgress('running_scale_schema_migrations');
    const scaleReport = await withSqliteRetry(
      () => runScaleSchemaMigrations(client),
      'runScaleSchemaMigrations'
    );
    if (!scaleReport.skippedReason) {
      touchMigrationProgress('post_migration_analyze');
      try {
        await client.$queryRawUnsafe('PRAGMA analysis_limit = 400;');
        await withSqliteRetry(() => client.$executeRawUnsafe('ANALYZE "Sample";'), 'post-migration-analyze');
      } catch (analyzeErr: any) {
        console.warn('[Prisma SQLite] Post-migration ANALYZE notice:', analyzeErr?.message);
      } finally {
        try {
          await client.$queryRawUnsafe('PRAGMA analysis_limit = 0;');
        } catch {}
      }
      await client.$queryRawUnsafe(`PRAGMA user_version = ${CURRENT_SCHEMA_VERSION};`);
    }
    globalForPrisma.walInitError = null;
    globalForPrisma.walInitialized = true;
  } catch (migErr: any) {
    const errMsg = migErr?.message || String(migErr);
    globalForPrisma.walInitError = errMsg;
    globalForPrisma.walInitialized = false;
    console.error('[Prisma SQLite] Safe auto-migration failed (fail-closed):', errMsg);
    throw migErr;
  } finally {
    clearMigrationProgress();
    if (isBench) {
      const ms = Number(process.hrtime.bigint() - t0Mig) / 1e6;
      console.log(`⏱️ [BENCHMARK] migrations: ${ms.toFixed(2)}ms`);
    }
  }
  };

  globalForPrisma.walInitPromise = runInit()
    .then(async () => {
      if (globalForPrisma.walInitialized) {
        await startBackgroundRuntimeWorkers();
      }
    })
    .catch((err) => {
      releaseDbWriterLock();
      throw err;
    })
    .finally(() => {
      globalForPrisma.walInitPromise = null;
    });
  return globalForPrisma.walInitPromise;
}

export async function checkpointDbWAL(mode: 'PASSIVE' | 'TRUNCATE' = 'PASSIVE'): Promise<void> {
  if (!rawPrisma || isLegacyOrLanClient()) return;
  const safeMode = mode === 'TRUNCATE' ? 'TRUNCATE' : 'PASSIVE';
  try {
    await withSqliteRetry(
      () => rawPrisma.$queryRawUnsafe(`PRAGMA wal_checkpoint(${safeMode});`),
      `wal_checkpoint(${safeMode})`
    );
    console.log(`📦 [Prisma SQLite] WAL journal checkpointed (${safeMode}).`);
  } catch (error) {
    console.error(`[Prisma SQLite] Failed to checkpoint WAL journal (${safeMode}):`, error);
  }
}

export async function shutdownDbCleanly(): Promise<void> {
  if (globalForPrisma.shutdownPromise) {
    return globalForPrisma.shutdownPromise;
  }

  globalForPrisma.shutdownPromise = (async () => {
    try {
      await stopBackgroundRuntimeWorkers();
      if (rawPrisma && !isLegacyOrLanClient()) {
        const dbPath = globalForPrisma.prismaDbPath;
        const dbExists = dbPath ? fs.existsSync(dbPath) : false;
        if (globalForPrisma.walInitialized || dbExists) {
          try {
            const { runShutdownBackupIfOverdue } = await import('./backupScheduler');
            await runShutdownBackupIfOverdue(2500);
          } catch {}
          try {
            const { flushConfigLockSnapshot } = await import('./configLockSnapshot');
            await flushConfigLockSnapshot(rawPrisma);
          } catch (snapErr: any) {
            console.warn('[Prisma SQLite] ConfigLock shutdown flush notice:', snapErr?.message || snapErr);
          }
          try {
            await rawPrisma.$queryRawUnsafe('PRAGMA analysis_limit = 400;');
            await withSqliteRetry(() => rawPrisma.$queryRawUnsafe('PRAGMA optimize;'), 'shutdown-pragma-optimize');
          } catch {}
          await checkpointDbWAL('TRUNCATE');
        }
        await disconnectReadOnlyPrismaPool();
        try {
          const { closeAllArchiveClients } = await import('./archiveEngine');
          await closeAllArchiveClients();
        } catch {}
        try {
          await rawPrisma.$disconnect();
        } catch (err) {
          console.error('[Prisma SQLite] Error disconnecting PrismaClient:', err);
        }
        globalForPrisma.walInitialized = false;
        globalForPrisma.walInitPromise = null;
      }
    } finally {
      releaseDbWriterLock();
      globalForPrisma.shutdownPromise = null;
    }
  })();

  return globalForPrisma.shutdownPromise;
}
