import { PrismaClient } from '@prisma/client';
import path from 'path';
import fs from 'fs';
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

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  prismaDbPath?: string;
  walInitialized?: boolean;
  walInitError?: string | null;
  walInitPromise?: Promise<void> | null;
  shutdownPromise?: Promise<void> | null;
  backgroundWorkersStarted?: boolean;
};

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
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Sample_isDeleted_createdAt_idx" ON "Sample"("isDeleted", "createdAt" DESC);'
      );
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Sample_isDeleted_doctorId_idx" ON "Sample"("isDeleted", "doctorId");'
      );
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Sample_active_doctor_idx" ON "Sample"("isDeleted", "doctorId");'
      );
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Sample_pending_queue_idx" ON "Sample"("status", "createdAt" DESC) WHERE "isDeleted" = 0 AND "status" IN (\'RECEIVED\', \'IN_PROGRESS\', \'PENDING\');'
      );
      await client.$executeRawUnsafe(
        'DROP INDEX IF EXISTS "Sample_isDeleted_remainingAmount_idx";'
      );
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Sample_unpaid_debt_idx" ON "Sample"("remainingAmount") WHERE "isDeleted" = 0 AND "remainingAmount" > 0 AND "status" != \'REJECTED\';'
      );
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Sample_unpaid_createdAt_id_idx" ON "Sample"("createdAt" DESC, "id" DESC, "remainingAmount") WHERE "isDeleted" = 0 AND "remainingAmount" > 0 AND "status" != \'REJECTED\';'
      );
    }
    if (tables.has('SampleTest')) {
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "SampleTest_isCritical_sampleId_idx" ON "SampleTest"("isCritical", "sampleId") WHERE "isCritical" = 1;'
      );
    }
    if (tables.has('FinancialTransaction')) {
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "FinancialTransaction_sampleId_voucherNumber_idx" ON "FinancialTransaction"("sampleId", "voucherNumber");'
      );
    }
    if (tables.has('Patient')) {
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "Patient_isDeleted_createdAt_idx" ON "Patient"("isDeleted", "createdAt" DESC);'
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
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "DebtRecord_voucherNumber_idx" ON "DebtRecord"("voucherNumber");'
      );
    }
    if (tables.has('AuditLog')) {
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

    // Keep query planner statistics accurate without scanning gigabytes on first upgrade:
    // PRAGMA analysis_limit bounds ANALYZE to ~1,000 rows per index (<300ms even on 1.4GB DBs)
    // while populating sqlite_stat1 for every newly created/partial index.
    if (tables.size > 0) {
      try {
        await client.$queryRawUnsafe('PRAGMA analysis_limit = 1000;');
        await client.$executeRawUnsafe(tables.has('sqlite_stat1') ? 'ANALYZE "Sample";' : 'ANALYZE;');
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
    const [{ startRetentionScheduler }, { startOutboxWorker }] = await Promise.all([
      import('./retention'),
      import('./outboxWorker'),
    ]);

    if (!isSqlitePrimaryRuntime() || !globalForPrisma.walInitialized || globalForPrisma.shutdownPromise) {
      globalForPrisma.backgroundWorkersStarted = false;
      return;
    }

    startRetentionScheduler();
    startOutboxWorker();
  } catch (err: any) {
    globalForPrisma.backgroundWorkersStarted = false;
    console.warn('[Prisma SQLite] Background workers startup notice:', err?.message || err);
  }
}

async function stopBackgroundRuntimeWorkers(): Promise<void> {
  if (!globalForPrisma.backgroundWorkersStarted) {
    return;
  }
  globalForPrisma.backgroundWorkersStarted = false;
  try {
    const [{ stopRetentionScheduler }, { stopOutboxWorker }] = await Promise.all([
      import('./retention'),
      import('./outboxWorker'),
    ]);
    stopRetentionScheduler();
    stopOutboxWorker();
  } catch (err: any) {
    console.warn('[Prisma SQLite] Background workers stop notice:', err?.message || err);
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
    await acquireDbWriterLockWithWait(dbPath, 2500);

    const isBench = process.env.LABRYO_STARTUP_BENCHMARK === '1' || process.env.DEBUG_STARTUP_BENCHMARK === '1';
    const t0Pragmas = isBench ? process.hrtime.bigint() : BigInt(0);
    // Every PRAGMA MUST run via $queryRawUnsafe because SQLite PRAGMAs returning rows crash $executeRawUnsafe in Prisma 5.
    const pragmas = [
      'PRAGMA journal_mode = WAL;',
      'PRAGMA synchronous = FULL;',
      'PRAGMA foreign_keys = ON;',
      'PRAGMA busy_timeout = 15000;',
      'PRAGMA cache_size = -64000;',
      'PRAGMA mmap_size = 268435456;',
      'PRAGMA temp_store = MEMORY;',
    ];
    for (const p of pragmas) {
      await withSqliteRetry(() => client.$queryRawUnsafe(p), `initDbWAL:${p}`);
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

      // Session registry and performance indexes run whenever user_version < SCALE_SCHEMA_VERSION.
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
        "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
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
        "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    const scaleReport = await withSqliteRetry(
      () => runScaleSchemaMigrations(client),
      'runScaleSchemaMigrations'
    );
    if (!scaleReport.skippedReason) {
      try {
        await client.$queryRawUnsafe('PRAGMA analysis_limit = 1000;');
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
    console.error('[Prisma SQLite] Safe auto-migration failed:', errMsg);
  } finally {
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
            const { flushConfigLockSnapshot } = await import('./configLockSnapshot');
            await flushConfigLockSnapshot(rawPrisma);
          } catch (snapErr: any) {
            console.warn('[Prisma SQLite] ConfigLock shutdown flush notice:', snapErr?.message || snapErr);
          }
          await checkpointDbWAL('TRUNCATE');
        }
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
