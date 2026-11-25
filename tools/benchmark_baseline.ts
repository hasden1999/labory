import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import { execSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import {
  StoreJournal,
  createBaseline,
  diffStore,
} from '../apps/web/src/lib/storeJournal';

type PercentileStats = {
  count: number;
  minMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
};

type ScaleCheckpointResult = {
  patients: number;
  samples: number;
  sampleTests: number;
  financialTransactions: number;
  dbSizeMb: number;
  writeNormal: PercentileStats;
  writeFull: PercentileStats;
  searchBaselineNameLike: PercentileStats;
  searchBaselinePhoneLike: PercentileStats;
  searchBaselineContains: PercentileStats;
  searchOptPrefixRangeName: PercentileStats;
  searchOptPrefixRangePhone: PercentileStats;
  searchOptShort2CharArabic: PercentileStats;
  searchOptFts3CharSubstring: PercentileStats;
  fts2CharCountCheck: { ftsTrigramMatches: number; fallbackMatches: number };
  dashboardJsScan: PercentileStats;
  dashboardSqlExistingIdx: PercentileStats;
  dashboardSqlCoveringIdx: PercentileStats;
  dashboardDailyRollup: PercentileStats;
  queueKeysetPage: PercentileStats;
  deltaCheckSinglePatient: PercentileStats;
  explainPlans: Record<string, string[]>;
  vacuumIntoMs?: number;
  vacuumSizeMb?: number;
  quickCheckMs?: number;
  quickCheckOk?: boolean;
};

type LegacyJsonCheckpoint = {
  patients: number;
  samples: number;
  sampleTests: number;
  financialTransactions: number;
  status: 'OK' | 'FAILED';
  error?: string;
  createBaselineMs?: number;
  diffStoreMs?: number;
  journalAppendMs?: number;
  compactStringifyAndRenameMs?: number;
  coldLoadParseMs?: number;
  snapshotSizeMb?: number;
  heapUsedMb?: number;
  rssMb?: number;
  avgBytesPerPatientBundle?: number;
};

const SCALES = [10_000, 50_000, 100_000, 200_000] as const;
const FIRST_NAMES = [
  'علي',
  'محمد',
  'حسين',
  'أحمد',
  'عباس',
  'مصطفى',
  'زينب',
  'فاطمة',
  'مريم',
  'نور',
  'حسن',
  'جعفر',
  'كاظم',
  'عمر',
  'يوسف',
  'كرار',
];
const MIDDLE_NAMES = [
  'عبد الله',
  'عبد الحسين',
  'كريم',
  'جاسم',
  'صادق',
  'باقر',
  'رضا',
  'طارق',
  'سعد',
  'ناصر',
];
const LAST_NAMES = [
  'الخفاجي',
  'الربيعي',
  'الموسوي',
  'التميمي',
  'الشمري',
  'الساعدي',
  'العامري',
  'الجبوري',
  'الدليمي',
  'الكعبي',
];

function normalizeArabic(text: string): string {
  if (!text) return '';
  return text
    .replace(/[أإآء]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '')
    .toLowerCase()
    .trim();
}

function nextLexPrefix(prefix: string): string {
  if (!prefix) return '\uffff';
  const lastCode = prefix.charCodeAt(prefix.length - 1);
  return prefix.slice(0, -1) + String.fromCharCode(lastCode + 1);
}

function escapeSql(val: string): string {
  return `'${val.replace(/'/g, "''")}'`;
}

function percentiles(samplesMs: number[]): PercentileStats {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const pick = (p: number) => {
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return Number(sorted[idx].toFixed(3));
  };
  return {
    count: sorted.length,
    minMs: Number((sorted[0] ?? 0).toFixed(3)),
    p50Ms: pick(50),
    p95Ms: pick(95),
    p99Ms: pick(99),
    maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(3)),
  };
}

function measureSync(iterations: number, fn: (iter: number) => void): PercentileStats {
  const times: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    fn(i);
    times.push(performance.now() - t0);
  }
  return percentiles(times);
}

async function measureAsync(iterations: number, fn: (iter: number) => Promise<void>): Promise<PercentileStats> {
  const times: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    await fn(i);
    times.push(performance.now() - t0);
  }
  return percentiles(times);
}

async function explain(prisma: PrismaClient, sql: string): Promise<string[]> {
  const rows = await prisma.$queryRawUnsafe<Array<{ detail: string }>>(`EXPLAIN QUERY PLAN ${sql}`);
  return rows.map((r) => r.detail);
}

async function seedStaticCatalog(prisma: PrismaClient): Promise<{ doctorIds: string[]; testIds: string[] }> {
  const doctorIds: string[] = [];
  for (let i = 0; i < 10; i++) {
    const id = `doc-${i + 1}`;
    doctorIds.push(id);
    await prisma.$executeRawUnsafe(
      `INSERT INTO "ReferringDoctor" ("id","name","phone","commissionPercent","isActive","createdAt") VALUES (${escapeSql(id)}, ${escapeSql(`د. طبيب ${i + 1}`)}, ${escapeSql(`077000000${i}`)}, 10, 1, ${Date.now()})`
    );
  }

  const testIds: string[] = [];
  for (let i = 0; i < 20; i++) {
    const id = `t-bench-${i + 1}`;
    testIds.push(id);
    await prisma.$executeRawUnsafe(
      `INSERT INTO "TestCatalog" ("id","code","name","category","price","costEstimate","active") VALUES (${escapeSql(id)}, ${escapeSql(`CODE${i + 1}`)}, ${escapeSql(`Bench Test ${i + 1}`)}, 'Chemistry', ${(i + 1) * 5000}, ${(i + 1) * 1500}, 1)`
    );
  }
  return { doctorIds, testIds };
}

async function seedUpToPatients(
  prisma: PrismaClient,
  fromPatientIdx: number,
  toPatientIdx: number,
  doctorIds: string[],
  testIds: string[],
  baseEpochMs: number
): Promise<void> {
  // Use fast batching during seed only, then restore safe WAL settings afterward.
  await prisma.$queryRawUnsafe('PRAGMA synchronous = OFF;');
  await prisma.$queryRawUnsafe('PRAGMA temp_store = MEMORY;');
  await prisma.$queryRawUnsafe('PRAGMA cache_size = -128000;');

  const BATCH_PATIENTS = 400; // keeps each statement small & transaction crisp (~1-2s per batch)
  const dayMs = 86_400_000;
  const spanDays = 730; // 2 years of clinic data

  for (let pStart = fromPatientIdx; pStart < toPatientIdx; pStart += BATCH_PATIENTS) {
    const pEnd = Math.min(toPatientIdx, pStart + BATCH_PATIENTS);
    const patientValues: string[] = [];
    const sampleValues: string[] = [];
    const testValues: string[] = [];
    const txValues: string[] = [];

    for (let i = pStart; i < pEnd; i++) {
      const f = FIRST_NAMES[i % FIRST_NAMES.length];
      const m = MIDDLE_NAMES[(i >> 4) % MIDDLE_NAMES.length];
      const l = LAST_NAMES[(i >> 8) % LAST_NAMES.length];
      const fullName = `${f} ${m} ${l} ${i}`;
      const normName = normalizeArabic(fullName);
      const phone = i % 10 === 0 ? `0770123${String(i).padStart(4, '0').slice(-4)}` : `078${String(10000000 + i).slice(0, 8)}`;
      const docId = doctorIds[i % doctorIds.length];
      const createdAt = baseEpochMs - (i % spanDays) * dayMs - (i % 43200) * 1000;
      const pId = `p-${i}`;

      patientValues.push(
        `(${escapeSql(pId)}, ${escapeSql(fullName)}, ${escapeSql(normName)}, ${escapeSql(phone)}, ${escapeSql(phone)}, ${20 + (i % 60)}, ${escapeSql(i % 2 === 0 ? 'ذكر' : 'أنثى')}, ${escapeSql(docId)}, 0, ${createdAt})`
      );

      // 2.5 samples/patient deterministic: even patients get 3, odd get 2 -> exact 2.5x ratio
      const numSamples = i % 2 === 0 ? 3 : 2;
      for (let sOff = 0; sOff < numSamples; sOff++) {
        const sGlobalIdx = Math.floor(i / 2) * 5 + (i % 2 === 0 ? sOff : 3 + sOff);
        const sId = `s-${sGlobalIdx}`;
        const sNum = 100_000 + sGlobalIdx;
        const sCreatedAt = createdAt + sOff * 7 * dayMs;
        const status = sOff === 0 ? 'COMPLETED' : i % 20 === 0 ? 'RECEIVED' : 'COMPLETED';
        const priceTotal = 25000 + (sGlobalIdx % 5) * 5000;
        const paidAmount = i % 15 === 0 ? priceTotal - 5000 : priceTotal;
        const remaining = priceTotal - paidAmount;

        sampleValues.push(
          `(${escapeSql(sId)}, ${sNum}, ${escapeSql(pId)}, ${escapeSql(docId)}, ${escapeSql(status)}, ${sGlobalIdx % 25 === 0 ? 1 : 0}, ${priceTotal}, 0, 0, ${paidAmount}, ${remaining}, 'نقداً', 'single_operator', ${sCreatedAt}, 0, ${sCreatedAt})`
        );

        // 3 SampleTests per Sample -> exact 3x ratio (1.5M tests at 200K patients)
        for (let tOff = 0; tOff < 3; tOff++) {
          const stId = `st-${sGlobalIdx}-${tOff}`;
          const tId = testIds[(sGlobalIdx + tOff) % testIds.length];
          const val = (70 + ((sGlobalIdx + tOff) % 120)).toFixed(1);
          testValues.push(
            `(${escapeSql(stId)}, ${escapeSql(sId)}, ${escapeSql(tId)}, ${escapeSql(val)}, 10000, 3000, ${(sGlobalIdx + tOff) % 10 === 0 ? 1 : 0}, 0, ${sCreatedAt})`
          );
        }

        // 1.2x FinancialTransactions per Sample -> exact 600K txns at 200K patients (6 per 5 samples)
        const numTx = sGlobalIdx % 5 === 0 ? 2 : 1;
        for (let fOff = 0; fOff < numTx; fOff++) {
          const txSeq = Math.floor(sGlobalIdx / 5) * 6 + (sGlobalIdx % 5) + (sGlobalIdx % 5 > 0 ? 1 : 0) + fOff;
          const txId = `ft-${txSeq}`;
          const txType = fOff === 1 && sGlobalIdx % 10 === 0 ? 'EXPENSE' : 'PAYMENT';
          const amount = fOff === 0 ? paidAmount : 5000;
          const method = sGlobalIdx % 4 === 0 ? 'زين كاش' : 'نقداً';
          txValues.push(
            `(${escapeSql(txId)}, ${1_000_000 + txSeq}, ${escapeSql(txType)}, ${amount}, ${escapeSql(method)}, ${escapeSql(pId)}, ${escapeSql(sId)}, ${escapeSql(docId)}, 'single_operator', ${sCreatedAt})`
          );
        }
      }
    }

    await prisma.$executeRawUnsafe('BEGIN IMMEDIATE;');
    try {
      await prisma.$executeRawUnsafe(
        `INSERT INTO "Patient" ("id","name","normalizedName","phone","normalizedPhone","age","gender","referringDoctorId","isDeleted","createdAt") VALUES ${patientValues.join(',')}`
      );
      await prisma.$executeRawUnsafe(
        `INSERT INTO "Sample" ("id","sampleNumber","patientId","doctorId","status","isUrgent","priceTotal","discount","discountPercent","paidAmount","remainingAmount","paymentMethod","createdById","collectionTime","isDeleted","createdAt") VALUES ${sampleValues.join(',')}`
      );
      await prisma.$executeRawUnsafe(
        `INSERT INTO "SampleTest" ("id","sampleId","testId","resultValue","priceAtTime","costAtTime","isAbnormal","isCritical","createdAt") VALUES ${testValues.join(',')}`
      );
      await prisma.$executeRawUnsafe(
        `INSERT INTO "FinancialTransaction" ("id","voucherNumber","type","amount","paymentMethod","patientId","sampleId","doctorId","createdById","createdAt") VALUES ${txValues.join(',')}`
      );
      await prisma.$executeRawUnsafe('COMMIT;');
    } catch (e) {
      await prisma.$executeRawUnsafe('ROLLBACK;').catch(() => {});
      throw e;
    }
  }
}

async function setupBenchOptimizations(prisma: PrismaClient): Promise<void> {
  // Add shadow columns matching proposed Phase 2 indexes & triggers in isolated temp DB
  await prisma.$executeRawUnsafe(`ALTER TABLE "Patient" ADD COLUMN "normalizedName" TEXT;`).catch(() => {});
  await prisma.$executeRawUnsafe(`ALTER TABLE "Patient" ADD COLUMN "normalizedPhone" TEXT;`).catch(() => {});

  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "Patient_isDeleted_normalizedName_idx" ON "Patient"("isDeleted", "normalizedName");`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "Patient_isDeleted_normalizedPhone_idx" ON "Patient"("isDeleted", "normalizedPhone");`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "Sample_isDeleted_createdAt_id_idx" ON "Sample"("isDeleted", "createdAt" DESC, "id" DESC);`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FinancialTransaction_type_createdAt_amount_paymentMethod_idx" ON "FinancialTransaction"("type", "createdAt", "amount", "paymentMethod");`
  );
  await prisma.$executeRawUnsafe(
    `CREATE TABLE IF NOT EXISTS "DailyFinancialSummary" (
      "day" TEXT NOT NULL PRIMARY KEY,
      "revenue" REAL NOT NULL DEFAULT 0,
      "expenses" REAL NOT NULL DEFAULT 0,
      "refunds" REAL NOT NULL DEFAULT 0,
      "cashTotal" REAL NOT NULL DEFAULT 0,
      "electronicTotal" REAL NOT NULL DEFAULT 0,
      "sampleCount" INTEGER NOT NULL DEFAULT 0
    );`
  );
  await prisma.$executeRawUnsafe(
    `CREATE VIRTUAL TABLE IF NOT EXISTS "patient_fts" USING fts5(
      "name",
      "normalizedName",
      "phone",
      content='Patient',
      content_rowid='rowid',
      tokenize='trigram'
    );`
  );
  await prisma.$executeRawUnsafe(`
    CREATE TRIGGER IF NOT EXISTS patient_fts_ai AFTER INSERT ON "Patient" BEGIN
      INSERT INTO "patient_fts"(rowid, name, normalizedName, phone)
      VALUES (new.rowid, new.name, new.normalizedName, new.phone);
    END;
  `);
}

async function rebuildFtsAndRollup(prisma: PrismaClient): Promise<{ ftsRebuildMs: number; rollupBuildMs: number }> {
  const t0 = performance.now();
  await prisma.$executeRawUnsafe(`INSERT INTO "patient_fts"("patient_fts") VALUES('rebuild');`);
  const ftsRebuildMs = Number((performance.now() - t0).toFixed(2));

  const t1 = performance.now();
  await prisma.$executeRawUnsafe(`DELETE FROM "DailyFinancialSummary";`);
  await prisma.$executeRawUnsafe(`
    INSERT INTO "DailyFinancialSummary" ("day","revenue","expenses","refunds","cashTotal","electronicTotal","sampleCount")
    SELECT
      strftime('%Y-%m-%d', createdAt / 1000, 'unixepoch') as day,
      SUM(CASE WHEN type = 'PAYMENT' THEN amount ELSE 0 END) as revenue,
      SUM(CASE WHEN type = 'EXPENSE' THEN amount ELSE 0 END) as expenses,
      SUM(CASE WHEN type = 'REFUND' THEN amount ELSE 0 END) as refunds,
      SUM(CASE WHEN type = 'PAYMENT' AND paymentMethod = 'نقداً' THEN amount ELSE 0 END) as cashTotal,
      SUM(CASE WHEN type = 'PAYMENT' AND paymentMethod != 'نقداً' THEN amount ELSE 0 END) as electronicTotal,
      COUNT(DISTINCT sampleId) as sampleCount
    FROM "FinancialTransaction"
    GROUP BY day;
  `);
  const rollupBuildMs = Number((performance.now() - t1).toFixed(2));
  return { ftsRebuildMs, rollupBuildMs };
}

async function runLegacyJsonBenchmark(scalePatients: number, tmpRoot: string): Promise<LegacyJsonCheckpoint> {
  const samplesCount = Math.floor((scalePatients * 5) / 2);
  const testsCount = samplesCount * 3;
  const txCount = Math.floor((samplesCount * 6) / 5);

  const jsonDir = path.join(tmpRoot, `json_${scalePatients}`);
  fs.mkdirSync(jsonDir, { recursive: true });
  const snapshotPath = path.join(jsonDir, 'lab_store.json');
  const journalPath = path.join(jsonDir, 'lab_store.journal.ndjson');

  try {
    const patients: any[] = [];
    const samples: any[] = [];
    const financialTransactions: any[] = [];

    for (let i = 0; i < scalePatients; i++) {
      const f = FIRST_NAMES[i % FIRST_NAMES.length];
      const m = MIDDLE_NAMES[(i >> 4) % MIDDLE_NAMES.length];
      const l = LAST_NAMES[(i >> 8) % LAST_NAMES.length];
      patients.push({
        id: `p-${i}`,
        name: `${f} ${m} ${l} ${i}`,
        phone: `0770123${String(i).padStart(4, '0').slice(-4)}`,
        age: 30 + (i % 50),
        gender: i % 2 === 0 ? 'ذكر' : 'أنثى',
        referringDoctorId: `doc-${(i % 10) + 1}`,
        isDeleted: false,
        createdAt: new Date(Date.now() - i * 60_000).toISOString(),
      });
    }

    for (let s = 0; s < samplesCount; s++) {
      samples.push({
        id: `s-${s}`,
        sampleNumber: 100_000 + s,
        patientId: `p-${Math.floor((s * 2) / 5)}`,
        doctorId: `doc-${(s % 10) + 1}`,
        status: 'COMPLETED',
        isUrgent: false,
        priceTotal: 30000,
        paidAmount: 30000,
        remainingAmount: 0,
        paymentMethod: 'نقداً',
        createdAt: new Date(Date.now() - s * 30_000).toISOString(),
        updatedAt: new Date(Date.now() - s * 30_000).toISOString(),
        tests: [
          { id: `st-${s}-0`, testId: 't-bench-1', resultValue: '98.5', priceAtTime: 10000 },
          { id: `st-${s}-1`, testId: 't-bench-2', resultValue: '13.2', priceAtTime: 10000 },
          { id: `st-${s}-2`, testId: 't-bench-3', resultValue: '4.8', priceAtTime: 10000 },
        ],
      });
    }

    for (let tx = 0; tx < txCount; tx++) {
      financialTransactions.push({
        id: `ft-${tx}`,
        voucherNumber: 1_000_000 + tx,
        type: 'PAYMENT',
        amount: 25000,
        paymentMethod: 'نقداً',
        sampleId: `s-${Math.min(samplesCount - 1, tx)}`,
        createdAt: new Date(Date.now() - tx * 20_000).toISOString(),
      });
    }

    const store: any = {
      patients,
      samples,
      financialTransactions,
      testCatalog: Array.from({ length: 320 }, (_, i) => ({ id: `t-${i}`, name: `Test ${i}`, price: 10000 })),
      settings: { labName: 'Bench Lab' },
    };

    const tBase = performance.now();
    let baseline = createBaseline(store);
    const createBaselineMs = Number((performance.now() - tBase).toFixed(2));

    // Mutate 1 sample (realistic save path)
    store.samples[0] = {
      ...store.samples[0],
      updatedAt: new Date().toISOString(),
      tests: [{ id: 'st-0-0', testId: 't-bench-1', resultValue: '105.0', priceAtTime: 10000 }],
    };

    const tDiff = performance.now();
    const diff = diffStore(store, baseline);
    baseline = diff.baseline;
    const diffStoreMs = Number((performance.now() - tDiff).toFixed(2));

    const journal = new StoreJournal(journalPath);
    const tAppend = performance.now();
    journal.append(diff.entries);
    journal.close();
    const journalAppendMs = Number((performance.now() - tAppend).toFixed(2));

    // Compaction / full JSON snapshot write + atomic rename
    const tCompact = performance.now();
    const payload = JSON.stringify(store);
    const tmpSnap = snapshotPath + '.tmp';
    fs.writeFileSync(tmpSnap, payload, 'utf8');
    fs.renameSync(tmpSnap, snapshotPath);
    const compactStringifyAndRenameMs = Number((performance.now() - tCompact).toFixed(2));

    const snapStat = fs.statSync(snapshotPath);
    const mem = process.memoryUsage();

    const tCold = performance.now();
    const loaded = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
    createBaseline(loaded);
    const coldLoadParseMs = Number((performance.now() - tCold).toFixed(2));

    return {
      patients: scalePatients,
      samples: samplesCount,
      sampleTests: testsCount,
      financialTransactions: txCount,
      status: 'OK',
      createBaselineMs,
      diffStoreMs,
      journalAppendMs,
      compactStringifyAndRenameMs,
      coldLoadParseMs,
      snapshotSizeMb: Number((snapStat.size / (1024 * 1024)).toFixed(2)),
      heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(2)),
      rssMb: Number((mem.rss / (1024 * 1024)).toFixed(2)),
      avgBytesPerPatientBundle: Math.round(snapStat.size / scalePatients),
    };
  } catch (err: any) {
    return {
      patients: scalePatients,
      samples: samplesCount,
      sampleTests: testsCount,
      financialTransactions: txCount,
      status: 'FAILED',
      error: err?.message || String(err),
    };
  } finally {
    fs.rmSync(jsonDir, { recursive: true, force: true });
    if (global.gc) global.gc();
  }
}

async function benchmarkCheckpoint(
  prisma: PrismaClient,
  dbFile: string,
  patientCount: number,
  doctorIds: string[],
  testIds: string[],
  baseEpochMs: number,
  nextWriteSeqRef: { p: number; s: number; tx: number }
): Promise<ScaleCheckpointResult> {
  const explainPlans: Record<string, string[]> = {};
  const rangeStartMs = baseEpochMs - 30 * 86_400_000;
  const rangeEndMs = baseEpochMs;

  // Baseline queries BEFORE looking only at optimized paths
  const searchBaselineNameLike = await measureAsync(40, async () => {
    await prisma.$queryRawUnsafe(
      `SELECT id, name, phone FROM "Patient" WHERE isDeleted = 0 AND name LIKE 'محمد%' LIMIT 20`
    );
  });
  explainPlans.baselineNameLike = await explain(
    prisma,
    `SELECT id, name, phone FROM "Patient" WHERE isDeleted = 0 AND name LIKE 'محمد%' LIMIT 20`
  );

  const searchBaselinePhoneLike = await measureAsync(40, async () => {
    await prisma.$queryRawUnsafe(
      `SELECT id, name, phone FROM "Patient" WHERE isDeleted = 0 AND phone LIKE '0770123%' LIMIT 20`
    );
  });
  explainPlans.baselinePhoneLike = await explain(
    prisma,
    `SELECT id, name, phone FROM "Patient" WHERE isDeleted = 0 AND phone LIKE '0770123%' LIMIT 20`
  );

  const searchBaselineContains = await measureAsync(25, async () => {
    await prisma.$queryRawUnsafe(
      `SELECT id, name, phone FROM "Patient" WHERE isDeleted = 0 AND name LIKE '%حسين%' LIMIT 20`
    );
  });
  explainPlans.baselineContains = await explain(
    prisma,
    `SELECT id, name, phone FROM "Patient" WHERE isDeleted = 0 AND name LIKE '%حسين%' LIMIT 20`
  );

  // Optimized lexical range prefix search (>= AND <)
  const pNameLo = 'محم';
  const pNameHi = nextLexPrefix(pNameLo);
  const searchOptPrefixRangeName = await measureAsync(50, async () => {
    await prisma.$queryRawUnsafe(
      `SELECT id, name, phone FROM "Patient" WHERE isDeleted = 0 AND normalizedName >= ? AND normalizedName < ? LIMIT 20`,
      pNameLo,
      pNameHi
    );
  });
  explainPlans.optPrefixRangeName = await explain(
    prisma,
    `SELECT id, name, phone FROM "Patient" WHERE isDeleted = 0 AND normalizedName >= 'محم' AND normalizedName < 'محن' LIMIT 20`
  );

  const pPhoneLo = '0770123';
  const pPhoneHi = nextLexPrefix(pPhoneLo);
  const searchOptPrefixRangePhone = await measureAsync(50, async () => {
    await prisma.$queryRawUnsafe(
      `SELECT id, name, phone FROM "Patient" WHERE isDeleted = 0 AND normalizedPhone >= ? AND normalizedPhone < ? LIMIT 20`,
      pPhoneLo,
      pPhoneHi
    );
  });
  explainPlans.optPrefixRangePhone = await explain(
    prisma,
    `SELECT id, name, phone FROM "Patient" WHERE isDeleted = 0 AND normalizedPhone >= '0770123' AND normalizedPhone < '0770124' LIMIT 20`
  );

  // Short <3-char Arabic search ("عل"): FTS5 trigram vs lexical range + prefix fallback
  const fts2Char = await prisma.$queryRawUnsafe<Array<{ cnt: number }>>(
    `SELECT COUNT(*) as cnt FROM "patient_fts" WHERE "patient_fts" MATCH '"عل"'`
  );
  const shortLo = normalizeArabic('عل');
  const shortHi = nextLexPrefix(shortLo);
  const fallback2Char = await prisma.$queryRawUnsafe<Array<{ cnt: number }>>(
    `SELECT COUNT(*) as cnt FROM (SELECT id FROM "Patient" WHERE isDeleted = 0 AND normalizedName >= ? AND normalizedName < ? LIMIT 20)`,
    shortLo,
    shortHi
  );
  const searchOptShort2CharArabic = await measureAsync(50, async () => {
    await prisma.$queryRawUnsafe(
      `SELECT id, name, phone FROM "Patient" WHERE isDeleted = 0 AND normalizedName >= ? AND normalizedName < ? LIMIT 20`,
      shortLo,
      shortHi
    );
  });

  // >=3-char FTS5 trigram substring query
  const searchOptFts3CharSubstring = await measureAsync(50, async () => {
    await prisma.$queryRawUnsafe(
      `SELECT p.id, p.name, p.phone
       FROM "patient_fts" f
       JOIN "Patient" p ON p.rowid = f.rowid
       WHERE f."patient_fts" MATCH '"حسين"' AND p.isDeleted = 0
       LIMIT 20`
    );
  });
  explainPlans.optFts3CharSubstring = await explain(
    prisma,
    `SELECT p.id, p.name, p.phone FROM "patient_fts" f JOIN "Patient" p ON p.rowid = f.rowid WHERE f."patient_fts" MATCH '"حسين"' AND p.isDeleted = 0 LIMIT 20`
  );

  // Dashboard 30-day revenue metrics
  // Keep JS scan capped at 1 iter for 200K if huge, actually measure 3 iterations to capture true latency without minutes of wait
  const dashboardJsScan = await measureAsync(patientCount >= 100_000 ? 3 : 5, async () => {
    const rows = await prisma.$queryRawUnsafe<Array<{ type: string; amount: number; paymentMethod: string }>>(
      `SELECT type, amount, paymentMethod FROM "FinancialTransaction"`
    );
    let rev = 0;
    let exp = 0;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].type === 'PAYMENT') rev += rows[i].amount;
      else if (rows[i].type === 'EXPENSE') exp += rows[i].amount;
    }
    if (rev < 0 && exp < 0) throw new Error('unreachable');
  });

  const dashboardSqlExistingIdx = await measureAsync(30, async () => {
    await prisma.$queryRawUnsafe(
      `SELECT paymentMethod, SUM(amount) as total, COUNT(*) as cnt
       FROM "FinancialTransaction"
       WHERE type = 'PAYMENT' AND createdAt >= ? AND createdAt <= ?
       GROUP BY paymentMethod`,
      rangeStartMs,
      rangeEndMs
    );
  });
  explainPlans.sqlExistingFinancialIdx = await explain(
    prisma,
    `SELECT paymentMethod, SUM(amount) as total, COUNT(*) as cnt FROM "FinancialTransaction" WHERE type = 'PAYMENT' AND createdAt >= ${rangeStartMs} AND createdAt <= ${rangeEndMs} GROUP BY paymentMethod`
  );

  const dashboardSqlCoveringIdx = await measureAsync(30, async () => {
    await prisma.$queryRawUnsafe(
      `SELECT paymentMethod, SUM(amount) as total
       FROM "FinancialTransaction" INDEXED BY "FinancialTransaction_type_createdAt_amount_paymentMethod_idx"
       WHERE type = 'PAYMENT' AND createdAt >= ? AND createdAt <= ?
       GROUP BY paymentMethod`,
      rangeStartMs,
      rangeEndMs
    );
  });
  explainPlans.sqlCoveringFinancialIdx = await explain(
    prisma,
    `SELECT paymentMethod, SUM(amount) as total FROM "FinancialTransaction" INDEXED BY "FinancialTransaction_type_createdAt_amount_paymentMethod_idx" WHERE type = 'PAYMENT' AND createdAt >= ${rangeStartMs} AND createdAt <= ${rangeEndMs} GROUP BY paymentMethod`
  );

  const dashboardDailyRollup = await measureAsync(50, async () => {
    await prisma.$queryRawUnsafe(
      `SELECT SUM(revenue) as rev, SUM(expenses) as exp, SUM(cashTotal) as cash, SUM(electronicTotal) as elec, SUM(sampleCount) as samples
       FROM "DailyFinancialSummary"
       WHERE day >= '2026-10-13' AND day <= '2026-11-12'`
    );
  });
  explainPlans.dailyRollupSummary = await explain(
    prisma,
    `SELECT SUM(revenue) as rev, SUM(expenses) as exp FROM "DailyFinancialSummary" WHERE day >= '2026-10-13' AND day <= '2026-11-12'`
  );

  // Sample Queue keyset page
  const queueKeysetPage = await measureAsync(50, async () => {
    await prisma.$queryRawUnsafe(
      `SELECT s.id, s.sampleNumber, s.status, s.isUrgent, s.createdAt, p.name as patientName
       FROM "Sample" s
       JOIN "Patient" p ON p.id = s.patientId
       WHERE s.isDeleted = 0
       ORDER BY s.createdAt DESC, s.id DESC
       LIMIT 50`
    );
  });
  explainPlans.queueKeysetPage = await explain(
    prisma,
    `SELECT s.id, s.sampleNumber FROM "Sample" s JOIN "Patient" p ON p.id = s.patientId WHERE s.isDeleted = 0 ORDER BY s.createdAt DESC, s.id DESC LIMIT 50`
  );

  // Delta check single patient
  const targetPatientId = `p-${Math.floor(patientCount / 2)}`;
  const deltaCheckSinglePatient = await measureAsync(50, async () => {
    await prisma.$queryRawUnsafe(
      `SELECT s.id, s.sampleNumber, s.createdAt, st.testId, st.resultValue
       FROM "Sample" s
       JOIN "SampleTest" st ON st.sampleId = s.id
       WHERE s.patientId = ? AND s.isDeleted = 0
       ORDER BY s.createdAt DESC
       LIMIT 15`,
      targetPatientId
    );
  });
  explainPlans.deltaCheckSinglePatient = await explain(
    prisma,
    `SELECT s.id, s.sampleNumber, s.createdAt, st.testId, st.resultValue FROM "Sample" s JOIN "SampleTest" st ON st.sampleId = s.id WHERE s.patientId = 'p-1' AND s.isDeleted = 0 ORDER BY s.createdAt DESC LIMIT 15`
  );

  // Write latency tests: synchronous = NORMAL vs synchronous = FULL
  const runWriteTx = async () => {
    const seq = ++nextWriteSeqRef.s;
    const txSeq = ++nextWriteSeqRef.tx;
    const pId = `p-${seq % patientCount}`;
    const sId = `s-w-${seq}`;
    const now = Date.now();
    await prisma.$executeRawUnsafe('BEGIN IMMEDIATE;');
    try {
      await prisma.$executeRawUnsafe(
        `INSERT INTO "Sample" ("id","sampleNumber","patientId","doctorId","status","isUrgent","priceTotal","discount","discountPercent","paidAmount","remainingAmount","paymentMethod","createdById","collectionTime","isDeleted","createdAt") VALUES (${escapeSql(sId)}, ${9_000_000 + seq}, ${escapeSql(pId)}, ${escapeSql(doctorIds[0])}, 'RECEIVED', 0, 30000, 0, 0, 30000, 0, 'نقداً', 'single_operator', ${now}, 0, ${now})`
      );
      await prisma.$executeRawUnsafe(
        `INSERT INTO "SampleTest" ("id","sampleId","testId","resultValue","priceAtTime","costAtTime","isAbnormal","isCritical","createdAt") VALUES (${escapeSql(`st-w-${seq}-0`)}, ${escapeSql(sId)}, ${escapeSql(testIds[0])}, '95', 10000, 3000, 0, 0, ${now}), (${escapeSql(`st-w-${seq}-1`)}, ${escapeSql(sId)}, ${escapeSql(testIds[1])}, '14', 10000, 3000, 0, 0, ${now}), (${escapeSql(`st-w-${seq}-2`)}, ${escapeSql(sId)}, ${escapeSql(testIds[2])}, '4.5', 10000, 3000, 0, 0, ${now})`
      );
      await prisma.$executeRawUnsafe(
        `INSERT INTO "FinancialTransaction" ("id","voucherNumber","type","amount","paymentMethod","patientId","sampleId","doctorId","createdById","createdAt") VALUES (${escapeSql(`ft-w-${txSeq}`)}, ${9_000_000 + txSeq}, 'PAYMENT', 30000, 'نقداً', ${escapeSql(pId)}, ${escapeSql(sId)}, ${escapeSql(doctorIds[0])}, 'single_operator', ${now})`
      );
      await prisma.$executeRawUnsafe('COMMIT;');
    } catch (e) {
      await prisma.$executeRawUnsafe('ROLLBACK;').catch(() => {});
      throw e;
    }
  };

  await prisma.$queryRawUnsafe('PRAGMA synchronous = NORMAL;');
  const writeNormal = await measureAsync(50, runWriteTx);

  await prisma.$queryRawUnsafe('PRAGMA synchronous = FULL;');
  const writeFull = await measureAsync(50, runWriteTx);
  await prisma.$queryRawUnsafe('PRAGMA synchronous = NORMAL;');

  // Checkpoint WAL so file size reflects actual pages cleanly
  await prisma.$queryRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE);');
  const dbSizeMb = Number((fs.statSync(dbFile).size / (1024 * 1024)).toFixed(2));

  const counts = await prisma.$queryRawUnsafe<Array<{ p: number; s: number; st: number; ft: number }>>(`
    SELECT
      (SELECT COUNT(*) FROM "Patient") as p,
      (SELECT COUNT(*) FROM "Sample") as s,
      (SELECT COUNT(*) FROM "SampleTest") as st,
      (SELECT COUNT(*) FROM "FinancialTransaction") as ft
  `);

  const result: ScaleCheckpointResult = {
    patients: Number(counts[0].p),
    samples: Number(counts[0].s),
    sampleTests: Number(counts[0].st),
    financialTransactions: Number(counts[0].ft),
    dbSizeMb,
    writeNormal,
    writeFull,
    searchBaselineNameLike,
    searchBaselinePhoneLike,
    searchBaselineContains,
    searchOptPrefixRangeName,
    searchOptPrefixRangePhone,
    searchOptShort2CharArabic,
    searchOptFts3CharSubstring,
    fts2CharCountCheck: {
      ftsTrigramMatches: Number(fts2Char[0]?.cnt ?? 0),
      fallbackMatches: Number(fallback2Char[0]?.cnt ?? 0),
    },
    dashboardJsScan,
    dashboardSqlExistingIdx,
    dashboardSqlCoveringIdx,
    dashboardDailyRollup,
    queueKeysetPage,
    deltaCheckSinglePatient,
    explainPlans,
  };

  if (patientCount >= 200_000) {
    const vacFile = path.join(path.dirname(dbFile), 'backup_vacuum.db');
    const tVac = performance.now();
    await prisma.$executeRawUnsafe(`VACUUM INTO ${escapeSql(vacFile)};`);
    result.vacuumIntoMs = Number((performance.now() - tVac).toFixed(2));
    result.vacuumSizeMb = Number((fs.statSync(vacFile).size / (1024 * 1024)).toFixed(2));

    const vacUrl = `file:${vacFile.replace(/\\/g, '/')}`;
    const vacClient = new PrismaClient({ datasources: { db: { url: vacUrl } } });
    const tQc = performance.now();
    const qcRows = await vacClient.$queryRawUnsafe<Array<Record<string, string>>>('PRAGMA quick_check;');
    result.quickCheckMs = Number((performance.now() - tQc).toFixed(2));
    result.quickCheckOk = String(Object.values(qcRows[0] || {})[0] || '').toLowerCase() === 'ok';
    await vacClient.$disconnect();
    fs.rmSync(vacFile, { force: true });
  }

  return result;
}

function renderMarkdown(
  env: Record<string, any>,
  legacyResults: LegacyJsonCheckpoint[],
  sqliteResults: ScaleCheckpointResult[],
  indexBuildInfo: { ftsRebuildMs: number; rollupBuildMs: number }
): string {
  const lines: string[] = [];
  lines.push('# Phase 0 Baseline & Target Benchmark Report');
  lines.push('');
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push('');
  lines.push('## 1. Environment & V8 Limits');
  lines.push('');
  lines.push(`- OS / Arch: \`${env.platform} / ${env.arch}\``);
  lines.push(`- CPU: \`${env.cpuModel}\` (${env.cpuCount} logical cores)`);
  lines.push(`- Total System RAM: \`${env.totalRamGb} GB\``);
  lines.push(`- Node Version: \`${env.nodeVersion}\` | SQLite Version: \`${env.sqliteVersion}\``);
  lines.push(`- V8 Heap Size Limit (this 64-bit process): \`${env.heapLimitMb} MB\``);
  lines.push(`- 32-bit (` + '`ia32`' + `) Desktop Note: Node 18.20.7 Win7 limit is \`768 MB\` heap (\`NODE_OPTIONS=--max-old-space-size=768\`).`);
  lines.push('');
  lines.push('## 2. Track A — Legacy JSON + `StoreJournal` Behavior (Measured)');
  lines.push('');
  lines.push('| Patients | Samples | Txns | Snapshot Size (MB) | Bytes / Patient Bundle | Heap Used (MB) | RSS (MB) | `createBaseline` (ms) | `diffStore` / Write (ms) | `StoreJournal.append` (ms) | Full Compaction (`JSON.stringify` + `rename`) (ms) | Cold Load (`JSON.parse` + baseline) (ms) | Status |');
  lines.push('|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|');
  for (const r of legacyResults) {
    if (r.status === 'OK') {
      lines.push(
        `| ${r.patients.toLocaleString()} | ${r.samples.toLocaleString()} | ${r.financialTransactions.toLocaleString()} | ${r.snapshotSizeMb} | ${r.avgBytesPerPatientBundle} | ${r.heapUsedMb} | ${r.rssMb} | ${r.createBaselineMs} | ${r.diffStoreMs} | ${r.journalAppendMs} | ${r.compactStringifyAndRenameMs} | ${r.coldLoadParseMs} | OK |`
      );
    } else {
      lines.push(
        `| ${r.patients.toLocaleString()} | ${r.samples.toLocaleString()} | ${r.financialTransactions.toLocaleString()} | - | - | - | - | - | - | - | - | - | FAILED: ${r.error} |`
      );
    }
  }
  lines.push('');
  lines.push('## 3. Track B — SQLite 3.41.2 (`WAL`, `busy_timeout=15000`, `mmap_size=268435456`, `cache_size=-64000`)');
  lines.push('');
  lines.push('### 3.1 Write Durability (`synchronous = NORMAL` vs `FULL`) & DB Size');
  lines.push('');
  lines.push('| Patients | Samples | Tests | Txns | DB Size (MB) | Write `NORMAL` p50 / p95 / p99 (ms) | Write `FULL` p50 / p95 / p99 (ms) |');
  lines.push('|---:|---:|---:|---:|---:|---|---|');
  for (const r of sqliteResults) {
    lines.push(
      `| ${r.patients.toLocaleString()} | ${r.samples.toLocaleString()} | ${r.sampleTests.toLocaleString()} | ${r.financialTransactions.toLocaleString()} | ${r.dbSizeMb} | ${r.writeNormal.p50Ms} / ${r.writeNormal.p95Ms} / ${r.writeNormal.p99Ms} | ${r.writeFull.p50Ms} / ${r.writeFull.p95Ms} / ${r.writeFull.p99Ms} |`
    );
  }
  lines.push('');
  lines.push('### 3.2 Search Latency (`p50 / p95`, ms) — Baseline `LIKE` vs Optimized Range & FTS5 Trigram');
  lines.push('');
  lines.push('| Patients | Baseline `name LIKE \'x%\'` | Baseline `phone LIKE \'x%\'` | Baseline `name LIKE \'%x%\'` | Opt Name Range (`>=`/`<`) | Opt Phone Range (`>=`/`<`) | Opt `<3`-char `"عل"` Range | Opt `>=3`-char FTS5 `"حسين"` |');
  lines.push('|---:|---|---|---|---|---|---|---|');
  for (const r of sqliteResults) {
    lines.push(
      `| ${r.patients.toLocaleString()} | ${r.searchBaselineNameLike.p50Ms} / ${r.searchBaselineNameLike.p95Ms} | ${r.searchBaselinePhoneLike.p50Ms} / ${r.searchBaselinePhoneLike.p95Ms} | ${r.searchBaselineContains.p50Ms} / ${r.searchBaselineContains.p95Ms} | ${r.searchOptPrefixRangeName.p50Ms} / ${r.searchOptPrefixRangeName.p95Ms} | ${r.searchOptPrefixRangePhone.p50Ms} / ${r.searchOptPrefixRangePhone.p95Ms} | ${r.searchOptShort2CharArabic.p50Ms} / ${r.searchOptShort2CharArabic.p95Ms} | ${r.searchOptFts3CharSubstring.p50Ms} / ${r.searchOptFts3CharSubstring.p95Ms} |`
    );
  }
  lines.push('');
  const last = sqliteResults[sqliteResults.length - 1];
  lines.push(
    '- Empirical 2-char Arabic `"عل"` FTS5 trigram vs fallback check at `' +
      last.patients.toLocaleString() +
      '` patients: FTS5 trigram matches = `' +
      last.fts2CharCountCheck.ftsTrigramMatches +
      '`, lexical range fallback matches = `' +
      last.fts2CharCountCheck.fallbackMatches +
      '`.'
  );
  lines.push('');
  lines.push('### 3.3 Financial Aggregation, Queue & Delta Check Latency (`p50 / p95`, ms)');
  lines.push('');
  lines.push('| Patients | JS Full Scan (Simulated ServerStore) | SQL Existing `(type, createdAt)` | SQL Covering `(type, createdAt, amount, paymentMethod)` | `DailyFinancialSummary` Rollup | Queue Keyset Page 1 (50 rows) | Delta Check (1 Patient) |');
  lines.push('|---:|---|---|---|---|---|---|');
  for (const r of sqliteResults) {
    lines.push(
      `| ${r.patients.toLocaleString()} | ${r.dashboardJsScan.p50Ms} / ${r.dashboardJsScan.p95Ms} | ${r.dashboardSqlExistingIdx.p50Ms} / ${r.dashboardSqlExistingIdx.p95Ms} | ${r.dashboardSqlCoveringIdx.p50Ms} / ${r.dashboardSqlCoveringIdx.p95Ms} | ${r.dashboardDailyRollup.p50Ms} / ${r.dashboardDailyRollup.p95Ms} | ${r.queueKeysetPage.p50Ms} / ${r.queueKeysetPage.p95Ms} | ${r.deltaCheckSinglePatient.p50Ms} / ${r.deltaCheckSinglePatient.p95Ms} |`
    );
  }
  lines.push('');
  lines.push('### 3.4 200K Scale Maintenance & Backup');
  lines.push('');
  lines.push(`- \`patient_fts\` rebuild at 200K patients: \`${indexBuildInfo.ftsRebuildMs} ms\``);
  lines.push(`- \`DailyFinancialSummary\` historical backfill (600K txns): \`${indexBuildInfo.rollupBuildMs} ms\``);
  if (last.vacuumIntoMs !== undefined) {
    lines.push(`- \`VACUUM INTO\` atomic backup at 200K patients: \`${last.vacuumIntoMs} ms\` (output size: \`${last.vacuumSizeMb} MB\`)`);
    lines.push(`- \`PRAGMA quick_check;\` on backup DB: \`${last.quickCheckMs} ms\` (ok = \`${last.quickCheckOk}\`)`);
  }
  lines.push('');
  lines.push('### 3.5 `EXPLAIN QUERY PLAN` Verification at 200K Patients');
  lines.push('');
  for (const [k, plan] of Object.entries(last.explainPlans)) {
    lines.push(`- **${k}**: \`${plan.join(' | ')}\``);
  }
  lines.push('');
  return lines.join('\n');
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const skipTrackA = args.has('--track-b-only');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-bench-phase0-'));
  const dbFile = path.join(tmpRoot, 'bench.db');
  const schemaDbUrl = `file:${dbFile.replace(/\\/g, '/')}`;
  const clientDbUrl = `${schemaDbUrl}?connection_limit=1`;
  let prisma: PrismaClient | null = null;

  console.log(`🚀 Phase 0 Benchmark running in isolated temp dir: ${tmpRoot}`);

  try {
    // Track A: Measure legacy StoreJournal / JSON store across scales
    const legacyResults: LegacyJsonCheckpoint[] = [];
    if (!skipTrackA) {
      console.log('\n--- Track A: Legacy JSON + StoreJournal Benchmark ---');
      for (const scale of SCALES) {
        console.log(`  Measuring legacy JSON at ${scale.toLocaleString()} patients...`);
        const res = await runLegacyJsonBenchmark(scale, tmpRoot);
        legacyResults.push(res);
        console.log('   ->', res.status, res.status === 'OK' ? `snap=${res.snapshotSizeMb}MB, compact=${res.compactStringifyAndRenameMs}ms, diff=${res.diffStoreMs}ms, rss=${res.rssMb}MB` : res.error);
      }
    } else {
      console.log('\n--- Track A skipped (--track-b-only) ---');
    }

    // Track B: SQLite 3.41.2 scale benchmark via Prisma
    console.log('\n--- Track B: SQLite 3.41.2 + Prisma Scale Benchmark ---');
    execSync('npx prisma db push --schema=apps/server/prisma/schema.prisma --skip-generate --accept-data-loss', {
      cwd: path.resolve(__dirname, '..'),
      env: { ...process.env, DATABASE_URL: schemaDbUrl },
      stdio: 'pipe',
    });

    prisma = new PrismaClient({ datasources: { db: { url: clientDbUrl } } });
    await prisma.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
    await prisma.$queryRawUnsafe('PRAGMA foreign_keys = ON;');
    await prisma.$queryRawUnsafe('PRAGMA busy_timeout = 15000;');
    await prisma.$queryRawUnsafe('PRAGMA cache_size = -64000;');
    await prisma.$queryRawUnsafe('PRAGMA mmap_size = 268435456;');
    await prisma.$queryRawUnsafe('PRAGMA temp_store = MEMORY;');

    await setupBenchOptimizations(prisma);
    const { doctorIds, testIds } = await seedStaticCatalog(prisma);

    const versionRows = await prisma.$queryRawUnsafe<Array<{ v: string }>>('SELECT sqlite_version() as v');
    const sqliteVersion = versionRows[0]?.v || 'unknown';

    const baseEpochMs = Date.now();
    const sqliteResults: ScaleCheckpointResult[] = [];
    const nextWriteSeqRef = { p: 0, s: 100_000_000, tx: 100_000_000 };
    let seededPatients = 0;
    let indexBuildInfo = { ftsRebuildMs: 0, rollupBuildMs: 0 };

    for (const targetPatients of SCALES) {
      const tSeed = performance.now();
      console.log(`  Seeding ${seededPatients.toLocaleString()} -> ${targetPatients.toLocaleString()} patients...`);
      await seedUpToPatients(prisma, seededPatients, targetPatients, doctorIds, testIds, baseEpochMs);
      seededPatients = targetPatients;
      console.log(`  Seeded to ${targetPatients.toLocaleString()} in ${((performance.now() - tSeed) / 1000).toFixed(1)}s`);

      await prisma.$queryRawUnsafe('PRAGMA synchronous = NORMAL;');
      indexBuildInfo = await rebuildFtsAndRollup(prisma);
      await prisma.$executeRawUnsafe('ANALYZE;');

      const cp = await benchmarkCheckpoint(prisma, dbFile, targetPatients, doctorIds, testIds, baseEpochMs, nextWriteSeqRef);
      sqliteResults.push(cp);
      console.log(
        `  [${targetPatients.toLocaleString()}] write(NORMAL)=${cp.writeNormal.p95Ms}ms p95, write(FULL)=${cp.writeFull.p95Ms}ms p95, ` +
          `nameRange=${cp.searchOptPrefixRangeName.p95Ms}ms p95 (vs LIKE ${cp.searchBaselineNameLike.p95Ms}ms), ` +
          `2char="<2" fallback=${cp.fts2CharCountCheck.fallbackMatches} vs FTS=${cp.fts2CharCountCheck.ftsTrigramMatches}, ` +
          `rollup=${cp.dashboardDailyRollup.p95Ms}ms p95`
      );
    }

    await prisma.$disconnect();
    prisma = null;

    const env = {
      platform: os.platform(),
      arch: process.arch,
      cpuModel: os.cpus()[0]?.model || 'unknown',
      cpuCount: os.cpus().length,
      totalRamGb: (os.totalmem() / 1024 ** 3).toFixed(1),
      nodeVersion: process.version,
      sqliteVersion,
      heapLimitMb: Math.round(v8.getHeapStatistics().heap_size_limit / (1024 * 1024)),
    };

    const md = renderMarkdown(env, legacyResults, sqliteResults, indexBuildInfo);
    const outDoc = path.resolve(__dirname, '../docs/BENCHMARK_BASELINE.md');
    fs.writeFileSync(outDoc, md, 'utf8');
    console.log(`\n✅ Phase 0 Baseline Report saved to ${outDoc}`);
  } catch (err) {
    console.error('❌ Benchmark inner error:', err);
    throw err;
  } finally {
    if (prisma) {
      await prisma.$disconnect().catch(() => {});
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch (cleanupErr: any) {
      console.warn('⚠️ Temp cleanup warning:', cleanupErr?.message || cleanupErr);
    }
  }
}

main().catch((err) => {
  console.error('❌ Benchmark failed:', err);
  process.exit(1);
});
