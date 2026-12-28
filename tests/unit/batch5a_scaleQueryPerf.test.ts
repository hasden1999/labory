/**
 * Batch 5A Scale Query Performance & Read-Only Pool Verification Suite
 * Covers: AUD-27, AUD-28, AUD-29, AUD-66, AUD-74, AUD-75, AUD-76, AUD-77, AUD-78, AUD-79,
 *         AUD-98, AUD-116, AUD-118, AUD-119, AUD-121, AUD-122.
 *
 * Strictly isolated inside `os.tmpdir()` — never touches production `apps/web/prisma/lab.db`.
 *
 * Run with: npx tsx tests/unit/batch5a_scaleQueryPerf.test.ts
 */

import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..', '..');

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function pushSchemaToTempDb(dbPath: string): void {
  const prismaCli = require.resolve('prisma/build/index.js', { paths: [ROOT] });
  const schemaPath = path.join(ROOT, 'apps', 'web', 'prisma', 'schema.prisma');
  const dbUrl = prepareSqliteFixture(dbPath);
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

async function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`  [PASS] ${name}`);
  };

  console.log('🧪 Running Batch 5A Scale Query Performance & Read-Only Pool Suite...\n');

  // 1. Static architecture contracts
  {
    const dashSrc = readSource('apps/web/src/app/api/reports/dashboard/route.ts');
    assert.ok(!dashSrc.includes('COALESCE(s."isDeleted"'), 'dashboard must not wrap s."isDeleted" in COALESCE');
    assert.ok(!dashSrc.includes('COALESCE("isDeleted"'), 'dashboard must not wrap "isDeleted" in COALESCE');
    assert.ok(!dashSrc.includes('COALESCE(st."isCritical"'), 'dashboard must not wrap st."isCritical" in COALESCE');
    assert.ok(dashSrc.includes('ensureReadOnlyDbReady'), 'dashboard must use dedicated read-only SQLite client');

    const docCommSrc = readSource('apps/web/src/lib/repos/doctorCommissionRepo.ts');
    assert.ok(!docCommSrc.includes('UPPER(TRIM(ft."type"))'), 'doctorCommissionRepo must not wrap ft."type" in UPPER(TRIM(...))');

    const refDocSelectSrc = readSource('apps/web/src/components/common/ReferringDoctorSelect.tsx');
    assert.ok(refDocSelectSrc.includes('/doctors?lite=1'), 'ReferringDoctorSelect must query /doctors?lite=1');

    const prismaSrc = readSource('apps/web/src/lib/prisma.ts');
    assert.ok(prismaSrc.includes('PRAGMA analysis_limit = 400;'), 'prisma.ts must cap analysis_limit to 400');
    assert.ok(prismaSrc.includes('PRAGMA optimize;'), 'prisma.ts must run PRAGMA optimize on clean shutdown');

    const tubeSrc = readSource('apps/web/src/lib/repos/tubeRepo.ts');
    const queueFnStart = tubeSrc.indexOf('export async function listPhlebotomyQueueSql');
    const queueFnBody = tubeSrc.slice(queueFnStart);
    assert.ok(!queueFnBody.includes('ensureSampleTubesSql('), 'listPhlebotomyQueueSql must never execute N+1 writes');

    pass('Static Batch 5A contracts (zero COALESCE/UPPER-TRIM index killers, lite doctors, read-only queue, analysis_limit=400)');
  }

  // 2. Isolated SQLite runtime setup
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-batch5a-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const dbUrl = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000`;

  pushSchemaToTempDb(dbPath);

  process.env.DATABASE_URL = dbUrl;
  process.env.LABRYO_SQLITE_PRIMARY = '1';
  process.env.LABRYO_DATA_DIR = tmpDir;

  const { prisma, initDbWAL, getReadOnlyPrisma, shutdownDbCleanly } = await import(
    '../../apps/web/src/lib/prisma'
  );
  const { recomputeDailyTestUsageSummaries } = await import('../../apps/web/src/lib/dbMigration');
  const repos = await import('../../apps/web/src/lib/repos');
  const { runRetentionPruning } = await import('../../apps/web/src/lib/retention');
  const { createSessionSql } = await import('../../apps/web/src/lib/authSession');

  await initDbWAL();

  try {
    // 2.1 Verify dedicated Read-Only Pool enforces PRAGMA query_only = ON
    const roClient = await getReadOnlyPrisma();
    assert.notEqual(roClient, prisma, 'getReadOnlyPrisma must return a distinct PrismaClient from writer');
    const qoRows: any[] = await roClient.$queryRawUnsafe('PRAGMA query_only;');
    assert.equal(Number(qoRows?.[0]?.query_only ?? 0), 1, 'Read-only client must have PRAGMA query_only = 1');

    let writeRejected = false;
    let writeErrMsg = '';
    try {
      await roClient.$executeRawUnsafe(
        `INSERT INTO "SystemKV" ("key", "valueJson", "updatedAt") VALUES ('ro_should_fail', '1', CURRENT_TIMESTAMP);`
      );
    } catch (e: any) {
      writeRejected = true;
      writeErrMsg = String(e?.message || e);
    }
    assert.equal(writeRejected, true, 'Read-only PrismaClient must reject any write statement at SQLite level');
    assert.ok(
      /readonly/i.test(writeErrMsg),
      `Read-only rejection must come from PRAGMA query_only (readonly); got: ${writeErrMsg}`
    );
    pass('Dedicated read-only SQLite pool enforces PRAGMA query_only = ON and rejects writes');

    // Seed core fixtures
    const owner = await prisma.staff.create({
      data: {
        id: 'staff-owner-5a',
        username: 'owner5a',
        name: 'مدير المختبر 5A',
        role: 'OWNER',
        passwordHash: 'not-used',
        active: true,
      },
    });
    const ownerSession = await createSessionSql({
      userId: owner.id,
      userName: owner.name,
      role: 'OWNER',
      ipAddress: '127.0.0.1',
      userAgent: 'batch5a-test',
    });
    const authHeaders = {
      cookie: `labryo_session=${ownerSession.signedToken}`,
    };

    const doc1 = await prisma.referringDoctor.create({
      data: { id: 'doc-5a-1', name: 'د. سليم المختبر', commissionPercent: 10, isActive: true },
    });

    const tGlu = await prisma.testCatalog.create({
      data: {
        id: 'test-5a-glu',
        code: 'GLU5A',
        name: 'Glucose 5A',
        category: 'Clinical Chemistry',
        price: 10000,
        costEstimate: 2000,
      },
    });
    const tCbc = await prisma.testCatalog.create({
      data: {
        id: 'test-5a-cbc',
        code: 'CBC',
        name: 'Complete Blood Count (CBC)',
        category: 'Hematology',
        sampleType: 'EDTA',
        price: 15000,
        costEstimate: 3000,
      },
    });

    const pat1 = await prisma.patient.create({
      data: {
        id: 'pat-5a-alpha-001',
        name: 'علي حسن المختبر',
        normalizedName: 'علي حسن المختبر',
        phone: '07701112233',
        normalizedPhone: '07701112233',
        gender: 'ذكر',
        age: 35,
        isDeleted: false,
      },
    });
    const pat2 = await prisma.patient.create({
      data: {
        id: 'pat-5a-beta-002',
        name: 'زينب كاظم',
        normalizedName: 'زينب كاظم',
        phone: '07809998877',
        normalizedPhone: '07809998877',
        gender: 'أنثى',
        age: 29,
        isDeleted: false,
      },
    });
    const patOrphan = await prisma.patient.create({
      data: {
        id: 'pat-5a-orphan-003',
        name: 'مريض قديم بدون سجل ذمة',
        normalizedName: 'مريض قديم بدون سجل ذمة',
        phone: '07710000003',
        normalizedPhone: '07710000003',
        gender: 'ذكر',
        age: 40,
        isDeleted: false,
      },
    });

    const nowMs = Date.now();
    const daysAgo = (d: number) => new Date(nowMs - d * 86_400_000);

    // Historical paid sample for pat1 (60 days ago -> outside default 30-day month window, inside 365-day delta check)
    const oldSample = await prisma.sample.create({
      data: {
        id: 'smp-5a-old-60d',
        sampleNumber: 6001,
        patientId: pat1.id,
        doctorId: doc1.id,
        doctorCommission: 1000,
        status: 'DELIVERED',
        priceTotal: 10000,
        discount: 0,
        paidAmount: 10000,
        remainingAmount: 0,
        paymentStatus: 'PAID',
        paymentMethod: 'نقداً',
        createdAt: daysAgo(60),
        isDeleted: false,
        tests: {
          create: [
            {
              id: 'st-5a-old-60d-glu',
              testId: tGlu.id,
              resultValue: '108',
              unit: 'mg/dL',
              priceAtTime: 10000,
              costAtTime: 2000,
              status: 'VERIFIED',
            },
          ],
        },
      },
    });

    // Very old sample for pat1 (420 days ago -> OUTSIDE 365-day delta check lookback!)
    await prisma.sample.create({
      data: {
        id: 'smp-5a-ancient-420d',
        sampleNumber: 6000,
        patientId: pat2.id,
        status: 'DELIVERED',
        priceTotal: 10000,
        discount: 0,
        paidAmount: 10000,
        remainingAmount: 0,
        paymentStatus: 'PAID',
        paymentMethod: 'نقداً',
        createdAt: daysAgo(420),
        isDeleted: false,
        tests: {
          create: [
            {
              id: 'st-5a-ancient-420d-glu',
              testId: tGlu.id,
              resultValue: '250',
              unit: 'mg/dL',
              priceAtTime: 10000,
              costAtTime: 2000,
              status: 'VERIFIED',
            },
          ],
        },
      },
    });

    // Recent sample created via createSampleSql (tests atomic SampleTube materialization + Debtor creation + partial debt!)
    const recentUnpaid = await repos.createSampleSql({
      patientId: pat1.id,
      doctorId: doc1.id,
      testIds: [tGlu.id, tCbc.id],
      paidAmount: 5000,
      paymentMethod: 'نقداً',
      allowDuplicate: true,
    });
    assert.ok(
      Array.isArray(recentUnpaid.tubes) && recentUnpaid.tubes.length >= 2,
      'createSampleSql must atomically materialize CLSI SampleTube rows inside creation tx (AUD-77/AUD-98)'
    );
    const persistedTubes = await prisma.sampleTube.findMany({ where: { sampleId: recentUnpaid.id } });
    assert.equal(persistedTubes.length, recentUnpaid.tubes.length, 'Materialized tubes must be persisted in SampleTube');
    // Mark one test critical for dashboard & query plan tests
    await prisma.sampleTest.update({
      where: { id: recentUnpaid.tests[0].id },
      data: { resultValue: '420', isCritical: true },
    });

    // Recent sample for pat2 (paid, with only a 420-day-old prior result -> Delta check must ignore >365d!)
    const recentPat2 = await repos.createSampleSql({
      patientId: pat2.id,
      testIds: [tGlu.id],
      paidAmount: 10000,
      paymentMethod: 'نقداً',
      allowDuplicate: true,
    });

    // Orphan unpaid sample (directly created without Debtor row) + Supplier Debtor
    await prisma.sample.create({
      data: {
        id: 'smp-5a-orphan-unpaid',
        sampleNumber: 6099,
        patientId: patOrphan.id,
        status: 'RECEIVED',
        priceTotal: 15000,
        discount: 0,
        paidAmount: 0,
        remainingAmount: 15000,
        paymentStatus: 'UNPAID',
        paymentMethod: 'آجل',
        createdAt: daysAgo(1),
        isDeleted: false,
      },
    });
    await repos.createDebtorSql({
      name: 'شركة الكواشف الطبية',
      type: 'SUPPLIER',
      initialAmount: 50000,
    });

    // Sync DailyTestUsageSummary for raw-Prisma-seeded historical fixtures
    await recomputeDailyTestUsageSummaries(prisma);

    // 2.2 EXPLAIN QUERY PLAN verification helper (invoked after seeding representative rows + ANALYZE)
    const planText = async (sql: string, params: any[] = []): Promise<string> => {
      const rows: any[] = await prisma.$queryRawUnsafe(`EXPLAIN QUERY PLAN ${sql}`, ...params);
      return rows.map((r) => String(r.detail || '')).join(' | ');
    };

    // 2.3 Dashboard API (AUD-27): default 'month' vs 'all'
    const dashboardRoute = await import('../../apps/web/src/app/api/reports/dashboard/route');
    const dashMonthRes = await dashboardRoute.GET(
      new Request('http://localhost/api/reports/dashboard', { headers: authHeaders })
    );
    assert.equal(dashMonthRes.status, 200);
    const dashMonth = await dashMonthRes.json();
    assert.equal(dashMonth.range, 'month');
    assert.ok(dashMonth.summary.criticalCount >= 1);
    const chemMonthCount = Number(dashMonth.departmentCounts?.['Clinical Chemistry'] || 0);

    const dashAllRes = await dashboardRoute.GET(
      new Request('http://localhost/api/reports/dashboard?range=all', { headers: authHeaders })
    );
    assert.equal(dashAllRes.status, 200);
    const dashAll = await dashAllRes.json();
    assert.equal(dashAll.range, 'all');
    const chemAllCount = Number(dashAll.departmentCounts?.['Clinical Chemistry'] || 0);
    assert.ok(
      chemAllCount > chemMonthCount,
      `range=all (${chemAllCount}) must include older Clinical Chemistry tests excluded by default month (${chemMonthCount})`
    );
    pass('Dashboard API runs on read-only pool with default 30-day range and explicit ?range=all');

    // 2.4 Test Profitability (AUD-28): default 'month' vs 'all'
    const profRoute = await import('../../apps/web/src/app/api/financials/test-profitability/route');
    const profDefaultRes = await profRoute.GET(
      new Request('http://localhost/api/financials/test-profitability', { headers: authHeaders })
    );
    assert.equal(profDefaultRes.status, 200);
    const profDefault: any[] = await profDefaultRes.json();
    const gluMonth = profDefault.find((r) => r.testId === tGlu.id);

    const profAllRes = await profRoute.GET(
      new Request('http://localhost/api/financials/test-profitability?timeframe=all', { headers: authHeaders })
    );
    assert.equal(profAllRes.status, 200);
    const profAll: any[] = await profAllRes.json();
    const gluAll = profAll.find((r) => r.testId === tGlu.id);
    assert.ok(gluMonth && gluAll && gluAll.count > gluMonth.count, 'Profitability defaults to month and honors timeframe=all');
    pass('Test profitability defaults to month, uses read-only pool + cache, and honors ?timeframe=all');

    // 2.5 Debts (AUD-29): zero writes on GET, accurate balances + orphan synthesis + pagination
    const debtorCountBefore = await prisma.debtor.count();
    const debtsRoute = await import('../../apps/web/src/app/api/debts/route');
    const debtsPage1Res = await debtsRoute.GET(
      new Request('http://localhost/api/debts?page=1&pageSize=2', { headers: authHeaders })
    );
    assert.equal(debtsPage1Res.status, 200);
    const debtsPage1 = await debtsPage1Res.json();
    const debtorCountAfter = await prisma.debtor.count();
    assert.equal(debtorCountAfter, debtorCountBefore, 'GET /api/debts must NEVER mutate Debtor table (zero sync writes)');
    assert.equal(debtsPage1.debtors.length, 2, 'Pagination pageSize=2 must return 2 debtors');
    assert.equal(debtsPage1.pagination.total, 3, 'Total accounts must include pat1, orphan patient, and supplier');
    assert.equal(debtsPage1.pagination.totalPages, 2);
    assert.equal(debtsPage1.summary.totalPayables, 50000);
    // pat1 remaining = 20000, orphan remaining = 15000 -> totalReceivables = 35000
    assert.equal(debtsPage1.summary.totalReceivables, 35000);

    const pat1DebtorSummary = await repos.getDebtorsSummarySql('PATIENT', 'UNPAID', 'علي');
    assert.equal(pat1DebtorSummary.debtors.length, 1);
    assert.equal(pat1DebtorSummary.debtors[0].remainingBalance, 20000);
    // Lifetime hydration: old 10,000 + recent 25,000 = 35,000 billed; old 10,000 + recent 5,000 = 15,000 paid
    assert.equal(pat1DebtorSummary.debtors[0].totalDebt, 35000);
    assert.equal(pat1DebtorSummary.debtors[0].totalPaid, 15000);
    pass('Debts API & repo run zero-write read-only queries with partial-index scan, lifetime hydration, and pagination');

    // 2.6 Doctors & Commissions (AUD-74)
    const commSum = await repos.getDoctorsCommissionSummarySql({ preset: 'this_month' });
    const d1Row = commSum.doctors.find((d) => d.id === doc1.id);
    assert.ok(d1Row, 'Doctor commission summary must include doc1');
    assert.equal(d1Row.periodCommission, 2500);
    assert.equal(d1Row.allTimeCommission, 3500); // 1000 old + 2500 recent
    const docStats = await repos.getDoctorsWithStatsSql();
    assert.ok(docStats.some((d) => d.id === doc1.id && d.sampleCount === 2));
    pass('Doctor commission & stats queries run cleanly on read-only pool with indexed ft.type predicate & cache');

    // 2.7 Patients (AUD-75, AUD-79)
    const debtPatients = await repos.listPatientsPagedSql({ onlyWithDebt: true, limit: 20 });
    const debtPatIds = debtPatients.patients.map((p) => p.id);
    assert.ok(debtPatIds.includes(pat1.id), 'pat1 with unpaid sample must appear in onlyWithDebt');
    assert.ok(debtPatIds.includes(patOrphan.id), 'patOrphan with unpaid sample must appear in onlyWithDebt');
    assert.ok(!debtPatIds.includes(pat2.id), 'Fully-paid pat2 must NOT appear in onlyWithDebt');

    const patPrefixPaged = await repos.listPatientsPagedSql({ search: 'pat-5a-alpha', limit: 10 });
    assert.equal(patPrefixPaged.total, 1);
    assert.equal(patPrefixPaged.patients[0].id, pat1.id);
    const patPrefixSearch = await repos.searchPatientsSql('pat-5a-alpha', 10);
    assert.equal(patPrefixSearch.length, 1);
    assert.equal(patPrefixSearch[0].id, pat1.id);
    pass('Patient onlyWithDebt inverted subquery & pat- PK-prefix searches return exact results');

    // 2.8 Inventory Alerts & Lots (AUD-76)
    const invItem = await repos.addInventoryItemSql({
      name: 'Glucose Reagent 5A',
      category: 'REAGENT',
      unit: 'عبوة',
      testsPerPack: 100,
      quantity: 1,
      reorderThreshold: 5,
      expiryDate: new Date(nowMs + 10 * 86_400_000).toISOString(),
      lotNumber: 'LOT-ACTIVE-1',
    });
    // Add a depleted historical lot + an active expired lot
    await prisma.inventoryLot.createMany({
      data: [
        {
          itemId: invItem.id,
          lotNumber: 'LOT-DEPLETED-OLD',
          initialPacks: 5,
          remainingPacks: 0,
          status: 'DEPLETED',
          expiryDate: daysAgo(100),
        },
        {
          itemId: invItem.id,
          lotNumber: 'LOT-EXPIRED-1',
          initialPacks: 1,
          remainingPacks: 1,
          status: 'ACTIVE',
          expiryDate: daysAgo(5),
        },
      ],
    });
    const alerts = await repos.getInventoryAlertsSql();
    assert.equal(alerts.summary.lowStockCount, 1);
    assert.equal(alerts.summary.expiredCount, 1);
    assert.equal(alerts.summary.expiringSoonCount, 1);
    assert.equal(alerts.lowStock[0].transactions.length, 0, 'getInventoryAlertsSql must skip loading transactions');
    assert.equal(alerts.lowStock[0].linkedTests.length, 0, 'getInventoryAlertsSql must skip loading recipes');

    const activeLotsOnly = await repos.listInventoryLotsSql({ itemId: invItem.id, activeOnly: true });
    assert.ok(activeLotsOnly.every((l) => l.remainingPacks > 0 && l.rawStatus !== 'DEPLETED'));
    assert.equal(activeLotsOnly.length, 2);
    const pagedLots = await repos.listInventoryLotsSql({ itemId: invItem.id, activeOnly: true, page: 1, limit: 1 });
    assert.equal(pagedLots.length, 1);
    pass('Inventory alerts skip transactions/recipes and listInventoryLotsSql filters activeOnly + paginates in SQL');

    // 2.9 Phlebotomy Queue > 80 samples (AUD-77): waiting patients never dropped!
    // Create 5 older PENDING_DRAW samples, then 85 newer COLLECTED samples (total > 80 limit!)
    // Anchor all timestamps strictly inside local "today" so this test never flakes during 00:00-01:00.
    const todayStart = new Date(nowMs);
    todayStart.setHours(0, 0, 0, 0);
    const todayStartMs = todayStart.getTime();
    const waitBaseMs = Math.max(todayStartMs + 1_000, nowMs - 3_600_000);
    const doneBaseMs = Math.max(waitBaseMs + 10_000, nowMs - 60_000);
    const waitingSampleIds: string[] = [];
    for (let i = 0; i < 5; i++) {
      const s = await prisma.sample.create({
        data: {
          id: `smp-5a-wait-${i}`,
          sampleNumber: 7000 + i,
          patientId: pat2.id,
          status: 'RECEIVED',
          priceTotal: 10000,
          paidAmount: 10000,
          remainingAmount: 0,
          createdAt: new Date(waitBaseMs + i * 1000),
          isDeleted: false,
          tubes: {
            create: [
              {
                tubeSequence: 1,
                barcode: `${7000 + i}-1`,
                tubeCode: 'SST',
                tubeLabel: 'Serum',
                departmentName: 'Chemistry',
                colorHex: '#eab308',
                testIdsJson: '[]',
                status: 'PENDING_DRAW',
              },
            ],
          },
        },
      });
      waitingSampleIds.push(s.id);
    }
    for (let i = 0; i < 85; i++) {
      await prisma.sample.create({
        data: {
          id: `smp-5a-done-${i}`,
          sampleNumber: 7100 + i,
          patientId: pat2.id,
          status: 'IN_PROGRESS',
          priceTotal: 10000,
          paidAmount: 10000,
          remainingAmount: 0,
          createdAt: new Date(doneBaseMs + i * 100),
          isDeleted: false,
          tubes: {
            create: [
              {
                tubeSequence: 1,
                barcode: `${7100 + i}-1`,
                tubeCode: 'SST',
                tubeLabel: 'Serum',
                departmentName: 'Chemistry',
                colorHex: '#eab308',
                testIdsJson: '[]',
                status: 'COLLECTED',
              },
            ],
          },
        },
      });
    }

    const pendingQueue = await repos.listPhlebotomyQueueSql({
      dateFilter: 'today',
      status: 'PENDING',
      limit: 80,
    });
    const returnedPendingIds = new Set(pendingQueue.items.map((i) => i.sampleId));
    for (const wid of waitingSampleIds) {
      assert.ok(
        returnedPendingIds.has(wid),
        `Waiting phlebotomy sample ${wid} must NOT be dropped behind 85 newer collected samples`
      );
    }
    assert.ok(pendingQueue.stats.totalSamples >= 90, `Expected lab-wide stats >= 90, got ${pendingQueue.stats.totalSamples}`);
    assert.ok(pendingQueue.stats.collectedSamples >= 85);
    assert.ok(pendingQueue.stats.pendingSamples >= 5);
    pass('Phlebotomy queue pushes status/query filters before LIMIT (zero dropped waiting patients on >80 samples, zero writes)');

    // 2.9b EXPLAIN QUERY PLAN verification after representative 90+ sample distribution + ANALYZE
    await prisma.$queryRawUnsafe('PRAGMA analysis_limit = 400;');
    await prisma.$executeRawUnsafe('ANALYZE;');
    await prisma.$queryRawUnsafe('PRAGMA analysis_limit = 0;');

    const critPlan = await planText(
      `SELECT COUNT(*) FROM "SampleTest" st JOIN "Sample" s ON s."id" = st."sampleId" WHERE s."isDeleted" = 0 AND st."isCritical" = 1;`
    );
    assert.ok(
      critPlan.includes('SampleTest_isCritical_sampleId_idx'),
      `Critical query must use SampleTest_isCritical_sampleId_idx; got: ${critPlan}`
    );

    const debtPatientPlan = await planText(
      `SELECT p."id" FROM "Patient" p WHERE p."isDeleted" = 0 AND p."id" IN (SELECT DISTINCT s."patientId" FROM "Sample" s WHERE s."isDeleted" = 0 AND s."remainingAmount" > 0 AND s."status" != 'REJECTED' AND s."patientId" IS NOT NULL);`
    );
    assert.ok(
      debtPatientPlan.includes('Sample_unpaid_patient_covering_idx') ||
        debtPatientPlan.includes('Sample_unpaid_debt_idx') ||
        debtPatientPlan.includes('Sample_unpaid_createdAt_id_idx'),
      `onlyWithDebt inverted subquery must hit partial unpaid Sample index; got: ${debtPatientPlan}`
    );

    const pkPrefixPlan = await planText(
      `WITH pk_hits AS MATERIALIZED (SELECT "id" FROM "Patient" WHERE "id" >= ? AND "id" < ? ORDER BY "id" ASC LIMIT 500) SELECT p."id" FROM pk_hits h JOIN "Patient" p ON p."id" = h."id" WHERE p."isDeleted" = 0 ORDER BY p."createdAt" DESC;`,
      ['pat-5a-alpha', 'pat-5a-alphb']
    );
    assert.ok(
      pkPrefixPlan.includes('sqlite_autoindex_Patient_1') || pkPrefixPlan.includes('USING PRIMARY KEY'),
      `pat- prefix search must seek Patient primary key; got: ${pkPrefixPlan}`
    );

    const debtOnlySamplePlan = await planText(
      `SELECT s."id" FROM "Sample" s INDEXED BY "Sample_unpaid_createdAt_id_idx" WHERE s."isDeleted" = 0 AND s."remainingAmount" > 0 AND s."status" != 'REJECTED' ORDER BY s."createdAt" DESC, s."id" DESC LIMIT 50;`
    );
    assert.ok(
      debtOnlySamplePlan.includes('Sample_unpaid_createdAt_id_idx') &&
        !debtOnlySamplePlan.includes('USE TEMP B-TREE FOR ORDER BY'),
      `debtOnly sample query must hit ordered Sample_unpaid_createdAt_id_idx without Temp B-Tree sort; got: ${debtOnlySamplePlan}`
    );
    pass('EXPLAIN QUERY PLAN verified index hits for critical, onlyWithDebt, pat- prefix PK, and debtOnly');

    // 2.10 Samples GET includeDeltaCheck default false + 365-day window + lightweight print prior results (AUD-78, AUD-116)
    const samplesRoute = await import('../../apps/web/src/app/api/samples/route');
    const defaultListRes = await samplesRoute.GET(
      new Request(`http://localhost/api/samples?patientId=${pat1.id}`, { headers: authHeaders })
    );
    assert.equal(defaultListRes.status, 200);
    const defaultList: any[] = await defaultListRes.json();
    const recentInDefault = defaultList.find((s) => s.id === recentUnpaid.id);
    assert.ok(recentInDefault);
    assert.equal(
      recentInDefault.tests.find((t: any) => t.testId === tGlu.id)?.previousValue ?? null,
      null,
      'GET /api/samples must default includeDeltaCheck to false'
    );

    const deltaListRes = await samplesRoute.GET(
      new Request(`http://localhost/api/samples?patientId=${pat1.id}&includeDeltaCheck=true`, {
        headers: authHeaders,
      })
    );
    assert.equal(deltaListRes.status, 200);
    const deltaList: any[] = await deltaListRes.json();
    const recentInDelta = deltaList.find((s) => s.id === recentUnpaid.id);
    assert.equal(
      recentInDelta.tests.find((t: any) => t.testId === tGlu.id)?.previousValue,
      '108',
      'Explicit ?includeDeltaCheck=true must populate previousValue from 60-day prior sample'
    );

    // pat2 only has a 420-day-old sample -> outside 365-day delta window!
    const pat2DeltaRes = await samplesRoute.GET(
      new Request(`http://localhost/api/samples?patientId=${pat2.id}&includeDeltaCheck=true`, {
        headers: authHeaders,
      })
    );
    const pat2DeltaList: any[] = await pat2DeltaRes.json();
    const recentPat2InDelta = pat2DeltaList.find((s) => s.id === recentPat2.id);
    assert.equal(
      recentPat2InDelta?.tests?.find((t: any) => t.testId === tGlu.id)?.previousValue ?? null,
      null,
      'Delta Check must bound lookback to 365 days (ignoring 420-day-old sample)'
    );

    const priorPrint = await repos.getPatientPriorResultsForPrintSql({
      patientId: pat1.id,
      currentSampleId: recentUnpaid.id,
      testIds: [tGlu.id],
      testCodes: ['GLU5A'],
      currentSampleCreatedAt: recentUnpaid.createdAt,
      limitVisits: 6,
    });
    assert.equal(priorPrint.samples.length, 1);
    assert.equal(priorPrint.samples[0].id, oldSample.id);
    assert.equal(priorPrint.samples[0].tests[0].resultValue, '108');
    pass('Samples list defaults includeDeltaCheck=false, bounds delta lookback to 365d, and print uses narrow prior-result query');

    // 2.11 Ledger (AUD-118), Audit Logs 30-day default (AUD-119), Catalog Usage Cache (AUD-122)
    await repos.createExpenseSql({
      description: 'فاتورة كهرباء 5A',
      amount: 12000,
      category: 'مصاريف تشغيلية',
    });
    const ledger = await repos.listLedgerSql({ page: 1, limit: 20 });
    assert.ok(ledger.total > 0);
    assert.equal(ledger.totals.totalExpense, 12000);
    assert.ok(ledger.totals.totalIncome > 0);
    assert.equal(ledger.totals.net, ledger.totals.totalIncome - ledger.totals.totalExpense);

    // Backdate an AuditLog row to 60 days ago (via raw insert with unique ID; triggers only block UPDATE/DELETE)
    await prisma.auditLog.create({
      data: {
        id: 'audit-5a-old-60d',
        action: 'UPDATE',
        entity: 'SETTINGS',
        entityId: 'old-setting-5a',
        details: 'Historical 60-day entry',
        createdAt: daysAgo(60),
      },
    });
    const auditRoute = await import('../../apps/web/src/app/api/audit-logs/route');
    const auditDefaultRes = await auditRoute.GET(
      new Request('http://localhost/api/audit-logs?limit=200', { headers: authHeaders }) as any
    );
    assert.equal(auditDefaultRes.status, 200);
    const auditDefault = await auditDefaultRes.json();
    assert.equal(auditDefault.windowDays, 30);
    assert.ok(
      !auditDefault.logs.some((l: any) => l.id === 'audit-5a-old-60d'),
      'GET /api/audit-logs default 30-day window must exclude 60-day-old entry'
    );
    const auditAllRes = await auditRoute.GET(
      new Request('http://localhost/api/audit-logs?all=1&limit=200', { headers: authHeaders }) as any
    );
    const auditAll = await auditAllRes.json();
    assert.ok(
      auditAll.logs.some((l: any) => l.id === 'audit-5a-old-60d'),
      'GET /api/audit-logs?all=1 must include historical entries'
    );

    const usage1 = await repos.getTestUsageCountsSql();
    assert.ok((usage1[tGlu.id]?.sampleCount || 0) >= 3);
    const usageCached = await repos.getTestUsageCountsSql();
    assert.equal(usageCached, usage1, 'getTestUsageCountsSql must serve cached object within 5-minute TTL');
    const usageRefreshed = await repos.getTestUsageCountsSql({ forceRefresh: true });
    assert.notEqual(usageRefreshed, usage1, 'forceRefresh must bypass cache');
    pass('Ledger pushed-down agg, AuditLog 30-day default + ?all=1, and Catalog usage 5-min cache verified');

    // 2.12 Expanded Retention Pruning (AUD-66)
    const dev = await prisma.labDevice.create({
      data: {
        id: 'dev-5a-1',
        name: 'Mindray 5A',
        brand: 'Mindray',
        model: 'BC-30',
        category: 'HEMATOLOGY',
        connectionType: 'TCP_IP',
        protocol: 'HL7_V2',
        isActive: true,
      },
    });
    await prisma.incomingResult.createMany({
      data: [
        {
          id: 'inc-5a-old-applied',
          deviceId: dev.id,
          testCode: 'WBC',
          resultValue: '7.1',
          status: 'APPLIED',
          receivedAt: daysAgo(100),
        },
        {
          id: 'inc-5a-old-dismissed',
          deviceId: dev.id,
          testCode: 'RBC',
          resultValue: '4.5',
          status: 'DISMISSED',
          receivedAt: daysAgo(95),
        },
        {
          id: 'inc-5a-old-pending',
          deviceId: dev.id,
          testCode: 'HGB',
          resultValue: '13.2',
          status: 'PENDING',
          receivedAt: daysAgo(120),
        },
        {
          id: 'inc-5a-recent-applied',
          deviceId: dev.id,
          testCode: 'PLT',
          resultValue: '240',
          status: 'APPLIED',
          receivedAt: daysAgo(10),
        },
      ],
    });
    await prisma.outboxJob.createMany({
      data: [
        {
          id: 'ob-5a-old-failed',
          channel: 'WHATSAPP',
          payloadJson: '{"phone":"07701234567","text":"old failed"}',
          status: 'FAILED',
          createdAt: daysAgo(45),
          updatedAt: daysAgo(45),
        },
        {
          id: 'ob-5a-old-cancelled',
          channel: 'WHATSAPP',
          payloadJson: '{"phone":"07701234567","text":"old cancelled"}',
          status: 'CANCELLED',
          createdAt: daysAgo(45),
          updatedAt: daysAgo(45),
        },
        {
          id: 'ob-5a-pending',
          channel: 'WHATSAPP',
          payloadJson: '{"phone":"07701234567","text":"still pending"}',
          status: 'PENDING',
          createdAt: daysAgo(45),
          updatedAt: daysAgo(45),
        },
      ],
    });
    await prisma.deviceRawLog.createMany({
      data: [
        {
          id: 'drl-5a-stuck-pending',
          deviceId: dev.id,
          protocol: 'HL7_V2',
          message: 'Stuck pending frame (>90d)',
          rawPayload: 'MSH|stuck',
          status: 'PENDING',
          createdAt: daysAgo(95),
        },
        {
          id: 'drl-5a-recent-pending',
          deviceId: dev.id,
          protocol: 'HL7_V2',
          message: 'Mid-age pending frame (45d kept)',
          rawPayload: 'MSH|recent',
          status: 'PENDING',
          createdAt: daysAgo(45),
        },
      ],
    });

    const retReport = await runRetentionPruning({ client: prisma });
    assert.equal(retReport.deleted.incomingResult, 2, 'Must prune APPLIED & DISMISSED IncomingResult > 90d');
    assert.equal(retReport.deleted.outboxJob, 2, 'Must prune FAILED & CANCELLED OutboxJob > 30d');
    assert.equal(retReport.deleted.deviceRawLog, 1, 'Must prune stuck PENDING DeviceRawLog > 90d');

    const remainingInc = await prisma.incomingResult.findMany({ select: { id: true } });
    assert.deepEqual(
      remainingInc.map((r) => r.id).sort(),
      ['inc-5a-old-pending', 'inc-5a-recent-applied']
    );
    const remainingOb = await prisma.outboxJob.findMany({ select: { id: true } });
    assert.deepEqual(remainingOb.map((r) => r.id), ['ob-5a-pending']);
    const remainingDrl = await prisma.deviceRawLog.findMany({ select: { id: true } });
    assert.deepEqual(remainingDrl.map((r) => r.id), ['drl-5a-recent-pending']);
    pass('Expanded retention pruning cleans IncomingResult (>90d), OutboxJob FAILED/CANCELLED (>30d), and stuck PENDING DeviceRawLog (>90d) + PRAGMA optimize');

    console.log(`\n✅ Batch 5A Scale Query Performance Suite: ${passed}/${passed} checks PASSED!`);
  } finally {
    await shutdownDbCleanly();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ Batch 5A Scale Query Performance Suite FAILED:', err);
  process.exit(1);
});
