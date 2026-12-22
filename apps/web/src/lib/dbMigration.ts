import { PrismaClient } from '@prisma/client';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { normalizeSectionToEnglish } from '@lab-manager/domain';
import {
  INITIAL_TESTS_CATALOG,
  LEGACY_TEST_ID_ALIASES,
  buildTestLookupIndexes,
  findCatalogTestMatch,
  toCatalogDbRecord,
  toNullableNumber,
} from './catalogData';
import {
  APP_LAST_BOOTED_VERSION_KV_KEY,
  getCurrentLabryoAppVersion,
  verifyOrRepairConfigLockOnBoot,
} from './configLockSnapshot';
import { withSqliteRetry } from './sqliteLock';

export const SCALE_SCHEMA_VERSION = 155;
export const DEFAULT_MIGRATION_BATCH_SIZE = 1000;

function pulseGlobalMigrationStep(step: string): void {
  const g = globalThis as any;
  if (g.migrationProgress && g.migrationProgress.active) {
    g.migrationProgress = {
      ...g.migrationProgress,
      step,
      updatedAt: Date.now(),
    };
  }
}

export const SYSTEM_KV_KEYS = {
  MIGRATION_V146: 'migration:v146',
  MIGRATION_V152: 'migration:v152',
  MIGRATION_V153: 'migration:v153',
  MIGRATION_V154: 'migration:v154',
  MIGRATION_ENGLISH_SECTIONS_V1: 'migration:englishSectionsAndLocksV1',
  LICENSE_META: 'license:meta',
  LICENSE_FIRST_RUN_DATE: 'license:firstRunDate',
  LICENSE_TRIAL_EXPIRES_AT: 'license:trialExpiresAt',
  LICENSE_TAMPER_SEAL: 'license:tamperSeal',
  LICENSE_MAX_MONOTONIC_TIME: 'license:maxMonotonicTime',
  COUNTER_LAST_VOUCHER_NUMBER: 'counter:lastVoucherNumber',
} as const;

export interface ScaleMigrationOptions {
  dataDir?: string;
  forceBackfill?: boolean;
  batchSize?: number;
}

export interface MigrationV146State {
  version: number;
  schemaReady: boolean;
  patientNormCursorRowId: number;
  patientNormDone: boolean;
  ftsRebuilt: boolean;
  storeBackfillDone: boolean;
  dailySummaryDone: boolean;
  completedAt: string | null;
  stats: Record<string, number>;
}

export interface MigrationReport {
  version: number;
  skippedReason?: 'build_phase' | 'core_tables_missing';
  alreadyCompleted: boolean;
  patientsNormalized: number;
  ftsRebuilt: boolean;
  dailySummariesUpdated: number;
  storeCounts: Record<string, number>;
}

const createDefaultMigrationState = (): MigrationV146State => ({
  version: SCALE_SCHEMA_VERSION,
  schemaReady: false,
  patientNormCursorRowId: 0,
  patientNormDone: false,
  ftsRebuilt: false,
  storeBackfillDone: false,
  dailySummaryDone: false,
  completedAt: null,
  stats: {},
});

/**
 * Exact Arabic search normalization used by both Step 1 backfill and Step 2 queries.
 */
export function normalizeArabic(text: string): string {
  if (!text) return '';
  return text
    .replace(/[أإآء]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Normalizes Arabic-Indic and Extended Arabic-Indic numerals to ASCII digits and strips formatting.
 */
export function normalizePhone(phone?: string | null): string | null {
  if (!phone) return null;
  const asciiDigits = String(phone)
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[^0-9]/g, '');
  return asciiDigits.length > 0 ? asciiDigits : null;
}

/**
 * Prisma 5 stores SQLite DateTime columns as integer Unix epoch milliseconds.
 */
export function toEpochMs(value: unknown, fallbackMs: number | null = null): number | null {
  if (value === undefined || value === null || value === '') return fallbackMs;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? Math.trunc(ms) : fallbackMs;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return fallbackMs;
    // Heuristic: epoch seconds (< 1e11) vs epoch milliseconds
    return value > 0 && value < 1e11 ? Math.trunc(value * 1000) : Math.trunc(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return fallbackMs;
    if (/^\d{10,16}$/.test(trimmed)) {
      const n = Number(trimmed);
      if (Number.isFinite(n)) {
        return n < 1e11 ? Math.trunc(n * 1000) : Math.trunc(n);
      }
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? Math.trunc(parsed) : fallbackMs;
  }
  return fallbackMs;
}

/**
 * Formats a timestamp as YYYY-MM-DD in local wall-clock time to match dashboard/financial day bounds.
 */
export function toLocalDayString(input: Date | number | string): string {
  const ms = toEpochMs(input);
  const d = ms !== null ? new Date(ms) : new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function resolveDataDir(explicitDir?: string): string {
  if (explicitDir) return path.resolve(explicitDir);
  if (process.env.LABRYO_DATA_DIR) {
    return path.resolve(process.env.LABRYO_DATA_DIR);
  }
  if (process.env.VERCEL) {
    return path.join('/tmp', 'labryo_data');
  }
  const base = process.cwd().includes('apps')
    ? process.cwd()
    : path.join(process.cwd(), 'apps', 'web');
  return path.resolve(base, 'data');
}

function loadReplayedLegacyStore(dataDir: string): Record<string, any> | null {
  const dataFile = path.join(dataDir, 'lab_store.json');
  const bakFile = `${dataFile}.bak`;
  const journalFile = path.join(dataDir, 'lab_store.journal.ndjson');

  let store: Record<string, any> | null = null;
  for (const candidate of [dataFile, bakFile]) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const raw = fs.readFileSync(candidate, 'utf-8');
      if (!raw || !raw.trim()) continue;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        store = parsed;
        break;
      }
    } catch {
      // Fall through to backup snapshot if primary snapshot is corrupt.
    }
  }

  if (!store) return null;

  // Ensure all journalable array collections are arrays before applyJournalEntries runs,
  // otherwise an omitted array collection would be overwritten with a bare object.
  const arrayCollections = [
    'tests',
    'panels',
    'doctors',
    'patients',
    'samples',
    'expenses',
    'devices',
    'deviceMappings',
    'incomingResults',
    'deviceRawLogs',
    'debtors',
    'debtTransactions',
    'financialTransactions',
    'shifts',
    'specialties',
    'testGroups',
    'inventoryItems',
    'inventoryTransactions',
    'staff',
  ];
  for (const col of arrayCollections) {
    if (!Array.isArray(store[col])) {
      store[col] = [];
    }
  }

  try {
    if (fs.existsSync(journalFile)) {
      replayLegacyJournalFile(store, journalFile);
    }
  } catch (err: any) {
    console.warn('[dbMigration] Journal replay notice:', err?.message);
  }

  return store;
}

/**
 * Read-only legacy NDJSON journal replayer for one-time upgrades from pre-SQLite installations.
 */
function replayLegacyJournalFile(store: Record<string, any>, journalFile: string): void {
  let content = '';
  try {
    content = fs.readFileSync(journalFile, 'utf-8');
  } catch {
    return;
  }
  const indexCache = new Map<string, Map<string, number>>();
  const getIndex = (collection: string, list: any[]): Map<string, number> => {
    let index = indexCache.get(collection);
    if (!index) {
      index = new Map<string, number>();
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (item && item.id !== undefined && item.id !== null) {
          index.set(String(item.id), i);
        }
      }
      indexCache.set(collection, index);
    }
    return index;
  };

  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    let entry: any;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!entry || entry.v !== 1 || typeof entry.c !== 'string') continue;

    if (entry.op === 'replace') {
      store[entry.c] = entry.d;
      indexCache.delete(entry.c);
      continue;
    }

    const current = store[entry.c];
    if (entry.op === 'delete') {
      if (Array.isArray(current)) {
        const idx = getIndex(entry.c, current).get(String(entry.id));
        if (idx !== undefined) {
          current.splice(idx, 1);
          indexCache.delete(entry.c);
        }
      }
      continue;
    }

    if (entry.op === 'upsert') {
      if (Array.isArray(current)) {
        const index = getIndex(entry.c, current);
        const pos = index.get(String(entry.id));
        if (pos !== undefined) {
          current[pos] = entry.d;
        } else {
          current.push(entry.d);
          index.set(String(entry.id), current.length - 1);
        }
      } else {
        store[entry.c] = entry.d;
      }
    }
  }
}

const TABLE_ADDITIVE_COLUMNS: Array<{
  table: string;
  columns: Array<{ name: string; definition: string }>;
}> = [
  {
    table: 'Staff',
    columns: [{ name: 'email', definition: 'TEXT' }],
  },
  {
    table: 'Patient',
    columns: [
      { name: 'normalizedName', definition: 'TEXT' },
      { name: 'normalizedPhone', definition: 'TEXT' },
      { name: 'ageMonths', definition: 'INTEGER' },
      { name: 'ageDays', definition: 'INTEGER' },
      { name: 'address', definition: 'TEXT' },
      { name: 'notes', definition: 'TEXT' },
      { name: 'companyName', definition: 'TEXT' },
      { name: 'referringDoctorName', definition: 'TEXT' },
      { name: 'updatedAt', definition: 'DATETIME' },
    ],
  },
  {
    table: 'Sample',
    columns: [
      { name: 'referringDoctorName', definition: 'TEXT' },
      { name: 'companyName', definition: 'TEXT' },
      { name: 'doctorCommission', definition: 'REAL NOT NULL DEFAULT 0' },
      { name: 'paymentStatus', definition: 'TEXT' },
      { name: 'rejectionReason', definition: 'TEXT' },
      { name: 'rejectionNotes', definition: 'TEXT' },
      { name: 'rejectedAt', definition: 'DATETIME' },
      { name: 'rejectedBy', definition: 'TEXT' },
      { name: 'criticalCallLogsJson', definition: 'TEXT' },
      { name: 'updatedAt', definition: 'DATETIME' },
      { name: 'printedAt', definition: 'DATETIME' },
      { name: 'printCount', definition: 'INTEGER NOT NULL DEFAULT 0' },
      { name: 'verifiedAt', definition: 'DATETIME' },
      { name: 'verifiedById', definition: 'TEXT' },
      { name: 'reportVersion', definition: 'INTEGER NOT NULL DEFAULT 1' },
      { name: 'lastAmendmentReason', definition: 'TEXT' },
      { name: 'patientAgeSnapshot', definition: 'TEXT' },
      { name: 'patientGenderSnapshot', definition: 'TEXT' },
      { name: 'clinicalContextJson', definition: 'TEXT' },
    ],
  },
  {
    table: 'SampleTest',
    columns: [
      { name: 'status', definition: "TEXT NOT NULL DEFAULT 'PENDING'" },
      { name: 'includePrevious', definition: 'BOOLEAN NOT NULL DEFAULT 1' },
      { name: 'isCalculated', definition: 'BOOLEAN NOT NULL DEFAULT 0' },
      { name: 'isDirectOverride', definition: 'BOOLEAN NOT NULL DEFAULT 0' },
      { name: 'modifiedById', definition: 'TEXT' },
      { name: 'modifiedAt', definition: 'DATETIME' },
      { name: 'verifiedById', definition: 'TEXT' },
      { name: 'verifiedAt', definition: 'DATETIME' },
    ],
  },
  {
    table: 'IncomingResult',
    columns: [
      { name: 'deviceName', definition: 'TEXT' },
      { name: 'protocol', definition: 'TEXT' },
      { name: 'flags', definition: 'TEXT' },
      { name: 'matchedSampleNumber', definition: 'INTEGER' },
      { name: 'matchedTestCatalogId', definition: 'TEXT' },
      { name: 'appliedAt', definition: 'DATETIME' },
    ],
  },
  {
    table: 'DeviceRawLog',
    columns: [
      { name: 'protocol', definition: 'TEXT' },
      { name: 'rawPayload', definition: 'TEXT' },
      { name: 'parsedCount', definition: 'INTEGER' },
      { name: 'dedupHash', definition: 'TEXT' },
      { name: 'status', definition: "TEXT NOT NULL DEFAULT 'APPLIED'" },
      { name: 'error', definition: 'TEXT' },
      { name: 'processedAt', definition: 'DATETIME' },
    ],
  },
  {
    table: 'FinancialTransaction',
    columns: [{ name: 'description', definition: 'TEXT' }],
  },
  {
    table: 'InventoryItem',
    columns: [
      { name: 'isActive', definition: 'BOOLEAN NOT NULL DEFAULT 1' },
      { name: 'calculatedStabilityExpiry', definition: 'DATETIME' },
      { name: 'testsPerPack', definition: 'REAL NOT NULL DEFAULT 1' },
      { name: 'consumptionUnit', definition: "TEXT NOT NULL DEFAULT 'فحص'" },
      { name: 'openBalance', definition: 'REAL NOT NULL DEFAULT 0' },
      { name: 'activeLotNumber', definition: 'TEXT' },
      { name: 'autoOpenPack', definition: 'BOOLEAN NOT NULL DEFAULT 0' },
    ],
  },
  {
    table: 'InventoryTransaction',
    columns: [
      { name: 'lotId', definition: 'TEXT' },
      { name: 'reason', definition: 'TEXT' },
      { name: 'unitCost', definition: 'REAL NOT NULL DEFAULT 0' },
      { name: 'performedBy', definition: 'TEXT' },
      { name: 'sampleId', definition: 'TEXT' },
    ],
  },
  {
    table: 'Expense',
    columns: [
      { name: 'staffName', definition: 'TEXT' },
      // SQLite ALTER TABLE ADD COLUMN forbids non-constant defaults (e.g. CURRENT_TIMESTAMP);
      // add nullable first and backfill null values below.
      { name: 'createdAt', definition: 'DATETIME' },
    ],
  },
  {
    table: 'Settings',
    columns: [{ name: 'extendedJson', definition: 'TEXT' }],
  },
  {
    table: 'OutboxJob',
    columns: [{ name: 'idempotencyKey', definition: 'TEXT' }],
  },
  {
    table: 'AuditLog',
    columns: [
      { name: 'prevHash', definition: 'TEXT' },
      { name: 'rowHash', definition: 'TEXT' },
    ],
  },
];

const SCALE_INDEX_STATEMENTS: string[] = [
  'CREATE INDEX IF NOT EXISTS "Patient_isDeleted_normalizedName_idx" ON "Patient"("isDeleted", "normalizedName");',
  'CREATE INDEX IF NOT EXISTS "Patient_isDeleted_normalizedPhone_idx" ON "Patient"("isDeleted", "normalizedPhone");',
  'CREATE INDEX IF NOT EXISTS "Patient_isDeleted_createdAt_id_idx" ON "Patient"("isDeleted", "createdAt" DESC, "id" DESC);',
  'DROP INDEX IF EXISTS "Patient_isDeleted_createdAt_idx";',
  'DROP INDEX IF EXISTS "Patient_name_idx";',
  'CREATE INDEX IF NOT EXISTS "Sample_isDeleted_createdAt_id_idx" ON "Sample"("isDeleted", "createdAt" DESC, "id" DESC);',
  'CREATE INDEX IF NOT EXISTS "Sample_isDeleted_patientId_createdAt_idx" ON "Sample"("isDeleted", "patientId", "createdAt" DESC);',
  'CREATE INDEX IF NOT EXISTS "Sample_isDeleted_urgent_createdAt_idx" ON "Sample"("isDeleted", "isUrgent" DESC, "createdAt" DESC);',
  'CREATE INDEX IF NOT EXISTS "Sample_isDeleted_sampleNumber_idx" ON "Sample"("isDeleted", "sampleNumber" DESC);',
  'DROP INDEX IF EXISTS "Sample_isDeleted_remainingAmount_idx";',
  'DROP INDEX IF EXISTS "Sample_isDeleted_createdAt_idx";',
  'DROP INDEX IF EXISTS "Sample_isDeleted_doctorId_idx";',
  'DROP INDEX IF EXISTS "SampleTest_sampleId_idx";',
  'CREATE INDEX IF NOT EXISTS "Sample_pending_queue_idx" ON "Sample"("status", "createdAt" DESC) WHERE "isDeleted" = 0 AND "status" IN (\'RECEIVED\', \'IN_PROGRESS\', \'PENDING\');',
  'CREATE INDEX IF NOT EXISTS "Sample_unpaid_debt_idx" ON "Sample"("remainingAmount") WHERE "isDeleted" = 0 AND "remainingAmount" > 0 AND "status" != \'REJECTED\';',
  'CREATE INDEX IF NOT EXISTS "Sample_unpaid_createdAt_id_idx" ON "Sample"("createdAt" DESC, "id" DESC, "remainingAmount") WHERE "isDeleted" = 0 AND "remainingAmount" > 0 AND "status" != \'REJECTED\';',
  'CREATE INDEX IF NOT EXISTS "Sample_unpaid_patient_covering_idx" ON "Sample"("patientId", "remainingAmount", "priceTotal", "discount", "paidAmount", "createdAt" DESC) WHERE "isDeleted" = 0 AND "remainingAmount" > 0 AND "status" != \'REJECTED\';',
  'CREATE INDEX IF NOT EXISTS "Sample_ledger_covering_idx" ON "Sample"("isDeleted", "createdAt" DESC, "id" DESC, "status", "paidAmount", "paymentMethod");',
  'CREATE INDEX IF NOT EXISTS "Sample_isDeleted_status_isUrgent_createdAt_idx" ON "Sample"("isDeleted", "status", "isUrgent", "createdAt" DESC);',
  'CREATE INDEX IF NOT EXISTS "Sample_active_doctor_idx" ON "Sample"("isDeleted", "doctorId");',
  'CREATE INDEX IF NOT EXISTS "Sample_doctor_period_covering_idx" ON "Sample"("createdAt" DESC, "doctorId", "priceTotal", "discount", "paidAmount", "doctorCommission") WHERE "isDeleted" = 0 AND "status" != \'REJECTED\' AND "doctorId" IS NOT NULL;',
  'CREATE INDEX IF NOT EXISTS "Sample_doctor_alltime_covering_idx" ON "Sample"("doctorId", "createdAt" DESC, "priceTotal", "discount", "paidAmount", "doctorCommission") WHERE "isDeleted" = 0 AND "status" != \'REJECTED\' AND "doctorId" IS NOT NULL;',
  'CREATE INDEX IF NOT EXISTS "FinancialTransaction_type_createdAt_amount_paymentMethod_idx" ON "FinancialTransaction"("type", "createdAt", "amount", "paymentMethod");',
  'CREATE INDEX IF NOT EXISTS "FinancialTransaction_doctor_commission_idx" ON "FinancialTransaction"("createdAt" DESC, "doctorId") WHERE "type" = \'DOCTOR_COMMISSION\';',
  'CREATE INDEX IF NOT EXISTS "FinancialTransaction_doctor_payout_covering_idx" ON "FinancialTransaction"("doctorId", "type", "createdAt" DESC, "amount") WHERE "doctorId" IS NOT NULL AND "type" IN (\'DOCTOR_COMMISSION\', \'COMMISSION_VOID\');',
  'CREATE INDEX IF NOT EXISTS "DebtRecord_debtor_covering_idx" ON "DebtRecord"("debtorId", "type", "sampleId", "amount", "createdAt");',
  'CREATE INDEX IF NOT EXISTS "Debtor_type_createdAt_idx" ON "Debtor"("type", "createdAt" DESC);',
  'DROP INDEX IF EXISTS "FinancialTransaction_type_createdAt_idx";',
  'DROP INDEX IF EXISTS "FinancialTransaction_paymentMethod_idx";',
  'CREATE INDEX IF NOT EXISTS "IncomingResult_deviceId_status_receivedAt_idx" ON "IncomingResult"("deviceId", "status", "receivedAt" DESC);',
  'CREATE INDEX IF NOT EXISTS "DeviceRawLog_deviceId_dedupHash_createdAt_idx" ON "DeviceRawLog"("deviceId", "dedupHash", "createdAt");',
  'CREATE INDEX IF NOT EXISTS "DeviceRawLog_status_createdAt_idx" ON "DeviceRawLog"("status", "createdAt");',
  'CREATE INDEX IF NOT EXISTS "DeviceRawLog_deviceId_createdAt_idx" ON "DeviceRawLog"("deviceId", "createdAt" DESC);',
  'CREATE INDEX IF NOT EXISTS "Expense_date_idx" ON "Expense"("date");',
  'CREATE INDEX IF NOT EXISTS "OutboxJob_status_nextRetryAt_idx" ON "OutboxJob"("status", "nextRetryAt");',
  'CREATE INDEX IF NOT EXISTS "OutboxJob_status_updatedAt_idx" ON "OutboxJob"("status", "updatedAt");',
  'CREATE INDEX IF NOT EXISTS "OutboxJob_createdAt_idx" ON "OutboxJob"("createdAt" DESC);',
  'CREATE INDEX IF NOT EXISTS "OutboxJob_sampleId_idx" ON "OutboxJob"("sampleId");',
  'CREATE UNIQUE INDEX IF NOT EXISTS "OutboxJob_idempotencyKey_key" ON "OutboxJob"("idempotencyKey");',
  'CREATE UNIQUE INDEX IF NOT EXISTS "SampleTube_barcode_key" ON "SampleTube"("barcode");',
  'CREATE INDEX IF NOT EXISTS "SampleTube_sampleId_tubeSequence_idx" ON "SampleTube"("sampleId", "tubeSequence");',
  'CREATE INDEX IF NOT EXISTS "SampleTube_status_createdAt_idx" ON "SampleTube"("status", "createdAt" DESC);',
  'CREATE INDEX IF NOT EXISTS "InventoryLot_itemId_status_expiryDate_idx" ON "InventoryLot"("itemId", "status", "expiryDate");',
  'CREATE INDEX IF NOT EXISTS "InventoryLot_expiryDate_idx" ON "InventoryLot"("expiryDate");',
  'CREATE UNIQUE INDEX IF NOT EXISTS "TestReagentRecipe_testId_inventoryItemId_key" ON "TestReagentRecipe"("testId", "inventoryItemId");',
  'CREATE INDEX IF NOT EXISTS "TestReagentRecipe_testId_idx" ON "TestReagentRecipe"("testId");',
  'CREATE INDEX IF NOT EXISTS "TestReagentRecipe_inventoryItemId_idx" ON "TestReagentRecipe"("inventoryItemId");',
  'CREATE INDEX IF NOT EXISTS "InventoryTransaction_itemId_date_idx" ON "InventoryTransaction"("itemId", "date" DESC);',
  'CREATE INDEX IF NOT EXISTS "InventoryTransaction_date_idx" ON "InventoryTransaction"("date" DESC);',
  'CREATE INDEX IF NOT EXISTS "InventoryTransaction_relatedSampleTestId_type_idx" ON "InventoryTransaction"("relatedSampleTestId", "type");',
  'CREATE INDEX IF NOT EXISTS "InventoryTransaction_sampleId_idx" ON "InventoryTransaction"("sampleId");',
  'CREATE INDEX IF NOT EXISTS "AuditLog_entity_createdAt_idx" ON "AuditLog"("entity", "createdAt" DESC);',
  'CREATE INDEX IF NOT EXISTS "AuditLog_createdAt_idx" ON "AuditLog"("createdAt" DESC);',
  'CREATE INDEX IF NOT EXISTS "DailyTestUsageSummary_testId_day_idx" ON "DailyTestUsageSummary"("testId", "day" DESC);',
  'CREATE INDEX IF NOT EXISTS "DailyTestUsageSummary_day_covering_idx" ON "DailyTestUsageSummary"("day", "testId", "count", "totalRevenue", "totalCost");',
  'CREATE INDEX IF NOT EXISTS "SampleHistogram_createdAt_idx" ON "SampleHistogram"("createdAt" DESC);',
  'CREATE UNIQUE INDEX IF NOT EXISTS "PatientArchiveIndex_sampleId_key" ON "PatientArchiveIndex"("sampleId");',
  'CREATE INDEX IF NOT EXISTS "PatientArchiveIndex_patientId_sampleDate_idx" ON "PatientArchiveIndex"("patientId", "sampleDate" DESC);',
  'CREATE INDEX IF NOT EXISTS "PatientArchiveIndex_archiveYear_idx" ON "PatientArchiveIndex"("archiveYear");',
  'CREATE INDEX IF NOT EXISTS "SampleAmendment_sampleId_version_idx" ON "SampleAmendment"("sampleId", "version" DESC);',
];

async function getExistingTables(client: PrismaClient): Promise<Set<string>> {
  const rows: any[] = await client.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type IN ('table', 'view');"
  );
  return new Set(Array.isArray(rows) ? rows.map((r) => String(r.name)) : []);
}

async function ensureScaleTablesAndColumns(client: PrismaClient): Promise<void> {
  const nowMs = Date.now();

  await client.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "DailyFinancialSummary" (
      "day" TEXT NOT NULL PRIMARY KEY,
      "revenue" REAL NOT NULL DEFAULT 0,
      "expenses" REAL NOT NULL DEFAULT 0,
      "refunds" REAL NOT NULL DEFAULT 0,
      "cashTotal" REAL NOT NULL DEFAULT 0,
      "electronicTotal" REAL NOT NULL DEFAULT 0,
      "sampleCount" INTEGER NOT NULL DEFAULT 0,
      "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await client.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "DailyTestUsageSummary" (
      "day" TEXT NOT NULL,
      "testId" TEXT NOT NULL,
      "count" INTEGER NOT NULL DEFAULT 0,
      "totalRevenue" REAL NOT NULL DEFAULT 0,
      "totalCost" REAL NOT NULL DEFAULT 0,
      "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY ("day", "testId")
    );
  `);

  await client.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "TotalTestUsageSummary" (
      "testId" TEXT NOT NULL PRIMARY KEY,
      "count" INTEGER NOT NULL DEFAULT 0,
      "totalRevenue" REAL NOT NULL DEFAULT 0,
      "totalCost" REAL NOT NULL DEFAULT 0,
      "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await client.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "SampleHistogram" (
      "sampleId" TEXT NOT NULL PRIMARY KEY,
      "payloadJson" TEXT NOT NULL,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "SampleHistogram_sampleId_fkey" FOREIGN KEY ("sampleId") REFERENCES "Sample" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);

  await client.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "SampleAmendment" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "sampleId" TEXT NOT NULL,
      "version" INTEGER NOT NULL,
      "reason" TEXT NOT NULL,
      "previousSnapshotJson" TEXT NOT NULL,
      "changesJson" TEXT NOT NULL,
      "amendedById" TEXT,
      "amendedByName" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "SampleAmendment_sampleId_fkey" FOREIGN KEY ("sampleId") REFERENCES "Sample" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);

  await client.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PatientArchiveIndex" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "patientId" TEXT NOT NULL,
      "sampleId" TEXT NOT NULL,
      "sampleNumber" INTEGER NOT NULL,
      "archiveYear" INTEGER NOT NULL,
      "sampleDate" DATETIME NOT NULL,
      "testsCount" INTEGER NOT NULL DEFAULT 0,
      "summaryPreview" TEXT,
      "archivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "PatientArchiveIndex_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);

  await client.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "OutboxJob" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "channel" TEXT NOT NULL,
      "payloadJson" TEXT NOT NULL,
      "status" TEXT NOT NULL DEFAULT 'PENDING',
      "attempts" INTEGER NOT NULL DEFAULT 0,
      "nextRetryAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "lastError" TEXT,
      "sampleId" TEXT,
      "idempotencyKey" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await client.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "SystemKV" (
      "key" TEXT NOT NULL PRIMARY KEY,
      "valueJson" TEXT NOT NULL,
      "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await client.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "SampleTube" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "sampleId" TEXT NOT NULL,
      "tubeSequence" INTEGER NOT NULL,
      "barcode" TEXT NOT NULL,
      "tubeCode" TEXT NOT NULL,
      "tubeLabel" TEXT NOT NULL,
      "departmentName" TEXT NOT NULL,
      "colorHex" TEXT NOT NULL DEFAULT '#d97706',
      "testIdsJson" TEXT NOT NULL DEFAULT '[]',
      "status" TEXT NOT NULL DEFAULT 'PENDING_DRAW',
      "collectedAt" DATETIME,
      "collectedBy" TEXT,
      "receivedAt" DATETIME,
      "receivedBy" TEXT,
      "rejectedAt" DATETIME,
      "rejectedBy" TEXT,
      "rejectionReason" TEXT,
      "isRecollection" BOOLEAN NOT NULL DEFAULT false,
      "parentTubeId" TEXT,
      "printCount" INTEGER NOT NULL DEFAULT 0,
      "lastPrintedAt" DATETIME,
      "notes" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "SampleTube_sampleId_fkey" FOREIGN KEY ("sampleId") REFERENCES "Sample" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);

  await client.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "InventoryLot" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "itemId" TEXT NOT NULL,
      "lotNumber" TEXT NOT NULL,
      "expiryDate" DATETIME,
      "receivedDate" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "initialPacks" REAL NOT NULL,
      "remainingPacks" REAL NOT NULL,
      "costPerPack" REAL NOT NULL DEFAULT 0,
      "supplier" TEXT,
      "status" TEXT NOT NULL DEFAULT 'ACTIVE',
      "notes" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "InventoryLot_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "InventoryItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);

  await client.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "TestReagentRecipe" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "testId" TEXT NOT NULL,
      "inventoryItemId" TEXT NOT NULL,
      "quantityPerTest" REAL NOT NULL DEFAULT 1,
      "isOptional" BOOLEAN NOT NULL DEFAULT false,
      "notes" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "TestReagentRecipe_testId_fkey" FOREIGN KEY ("testId") REFERENCES "TestCatalog" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "TestReagentRecipe_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);

  const tables = await getExistingTables(client);

  for (const spec of TABLE_ADDITIVE_COLUMNS) {
    if (!tables.has(spec.table)) continue;
    const infoRows: any[] = await client.$queryRawUnsafe(`PRAGMA table_info("${spec.table}");`);
    const existingCols = new Set(Array.isArray(infoRows) ? infoRows.map((c) => String(c.name)) : []);
    for (const col of spec.columns) {
      if (!existingCols.has(col.name)) {
        await client.$executeRawUnsafe(
          `ALTER TABLE "${spec.table}" ADD COLUMN "${col.name}" ${col.definition};`
        );
      }
    }
  }

  // Ensure non-null createdAt on legacy Expense rows added prior to schema bump.
  if (tables.has('Expense')) {
    await client.$executeRawUnsafe(
      'UPDATE "Expense" SET "createdAt" = COALESCE("date", ?) WHERE "createdAt" IS NULL;',
      nowMs
    );
  }

  // Idempotent migration of legacy InventoryItem stock into initial InventoryLot records
  if (tables.has('InventoryItem') && tables.has('InventoryLot')) {
    await client.$executeRawUnsafe(
      `INSERT OR IGNORE INTO "InventoryLot" (
        "id", "itemId", "lotNumber", "expiryDate", "receivedDate",
        "initialPacks", "remainingPacks", "costPerPack", "supplier", "status", "notes", "createdAt"
      )
      SELECT
        'lot-init-' || i."id",
        i."id",
        COALESCE(NULLIF(TRIM(i."lotNumber"), ''), 'LOT-INIT'),
        i."expiryDate",
        COALESCE(i."receivedDate", ?),
        i."quantity",
        i."quantity",
        COALESCE(i."costPerUnit", 0),
        i."supplier",
        CASE
          WHEN i."quantity" <= 0 THEN 'DEPLETED'
          ELSE 'ACTIVE'
        END,
        'دفعة مرحّلة تلقائياً من الرصيد السابق',
        COALESCE(i."receivedDate", ?)
      FROM "InventoryItem" i
      WHERE i."quantity" > 0
        AND NOT EXISTS (SELECT 1 FROM "InventoryLot" l WHERE l."itemId" = i."id");`,
      nowMs,
      nowMs
    );
  }

  if (tables.has('SampleTest')) {
    try {
      const critIdxRows: any[] = await client.$queryRawUnsafe(
        `SELECT sql FROM sqlite_master WHERE type='index' AND name='SampleTest_isCritical_sampleId_idx' LIMIT 1;`
      );
      const existingSql = String(critIdxRows?.[0]?.sql || '');
      if (existingSql && !existingSql.includes('"createdAt"')) {
        await client.$executeRawUnsafe('DROP INDEX IF EXISTS "SampleTest_isCritical_sampleId_idx";');
      }
      await client.$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS "SampleTest_isCritical_sampleId_idx" ON "SampleTest"("isCritical", "createdAt" DESC, "sampleId", "testId", "id") WHERE "isCritical" = 1;'
      );
    } catch {}
  }

  let idxStep = 0;
  for (const idxSql of SCALE_INDEX_STATEMENTS) {
    idxStep += 1;
    pulseGlobalMigrationStep(`scale_index_${idxStep}_of_${SCALE_INDEX_STATEMENTS.length}`);
    await client.$executeRawUnsafe(idxSql);
  }

  await client.$executeRawUnsafe(
    `CREATE VIRTUAL TABLE IF NOT EXISTS "patient_fts" USING fts5("name", "normalizedName", "phone", content='Patient', content_rowid='rowid', tokenize='trigram');`
  );
  // Invalidate any negative FTS5 availability cache now that patient_fts is guaranteed present.
  (globalThis as any).__labryoPatientFtsCache?.clear?.();

  if (tables.has('AuditLog')) {
    await ensureAuditLogImmutabilityTriggers(client);
  }
}

/**
 * Installs SQLite triggers enforcing append-only immutability on AuditLog (Batch 3B / AUD-80).
 * Blocks any UPDATE or DELETE against AuditLog at the database engine layer.
 */
export async function ensureAuditLogImmutabilityTriggers(
  client: Pick<PrismaClient, '$executeRawUnsafe'>
): Promise<void> {
  await client.$executeRawUnsafe(`
    CREATE TRIGGER IF NOT EXISTS "audit_log_no_update"
    BEFORE UPDATE ON "AuditLog"
    BEGIN
      SELECT RAISE(ABORT, 'AuditLog is immutable and cannot be updated');
    END;
  `);

  await client.$executeRawUnsafe(`
    CREATE TRIGGER IF NOT EXISTS "audit_log_no_delete"
    BEFORE DELETE ON "AuditLog"
    BEGIN
      SELECT RAISE(ABORT, 'AuditLog is immutable and cannot be deleted');
    END;
  `);
}

/**
 * Temporarily drops AuditLog immutability triggers ONLY inside an atomic backup restore
 * transaction (immediately re-armed via `ensureAuditLogImmutabilityTriggers` before commit).
 */
export async function dropAuditLogImmutabilityTriggers(
  client: Pick<PrismaClient, '$executeRawUnsafe'>
): Promise<void> {
  await client.$executeRawUnsafe('DROP TRIGGER IF EXISTS main."audit_log_no_update";');
  await client.$executeRawUnsafe('DROP TRIGGER IF EXISTS main."audit_log_no_delete";');
}

async function ensurePatientFtsTriggers(client: PrismaClient): Promise<void> {
  await client.$executeRawUnsafe(`
    CREATE TRIGGER IF NOT EXISTS "patient_fts_ai" AFTER INSERT ON "Patient" BEGIN
      INSERT INTO "patient_fts"(rowid, "name", "normalizedName", "phone")
      VALUES (new.rowid, new."name", COALESCE(new."normalizedName", ''), COALESCE(new."phone", ''));
    END;
  `);

  await client.$executeRawUnsafe(`
    CREATE TRIGGER IF NOT EXISTS "patient_fts_au" AFTER UPDATE OF "name", "normalizedName", "phone" ON "Patient" BEGIN
      INSERT INTO "patient_fts"("patient_fts", rowid, "name", "normalizedName", "phone")
      VALUES ('delete', old.rowid, old."name", COALESCE(old."normalizedName", ''), COALESCE(old."phone", ''));
      INSERT INTO "patient_fts"(rowid, "name", "normalizedName", "phone")
      VALUES (new.rowid, new."name", COALESCE(new."normalizedName", ''), COALESCE(new."phone", ''));
    END;
  `);

  await client.$executeRawUnsafe(`
    CREATE TRIGGER IF NOT EXISTS "patient_fts_ad" AFTER DELETE ON "Patient" BEGIN
      INSERT INTO "patient_fts"("patient_fts", rowid, "name", "normalizedName", "phone")
      VALUES ('delete', old.rowid, old."name", COALESCE(old."normalizedName", ''), COALESCE(old."phone", ''));
    END;
  `);
}

async function getKvValue<T>(client: PrismaClient, key: string): Promise<T | null> {
  const rows: any[] = await client.$queryRawUnsafe(
    'SELECT "valueJson" FROM "SystemKV" WHERE "key" = ? LIMIT 1;',
    key
  );
  if (!Array.isArray(rows) || rows.length === 0) return null;
  try {
    return JSON.parse(String(rows[0].valueJson)) as T;
  } catch {
    return null;
  }
}

async function setKvValue(client: PrismaClient, key: string, value: unknown): Promise<void> {
  const nowMs = Date.now();
  const payload = JSON.stringify(value);
  await client.$executeRawUnsafe(
    `INSERT INTO "SystemKV" ("key", "valueJson", "updatedAt")
     VALUES (?, ?, ?)
     ON CONFLICT("key") DO UPDATE SET "valueJson" = excluded."valueJson", "updatedAt" = excluded."updatedAt";`,
    key,
    payload,
    nowMs
  );
}

async function insertKvIfMissing(client: PrismaClient, key: string, value: unknown): Promise<void> {
  const nowMs = Date.now();
  const payload = JSON.stringify(value);
  await client.$executeRawUnsafe(
    'INSERT OR IGNORE INTO "SystemKV" ("key", "valueJson", "updatedAt") VALUES (?, ?, ?);',
    key,
    payload,
    nowMs
  );
}

async function runInBatches(
  client: PrismaClient,
  items: readonly any[],
  batchSize: number,
  label: string,
  worker: (tx: any, batch: readonly any[]) => Promise<number>
): Promise<number> {
  if (!items.length) return 0;
  let total = 0;
  for (let i = 0; i < items.length; i += batchSize) {
    const chunk = items.slice(i, i + batchSize);
    const count = await withSqliteRetry(
      () =>
        client.$transaction(async (tx) => worker(tx, chunk), {
          maxWait: 15000,
          timeout: 60000,
        }),
      `${label}:${i}`
    );
    total += count;
  }
  return total;
}

async function filterExistingIds(tx: any, tableName: string, ids: readonly (string | null | undefined)[]): Promise<Set<string>> {
  const unique = Array.from(new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0)));
  const found = new Set<string>();
  const CHUNK = 400;
  for (let i = 0; i < unique.length; i += CHUNK) {
    const slice = unique.slice(i, i + CHUNK);
    const placeholders = slice.map(() => '?').join(',');
    const rows: any[] = await tx.$queryRawUnsafe(
      `SELECT "id" FROM "${tableName}" WHERE "id" IN (${placeholders});`,
      ...slice
    );
    if (Array.isArray(rows)) {
      for (const r of rows) {
        if (r?.id) found.add(String(r.id));
      }
    }
  }
  return found;
}

async function backfillPatientNormalization(
  client: PrismaClient,
  batchSize: number,
  state: MigrationV146State,
  force: boolean
): Promise<number> {
  let cursor = force ? 0 : state.patientNormCursorRowId || 0;
  let totalUpdated = 0;

  while (true) {
    const rows: any[] = await withSqliteRetry(
      () =>
        client.$queryRawUnsafe(
          `SELECT rowid AS _rowid, "id", "name", "phone", "normalizedName", "normalizedPhone"
           FROM "Patient"
           WHERE rowid > ?
           ORDER BY rowid ASC
           LIMIT ?;`,
          cursor,
          batchSize
        ),
      'patient-norm-scan'
    );

    if (!Array.isArray(rows) || rows.length === 0) {
      break;
    }

    const updates: Array<{ id: string; normName: string; normPhone: string | null }> = [];
    for (const r of rows) {
      const nextName = normalizeArabic(String(r.name || ''));
      const nextPhone = normalizePhone(r.phone);
      if (r.normalizedName !== nextName || (r.normalizedPhone ?? null) !== nextPhone) {
        updates.push({ id: String(r.id), normName: nextName, normPhone: nextPhone });
      }
      cursor = Number(r._rowid);
    }

    if (updates.length > 0) {
      await withSqliteRetry(
        () =>
          client.$transaction(
            async (tx) => {
              for (const u of updates) {
                await tx.$executeRawUnsafe(
                  'UPDATE "Patient" SET "normalizedName" = ?, "normalizedPhone" = ? WHERE "id" = ?;',
                  u.normName,
                  u.normPhone,
                  u.id
                );
              }
            },
            { maxWait: 15000, timeout: 60000 }
          ),
        'patient-norm-write'
      );
      totalUpdated += updates.length;
    }

    state.patientNormCursorRowId = cursor;
    await withSqliteRetry(() => setKvValue(client, SYSTEM_KV_KEYS.MIGRATION_V146, state), 'kv-cursor');

    if (rows.length < batchSize) break;
  }

  return totalUpdated;
}

function buildSettingsJsonValue(settings: any): Record<string, any> {
  return settings && typeof settings === 'object' ? settings : {};
}

async function backfillSettings(client: PrismaClient, store: Record<string, any>): Promise<number> {
  const s = store.settings;
  if (!s || typeof s !== 'object') return 0;

  const existing: any[] = await client.$queryRawUnsafe(
    'SELECT "id", "extendedJson" FROM "Settings" WHERE "id" = \'singleton\' LIMIT 1;'
  );
  const extendedJson = JSON.stringify(buildSettingsJsonValue(s));

  if (!Array.isArray(existing) || existing.length === 0) {
    await client.$executeRawUnsafe(
      `INSERT OR IGNORE INTO "Settings" (
        "id", "labName", "labSubtitle", "doctorName", "doctorTitle", "labLicense",
        "whatsappNumber", "currency", "logoPath", "logoUrl", "enableWatermark",
        "address", "phone", "reportHeader", "reportFooter", "reportTemplate",
        "cbcLayoutTemplate", "showPanicFlags", "showClinicalComments", "showReferenceRanges",
        "fontFamily", "fontSize", "installedVersion", "printRangeScope", "groupingStyle",
        "logoWidthMm", "logoAlign", "logoOffsetXMm", "logoOffsetYMm", "extendedJson"
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      'singleton',
      String(s.labName || 'مختبر الرضا للتحليلات الطبية التخصصية'),
      s.labSubtitle ?? null,
      s.doctorName ?? null,
      s.doctorTitle ?? null,
      s.labLicense ?? null,
      s.whatsappNumber ?? null,
      String(s.currency || 'د.ع'),
      s.logoPath ?? null,
      s.logoUrl ?? null,
      s.enableWatermark ? 1 : 0,
      s.address ?? null,
      s.phone ?? null,
      s.reportHeader ?? null,
      s.reportFooter ?? null,
      s.reportTemplate ?? 'CLASSIC',
      s.cbcLayoutTemplate ?? 'WITH_HISTOGRAMS',
      s.showPanicFlags !== false ? 1 : 0,
      s.showClinicalComments !== false ? 1 : 0,
      s.showReferenceRanges !== false ? 1 : 0,
      s.fontFamily ?? 'Tajawal',
      s.fontSize ?? 'MEDIUM',
      String(s.installedVersion || 'v1.0.3'),
      s.printRangeScope ?? 'ALL',
      s.groupingStyle ?? 'category',
      s.logoWidthMm != null ? Number(s.logoWidthMm) : null,
      s.logoAlign ?? null,
      s.logoOffsetXMm != null ? Number(s.logoOffsetXMm) : null,
      s.logoOffsetYMm != null ? Number(s.logoOffsetYMm) : null,
      extendedJson
    );
    return 1;
  }

  if (existing[0].extendedJson == null) {
    await client.$executeRawUnsafe(
      'UPDATE "Settings" SET "extendedJson" = ? WHERE "id" = \'singleton\' AND "extendedJson" IS NULL;',
      extendedJson
    );
  }
  return 0;
}

async function backfillLicenseAndCounters(client: PrismaClient, store: Record<string, any>): Promise<number> {
  let licenseInserted = 0;
  const lic = store.license;

  if (lic && typeof lic === 'object') {
    await insertKvIfMissing(client, SYSTEM_KV_KEYS.LICENSE_META, lic);
    if (lic.firstRunDate !== undefined) {
      await insertKvIfMissing(client, SYSTEM_KV_KEYS.LICENSE_FIRST_RUN_DATE, lic.firstRunDate);
    }
    if (lic.trialExpiresAt !== undefined) {
      await insertKvIfMissing(client, SYSTEM_KV_KEYS.LICENSE_TRIAL_EXPIRES_AT, lic.trialExpiresAt);
    }
    if (lic.tamperSeal !== undefined) {
      await insertKvIfMissing(client, SYSTEM_KV_KEYS.LICENSE_TAMPER_SEAL, lic.tamperSeal);
    }
    if (lic.maxMonotonicTime !== undefined) {
      await insertKvIfMissing(client, SYSTEM_KV_KEYS.LICENSE_MAX_MONOTONIC_TIME, lic.maxMonotonicTime);
    }

    if (lic.isActivated && lic.licenseKey && lic.hardwareId) {
      const existingLic: any[] = await client.$queryRawUnsafe(
        'SELECT "id" FROM "License" WHERE "hardwareId" = ? AND "signature" = ? LIMIT 1;',
        String(lic.hardwareId),
        String(lic.licenseKey)
      );
      if (!Array.isArray(existingLic) || existingLic.length === 0) {
        const detId =
          'lic-' +
          crypto
            .createHash('sha256')
            .update(`${String(lic.hardwareId)}:${String(lic.licenseKey)}`)
            .digest('hex')
            .slice(0, 20);
        const expiryMs =
          toEpochMs(lic.expiryDate) ?? Date.parse('2099-12-31T23:59:59.000Z');
        await client.$executeRawUnsafe(
          'INSERT OR IGNORE INTO "License" ("id", "hardwareId", "signature", "expiryDate", "tier") VALUES (?, ?, ?, ?, ?);',
          detId,
          String(lic.hardwareId),
          String(lic.licenseKey),
          expiryMs,
          String(lic.tier || 'LIFETIME')
        );
        licenseInserted = 1;
      }
    }
  }

  // Persist lastVoucherNumber counter as monotonic max across SQLite & legacy JSON collections.
  const voucherRows: any[] = await client.$queryRawUnsafe(`
    SELECT MAX(v) AS maxV FROM (
      SELECT COALESCE(MAX("voucherNumber"), 0) AS v FROM "FinancialTransaction"
      UNION ALL
      SELECT COALESCE(MAX("voucherNumber"), 0) AS v FROM "DebtRecord"
      UNION ALL
      SELECT COALESCE(MAX("voucherNumber"), 0) AS v FROM "Expense"
    );
  `);
  let maxVoucher = Math.max(
    1000,
    Array.isArray(voucherRows) && voucherRows[0]?.maxV ? Number(voucherRows[0].maxV) : 0
  );
  for (const item of [...(store.financialTransactions || []), ...(store.debtTransactions || []), ...(store.expenses || [])]) {
    const v = Number(item?.voucherNumber);
    if (Number.isFinite(v) && v > maxVoucher) {
      maxVoucher = Math.trunc(v);
    }
  }
  const existingCounter = await getKvValue<number>(client, SYSTEM_KV_KEYS.COUNTER_LAST_VOUCHER_NUMBER);
  const nextCounter = Math.max(maxVoucher, Number.isFinite(Number(existingCounter)) ? Number(existingCounter) : 0);
  await setKvValue(client, SYSTEM_KV_KEYS.COUNTER_LAST_VOUCHER_NUMBER, nextCounter);

  return licenseInserted;
}

async function backfillLegacyStoreCollections(
  client: PrismaClient,
  store: Record<string, any>,
  batchSize: number
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const nowMs = Date.now();

  counts.settings = await withSqliteRetry(() => backfillSettings(client, store), 'backfill-settings');

  // 1. Specialties & TestGroups
  counts.specialties = await runInBatches(client, store.specialties || [], batchSize, 'backfill-specialties', async (tx, batch) => {
    let n = 0;
    for (const sp of batch) {
      if (!sp?.id || !sp?.nameEn) continue;
      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "Specialty" ("id", "nameEn", "nameAr", "sortOrder", "isActive", "createdAt")
         VALUES (?, ?, ?, ?, ?, ?);`,
        String(sp.id),
        String(sp.nameEn),
        sp.nameAr ?? null,
        Number(sp.sortOrder ?? 0),
        sp.isActive !== false ? 1 : 0,
        toEpochMs(sp.createdAt, nowMs)
      );
    }
    return n;
  });

  counts.testGroups = await runInBatches(client, store.testGroups || [], batchSize, 'backfill-testGroups', async (tx, batch) => {
    const validSpec = await filterExistingIds(tx, 'Specialty', batch.map((g: any) => g?.specialtyId));
    let n = 0;
    for (const g of batch) {
      if (!g?.id || !g?.specialtyId || !g?.nameEn || !validSpec.has(String(g.specialtyId))) continue;
      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "TestGroup" ("id", "specialtyId", "nameEn", "nameAr", "sortOrder", "isActive", "createdAt")
         VALUES (?, ?, ?, ?, ?, ?, ?);`,
        String(g.id),
        String(g.specialtyId),
        String(g.nameEn),
        g.nameAr ?? null,
        Number(g.sortOrder ?? 0),
        g.isActive !== false ? 1 : 0,
        toEpochMs(g.createdAt, nowMs)
      );
    }
    return n;
  });

  // 2. TestCatalog (+ embedded custom tests on samples so SampleTest FKs resolve cleanly)
  const testMap = new Map<string, any>();
  for (const t of store.tests || []) {
    if (t?.id && !testMap.has(String(t.id))) testMap.set(String(t.id), t);
  }
  for (const s of store.samples || []) {
    for (const st of s?.tests || []) {
      const embedded = st?.test;
      const tid = st?.testId || embedded?.id;
      if (tid && embedded && !testMap.has(String(tid))) {
        testMap.set(String(tid), { id: tid, ...embedded });
      }
    }
  }
  const allTests = Array.from(testMap.values());
  counts.tests = await runInBatches(client, allTests, batchSize, 'backfill-tests', async (tx, batch) => {
    const validSpec = await filterExistingIds(tx, 'Specialty', batch.map((t: any) => t?.specialtyId));
    const validGroups = await filterExistingIds(tx, 'TestGroup', batch.map((t: any) => t?.groupId));
    let n = 0;
    for (const t of batch) {
      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "TestCatalog" (
          "id", "code", "name", "arabicName", "category", "price", "costEstimate",
          "refRangeLow", "refRangeHigh", "normalMaleLow", "normalMaleHigh",
          "normalFemaleLow", "normalFemaleHigh", "criticalLow", "criticalHigh",
          "refRangeText", "unit", "sampleType", "tubeType", "active",
          "specialtyId", "groupId", "sortOrder"
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        String(t.id),
        t.code ?? null,
        String(t.name || t.code || t.id),
        t.arabicName ?? null,
        String(t.category || 'عام'),
        Number(t.price ?? 0),
        Number(t.costEstimate ?? t.cost ?? 0),
        t.refRangeLow != null ? Number(t.refRangeLow) : null,
        t.refRangeHigh != null ? Number(t.refRangeHigh) : null,
        t.normalMaleLow != null ? Number(t.normalMaleLow) : null,
        t.normalMaleHigh != null ? Number(t.normalMaleHigh) : null,
        t.normalFemaleLow != null ? Number(t.normalFemaleLow) : null,
        t.normalFemaleHigh != null ? Number(t.normalFemaleHigh) : null,
        t.criticalLow != null ? Number(t.criticalLow) : null,
        t.criticalHigh != null ? Number(t.criticalHigh) : null,
        t.refRangeText ?? t.normalRange ?? null,
        t.unit ?? null,
        t.sampleType ?? 'Serum',
        t.tubeType ?? null,
        t.active !== false ? 1 : 0,
        t.specialtyId && validSpec.has(String(t.specialtyId)) ? String(t.specialtyId) : null,
        t.groupId && validGroups.has(String(t.groupId)) ? String(t.groupId) : null,
        t.sortOrder != null ? Number(t.sortOrder) : null
      );
    }
    return n;
  });

  // 3. ReferenceRanges & Panels
  const refRanges: any[] = [];
  for (const t of store.tests || []) {
    if (!t?.id || !Array.isArray(t.referenceRanges)) continue;
    t.referenceRanges.forEach((rr: any, idx: number) => {
      if (!rr) return;
      refRanges.push({
        id: rr.id || `rr-${t.id}-${rr.sortOrder ?? idx}`,
        testId: t.id,
        ...rr,
      });
    });
  }
  counts.referenceRanges = await runInBatches(client, refRanges, batchSize, 'backfill-refRanges', async (tx, batch) => {
    const validTests = await filterExistingIds(tx, 'TestCatalog', batch.map((r: any) => r.testId));
    let n = 0;
    for (const rr of batch) {
      if (!validTests.has(String(rr.testId))) continue;
      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "ReferenceRange" (
          "id", "testId", "label", "sex", "ageMin", "ageMax", "ageUnit",
          "low", "high", "text", "unit", "note", "source", "sourceUrl",
          "isUserEdited", "sortOrder", "createdAt", "updatedAt"
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        String(rr.id),
        String(rr.testId),
        String(rr.label || 'Default'),
        String(rr.sex || 'any'),
        rr.ageMin != null ? Number(rr.ageMin) : null,
        rr.ageMax != null ? Number(rr.ageMax) : null,
        String(rr.ageUnit || 'years'),
        rr.low != null ? Number(rr.low) : null,
        rr.high != null ? Number(rr.high) : null,
        rr.text ?? null,
        rr.unit ?? null,
        rr.note ?? null,
        rr.source ?? null,
        rr.sourceUrl ?? null,
        rr.isUserEdited ? 1 : 0,
        Number(rr.sortOrder ?? 0),
        toEpochMs(rr.createdAt, nowMs),
        toEpochMs(rr.updatedAt, nowMs)
      );
    }
    return n;
  });

  counts.panels = await runInBatches(client, store.panels || [], batchSize, 'backfill-panels', async (tx, batch) => {
    let n = 0;
    for (const p of batch) {
      if (!p?.id || !p?.name) continue;
      n += await tx.$executeRawUnsafe(
        'INSERT OR IGNORE INTO "TestPanel" ("id", "name", "description", "price") VALUES (?, ?, ?, ?);',
        String(p.id),
        String(p.name),
        p.description ?? null,
        Number(p.price ?? 0)
      );
    }
    return n;
  });

  const panelItems: Array<{ id: string; panelId: string; testId: string }> = [];
  for (const p of store.panels || []) {
    if (!p?.id || !Array.isArray(p.testIds)) continue;
    for (const tid of p.testIds) {
      if (!tid) continue;
      panelItems.push({ id: `${p.id}_${tid}`, panelId: String(p.id), testId: String(tid) });
    }
  }
  counts.panelItems = await runInBatches(client, panelItems, batchSize, 'backfill-panelItems', async (tx, batch) => {
    const validPanels = await filterExistingIds(tx, 'TestPanel', batch.map((x) => x.panelId));
    const validTests = await filterExistingIds(tx, 'TestCatalog', batch.map((x) => x.testId));
    let n = 0;
    for (const x of batch) {
      if (!validPanels.has(x.panelId) || !validTests.has(x.testId)) continue;
      n += await tx.$executeRawUnsafe(
        'INSERT OR IGNORE INTO "TestPanelItem" ("id", "panelId", "testId") VALUES (?, ?, ?);',
        x.id,
        x.panelId,
        x.testId
      );
    }
    return n;
  });

  // 4. Staff
  counts.staff = await runInBatches(client, store.staff || [], batchSize, 'backfill-staff', async (tx, batch) => {
    let n = 0;
    for (const st of batch) {
      if (!st?.id || !st?.name) continue;
      const username = String(st.username || st.email || st.id).trim();
      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "Staff" ("id", "name", "username", "email", "passwordHash", "role", "phone", "active", "createdAt")
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        String(st.id),
        String(st.name),
        username,
        st.email ?? null,
        String(st.passwordHash || ''),
        String(st.role || 'TECHNICIAN'),
        st.phone ?? null,
        st.active !== false ? 1 : 0,
        toEpochMs(st.createdAt, nowMs)
      );
    }
    return n;
  });

  // 5. ReferringDoctors
  counts.doctors = await runInBatches(client, store.doctors || [], batchSize, 'backfill-doctors', async (tx, batch) => {
    let n = 0;
    for (const d of batch) {
      if (!d?.id || !d?.name) continue;
      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "ReferringDoctor" ("id", "name", "phone", "clinic", "specialty", "commissionPercent", "isActive", "createdAt")
         VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
        String(d.id),
        String(d.name),
        d.phone ?? null,
        d.clinic ?? d.clinicAddress ?? null,
        d.specialty ?? null,
        Number(d.commissionPercent ?? 0),
        d.isActive !== false ? 1 : 0,
        toEpochMs(d.createdAt, nowMs)
      );
    }
    return n;
  });

  // 6. Patients (plus embedded patients on samples if missing from store.patients)
  const patientMap = new Map<string, any>();
  for (const p of store.patients || []) {
    if (p?.id) patientMap.set(String(p.id), p);
  }
  for (const s of store.samples || []) {
    const pid = s?.patientId || s?.patient?.id;
    if (pid && s?.patient && !patientMap.has(String(pid))) {
      patientMap.set(String(pid), { id: pid, ...s.patient });
    }
  }
  const allPatients = Array.from(patientMap.values());
  counts.patients = await runInBatches(client, allPatients, batchSize, 'backfill-patients', async (tx, batch) => {
    const validDoctors = await filterExistingIds(tx, 'ReferringDoctor', batch.map((p: any) => p?.referringDoctorId));
    let n = 0;
    for (const p of batch) {
      if (!p?.id || !p?.name) continue;
      const docId = p.referringDoctorId && validDoctors.has(String(p.referringDoctorId)) ? String(p.referringDoctorId) : null;
      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "Patient" (
          "id", "name", "normalizedName", "phone", "normalizedPhone", "age", "ageMonths", "ageDays",
          "birthDate", "birthDateEstimated", "gender", "referringDoctorId", "referringDoctorName",
          "companyName", "address", "notes", "isDeleted", "deletedAt", "createdAt", "updatedAt"
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        String(p.id),
        String(p.name),
        normalizeArabic(String(p.name)),
        p.phone ?? null,
        normalizePhone(p.phone),
        p.age != null ? Math.trunc(Number(p.age)) : null,
        p.ageMonths != null ? Math.trunc(Number(p.ageMonths)) : null,
        p.ageDays != null ? Math.trunc(Number(p.ageDays)) : null,
        toEpochMs(p.birthDate),
        p.birthDateEstimated != null ? (p.birthDateEstimated ? 1 : 0) : 0,
        p.gender ?? null,
        docId,
        p.referringDoctorName ?? null,
        p.companyName ?? null,
        p.address ?? null,
        p.notes ?? null,
        p.isDeleted ? 1 : 0,
        toEpochMs(p.deletedAt),
        toEpochMs(p.createdAt, nowMs),
        toEpochMs(p.updatedAt ?? p.createdAt)
      );
    }
    return n;
  });

  // 7. Samples & SampleTests
  counts.samples = await runInBatches(client, store.samples || [], batchSize, 'backfill-samples', async (tx, batch) => {
    const validPatients = await filterExistingIds(tx, 'Patient', batch.map((s: any) => s?.patientId || s?.patient?.id));
    const validDoctors = await filterExistingIds(tx, 'ReferringDoctor', batch.map((s: any) => s?.doctorId));
    let n = 0;
    for (const s of batch) {
      const pid = String(s?.patientId || s?.patient?.id || '');
      if (!s?.id || s?.sampleNumber == null || !pid || !validPatients.has(pid)) continue;
      const docId = s.doctorId && validDoctors.has(String(s.doctorId)) ? String(s.doctorId) : null;
      const criticalJson = Array.isArray(s.criticalCallLogs) && s.criticalCallLogs.length > 0
        ? JSON.stringify(s.criticalCallLogs)
        : (typeof s.criticalCallLogsJson === 'string' ? s.criticalCallLogsJson : null);

      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "Sample" (
          "id", "sampleNumber", "patientId", "doctorId", "referringDoctorName", "companyName",
          "doctorCommission", "status", "isUrgent", "priceTotal", "discount", "discountPercent",
          "paidAmount", "remainingAmount", "paymentStatus", "paymentMethod", "notes",
          "rejectionReason", "rejectionNotes", "rejectedAt", "rejectedBy", "criticalCallLogsJson",
          "createdById", "collectionTime", "deliveredAt", "isDeleted", "deletedAt", "createdAt", "updatedAt"
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        String(s.id),
        Math.trunc(Number(s.sampleNumber)),
        pid,
        docId,
        s.referringDoctorName ?? s.doctor?.name ?? null,
        s.companyName ?? null,
        Number(s.doctorCommission ?? 0),
        String(s.status || 'RECEIVED'),
        s.isUrgent ? 1 : 0,
        Number(s.priceTotal ?? 0),
        Number(s.discount ?? 0),
        Number(s.discountPercent ?? 0),
        Number(s.paidAmount ?? 0),
        Number(s.remainingAmount ?? 0),
        s.paymentStatus ?? null,
        String(s.paymentMethod || 'نقداً'),
        s.notes ?? null,
        s.rejectionReason ?? null,
        s.rejectionNotes ?? null,
        toEpochMs(s.rejectedAt),
        s.rejectedBy ?? null,
        criticalJson,
        String(s.createdById || 'single_operator'),
        toEpochMs(s.collectionTime ?? s.createdAt, nowMs),
        toEpochMs(s.deliveredAt),
        s.isDeleted ? 1 : 0,
        toEpochMs(s.deletedAt),
        toEpochMs(s.createdAt, nowMs),
        toEpochMs(s.updatedAt ?? s.createdAt)
      );
    }
    return n;
  });

  const sampleTestRows: any[] = [];
  for (const s of store.samples || []) {
    if (!s?.id || !Array.isArray(s.tests)) continue;
    const seenKeys = new Set<string>();
    for (const st of s.tests) {
      const testId = st?.testId || st?.test?.id || st?.id;
      if (!testId) continue;
      const dedupKey = `${s.id}:${testId}`;
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);
      sampleTestRows.push({
        id: String(st.sampleTestId || st.id || `${s.id}_${testId}`),
        sampleId: String(s.id),
        testId: String(testId),
        raw: st,
        fallbackCreatedAt: s.createdAt,
      });
    }
  }
  counts.sampleTests = await runInBatches(client, sampleTestRows, batchSize, 'backfill-sampleTests', async (tx, batch) => {
    const validSamples = await filterExistingIds(tx, 'Sample', batch.map((x) => x.sampleId));
    const validTests = await filterExistingIds(tx, 'TestCatalog', batch.map((x) => x.testId));
    let n = 0;
    for (const item of batch) {
      if (!validSamples.has(item.sampleId) || !validTests.has(item.testId)) continue;
      const st = item.raw;
      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "SampleTest" (
          "id", "sampleId", "testId", "resultValue", "status", "notes",
          "isAbnormal", "isCritical", "interpretation", "technicianNotes", "crystals",
          "includePrevious", "isCalculated", "isDirectOverride",
          "priceAtTime", "costAtTime", "refRangeLow", "refRangeHigh", "refRangeText", "unit",
          "isAutoImported", "importedFrom", "importedAt", "enteredById", "enteredAt", "createdAt"
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        item.id,
        item.sampleId,
        item.testId,
        st.resultValue != null ? String(st.resultValue) : (st.value != null ? String(st.value) : null),
        String(st.status || (st.resultValue != null || st.value != null ? 'COMPLETED' : 'PENDING')),
        st.notes ?? null,
        st.isAbnormal ? 1 : 0,
        st.isCritical ? 1 : 0,
        st.interpretation ?? null,
        st.technicianNotes ?? null,
        st.crystals ?? null,
        st.includePrevious !== false ? 1 : 0,
        st.isCalculated ? 1 : 0,
        st.isDirectOverride ? 1 : 0,
        Number(st.priceAtTime ?? st.price ?? st.test?.price ?? 0),
        Number(st.costAtTime ?? st.cost ?? st.test?.costEstimate ?? 0),
        st.refRangeLow != null ? Number(st.refRangeLow) : null,
        st.refRangeHigh != null ? Number(st.refRangeHigh) : null,
        st.refRangeText ?? st.normalRange ?? null,
        st.unit ?? null,
        st.isAutoImported ? 1 : 0,
        st.importedFrom ?? null,
        toEpochMs(st.importedAt),
        st.enteredById ?? null,
        toEpochMs(st.enteredAt ?? st.completedAt),
        toEpochMs(st.createdAt ?? item.fallbackCreatedAt, nowMs)
      );
    }
    return n;
  });

  // 8. LabDevices & DeviceTestMappings (preserve existing IDs & LabDevice.apiKeys)
  counts.devices = await runInBatches(client, store.devices || [], batchSize, 'backfill-devices', async (tx, batch) => {
    let n = 0;
    for (const d of batch) {
      if (!d?.id || !d?.name) continue;
      const apiKey = d.apiKey && String(d.apiKey).trim().length > 0
        ? String(d.apiKey).trim()
        : crypto.randomBytes(24).toString('hex');
      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "LabDevice" (
          "id", "name", "brand", "model", "category", "connectionType", "protocol",
          "ipAddress", "port", "comPort", "baudRate", "dataBits", "stopBits", "parity", "filePath",
          "apiKey", "isActive", "autoMatchSample", "status", "lastSeenAt", "notes", "createdAt", "updatedAt"
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        String(d.id),
        String(d.name),
        String(d.brand || 'Other'),
        String(d.model || d.name),
        String(d.category || 'CBC'),
        String(d.connectionType || 'TCP_IP'),
        String(d.protocol || 'ASTM_1394'),
        d.ipAddress ?? null,
        d.port != null ? Math.trunc(Number(d.port)) : null,
        d.comPort ?? null,
        d.baudRate != null ? Math.trunc(Number(d.baudRate)) : null,
        d.dataBits != null ? Math.trunc(Number(d.dataBits)) : null,
        d.stopBits != null ? Math.trunc(Number(d.stopBits)) : null,
        d.parity ?? null,
        d.filePath ?? null,
        apiKey,
        d.isActive !== false ? 1 : 0,
        d.autoMatchSample !== false ? 1 : 0,
        String(d.status || 'OFFLINE'),
        toEpochMs(d.lastSeenAt ?? d.lastCommunication),
        d.notes ?? null,
        toEpochMs(d.createdAt, nowMs),
        toEpochMs(d.updatedAt ?? d.createdAt, nowMs)
      );
    }
    return n;
  });

  const allMappings: any[] = [];
  for (const d of store.devices || []) {
    for (const m of d?.mappings || []) {
      if (m) allMappings.push({ ...m, deviceId: m.deviceId || d.id });
    }
  }
  for (const m of store.deviceMappings || []) {
    if (m) allMappings.push(m);
  }
  counts.deviceMappings = await runInBatches(client, allMappings, batchSize, 'backfill-deviceMappings', async (tx, batch) => {
    const validDevs = await filterExistingIds(tx, 'LabDevice', batch.map((m: any) => m?.deviceId));
    const validTests = await filterExistingIds(tx, 'TestCatalog', batch.map((m: any) => m?.testCatalogId));
    let n = 0;
    for (const m of batch) {
      if (!m?.id || !m?.deviceId || !m?.deviceTestCode || !m?.testCatalogId) continue;
      if (!validDevs.has(String(m.deviceId)) || !validTests.has(String(m.testCatalogId))) continue;
      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "DeviceTestMapping" (
          "id", "deviceId", "deviceTestCode", "deviceTestName", "testCatalogId", "unit", "multiplier", "createdAt"
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
        String(m.id),
        String(m.deviceId),
        String(m.deviceTestCode),
        m.deviceTestName ?? null,
        String(m.testCatalogId),
        m.unit ?? null,
        Number(m.multiplier ?? 1.0),
        toEpochMs(m.createdAt, nowMs)
      );
    }
    return n;
  });

  // 9. IncomingResults & DeviceRawLogs
  counts.incomingResults = await runInBatches(client, store.incomingResults || [], batchSize, 'backfill-incomingResults', async (tx, batch) => {
    const validDevs = await filterExistingIds(tx, 'LabDevice', batch.map((r: any) => r?.deviceId));
    let n = 0;
    for (const r of batch) {
      if (!r?.id || !r?.deviceId || !r?.testCode || !validDevs.has(String(r.deviceId))) continue;
      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "IncomingResult" (
          "id", "deviceId", "deviceName", "protocol", "sampleNumber", "sampleBarcode", "patientName",
          "testCode", "testName", "resultValue", "unit", "flags", "isAbnormal", "isCritical", "rawFrame",
          "status", "matchedSampleId", "matchedSampleNumber", "matchedTestCatalogId", "matchedSampleTestId",
          "appliedAt", "receivedAt"
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        String(r.id),
        String(r.deviceId),
        r.deviceName ?? null,
        r.protocol ?? null,
        r.sampleNumber != null ? Math.trunc(Number(r.sampleNumber)) : null,
        r.sampleBarcode ?? null,
        r.patientName ?? null,
        String(r.testCode),
        r.testName ?? null,
        String(r.resultValue ?? r.value ?? ''),
        r.unit ?? null,
        r.flags ?? null,
        r.isAbnormal ? 1 : 0,
        r.isCritical ? 1 : 0,
        r.rawFrame ?? null,
        String(r.status || 'PENDING'),
        r.matchedSampleId ?? null,
        r.matchedSampleNumber != null ? Math.trunc(Number(r.matchedSampleNumber)) : null,
        r.matchedTestCatalogId ?? null,
        r.matchedSampleTestId ?? null,
        toEpochMs(r.appliedAt),
        toEpochMs(r.receivedAt ?? r.createdAt, nowMs)
      );
    }
    return n;
  });

  counts.deviceRawLogs = await runInBatches(client, store.deviceRawLogs || [], batchSize, 'backfill-deviceRawLogs', async (tx, batch) => {
    const validDevs = await filterExistingIds(tx, 'LabDevice', batch.map((l: any) => l?.deviceId));
    let n = 0;
    for (const l of batch) {
      if (!l?.id || !l?.deviceId || !validDevs.has(String(l.deviceId))) continue;
      const msg = String(l.message ?? l.summary ?? l.rawPayload ?? '');
      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "DeviceRawLog" (
          "id", "deviceId", "direction", "protocol", "message", "rawPayload",
          "parsedCount", "dedupHash", "status", "error", "processedAt", "createdAt"
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        String(l.id),
        String(l.deviceId),
        String(l.direction || 'INCOMING'),
        l.protocol ?? null,
        msg,
        l.rawPayload ?? null,
        l.parsedCount != null ? Math.trunc(Number(l.parsedCount)) : null,
        l.dedupHash ?? null,
        String(l.status || 'APPLIED'),
        l.error ?? null,
        toEpochMs(l.processedAt ?? l.createdAt),
        toEpochMs(l.createdAt, nowMs)
      );
    }
    return n;
  });

  // 10. Debtors & DebtRecords
  counts.debtors = await runInBatches(client, store.debtors || [], batchSize, 'backfill-debtors', async (tx, batch) => {
    let n = 0;
    for (const d of batch) {
      if (!d?.id || !d?.name) continue;
      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "Debtor" ("id", "name", "phone", "notes", "type", "patientId", "createdAt")
         VALUES (?, ?, ?, ?, ?, ?, ?);`,
        String(d.id),
        String(d.name),
        d.phone ?? null,
        d.notes ?? null,
        String(d.type || 'PATIENT'),
        d.patientId ?? null,
        toEpochMs(d.createdAt, nowMs)
      );
    }
    return n;
  });

  const debtRecords: any[] = [...(store.debtTransactions || [])];
  for (const d of store.debtors || []) {
    if (Array.isArray(d?.transactions)) {
      for (const t of d.transactions) {
        if (t) debtRecords.push({ ...t, debtorId: t.debtorId || d.id });
      }
    }
  }
  counts.debtRecords = await runInBatches(client, debtRecords, batchSize, 'backfill-debtRecords', async (tx, batch) => {
    const validDebtors = await filterExistingIds(tx, 'Debtor', batch.map((r: any) => r?.debtorId));
    const validSamples = await filterExistingIds(tx, 'Sample', batch.map((r: any) => r?.sampleId));
    let n = 0;
    for (const r of batch) {
      if (!r?.id || !r?.debtorId || !validDebtors.has(String(r.debtorId))) continue;
      const sampleId = r.sampleId && validSamples.has(String(r.sampleId)) ? String(r.sampleId) : null;
      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "DebtRecord" (
          "id", "debtorId", "sampleId", "type", "amount", "paymentMethod", "voucherNumber", "notes", "createdAt"
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        String(r.id),
        String(r.debtorId),
        sampleId,
        String(r.type || 'DEBT'),
        Number(r.amount ?? 0),
        String(r.paymentMethod || 'نقداً'),
        r.voucherNumber != null && Number.isFinite(Number(r.voucherNumber)) ? Math.trunc(Number(r.voucherNumber)) : null,
        r.notes ?? null,
        toEpochMs(r.createdAt, nowMs)
      );
    }
    return n;
  });

  // 11. Expenses & FinancialTransactions
  counts.expenses = await runInBatches(client, store.expenses || [], batchSize, 'backfill-expenses', async (tx, batch) => {
    let n = 0;
    for (const e of batch) {
      if (!e?.id || !e?.description) continue;
      const dateMs = toEpochMs(e.date ?? e.createdAt, nowMs);
      const createdMs = toEpochMs(e.createdAt ?? e.date, nowMs);
      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "Expense" (
          "id", "voucherNumber", "description", "amount", "category", "paymentMethod", "staffName", "date", "createdAt"
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        String(e.id),
        e.voucherNumber != null && Number.isFinite(Number(e.voucherNumber)) ? Math.trunc(Number(e.voucherNumber)) : null,
        String(e.description),
        Number(e.amount ?? 0),
        String(e.category || 'مصاريف تشغيلية'),
        String(e.paymentMethod || 'نقداً'),
        e.staff?.name ?? e.staffName ?? null,
        dateMs,
        createdMs
      );
    }
    return n;
  });

  // Compute safe fallback voucher numbers only if legacy JSON row lacks one.
  const voucherFloorRows: any[] = await client.$queryRawUnsafe(
    'SELECT COALESCE(MAX("voucherNumber"), 1000) AS maxV FROM "FinancialTransaction";'
  );
  let nextSyntheticVoucher = Math.max(
    1000,
    Array.isArray(voucherFloorRows) && voucherFloorRows[0]?.maxV ? Number(voucherFloorRows[0].maxV) : 1000
  );
  for (const ft of store.financialTransactions || []) {
    const v = Number(ft?.voucherNumber);
    if (Number.isFinite(v) && v > nextSyntheticVoucher) {
      nextSyntheticVoucher = Math.trunc(v);
    }
  }

  counts.financialTransactions = await runInBatches(client, store.financialTransactions || [], batchSize, 'backfill-financialTransactions', async (tx, batch) => {
    const validPatients = await filterExistingIds(tx, 'Patient', batch.map((f: any) => f?.patientId));
    const validSamples = await filterExistingIds(tx, 'Sample', batch.map((f: any) => f?.sampleId));
    const validDebtors = await filterExistingIds(tx, 'Debtor', batch.map((f: any) => f?.debtorId));
    const validDoctors = await filterExistingIds(tx, 'ReferringDoctor', batch.map((f: any) => f?.doctorId));
    let n = 0;
    for (const ft of batch) {
      if (!ft?.id) continue;
      const rawV = Number(ft.voucherNumber);
      const voucherNumber = Number.isFinite(rawV) && rawV > 0 ? Math.trunc(rawV) : ++nextSyntheticVoucher;
      const pid = ft.patientId && validPatients.has(String(ft.patientId)) ? String(ft.patientId) : null;
      const sid = ft.sampleId && validSamples.has(String(ft.sampleId)) ? String(ft.sampleId) : null;
      const did = ft.debtorId && validDebtors.has(String(ft.debtorId)) ? String(ft.debtorId) : null;
      const docId = ft.doctorId && validDoctors.has(String(ft.doctorId)) ? String(ft.doctorId) : null;

      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "FinancialTransaction" (
          "id", "voucherNumber", "type", "category", "amount", "paymentMethod",
          "patientId", "sampleId", "debtorId", "doctorId", "createdById", "description", "notes", "createdAt"
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        String(ft.id),
        voucherNumber,
        String(ft.type || 'INCOME'),
        ft.category ?? null,
        Number(ft.amount ?? 0),
        String(ft.paymentMethod || 'نقداً'),
        pid,
        sid,
        did,
        docId,
        String(ft.createdById || 'single_operator'),
        ft.description ?? null,
        ft.notes ?? ft.description ?? null,
        toEpochMs(ft.createdAt ?? ft.date, nowMs)
      );
    }
    return n;
  });

  // 12. CashDrawerShifts
  counts.shifts = await runInBatches(client, store.shifts || [], batchSize, 'backfill-shifts', async (tx, batch) => {
    let n = 0;
    for (const sh of batch) {
      if (!sh?.id || sh?.shiftNumber == null) continue;
      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "CashDrawerShift" (
          "id", "shiftNumber", "openedById", "closedById", "openedAt", "closedAt",
          "startingCash", "expectedCash", "actualCash", "discrepancy", "status", "notes", "createdAt"
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        String(sh.id),
        Math.trunc(Number(sh.shiftNumber)),
        String(sh.openedById || 'single_operator'),
        sh.closedById ?? null,
        toEpochMs(sh.openedAt ?? sh.createdAt, nowMs),
        toEpochMs(sh.closedAt),
        Number(sh.startingCash ?? 0),
        sh.expectedCash != null ? Number(sh.expectedCash) : null,
        sh.actualCash != null ? Number(sh.actualCash) : null,
        sh.discrepancy != null ? Number(sh.discrepancy) : null,
        String(sh.status || 'OPEN'),
        sh.notes ?? null,
        toEpochMs(sh.createdAt ?? sh.openedAt, nowMs)
      );
    }
    return n;
  });

  // 13. InventoryItems & InventoryTransactions
  counts.inventoryItems = await runInBatches(client, store.inventoryItems || [], batchSize, 'backfill-inventoryItems', async (tx, batch) => {
    let n = 0;
    for (const item of batch) {
      if (!item?.id || !item?.name) continue;
      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "InventoryItem" (
          "id", "catalogCode", "name", "category", "unit", "quantity", "reorderThreshold",
          "expiryDate", "receivedDate", "openVialDays", "openedAt", "alertThresholdDays",
          "storageCondition", "supplier", "costPerUnit", "lotNumber", "isActive", "calculatedStabilityExpiry"
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        String(item.id),
        item.catalogCode ?? item.code ?? null,
        String(item.name),
        String(item.category || 'REAGENT'),
        String(item.unit || 'فحص'),
        Number(item.quantity ?? 0),
        Number(item.reorderThreshold ?? item.minStockLevel ?? 5),
        toEpochMs(item.expiryDate),
        toEpochMs(item.receivedDate ?? item.createdAt, nowMs),
        item.openVialDays != null
          ? Math.trunc(Number(item.openVialDays))
          : (item.onBoardStabilityDays != null ? Math.trunc(Number(item.onBoardStabilityDays)) : null),
        toEpochMs(item.openedAt),
        Math.trunc(Number(item.alertThresholdDays ?? 30)),
        item.storageCondition ?? '2-8°C',
        item.supplier ?? item.supplierName ?? null,
        Number(item.costPerUnit ?? 0),
        item.lotNumber ?? null,
        item.isActive !== false ? 1 : 0,
        toEpochMs(item.calculatedStabilityExpiry)
      );
    }
    return n;
  });

  const invTxs: any[] = [...(store.inventoryTransactions || [])];
  for (const item of store.inventoryItems || []) {
    if (Array.isArray(item?.transactions)) {
      for (const tx of item.transactions) {
        if (tx) invTxs.push({ ...tx, itemId: tx.itemId || item.id });
      }
    }
  }
  counts.inventoryTransactions = await runInBatches(client, invTxs, batchSize, 'backfill-inventoryTransactions', async (tx, batch) => {
    const validItems = await filterExistingIds(tx, 'InventoryItem', batch.map((t: any) => t?.itemId));
    let n = 0;
    for (const it of batch) {
      if (!it?.id || !it?.itemId || !validItems.has(String(it.itemId))) continue;
      n += await tx.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "InventoryTransaction" (
          "id", "itemId", "type", "quantity", "notes", "relatedSampleTestId", "date"
        ) VALUES (?, ?, ?, ?, ?, ?, ?);`,
        String(it.id),
        String(it.itemId),
        String(it.type || 'IN'),
        Number(it.quantity ?? 0),
        it.notes ?? it.reason ?? null,
        it.relatedSampleTestId ?? it.sampleId ?? null,
        toEpochMs(it.date ?? it.createdAt, nowMs)
      );
    }
    return n;
  });

  // 14. License & SystemKV metadata
  counts.license = await withSqliteRetry(() => backfillLicenseAndCounters(client, store), 'backfill-license-kv');

  return counts;
}

const SQL_FT_EPOCH_SEC = `
  CASE
    WHEN typeof("createdAt") IN ('integer', 'real') THEN
      CASE
        WHEN "createdAt" > 0 AND "createdAt" < 100000000000 THEN CAST("createdAt" AS REAL)
        ELSE CAST("createdAt" AS REAL) / 1000.0
      END
    WHEN typeof("createdAt") = 'text'
      AND LENGTH(TRIM("createdAt")) BETWEEN 12 AND 16
      AND NOT (TRIM("createdAt") GLOB '*[^0-9]*')
      THEN CAST(TRIM("createdAt") AS REAL) / 1000.0
    WHEN typeof("createdAt") = 'text'
      AND LENGTH(TRIM("createdAt")) BETWEEN 9 AND 11
      AND NOT (TRIM("createdAt") GLOB '*[^0-9]*')
      THEN CAST(TRIM("createdAt") AS REAL)
    ELSE unixepoch("createdAt")
  END
`;

const SQL_FT_DAY = `strftime('%Y-%m-%d', ${SQL_FT_EPOCH_SEC}, 'unixepoch', 'localtime')`;
const SQL_SAMPLE_DAY = `strftime('%Y-%m-%d', ${SQL_FT_EPOCH_SEC}, 'unixepoch', 'localtime')`;

const SQL_IS_REVENUE_TYPE = `UPPER(TRIM("type")) IN ('INCOME_SAMPLE', 'DEBT_PAYMENT', 'INCOME', 'PAYMENT')`;
const SQL_IS_REVENUE_REVERSAL_TYPE = `UPPER(TRIM("type")) IN ('REFUND', 'REVENUE_VOID', 'VOID')`;
const SQL_IS_EXPENSE_TYPE = `UPPER(TRIM("type")) IN ('EXPENSE', 'SUPPLIER_PAYMENT', 'DOCTOR_COMMISSION')`;
const SQL_IS_EXPENSE_REVERSAL_TYPE = `UPPER(TRIM("type")) IN ('EXPENSE_VOID', 'COMMISSION_VOID', 'VOID_EXPENSE')`;
const SQL_IS_ELECTRONIC_METHOD = `(
  LOWER(COALESCE("paymentMethod", '')) LIKE '%zain%'
  OR LOWER(COALESCE("paymentMethod", '')) LIKE '%card%'
  OR LOWER(COALESCE("paymentMethod", '')) LIKE '%pos%'
  OR LOWER(COALESCE("paymentMethod", '')) LIKE '%transfer%'
  OR LOWER(COALESCE("paymentMethod", '')) LIKE '%electronic%'
  OR COALESCE("paymentMethod", '') LIKE '%زين%'
  OR COALESCE("paymentMethod", '') LIKE '%بطاقة%'
  OR COALESCE("paymentMethod", '') LIKE '%تحويل%'
)`;

/**
 * Aggregates FinancialTransaction (revenue/expenses/refunds/cash/electronic) and active Sample counts
 * into DailyFinancialSummary in local wall-clock YYYY-MM-DD buckets.
 */
export async function incrementDailyFinancialSummaryInTx(
  tx: { $executeRawUnsafe: (query: string, ...values: any[]) => Promise<any> },
  delta: {
    day: string;
    revenue?: number;
    expenses?: number;
    refunds?: number;
    cashTotal?: number;
    electronicTotal?: number;
    sampleCount?: number;
  }
): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(delta.day)) return;
  await tx.$executeRawUnsafe(
    `INSERT INTO "DailyFinancialSummary" (
       "day", "revenue", "expenses", "refunds", "cashTotal", "electronicTotal", "sampleCount", "updatedAt"
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT("day") DO UPDATE SET
       "revenue" = "revenue" + excluded."revenue",
       "expenses" = "expenses" + excluded."expenses",
       "refunds" = "refunds" + excluded."refunds",
       "cashTotal" = "cashTotal" + excluded."cashTotal",
       "electronicTotal" = "electronicTotal" + excluded."electronicTotal",
       "sampleCount" = "sampleCount" + excluded."sampleCount",
       "updatedAt" = excluded."updatedAt";`,
    delta.day,
    Number(delta.revenue || 0),
    Number(delta.expenses || 0),
    Number(delta.refunds || 0),
    Number(delta.cashTotal || 0),
    Number(delta.electronicTotal || 0),
    Math.trunc(Number(delta.sampleCount || 0)),
    Date.now()
  );
}

/**
 * Atomically recomputes DailyFinancialSummary rows INSIDE an active Prisma transaction (AUD-56 / AUD-103).
 * Accounts for immutable accounting reversals (REFUND, REVENUE_VOID, VOID, EXPENSE_VOID, COMMISSION_VOID).
 */
export async function recomputeDailyFinancialSummariesInTx(
  tx: { $executeRawUnsafe: (query: string, ...values: any[]) => Promise<any> },
  days?: string[]
): Promise<number> {
  const validDays = Array.isArray(days)
    ? Array.from(new Set(days.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))).sort()
    : null;
  const nowMs = Date.now();

  let minMs = 0;
  let maxMs = Number.MAX_SAFE_INTEGER;
  if (validDays && validDays.length > 0) {
    const [sy, sm, sd] = validDays[0].split('-').map(Number);
    const [ey, em, ed] = validDays[validDays.length - 1].split('-').map(Number);
    minMs = new Date(sy, sm - 1, sd, 0, 0, 0, 0).getTime() - 86_400_000;
    maxMs = new Date(ey, em - 1, ed, 23, 59, 59, 999).getTime() + 86_400_000;
  }

  let dayFilterClause = '';
  let ftPreFilter = '';
  let smpPreFilter = 'WHERE "isDeleted" = 0';
  const params: any[] = [];

  if (validDays && validDays.length > 0) {
    const placeholders = validDays.map(() => '?').join(',');
    await tx.$executeRawUnsafe(
      `DELETE FROM "DailyFinancialSummary" WHERE "day" IN (${placeholders});`,
      ...validDays
    );
    ftPreFilter = 'WHERE ("createdAt" >= ? AND "createdAt" <= ?)';
    smpPreFilter = 'WHERE "isDeleted" = 0 AND ("createdAt" >= ? AND "createdAt" <= ?)';
    params.push(minMs, maxMs, minMs, maxMs);
    dayFilterClause = `WHERE day IN (${placeholders})`;
    params.push(nowMs, ...validDays);
  } else {
    await tx.$executeRawUnsafe('DELETE FROM "DailyFinancialSummary";');
    params.push(nowMs);
  }

  const inserted = await tx.$executeRawUnsafe(
    `
    WITH ft_daily AS (
      SELECT
        ${SQL_FT_DAY} AS day,
        SUM(
          CASE
            WHEN ${SQL_IS_REVENUE_TYPE} THEN "amount"
            WHEN ${SQL_IS_REVENUE_REVERSAL_TYPE} THEN -ABS("amount")
            ELSE 0
          END
        ) AS revenue,
        SUM(
          CASE
            WHEN ${SQL_IS_EXPENSE_TYPE} THEN "amount"
            WHEN ${SQL_IS_EXPENSE_REVERSAL_TYPE} THEN -ABS("amount")
            ELSE 0
          END
        ) AS expenses,
        SUM(CASE WHEN ${SQL_IS_REVENUE_REVERSAL_TYPE} THEN ABS("amount") ELSE 0 END) AS refunds,
        SUM(
          CASE
            WHEN ${SQL_IS_REVENUE_TYPE}
              AND LOWER(TRIM(COALESCE("paymentMethod", ''))) NOT IN ('debt', 'آجل')
              AND NOT ${SQL_IS_ELECTRONIC_METHOD}
            THEN "amount"
            WHEN ${SQL_IS_REVENUE_REVERSAL_TYPE}
              AND LOWER(TRIM(COALESCE("paymentMethod", ''))) NOT IN ('debt', 'آجل')
              AND NOT ${SQL_IS_ELECTRONIC_METHOD}
            THEN -ABS("amount")
            ELSE 0
          END
        ) AS cashTotal,
        SUM(
          CASE
            WHEN ${SQL_IS_REVENUE_TYPE} AND ${SQL_IS_ELECTRONIC_METHOD}
            THEN "amount"
            WHEN ${SQL_IS_REVENUE_REVERSAL_TYPE} AND ${SQL_IS_ELECTRONIC_METHOD}
            THEN -ABS("amount")
            ELSE 0
          END
        ) AS electronicTotal,
        0 AS sampleCount
      FROM "FinancialTransaction"
      ${ftPreFilter}
      GROUP BY day
    ),
    smp_daily AS (
      SELECT
        ${SQL_SAMPLE_DAY} AS day,
        0 AS revenue,
        0 AS expenses,
        0 AS refunds,
        0 AS cashTotal,
        0 AS electronicTotal,
        COUNT(*) AS sampleCount
      FROM "Sample"
      ${smpPreFilter}
      GROUP BY day
    ),
    combined AS (
      SELECT * FROM ft_daily WHERE day IS NOT NULL AND LENGTH(day) = 10
      UNION ALL
      SELECT * FROM smp_daily WHERE day IS NOT NULL AND LENGTH(day) = 10
    )
    INSERT INTO "DailyFinancialSummary" (
      "day", "revenue", "expenses", "refunds", "cashTotal", "electronicTotal", "sampleCount", "updatedAt"
    )
    SELECT
      day,
      COALESCE(SUM(revenue), 0) AS revenue,
      COALESCE(SUM(expenses), 0) AS expenses,
      COALESCE(SUM(refunds), 0) AS refunds,
      COALESCE(SUM(cashTotal), 0) AS cashTotal,
      COALESCE(SUM(electronicTotal), 0) AS electronicTotal,
      COALESCE(SUM(sampleCount), 0) AS sampleCount,
      ? AS updatedAt
    FROM combined
    ${dayFilterClause}
    GROUP BY day
    ON CONFLICT("day") DO UPDATE SET
      "revenue" = excluded."revenue",
      "expenses" = excluded."expenses",
      "refunds" = excluded."refunds",
      "cashTotal" = excluded."cashTotal",
      "electronicTotal" = excluded."electronicTotal",
      "sampleCount" = excluded."sampleCount",
      "updatedAt" = excluded."updatedAt";
    `,
    ...params
  );

  return Number(inserted || 0);
}

export async function recomputeDailyFinancialSummaries(
  client: PrismaClient,
  days?: string[]
): Promise<number> {
  return withSqliteRetry(
    () =>
      client.$transaction(
        (tx) => recomputeDailyFinancialSummariesInTx(tx, days),
        { maxWait: 15000, timeout: 120000 }
      ),
    'recompute-daily-financial-summary'
  );
}

/**
 * Atomically adjusts DailyTestUsageSummary inside a clinical write transaction (Batch 5B / AUD-28).
 */
export async function incrementDailyTestUsageInTx(
  tx: { $executeRawUnsafe: (query: string, ...values: any[]) => Promise<any> },
  day: string,
  items: Array<{ testId: string; countDelta: number; revenueDelta: number; costDelta: number }>
): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Array.isArray(items) || items.length === 0) return;
  const nowMs = Date.now();
  const grouped = new Map<string, { count: number; rev: number; cost: number }>();
  for (const it of items) {
    const tid = String(it.testId || '').trim();
    if (!tid) continue;
    const prev = grouped.get(tid) || { count: 0, rev: 0, cost: 0 };
    prev.count += Math.trunc(Number(it.countDelta || 0));
    prev.rev += Number(it.revenueDelta || 0);
    prev.cost += Number(it.costDelta || 0);
    grouped.set(tid, prev);
  }
  for (const [testId, agg] of Array.from(grouped.entries())) {
    if (agg.count === 0 && agg.rev === 0 && agg.cost === 0) continue;
    await tx.$executeRawUnsafe(
      `INSERT INTO "DailyTestUsageSummary" ("day", "testId", "count", "totalRevenue", "totalCost", "updatedAt")
       VALUES (?, ?, MAX(0, ?), MAX(0.0, ?), MAX(0.0, ?), ?)
       ON CONFLICT("day", "testId") DO UPDATE SET
         "count" = MAX(0, "count" + ?),
         "totalRevenue" = MAX(0.0, "totalRevenue" + ?),
         "totalCost" = MAX(0.0, "totalCost" + ?),
         "updatedAt" = excluded."updatedAt";`,
      day,
      testId,
      agg.count,
      agg.rev,
      agg.cost,
      nowMs,
      agg.count,
      agg.rev,
      agg.cost
    );
    await tx.$executeRawUnsafe(
      `INSERT INTO "TotalTestUsageSummary" ("testId", "count", "totalRevenue", "totalCost", "updatedAt")
       VALUES (?, MAX(0, ?), MAX(0.0, ?), MAX(0.0, ?), ?)
       ON CONFLICT("testId") DO UPDATE SET
         "count" = MAX(0, "count" + ?),
         "totalRevenue" = MAX(0.0, "totalRevenue" + ?),
         "totalCost" = MAX(0.0, "totalCost" + ?),
         "updatedAt" = excluded."updatedAt";`,
      testId,
      agg.count,
      agg.rev,
      agg.cost,
      nowMs,
      agg.count,
      agg.rev,
      agg.cost
    );
  }
}

/**
 * Atomically recomputes DailyTestUsageSummary INSIDE an active Prisma transaction (AUD-56).
 * Excludes soft-deleted/rejected samples and CANCELLED sample tests.
 */
export async function recomputeDailyTestUsageSummariesInTx(
  tx: {
    $executeRawUnsafe: (query: string, ...values: any[]) => Promise<any>;
    $queryRawUnsafe?: <T = any>(query: string, ...values: any[]) => Promise<T>;
  },
  days?: string[]
): Promise<number> {
  const validDays = Array.isArray(days)
    ? Array.from(new Set(days.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))).sort()
    : null;
  const nowMs = Date.now();

  let minMs = 0;
  let maxMs = Number.MAX_SAFE_INTEGER;
  if (validDays && validDays.length > 0) {
    const [sy, sm, sd] = validDays[0].split('-').map(Number);
    const [ey, em, ed] = validDays[validDays.length - 1].split('-').map(Number);
    minMs = new Date(sy, sm - 1, sd, 0, 0, 0, 0).getTime() - 86_400_000;
    maxMs = new Date(ey, em - 1, ed, 23, 59, 59, 999).getTime() + 86_400_000;
  }

  let smpPreFilter = `WHERE "isDeleted" = 0 AND "status" != 'REJECTED'`;
  let outerDayWhere = '';
  const params: any[] = [];

  let prevTouchedTestIds: string[] = [];
  if (validDays && validDays.length > 0) {
    const placeholders = validDays.map(() => '?').join(',');
    if (typeof tx.$queryRawUnsafe === 'function') {
      const prevRows = await tx.$queryRawUnsafe<Array<{ testId: string }>>(
        `SELECT DISTINCT "testId" AS testId FROM "DailyTestUsageSummary" WHERE "day" IN (${placeholders});`,
        ...validDays
      );
      prevTouchedTestIds = (prevRows || []).map((r) => String(r.testId)).filter(Boolean);
    }
    await tx.$executeRawUnsafe(
      `DELETE FROM "DailyTestUsageSummary" WHERE "day" IN (${placeholders});`,
      ...validDays
    );
    smpPreFilter = `WHERE "isDeleted" = 0 AND "status" != 'REJECTED' AND ("createdAt" >= ? AND "createdAt" <= ?)`;
    params.push(minMs, maxMs);
    outerDayWhere = `WHERE sd.day IN (${placeholders})`;
    params.push(nowMs, ...validDays);
  } else {
    // Preserve archived-year summary rows if any exist in PatientArchiveIndex; only refresh days that have live samples
    await tx.$executeRawUnsafe(
      `DELETE FROM "DailyTestUsageSummary"
       WHERE "day" IN (
         SELECT DISTINCT ${SQL_SAMPLE_DAY}
         FROM "Sample"
         WHERE "isDeleted" = 0
       );`
    );
    params.push(nowMs);
  }

  const inserted = await tx.$executeRawUnsafe(
    `
    WITH sample_days AS (
      SELECT "id" AS sampleId, ${SQL_SAMPLE_DAY} AS day
      FROM "Sample"
      ${smpPreFilter}
    )
    INSERT INTO "DailyTestUsageSummary" (
      "day", "testId", "count", "totalRevenue", "totalCost", "updatedAt"
    )
    SELECT
      sd.day,
      st."testId",
      COUNT(*) AS count,
      COALESCE(SUM(COALESCE(st."priceAtTime", tc."price", 0)), 0) AS totalRevenue,
      COALESCE(SUM(COALESCE(st."costAtTime", tc."costEstimate", 0)), 0) AS totalCost,
      ? AS updatedAt
    FROM sample_days sd
    JOIN "SampleTest" st ON st."sampleId" = sd.sampleId AND UPPER(TRIM(COALESCE(st."status", 'PENDING'))) != 'CANCELLED'
    LEFT JOIN "TestCatalog" tc ON tc."id" = st."testId"
    ${outerDayWhere}
    GROUP BY sd.day, st."testId"
    ON CONFLICT("day", "testId") DO UPDATE SET
      "count" = excluded."count",
      "totalRevenue" = excluded."totalRevenue",
      "totalCost" = excluded."totalCost",
      "updatedAt" = excluded."updatedAt";
    `,
    ...params
  );

  if (validDays && validDays.length > 0 && typeof tx.$queryRawUnsafe === 'function') {
    const dayPlaceholders = validDays.map(() => '?').join(',');
    const newRows = await tx.$queryRawUnsafe<Array<{ testId: string }>>(
      `SELECT DISTINCT "testId" AS testId FROM "DailyTestUsageSummary" WHERE "day" IN (${dayPlaceholders});`,
      ...validDays
    );
    const touchedIds = Array.from(
      new Set([...prevTouchedTestIds, ...(newRows || []).map((r) => String(r.testId)).filter(Boolean)])
    );
    for (let i = 0; i < touchedIds.length; i += 200) {
      const chunk = touchedIds.slice(i, i + 200);
      const idPh = chunk.map(() => '?').join(',');
      await tx.$executeRawUnsafe(
        `DELETE FROM "TotalTestUsageSummary" WHERE "testId" IN (${idPh});`,
        ...chunk
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO "TotalTestUsageSummary" ("testId", "count", "totalRevenue", "totalCost", "updatedAt")
         SELECT "testId", COALESCE(SUM("count"), 0), COALESCE(SUM("totalRevenue"), 0), COALESCE(SUM("totalCost"), 0), ?
         FROM "DailyTestUsageSummary"
         WHERE "testId" IN (${idPh})
         GROUP BY "testId";`,
        nowMs,
        ...chunk
      );
    }
  } else {
    await tx.$executeRawUnsafe('DELETE FROM "TotalTestUsageSummary";');
    await tx.$executeRawUnsafe(
      `INSERT INTO "TotalTestUsageSummary" ("testId", "count", "totalRevenue", "totalCost", "updatedAt")
       SELECT "testId", COALESCE(SUM("count"), 0), COALESCE(SUM("totalRevenue"), 0), COALESCE(SUM("totalCost"), 0), ?
       FROM "DailyTestUsageSummary"
       GROUP BY "testId";`,
      nowMs
    );
  }

  return Number(inserted || 0);
}

/**
 * Recomputes DailyTestUsageSummary from live Sample + SampleTest + TestCatalog rows
 * for either specific local YYYY-MM-DD days or all live non-deleted/non-rejected samples.
 */
export async function recomputeDailyTestUsageSummaries(
  client: PrismaClient,
  days?: string[]
): Promise<number> {
  return withSqliteRetry(
    () =>
      client.$transaction(
        (tx) => recomputeDailyTestUsageSummariesInTx(tx, days),
        { maxWait: 15000, timeout: 120000 }
      ),
    'recompute-daily-test-usage-summary'
  );
}

/**
 * One-time idempotent migration moving legacy `cbc:histograms:<sampleId>` payloads
 * out of SystemKV into the dedicated SampleHistogram table (Batch 5B / AUD-66).
 */
export async function migrateCbcHistogramsFromSystemKv(client: PrismaClient): Promise<number> {
  const rows: Array<{ key: string; valueJson: string; updatedAt: number | string | null }> =
    await withSqliteRetry(
      () =>
        client.$queryRawUnsafe(
          `SELECT "key", "valueJson", "updatedAt" FROM "SystemKV" WHERE "key" LIKE 'cbc:histograms:%';`
        ),
      'v152-read-legacy-histograms'
    );

  if (!Array.isArray(rows) || rows.length === 0) return 0;

  let migrated = 0;
  const CHUNK = 200;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const slice = rows.slice(i, i + CHUNK);
    await withSqliteRetry(
      () =>
        client.$transaction(
          async (tx) => {
            const sampleIds = slice
              .map((r) => String(r.key || '').replace(/^cbc:histograms:/, '').trim())
              .filter(Boolean);
            const existingSamples = await filterExistingIds(tx, 'Sample', sampleIds);
            const nowMs = Date.now();
            for (const r of slice) {
              const sid = String(r.key || '').replace(/^cbc:histograms:/, '').trim();
              if (sid && existingSamples.has(sid)) {
                const ts = toEpochMs(r.updatedAt, nowMs) ?? nowMs;
                await tx.$executeRawUnsafe(
                  `INSERT INTO "SampleHistogram" ("sampleId", "payloadJson", "createdAt", "updatedAt")
                   VALUES (?, ?, ?, ?)
                   ON CONFLICT("sampleId") DO NOTHING;`,
                  sid,
                  String(r.valueJson || '{}'),
                  ts,
                  ts
                );
                migrated += 1;
              }
              await tx.$executeRawUnsafe('DELETE FROM "SystemKV" WHERE "key" = ?;', r.key);
            }
          },
          { maxWait: 15000, timeout: 60000 }
        ),
      `v152-migrate-histograms:${i}`
    );
  }
  return migrated;
}

async function ensureV152Backfills(client: PrismaClient, force = false): Promise<void> {
  const existingV152 = await withSqliteRetry(
    () =>
      getKvValue<{ done: boolean; migratedHistograms: number; summaryRows: number; completedAt: string }>(
        client,
        SYSTEM_KV_KEYS.MIGRATION_V152
      ),
    'kv-read-v152'
  );
  if (!force && existingV152?.done) return;

  const migratedHistograms = await migrateCbcHistogramsFromSystemKv(client);
  const summaryRows = await recomputeDailyTestUsageSummaries(client);
  await withSqliteRetry(
    () =>
      setKvValue(client, SYSTEM_KV_KEYS.MIGRATION_V152, {
        done: true,
        migratedHistograms,
        summaryRows,
        completedAt: new Date().toISOString(),
      }),
    'kv-save-v152'
  );
}

/**
 * Batch 7B (AUD-102): Ensures `TestGroup.specialtyId -> Specialty(id)` and
 * `ReferenceRange.testId -> TestCatalog(id)` carry actual SQLite FOREIGN KEY constraints
 * matching `schema.prisma`, rebuilding legacy tables that were created without them.
 */
export async function ensureV153FkConstraints(client: PrismaClient, force = false): Promise<{
  rebuiltTestGroup: boolean;
  rebuiltReferenceRange: boolean;
  cleanedOrphanGroups: number;
  cleanedOrphanRanges: number;
}> {
  const existingV153 = await withSqliteRetry(
    () =>
      getKvValue<{
        done: boolean;
        rebuiltTestGroup: boolean;
        rebuiltReferenceRange: boolean;
        cleanedOrphanGroups: number;
        cleanedOrphanRanges: number;
      }>(client, SYSTEM_KV_KEYS.MIGRATION_V153),
    'kv-read-v153'
  );

  const tables = await getExistingTables(client);
  const hasTestGroup = tables.has('TestGroup') && tables.has('Specialty');
  const hasRefRange = tables.has('ReferenceRange') && tables.has('TestCatalog');

  let needsTestGroupRebuild = false;
  if (hasTestGroup) {
    const fks: any[] = await client.$queryRawUnsafe('PRAGMA foreign_key_list("TestGroup");');
    needsTestGroupRebuild = !Array.isArray(fks) || !fks.some((fk) => String(fk?.table) === 'Specialty');
  }

  let needsRefRangeRebuild = false;
  if (hasRefRange) {
    const fks: any[] = await client.$queryRawUnsafe('PRAGMA foreign_key_list("ReferenceRange");');
    needsRefRangeRebuild = !Array.isArray(fks) || !fks.some((fk) => String(fk?.table) === 'TestCatalog');
  }

  if (!force && existingV153?.done && !needsTestGroupRebuild && !needsRefRangeRebuild) {
    return {
      rebuiltTestGroup: false,
      rebuiltReferenceRange: false,
      cleanedOrphanGroups: 0,
      cleanedOrphanRanges: 0,
    };
  }

  let rebuiltTestGroup = false;
  let rebuiltReferenceRange = false;
  let cleanedOrphanGroups = 0;
  let cleanedOrphanRanges = 0;

  if (needsTestGroupRebuild || needsRefRangeRebuild) {
    await client.$queryRawUnsafe('PRAGMA foreign_keys = OFF;');
    try {
      await withSqliteRetry(
        () =>
          client.$transaction(
            async (tx) => {
              if (needsTestGroupRebuild) {
                const existingInfo: any[] = await tx.$queryRawUnsafe('PRAGMA table_info("TestGroup");');
                const existingCols = new Set(existingInfo.map((c) => String(c.name)));

                if (tables.has('TestCatalog')) {
                  await tx.$executeRawUnsafe(
                    `UPDATE "TestCatalog" SET "groupId" = NULL
                     WHERE "groupId" IS NOT NULL
                       AND "groupId" IN (
                         SELECT "id" FROM "TestGroup" WHERE "specialtyId" NOT IN (SELECT "id" FROM "Specialty")
                       );`
                  );
                }
                const delGrp = await tx.$executeRawUnsafe(
                  `DELETE FROM "TestGroup" WHERE "specialtyId" NOT IN (SELECT "id" FROM "Specialty");`
                );
                cleanedOrphanGroups = Number(delGrp || 0);

                await tx.$executeRawUnsafe('DROP TABLE IF EXISTS "TestGroup__v153_tmp";');
                await tx.$executeRawUnsafe(`
                  CREATE TABLE "TestGroup__v153_tmp" (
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

                const allowedCols = ['id', 'specialtyId', 'nameEn', 'nameAr', 'sortOrder', 'isActive', 'createdAt', 'updatedAt'];
                const copyCols = allowedCols.filter((c) => existingCols.has(c));
                const quoted = copyCols.map((c) => `"${c}"`).join(', ');
                if (copyCols.length > 0) {
                  await tx.$executeRawUnsafe(
                    `INSERT INTO "TestGroup__v153_tmp" (${quoted}) SELECT ${quoted} FROM "TestGroup";`
                  );
                }
                await tx.$executeRawUnsafe('DROP TABLE "TestGroup";');
                await tx.$executeRawUnsafe('ALTER TABLE "TestGroup__v153_tmp" RENAME TO "TestGroup";');
                await tx.$executeRawUnsafe(
                  'CREATE INDEX IF NOT EXISTS "TestGroup_specialtyId_idx" ON "TestGroup"("specialtyId");'
                );
                await tx.$executeRawUnsafe(
                  'CREATE INDEX IF NOT EXISTS "TestGroup_sortOrder_idx" ON "TestGroup"("sortOrder");'
                );
                rebuiltTestGroup = true;
              }

              if (needsRefRangeRebuild) {
                const existingInfo: any[] = await tx.$queryRawUnsafe('PRAGMA table_info("ReferenceRange");');
                const existingCols = new Set(existingInfo.map((c) => String(c.name)));

                const delRng = await tx.$executeRawUnsafe(
                  `DELETE FROM "ReferenceRange" WHERE "testId" NOT IN (SELECT "id" FROM "TestCatalog");`
                );
                cleanedOrphanRanges = Number(delRng || 0);

                await tx.$executeRawUnsafe('DROP TABLE IF EXISTS "ReferenceRange__v153_tmp";');
                await tx.$executeRawUnsafe(`
                  CREATE TABLE "ReferenceRange__v153_tmp" (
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

                const allowedCols = [
                  'id', 'testId', 'label', 'sex', 'ageMin', 'ageMax', 'ageUnit',
                  'low', 'high', 'text', 'unit', 'note', 'source', 'sourceUrl',
                  'isUserEdited', 'sortOrder', 'createdAt', 'updatedAt',
                ];
                const copyCols = allowedCols.filter((c) => existingCols.has(c));
                const quoted = copyCols.map((c) => `"${c}"`).join(', ');
                if (copyCols.length > 0) {
                  await tx.$executeRawUnsafe(
                    `INSERT INTO "ReferenceRange__v153_tmp" (${quoted}) SELECT ${quoted} FROM "ReferenceRange";`
                  );
                }
                await tx.$executeRawUnsafe('DROP TABLE "ReferenceRange";');
                await tx.$executeRawUnsafe('ALTER TABLE "ReferenceRange__v153_tmp" RENAME TO "ReferenceRange";');
                await tx.$executeRawUnsafe(
                  'CREATE INDEX IF NOT EXISTS "ReferenceRange_testId_idx" ON "ReferenceRange"("testId");'
                );
                await tx.$executeRawUnsafe(
                  'CREATE INDEX IF NOT EXISTS "ReferenceRange_testId_sex_idx" ON "ReferenceRange"("testId", "sex");'
                );
                rebuiltReferenceRange = true;
              }
            },
            { maxWait: 15000, timeout: 60000 }
          ),
        'v153-rebuild-fk-tables'
      );
    } finally {
      await client.$queryRawUnsafe('PRAGMA foreign_keys = ON;');
    }
  }

  await withSqliteRetry(
    () =>
      setKvValue(client, SYSTEM_KV_KEYS.MIGRATION_V153, {
        done: true,
        rebuiltTestGroup,
        rebuiltReferenceRange,
        cleanedOrphanGroups,
        cleanedOrphanRanges,
        completedAt: new Date().toISOString(),
      }),
    'kv-save-v153'
  );

  return {
    rebuiltTestGroup,
    rebuiltReferenceRange,
    cleanedOrphanGroups,
    cleanedOrphanRanges,
  };
}

async function ensureV154ScaleRollups(client: PrismaClient, force = false): Promise<void> {
  const existingV154 = await withSqliteRetry(
    () =>
      getKvValue<{ done: boolean; totalTestRows: number; completedAt: string }>(
        client,
        SYSTEM_KV_KEYS.MIGRATION_V154
      ),
    'kv-read-v154'
  );
  if (!force && existingV154?.done) return;

  pulseGlobalMigrationStep('v154_backfill_total_test_usage');
  const nowMs = Date.now();
  let totalTestRows = 0;
  await withSqliteRetry(
    () =>
      client.$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe('DELETE FROM "TotalTestUsageSummary";');
          const inserted = await tx.$executeRawUnsafe(
            `INSERT INTO "TotalTestUsageSummary" ("testId", "count", "totalRevenue", "totalCost", "updatedAt")
             SELECT "testId", COALESCE(SUM("count"), 0), COALESCE(SUM("totalRevenue"), 0), COALESCE(SUM("totalCost"), 0), ?
             FROM "DailyTestUsageSummary"
             GROUP BY "testId";`,
            nowMs
          );
          totalTestRows = Number(inserted || 0);
        },
        { maxWait: 15000, timeout: 120000 }
      ),
    'v154-total-test-usage-backfill'
  );

  await withSqliteRetry(
    () =>
      setKvValue(client, SYSTEM_KV_KEYS.MIGRATION_V154, {
        done: true,
        totalTestRows,
        completedAt: new Date().toISOString(),
      }),
    'kv-save-v154'
  );
}

/**
 * Runs idempotent additive schema upgrades, FTS5 setup, batched normalization/store backfill,
 * SystemKV license/counter migration, and DailyFinancialSummary rollup.
 */
export async function runScaleSchemaMigrations(
  client: PrismaClient,
  options: ScaleMigrationOptions = {}
): Promise<MigrationReport> {
  if (process.env.NEXT_PHASE === 'phase-production-build') {
    return {
      version: SCALE_SCHEMA_VERSION,
      skippedReason: 'build_phase',
      alreadyCompleted: false,
      patientsNormalized: 0,
      ftsRebuilt: false,
      dailySummariesUpdated: 0,
      storeCounts: {},
    };
  }

  const tables = await getExistingTables(client);
  if (!tables.has('Patient') || !tables.has('Sample') || !tables.has('FinancialTransaction')) {
    return {
      version: SCALE_SCHEMA_VERSION,
      skippedReason: 'core_tables_missing',
      alreadyCompleted: false,
      patientsNormalized: 0,
      ftsRebuilt: false,
      dailySummariesUpdated: 0,
      storeCounts: {},
    };
  }

  const batchSize = Math.max(100, options.batchSize ?? DEFAULT_MIGRATION_BATCH_SIZE);
  const force = Boolean(options.forceBackfill);

  await withSqliteRetry(() => ensureScaleTablesAndColumns(client), 'scale-ddl');

  const existingState = await withSqliteRetry(
    () => getKvValue<MigrationV146State>(client, SYSTEM_KV_KEYS.MIGRATION_V146),
    'kv-read-migration-state'
  );
  const state: MigrationV146State = existingState
    ? { ...createDefaultMigrationState(), ...existingState }
    : createDefaultMigrationState();
  state.schemaReady = true;

  if (
    !force &&
    state.patientNormDone &&
    state.ftsRebuilt &&
    state.storeBackfillDone &&
    state.dailySummaryDone &&
    state.completedAt
  ) {
    // Always verify live FTS & AuditLog immutability triggers exist even on already-migrated databases.
    await withSqliteRetry(() => ensurePatientFtsTriggers(client), 'fts-triggers-ensure');
    if (tables.has('AuditLog')) {
      await withSqliteRetry(() => ensureAuditLogImmutabilityTriggers(client), 'audit-triggers-ensure');
    }
    await ensureV152Backfills(client, false);
    await ensureV153FkConstraints(client, false);
    await ensureV154ScaleRollups(client, false);
    await runBootUpgradeGuards(client, options.dataDir);
    return {
      version: SCALE_SCHEMA_VERSION,
      alreadyCompleted: true,
      patientsNormalized: 0,
      ftsRebuilt: false,
      dailySummariesUpdated: 0,
      storeCounts: state.stats || {},
    };
  }

  let storeCounts: Record<string, number> = state.stats || {};
  if (force || !state.storeBackfillDone) {
    const dataDir = resolveDataDir(options.dataDir);
    const store = loadReplayedLegacyStore(dataDir);
    if (store) {
      storeCounts = await backfillLegacyStoreCollections(client, store, batchSize);
    }
    state.storeBackfillDone = true;
    state.stats = storeCounts;
    await withSqliteRetry(() => setKvValue(client, SYSTEM_KV_KEYS.MIGRATION_V146, state), 'kv-save-store');
  }

  let patientsNormalized = 0;
  if (force || !state.patientNormDone) {
    patientsNormalized = await backfillPatientNormalization(client, batchSize, state, force);
    state.patientNormDone = true;
    await withSqliteRetry(() => setKvValue(client, SYSTEM_KV_KEYS.MIGRATION_V146, state), 'kv-save-norm');
  }

  // Ensure live triggers and rebuild FTS index once all patient rows are normalized.
  await withSqliteRetry(() => ensurePatientFtsTriggers(client), 'fts-triggers');
  let ftsRebuilt = false;
  if (force || !state.ftsRebuilt || patientsNormalized > 0 || (storeCounts.patients ?? 0) > 0) {
    await withSqliteRetry(
      () => client.$executeRawUnsafe('INSERT INTO "patient_fts"("patient_fts") VALUES(\'rebuild\');'),
      'fts-rebuild'
    );
    state.ftsRebuilt = true;
    ftsRebuilt = true;
    await withSqliteRetry(() => setKvValue(client, SYSTEM_KV_KEYS.MIGRATION_V146, state), 'kv-save-fts');
  }

  let dailySummariesUpdated = 0;
  if (force || !state.dailySummaryDone) {
    dailySummariesUpdated = await recomputeDailyFinancialSummaries(client);
    state.dailySummaryDone = true;
    await withSqliteRetry(() => setKvValue(client, SYSTEM_KV_KEYS.MIGRATION_V146, state), 'kv-save-daily');
  }

  await ensureV152Backfills(client, force);
  await ensureV153FkConstraints(client, force);
  await ensureV154ScaleRollups(client, force);
  state.completedAt = new Date().toISOString();
  await withSqliteRetry(() => setKvValue(client, SYSTEM_KV_KEYS.MIGRATION_V146, state), 'kv-complete');
  await runBootUpgradeGuards(client, options.dataDir);

  return {
    version: SCALE_SCHEMA_VERSION,
    alreadyCompleted: false,
    patientsNormalized,
    ftsRebuilt,
    dailySummariesUpdated,
    storeCounts,
  };
}

const CATALOG_CATEGORY_EDITED_KV_KEY = 'catalog:userCategoryEditedIds';
const CATALOG_RANGE_EDITED_KV_KEY = 'catalog:userRangeEditedIds';

function normOptionalRangeText(val: unknown): string | null {
  if (val === undefined || val === null) return null;
  const trimmed = String(val).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isPlaceholderText(val: unknown): boolean {
  const t = normOptionalRangeText(val);
  return !t || t === 'Normal' || t === '—' || t === '-';
}

function hasCustomScalarRange(row: any): boolean {
  return (
    toNullableNumber(row.refRangeLow) !== null ||
    toNullableNumber(row.refRangeHigh) !== null ||
    toNullableNumber(row.normalMaleLow) !== null ||
    toNullableNumber(row.normalMaleHigh) !== null ||
    toNullableNumber(row.normalFemaleLow) !== null ||
    toNullableNumber(row.normalFemaleHigh) !== null ||
    !isPlaceholderText(row.refRangeText)
  );
}

function rowScalarRangesDiffer(existing: any, canonical: any): boolean {
  const target = toCatalogDbRecord(canonical);
  return (
    toNullableNumber(existing.refRangeLow) !== target.refRangeLow ||
    toNullableNumber(existing.refRangeHigh) !== target.refRangeHigh ||
    toNullableNumber(existing.normalMaleLow) !== target.normalMaleLow ||
    toNullableNumber(existing.normalMaleHigh) !== target.normalMaleHigh ||
    toNullableNumber(existing.normalFemaleLow) !== target.normalFemaleLow ||
    toNullableNumber(existing.normalFemaleHigh) !== target.normalFemaleHigh ||
    normOptionalRangeText(existing.refRangeText) !== normOptionalRangeText(target.refRangeText)
  );
}

export interface NormalizeSectionsOptions {
  dryRun?: boolean;
  includeUserEdited?: boolean;
}

export interface NormalizeSectionsPreviewItem {
  id: string;
  code: string | null;
  name: string;
  from: string;
  to: string;
}

export interface NormalizeSectionsResult {
  ran: boolean;
  dryRun: boolean;
  normalizedCategories: number;
  skippedLockedCount: number;
  backfilledRangeLocks: number;
  backfilledCategoryLocks: number;
  preview: NormalizeSectionsPreviewItem[];
}

/**
 * Opt-in data migration tool (NEVER executed automatically during boot/upgrade!):
 * 1. Normalizes Arabic/legacy `TestCatalog.category` values on active tests to canonical English
 *    sections, skipping tests in `catalog:userCategoryEditedIds` unless `includeUserEdited: true`.
 * 2. Backfills `catalog:userRangeEditedIds` & `catalog:userCategoryEditedIds` for pre-existing
 *    customer tests whose ranges or sections already differ from `INITIAL_TESTS_CATALOG`.
 * Supports `{ dryRun: true }` for non-mutating preview before OWNER confirmation.
 */
export async function runEnglishSectionsAndLocksMigration(
  client: PrismaClient,
  options: NormalizeSectionsOptions = {}
): Promise<NormalizeSectionsResult> {
  const dryRun = Boolean(options.dryRun);
  const includeUserEdited = Boolean(options.includeUserEdited);
  const emptyRes: NormalizeSectionsResult = {
    ran: false,
    dryRun,
    normalizedCategories: 0,
    skippedLockedCount: 0,
    backfilledRangeLocks: 0,
    backfilledCategoryLocks: 0,
    preview: [],
  };
  if (process.env.NEXT_PHASE === 'phase-production-build') {
    return emptyRes;
  }

  try {
    const tables = await getExistingTables(client);
    if (!tables.has('SystemKV') || !tables.has('TestCatalog')) {
      return emptyRes;
    }

    const existingRows: any[] = await withSqliteRetry(
      () =>
        client.$queryRawUnsafe(
          `SELECT "id", "code", "name", "category", "active",
                  "refRangeLow", "refRangeHigh", "normalMaleLow", "normalMaleHigh",
                  "normalFemaleLow", "normalFemaleHigh", "refRangeText"
           FROM "TestCatalog";`
        ),
      'mig-english-sections-read'
    );

    const existingCatLocks = (await getKvValue<string[]>(client, CATALOG_CATEGORY_EDITED_KV_KEY)) || [];
    const existingRangeLocks = (await getKvValue<string[]>(client, CATALOG_RANGE_EDITED_KV_KEY)) || [];
    const initialCatLockSet = new Set<string>(Array.isArray(existingCatLocks) ? existingCatLocks.map(String) : []);
    const catLockSet = new Set<string>(initialCatLockSet);
    const rangeLockSet = new Set<string>(Array.isArray(existingRangeLocks) ? existingRangeLocks.map(String) : []);
    const initialCatCount = catLockSet.size;
    const initialRangeCount = rangeLockSet.size;

    const categoryUpdates: NormalizeSectionsPreviewItem[] = [];
    let skippedLockedCount = 0;
    for (const row of existingRows || []) {
      if (row.active === false || row.active === 0) continue;
      const rawCat = String(row.category || '').trim();
      if (!rawCat) continue;
      const normalized = normalizeSectionToEnglish(rawCat);
      if (rawCat !== normalized) {
        if (!includeUserEdited && initialCatLockSet.has(String(row.id))) {
          skippedLockedCount += 1;
          continue;
        }
        categoryUpdates.push({
          id: String(row.id),
          code: row.code != null ? String(row.code) : null,
          name: String(row.name || ''),
          from: rawCat,
          to: normalized,
        });
      }
    }

    // Backfill lock sets for pre-existing customer tests that differ from INITIAL_TESTS_CATALOG
    if (Array.isArray(existingRows) && existingRows.length > 0) {
      const existingIndexes = buildTestLookupIndexes(existingRows, LEGACY_TEST_ID_ALIASES);
      const matchedIds = new Set<string>();

      for (const catalogItem of INITIAL_TESTS_CATALOG) {
        const match = findCatalogTestMatch(catalogItem, existingIndexes, LEGACY_TEST_ID_ALIASES);
        if (!match || matchedIds.has(match.id)) continue;
        matchedIds.add(match.id);

        if (match.active === false || match.active === 0) continue;

        if (hasCustomScalarRange(match) && rowScalarRangesDiffer(match, catalogItem)) {
          rangeLockSet.add(String(match.id));
        }

        const existingSection = normalizeSectionToEnglish(match.category);
        const canonicalSection = normalizeSectionToEnglish(catalogItem.category);
        if (match.category && existingSection !== canonicalSection) {
          catLockSet.add(String(match.id));
        }
      }

      // Any active custom test not in INITIAL_TESTS_CATALOG should also be locked
      for (const row of existingRows) {
        if (row.active !== false && row.active !== 0 && !matchedIds.has(String(row.id))) {
          rangeLockSet.add(String(row.id));
          catLockSet.add(String(row.id));
        }
      }

      // Include any ReferenceRange rows already marked isUserEdited = 1
      if (tables.has('ReferenceRange')) {
        try {
          const editedRr: Array<{ testId: string }> = await client.$queryRawUnsafe(
            'SELECT DISTINCT "testId" FROM "ReferenceRange" WHERE "isUserEdited" = 1;'
          );
          for (const r of editedRr || []) {
            if (r?.testId) rangeLockSet.add(String(r.testId));
          }
        } catch {
          // Ignore if ReferenceRange lacks column on older schema
        }
      }
    }

    const backfilledRangeLocks = Math.max(0, rangeLockSet.size - initialRangeCount);
    const backfilledCategoryLocks = Math.max(0, catLockSet.size - initialCatCount);

    if (dryRun) {
      return {
        ran: false,
        dryRun: true,
        normalizedCategories: categoryUpdates.length,
        skippedLockedCount,
        backfilledRangeLocks,
        backfilledCategoryLocks,
        preview: categoryUpdates.slice(0, 50),
      };
    }

    const nowMs = Date.now();
    await withSqliteRetry(
      () =>
        client.$transaction(
          async (tx) => {
            for (const u of categoryUpdates) {
              await tx.$executeRawUnsafe(
                'UPDATE "TestCatalog" SET "category" = ? WHERE "id" = ?;',
                u.to,
                u.id
              );
            }
            if (backfilledRangeLocks > 0) {
              await tx.$executeRawUnsafe(
                `INSERT INTO "SystemKV" ("key", "valueJson", "updatedAt") VALUES (?, ?, ?)
                 ON CONFLICT("key") DO UPDATE SET "valueJson" = excluded."valueJson", "updatedAt" = excluded."updatedAt";`,
                CATALOG_RANGE_EDITED_KV_KEY,
                JSON.stringify(Array.from(rangeLockSet)),
                nowMs
              );
            }
            if (backfilledCategoryLocks > 0) {
              await tx.$executeRawUnsafe(
                `INSERT INTO "SystemKV" ("key", "valueJson", "updatedAt") VALUES (?, ?, ?)
                 ON CONFLICT("key") DO UPDATE SET "valueJson" = excluded."valueJson", "updatedAt" = excluded."updatedAt";`,
                CATALOG_CATEGORY_EDITED_KV_KEY,
                JSON.stringify(Array.from(catLockSet)),
                nowMs
              );
            }
            await tx.$executeRawUnsafe(
              `INSERT INTO "SystemKV" ("key", "valueJson", "updatedAt") VALUES (?, ?, ?)
               ON CONFLICT("key") DO UPDATE SET "valueJson" = excluded."valueJson", "updatedAt" = excluded."updatedAt";`,
              SYSTEM_KV_KEYS.MIGRATION_ENGLISH_SECTIONS_V1,
              JSON.stringify({
                completedAt: new Date(nowMs).toISOString(),
                normalizedCategories: categoryUpdates.length,
                skippedLockedCount,
                backfilledRangeLocks,
                backfilledCategoryLocks,
              }),
              nowMs
            );
          },
          { maxWait: 15000, timeout: 60000 }
        ),
      'mig-english-sections-commit'
    );

    if (categoryUpdates.length > 0 || backfilledRangeLocks > 0 || backfilledCategoryLocks > 0) {
      console.log(
        `🌐 [dbMigration] Opt-in English sections & lock backfill completed: ${categoryUpdates.length} categories normalized (${skippedLockedCount} locked skipped), +${backfilledRangeLocks} range locks, +${backfilledCategoryLocks} category locks.`
      );
    }

    return {
      ran: true,
      dryRun: false,
      normalizedCategories: categoryUpdates.length,
      skippedLockedCount,
      backfilledRangeLocks,
      backfilledCategoryLocks,
      preview: categoryUpdates.slice(0, 50),
    };
  } catch (err: any) {
    console.warn('[dbMigration] English sections & lock migration notice:', err?.message || err);
    return emptyRes;
  }
}

/**
 * Fast-path boot guard (<0.2ms on warm/same-version boots) invoked even when
 * `PRAGMA user_version >= SCALE_SCHEMA_VERSION`:
 * Runs `verifyOrRepairConfigLockOnBoot` on first boot of a new `LABRYO_APP_VERSION`.
 * Visual/category migrations are strictly opt-in via OWNER settings tools and NEVER run automatically here.
 */
export async function runBootUpgradeGuards(
  client: PrismaClient,
  dataDir?: string
): Promise<void> {
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  try {
    const currentVersion = getCurrentLabryoAppVersion();
    let rows: Array<{ key: string; valueJson: string }> = [];
    try {
      rows = await client.$queryRawUnsafe(
        `SELECT "key", "valueJson" FROM "SystemKV" WHERE "key" = ? LIMIT 1;`,
        APP_LAST_BOOTED_VERSION_KV_KEY
      );
    } catch {
      // SystemKV table does not exist yet on a minimal/uninitialized DB; skip safely.
      return;
    }

    let lastBootedVersion: string | null = null;
    const rawVer = Array.isArray(rows) && rows[0]?.valueJson != null ? String(rows[0].valueJson) : null;
    if (rawVer) {
      try {
        const parsed = JSON.parse(rawVer);
        lastBootedVersion = typeof parsed === 'string' ? parsed : String(parsed || '');
      } catch {
        lastBootedVersion = rawVer.replace(/^"|"$/g, '');
      }
    }

    if (lastBootedVersion === currentVersion) {
      return;
    }

    await verifyOrRepairConfigLockOnBoot(client, dataDir);
  } catch (err: any) {
    console.warn('[dbMigration] Boot upgrade guard notice:', err?.message || err);
  }
}
