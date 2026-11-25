/**
 * Stress-test data seeder (isolated databases only).
 *
 * Usage:
 *   SEED_DB=C:\...\lab.db SEED_PATIENTS=100000 npx tsx tests/stress/seed_scale.ts
 *
 * The target DB must already contain the Labryo schema. This script only adds
 * synthetic patients/samples/tests/transactions; it never migrates or drops tables.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { normalizeArabic } from '../../apps/web/src/lib/dbMigration';

const targetPatients = Number(process.env.SEED_PATIENTS || 20000);
const dbPath = process.env.SEED_DB;
if (!dbPath || !fs.existsSync(dbPath)) {
  throw new Error('SEED_DB must point to an existing SQLite database file.');
}
if (!Number.isFinite(targetPatients) || targetPatients <= 0) {
  throw new Error('SEED_PATIENTS must be a positive integer.');
}

const dbUrl = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1`;
const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });

const FIRST_NAMES = [
  'محمد', 'علي', 'حسن', 'حسين', 'أحمد', 'مصطفى', 'كرار', 'زيد', 'يوسف', 'عمر',
  'فاطمة', 'زينب', 'مريم', 'نور', 'هدى', 'رقية', 'سارة', 'آية', 'شهد', 'رنا',
];
const MIDDLE_NAMES = [
  'عبد الله', 'كاظم', 'مهدي', 'جواد', 'صادق', 'عباس', 'سعد', 'خالد', 'طه', 'نبيل',
];
const LAST_NAMES = [
  'الجبوري', 'التميمي', 'العبيدي', 'الزيدي', 'الحسني', 'الموسوي', 'الشمري', 'الربيعي', 'الكناني', 'البياتي',
];

function escapeSql(value: string | number | null): string {
  if (value === null) return 'NULL';
  if (typeof value === 'number') return String(value);
  return `'${value.replace(/'/g, "''")}'`;
}

function pad(n: number, width = 3): string {
  return String(n).padStart(width, '0');
}

async function ensureDoctors(): Promise<{ id: string; name: string }[]> {
  const existing = await prisma.referringDoctor.findMany({
    where: { isActive: true },
    select: { id: true, name: true },
    take: 20,
  });
  if (existing.length >= 5) return existing;

  const wanted = 10;
  const created: { id: string; name: string }[] = [...existing];
  for (let i = existing.length; i < wanted; i++) {
    const id = `stress-doc-${pad(i + 1)}`;
    const name = `د. اختبار ${pad(i + 1)}`;
    await prisma.referringDoctor.upsert({
      where: { id },
      update: {},
      create: { id, name, commissionPercent: i % 3 === 0 ? 5 : 0, isActive: true },
    });
    created.push({ id, name });
  }
  return created;
}

async function run(): Promise<void> {
  const startedAt = Date.now();
  const doctors = await ensureDoctors();
  const tests = await prisma.testCatalog.findMany({
    where: { active: true, price: { gt: 0 } },
    select: { id: true, code: true, name: true, price: true, costEstimate: true, refRangeLow: true, refRangeHigh: true, unit: true },
    take: 40,
    orderBy: { code: 'asc' },
  });
  if (tests.length < 3) throw new Error('Need at least 3 active catalog tests.');

  const existingPatients = await prisma.patient.count();
  const existingSamples = await prisma.sample.count();
  const maxSampleRow = await prisma.$queryRawUnsafe<Array<{ maxNum: number | null }>>(
    'SELECT MAX("sampleNumber") AS maxNum FROM "Sample";'
  );
  const maxSampleNumber = Number(maxSampleRow?.[0]?.maxNum || 0);
  let nextSampleNumber = Math.max(900000, maxSampleNumber + 1);

  const fromIdx = existingPatients;
  const toIdx = Math.max(existingPatients, targetPatients);
  const totalToAdd = toIdx - fromIdx;
  if (totalToAdd <= 0) {
    console.log(`Already at ${existingPatients} patients; nothing to seed.`);
    await prisma.$disconnect();
    return;
  }

  console.log(`Seeding ${totalToAdd.toLocaleString()} patients (${fromIdx.toLocaleString()} -> ${toIdx.toLocaleString()}); samples so far: ${existingSamples}; next sample #: ${nextSampleNumber}`);

  const NOW = Date.now();
  const DAY_MS = 86_400_000;
  const SPAN_DAYS = 730;
  const BATCH = 400;
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  await prisma.$queryRawUnsafe('PRAGMA synchronous = OFF;');
  await prisma.$queryRawUnsafe('PRAGMA temp_store = MEMORY;');
  await prisma.$queryRawUnsafe('PRAGMA cache_size = -128000;');
  await prisma.$queryRawUnsafe('PRAGMA mmap_size = 0;');

  let insertedSamples = 0;
  let insertedTests = 0;
  let insertedTx = 0;
  let voucherSeq = 20_000_000 + existingSamples * 2;

  for (let pStart = fromIdx; pStart < toIdx; pStart += BATCH) {
    const pEnd = Math.min(toIdx, pStart + BATCH);
    const patientValues: string[] = [];
    const sampleValues: string[] = [];
    const testValues: string[] = [];
    const txValues: string[] = [];

    for (let i = pStart; i < pEnd; i++) {
      const first = FIRST_NAMES[i % FIRST_NAMES.length];
      const middle = MIDDLE_NAMES[(i >> 3) % MIDDLE_NAMES.length];
      const last = LAST_NAMES[(i >> 6) % LAST_NAMES.length];
      const fullName = `${first} ${middle} ${last} ${i}`;
      const normName = normalizeArabic(fullName);
      const phone = `078${String(10_000_000 + i).slice(0, 8)}`;
      const doctor = doctors[i % doctors.length];
      const isToday = i % SPAN_DAYS === 0;
      const createdAt = isToday ? NOW - (i % 600) * 1000 : NOW - (i % SPAN_DAYS) * DAY_MS - (i % 1200) * 1000;
      const patientId = `ps-${i}`;
      const age = 18 + (i % 70);
      const gender = i % 2 === 0 ? 'ذكر' : 'أنثى';

      patientValues.push(
        `(${escapeSql(patientId)}, ${escapeSql(fullName)}, ${escapeSql(normName)}, ${escapeSql(phone)}, ${escapeSql(phone)}, ${age}, ${escapeSql(gender)}, ${escapeSql(doctor.id)}, 0, ${createdAt})`
      );

      const sampleCount = i % 3 === 0 ? 3 : 2;
      for (let sOff = 0; sOff < sampleCount; sOff++) {
        const sampleId = `ss-${i}-${sOff}`;
        const sampleNumber = nextSampleNumber++;
        const sampleCreatedAt = isToday
          ? Math.max(todayStart.getTime() + 60_000, NOW - 3_600_000 + sOff * 60_000 + (i % 60) * 1000)
          : createdAt - sOff * 1_800_000;
        const status =
          sOff === 0
            ? i % 10 < 4
              ? 'RECEIVED'
              : i % 10 < 7
                ? 'READY'
                : 'COMPLETED'
            : sOff === 1
              ? 'READY'
              : 'COMPLETED';
        const testCount = 3;
        let priceTotal = 0;
        const chosen = [0, 1, 2].map((tOff) => tests[(i + sOff * 3 + tOff) % tests.length]);
        for (const t of chosen) priceTotal += Number(t.price || 0);
        const isDebt = i % 9 === 0;
        const paidAmount = isDebt ? Math.max(0, priceTotal - 5000) : priceTotal;
        const remaining = priceTotal - paidAmount;
        const paymentMethod = isDebt ? 'آجل' : i % 7 === 0 ? 'زين كاش' : 'نقداً';

        sampleValues.push(
          `(${escapeSql(sampleId)}, ${sampleNumber}, ${escapeSql(patientId)}, ${escapeSql(doctor.id)}, ${escapeSql(status)}, ${i % 25 === 0 ? 1 : 0}, ${priceTotal}, 0, 0, ${paidAmount}, ${remaining}, ${escapeSql(paymentMethod)}, 'stress_seed', ${sampleCreatedAt}, 0, ${sampleCreatedAt})`
        );

        for (let tOff = 0; tOff < testCount; tOff++) {
          const t = chosen[tOff];
          const stId = `sts-${i}-${sOff}-${tOff}`;
          const hasResult = status !== 'RECEIVED';
          const numeric = 3 + ((i + sOff + tOff) % 90) / 10;
          const resultValue = hasResult ? String(numeric.toFixed(1)) : null;
          const abnormal = hasResult && (i + tOff) % 11 === 0 ? 1 : 0;
          testValues.push(
            `(${escapeSql(stId)}, ${escapeSql(sampleId)}, ${escapeSql(t.id)}, ${resultValue === null ? 'NULL' : escapeSql(resultValue)}, ${abnormal}, ${Number(t.price || 0)}, ${Number(t.costEstimate || 0)}, ${t.refRangeLow === null ? 'NULL' : Number(t.refRangeLow)}, ${t.refRangeHigh === null ? 'NULL' : Number(t.refRangeHigh)}, ${escapeSql(t.unit || '')}, ${escapeSql(status === 'RECEIVED' ? 'PENDING' : 'COMPLETED')}, ${sampleCreatedAt})`
          );
          insertedTests++;
        }

        txValues.push(
          `(${escapeSql(`txs-${i}-${sOff}`)}, 'INCOME_SAMPLE', ${paidAmount}, ${escapeSql(paymentMethod)}, ${escapeSql(patientId)}, ${escapeSql(sampleId)}, ${escapeSql(doctor.id)}, ${voucherSeq++}, ${sampleCreatedAt})`
        );
        insertedSamples++;
        insertedTx++;
      }
    }

    await prisma.$transaction([
      prisma.$executeRawUnsafe(
        `INSERT INTO "Patient" ("id","name","normalizedName","phone","normalizedPhone","age","gender","referringDoctorId","isDeleted","createdAt") VALUES ${patientValues.join(',')};`
      ),
      prisma.$executeRawUnsafe(
        `INSERT INTO "Sample" ("id","sampleNumber","patientId","doctorId","status","isUrgent","priceTotal","discount","discountPercent","paidAmount","remainingAmount","paymentMethod","createdById","collectionTime","isDeleted","createdAt") VALUES ${sampleValues.join(',')};`
      ),
      prisma.$executeRawUnsafe(
        `INSERT INTO "SampleTest" ("id","sampleId","testId","resultValue","isAbnormal","priceAtTime","costAtTime","refRangeLow","refRangeHigh","unit","status","createdAt") VALUES ${testValues.join(',')};`
      ),
      prisma.$executeRawUnsafe(
        `INSERT INTO "FinancialTransaction" ("id","type","amount","paymentMethod","patientId","sampleId","doctorId","voucherNumber","createdAt") VALUES ${txValues.join(',')};`
      ),
    ]);

    if ((pStart - fromIdx) % 4000 === 0 || pEnd === toIdx) {
      const pct = ((pEnd - fromIdx) / totalToAdd * 100).toFixed(1);
      const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
      console.log(`  ${pEnd.toLocaleString()}/${toIdx.toLocaleString()} (${pct}%) | samples=${insertedSamples.toLocaleString()} tests=${insertedTests.toLocaleString()} | ${elapsed}s`);
    }
  }

  console.log('Rebuilding DailyFinancialSummary...');
  await prisma.$executeRawUnsafe('DELETE FROM "DailyFinancialSummary";');
  await prisma.$executeRawUnsafe(`
    INSERT INTO "DailyFinancialSummary" ("day","revenue","expenses","refunds","cashTotal","electronicTotal","sampleCount","updatedAt")
    SELECT
      date("createdAt" / 1000, 'unixepoch') AS day,
      COALESCE(SUM("paidAmount"), 0) AS revenue,
      0 AS expenses,
      0 AS refunds,
      COALESCE(SUM(CASE WHEN "paymentMethod" = 'نقداً' THEN "paidAmount" ELSE 0 END), 0) AS cashTotal,
      COALESCE(SUM(CASE WHEN "paymentMethod" IN ('زين كاش','بطاقة') THEN "paidAmount" ELSE 0 END), 0) AS electronicTotal,
      COUNT(*) AS sampleCount,
      ${Date.now()}
    FROM "Sample"
    WHERE "isDeleted" = 0
    GROUP BY day;
  `);

  console.log('Running ANALYZE + restoring production pragmas...');
  await prisma.$executeRawUnsafe('ANALYZE;');
  await prisma.$queryRawUnsafe('PRAGMA synchronous = FULL;');
  await prisma.$queryRawUnsafe('PRAGMA cache_size = -64000;');
  await prisma.$queryRawUnsafe('PRAGMA mmap_size = 268435456;');
  await prisma.$queryRawUnsafe('PRAGMA shrink_memory;');

  const counts = await prisma.$queryRawUnsafe<Array<Record<string, number>>>(
    `SELECT
       (SELECT COUNT(*) FROM "Patient") AS patients,
       (SELECT COUNT(*) FROM "Sample") AS samples,
       (SELECT COUNT(*) FROM "SampleTest") AS sampleTests,
       (SELECT COUNT(*) FROM "FinancialTransaction") AS financialTransactions;`
  );
  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(`DONE in ${elapsed}s`, counts?.[0]);
  await prisma.$disconnect();
}

run().catch(async (err) => {
  console.error(err);
  try { await prisma.$disconnect(); } catch {}
  process.exit(1);
});
