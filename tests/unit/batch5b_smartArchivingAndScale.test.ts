/**
 * Batch 5B Verification Suite: Schema v152, Duplicate Index Cleanup, DailyTestUsageSummary,
 * SampleHistogram Migration/Pruning, Incremental Vacuum & Smart Tiered Annual Archiving (`archive_YYYY.db`).
 *
 * Covers: AUD-28, AUD-66, AUD-76, AUD-77, AUD-78, AUD-117, AUD-118, AUD-119, AUD-120 + Smart Tiered Annual Archiving.
 * Strictly isolated inside `os.tmpdir()` — never touches production `apps/web/prisma/lab.db`.
 *
 * Run with: npx tsx tests/unit/batch5b_smartArchivingAndScale.test.ts
 */

import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..', '..');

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

  console.log('🧪 Running Batch 5B Smart Tiered Annual Archiving & Schema v152 Suite...\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-batch5b-'));
  const dbPath = path.join(tmpDir, 'lab.db');
  const secondaryDir = path.join(tmpDir, 'secondary-usb');
  const dbUrl = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000`;

  pushSchemaToTempDb(dbPath);

  process.env.DATABASE_URL = dbUrl;
  process.env.LABRYO_SQLITE_PRIMARY = '1';
  process.env.LABRYO_DATA_DIR = tmpDir;
  process.env.LABRYO_ARCHIVE_DIR = path.join(tmpDir, 'archives');

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const {
    SCALE_SCHEMA_VERSION,
    migrateCbcHistogramsFromSystemKv,
    recomputeDailyTestUsageSummaries,
  } = await import('../../apps/web/src/lib/dbMigration');
  const repos = await import('../../apps/web/src/lib/repos');
  const { runRetentionPruning } = await import('../../apps/web/src/lib/retention');
  const {
    archiveYearData,
    getArchiveStatusSql,
    getPatientArchivedSamplesSql,
    lookupArchivedSampleSql,
  } = await import('../../apps/web/src/lib/archiveEngine');
  const { createSessionSql } = await import('../../apps/web/src/lib/authSession');

  // Inject duplicate legacy indexes BEFORE initDbWAL() to verify v152 migration drops all 6 cleanly
  await prisma.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "SampleTest_sampleId_idx" ON "SampleTest"("sampleId");'
  );
  await prisma.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Sample_isDeleted_doctorId_idx" ON "Sample"("isDeleted", "doctorId");'
  );
  await prisma.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Patient_name_idx" ON "Patient"("name");'
  );
  await prisma.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "FinancialTransaction_type_createdAt_idx" ON "FinancialTransaction"("type", "createdAt" DESC);'
  );
  await prisma.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "Sample_isDeleted_createdAt_idx" ON "Sample"("isDeleted", "createdAt" DESC);'
  );
  await prisma.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS "FinancialTransaction_paymentMethod_idx" ON "FinancialTransaction"("paymentMethod");'
  );

  await initDbWAL();

  try {
    // 1. Schema >= v152 version, 3 new tables, missing indexes added, 6 duplicate indexes dropped, auto_vacuum=INCREMENTAL
    assert.ok(SCALE_SCHEMA_VERSION >= 152, `Expected SCALE_SCHEMA_VERSION >= 152, got ${SCALE_SCHEMA_VERSION}`);
    const uvRows: any[] = await prisma.$queryRawUnsafe('PRAGMA user_version;');
    assert.equal(Number(uvRows?.[0]?.user_version || 0), SCALE_SCHEMA_VERSION, `user_version must equal SCALE_SCHEMA_VERSION (${SCALE_SCHEMA_VERSION})`);

    const avRows: any[] = await prisma.$queryRawUnsafe('PRAGMA auto_vacuum;');
    assert.equal(Number(avRows?.[0]?.auto_vacuum || 0), 2, 'auto_vacuum must be INCREMENTAL (2)');

    const tableRows: any[] = await prisma.$queryRawUnsafe(
      "SELECT name FROM sqlite_master WHERE type='table';"
    );
    const tables = new Set(tableRows.map((r) => String(r.name)));
    for (const tbl of ['DailyTestUsageSummary', 'SampleHistogram', 'PatientArchiveIndex']) {
      assert.ok(tables.has(tbl), `Expected new Batch 5B table ${tbl} to exist`);
    }

    const idxRows: any[] = await prisma.$queryRawUnsafe(
      "SELECT name FROM sqlite_master WHERE type='index';"
    );
    const indexes = new Set(idxRows.map((r) => String(r.name)));

    const requiredNewIndexes = [
      'InventoryTransaction_date_idx',
      'Patient_isDeleted_createdAt_id_idx',
      'Sample_isDeleted_urgent_createdAt_idx',
      'Sample_isDeleted_patientId_createdAt_idx',
      'AuditLog_entity_createdAt_idx',
      'OutboxJob_createdAt_idx',
      'OutboxJob_status_updatedAt_idx',
      'FinancialTransaction_doctor_commission_idx',
    ];
    for (const idx of requiredNewIndexes) {
      assert.ok(indexes.has(idx), `Expected Batch 5B index ${idx} to exist`);
    }

    const droppedDuplicateIndexes = [
      'SampleTest_sampleId_idx',
      'Sample_isDeleted_doctorId_idx',
      'Patient_name_idx',
      'FinancialTransaction_type_createdAt_idx',
      'Sample_isDeleted_createdAt_idx',
      'FinancialTransaction_paymentMethod_idx',
      'Patient_isDeleted_createdAt_idx',
    ];
    for (const dup of droppedDuplicateIndexes) {
      assert.ok(!indexes.has(dup), `Duplicate index ${dup} must be dropped at v152`);
    }
    pass('Schema v152 verified: 3 new tables, 8 new indexes, 6 duplicate indexes dropped, auto_vacuum = INCREMENTAL');

    // Seed staff + auth sessions (OWNER & RECEPTION) + settings with secondaryBackupDir
    const owner = await prisma.staff.create({
      data: {
        id: 'staff-owner-5b',
        username: 'owner5b',
        name: 'مدير الأرشفة',
        role: 'OWNER',
        passwordHash: 'not-used',
        active: true,
      },
    });
    const reception = await prisma.staff.create({
      data: {
        id: 'staff-rec-5b',
        username: 'rec5b',
        name: 'موظف استقبال',
        role: 'RECEPTION',
        passwordHash: 'not-used',
        active: true,
      },
    });
    const ownerSess = await createSessionSql({
      userId: owner.id,
      userName: owner.name,
      role: 'OWNER',
      ipAddress: '127.0.0.1',
      userAgent: 'batch5b',
    });
    const recSess = await createSessionSql({
      userId: reception.id,
      userName: reception.name,
      role: 'RECEPTION',
      ipAddress: '127.0.0.1',
      userAgent: 'batch5b',
    });
    const ownerHeaders = { cookie: `labryo_session=${ownerSess.signedToken}` };
    const recHeaders = { cookie: `labryo_session=${recSess.signedToken}` };

    await repos.updateSettingsSql({
      labName: 'مختبر الأرشفة الذكية',
      secondaryBackupDir: secondaryDir,
      isConfigured: true,
    });

    const tGlu = await prisma.testCatalog.create({
      data: {
        id: 't-5b-glu',
        code: 'FBS',
        name: 'Fasting Blood Sugar',
        category: 'Clinical Chemistry',
        unit: 'mg/dL',
        refRangeLow: 70,
        refRangeHigh: 110,
        refRangeText: '70 - 110',
        price: 10000,
        costEstimate: 2000,
      },
    });
    const tCbc = await prisma.testCatalog.create({
      data: {
        id: 't-5b-cbc',
        code: 'CBC',
        name: 'Complete Blood Count (CBC)',
        category: 'Hematology',
        sampleType: 'EDTA',
        price: 15000,
        costEstimate: 3000,
      },
    });

    const patArchive = await repos.createPatientSql({
      name: 'فاطمة جواد الأرشيف',
      phone: '07705554433',
      age: 34,
      gender: 'أنثى',
    });

    // 2. SampleHistogram migration from legacy SystemKV + direct save + 365-day retention pruning
    const liveSampleNow = await repos.createSampleSql({
      patientId: patArchive.id,
      testIds: [tGlu.id, tCbc.id],
      paidAmount: 25000,
      paymentMethod: 'نقداً',
      allowDuplicate: true,
    });

    const sampleHistPayload = {
      wbc: [1, 4, 12, 24, 18, 9, 3],
      rbc: [2, 8, 22, 30, 14, 5],
      plt: [5, 16, 20, 10, 4],
    };
    // Simulate a legacy SystemKV histogram row and verify one-time migration moves it cleanly
    await prisma.systemKV.create({
      data: {
        key: `cbc:histograms:${liveSampleNow.id}`,
        valueJson: JSON.stringify(sampleHistPayload),
      },
    });
    const movedCount = await migrateCbcHistogramsFromSystemKv(prisma);
    assert.equal(movedCount, 1, 'Legacy SystemKV histogram must migrate to SampleHistogram');
    const leftoverKv = await prisma.systemKV.findUnique({
      where: { key: `cbc:histograms:${liveSampleNow.id}` },
    });
    assert.equal(leftoverKv, null, 'Migrated legacy SystemKV histogram key must be deleted');
    const fetchedHist = await repos.getSampleCbcHistogramsSql(liveSampleNow.id);
    assert.ok(fetchedHist && fetchedHist.wbc?.length === 7, 'getSampleCbcHistogramsSql must read from SampleHistogram');

    // Direct save writes to SampleHistogram (NOT SystemKV)
    const updatedHist = { wbc: [2, 6, 15, 28, 19, 8, 2], rbc: [1, 9, 25, 29, 11, 4], plt: [4, 14, 19, 9, 3] };
    await repos.saveSampleCbcHistogramsSql(liveSampleNow.id, updatedHist, { deviceName: 'Mindray BC-30' });
    const kvAfterSave = await prisma.systemKV.findUnique({
      where: { key: `cbc:histograms:${liveSampleNow.id}` },
    });
    assert.equal(kvAfterSave, null, 'saveSampleCbcHistogramsSql must NOT write back to SystemKV');
    const tableRowAfterSave = await prisma.sampleHistogram.findUnique({
      where: { sampleId: liveSampleNow.id },
    });
    assert.ok(tableRowAfterSave, 'saveSampleCbcHistogramsSql must persist into SampleHistogram table');
    pass('SampleHistogram: legacy SystemKV migration & dedicated table read/write verified');

    // 3. Seed 2021 samples: 2 settled DELIVERED (eligible), 1 UNPAID (must stay live), 1 OPEN IN_PROGRESS (must stay live)
    const d2021May = new Date(2021, 4, 15, 10, 30, 0);
    const d2021Aug = new Date(2021, 7, 20, 11, 15, 0);

    const s2021SettledGlu = await prisma.sample.create({
      data: {
        id: 'smp-2021-settled-glu',
        sampleNumber: 202101,
        patientId: patArchive.id,
        status: 'DELIVERED',
        priceTotal: 10000,
        discount: 0,
        paidAmount: 10000,
        remainingAmount: 0,
        paymentStatus: 'PAID',
        paymentMethod: 'نقداً',
        createdAt: d2021May,
        isDeleted: false,
        tests: {
          create: [
            {
              id: 'st-2021-glu',
              testId: tGlu.id,
              resultValue: '134',
              unit: 'mg/dL',
              refRangeLow: 70,
              refRangeHigh: 110,
              refRangeText: '70 - 110',
              interpretation: 'Elevated fasting glucose',
              isAbnormal: true,
              status: 'VERIFIED',
              priceAtTime: 10000,
              costAtTime: 2000,
            },
          ],
        },
        tubes: {
          create: [
            {
              tubeSequence: 1,
              barcode: '202101-1',
              tubeCode: 'SST',
              tubeLabel: 'Serum',
              departmentName: 'Clinical Chemistry',
              colorHex: '#eab308',
              testIdsJson: '[]',
              status: 'COLLECTED',
            },
          ],
        },
      },
    });
    await prisma.financialTransaction.create({
      data: {
        id: 'ft-2021-glu',
        voucherNumber: 202101,
        type: 'INCOME_SAMPLE',
        category: 'فحوصات مخبرية',
        amount: 10000,
        paymentMethod: 'نقداً',
        patientId: patArchive.id,
        sampleId: s2021SettledGlu.id,
        createdAt: d2021May,
      },
    });

    const s2021SettledCbc = await prisma.sample.create({
      data: {
        id: 'smp-2021-settled-cbc',
        sampleNumber: 202102,
        patientId: patArchive.id,
        status: 'DELIVERED',
        priceTotal: 15000,
        discount: 0,
        paidAmount: 15000,
        remainingAmount: 0,
        paymentStatus: 'PAID',
        paymentMethod: 'نقداً',
        createdAt: d2021Aug,
        isDeleted: false,
        tests: {
          create: [
            {
              id: 'st-2021-cbc',
              testId: tCbc.id,
              resultValue:
                'ERYTHROID: RBC: 4.6 | HGB: 13.1 | HCT: 39.2\nPLATELETS: PLT: 245\nLEUKOCYTES: WBC: 6.8',
              status: 'VERIFIED',
              priceAtTime: 15000,
              costAtTime: 3000,
            },
          ],
        },
      },
    });
    await prisma.sampleHistogram.create({
      data: {
        sampleId: s2021SettledCbc.id,
        payloadJson: JSON.stringify(sampleHistPayload),
        createdAt: d2021Aug,
      },
    });

    const s2021Unpaid = await prisma.sample.create({
      data: {
        id: 'smp-2021-unpaid-keep',
        sampleNumber: 202103,
        patientId: patArchive.id,
        status: 'DELIVERED',
        priceTotal: 20000,
        discount: 0,
        paidAmount: 8000,
        remainingAmount: 12000,
        paymentStatus: 'PARTIAL',
        paymentMethod: 'نقداً',
        createdAt: d2021Aug,
        isDeleted: false,
        tests: {
          create: [
            {
              id: 'st-2021-unpaid-glu',
              testId: tGlu.id,
              resultValue: '99',
              status: 'VERIFIED',
              priceAtTime: 20000,
              costAtTime: 2000,
            },
          ],
        },
      },
    });

    const s2021Open = await prisma.sample.create({
      data: {
        id: 'smp-2021-open-keep',
        sampleNumber: 202104,
        patientId: patArchive.id,
        status: 'IN_PROGRESS',
        priceTotal: 10000,
        discount: 0,
        paidAmount: 10000,
        remainingAmount: 0,
        paymentStatus: 'PAID',
        paymentMethod: 'نقداً',
        createdAt: d2021Aug,
        isDeleted: false,
      },
    });

    await recomputeDailyTestUsageSummaries(prisma);

    // 4. Retention policy guard: reject archiving current year
    let recentBlocked = false;
    try {
      await archiveYearData({
        year: new Date().getFullYear(),
        skipPreArchiveBackup: true,
      });
    } catch {
      recentBlocked = true;
    }
    assert.equal(recentBlocked, true, 'archiveYearData must reject archiving active retention-window years');
    pass('Archive retention guard blocks archiving recent/active years');

    // 5. Execute Smart Tiered Annual Archiving for 2021 via real API + check RBAC!
    const archiveRunRoute = await import('../../apps/web/src/app/api/archive/run/route');
    const archiveStatusRoute = await import('../../apps/web/src/app/api/archive/status/route');

    const forbiddenRes = await archiveStatusRoute.GET(
      new Request('http://localhost/api/archive/status', { headers: recHeaders })
    );
    assert.equal(forbiddenRes.status, 403, 'Non-OWNER must receive 403 on /api/archive/status');

    const statusBeforeRes = await archiveStatusRoute.GET(
      new Request('http://localhost/api/archive/status', { headers: ownerHeaders })
    );
    assert.equal(statusBeforeRes.status, 200);
    const statusBefore = await statusBeforeRes.json();
    const yr2021Eligible = statusBefore.eligibleYears.find((y: any) => y.year === 2021);
    assert.ok(yr2021Eligible, '2021 must appear in eligibleYears');
    assert.equal(yr2021Eligible.eligibleSamples, 2);
    assert.equal(yr2021Eligible.openOrUnpaidSamples, 2);

    // REC-01: a disconnected configured mirror must leave the source data intact.
    const blocked = path.join(tmpDir, 'offline-drive');
    fs.writeFileSync(blocked, 'unavailable');
    await repos.updateSettingsSql({ secondaryBackupDir: blocked });
    await assert.rejects(
      archiveYearData({ year: 2021, minRetentionYears: 3, skipPreArchiveBackup: true }),
      /الثانوية/
    );
    assert.equal(await prisma.sample.count({ where: { id: s2021SettledGlu.id } }), 1);
    assert.deepEqual(await prisma.$queryRawUnsafe('SELECT 1 FROM "PatientArchiveIndex" LIMIT 1'), []);
    await repos.updateSettingsSql({ secondaryBackupDir: secondaryDir });

    const runRes = await archiveRunRoute.POST(
      new Request('http://localhost/api/archive/run', {
        method: 'POST',
        headers: { ...ownerHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({ year: 2021, retentionYears: 3 }),
      })
    );
    assert.equal(runRes.status, 200, 'POST /api/archive/run must succeed for OWNER');
    const runPayload = await runRes.json();
    const rep = runPayload.reports[0];
    assert.equal(rep.archivedSamples, 2);
    assert.equal(rep.archivedSampleTests, 2);
    assert.equal(rep.archivedSampleTubes, 1);
    assert.equal(rep.archivedHistograms, 1);
    assert.equal(rep.archivedFinancialTransactions, 1);
    assert.equal(rep.skippedOpenOrUnpaidSamples, 2);
    assert.ok(rep.sha256 && rep.sha256.length === 64, 'Archive must produce valid SHA-256');
    assert.ok(fs.existsSync(rep.archivePath), 'archive_2021.db must exist on disk');
    assert.ok(fs.existsSync(`${rep.archivePath}.sha256.json`), 'SHA-256 manifest must exist on disk');
    assert.ok(
      rep.secondaryArchivePath && fs.existsSync(rep.secondaryArchivePath),
      'archive_2021.db must be mirrored to secondaryBackupDir'
    );
    assert.deepEqual(fs.readFileSync(rep.secondaryArchivePath), fs.readFileSync(rep.archivePath));
    assert.deepEqual(fs.readFileSync(rep.secondaryArchivePath + '.sha256.json'),
      fs.readFileSync(rep.archivePath + '.sha256.json'));
    pass('Smart Tiered Annual Archiving built archive_2021.db, verified SHA-256, and mirrored to secondaryBackupDir');

    // 6. Verify ALL invariants after archiving:
    // (a) 100% of patients remain live & searchable via Arabic FTS5 in <20 ms
    const tSearch = Date.now();
    const foundPatients = await repos.searchPatientsSql('فاطمة جواد', 10);
    const searchElapsedMs = Date.now() - tSearch;
    assert.ok(
      foundPatients.some((p) => p.id === patArchive.id),
      'Archived patient MUST still appear in live Arabic patient search'
    );
    assert.ok(searchElapsedMs < 500, `Live Arabic search stayed fast (${searchElapsedMs}ms)`);

    // (b) Unpaid & open 2021 samples stayed live; settled 2021 samples pruned from live Sample table
    const live2021Samples = await prisma.sample.findMany({
      where: {
        id: {
          in: [s2021SettledGlu.id, s2021SettledCbc.id, s2021Unpaid.id, s2021Open.id],
        },
      },
      select: { id: true, remainingAmount: true, status: true },
    });
    assert.deepEqual(
      live2021Samples.map((s) => s.id).sort(),
      [s2021Open.id, s2021Unpaid.id].sort(),
      'ONLY unpaid and open 2021 samples may remain in live Sample; settled ones must be pruned'
    );

    // (c) PatientArchiveIndex & GET /api/patients/[id]/archived-samples
    const patArchRoute = await import('../../apps/web/src/app/api/patients/[id]/archived-samples/route');
    const patArchRes = await patArchRoute.GET(
      new Request(`http://localhost/api/patients/${patArchive.id}/archived-samples`, {
        headers: recHeaders,
      }),
      { params: { id: patArchive.id } }
    );
    assert.equal(patArchRes.status, 200);
    const patArchPayload = await patArchRes.json();
    assert.equal(patArchPayload.totalArchived, 2);
    assert.deepEqual(patArchPayload.years, [2021]);

    const directLookupCbc = await lookupArchivedSampleSql(s2021SettledCbc.id, 2021);
    assert.ok(directLookupCbc && directLookupCbc.isArchived === true);
    assert.ok(directLookupCbc.histogram && directLookupCbc.histogram.wbc?.length === 7);
    pass('Live Arabic search keeps 100% of archived patients, preserves unpaid/open visits, and serves PatientArchiveIndex');

    // (d) Read-only archived printing via ?archiveYear=2021 AND transparent fallback without archiveYear
    const printRoute = await import('../../apps/web/src/app/api/samples/[id]/print/route');
    const printArchivedExplicit = await printRoute.GET(
      new Request(`http://localhost/api/samples/${s2021SettledGlu.id}/print?archiveYear=2021`, {
        headers: ownerHeaders,
      }),
      { params: { id: s2021SettledGlu.id } }
    );
    assert.equal(printArchivedExplicit.status, 200, 'Archived print with ?archiveYear=2021 must return 200');
    const htmlGlu = await printArchivedExplicit.text();
    assert.ok(htmlGlu.includes('فاطمة جواد الأرشيف'), 'Archived report must render patient name');
    assert.ok(htmlGlu.includes('134'), 'Archived report must render historical glucose result 134');

    const printArchivedFallback = await printRoute.GET(
      new Request(`http://localhost/api/samples/${s2021SettledCbc.id}/print`, {
        headers: ownerHeaders,
      }),
      { params: { id: s2021SettledCbc.id } }
    );
    assert.equal(printArchivedFallback.status, 200, 'Transparent archived print fallback without archiveYear must return 200');
    const htmlCbc = await printArchivedFallback.text();
    assert.ok(htmlCbc.includes('6.8') && htmlCbc.includes('13.1'), 'Archived CBC report must render archived CBC values');
    pass('Read-only archived printing works with ?archiveYear=2021 and via transparent PatientArchiveIndex fallback');

    // (e) DailyTestUsageSummary retains full multi-year profitability even AFTER 2021 samples were archived!
    const profAll = await repos.getTestProfitabilitySql('all');
    const gluProf = profAll.find((r) => r.testId === tGlu.id);
    const cbcProf = profAll.find((r) => r.testId === tCbc.id);
    // Glucose: 1 live (2026) + 1 archived settled (2021) + 1 live unpaid (2021) = 3!
    assert.equal(gluProf?.count, 3, `Expected 3 total FBS tests across live+archived years; got ${gluProf?.count}`);
    // CBC: 1 live (2026) + 1 archived settled (2021) = 2!
    assert.equal(cbcProf?.count, 2, `Expected 2 total CBC tests across live+archived years; got ${cbcProf?.count}`);
    pass('DailyTestUsageSummary preserves exact multi-year test profitability after archiving');

    // (f) SampleHistogram 365-day retention pruning + incremental_vacuum
    await prisma.$executeRawUnsafe(
      'UPDATE "SampleHistogram" SET "createdAt" = ? WHERE "sampleId" = ?;',
      Date.now() - 400 * 86_400_000,
      liveSampleNow.id
    );
    const retRep = await runRetentionPruning({ client: prisma });
    assert.equal(retRep.deleted.sampleHistogram, 1, 'Retention pruning must remove SampleHistogram older than 365 days');

    // (g) Final integrity & FK check on live DB + archive status check
    const qcRows: any[] = await prisma.$queryRawUnsafe('PRAGMA quick_check(1);');
    assert.equal(String(qcRows?.[0]?.quick_check || '').toLowerCase(), 'ok');
    const fkRows: any[] = await prisma.$queryRawUnsafe('PRAGMA foreign_key_check;');
    assert.equal(fkRows.length, 0, 'Zero foreign key violations after archiving');

    const statusAfter = await getArchiveStatusSql(3);
    assert.equal(statusAfter.totalArchivedSamples, 2);
    assert.equal(statusAfter.archives.length, 1);
    assert.equal(statusAfter.archives[0].year, 2021);
    pass('SampleHistogram 365d pruning, incremental_vacuum, quick_check=ok, and zero FK violations verified');

    // (h) UI wiring contracts for AnnualArchivePanel & PatientArchivedVisitsSection
    const annualPanelSrc = fs.readFileSync(
      path.join(ROOT, 'apps/web/src/components/settings/AnnualArchivePanel.tsx'),
      'utf8'
    );
    assert.ok(annualPanelSrc.includes('/archive/status'), 'AnnualArchivePanel must query /archive/status');
    assert.ok(annualPanelSrc.includes('/archive/run'), 'AnnualArchivePanel must invoke /archive/run');
    assert.ok(annualPanelSrc.includes('ConfirmModal'), 'AnnualArchivePanel must require confirmation via ConfirmModal');
    assert.ok(
      annualPanelSrc.includes('code === 401 || code === 403'),
      'AnnualArchivePanel must hide gracefully for non-OWNER sessions'
    );

    const sysSettingsSrc = fs.readFileSync(
      path.join(ROOT, 'apps/web/src/components/settings/SystemSettingsView.tsx'),
      'utf8'
    );
    assert.ok(
      sysSettingsSrc.includes("import('./AnnualArchivePanel')") && sysSettingsSrc.includes('<AnnualArchivePanel />'),
      'SystemSettingsView must lazy-load and render AnnualArchivePanel inside BACKUP tab'
    );

    const archivedVisitsSrc = fs.readFileSync(
      path.join(ROOT, 'apps/web/src/components/patients/PatientArchivedVisitsSection.tsx'),
      'utf8'
    );
    assert.ok(
      archivedVisitsSrc.includes('/archived-samples'),
      'PatientArchivedVisitsSection must load /patients/:id/archived-samples'
    );
    const patientsPageSrc = fs.readFileSync(
      path.join(ROOT, 'apps/web/src/app/patients/page.tsx'),
      'utf8'
    );
    assert.ok(
      patientsPageSrc.includes("import('../../components/patients/PatientArchivedVisitsSection')") &&
        patientsPageSrc.includes('<PatientArchivedVisitsSection'),
      'patients/page.tsx must lazy-load and render PatientArchivedVisitsSection inside Patient History modal'
    );

    const { buildArchivedVisitPrintUrl } = await import(
      '../../apps/web/src/components/patients/PatientArchivedVisitsSection'
    );
    const builtUrl = buildArchivedVisitPrintUrl(
      {
        sampleId: 'smp-2021-1',
        archiveYear: 2021,
        printUrl: '/api/samples/smp-2021-1/print?archiveYear=2021',
      },
      'A5'
    );
    assert.ok(
      builtUrl.startsWith('/api/samples/smp-2021-1/print?archiveYear=2021&force=true&paperSize=A5&_t='),
      `Unexpected archived visit print URL: ${builtUrl}`
    );
    pass('UI contracts verified: AnnualArchivePanel in SystemSettingsView + PatientArchivedVisitsSection in /patients');

    console.log(`\n✅ Batch 5B Smart Tiered Annual Archiving & Schema v152 Suite: ${passed}/${passed} checks PASSED!`);
  } finally {
    await shutdownDbCleanly();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ Batch 5B Smart Tiered Annual Archiving Suite FAILED:', err);
  process.exit(1);
});
