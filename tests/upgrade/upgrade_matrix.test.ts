/**
 * Labryo LIMS — Multi-Version Zero-Drift Upgrade Matrix Test Gate (Step 2)
 *
 * Exercises REAL startup & upgrade code paths (`initDbWAL` -> `runScaleSchemaMigrations` ->
 * `runBootUpgradeGuards` -> `ensureSqliteCatalogSynced` -> `listCatalogTestsSql` -> `getSettingsSql`)
 * inside isolated child `tsx` processes (one clean process per boot/reboot per fixture) across:
 *   1. Synthetic v2.1.8 (user_version = 0, exact 0df536f DDL + legacy lab_store.json optional)
 *   2. Synthetic v2.4.x (user_version = 142, pre-v2.4.1 missing catalog:rangesSyncVersion)
 *   3. Synthetic v2.5.0 (user_version = 147, full extendedJson + OutboxJob + LabDevice + Panels)
 *   4. Synthetic v2.5.1 (user_version = 148, warm-boot path in prisma.ts:382)
 *   5. Synthetic v2.5.2 -> v2.5.3 (idempotent upgrade + ConfigLock value-drift fault injection)
 *   6. Pluggable real anonymized customer DBs in `LABRYO_UPGRADE_FIXTURES_DIR` or `tests/upgrade/fixtures/real/`
 *
 * Run with: npm run test:upgrade  (or: npx tsx tests/upgrade/upgrade_matrix.test.ts)
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { PrismaClient } from '@prisma/client';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '..', '..');
const SYNTHETIC_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

interface Violation {
  code: string;
  fixture: string;
  detail: string;
}

interface SnapshotData {
  tables: string[];
  testsById: Record<string, Record<string, any>>;
  rangesByTestId: Record<string, Array<Record<string, any>>>;
  settingsCols: Record<string, any> | null;
  settingsExtended: Record<string, any> | null;
  kvMap: Record<string, any>;
  counts: Record<string, number>;
  quickCheck: string;
  foreignKeyErrors: number;
  ftsSearchFoundPatient?: boolean;
  repoTestsById?: Record<string, Record<string, any>>;
  repoSettings?: Record<string, any> | null;
}

interface FixtureSpec {
  name: string;
  dbPath: string;
  dataDir: string;
  targetVersion: string;
  expectedPreExistingIds?: string[];
  softDeletedIds?: string[];
  isRealCustomerDb?: boolean;
  faultInjectedExpectedSettings?: Record<string, any>;
  faultInjectedExpectedExtended?: Record<string, any>;
  faultInjectedExpectedPrices?: Record<string, number>;
}

const TEST_CATALOG_COMPARE_COLS = [
  'code',
  'name',
  'arabicName',
  'category',
  'price',
  'costEstimate',
  'refRangeLow',
  'refRangeHigh',
  'normalMaleLow',
  'normalMaleHigh',
  'normalFemaleLow',
  'normalFemaleHigh',
  'criticalLow',
  'criticalHigh',
  'refRangeText',
  'unit',
  'sampleType',
  'tubeType',
  'active',
  'specialtyId',
  'groupId',
  'sortOrder',
] as const;

const REF_RANGE_COMPARE_COLS = [
  'id',
  'label',
  'sex',
  'ageMin',
  'ageMax',
  'ageUnit',
  'low',
  'high',
  'text',
  'unit',
  'note',
  'isUserEdited',
  'sortOrder',
] as const;

const CORE_COUNT_TABLES = [
  'Patient',
  'Sample',
  'SampleTest',
  'FinancialTransaction',
  'TestPanel',
  'TestPanelItem',
  'LabDevice',
  'DeviceTestMapping',
] as const;

function toFileUrl(dbPath: string): string {
  const normalized = path.resolve(dbPath).replace(/\\/g, '/');
  return `file:${normalized}?connection_limit=1&busy_timeout=15000`;
}

function makePrisma(dbPath: string): PrismaClient {
  return new PrismaClient({
    datasources: { db: { url: toFileUrl(dbPath) } },
    log: ['error'],
  });
}

function pushCurrentSchema(dbPath: string): void {
  const prismaCli = require.resolve('prisma/build/index.js', { paths: [ROOT] });
  const schemaPath = path.join(ROOT, 'apps', 'web', 'prisma', 'schema.prisma');
  const dbUrl = prepareSqliteFixture(path.resolve(dbPath));
  execFileSync(
    process.execPath,
    [prismaCli, 'db', 'push', '--schema', schemaPath, '--skip-generate', '--accept-data-loss'],
    {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: dbUrl },
      stdio: 'pipe',
      windowsHide: true,
    }
  );
}

function resolveTsxCli(): string {
  const localTsx = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  if (fs.existsSync(localTsx)) return localTsx;
  return require.resolve('tsx/dist/cli.mjs', { paths: [ROOT] });
}

function normalizeSqlVal(v: any): any {
  if (typeof v === 'bigint') return Number(v);
  if (v === undefined) return null;
  return v;
}

function normalizeBoolish(v: any): any {
  if (v === 1 || v === true) return 1;
  if (v === 0 || v === false) return 0;
  return v;
}

function deepEqual(a: any, b: any): boolean {
  if (Object.is(a, b)) return true;
  if (a == null || b == null) return a === b;
  if (typeof a !== typeof b) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === 'object') {
    const ka = Object.keys(a).sort();
    const kb = Object.keys(b).sort();
    if (ka.length !== kb.length) return false;
    for (let i = 0; i < ka.length; i += 1) {
      if (ka[i] !== kb[i]) return false;
      if (!deepEqual(a[ka[i]], b[kb[i]])) return false;
    }
    return true;
  }
  return false;
}

async function captureRawSnapshot(dbPath: string, checkFtsArabicQuery = false): Promise<SnapshotData> {
  const client = makePrisma(dbPath);
  await client.$connect();
  try {
    const tblRows: any[] = await client.$queryRawUnsafe(
      "SELECT name FROM sqlite_master WHERE type='table';"
    );
    const tableSet = new Set((tblRows || []).map((r) => String(r.name)));

    const testsById: Record<string, Record<string, any>> = {};
    if (tableSet.has('TestCatalog')) {
      const tRows: any[] = await client.$queryRawUnsafe('SELECT * FROM "TestCatalog" ORDER BY "id" ASC;');
      for (const r of tRows || []) {
        const clean: Record<string, any> = {};
        for (const [k, v] of Object.entries(r)) {
          clean[k] = k === 'active' ? normalizeBoolish(normalizeSqlVal(v)) : normalizeSqlVal(v);
        }
        testsById[String(r.id)] = clean;
      }
    }

    const rangesByTestId: Record<string, Array<Record<string, any>>> = {};
    if (tableSet.has('ReferenceRange')) {
      const rRows: any[] = await client.$queryRawUnsafe(
        'SELECT * FROM "ReferenceRange" ORDER BY "testId" ASC, "sortOrder" ASC, "id" ASC;'
      );
      for (const r of rRows || []) {
        const tid = String(r.testId);
        if (!rangesByTestId[tid]) rangesByTestId[tid] = [];
        const clean: Record<string, any> = {};
        for (const [k, v] of Object.entries(r)) {
          clean[k] = k === 'isUserEdited' ? normalizeBoolish(normalizeSqlVal(v)) : normalizeSqlVal(v);
        }
        rangesByTestId[tid].push(clean);
      }
    }

    let settingsCols: Record<string, any> | null = null;
    let settingsExtended: Record<string, any> | null = null;
    if (tableSet.has('Settings')) {
      const sRows: any[] = await client.$queryRawUnsafe(
        `SELECT * FROM "Settings" WHERE "id" = 'singleton' LIMIT 1;`
      );
      if (sRows && sRows[0]) {
        settingsCols = {};
        for (const [k, v] of Object.entries(sRows[0])) {
          if (k === 'extendedJson') {
            if (typeof v === 'string' && v.trim()) {
              try {
                settingsExtended = JSON.parse(v);
              } catch {
                settingsExtended = null;
              }
            }
          } else {
            settingsCols[k] = normalizeSqlVal(v);
          }
        }
      }
    }

    const kvMap: Record<string, any> = {};
    if (tableSet.has('SystemKV')) {
      const kvRows: any[] = await client.$queryRawUnsafe('SELECT "key", "valueJson" FROM "SystemKV";');
      for (const r of kvRows || []) {
        try {
          kvMap[String(r.key)] = JSON.parse(String(r.valueJson));
        } catch {
          kvMap[String(r.key)] = String(r.valueJson);
        }
      }
    }

    const counts: Record<string, number> = {};
    for (const tbl of CORE_COUNT_TABLES) {
      if (tableSet.has(tbl)) {
        const cRows: any[] = await client.$queryRawUnsafe(`SELECT COUNT(*) AS c FROM "${tbl}";`);
        counts[tbl] = Number(cRows?.[0]?.c ?? 0);
      } else {
        counts[tbl] = 0;
      }
    }

    const qcRows: any[] = await client.$queryRawUnsafe('PRAGMA quick_check;');
    const quickCheck =
      Array.isArray(qcRows) && qcRows.length === 1 && qcRows[0]?.quick_check
        ? String(qcRows[0].quick_check)
        : JSON.stringify(qcRows);

    const fkRows: any[] = await client.$queryRawUnsafe('PRAGMA foreign_key_check;');
    const foreignKeyErrors = Array.isArray(fkRows) ? fkRows.length : 0;

    let ftsSearchFoundPatient: boolean | undefined;
    if (checkFtsArabicQuery && tableSet.has('patient_fts')) {
      try {
        const ftsRows: any[] = await client.$queryRawUnsafe(
          `SELECT rowid FROM "patient_fts" WHERE "patient_fts" MATCH '"احمد"' LIMIT 5;`
        );
        ftsSearchFoundPatient = Array.isArray(ftsRows) && ftsRows.length > 0;
      } catch {
        ftsSearchFoundPatient = false;
      }
    }

    return {
      tables: Array.from(tableSet).sort(),
      testsById,
      rangesByTestId,
      settingsCols,
      settingsExtended,
      kvMap,
      counts,
      quickCheck,
      foreignKeyErrors,
      ftsSearchFoundPatient,
    };
  } finally {
    await client.$disconnect();
  }
}

/**
 * Worker mode: executed inside an isolated child `tsx` process so `globalForPrisma`
 * and `sqliteSync` module-level version caches start completely fresh.
 */
async function runIsolatedBootWorker(specFilePath: string): Promise<void> {
  const spec = JSON.parse(fs.readFileSync(specFilePath, 'utf8')) as {
    dbPath: string;
    dataDir: string;
    targetVersion: string;
    outResultPath: string;
  };

  delete process.env.LAB_LAN_CLIENT_MODE;
  delete process.env.LAB_DISABLE_DB_LOCK;
  delete process.env.NEXT_PHASE;
  process.env.LABRYO_DATA_DIR = spec.dataDir;
  process.env.DATABASE_URL = toFileUrl(spec.dbPath);
  process.env.LABRYO_APP_VERSION = spec.targetVersion;

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const { ensureSqliteCatalogSynced } = await import('../../apps/web/src/lib/sqliteSync');
  const { listCatalogTestsSql } = await import('../../apps/web/src/lib/repos/catalogRepo');
  const { getSettingsSql } = await import('../../apps/web/src/lib/repos/settingsLicenseRepo');

  try {
    await initDbWAL();
    const syncRes = await ensureSqliteCatalogSynced(prisma);
    const repoTests = await listCatalogTestsSql();
    const repoSettings = await getSettingsSql();

    const repoTestsById: Record<string, Record<string, any>> = {};
    for (const t of repoTests || []) {
      repoTestsById[String(t.id)] = {
        id: t.id,
        code: t.code ?? null,
        name: t.name,
        category: t.category,
        price: t.price,
        unit: t.unit ?? null,
        active: t.active !== false ? 1 : 0,
        refRangeLow: t.refRangeLow ?? null,
        refRangeHigh: t.refRangeHigh ?? null,
        refRangeText: t.refRangeText ?? null,
      };
    }

    await shutdownDbCleanly();
    fs.writeFileSync(
      spec.outResultPath,
      JSON.stringify({ syncRes, repoTestsById, repoSettings }, null, 2),
      'utf8'
    );
  } catch (err: any) {
    await shutdownDbCleanly().catch(() => {});
    throw err;
  }
}

function invokeIsolatedBoot(
  tsxCli: string,
  dbPath: string,
  dataDir: string,
  targetVersion: string,
  bootLabel: string
): { syncRes: any; repoTestsById: Record<string, any>; repoSettings: Record<string, any> | null } {
  const workSpec = path.join(dataDir, `boot_spec_${bootLabel}.json`);
  const outResultPath = path.join(dataDir, `boot_out_${bootLabel}.json`);
  fs.writeFileSync(workSpec, JSON.stringify({ dbPath, dataDir, targetVersion, outResultPath }), 'utf8');

  const res = spawnSync(process.execPath, [tsxCli, __filename, '--worker', workSpec], {
    cwd: ROOT,
    env: {
      ...process.env,
      LABRYO_DATA_DIR: dataDir,
      DATABASE_URL: toFileUrl(dbPath),
      LABRYO_APP_VERSION: targetVersion,
    },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60_000,
  });

  if (res.status !== 0 || !fs.existsSync(outResultPath)) {
    throw new Error(
      `Isolated boot worker (${bootLabel}) crashed (exit=${res.status}):\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`
    );
  }
  return JSON.parse(fs.readFileSync(outResultPath, 'utf8'));
}

// ---------------------------------------------------------------------------
// Synthetic Fixture Builders (Exact Historical Schemas + Mutation Traps)
// ---------------------------------------------------------------------------

function buildRichExtendedSettings(overrides: Record<string, any> = {}): Record<string, any> {
  return {
    labName: 'مختبر الترقية الآمنة التخصصي',
    labSubtitle: 'فحوصات مخبرية دقيقة',
    doctorName: 'د. علي حسن العبيدي',
    doctorTitle: 'استشاري التحليلات المرضية',
    phone: '07701122334',
    whatsappNumber: '07701122334',
    address: 'بغداد - الكرادة',
    logoUrl: SYNTHETIC_PNG,
    watermarkImage: SYNTHETIC_PNG,
    customLetterheadUrl: SYNTHETIC_PNG,
    reportTemplate: 'MODERN',
    cbcLayoutTemplate: 'VERTICAL',
    headerMode: 'DIGITAL',
    paperSize: 'A5',
    topMarginMm: 22,
    bottomMarginMm: 18,
    leftMarginMm: 14,
    rightMarginMm: 14,
    primaryColor: '#7c3aed',
    secondaryColor: '#0f766e',
    fontFamily: 'Cairo',
    fontSize: 'LARGE',
    groupingStyle: 'specialty',
    printRangeScope: 'APPLICABLE_ONLY',
    logoWidthMm: 38,
    logoAlign: 'center',
    logoOffsetXMm: 4,
    logoOffsetYMm: -2,
    favoriteTestIds: ['t-cbc', 't-fbs'],
    cbcConfig: { showHistograms: true, template: 'VERTICAL', customFlags: true },
    cbcRangeMode: 'GENERAL',
    cbcDemographicMatrix: { general: { hgb: { min: 11.5, max: 16.5 } } },
    printerPrefs: { silentPrint: true, copies: 2, paperSize: 'A5' },
    supervisors: [{ name: 'د. علي حسن العبيدي', title: 'مدير المختبر' }],
    tableColumns: [
      { id: 'testName', label: 'Investigation', visible: true, align: 'left' },
      { id: 'result', label: 'Result', visible: true, align: 'center' },
    ],
    authMode: 'SINGLE_USER',
    isConfigured: true,
    settingsRevision: 7,
    ...overrides,
  };
}

/**
 * Fixture 1: Exact v2.1.8 (commit 0df536f) SQLite DDL (user_version = 0):
 * - Missing SystemKV, DailyFinancialSummary, OutboxJob, patient_fts
 * - Missing TABLE_ADDITIVE_COLUMNS on Staff, Patient, Sample, SampleTest, IncomingResult,
 *   DeviceRawLog, FinancialTransaction, InventoryItem, Expense, Settings
 * - Also omits Settings.printRangeScope & groupingStyle & logoWidthMm to exercise prisma.ts ALTER TABLEs!
 */
async function createFixtureV218(baseDir: string): Promise<FixtureSpec> {
  const dataDir = path.join(baseDir, 'fx_v218');
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'lab.db');

  const client = makePrisma(dbPath);
  await client.$connect();

  const ddlStatements = [
    `CREATE TABLE "Staff" (
      "id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "username" TEXT NOT NULL UNIQUE,
      "passwordHash" TEXT NOT NULL, "role" TEXT NOT NULL DEFAULT 'TECHNICIAN',
      "phone" TEXT, "active" BOOLEAN NOT NULL DEFAULT true, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`,
    `CREATE TABLE "ReferringDoctor" (
      "id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "phone" TEXT, "clinic" TEXT,
      "specialty" TEXT, "commissionPercent" REAL NOT NULL DEFAULT 0,
      "isActive" BOOLEAN NOT NULL DEFAULT true, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`,
    `CREATE TABLE "Patient" (
      "id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "phone" TEXT, "age" INTEGER,
      "birthDate" DATETIME, "birthDateEstimated" BOOLEAN DEFAULT false, "gender" TEXT,
      "referringDoctorId" TEXT, "isDeleted" BOOLEAN NOT NULL DEFAULT false, "deletedAt" DATETIME,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY ("referringDoctorId") REFERENCES "ReferringDoctor"("id") ON DELETE SET NULL
    );`,
    `CREATE TABLE "Sample" (
      "id" TEXT NOT NULL PRIMARY KEY, "sampleNumber" INTEGER NOT NULL UNIQUE, "patientId" TEXT NOT NULL,
      "doctorId" TEXT, "status" TEXT NOT NULL DEFAULT 'RECEIVED', "isUrgent" BOOLEAN NOT NULL DEFAULT false,
      "priceTotal" REAL NOT NULL DEFAULT 0, "discount" REAL NOT NULL DEFAULT 0, "discountPercent" REAL NOT NULL DEFAULT 0,
      "paidAmount" REAL NOT NULL DEFAULT 0, "remainingAmount" REAL NOT NULL DEFAULT 0,
      "paymentMethod" TEXT NOT NULL DEFAULT 'نقداً', "notes" TEXT,
      "createdById" TEXT NOT NULL DEFAULT 'single_operator',
      "collectionTime" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "deliveredAt" DATETIME,
      "isDeleted" BOOLEAN NOT NULL DEFAULT false, "deletedAt" DATETIME,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE CASCADE,
      FOREIGN KEY ("doctorId") REFERENCES "ReferringDoctor"("id")
    );`,
    `CREATE TABLE "Specialty" (
      "id" TEXT NOT NULL PRIMARY KEY, "nameEn" TEXT NOT NULL, "nameAr" TEXT,
      "sortOrder" INTEGER NOT NULL DEFAULT 0, "isActive" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`,
    `CREATE TABLE "TestGroup" (
      "id" TEXT NOT NULL PRIMARY KEY, "specialtyId" TEXT NOT NULL, "nameEn" TEXT NOT NULL, "nameAr" TEXT,
      "sortOrder" INTEGER NOT NULL DEFAULT 0, "isActive" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY ("specialtyId") REFERENCES "Specialty"("id") ON DELETE CASCADE
    );`,
    `CREATE TABLE "TestCatalog" (
      "id" TEXT NOT NULL PRIMARY KEY, "code" TEXT, "name" TEXT NOT NULL, "arabicName" TEXT,
      "category" TEXT NOT NULL DEFAULT 'عام', "price" REAL NOT NULL, "costEstimate" REAL NOT NULL DEFAULT 0,
      "refRangeLow" REAL, "refRangeHigh" REAL, "normalMaleLow" REAL, "normalMaleHigh" REAL,
      "normalFemaleLow" REAL, "normalFemaleHigh" REAL, "criticalLow" REAL, "criticalHigh" REAL,
      "refRangeText" TEXT, "unit" TEXT, "sampleType" TEXT DEFAULT 'Serum', "tubeType" TEXT,
      "active" BOOLEAN NOT NULL DEFAULT true, "specialtyId" TEXT, "groupId" TEXT, "sortOrder" INTEGER,
      FOREIGN KEY ("specialtyId") REFERENCES "Specialty"("id") ON DELETE SET NULL,
      FOREIGN KEY ("groupId") REFERENCES "TestGroup"("id") ON DELETE SET NULL
    );`,
    `CREATE TABLE "ReferenceRange" (
      "id" TEXT NOT NULL PRIMARY KEY, "testId" TEXT NOT NULL, "label" TEXT NOT NULL,
      "sex" TEXT NOT NULL DEFAULT 'any', "ageMin" REAL, "ageMax" REAL, "ageUnit" TEXT NOT NULL DEFAULT 'years',
      "low" REAL, "high" REAL, "text" TEXT, "unit" TEXT, "note" TEXT, "source" TEXT, "sourceUrl" TEXT,
      "isUserEdited" BOOLEAN NOT NULL DEFAULT false, "sortOrder" INTEGER NOT NULL DEFAULT 0,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY ("testId") REFERENCES "TestCatalog"("id") ON DELETE CASCADE
    );`,
    `CREATE TABLE "TestPanel" (
      "id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "description" TEXT, "price" REAL NOT NULL
    );`,
    `CREATE TABLE "TestPanelItem" (
      "id" TEXT NOT NULL PRIMARY KEY, "panelId" TEXT NOT NULL, "testId" TEXT NOT NULL,
      FOREIGN KEY ("panelId") REFERENCES "TestPanel"("id") ON DELETE CASCADE,
      FOREIGN KEY ("testId") REFERENCES "TestCatalog"("id") ON DELETE CASCADE
    );`,
    `CREATE TABLE "SampleTest" (
      "id" TEXT NOT NULL PRIMARY KEY, "sampleId" TEXT NOT NULL, "testId" TEXT NOT NULL,
      "resultValue" TEXT, "notes" TEXT, "isAbnormal" BOOLEAN DEFAULT false, "isCritical" BOOLEAN DEFAULT false,
      "interpretation" TEXT, "technicianNotes" TEXT, "crystals" TEXT,
      "priceAtTime" REAL NOT NULL, "costAtTime" REAL NOT NULL DEFAULT 0,
      "refRangeLow" REAL, "refRangeHigh" REAL, "refRangeText" TEXT, "unit" TEXT,
      "isAutoImported" BOOLEAN DEFAULT false, "importedFrom" TEXT, "importedAt" DATETIME,
      "enteredById" TEXT, "enteredAt" DATETIME, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE ("sampleId", "testId"),
      FOREIGN KEY ("sampleId") REFERENCES "Sample"("id") ON DELETE CASCADE,
      FOREIGN KEY ("testId") REFERENCES "TestCatalog"("id") ON DELETE CASCADE
    );`,
    `CREATE TABLE "LabDevice" (
      "id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "brand" TEXT NOT NULL, "model" TEXT NOT NULL,
      "category" TEXT NOT NULL DEFAULT 'CBC', "connectionType" TEXT NOT NULL DEFAULT 'TCP_IP',
      "protocol" TEXT NOT NULL DEFAULT 'ASTM_1394', "ipAddress" TEXT, "port" INTEGER, "comPort" TEXT,
      "baudRate" INTEGER, "dataBits" INTEGER, "stopBits" INTEGER, "parity" TEXT, "filePath" TEXT,
      "apiKey" TEXT NOT NULL UNIQUE, "isActive" BOOLEAN NOT NULL DEFAULT true,
      "autoMatchSample" BOOLEAN NOT NULL DEFAULT true, "status" TEXT NOT NULL DEFAULT 'OFFLINE',
      "lastSeenAt" DATETIME, "notes" TEXT, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`,
    `CREATE TABLE "DeviceTestMapping" (
      "id" TEXT NOT NULL PRIMARY KEY, "deviceId" TEXT NOT NULL, "deviceTestCode" TEXT NOT NULL,
      "deviceTestName" TEXT, "testCatalogId" TEXT NOT NULL, "unit" TEXT, "multiplier" REAL NOT NULL DEFAULT 1.0,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE ("deviceId", "deviceTestCode"),
      FOREIGN KEY ("deviceId") REFERENCES "LabDevice"("id") ON DELETE CASCADE,
      FOREIGN KEY ("testCatalogId") REFERENCES "TestCatalog"("id") ON DELETE CASCADE
    );`,
    `CREATE TABLE "IncomingResult" (
      "id" TEXT NOT NULL PRIMARY KEY, "deviceId" TEXT NOT NULL, "sampleNumber" INTEGER, "sampleBarcode" TEXT,
      "patientName" TEXT, "testCode" TEXT NOT NULL, "testName" TEXT, "resultValue" TEXT NOT NULL, "unit" TEXT,
      "isAbnormal" BOOLEAN DEFAULT false, "isCritical" BOOLEAN DEFAULT false, "rawFrame" TEXT,
      "status" TEXT NOT NULL DEFAULT 'PENDING', "matchedSampleId" TEXT, "matchedSampleTestId" TEXT,
      "receivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY ("deviceId") REFERENCES "LabDevice"("id") ON DELETE CASCADE
    );`,
    `CREATE TABLE "DeviceRawLog" (
      "id" TEXT NOT NULL PRIMARY KEY, "deviceId" TEXT NOT NULL, "direction" TEXT NOT NULL DEFAULT 'INCOMING',
      "message" TEXT NOT NULL, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY ("deviceId") REFERENCES "LabDevice"("id") ON DELETE CASCADE
    );`,
    `CREATE TABLE "Debtor" (
      "id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "phone" TEXT, "notes" TEXT,
      "type" TEXT NOT NULL DEFAULT 'PATIENT', "patientId" TEXT UNIQUE,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`,
    `CREATE TABLE "DebtRecord" (
      "id" TEXT NOT NULL PRIMARY KEY, "debtorId" TEXT NOT NULL, "sampleId" TEXT, "type" TEXT NOT NULL,
      "amount" REAL NOT NULL, "paymentMethod" TEXT NOT NULL DEFAULT 'نقداً', "voucherNumber" INTEGER,
      "notes" TEXT, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY ("debtorId") REFERENCES "Debtor"("id") ON DELETE CASCADE,
      FOREIGN KEY ("sampleId") REFERENCES "Sample"("id")
    );`,
    `CREATE TABLE "FinancialTransaction" (
      "id" TEXT NOT NULL PRIMARY KEY, "voucherNumber" INTEGER NOT NULL UNIQUE, "type" TEXT NOT NULL,
      "category" TEXT, "amount" REAL NOT NULL, "paymentMethod" TEXT NOT NULL DEFAULT 'نقداً',
      "patientId" TEXT, "sampleId" TEXT, "debtorId" TEXT, "doctorId" TEXT,
      "createdById" TEXT NOT NULL DEFAULT 'single_operator', "notes" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`,
    `CREATE TABLE "CashDrawerShift" (
      "id" TEXT NOT NULL PRIMARY KEY, "shiftNumber" INTEGER NOT NULL, "openedById" TEXT NOT NULL DEFAULT 'single_operator',
      "closedById" TEXT, "openedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "closedAt" DATETIME,
      "startingCash" REAL NOT NULL DEFAULT 0, "expectedCash" REAL, "actualCash" REAL, "discrepancy" REAL,
      "status" TEXT NOT NULL DEFAULT 'OPEN', "notes" TEXT, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`,
    `CREATE TABLE "InventoryItem" (
      "id" TEXT NOT NULL PRIMARY KEY, "catalogCode" TEXT, "name" TEXT NOT NULL, "category" TEXT NOT NULL DEFAULT 'REAGENT',
      "unit" TEXT NOT NULL, "quantity" REAL NOT NULL, "reorderThreshold" REAL NOT NULL,
      "expiryDate" DATETIME, "receivedDate" DATETIME DEFAULT CURRENT_TIMESTAMP, "openVialDays" INTEGER,
      "openedAt" DATETIME, "alertThresholdDays" INTEGER NOT NULL DEFAULT 30, "storageCondition" TEXT DEFAULT '2-8°C',
      "supplier" TEXT, "costPerUnit" REAL NOT NULL, "lotNumber" TEXT
    );`,
    `CREATE TABLE "InventoryTransaction" (
      "id" TEXT NOT NULL PRIMARY KEY, "itemId" TEXT NOT NULL, "type" TEXT NOT NULL, "quantity" REAL NOT NULL,
      "notes" TEXT, "relatedSampleTestId" TEXT, "date" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY ("itemId") REFERENCES "InventoryItem"("id") ON DELETE CASCADE
    );`,
    `CREATE TABLE "Expense" (
      "id" TEXT NOT NULL PRIMARY KEY, "voucherNumber" INTEGER, "description" TEXT NOT NULL, "amount" REAL NOT NULL,
      "category" TEXT NOT NULL DEFAULT 'مصاريف تشغيلية', "paymentMethod" TEXT NOT NULL DEFAULT 'نقداً',
      "date" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`,
    `CREATE TABLE "ResultArchive" (
      "id" TEXT NOT NULL PRIMARY KEY, "periodLabel" TEXT NOT NULL, "quarter" INTEGER NOT NULL, "year" INTEGER NOT NULL,
      "patientName" TEXT NOT NULL, "sampleNum" INTEGER NOT NULL, "testSummary" TEXT NOT NULL,
      "resultsJson" TEXT NOT NULL, "sampleDate" DATETIME NOT NULL, "archivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`,
    `CREATE TABLE "License" (
      "id" TEXT NOT NULL PRIMARY KEY, "hardwareId" TEXT NOT NULL, "signature" TEXT NOT NULL,
      "expiryDate" DATETIME NOT NULL, "tier" TEXT NOT NULL
    );`,
    // Pre-extendedJson & pre-printRangeScope Settings (exercises prisma.ts:420-450 ALTER TABLEs!)
    `CREATE TABLE "Settings" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'singleton',
      "labName" TEXT NOT NULL DEFAULT 'مختبر الرضا للتحليلات الطبية التخصصية',
      "labSubtitle" TEXT, "doctorName" TEXT, "doctorTitle" TEXT, "labLicense" TEXT,
      "whatsappNumber" TEXT, "currency" TEXT NOT NULL DEFAULT 'د.ع',
      "logoPath" TEXT, "address" TEXT, "phone" TEXT, "reportHeader" TEXT, "reportFooter" TEXT,
      "reportTemplate" TEXT DEFAULT 'CLASSIC', "cbcLayoutTemplate" TEXT DEFAULT 'WITH_HISTOGRAMS',
      "showPanicFlags" BOOLEAN NOT NULL DEFAULT true, "showClinicalComments" BOOLEAN NOT NULL DEFAULT true,
      "showReferenceRanges" BOOLEAN NOT NULL DEFAULT true, "fontFamily" TEXT DEFAULT 'Tajawal',
      "fontSize" TEXT DEFAULT 'MEDIUM', "installedVersion" TEXT NOT NULL DEFAULT 'v2.1.8'
    );`,
    `CREATE TABLE "AuditLog" (
      "id" TEXT NOT NULL PRIMARY KEY, "action" TEXT NOT NULL, "entity" TEXT NOT NULL, "entityId" TEXT NOT NULL,
      "details" TEXT, "userId" TEXT, "userName" TEXT, "ipAddress" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`,
    `CREATE TABLE "Session" (
      "id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT NOT NULL, "userName" TEXT, "role" TEXT,
      "ipAddress" TEXT, "userAgent" TEXT, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "expiresAt" DATETIME NOT NULL, "revokedAt" DATETIME
    );`,
  ];

  for (const sql of ddlStatements) {
    await client.$executeRawUnsafe(sql);
  }

  const nowMs = Date.now();
  // Seed mutation traps on TestCatalog + ReferenceRange
  const seedTests = [
    // 1. Arabic category + custom price + custom unit + custom scalar range
    ['t-fbs', 'FBS', 'Fasting Blood Sugar', 'سكر صائم', 'الكيمياء السريرية والسكري', 12500, 1500, 65, 95, null, null, null, null, 45, 450, '65 - 95 (Lab Custom)', 'mmol/L', 'Serum', 1],
    // 2. Arabic Lipid category + intentionally BLANK scalar ranges (BUG-03b trap!)
    ['t-chol', 'CHOL', 'Total Cholesterol', 'الكولسترول الكلي', 'دهون الدم وصحة القلب', 9500, 1000, null, null, null, null, null, null, null, null, null, 'mg/dL', 'Serum', 1],
    // 3. Arabic Hematology category + custom ReferenceRange with isUserEdited=0 (BUG-03a trap!)
    ['t-hb', 'HB', 'Hemoglobin (Hb)', 'الهيموغلوبين', 'أمراض الدم والتخثر', 8500, 800, 12, 17.5, 13.5, 17.5, 12, 15.5, 7, 20, 'Newborns (0 - 1 week): 13.5 - 22 | Infants (2 - 5 months): 10 - 14 | Children (6m - 12y): 11 - 15.5 | Men (Adults): 13.5 - 17.5 | Women (Non-pregnant): 12 - 15.5 | Pregnant (Trimesters 1 & 3): 11 - 14.5 | Pregnant (Trimester 2): 10.5 - 14', 'g/dL', 'EDTA Whole Blood', 1],
    // 4. Custom English category (must stay exact)
    ['t-urea', 'UREA', 'Blood Urea', 'اليوريا', 'Thyroid & Hormones', 7000, 700, 15, 45, null, null, null, null, null, null, '15 - 45', 'mg/dL', 'Serum', 1],
    // 5. Calculated test (e.g. LDL / VLDL) with custom price != 0
    ['t-vldl', 'VLDL', 'VLDL Cholesterol', 'كوليسترول VLDL', 'دهون الدم وصحة القلب', 7500, 0, 5, 30, null, null, null, null, null, null, '5 - 30', 'mg/dL', 'Serum', 1],
    // 6. Soft-deleted canonical test (active = 0 — must NEVER be resurrected or duplicated!)
    ['t-crp-latex', 'CRP-LATEX', 'C-Reactive Protein (CRP Latex)', 'فحص الالتهاب النوعي', 'المناعة والأمصال', 8000, 1500, null, null, null, null, null, null, null, null, 'Negative', null, 'Serum', 0],
    // 7. Local custom test with custom Arabic category not in keyword map (BUG-02 collapse to 'General' trap!)
    ['custom-clinic-1', 'MYCLINIC1', 'Clinic Special Assay', 'فحص العيادة الخاص', 'قسم فحوصات العيادة الخاصة', 33000, 5000, 1, 10, null, null, null, null, null, null, '1 - 10', 'IU/L', 'Serum', 1],
  ];

  for (const row of seedTests) {
    await client.$executeRawUnsafe(
      `INSERT INTO "TestCatalog" (
        "id","code","name","arabicName","category","price","costEstimate",
        "refRangeLow","refRangeHigh","normalMaleLow","normalMaleHigh",
        "normalFemaleLow","normalFemaleHigh","criticalLow","criticalHigh",
        "refRangeText","unit","sampleType","active"
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?);`,
      ...row
    );
  }

  // Legacy custom ReferenceRange on t-hb with isUserEdited = 0 (pre-flag customer edit!)
  await client.$executeRawUnsafe(
    `INSERT INTO "ReferenceRange" (
      "id","testId","label","sex","ageMin","ageMax","ageUnit","low","high","text","unit","isUserEdited","sortOrder","createdAt","updatedAt"
    ) VALUES ('rr-hb-legacy-custom','t-hb','Local Lab Adults','any',18,99,'years',11.8,16.8,'11.8 - 16.8 (Lab Kit)','g/dL',0,0,?,?);`,
    nowMs,
    nowMs
  );

  // Settings row (v2.1.8)
  await client.$executeRawUnsafe(
    `INSERT INTO "Settings" (
      "id","labName","labSubtitle","doctorName","doctorTitle","whatsappNumber","currency",
      "address","phone","reportHeader","reportFooter","reportTemplate","cbcLayoutTemplate",
      "showPanicFlags","showClinicalComments","showReferenceRanges","fontFamily","fontSize","installedVersion"
    ) VALUES (
      'singleton','مختبر الترقية الآمنة التخصصي','فحوصات مخبرية دقيقة','د. علي حسن العبيدي',
      'استشاري التحليلات المرضية','07701122334','د.ع','بغداد - الكرادة','07701122334',
      'مختبر الترقية الآمنة التخصصي','تقرير معتمد','MODERN','VERTICAL',0,1,1,'Cairo','LARGE','v2.1.8'
    );`
  );

  // Clinical & financial baseline rows
  await client.$executeRawUnsafe(
    `INSERT INTO "Patient" ("id","name","phone","age","gender","isDeleted","createdAt")
     VALUES ('pat-v218-1','أحمد محمد علي','07701234567',34,'ذكر',0,?);`,
    nowMs
  );
  await client.$executeRawUnsafe(
    `INSERT INTO "Sample" ("id","sampleNumber","patientId","status","priceTotal","paidAmount","remainingAmount","collectionTime","createdAt")
     VALUES ('smp-v218-1',2001,'pat-v218-1','READY',12500,12500,0,?,?);`,
    nowMs,
    nowMs
  );
  await client.$executeRawUnsafe(
    `INSERT INTO "SampleTest" ("id","sampleId","testId","resultValue","priceAtTime","costAtTime","createdAt")
     VALUES ('st-v218-1','smp-v218-1','t-fbs','88',12500,1500,?);`,
    nowMs
  );
  await client.$executeRawUnsafe(
    `INSERT INTO "FinancialTransaction" ("id","voucherNumber","type","amount","patientId","sampleId","createdAt")
     VALUES ('ft-v218-1',1001,'INCOME_SAMPLE',12500,'pat-v218-1','smp-v218-1',?);`,
    nowMs
  );

  await client.$queryRawUnsafe('PRAGMA user_version = 0;');
  await client.$disconnect();

  return {
    name: 'v2.1.8 (user_version=0, exact 0df536f DDL)',
    dbPath,
    dataDir,
    targetVersion: '2.5.2',
    expectedPreExistingIds: seedTests.map((r) => String(r[0])),
    softDeletedIds: ['t-crp-latex'],
  };
}

/**
 * Shared helper for v2.4.x / v2.5.0 / v2.5.1 / v2.5.2 fixtures (all share 8657f3a == HEAD schema.prisma).
 */
async function createModernSchemaFixture(params: {
  baseDir: string;
  folder: string;
  name: string;
  userVersion: number;
  targetVersion: string;
  catalogSyncVersionInKv: string | null;
  authMode: 'SINGLE_USER' | 'MULTI_USER';
  withPreExistingV252Snapshot?: boolean;
  injectFaultBeforeUpgrade?: boolean;
}): Promise<FixtureSpec> {
  const dataDir = path.join(params.baseDir, params.folder);
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'lab.db');
  pushCurrentSchema(dbPath);

  const client = makePrisma(dbPath);
  await client.$connect();

  await client.$executeRawUnsafe(
    `CREATE VIRTUAL TABLE IF NOT EXISTS "patient_fts" USING fts5("name", "normalizedName", "phone", content='Patient', content_rowid='rowid', tokenize='trigram');`
  );

  await client.testCatalog.createMany({
    data: [
      {
        id: 't-fbs',
        code: 'FBS',
        name: 'Fasting Blood Sugar',
        arabicName: 'سكر صائم',
        category: params.withPreExistingV252Snapshot
          ? 'Clinical Chemistry & Diabetes'
          : 'الكيمياء السريرية والسكري',
        price: 12500,
        costEstimate: 1500,
        refRangeLow: 65,
        refRangeHigh: 95,
        refRangeText: '65 - 95 (Lab Custom)',
        unit: 'mmol/L',
        active: true,
      },
      {
        id: 't-chol',
        code: 'CHOL',
        name: 'Total Cholesterol',
        arabicName: 'الكولسترول الكلي',
        category: params.withPreExistingV252Snapshot
          ? 'Lipid Profile & Cardiac'
          : 'دهون الدم وصحة القلب',
        price: 9500,
        costEstimate: 1000,
        refRangeLow: null,
        refRangeHigh: null,
        refRangeText: null,
        unit: 'mg/dL',
        active: true,
      },
      {
        id: 't-hb',
        code: 'HB',
        name: 'Hemoglobin (Hb)',
        arabicName: 'الهيموغلوبين',
        category: params.withPreExistingV252Snapshot
          ? 'Hematology & Coagulation'
          : 'أمراض الدم والتخثر',
        price: 8500,
        costEstimate: 800,
        refRangeLow: 12,
        refRangeHigh: 17.5,
        normalMaleLow: 13.5,
        normalMaleHigh: 17.5,
        normalFemaleLow: 12,
        normalFemaleHigh: 15.5,
        refRangeText:
          'Newborns (0 - 1 week): 13.5 - 22 | Infants (2 - 5 months): 10 - 14 | Children (6m - 12y): 11 - 15.5 | Men (Adults): 13.5 - 17.5 | Women (Non-pregnant): 12 - 15.5 | Pregnant (Trimesters 1 & 3): 11 - 14.5 | Pregnant (Trimester 2): 10.5 - 14',
        unit: 'g/dL',
        active: true,
      },
      {
        id: 't-urea',
        code: 'UREA',
        name: 'Blood Urea',
        arabicName: 'اليوريا',
        category: 'Thyroid & Hormones',
        price: 7000,
        unit: 'mg/dL',
        active: true,
      },
      {
        id: 't-vldl',
        code: 'VLDL',
        name: 'VLDL Cholesterol',
        arabicName: 'كوليسترول VLDL',
        category: params.withPreExistingV252Snapshot
          ? 'Lipid Profile & Cardiac'
          : 'دهون الدم وصحة القلب',
        price: 7500,
        refRangeLow: 5,
        refRangeHigh: 30,
        refRangeText: '5 - 30',
        unit: 'mg/dL',
        active: true,
      },
      {
        id: 't-crp-latex',
        code: 'CRP-LATEX',
        name: 'C-Reactive Protein (CRP Latex)',
        arabicName: 'فحص الالتهاب النوعي',
        category: params.withPreExistingV252Snapshot
          ? 'Immunology & Serology'
          : 'المناعة والأمصال',
        price: 8000,
        refRangeText: 'Negative',
        active: false,
      },
      {
        id: 'custom-clinic-1',
        code: 'MYCLINIC1',
        name: 'Clinic Special Assay',
        arabicName: 'فحص العيادة الخاص',
        category: params.withPreExistingV252Snapshot
          ? 'Clinic Special Dept'
          : 'قسم فحوصات العيادة الخاصة',
        price: 33000,
        refRangeLow: 1,
        refRangeHigh: 10,
        refRangeText: '1 - 10',
        unit: 'IU/L',
        active: true,
      },
    ],
  });

  // Custom ReferenceRange rows: one with isUserEdited=false (legacy!) and one with isUserEdited=true
  await client.referenceRange.createMany({
    data: [
      {
        id: 'rr-hb-legacy-custom',
        testId: 't-hb',
        label: 'Local Lab Adults',
        sex: 'any',
        ageMin: 18,
        ageMax: 99,
        ageUnit: 'years',
        low: 11.8,
        high: 16.8,
        text: '11.8 - 16.8 (Lab Kit)',
        unit: 'g/dL',
        isUserEdited: false,
        sortOrder: 0,
      },
      {
        id: 'rr-fbs-user-edited',
        testId: 't-fbs',
        label: 'Fasting Adult Custom',
        sex: 'any',
        ageMin: 18,
        ageMax: null,
        ageUnit: 'years',
        low: 65,
        high: 95,
        text: '65 - 95 (Lab Custom)',
        unit: 'mmol/L',
        isUserEdited: true,
        sortOrder: 0,
      },
    ],
  });

  const ext = buildRichExtendedSettings({
    authMode: params.authMode,
    reportTemplate: params.withPreExistingV252Snapshot ? 'EXECUTIVE' : 'MODERN',
    logoWidthMm: params.withPreExistingV252Snapshot ? 42 : 38,
  });

  await client.settings.create({
    data: {
      id: 'singleton',
      labName: ext.labName,
      labSubtitle: ext.labSubtitle,
      doctorName: ext.doctorName,
      doctorTitle: ext.doctorTitle,
      whatsappNumber: ext.whatsappNumber,
      phone: ext.phone,
      address: ext.address,
      logoUrl: ext.logoUrl,
      enableWatermark: true,
      reportHeader: ext.labName,
      reportFooter: 'تقرير معتمد',
      reportTemplate: ext.reportTemplate,
      cbcLayoutTemplate: ext.cbcLayoutTemplate,
      showPanicFlags: false,
      showClinicalComments: true,
      showReferenceRanges: true,
      fontFamily: ext.fontFamily,
      fontSize: ext.fontSize,
      installedVersion: `v${params.userVersion >= 148 ? '2.5.1' : '2.4.5'}`,
      printRangeScope: ext.printRangeScope,
      groupingStyle: ext.groupingStyle,
      logoWidthMm: ext.logoWidthMm,
      logoAlign: ext.logoAlign,
      logoOffsetXMm: ext.logoOffsetXMm,
      logoOffsetYMm: ext.logoOffsetYMm,
      extendedJson: JSON.stringify(ext),
    },
  });

  // Panels, Device, Outbox, Patient, Sample, FinancialTransaction
  await client.testPanel.create({
    data: { id: 'pan-1', name: 'Routine Check', price: 20000 },
  });
  await client.testPanelItem.create({
    data: { id: 'pi-1', panelId: 'pan-1', testId: 't-fbs' },
  });
  await client.labDevice.create({
    data: { id: 'dev-1', name: 'Analyzer 1', brand: 'Mindray', model: 'BC-30', apiKey: 'key-1' },
  });
  await client.deviceTestMapping.create({
    data: { id: 'dtm-1', deviceId: 'dev-1', deviceTestCode: 'GLU', testCatalogId: 't-fbs' },
  });
  await client.patient.create({
    data: {
      id: 'pat-1',
      name: 'أحمد محمد علي',
      normalizedName: 'احمد محمد علي',
      phone: '07701234567',
      normalizedPhone: '07701234567',
      age: 34,
      gender: 'ذكر',
    },
  });
  await client.$executeRawUnsafe(`INSERT INTO "patient_fts"("patient_fts") VALUES('rebuild');`);
  await client.sample.create({
    data: {
      id: 'smp-1',
      sampleNumber: 3001,
      patientId: 'pat-1',
      status: 'READY',
      priceTotal: 12500,
      paidAmount: 12500,
      remainingAmount: 0,
    },
  });
  await client.sampleTest.create({
    data: {
      id: 'st-1',
      sampleId: 'smp-1',
      testId: 't-fbs',
      resultValue: '88',
      priceAtTime: 12500,
    },
  });
  await client.financialTransaction.create({
    data: {
      id: 'ft-1',
      voucherNumber: 1001,
      type: 'INCOME_SAMPLE',
      amount: 12500,
      patientId: 'pat-1',
      sampleId: 'smp-1',
    },
  });
  await client.outboxJob.create({
    data: {
      id: 'ob-1',
      channel: 'WHATSAPP_RESULT',
      payloadJson: JSON.stringify({ kind: 'WHATSAPP_RESULT', phone: '9647700000000', items: [] }),
      status: 'SENT',
      sampleId: 'smp-1',
    },
  });

  const kvEntries: Array<{ key: string; valueJson: string }> = [
    {
      key: 'migration:v146',
      valueJson: JSON.stringify({
        version: params.userVersion,
        schemaReady: true,
        patientNormCursorRowId: 1,
        patientNormDone: true,
        ftsRebuilt: true,
        storeBackfillDone: true,
        dailySummaryDone: true,
        completedAt: '2026-11-20T00:00:00.000Z',
        stats: {},
      }),
    },
    { key: 'counter:lastVoucherNumber', valueJson: JSON.stringify(1001) },
    { key: 'license:firstRunDate', valueJson: JSON.stringify('2026-01-01T00:00:00.000Z') },
  ];

  if (params.catalogSyncVersionInKv) {
    kvEntries.push({
      key: 'catalog:rangesSyncVersion',
      valueJson: JSON.stringify(params.catalogSyncVersionInKv),
    });
  }

  let faultInjectedExpectedSettings: Record<string, any> | undefined;
  let faultInjectedExpectedExtended: Record<string, any> | undefined;
  let faultInjectedExpectedPrices: Record<string, number> | undefined;

  if (params.withPreExistingV252Snapshot) {
    kvEntries.push(
      { key: 'app:lastBootedVersion', valueJson: JSON.stringify('2.5.2') },
      { key: 'migration:englishSectionsAndLocksV1', valueJson: JSON.stringify({ completedAt: '2026-11-27T00:00:00.000Z' }) },
      { key: 'catalog:userRangeEditedIds', valueJson: JSON.stringify(['t-fbs']) },
      { key: 'catalog:userCategoryEditedIds', valueJson: JSON.stringify(['t-urea', 'custom-clinic-1']) },
      { key: 'catalog:userDeletedIds', valueJson: JSON.stringify(['t-crp-latex']) }
    );
  }

  await client.systemKV.createMany({ data: kvEntries });
  await client.$queryRawUnsafe(`PRAGMA user_version = ${params.userVersion};`);

  // For v2.5.2 -> v2.5.3 fault-injection leg: capture clean v2.5.2 ConfigLock snapshot, THEN inject
  // non-null value-drift mutations (without bumping settingsRevision) to test ConfigLock repair!
  if (params.withPreExistingV252Snapshot && params.injectFaultBeforeUpgrade) {
    const snapPayload = {
      settings: {
        labName: ext.labName,
        labSubtitle: ext.labSubtitle,
        doctorName: ext.doctorName,
        doctorTitle: ext.doctorTitle,
        labLicense: null,
        whatsappNumber: ext.whatsappNumber,
        currency: 'د.ع',
        logoPath: null,
        logoUrl: ext.logoUrl,
        enableWatermark: true,
        address: ext.address,
        phone: ext.phone,
        reportHeader: ext.labName,
        reportFooter: 'تقرير معتمد',
        reportTemplate: 'EXECUTIVE',
        cbcLayoutTemplate: 'VERTICAL',
        showPanicFlags: false,
        showClinicalComments: true,
        showReferenceRanges: true,
        fontFamily: 'Cairo',
        fontSize: 'LARGE',
        printRangeScope: 'APPLICABLE_ONLY',
        groupingStyle: 'specialty',
        logoWidthMm: 42,
        logoAlign: 'center',
        logoOffsetXMm: 4,
        logoOffsetYMm: -2,
        extended: ext,
      },
      catalogLocks: {
        userCategoryEditedIds: ['t-urea', 'custom-clinic-1'],
        userRangeEditedIds: ['t-fbs'],
        userDeletedIds: ['t-crp-latex'],
      },
      catalogPriceMap: {
        't-fbs': { price: 12500, costEstimate: 1500, active: true },
        't-chol': { price: 9500, costEstimate: 1000, active: true },
        't-hb': { price: 8500, costEstimate: 800, active: true },
        't-urea': { price: 7000, costEstimate: 0, active: true },
        't-vldl': { price: 7500, costEstimate: 0, active: true },
        't-crp-latex': { price: 8000, costEstimate: 0, active: false },
        'custom-clinic-1': { price: 33000, costEstimate: 0, active: true },
      },
      lockedTests: [
        {
          id: 't-fbs',
          category: 'Clinical Chemistry & Diabetes',
          price: 12500,
          refRangeLow: 65,
          refRangeHigh: 95,
          normalMaleLow: null,
          normalMaleHigh: null,
          normalFemaleLow: null,
          normalFemaleHigh: null,
          criticalLow: null,
          criticalHigh: null,
          refRangeText: '65 - 95 (Lab Custom)',
        },
      ],
    };

    const envelope = {
      version: 1,
      capturedAt: new Date().toISOString(),
      appVersion: '2.5.2',
      checksum: crypto.createHash('sha256').update(JSON.stringify(snapPayload)).digest('hex'),
      payload: snapPayload,
    };
    await client.systemKV.upsert({
      where: { key: 'config:lockSnapshot' },
      create: { key: 'config:lockSnapshot', valueJson: JSON.stringify(envelope) },
      update: { valueJson: JSON.stringify(envelope) },
    });
    fs.writeFileSync(
      path.join(dataDir, 'config_lock_snapshot.json'),
      JSON.stringify(envelope, null, 2),
      'utf8'
    );

    // Inject non-null value drifts (simulating an upgrade bug resetting visual template/font/logo/color/price)
    const driftedExt = {
      ...ext,
      reportTemplate: 'CLASSIC',
      fontFamily: 'Tajawal',
      primaryColor: '#0284c7',
      logoWidthMm: null,
    };
    await client.settings.update({
      where: { id: 'singleton' },
      data: {
        reportTemplate: 'CLASSIC',
        fontFamily: 'Tajawal',
        logoWidthMm: null,
        extendedJson: JSON.stringify(driftedExt),
      },
    });
    await client.testCatalog.update({
      where: { id: 't-fbs' },
      data: { price: 5000 },
    });

    faultInjectedExpectedSettings = {
      reportTemplate: 'EXECUTIVE',
      fontFamily: 'Cairo',
      logoWidthMm: 42,
    };
    faultInjectedExpectedExtended = {
      primaryColor: '#7c3aed',
      reportTemplate: 'EXECUTIVE',
      fontFamily: 'Cairo',
    };
    faultInjectedExpectedPrices = {
      't-fbs': 12500,
    };
  }

  await client.$disconnect();

  return {
    name: params.name,
    dbPath,
    dataDir,
    targetVersion: params.targetVersion,
    expectedPreExistingIds: ['t-fbs', 't-chol', 't-hb', 't-urea', 't-vldl', 't-crp-latex', 'custom-clinic-1'],
    softDeletedIds: ['t-crp-latex'],
    faultInjectedExpectedSettings,
    faultInjectedExpectedExtended,
    faultInjectedExpectedPrices,
  };
}

function comparePreAndPost(
  fixture: FixtureSpec,
  pre: SnapshotData,
  post1: SnapshotData,
  post2: SnapshotData,
  boot1Repo: { repoTestsById: Record<string, any>; repoSettings: Record<string, any> | null }
): Violation[] {
  const violations: Violation[] = [];
  const add = (code: string, detail: string) => violations.push({ code, fixture: fixture.name, detail });

  // 1. SQLite integrity
  if (post1.quickCheck.toLowerCase() !== 'ok') {
    add('SQLITE-INTEGRITY', `Post-boot #1 PRAGMA quick_check = ${post1.quickCheck}`);
  }
  if (post1.foreignKeyErrors !== 0) {
    add('SQLITE-FK', `Post-boot #1 PRAGMA foreign_key_check found ${post1.foreignKeyErrors} violation(s)`);
  }
  if (!fixture.isRealCustomerDb && post1.ftsSearchFoundPatient !== true) {
    add('FTS5-SEARCH', `Arabic FTS5 search for "احمد" failed after upgrade`);
  }

  // 2. Core clinical/financial table row counts preserved
  for (const tbl of CORE_COUNT_TABLES) {
    if (pre.counts[tbl] !== post1.counts[tbl]) {
      add('ROW-COUNT-DRIFT', `${tbl} count changed: ${pre.counts[tbl]} -> ${post1.counts[tbl]}`);
    }
  }

  // 3. TestCatalog zero-drift for EVERY pre-existing row
  for (const [id, preRow] of Object.entries(pre.testsById)) {
    const postRow = post1.testsById[id];
    if (!postRow) {
      add('CATALOG-DELETED', `Pre-existing TestCatalog row "${id}" was deleted during upgrade!`);
      continue;
    }
    for (const col of TEST_CATALOG_COMPARE_COLS) {
      if (!Object.prototype.hasOwnProperty.call(preRow, col)) continue;
      if (
        fixture.faultInjectedExpectedPrices &&
        Object.prototype.hasOwnProperty.call(fixture.faultInjectedExpectedPrices, id) &&
        col === 'price'
      ) {
        continue;
      }
      if (!deepEqual(preRow[col], postRow[col])) {
        const bugTag =
          col === 'category'
            ? 'BUG-02:CATEGORY-DRIFT'
            : col.includes('Range') || col.includes('normal') || col.includes('critical')
              ? 'BUG-03:SCALAR-RANGE-DRIFT'
              : col === 'price'
                ? 'BUG-03:PRICE-DRIFT'
                : 'CATALOG-COL-DRIFT';
        add(
          bugTag,
          `TestCatalog.${id}.${col} mutated: ${JSON.stringify(preRow[col])} -> ${JSON.stringify(postRow[col])}`
        );
      }
    }

    // Also check read-layer repo does not silently mask stored category on active tests
    if (preRow.active === 1 && boot1Repo.repoTestsById[id]) {
      const repoRow = boot1Repo.repoTestsById[id];
      if (repoRow.category !== preRow.category) {
        add(
          'BUG-02:READ-MASK-CATEGORY',
          `listCatalogTestsSql().${id}.category masked stored DB category: ${JSON.stringify(preRow.category)} -> ${JSON.stringify(repoRow.category)}`
        );
      }
    }
  }

  // 4. Soft-deleted rows stay active=0 and are NOT duplicated by code
  for (const delId of fixture.softDeletedIds || []) {
    const row = post1.testsById[delId];
    if (!row || row.active !== 0) {
      add('SOFT-DELETE-RESURRECTED', `Soft-deleted test "${delId}" was resurrected or removed!`);
    }
    const delCode = pre.testsById[delId]?.code;
    if (delCode) {
      const dupes = Object.values(post1.testsById).filter(
        (r) => r.id !== delId && String(r.code || '').toUpperCase() === String(delCode).toUpperCase()
      );
      if (dupes.length > 0) {
        add('SOFT-DELETE-DUPLICATED', `Soft-deleted test "${delId}" (code=${delCode}) was re-inserted as ${dupes.map((d) => d.id).join(',')}`);
      }
    }
  }

  // 5. ReferenceRange zero-drift for EVERY pre-existing testId
  for (const [testId, preRanges] of Object.entries(pre.rangesByTestId)) {
    const postRanges = post1.rangesByTestId[testId] || [];
    if (preRanges.length !== postRanges.length) {
      add(
        'BUG-03:REF-RANGE-COUNT-DRIFT',
        `ReferenceRange rows for "${testId}" changed count: ${preRanges.length} -> ${postRanges.length}`
      );
      continue;
    }
    for (let i = 0; i < preRanges.length; i += 1) {
      for (const col of REF_RANGE_COMPARE_COLS) {
        if (!deepEqual(preRanges[i][col], postRanges[i][col])) {
          add(
            'BUG-03:REF-RANGE-VALUE-DRIFT',
            `ReferenceRange[${testId}][${i}].${col} mutated: ${JSON.stringify(preRanges[i][col])} -> ${JSON.stringify(postRanges[i][col])}`
          );
        }
      }
    }
  }

  // 6. Settings zero-drift (or fault-injection repair assertion for fixture 5)
  if (fixture.faultInjectedExpectedSettings) {
    for (const [col, expected] of Object.entries(fixture.faultInjectedExpectedSettings)) {
      const actual = post1.settingsCols?.[col];
      if (!deepEqual(actual, expected)) {
        add(
          'BUG-04:CONFIGLOCK-SETTINGS-DRIFT',
          `ConfigLock failed to repair drifted Settings.${col}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
        );
      }
    }
    for (const [k, expected] of Object.entries(fixture.faultInjectedExpectedExtended || {})) {
      const actual = post1.settingsExtended?.[k];
      if (!deepEqual(actual, expected)) {
        add(
          'BUG-04:CONFIGLOCK-EXTENDED-DRIFT',
          `ConfigLock failed to repair drifted Settings.extendedJson.${k}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
        );
      }
    }
    for (const [tid, expectedPrice] of Object.entries(fixture.faultInjectedExpectedPrices || {})) {
      const actualPrice = post1.testsById[tid]?.price;
      if (actualPrice !== expectedPrice) {
        add(
          'BUG-04:CONFIGLOCK-PRICE-DRIFT',
          `ConfigLock failed to repair drifted TestCatalog.${tid}.price: expected ${expectedPrice}, got ${actualPrice}`
        );
      }
    }
  } else if (pre.settingsCols && post1.settingsCols) {
    for (const [col, preVal] of Object.entries(pre.settingsCols)) {
      if (col === 'installedVersion') continue;
      const postVal = post1.settingsCols[col];
      if (!deepEqual(preVal, postVal)) {
        add(
          'SETTINGS-COL-DRIFT',
          `Settings.${col} mutated: ${JSON.stringify(preVal)} -> ${JSON.stringify(postVal)}`
        );
      }
    }
    // Check BUG-05: printRangeScope added by ALTER TABLE on v2.1.8 must NEVER be lowercase 'all'
    if (post1.settingsCols.printRangeScope === 'all') {
      add(
        'BUG-05:PRINTRANGESCOPE-LOWERCASE',
        `Settings.printRangeScope defaulted to lowercase 'all' instead of canonical uppercase 'ALL' (prisma.ts:445)`
      );
    }
    if (pre.settingsExtended && post1.settingsExtended) {
      for (const [k, preVal] of Object.entries(pre.settingsExtended)) {
        const postVal = post1.settingsExtended[k];
        if (!deepEqual(preVal, postVal)) {
          add(
            'SETTINGS-EXTENDED-DRIFT',
            `Settings.extendedJson.${k} mutated: ${JSON.stringify(preVal)} -> ${JSON.stringify(postVal)}`
          );
        }
      }
    }
  }

  // 7. SystemKV monotonic lock preservation + license/counter preservation
  for (const lockKey of [
    'catalog:userCategoryEditedIds',
    'catalog:userRangeEditedIds',
    'catalog:userDeletedIds',
  ]) {
    const preSet = new Set(Array.isArray(pre.kvMap[lockKey]) ? pre.kvMap[lockKey].map(String) : []);
    const postSet = new Set(Array.isArray(post1.kvMap[lockKey]) ? post1.kvMap[lockKey].map(String) : []);
    for (const id of preSet) {
      if (!postSet.has(id)) {
        add('KV-LOCK-SHRUNK', `SystemKV[${lockKey}] lost previously locked id "${id}"`);
      }
    }
  }
  if (
    pre.kvMap['counter:lastVoucherNumber'] !== undefined &&
    post1.kvMap['counter:lastVoucherNumber'] !== pre.kvMap['counter:lastVoucherNumber']
  ) {
    add(
      'KV-COUNTER-DRIFT',
      `counter:lastVoucherNumber changed: ${pre.kvMap['counter:lastVoucherNumber']} -> ${post1.kvMap['counter:lastVoucherNumber']}`
    );
  }
  if (
    pre.kvMap['license:firstRunDate'] !== undefined &&
    post1.kvMap['license:firstRunDate'] !== pre.kvMap['license:firstRunDate']
  ) {
    add('KV-LICENSE-DRIFT', `license:firstRunDate changed during upgrade`);
  }

  // 8. Post-reboot #2 idempotency (second boot must produce zero additional mutations)
  if (!deepEqual(post1.testsById, post2.testsById)) {
    add('REBOOT-IDEMPOTENCY', `TestCatalog changed on 2nd cold boot (non-idempotent)`);
  }
  if (!deepEqual(post1.rangesByTestId, post2.rangesByTestId)) {
    add('REBOOT-IDEMPOTENCY', `ReferenceRange changed on 2nd cold boot (non-idempotent)`);
  }
  if (!deepEqual(post1.settingsCols, post2.settingsCols)) {
    add('REBOOT-IDEMPOTENCY', `Settings columns changed on 2nd cold boot (non-idempotent)`);
  }

  return violations;
}

async function runMatrixSuite(): Promise<void> {
  console.log('======================================================================');
  console.log('🛡️  LABRYO MULTI-VERSION ZERO-DRIFT UPGRADE MATRIX GATE');
  console.log('======================================================================\n');

  const tsxCli = resolveTsxCli();
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-upgrade-matrix-'));

  try {
    const fixtures: FixtureSpec[] = [
      await createFixtureV218(tmpRoot),
      await createModernSchemaFixture({
        baseDir: tmpRoot,
        folder: 'fx_v24x',
        name: 'v2.4.x (user_version=142, pre-v2.4.1 no rangesSyncVersion)',
        userVersion: 142,
        targetVersion: '2.5.2',
        catalogSyncVersionInKv: null,
        authMode: 'SINGLE_USER',
      }),
      await createModernSchemaFixture({
        baseDir: tmpRoot,
        folder: 'fx_v250',
        name: 'v2.5.0 (user_version=147, 50ce8c1 + v241 rangesSyncVersion)',
        userVersion: 147,
        targetVersion: '2.5.2',
        catalogSyncVersionInKv: '2026-11-16-v241-modern-reference-ranges',
        authMode: 'SINGLE_USER',
      }),
      await createModernSchemaFixture({
        baseDir: tmpRoot,
        folder: 'fx_v251',
        name: 'v2.5.1 (user_version=148, warm-boot path prisma.ts:382)',
        userVersion: 148,
        targetVersion: '2.5.2',
        catalogSyncVersionInKv: '2026-11-16-v241-modern-reference-ranges',
        authMode: 'MULTI_USER',
      }),
      await createModernSchemaFixture({
        baseDir: tmpRoot,
        folder: 'fx_v252_to_v253',
        name: 'v2.5.2 -> v2.5.3 (ConfigLock value-drift fault injection)',
        userVersion: 148,
        targetVersion: '2.5.3',
        catalogSyncVersionInKv: '2026-11-16-v241-modern-reference-ranges',
        authMode: 'SINGLE_USER',
        withPreExistingV252Snapshot: true,
        injectFaultBeforeUpgrade: true,
      }),
    ];

    // Exercise version transitions on a migrated synthetic fixture, not an installer.
    const candidate = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
    for (const from of ['2.6.0', '2.6.1']) {
      const fixture = await createModernSchemaFixture({
        baseDir: tmpRoot,
        folder: 'fx_' + from,
        name: `v${from} -> v${candidate} (synthetic version transition)`,
        userVersion: 148,
        targetVersion: candidate,
        catalogSyncVersionInKv: null,
        authMode: 'MULTI_USER',
      });
      invokeIsolatedBoot(tsxCli, fixture.dbPath, fixture.dataDir, from, 'baseline');
      fixtures.push(fixture);
    }

    // Pluggable real anonymized customer DBs
    const realFixtureDirs = [
      process.env.LABRYO_UPGRADE_FIXTURES_DIR ? path.resolve(process.env.LABRYO_UPGRADE_FIXTURES_DIR) : null,
      path.join(ROOT, 'tests', 'upgrade', 'fixtures', 'real'),
    ].filter((d): d is string => Boolean(d && fs.existsSync(d)));

    let realCount = 0;
    for (const dir of realFixtureDirs) {
      const dbFiles = fs
        .readdirSync(dir)
        .filter((f) => f.toLowerCase().endsWith('.db'))
        .sort();
      for (const file of dbFiles) {
        realCount += 1;
        const copyDir = path.join(tmpRoot, `fx_real_${realCount}`);
        fs.mkdirSync(copyDir, { recursive: true });
        const copyDb = path.join(copyDir, 'lab.db');
        fs.copyFileSync(path.join(dir, file), copyDb);
        fixtures.push({
          name: `real-anon:${file}`,
          dbPath: copyDb,
          dataDir: copyDir,
          targetVersion: '2.5.2',
          isRealCustomerDb: true,
        });
      }
    }
    if (realCount === 0) {
      console.log('ℹ️  [Real Customer DB Leg] No *.db files in tests/upgrade/fixtures/real/ (skipping cleanly)\n');
    }

    const allResults: Array<{ name: string; violations: Violation[] }> = [];

    for (let i = 0; i < fixtures.length; i += 1) {
      const fx = fixtures[i];
      console.log(`▶ [${i + 1}/${fixtures.length}] Testing upgrade fixture: ${fx.name}`);
      const preSnap = await captureRawSnapshot(fx.dbPath, false);

      const boot1Repo = invokeIsolatedBoot(tsxCli, fx.dbPath, fx.dataDir, fx.targetVersion, 'boot1');
      const post1Snap = await captureRawSnapshot(fx.dbPath, !fx.isRealCustomerDb);

      invokeIsolatedBoot(tsxCli, fx.dbPath, fx.dataDir, fx.targetVersion, 'boot2');
      const post2Snap = await captureRawSnapshot(fx.dbPath, !fx.isRealCustomerDb);

      const violations = comparePreAndPost(fx, preSnap, post1Snap, post2Snap, boot1Repo);
      allResults.push({ name: fx.name, violations });

      if (violations.length === 0) {
        console.log(`   ✅ PASS (0 drift violations | preTests=${Object.keys(preSnap.testsById).length} -> postTests=${Object.keys(post1Snap.testsById).length})\n`);
      } else {
        console.log(`   ❌ FAIL (${violations.length} zero-drift violation(s)):`);
        for (const v of violations.slice(0, 30)) {
          console.log(`      - [${v.code}] ${v.detail}`);
        }
        if (violations.length > 30) {
          console.log(`      ... (+${violations.length - 30} more violations)`);
        }
        console.log('');
      }
    }

    const passed = allResults.filter((r) => r.violations.length === 0).length;
    const failed = allResults.length - passed;
    const totalViolations = allResults.reduce((acc, r) => acc + r.violations.length, 0);

    console.log('======================================================================');
    console.log(
      `UPGRADE MATRIX SUMMARY: ${passed}/${allResults.length} PASSED, ${failed} FAILED (${totalViolations} total violation(s))`
    );
    console.log('======================================================================');

    if (failed > 0) {
      process.exit(1);
    }
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  }
}

const workerFlagIdx = process.argv.indexOf('--worker');
if (workerFlagIdx !== -1 && process.argv[workerFlagIdx + 1]) {
  runIsolatedBootWorker(process.argv[workerFlagIdx + 1])
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('❌ [upgrade_matrix worker] Error:', err);
      process.exit(1);
    });
} else {
  runMatrixSuite()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('\n❌ UPGRADE MATRIX HARNESS ERROR:', err);
      process.exit(1);
    });
}
