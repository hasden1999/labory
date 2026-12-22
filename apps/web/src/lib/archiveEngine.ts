/**
 * Smart Tiered Annual Archiving Engine (Batch 5B)
 *
 * Keeps `lab.db` lean (~0.8–1.2 GB forever) while supporting unlimited patient history:
 * - ALWAYS kept live in `lab.db`: 100% of `Patient` rows + `patient_fts` trigram index
 *   (so every historical patient still appears in live Arabic search in <2 ms), all unpaid/open
 *   samples (`remainingAmount > 0` or non-terminal status), all `Debtor`/`DebtRecord`,
 *   `DailyFinancialSummary`, `DailyTestUsageSummary`, `TestCatalog`, `Settings`, `Staff`,
 *   `ReferringDoctor`, `InventoryItem`, and the lightweight `PatientArchiveIndex`.
 * - Archived per calendar year into `<DATA_DIR>/archives/archive_YYYY.db`:
 *   completed & fully settled (`remainingAmount <= 0`) historical `Sample` + `SampleTest` +
 *   `SampleTube` + `SampleHistogram` + sample-linked `FinancialTransaction` & `InventoryTransaction`
 *   (+ self-contained `PatientSnapshot` & `TestCatalogSnapshot` so archived reports render forever).
 * - Power-loss safe protocol: verify free space -> build `archive_YYYY.db.tmp` from read-only live
 *   connection -> verify `PRAGMA integrity_check === 'ok'` & exact row count parity -> streaming
 *   SHA-256 + `fsyncSync` + atomic rename -> optional secondaryBackupDir mirror -> ONLY THEN
 *   populate `PatientArchiveIndex`, delete archived rows in bounded batches, and run `incremental_vacuum`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { withSqliteRetry, SQLITE_TX_OPTIONS } from './sqliteLock';
import { writeFileAtomicDurable } from './atomicFile';
import { assertSufficientSpaceForBackup } from './diskSpaceMonitor';
import {
  recomputeDailyFinancialSummaries,
  recomputeDailyTestUsageSummaries,
  toEpochMs,
  toLocalDayString,
} from './dbMigration';
import { sanitizeHistograms, type CbcHistogramData } from './deviceEngine';
import {
  bumpEntityCountCacheEpoch,
  bumpFinancialCacheVersion,
  bumpSampleRepoCacheVersion,
  ensureDbReady,
  ensureReadOnlyDbReady,
  parseJsonSafe,
  toIsoString,
} from './repos/dbMode';
import { getSettingsSql } from './repos/settingsLicenseRepo';
import { recordAuditLogSql } from './repos/auditRepo';

export const DEFAULT_ARCHIVE_RETENTION_YEARS = 3;
export const MIN_ARCHIVE_RETENTION_YEARS = 2;
export const MAX_ARCHIVE_RETENTION_YEARS = 5;

const TERMINAL_ARCHIVABLE_STATUSES = ['DELIVERED', 'READY', 'COMPLETED', 'VERIFIED', 'REJECTED'] as const;
const ARCHIVE_POOL_MAX_OPEN = 4;

interface PooledArchiveClient {
  client: PrismaClient;
  filePath: string;
  sig: string;
  lastUsedAt: number;
}

const globalForArchive = globalThis as unknown as {
  __labryoArchivePool?: Map<string, PooledArchiveClient>;
};

function getArchivePool(): Map<string, PooledArchiveClient> {
  if (!globalForArchive.__labryoArchivePool) {
    globalForArchive.__labryoArchivePool = new Map();
  }
  return globalForArchive.__labryoArchivePool;
}

export function validateArchiveYear(rawYear: unknown): number {
  const n = typeof rawYear === 'number' ? rawYear : parseInt(String(rawYear ?? '').trim(), 10);
  if (!Number.isInteger(n) || n < 2000 || n > 2100) {
    throw new Error(`سنة الأرشيف غير صالحة: ${String(rawYear)}`);
  }
  return n;
}

export function resolveLiveDatabasePath(): string {
  const envUrl = process.env.DATABASE_URL || '';
  if (envUrl.startsWith('file:')) {
    return path.resolve(envUrl.replace(/^file:/, '').split('?')[0]);
  }
  const gPath = (globalThis as any).prismaDbPath;
  if (typeof gPath === 'string' && gPath.trim()) {
    return path.resolve(gPath);
  }
  if (process.env.LABRYO_DATA_DIR) {
    return path.resolve(process.env.LABRYO_DATA_DIR, 'lab.db');
  }
  return path.resolve(process.cwd(), 'prisma', 'lab.db');
}

export function resolveArchiveDir(): string {
  if (process.env.LABRYO_ARCHIVE_DIR && process.env.LABRYO_ARCHIVE_DIR.trim()) {
    return path.resolve(process.env.LABRYO_ARCHIVE_DIR.trim());
  }
  if (process.env.LABRYO_DATA_DIR && process.env.LABRYO_DATA_DIR.trim()) {
    return path.resolve(process.env.LABRYO_DATA_DIR.trim(), 'archives');
  }
  return path.join(path.dirname(resolveLiveDatabasePath()), 'archives');
}

export function getArchiveFilePath(year: number): string {
  const safeYear = validateArchiveYear(year);
  return path.join(resolveArchiveDir(), `archive_${safeYear}.db`);
}

export function getArchiveManifestPath(year: number): string {
  return `${getArchiveFilePath(year)}.sha256.json`;
}

function buildArchiveSqliteUrl(filePath: string, readOnly: boolean): string {
  const normalized = path.resolve(filePath).replace(/\\/g, '/');
  return readOnly
    ? `file:${normalized}?connection_limit=1&socket_timeout=15000&busy_timeout=10000`
    : `file:${normalized}?connection_limit=1&socket_timeout=600000&busy_timeout=30000`;
}

async function computeStreamingSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function fsyncFileBestEffort(filePath: string): void {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r+');
    fs.fsyncSync(fd);
  } catch {
    // Best-effort fsync
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

async function copyVerifiedArchive(srcPath: string, destPath: string, expectedHash: string): Promise<void> {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const tmpPath = `${destPath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.promises.copyFile(srcPath, tmpPath);
    fsyncFileBestEffort(tmpPath);
    if (await computeStreamingSha256(tmpPath) !== expectedHash) {
      throw new Error('تعذّر التحقق من تطابق الأرشيف');
    }
    fs.renameSync(tmpPath, destPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

async function evictArchiveClientForPath(filePath: string): Promise<void> {
  const pool = getArchivePool();
  const key = path.resolve(filePath);
  const existing = pool.get(key);
  if (existing) {
    pool.delete(key);
    try {
      await existing.client.$disconnect();
    } catch {}
  }
}

export async function closeAllArchiveClients(): Promise<void> {
  const pool = getArchivePool();
  const entries = Array.from(pool.values());
  pool.clear();
  for (const entry of entries) {
    try {
      await entry.client.$disconnect();
    } catch {}
  }
}

async function getArchiveReadOnlyClient(year: number): Promise<PrismaClient | null> {
  const safeYear = validateArchiveYear(year);
  const filePath = path.resolve(getArchiveFilePath(safeYear));
  if (!fs.existsSync(filePath)) return null;

  const stat = fs.statSync(filePath);
  if (stat.size < 100) return null;
  const sig = `${stat.size}:${Math.trunc(stat.mtimeMs)}`;

  const pool = getArchivePool();
  const existing = pool.get(filePath);
  if (existing && existing.sig === sig) {
    existing.lastUsedAt = Date.now();
    return existing.client;
  }
  if (existing) {
    await evictArchiveClientForPath(filePath);
  }

  // Enforce bounded LRU archive client pool
  if (pool.size >= ARCHIVE_POOL_MAX_OPEN) {
    let oldestKey: string | null = null;
    let oldestTs = Infinity;
    for (const [k, v] of Array.from(pool.entries())) {
      if (v.lastUsedAt < oldestTs) {
        oldestTs = v.lastUsedAt;
        oldestKey = k;
      }
    }
    if (oldestKey) {
      await evictArchiveClientForPath(oldestKey);
    }
  }

  const roClient = new PrismaClient({
    datasources: {
      db: { url: buildArchiveSqliteUrl(filePath, true) },
    },
    log: ['error'],
  });

  const mmapBytes = process.platform === 'win32' ? 0 : 134217728;
  await roClient.$queryRawUnsafe('PRAGMA query_only = ON;');
  await roClient.$queryRawUnsafe('PRAGMA busy_timeout = 10000;');
  await roClient.$queryRawUnsafe(`PRAGMA mmap_size = ${mmapBytes};`);
  await roClient.$queryRawUnsafe('PRAGMA temp_store = MEMORY;');

  pool.set(filePath, {
    client: roClient,
    filePath,
    sig,
    lastUsedAt: Date.now(),
  });
  return roClient;
}

async function ensureArchiveDbSchema(archClient: PrismaClient): Promise<void> {
  await archClient.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
  await archClient.$queryRawUnsafe('PRAGMA synchronous = NORMAL;');
  await archClient.$queryRawUnsafe('PRAGMA temp_store = MEMORY;');

  await archClient.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "ArchiveMeta" (
      "key" TEXT NOT NULL PRIMARY KEY,
      "valueJson" TEXT NOT NULL,
      "updatedAt" DATETIME NOT NULL
    );
  `);

  await archClient.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PatientSnapshot" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "name" TEXT,
      "phone" TEXT,
      "age" INTEGER,
      "ageMonths" INTEGER,
      "ageDays" INTEGER,
      "birthDate" DATETIME,
      "gender" TEXT,
      "referringDoctorName" TEXT,
      "companyName" TEXT,
      "address" TEXT
    );
  `);

  await archClient.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "TestCatalogSnapshot" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "code" TEXT,
      "name" TEXT,
      "arabicName" TEXT,
      "category" TEXT,
      "unit" TEXT,
      "refRangeLow" REAL,
      "refRangeHigh" REAL,
      "refRangeText" TEXT,
      "sampleType" TEXT,
      "specialtyId" TEXT,
      "groupId" TEXT
    );
  `);

  await archClient.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Sample" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "sampleNumber" INTEGER NOT NULL,
      "patientId" TEXT NOT NULL,
      "doctorId" TEXT,
      "referringDoctorName" TEXT,
      "companyName" TEXT,
      "doctorCommission" REAL NOT NULL DEFAULT 0,
      "status" TEXT NOT NULL,
      "isUrgent" BOOLEAN NOT NULL DEFAULT 0,
      "priceTotal" REAL NOT NULL DEFAULT 0,
      "discount" REAL NOT NULL DEFAULT 0,
      "discountPercent" REAL NOT NULL DEFAULT 0,
      "paidAmount" REAL NOT NULL DEFAULT 0,
      "remainingAmount" REAL NOT NULL DEFAULT 0,
      "paymentStatus" TEXT,
      "paymentMethod" TEXT,
      "notes" TEXT,
      "rejectionReason" TEXT,
      "rejectionNotes" TEXT,
      "rejectedAt" DATETIME,
      "rejectedBy" TEXT,
      "criticalCallLogsJson" TEXT,
      "createdById" TEXT,
      "collectionTime" DATETIME,
      "deliveredAt" DATETIME,
      "isDeleted" BOOLEAN NOT NULL DEFAULT 0,
      "deletedAt" DATETIME,
      "createdAt" DATETIME NOT NULL,
      "updatedAt" DATETIME,
      "printedAt" DATETIME,
      "printCount" INTEGER NOT NULL DEFAULT 0,
      "verifiedAt" DATETIME,
      "verifiedById" TEXT,
      "reportVersion" INTEGER NOT NULL DEFAULT 1,
      "lastAmendmentReason" TEXT,
      "patientAgeSnapshot" TEXT,
      "patientGenderSnapshot" TEXT,
      "clinicalContextJson" TEXT
    );
  `);

  // Backward-compatible additive columns for existing archive_YYYY.db files created prior to v153
  const sampleInfo = await archClient.$queryRawUnsafe<Array<{ name: string }>>('PRAGMA table_info("Sample");');
  const existingSampleCols = new Set((sampleInfo || []).map((c) => String(c.name)));
  const additiveArchiveSampleCols: Array<[string, string]> = [
    ['printedAt', 'DATETIME'],
    ['printCount', 'INTEGER NOT NULL DEFAULT 0'],
    ['verifiedAt', 'DATETIME'],
    ['verifiedById', 'TEXT'],
    ['reportVersion', 'INTEGER NOT NULL DEFAULT 1'],
    ['lastAmendmentReason', 'TEXT'],
    ['patientAgeSnapshot', 'TEXT'],
    ['patientGenderSnapshot', 'TEXT'],
    ['clinicalContextJson', 'TEXT'],
  ];
  for (const [colName, colDef] of additiveArchiveSampleCols) {
    if (!existingSampleCols.has(colName)) {
      await archClient.$executeRawUnsafe(`ALTER TABLE "Sample" ADD COLUMN "${colName}" ${colDef};`);
    }
  }

  await archClient.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "SampleAmendment" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "sampleId" TEXT NOT NULL,
      "version" INTEGER NOT NULL,
      "reason" TEXT NOT NULL,
      "previousSnapshotJson" TEXT NOT NULL,
      "changesJson" TEXT NOT NULL,
      "amendedById" TEXT,
      "amendedByName" TEXT,
      "createdAt" DATETIME
    );
  `);

  await archClient.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "SampleTest" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "sampleId" TEXT NOT NULL,
      "testId" TEXT NOT NULL,
      "resultValue" TEXT,
      "status" TEXT NOT NULL DEFAULT 'COMPLETED',
      "notes" TEXT,
      "isAbnormal" BOOLEAN NOT NULL DEFAULT 0,
      "isCritical" BOOLEAN NOT NULL DEFAULT 0,
      "interpretation" TEXT,
      "technicianNotes" TEXT,
      "crystals" TEXT,
      "includePrevious" BOOLEAN NOT NULL DEFAULT 1,
      "isCalculated" BOOLEAN NOT NULL DEFAULT 0,
      "isDirectOverride" BOOLEAN NOT NULL DEFAULT 0,
      "priceAtTime" REAL,
      "costAtTime" REAL,
      "refRangeLow" REAL,
      "refRangeHigh" REAL,
      "refRangeText" TEXT,
      "unit" TEXT,
      "isAutoImported" BOOLEAN NOT NULL DEFAULT 0,
      "importedFrom" TEXT,
      "importedAt" DATETIME,
      "enteredById" TEXT,
      "enteredAt" DATETIME,
      "modifiedById" TEXT,
      "modifiedAt" DATETIME,
      "verifiedById" TEXT,
      "verifiedAt" DATETIME,
      "createdAt" DATETIME
    );
  `);

  await archClient.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "SampleTube" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "sampleId" TEXT NOT NULL,
      "tubeSequence" INTEGER NOT NULL,
      "barcode" TEXT NOT NULL,
      "tubeCode" TEXT NOT NULL,
      "tubeLabel" TEXT NOT NULL,
      "departmentName" TEXT NOT NULL,
      "colorHex" TEXT,
      "testIdsJson" TEXT,
      "status" TEXT,
      "collectedAt" DATETIME,
      "collectedBy" TEXT,
      "receivedAt" DATETIME,
      "receivedBy" TEXT,
      "rejectedAt" DATETIME,
      "rejectedBy" TEXT,
      "rejectionReason" TEXT,
      "isRecollection" BOOLEAN NOT NULL DEFAULT 0,
      "parentTubeId" TEXT,
      "printCount" INTEGER NOT NULL DEFAULT 0,
      "lastPrintedAt" DATETIME,
      "notes" TEXT,
      "createdAt" DATETIME,
      "updatedAt" DATETIME
    );
  `);

  await archClient.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "SampleHistogram" (
      "sampleId" TEXT NOT NULL PRIMARY KEY,
      "payloadJson" TEXT NOT NULL,
      "createdAt" DATETIME,
      "updatedAt" DATETIME
    );
  `);

  await archClient.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "FinancialTransaction" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "voucherNumber" INTEGER,
      "type" TEXT NOT NULL,
      "category" TEXT,
      "amount" REAL NOT NULL,
      "paymentMethod" TEXT,
      "patientId" TEXT,
      "sampleId" TEXT,
      "debtorId" TEXT,
      "doctorId" TEXT,
      "createdById" TEXT,
      "description" TEXT,
      "notes" TEXT,
      "createdAt" DATETIME
    );
  `);

  await archClient.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "InventoryTransaction" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "itemId" TEXT NOT NULL,
      "type" TEXT NOT NULL,
      "quantity" REAL NOT NULL,
      "notes" TEXT,
      "relatedSampleTestId" TEXT,
      "lotId" TEXT,
      "reason" TEXT,
      "unitCost" REAL NOT NULL DEFAULT 0,
      "performedBy" TEXT,
      "sampleId" TEXT,
      "date" DATETIME
    );
  `);

  await archClient.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Archive_Sample_patientId_createdAt_idx" ON "Sample"("patientId", "createdAt" DESC);'
  );
  await archClient.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Archive_Sample_sampleNumber_idx" ON "Sample"("sampleNumber");'
  );
  await archClient.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Archive_SampleTest_sampleId_idx" ON "SampleTest"("sampleId");'
  );
  await archClient.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Archive_SampleTube_sampleId_idx" ON "SampleTube"("sampleId");'
  );
  await archClient.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Archive_FT_sampleId_idx" ON "FinancialTransaction"("sampleId");'
  );
  await archClient.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Archive_InvTx_sampleId_idx" ON "InventoryTransaction"("sampleId");'
  );
  await archClient.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Archive_SampleAmendment_sampleId_idx" ON "SampleAmendment"("sampleId", "version" DESC);'
  );
}

export interface ArchiveYearOptions {
  year: number;
  minRetentionYears?: number;
  allowRecentYearForTest?: boolean;
  skipPreArchiveBackup?: boolean;
  batchSize?: number;
}

export interface ArchiveYearReport {
  year: number;
  archivePath: string;
  sha256: string | null;
  secondaryArchivePath: string | null;
  archivedSamples: number;
  archivedSampleTests: number;
  archivedSampleTubes: number;
  archivedHistograms: number;
  archivedFinancialTransactions: number;
  archivedInventoryTransactions: number;
  skippedOpenOrUnpaidSamples: number;
  reclaimedVacuumAttempted: boolean;
  durationMs: number;
}

/**
 * Executes power-loss-safe Smart Tiered Annual Archiving for calendar year `YYYY`.
 * Never archives unpaid samples (`remainingAmount > 0`), active/incomplete samples, or `Patient` rows.
 */
export async function archiveYearData(options: ArchiveYearOptions): Promise<ArchiveYearReport> {
  const t0 = Date.now();
  const year = validateArchiveYear(options.year);
  const retentionYears = Math.max(
    MIN_ARCHIVE_RETENTION_YEARS,
    Math.min(MAX_ARCHIVE_RETENTION_YEARS, Math.trunc(options.minRetentionYears ?? DEFAULT_ARCHIVE_RETENTION_YEARS))
  );
  const currentYear = new Date().getFullYear();
  if (!options.allowRecentYearForTest && year > currentYear - retentionYears) {
    throw new Error(
      `لا يمكن أرشفة السنة ${year} لأن سياسة الاحتفاظ النشط هي ${retentionYears} سنوات على الأقل (أحدث سنة مؤهلة: ${currentYear - retentionYears})`
    );
  }

  const startMs = new Date(year, 0, 1, 0, 0, 0, 0).getTime();
  const endMs = new Date(year, 11, 31, 23, 59, 59, 999).getTime();
  const batchSize = Math.max(50, Math.min(500, Math.trunc(options.batchSize ?? 200)));

  const liveClient = await ensureDbReady();
  const roClient = await ensureReadOnlyDbReady();
  const archiveDir = resolveArchiveDir();
  const archivePath = getArchiveFilePath(year);
  const manifestPath = getArchiveManifestPath(year);

  const terminalListSql = TERMINAL_ARCHIVABLE_STATUSES.map((s) => `'${s}'`).join(', ');

  // 1. Identify eligible settled samples vs skipped unpaid/open samples
  const [eligibleRows, skippedCountRows] = await withSqliteRetry(
    () =>
      Promise.all([
        roClient.$queryRawUnsafe<
          Array<{ id: string; sampleNumber: number; patientId: string; createdAt: number | string }>
        >(
          `SELECT "id", "sampleNumber", "patientId", "createdAt"
           FROM "Sample"
           WHERE "isDeleted" = 0
             AND "remainingAmount" <= 0
             AND "status" IN (${terminalListSql})
             AND "createdAt" >= ? AND "createdAt" <= ?
           ORDER BY "createdAt" ASC, "id" ASC;`,
          startMs,
          endMs
        ),
        roClient.$queryRawUnsafe<Array<{ cnt: number | bigint }>>(
          `SELECT COUNT(*) AS cnt
           FROM "Sample"
           WHERE "isDeleted" = 0
             AND ("remainingAmount" > 0 OR "status" NOT IN (${terminalListSql}))
             AND "createdAt" >= ? AND "createdAt" <= ?;`,
          startMs,
          endMs
        ),
      ]),
    `archive-scan-${year}`
  );

  const skippedOpenOrUnpaidSamples = Number(skippedCountRows?.[0]?.cnt || 0);
  const eligibleIds = (eligibleRows || []).map((r) => String(r.id));

  if (eligibleIds.length === 0) {
    return {
      year,
      archivePath,
      sha256: fs.existsSync(archivePath) ? await computeStreamingSha256(archivePath) : null,
      secondaryArchivePath: null,
      archivedSamples: 0,
      archivedSampleTests: 0,
      archivedSampleTubes: 0,
      archivedHistograms: 0,
      archivedFinancialTransactions: 0,
      archivedInventoryTransactions: 0,
      skippedOpenOrUnpaidSamples,
      reclaimedVacuumAttempted: false,
      durationMs: Math.max(0, Date.now() - t0),
    };
  }

  // 2. Ensure daily financial & test profitability summaries for all affected days are persisted BEFORE deleting live rows
  const affectedDays = Array.from(
    new Set(
      (eligibleRows || [])
        .map((r) => {
          const ms = toEpochMs(r.createdAt);
          return ms !== null ? toLocalDayString(ms) : '';
        })
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    )
  );
  if (affectedDays.length > 0) {
    await recomputeDailyFinancialSummaries(liveClient, affectedDays);
    await recomputeDailyTestUsageSummaries(liveClient, affectedDays);
  }

  // 3. Verify free disk space + optional preventive .labbak backup
  fs.mkdirSync(archiveDir, { recursive: true });
  const liveDbPath = resolveLiveDatabasePath();
  await assertSufficientSpaceForBackup(liveDbPath, archiveDir);

  if (!options.skipPreArchiveBackup) {
    try {
      const { createBackupSnapshotUnified } = await import('./backupEngine');
      await createBackupSnapshotUnified({ label: `pre_archive_${year}`, encrypt: true });
    } catch (bakErr: any) {
      throw new Error(`فشل أخذ النسخة الاحتياطية الوقائية قبل الأرشفة: ${bakErr?.message || bakErr}`);
    }
  }

  // 4. Build archive_YYYY.db.tmp safely (merging existing archive_YYYY.db if present)
  await evictArchiveClientForPath(archivePath);
  const tmpPath = `${archivePath}.${process.pid}.${Date.now()}.tmp`;
  if (fs.existsSync(archivePath)) {
    fs.copyFileSync(archivePath, tmpPath);
  }

  const archClient = new PrismaClient({
    datasources: { db: { url: buildArchiveSqliteUrl(tmpPath, false) } },
    log: ['error'],
  });

  let archivedSampleTests = 0;
  let archivedSampleTubes = 0;
  let archivedHistograms = 0;
  let archivedFinancialTransactions = 0;
  let archivedInventoryTransactions = 0;
  const archiveIndexRows: Array<{
    sampleId: string;
    patientId: string;
    sampleNumber: number;
    sampleDateMs: number;
    testsCount: number;
    summaryPreview: string;
  }> = [];

  try {
    await ensureArchiveDbSchema(archClient);

    const seenPatientIds = new Set<string>();
    const seenTestIds = new Set<string>();

    for (let offset = 0; offset < eligibleIds.length; offset += batchSize) {
      const batchIds = eligibleIds.slice(offset, offset + batchSize);
      const ph = batchIds.map(() => '?').join(',');

      const [samples, sampleTests, sampleTubes, sampleHistograms, sampleAmendments, finTxs, invTxs] =
        await withSqliteRetry(
          () =>
            Promise.all([
              roClient.$queryRawUnsafe<Array<any>>(
                `SELECT * FROM "Sample" WHERE "id" IN (${ph});`,
                ...batchIds
              ),
              roClient.$queryRawUnsafe<Array<any>>(
                `SELECT * FROM "SampleTest" WHERE "sampleId" IN (${ph});`,
                ...batchIds
              ),
              roClient.$queryRawUnsafe<Array<any>>(
                `SELECT * FROM "SampleTube" WHERE "sampleId" IN (${ph});`,
                ...batchIds
              ),
              roClient.$queryRawUnsafe<Array<any>>(
                `SELECT * FROM "SampleHistogram" WHERE "sampleId" IN (${ph});`,
                ...batchIds
              ),
              roClient
                .$queryRawUnsafe<Array<any>>(
                  `SELECT * FROM "SampleAmendment" WHERE "sampleId" IN (${ph});`,
                  ...batchIds
                )
                .catch(() => []),
              roClient.$queryRawUnsafe<Array<any>>(
                `SELECT * FROM "FinancialTransaction" WHERE "sampleId" IN (${ph});`,
                ...batchIds
              ),
              roClient.$queryRawUnsafe<Array<any>>(
                `SELECT * FROM "InventoryTransaction" WHERE "sampleId" IN (${ph});`,
                ...batchIds
              ),
            ]),
          `archive-read-batch-${year}-${offset}`
        );

      const newPatIds = Array.from(
        new Set(
          (samples || [])
            .map((s) => String(s.patientId || ''))
            .filter((pid) => pid && !seenPatientIds.has(pid))
        )
      );
      const newTestIds = Array.from(
        new Set(
          (sampleTests || [])
            .map((st) => String(st.testId || ''))
            .filter((tid) => tid && !seenTestIds.has(tid))
        )
      );

      const [patRows, catRows] = await Promise.all([
        newPatIds.length > 0
          ? roClient.$queryRawUnsafe<Array<any>>(
              `SELECT "id","name","phone","age","ageMonths","ageDays","birthDate","gender","referringDoctorName","companyName","address"
               FROM "Patient" WHERE "id" IN (${newPatIds.map(() => '?').join(',')});`,
              ...newPatIds
            )
          : Promise.resolve([]),
        newTestIds.length > 0
          ? roClient.$queryRawUnsafe<Array<any>>(
              `SELECT "id","code","name","arabicName","category","unit","refRangeLow","refRangeHigh","refRangeText","sampleType","specialtyId","groupId"
               FROM "TestCatalog" WHERE "id" IN (${newTestIds.map(() => '?').join(',')});`,
              ...newTestIds
            )
          : Promise.resolve([]),
      ]);

      const testLabelById = new Map<string, string>();
      for (const c of catRows || []) {
        seenTestIds.add(String(c.id));
        testLabelById.set(String(c.id), String(c.code || c.name || c.id));
      }
      // Also look up labels for already-seen testIds if needed for preview
      const missingLabelIds = Array.from(
        new Set(
          (sampleTests || [])
            .map((st) => String(st.testId || ''))
            .filter((tid) => tid && !testLabelById.has(tid))
        )
      );
      if (missingLabelIds.length > 0) {
        const extraLabels = await roClient.$queryRawUnsafe<Array<{ id: string; code: string | null; name: string }>>(
          `SELECT "id","code","name" FROM "TestCatalog" WHERE "id" IN (${missingLabelIds.map(() => '?').join(',')});`,
          ...missingLabelIds
        );
        for (const c of extraLabels || []) {
          testLabelById.set(String(c.id), String(c.code || c.name || c.id));
        }
      }

      const testsBySample = new Map<string, Array<any>>();
      for (const st of sampleTests || []) {
        const sid = String(st.sampleId);
        const list = testsBySample.get(sid) || [];
        list.push(st);
        testsBySample.set(sid, list);
      }

      await archClient.$transaction(
        async (tx) => {
          for (const p of patRows || []) {
            seenPatientIds.add(String(p.id));
            await tx.$executeRawUnsafe(
              `INSERT OR REPLACE INTO "PatientSnapshot"
               ("id","name","phone","age","ageMonths","ageDays","birthDate","gender","referringDoctorName","companyName","address")
               VALUES (?,?,?,?,?,?,?,?,?,?,?);`,
              p.id,
              p.name ?? null,
              p.phone ?? null,
              p.age ?? null,
              p.ageMonths ?? null,
              p.ageDays ?? null,
              toEpochMs(p.birthDate),
              p.gender ?? null,
              p.referringDoctorName ?? null,
              p.companyName ?? null,
              p.address ?? null
            );
          }

          for (const c of catRows || []) {
            await tx.$executeRawUnsafe(
              `INSERT OR REPLACE INTO "TestCatalogSnapshot"
               ("id","code","name","arabicName","category","unit","refRangeLow","refRangeHigh","refRangeText","sampleType","specialtyId","groupId")
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?);`,
              c.id,
              c.code ?? null,
              c.name ?? null,
              c.arabicName ?? null,
              c.category ?? null,
              c.unit ?? null,
              c.refRangeLow ?? null,
              c.refRangeHigh ?? null,
              c.refRangeText ?? null,
              c.sampleType ?? null,
              c.specialtyId ?? null,
              c.groupId ?? null
            );
          }

          for (const s of samples || []) {
            const createdMs = toEpochMs(s.createdAt) ?? startMs;
            await tx.$executeRawUnsafe(
              `INSERT OR REPLACE INTO "Sample" (
                 "id","sampleNumber","patientId","doctorId","referringDoctorName","companyName",
                 "doctorCommission","status","isUrgent","priceTotal","discount","discountPercent",
                 "paidAmount","remainingAmount","paymentStatus","paymentMethod","notes",
                 "rejectionReason","rejectionNotes","rejectedAt","rejectedBy","criticalCallLogsJson",
                 "createdById","collectionTime","deliveredAt","isDeleted","deletedAt","createdAt","updatedAt",
                 "printedAt","printCount","verifiedAt","verifiedById","reportVersion",
                 "lastAmendmentReason","patientAgeSnapshot","patientGenderSnapshot","clinicalContextJson"
               ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?);`,
              s.id,
              Number(s.sampleNumber),
              s.patientId,
              s.doctorId ?? null,
              s.referringDoctorName ?? null,
              s.companyName ?? null,
              Number(s.doctorCommission || 0),
              String(s.status || 'DELIVERED'),
              s.isUrgent ? 1 : 0,
              Number(s.priceTotal || 0),
              Number(s.discount || 0),
              Number(s.discountPercent || 0),
              Number(s.paidAmount || 0),
              Number(s.remainingAmount || 0),
              s.paymentStatus ?? null,
              s.paymentMethod ?? null,
              s.notes ?? null,
              s.rejectionReason ?? null,
              s.rejectionNotes ?? null,
              toEpochMs(s.rejectedAt),
              s.rejectedBy ?? null,
              s.criticalCallLogsJson ?? null,
              s.createdById ?? null,
              toEpochMs(s.collectionTime),
              toEpochMs(s.deliveredAt),
              s.isDeleted ? 1 : 0,
              toEpochMs(s.deletedAt),
              createdMs,
              toEpochMs(s.updatedAt),
              toEpochMs(s.printedAt),
              Number(s.printCount || 0),
              toEpochMs(s.verifiedAt),
              s.verifiedById ?? null,
              Number(s.reportVersion || 1),
              s.lastAmendmentReason ?? null,
              s.patientAgeSnapshot ?? null,
              s.patientGenderSnapshot ?? null,
              s.clinicalContextJson ?? null
            );

            const stList = testsBySample.get(String(s.id)) || [];
            const labels = stList
              .map((x) => testLabelById.get(String(x.testId)) || String(x.testId))
              .filter(Boolean);
            const preview =
              labels.length <= 6
                ? labels.join(', ')
                : `${labels.slice(0, 6).join(', ')} (+${labels.length - 6})`;
            archiveIndexRows.push({
              sampleId: String(s.id),
              patientId: String(s.patientId),
              sampleNumber: Number(s.sampleNumber),
              sampleDateMs: createdMs,
              testsCount: stList.length,
              summaryPreview: preview.slice(0, 180),
            });
          }

          for (const st of sampleTests || []) {
            await tx.$executeRawUnsafe(
              `INSERT OR REPLACE INTO "SampleTest" (
                 "id","sampleId","testId","resultValue","status","notes","isAbnormal","isCritical",
                 "interpretation","technicianNotes","crystals","includePrevious","isCalculated",
                 "isDirectOverride","priceAtTime","costAtTime","refRangeLow","refRangeHigh",
                 "refRangeText","unit","isAutoImported","importedFrom","importedAt","enteredById",
                 "enteredAt","modifiedById","modifiedAt","verifiedById","verifiedAt","createdAt"
               ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?);`,
              st.id,
              st.sampleId,
              st.testId,
              st.resultValue ?? null,
              String(st.status || 'COMPLETED'),
              st.notes ?? null,
              st.isAbnormal ? 1 : 0,
              st.isCritical ? 1 : 0,
              st.interpretation ?? null,
              st.technicianNotes ?? null,
              st.crystals ?? null,
              st.includePrevious === 0 || st.includePrevious === false ? 0 : 1,
              st.isCalculated ? 1 : 0,
              st.isDirectOverride ? 1 : 0,
              st.priceAtTime ?? null,
              st.costAtTime ?? null,
              st.refRangeLow ?? null,
              st.refRangeHigh ?? null,
              st.refRangeText ?? null,
              st.unit ?? null,
              st.isAutoImported ? 1 : 0,
              st.importedFrom ?? null,
              toEpochMs(st.importedAt),
              st.enteredById ?? null,
              toEpochMs(st.enteredAt),
              st.modifiedById ?? null,
              toEpochMs(st.modifiedAt),
              st.verifiedById ?? null,
              toEpochMs(st.verifiedAt),
              toEpochMs(st.createdAt)
            );
            archivedSampleTests += 1;
          }

          for (const tb of sampleTubes || []) {
            await tx.$executeRawUnsafe(
              `INSERT OR REPLACE INTO "SampleTube" (
                 "id","sampleId","tubeSequence","barcode","tubeCode","tubeLabel","departmentName",
                 "colorHex","testIdsJson","status","collectedAt","collectedBy","receivedAt",
                 "receivedBy","rejectedAt","rejectedBy","rejectionReason","isRecollection",
                 "parentTubeId","printCount","lastPrintedAt","notes","createdAt","updatedAt"
               ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?);`,
              tb.id,
              tb.sampleId,
              Number(tb.tubeSequence || 1),
              String(tb.barcode || ''),
              String(tb.tubeCode || ''),
              String(tb.tubeLabel || ''),
              String(tb.departmentName || ''),
              tb.colorHex ?? null,
              tb.testIdsJson ?? '[]',
              tb.status ?? 'COLLECTED',
              toEpochMs(tb.collectedAt),
              tb.collectedBy ?? null,
              toEpochMs(tb.receivedAt),
              tb.receivedBy ?? null,
              toEpochMs(tb.rejectedAt),
              tb.rejectedBy ?? null,
              tb.rejectionReason ?? null,
              tb.isRecollection ? 1 : 0,
              tb.parentTubeId ?? null,
              Number(tb.printCount || 0),
              toEpochMs(tb.lastPrintedAt),
              tb.notes ?? null,
              toEpochMs(tb.createdAt),
              toEpochMs(tb.updatedAt)
            );
            archivedSampleTubes += 1;
          }

          for (const h of sampleHistograms || []) {
            await tx.$executeRawUnsafe(
              `INSERT OR REPLACE INTO "SampleHistogram" ("sampleId","payloadJson","createdAt","updatedAt")
               VALUES (?,?,?,?);`,
              h.sampleId,
              String(h.payloadJson || '{}'),
              toEpochMs(h.createdAt),
              toEpochMs(h.updatedAt)
            );
            archivedHistograms += 1;
          }

          for (const am of sampleAmendments || []) {
            await tx.$executeRawUnsafe(
              `INSERT OR REPLACE INTO "SampleAmendment" (
                 "id","sampleId","version","reason","previousSnapshotJson","changesJson",
                 "amendedById","amendedByName","createdAt"
               ) VALUES (?,?,?,?,?,?,?,?,?);`,
              am.id,
              am.sampleId,
              Number(am.version || 2),
              String(am.reason || ''),
              String(am.previousSnapshotJson || '{}'),
              String(am.changesJson || '[]'),
              am.amendedById ?? null,
              am.amendedByName ?? null,
              toEpochMs(am.createdAt)
            );
          }

          for (const ft of finTxs || []) {
            await tx.$executeRawUnsafe(
              `INSERT OR REPLACE INTO "FinancialTransaction" (
                 "id","voucherNumber","type","category","amount","paymentMethod","patientId",
                 "sampleId","debtorId","doctorId","createdById","description","notes","createdAt"
               ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?);`,
              ft.id,
              ft.voucherNumber ?? null,
              String(ft.type || ''),
              ft.category ?? null,
              Number(ft.amount || 0),
              ft.paymentMethod ?? null,
              ft.patientId ?? null,
              ft.sampleId ?? null,
              ft.debtorId ?? null,
              ft.doctorId ?? null,
              ft.createdById ?? null,
              ft.description ?? null,
              ft.notes ?? null,
              toEpochMs(ft.createdAt)
            );
            archivedFinancialTransactions += 1;
          }

          for (const it of invTxs || []) {
            await tx.$executeRawUnsafe(
              `INSERT OR REPLACE INTO "InventoryTransaction" (
                 "id","itemId","type","quantity","notes","relatedSampleTestId","lotId",
                 "reason","unitCost","performedBy","sampleId","date"
               ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?);`,
              it.id,
              it.itemId,
              String(it.type || ''),
              Number(it.quantity || 0),
              it.notes ?? null,
              it.relatedSampleTestId ?? null,
              it.lotId ?? null,
              it.reason ?? null,
              Number(it.unitCost || 0),
              it.performedBy ?? null,
              it.sampleId ?? null,
              toEpochMs(it.date)
            );
            archivedInventoryTransactions += 1;
          }
        },
        { maxWait: 15000, timeout: 120000 }
      );
    }

    // 5. Mandatory integrity_check + exact row-count parity BEFORE committing swap or deleting live rows
    const icRows = await archClient.$queryRawUnsafe<Array<{ integrity_check?: string }>>(
      'PRAGMA integrity_check;'
    );
    const icValue = String(icRows?.[0]?.integrity_check || '').toLowerCase();
    if (icValue !== 'ok') {
      throw new Error(`فشل فحص سلامة ملف الأرشيف (PRAGMA integrity_check = ${icValue})`);
    }

    let verifiedSampleCount = 0;
    for (let i = 0; i < eligibleIds.length; i += 400) {
      const slice = eligibleIds.slice(i, i + 400);
      const cntRows = await archClient.$queryRawUnsafe<Array<{ cnt: number | bigint }>>(
        `SELECT COUNT(*) AS cnt FROM "Sample" WHERE "id" IN (${slice.map(() => '?').join(',')});`,
        ...slice
      );
      verifiedSampleCount += Number(cntRows?.[0]?.cnt || 0);
    }
    if (verifiedSampleCount !== eligibleIds.length) {
      throw new Error(
        `عدم تطابق عدد العينات المؤرشفة (${verifiedSampleCount} !== ${eligibleIds.length}) — تم إلغاء الحذف لحماية البيانات`
      );
    }

    const totalArchSamplesRow = await archClient.$queryRawUnsafe<Array<{ cnt: number | bigint }>>(
      'SELECT COUNT(*) AS cnt FROM "Sample";'
    );
    await archClient.$executeRawUnsafe(
      `INSERT OR REPLACE INTO "ArchiveMeta" ("key","valueJson","updatedAt") VALUES (?,?,?);`,
      'summary',
      JSON.stringify({
        year,
        totalSamples: Number(totalArchSamplesRow?.[0]?.cnt || verifiedSampleCount),
        lastArchivedAt: new Date().toISOString(),
      }),
      Date.now()
    );

    await archClient.$queryRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE);');
    await archClient.$queryRawUnsafe('PRAGMA journal_mode = DELETE;');
  } catch (err) {
    try {
      await archClient.$disconnect();
    } catch {}
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        if (fs.existsSync(`${tmpPath}${suffix}`)) fs.unlinkSync(`${tmpPath}${suffix}`);
      } catch {}
    }
    throw err;
  }

  await archClient.$disconnect();
  for (const suffix of ['-wal', '-shm']) {
    try {
      if (fs.existsSync(`${tmpPath}${suffix}`)) fs.unlinkSync(`${tmpPath}${suffix}`);
    } catch {}
  }

  // 6. Streaming SHA-256 + fsync + atomic rename
  fsyncFileBestEffort(tmpPath);
  const sha256 = await computeStreamingSha256(tmpPath);
  const archiveSizeBytes = fs.statSync(tmpPath).size;

  const manifestObj = {
    year,
    fileName: path.basename(archivePath),
    sha256,
    sizeBytes: archiveSizeBytes,
    archivedSamplesInRun: eligibleIds.length,
    updatedAt: new Date().toISOString(),
  };
  const manifestText = JSON.stringify(manifestObj, null, 2);

  // When a mirror is configured, verify it before publishing or removing live rows.
  let secondaryArchivePath: string | null = null;
  try {
    const settings = await getSettingsSql();
    const secDir = process.env.LABRYO_SECONDARY_BACKUP_DIR?.trim() ||
      String((settings as any)?.secondaryBackupDir || '').trim();
    if (secDir) {
      const targetSecArchive = path.join(secDir, 'archives', path.basename(archivePath));
      if (path.resolve(targetSecArchive).toLowerCase() === path.resolve(archivePath).toLowerCase()) {
        throw new Error('تطابق مسار الأرشيف مع المسار المحلي');
      }
      await copyVerifiedArchive(tmpPath, targetSecArchive, sha256);
      writeFileAtomicDurable(`${targetSecArchive}.sha256.json`, manifestText);
      secondaryArchivePath = targetSecArchive;
    }
  } catch (secErr: any) {
    await fs.promises.unlink(tmpPath).catch(() => {});
    console.warn('[ArchiveEngine] Secondary archive copy failed:', secErr?.message || secErr);
    throw new Error('تعذّر تأكيد نسخة الأرشيف الثانوية. لم تُحذف الزيارات الأصلية. تحقق من الوجهة وأعد المحاولة.');
  }
  fs.renameSync(tmpPath, archivePath);
  writeFileAtomicDurable(manifestPath, manifestText);

  // 7. ONLY NOW populate PatientArchiveIndex & delete archived rows from live lab.db in bounded batches
  const nowMs = Date.now();
  for (let offset = 0; offset < archiveIndexRows.length; offset += batchSize) {
    const batchIdx = archiveIndexRows.slice(offset, offset + batchSize);
    const batchIds = batchIdx.map((b) => b.sampleId);
    const ph = batchIds.map(() => '?').join(',');

    await withSqliteRetry(
      () =>
        liveClient.$transaction(
          async (tx) => {
            for (const row of batchIdx) {
              await tx.$executeRawUnsafe(
                `INSERT INTO "PatientArchiveIndex" (
                   "id","patientId","sampleId","sampleNumber","archiveYear","sampleDate","testsCount","summaryPreview","archivedAt"
                 ) VALUES (?,?,?,?,?,?,?,?,?)
                 ON CONFLICT("sampleId") DO UPDATE SET
                   "archiveYear" = excluded."archiveYear",
                   "testsCount" = excluded."testsCount",
                   "summaryPreview" = excluded."summaryPreview",
                   "archivedAt" = excluded."archivedAt";`,
                `archidx-${row.sampleId}`,
                row.patientId,
                row.sampleId,
                row.sampleNumber,
                year,
                row.sampleDateMs,
                row.testsCount,
                row.summaryPreview,
                nowMs
              );
            }

            // Delete ONLY sample-linked FinancialTransaction, InventoryTransaction, and Sample (cascades SampleTest/Tube/Histogram)
            await tx.$executeRawUnsafe(
              `DELETE FROM "FinancialTransaction" WHERE "sampleId" IN (${ph});`,
              ...batchIds
            );
            await tx.$executeRawUnsafe(
              `DELETE FROM "InventoryTransaction" WHERE "sampleId" IN (${ph});`,
              ...batchIds
            );
            await tx.$executeRawUnsafe(
              `DELETE FROM "Sample" WHERE "id" IN (${ph});`,
              ...batchIds
            );
          },
          SQLITE_TX_OPTIONS
        ),
      `archive-live-prune-${year}-${offset}`
    );
  }

  // 8. Reclaim freed pages incrementally + refresh planner stats + invalidate caches
  let reclaimedVacuumAttempted = false;
  try {
    const avRows: any[] = await liveClient.$queryRawUnsafe('PRAGMA auto_vacuum;');
    if (Number(avRows?.[0]?.auto_vacuum ?? 0) === 2) {
      await withSqliteRetry(
        () => liveClient.$queryRawUnsafe('PRAGMA incremental_vacuum(1000);'),
        'archive-incremental-vacuum'
      );
      reclaimedVacuumAttempted = true;
    }
    await liveClient.$queryRawUnsafe('PRAGMA analysis_limit = 400;');
    await withSqliteRetry(() => liveClient.$queryRawUnsafe('PRAGMA optimize;'), 'archive-pragma-optimize');
  } catch {}

  bumpEntityCountCacheEpoch();
  bumpSampleRepoCacheVersion();
  bumpFinancialCacheVersion();

  await recordAuditLogSql({
    action: 'ARCHIVE',
    entity: 'ARCHIVE',
    entityId: String(year),
    details: {
      summary: `أرشفة السنة ${year}: ${eligibleIds.length} عينة مسدّدة ومكتملة إلى archive_${year}.db`,
      year,
      archivedSamples: eligibleIds.length,
      archivedSampleTests,
      skippedOpenOrUnpaidSamples,
      sha256,
    },
  });

  return {
    year,
    archivePath,
    sha256,
    secondaryArchivePath,
    archivedSamples: eligibleIds.length,
    archivedSampleTests,
    archivedSampleTubes,
    archivedHistograms,
    archivedFinancialTransactions,
    archivedInventoryTransactions,
    skippedOpenOrUnpaidSamples,
    reclaimedVacuumAttempted,
    durationMs: Math.max(0, Date.now() - t0),
  };
}

/**
 * Lists a patient's archived visits directly from live `PatientArchiveIndex` (<1 ms, zero archive I/O).
 */
export async function getPatientArchivedSamplesSql(patientId: string): Promise<{
  patientId: string;
  totalArchived: number;
  years: number[];
  archivedVisits: Array<{
    id: string;
    sampleId: string;
    sampleNumber: number;
    archiveYear: number;
    sampleDate: string;
    testsCount: number;
    summaryPreview: string;
    archivedAt: string;
    printUrl: string;
  }>;
}> {
  const safePatientId = String(patientId || '').trim();
  if (!safePatientId) {
    return { patientId: '', totalArchived: 0, years: [], archivedVisits: [] };
  }

  const client = await ensureReadOnlyDbReady();
  const rows = await withSqliteRetry(
    () =>
      client.patientArchiveIndex.findMany({
        where: { patientId: safePatientId },
        orderBy: { sampleDate: 'desc' },
      }),
    'archive-patient-index-list'
  );

  const yearsSet = new Set<number>();
  const archivedVisits = (rows || []).map((r) => {
    const yr = Number(r.archiveYear);
    yearsSet.add(yr);
    return {
      id: String(r.id),
      sampleId: String(r.sampleId),
      sampleNumber: Number(r.sampleNumber),
      archiveYear: yr,
      sampleDate: toIsoString(r.sampleDate) || new Date().toISOString(),
      testsCount: Number(r.testsCount || 0),
      summaryPreview: String(r.summaryPreview || ''),
      archivedAt: toIsoString(r.archivedAt) || new Date().toISOString(),
      printUrl: `/api/samples/${encodeURIComponent(String(r.sampleId))}/print?archiveYear=${yr}`,
    };
  });

  return {
    patientId: safePatientId,
    totalArchived: archivedVisits.length,
    years: Array.from(yearsSet).sort((a, b) => b - a),
    archivedVisits,
  };
}

/**
 * Looks up a single archived sample + its tests + CBC histogram from `archive_YYYY.db` in strict READ-ONLY mode (<20 ms).
 */
export async function lookupArchivedSampleSql(
  sampleIdOrNumber: string,
  explicitArchiveYear?: number | string | null
): Promise<{
  sample: any;
  histogram: CbcHistogramData | null;
  archiveYear: number;
  isArchived: true;
} | null> {
  const key = String(sampleIdOrNumber || '').trim();
  if (!key) return null;

  const liveRo = await ensureReadOnlyDbReady();
  let resolvedYear: number | null =
    explicitArchiveYear !== undefined && explicitArchiveYear !== null && String(explicitArchiveYear).trim() !== ''
      ? validateArchiveYear(explicitArchiveYear)
      : null;
  let resolvedSampleId: string | null = null;

  if (resolvedYear === null) {
    const numericKey = /^\d+$/.test(key.replace(/^#/, '')) ? parseInt(key.replace(/^#/, ''), 10) : null;
    const idxRow = await withSqliteRetry(
      () =>
        liveRo.patientArchiveIndex.findFirst({
          where: numericKey !== null ? { OR: [{ sampleId: key }, { sampleNumber: numericKey }] } : { sampleId: key },
        }),
      'archive-resolve-year'
    );
    if (!idxRow) return null;
    resolvedYear = Number(idxRow.archiveYear);
    resolvedSampleId = String(idxRow.sampleId);
  }

  const archClient = await getArchiveReadOnlyClient(resolvedYear);
  if (!archClient) return null;

  const numericKey = /^\d+$/.test(key.replace(/^#/, '')) ? parseInt(key.replace(/^#/, ''), 10) : null;
  const sampleRows = await archClient.$queryRawUnsafe<Array<any>>(
    resolvedSampleId
      ? 'SELECT * FROM "Sample" WHERE "id" = ? LIMIT 1;'
      : numericKey !== null
        ? 'SELECT * FROM "Sample" WHERE "id" = ? OR "sampleNumber" = ? LIMIT 1;'
        : 'SELECT * FROM "Sample" WHERE "id" = ? LIMIT 1;',
    ...(resolvedSampleId ? [resolvedSampleId] : numericKey !== null ? [key, numericKey] : [key])
  );
  const s = sampleRows?.[0];
  if (!s) return null;

  const [testRows, histRows, amendmentRows, patSnapRows, livePat, liveDoctor] = await Promise.all([
    archClient.$queryRawUnsafe<Array<any>>(
      'SELECT * FROM "SampleTest" WHERE "sampleId" = ? ORDER BY rowid ASC;',
      String(s.id)
    ),
    archClient.$queryRawUnsafe<Array<{ payloadJson: string }>>(
      'SELECT "payloadJson" FROM "SampleHistogram" WHERE "sampleId" = ? LIMIT 1;',
      String(s.id)
    ),
    archClient
      .$queryRawUnsafe<Array<any>>(
        'SELECT * FROM "SampleAmendment" WHERE "sampleId" = ? ORDER BY "version" DESC;',
        String(s.id)
      )
      .catch(() => []),
    archClient.$queryRawUnsafe<Array<any>>(
      'SELECT * FROM "PatientSnapshot" WHERE "id" = ? LIMIT 1;',
      String(s.patientId)
    ),
    liveRo.patient
      .findUnique({ where: { id: String(s.patientId) } })
      .catch(() => null),
    s.doctorId
      ? liveRo.referringDoctor
          .findUnique({ where: { id: String(s.doctorId) } })
          .catch(() => null)
      : Promise.resolve(null),
  ]);

  const testIds = Array.from(new Set((testRows || []).map((t) => String(t.testId)).filter(Boolean)));
  const [liveCatTests, snapCatTests] = await Promise.all([
    testIds.length > 0
      ? liveRo.testCatalog
          .findMany({
            where: { id: { in: testIds } },
            include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } },
          })
          .catch(() => [])
      : Promise.resolve([]),
    testIds.length > 0
      ? archClient.$queryRawUnsafe<Array<any>>(
          `SELECT * FROM "TestCatalogSnapshot" WHERE "id" IN (${testIds.map(() => '?').join(',')});`,
          ...testIds
        )
      : Promise.resolve([]),
  ]);

  const liveCatMap = new Map<string, any>(
    (liveCatTests || []).map((c: any) => [String(c.id), c] as [string, any])
  );
  const snapCatMap = new Map<string, any>(
    (snapCatTests || []).map((c: any) => [String(c.id), c] as [string, any])
  );

  const patSnap = patSnapRows?.[0] || null;
  const patientObj = livePat
    ? {
        id: String(livePat.id),
        name: String(livePat.name || ''),
        phone: livePat.phone ?? null,
        age: livePat.age ?? null,
        ageMonths: livePat.ageMonths ?? null,
        ageDays: livePat.ageDays ?? null,
        birthDate: toIsoString(livePat.birthDate),
        gender: livePat.gender ?? null,
        referringDoctorName: livePat.referringDoctorName ?? null,
        companyName: livePat.companyName ?? null,
        address: livePat.address ?? null,
      }
    : patSnap
      ? {
          id: String(patSnap.id),
          name: String(patSnap.name || 'مريض مؤرشف'),
          phone: patSnap.phone ?? null,
          age: patSnap.age ?? null,
          ageMonths: patSnap.ageMonths ?? null,
          ageDays: patSnap.ageDays ?? null,
          birthDate: toIsoString(patSnap.birthDate),
          gender: patSnap.gender ?? null,
          referringDoctorName: patSnap.referringDoctorName ?? null,
          companyName: patSnap.companyName ?? null,
          address: patSnap.address ?? null,
        }
      : { id: String(s.patientId), name: 'مريض مؤرشف', gender: null, age: null };

  const hydratedTests = (testRows || []).map((st) => {
    const tid = String(st.testId);
    const cat = liveCatMap.get(tid) || snapCatMap.get(tid) || { id: tid, code: tid, name: tid, category: 'General' };
    return {
      id: String(st.id),
      sampleId: String(st.sampleId),
      testId: tid,
      resultValue: st.resultValue ?? null,
      unit: st.unit ?? cat.unit ?? null,
      refRangeLow: st.refRangeLow ?? cat.refRangeLow ?? null,
      refRangeHigh: st.refRangeHigh ?? cat.refRangeHigh ?? null,
      refRangeText: st.refRangeText ?? cat.refRangeText ?? null,
      isCritical: Boolean(st.isCritical),
      isAbnormal: Boolean(st.isAbnormal),
      status: String(st.status || 'COMPLETED'),
      notes: st.notes ?? null,
      interpretation: st.interpretation ?? null,
      technicianNotes: st.technicianNotes ?? null,
      crystals: st.crystals ?? null,
      includePrevious: st.includePrevious !== 0 && st.includePrevious !== false,
      isCalculated: Boolean(st.isCalculated),
      isDirectOverride: Boolean(st.isDirectOverride),
      priceAtTime: st.priceAtTime != null ? Number(st.priceAtTime) : null,
      costAtTime: st.costAtTime != null ? Number(st.costAtTime) : null,
      isAutoImported: Boolean(st.isAutoImported),
      importedFrom: st.importedFrom ?? null,
      importedAt: toIsoString(st.importedAt),
      enteredById: st.enteredById ?? null,
      enteredAt: toIsoString(st.enteredAt),
      modifiedById: st.modifiedById ?? null,
      modifiedAt: toIsoString(st.modifiedAt),
      verifiedById: st.verifiedById ?? null,
      verifiedAt: toIsoString(st.verifiedAt),
      createdAt: toIsoString(st.createdAt) || toIsoString(s.createdAt),
      test: {
        id: String(cat.id || tid),
        code: cat.code ?? null,
        name: String(cat.name || tid),
        arabicName: cat.arabicName ?? null,
        category: String(cat.category || 'General'),
        unit: cat.unit ?? null,
        refRangeLow: cat.refRangeLow ?? null,
        refRangeHigh: cat.refRangeHigh ?? null,
        refRangeText: cat.refRangeText ?? null,
        sampleType: cat.sampleType ?? null,
        specialtyId: cat.specialtyId ?? null,
        groupId: cat.groupId ?? null,
        referenceRanges: Array.isArray(cat.referenceRanges) ? cat.referenceRanges : [],
      },
    };
  });

  const histRaw = histRows?.[0]?.payloadJson
    ? parseJsonSafe<Record<string, any> | null>(histRows[0].payloadJson, null)
    : null;
  const histogram = sanitizeHistograms(histRaw as CbcHistogramData | null);

  const sample = {
    id: String(s.id),
    sampleNumber: Number(s.sampleNumber),
    patientId: String(s.patientId),
    patient: patientObj,
    doctorId: s.doctorId ?? null,
    doctor: liveDoctor
      ? { id: String(liveDoctor.id), name: String(liveDoctor.name), specialty: liveDoctor.specialty ?? null }
      : null,
    referringDoctorName: s.referringDoctorName ?? liveDoctor?.name ?? null,
    companyName: s.companyName ?? null,
    doctorCommission: Number(s.doctorCommission || 0),
    status: String(s.status || 'DELIVERED'),
    isUrgent: Boolean(s.isUrgent),
    priceTotal: Number(s.priceTotal || 0),
    discount: Number(s.discount || 0),
    discountPercent: Number(s.discountPercent || 0),
    paidAmount: Number(s.paidAmount || 0),
    remainingAmount: Number(s.remainingAmount || 0),
    paymentStatus: s.paymentStatus ?? 'PAID',
    paymentMethod: s.paymentMethod ?? 'نقداً',
    notes: s.notes ?? null,
    rejectionReason: s.rejectionReason ?? null,
    rejectionNotes: s.rejectionNotes ?? null,
    rejectedAt: toIsoString(s.rejectedAt),
    rejectedBy: s.rejectedBy ?? null,
    criticalCallLogs: parseJsonSafe<any[]>(s.criticalCallLogsJson, []),
    createdById: s.createdById ?? 'single_operator',
    collectionTime: toIsoString(s.collectionTime) || toIsoString(s.createdAt),
    deliveredAt: toIsoString(s.deliveredAt),
    printedAt: toIsoString(s.printedAt),
    printCount: Number(s.printCount || 0),
    verifiedAt: toIsoString(s.verifiedAt),
    verifiedById: s.verifiedById ?? null,
    reportVersion: Number(s.reportVersion || 1),
    lastAmendmentReason: s.lastAmendmentReason ?? null,
    patientAgeSnapshot: s.patientAgeSnapshot ?? null,
    patientGenderSnapshot: s.patientGenderSnapshot ?? null,
    clinicalContextJson: s.clinicalContextJson ?? null,
    clinicalContext: parseJsonSafe<Record<string, any> | null>(s.clinicalContextJson, null),
    amendments: (amendmentRows || []).map((am) => ({
      id: String(am.id),
      sampleId: String(am.sampleId),
      version: Number(am.version || 2),
      reason: String(am.reason || ''),
      previousSnapshotJson: String(am.previousSnapshotJson || '{}'),
      changesJson: String(am.changesJson || '[]'),
      amendedById: am.amendedById ?? null,
      amendedByName: am.amendedByName ?? null,
      createdAt: toIsoString(am.createdAt),
    })),
    createdAt: toIsoString(s.createdAt) || new Date().toISOString(),
    updatedAt: toIsoString(s.updatedAt),
    tests: hydratedTests,
    isArchived: true,
    archiveYear: resolvedYear,
  };

  return {
    sample,
    histogram,
    archiveYear: resolvedYear,
    isArchived: true,
  };
}

/**
 * Returns complete archiving inventory & eligible historical years for the OWNER dashboard.
 */
export async function getArchiveStatusSql(minRetentionYears = DEFAULT_ARCHIVE_RETENTION_YEARS): Promise<{
  archiveDir: string;
  retentionYears: number;
  maxEligibleYear: number;
  totalArchivedSamples: number;
  archives: Array<{
    year: number;
    fileName: string;
    sizeBytes: number;
    indexedSamplesCount: number;
    sha256: string | null;
    updatedAt: string | null;
  }>;
  eligibleYears: Array<{
    year: number;
    eligibleSamples: number;
    openOrUnpaidSamples: number;
  }>;
}> {
  const retentionYears = Math.max(
    MIN_ARCHIVE_RETENTION_YEARS,
    Math.min(MAX_ARCHIVE_RETENTION_YEARS, Math.trunc(minRetentionYears))
  );
  const currentYear = new Date().getFullYear();
  const maxEligibleYear = currentYear - retentionYears;
  const archiveDir = resolveArchiveDir();

  const roClient = await ensureReadOnlyDbReady();
  const terminalListSql = TERMINAL_ARCHIVABLE_STATUSES.map((s) => `'${s}'`).join(', ');

  const [indexedYearCounts, liveYearCounts] = await withSqliteRetry(
    () =>
      Promise.all([
        roClient.$queryRawUnsafe<Array<{ archiveYear: number; cnt: number | bigint }>>(
          `SELECT "archiveYear", COUNT(*) AS cnt FROM "PatientArchiveIndex" GROUP BY "archiveYear" ORDER BY "archiveYear" DESC;`
        ),
        roClient.$queryRawUnsafe<
          Array<{ yr: string; eligibleCnt: number | bigint; openOrUnpaidCnt: number | bigint }>
        >(
          `SELECT
             strftime('%Y', CASE WHEN typeof("createdAt") IN ('integer','real') THEN CAST("createdAt" AS REAL)/1000.0 ELSE unixepoch("createdAt") END, 'unixepoch', 'localtime') AS yr,
             SUM(CASE WHEN "remainingAmount" <= 0 AND "status" IN (${terminalListSql}) THEN 1 ELSE 0 END) AS eligibleCnt,
             SUM(CASE WHEN "remainingAmount" > 0 OR "status" NOT IN (${terminalListSql}) THEN 1 ELSE 0 END) AS openOrUnpaidCnt
           FROM "Sample"
           WHERE "isDeleted" = 0
           GROUP BY yr
           ORDER BY yr ASC;`
        ),
      ]),
    'archive-status-query'
  );

  const indexedByYear = new Map<number, number>();
  let totalArchivedSamples = 0;
  for (const r of indexedYearCounts || []) {
    const cnt = Number(r.cnt || 0);
    indexedByYear.set(Number(r.archiveYear), cnt);
    totalArchivedSamples += cnt;
  }

  const archives: Array<{
    year: number;
    fileName: string;
    sizeBytes: number;
    indexedSamplesCount: number;
    sha256: string | null;
    updatedAt: string | null;
  }> = [];

  if (fs.existsSync(archiveDir)) {
    const entries = fs.readdirSync(archiveDir);
    for (const entry of entries) {
      const m = /^archive_(\d{4})\.db$/.exec(entry);
      if (!m) continue;
      const yr = Number(m[1]);
      const fullPath = path.join(archiveDir, entry);
      let sizeBytes = 0;
      let mtimeIso: string | null = null;
      try {
        const st = fs.statSync(fullPath);
        sizeBytes = st.size;
        mtimeIso = st.mtime.toISOString();
      } catch {}
      let sha256: string | null = null;
      const mfPath = `${fullPath}.sha256.json`;
      if (fs.existsSync(mfPath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(mfPath, 'utf8'));
          sha256 = typeof parsed?.sha256 === 'string' ? parsed.sha256 : null;
          if (typeof parsed?.updatedAt === 'string') mtimeIso = parsed.updatedAt;
        } catch {}
      }
      archives.push({
        year: yr,
        fileName: entry,
        sizeBytes,
        indexedSamplesCount: indexedByYear.get(yr) || 0,
        sha256,
        updatedAt: mtimeIso,
      });
    }
    archives.sort((a, b) => b.year - a.year);
  }

  const eligibleYears = (liveYearCounts || [])
    .map((r) => ({
      year: parseInt(String(r.yr || '0'), 10),
      eligibleSamples: Number(r.eligibleCnt || 0),
      openOrUnpaidSamples: Number(r.openOrUnpaidCnt || 0),
    }))
    .filter((r) => Number.isInteger(r.year) && r.year >= 2000 && r.year <= maxEligibleYear && r.eligibleSamples > 0);

  return {
    archiveDir,
    retentionYears,
    maxEligibleYear,
    totalArchivedSamples,
    archives,
    eligibleYears,
  };
}
