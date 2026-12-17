/**
 * Issue 2 Regression Suite: Soft-Delete Preservation, Re-Add Protection & Verbatim Custom Range Printing
 *
 * Exercises real SQLite + `deleteTestSql` + `createTestSql` + `ensureSqliteCatalogSynced` +
 * real `GET /api/samples/[id]/print` HTTP route handler returning full HTML.
 *
 * Run with: npx tsx tests/unit/issue2_deleteReaddVerbatimPrint.test.ts
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '..', '..');

function pushSchemaToTempDb(dbPath: string): void {
  const prismaCli = require.resolve('prisma/build/index.js');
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

function bootstrapIsolatedEnv() {
  const prevEnv = {
    LABRYO_DATA_DIR: process.env.LABRYO_DATA_DIR,
    DATABASE_URL: process.env.DATABASE_URL,
    LAB_LAN_CLIENT_MODE: process.env.LAB_LAN_CLIENT_MODE,
    LAB_DISABLE_DB_LOCK: process.env.LAB_DISABLE_DB_LOCK,
    NEXT_PHASE: process.env.NEXT_PHASE,
  };

  delete process.env.LAB_LAN_CLIENT_MODE;
  delete process.env.LAB_DISABLE_DB_LOCK;
  delete process.env.NEXT_PHASE;

  const hasRunnerDb =
    typeof process.env.DATABASE_URL === 'string' &&
    process.env.DATABASE_URL.includes('isolated.db') &&
    typeof process.env.LABRYO_DATA_DIR === 'string' &&
    process.env.LABRYO_DATA_DIR.length > 0;

  let ownTmpDir: string | null = null;
  if (!hasRunnerDb) {
    ownTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-issue2-'));
    const dbPath = path.join(ownTmpDir, 'lab.db');
    process.env.LABRYO_DATA_DIR = ownTmpDir;
    process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000`;
    pushSchemaToTempDb(dbPath);
  }

  return { prevEnv, ownTmpDir };
}

async function runTests() {
  console.log('==================================================================');
  console.log('🧪 ISSUE 2: SOFT-DELETE, RE-ADD & VERBATIM CUSTOM RANGE PRINT SUITE');
  console.log('==================================================================\n');

  const { prevEnv, ownTmpDir } = bootstrapIsolatedEnv();

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const { ensureSqliteCatalogSynced } = await import('../../apps/web/src/lib/sqliteSync');
  const {
    createTestSql,
    deleteTestSql,
    getUserDeletedIds,
    invalidateCatalogRepoCache,
  } = await import('../../apps/web/src/lib/repos/catalogRepo');
  const { createPatientSql } = await import('../../apps/web/src/lib/repos/patientRepo');
  const { createSampleSql, saveSampleResultsSql } = await import('../../apps/web/src/lib/repos/sampleRepo');
  const { updateSettingsSql } = await import('../../apps/web/src/lib/repos/settingsLicenseRepo');
  const { GET: printGet } = await import('../../apps/web/src/app/api/samples/[id]/print/route');

  try {
    await initDbWAL();
    await ensureSqliteCatalogSynced(prisma);
    await updateSettingsSql({
      labName: 'QA Verbatim Clinical Lab',
      showReferenceRanges: true,
      printRangeScope: 'ALL',
      groupByCategory: true,
      groupingStyle: 'category',
      isConfigured: true,
    });

    const canonicalFbs = await prisma.testCatalog.findUnique({ where: { id: 't-fbs' } });
    assert.ok(canonicalFbs, 'Canonical t-fbs must exist after catalog sync');

    // 1. Create a historical sample with canonical FBS (`t-fbs`) and save result
    console.log('▶ [1/5] Creating historical sample with canonical t-fbs and saving result...');
    const patient = await createPatientSql({
      name: 'علي حسن كاظم',
      phone: '07701234567',
      age: 35,
      gender: 'MALE',
    });

    const histSample = await createSampleSql({
      patientId: patient.id,
      testIds: ['t-fbs'],
      paidAmount: 5000,
    });
    const histStId = histSample.tests[0].id;
    await saveSampleResultsSql(histSample.id, {
      tests: [{ id: histStId, resultValue: '92' }],
      markReady: true,
    });

    // 2. Delete `t-fbs` via deleteTestSql -> soft-delete + userDeletedIds + historical SampleTest intact
    console.log('▶ [2/5] Deleting t-fbs via deleteTestSql and verifying soft-delete + historical SampleTest preservation...');
    const deletedOk = await deleteTestSql('t-fbs');
    assert.strictEqual(deletedOk, true, 'deleteTestSql("t-fbs") must return true');

    const dbFbsAfterDel = await prisma.testCatalog.findUnique({ where: { id: 't-fbs' } });
    assert.ok(dbFbsAfterDel, 'Soft-deleted t-fbs row must remain in TestCatalog');
    assert.strictEqual(dbFbsAfterDel!.active, false, 't-fbs must have active === false after deleteTestSql');

    const deletedIds = await getUserDeletedIds(prisma);
    assert.ok(deletedIds.has('t-fbs'), 'SystemKV catalog:userDeletedIds must contain "t-fbs"');

    const histRowStillExists = await prisma.sampleTest.findUnique({ where: { id: histStId } });
    assert.ok(histRowStillExists, 'Historical SampleTest row MUST still exist after deleting catalog test');
    assert.strictEqual(histRowStillExists!.resultValue, '92', 'Historical SampleTest resultValue must remain intact');
    console.log('   ✅ Soft-delete preserved historical SampleTest and recorded t-fbs in catalog:userDeletedIds');

    // 3. Re-add custom FBS (multi-bracket verbatim structured ranges) & custom TSH (text-only refRangeText, referenceRanges: [])
    console.log('▶ [3/5] Re-adding custom FBS (verbatim structured ranges) and custom TSH (text-only range)...');
    const canonicalTsh = await prisma.testCatalog.findFirst({ where: { code: 'TSH', active: true } });
    if (canonicalTsh) {
      await deleteTestSql(canonicalTsh.id);
    }

    const customFbs = await createTestSql({
      name: 'Fasting Blood Sugar',
      code: 'FBS',
      category: 'Clinical Chemistry & Diabetes',
      price: 6000,
      unit: 'mg/dL',
      referenceRanges: [
        {
          id: 'new_r_1',
          label: 'صائم - بالغين',
          sex: 'any',
          ageMin: 18,
          ageMax: 120,
          ageUnit: 'years',
          text: '0.50 - 1.20 (دقيق)',
          low: 0.5,
          high: 1.2,
          isUserEdited: true,
        },
        {
          id: 'new_r_2',
          label: 'أطفال - مخصّص',
          sex: 'any',
          ageMin: 0,
          ageMax: 17,
          ageUnit: 'years',
          text: '0.30 - 0.90 (أطفال)',
          low: 0.3,
          high: 0.9,
          isUserEdited: true,
        },
      ],
    });
    assert.notStrictEqual(customFbs.id, 't-fbs', 'Re-added FBS must receive a fresh ID, keeping historical t-fbs untouched');

    const customTsh = await createTestSql({
      name: 'Thyroid Stimulating Hormone',
      code: 'TSH',
      category: 'Thyroid & Hormones',
      price: 15000,
      unit: 'uIU/mL',
      refRangeText: '< 2.50 (مخصّص)',
      referenceRanges: [],
    });
    assert.strictEqual(customTsh.refRangeText, '< 2.50 (مخصّص)');
    assert.strictEqual(customTsh.referenceRanges.length, 0);

    // 4. Force real full ensureSqliteCatalogSynced reconciliation -> t-fbs NOT resurrected, custom ranges NOT overwritten
    console.log('▶ [4/5] Running ensureSqliteCatalogSynced() and verifying deletion lock & range immutability...');
    await prisma.systemKV.deleteMany({ where: { key: 'catalog:rangesSyncVersion' } });
    // Pass a Proxy around prisma so `db === prisma` in-memory version memo is bypassed and real SQL reconciliation runs
    const prismaProxy = new Proxy(prisma, {});
    await ensureSqliteCatalogSynced(prismaProxy);
    // Also invoke default signature for completeness
    await ensureSqliteCatalogSynced();
    invalidateCatalogRepoCache();

    const fbsOldAfterSync = await prisma.testCatalog.findUnique({ where: { id: 't-fbs' } });
    assert.strictEqual(fbsOldAfterSync?.active, false, 'ensureSqliteCatalogSynced MUST NOT resurrect deleted t-fbs as active');

    const fbsNewAfterSync = await prisma.testCatalog.findUnique({
      where: { id: customFbs.id },
      include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } },
    });
    assert.ok(fbsNewAfterSync, 'Re-added custom FBS must persist after catalog sync');
    assert.strictEqual(fbsNewAfterSync!.referenceRanges.length, 2);
    assert.strictEqual(fbsNewAfterSync!.referenceRanges[0].text, '0.50 - 1.20 (دقيق)');
    assert.strictEqual(fbsNewAfterSync!.referenceRanges[0].label, 'صائم - بالغين');

    const tshNewAfterSync = await prisma.testCatalog.findUnique({
      where: { id: customTsh.id },
      include: { referenceRanges: true },
    });
    assert.ok(tshNewAfterSync, 'Re-added custom TSH must persist after catalog sync');
    assert.strictEqual(tshNewAfterSync!.refRangeText, '< 2.50 (مخصّص)');
    assert.strictEqual(tshNewAfterSync!.referenceRanges.length, 0, 'Catalog sync MUST NOT inject canonical TSH structured ranges onto custom text-only TSH');
    console.log('   ✅ Catalog sync respected catalog:userDeletedIds and preserved custom FBS & TSH ranges');

    // 5. Create new sample with re-added FBS & TSH, enter results (1.8 for FBS, 1.2 for TSH), call real GET /api/samples/[id]/print
    console.log('▶ [5/5] Calling real GET /api/samples/[id]/print and verifying verbatim text, High flag, no factory 70-100 & printRangeScope...');
    const newSample = await createSampleSql({
      patientId: patient.id,
      testIds: [customFbs.id, customTsh.id],
      paidAmount: 21000,
      allowDuplicate: true,
    });

    const fbsSt = newSample.tests.find((t: any) => t.testId === customFbs.id);
    const tshSt = newSample.tests.find((t: any) => t.testId === customTsh.id);
    assert.ok(fbsSt && tshSt, 'New sample must include both re-added FBS and TSH');

    await saveSampleResultsSql(newSample.id, {
      tests: [
        { id: fbsSt.id, resultValue: '1.8' },
        { id: tshSt.id, resultValue: '1.2' },
      ],
      markReady: true,
    });

    // 5a. printRangeScope = 'ALL'
    await updateSettingsSql({ printRangeScope: 'ALL' });
    const printAllRes = await printGet(
      new Request(`http://127.0.0.1:3000/api/samples/${newSample.id}/print`),
      { params: { id: newSample.id } }
    );
    assert.strictEqual(printAllRes.status, 200, 'GET /api/samples/[id]/print must return 200');
    const htmlAll = await printAllRes.text();

    assert.ok(htmlAll.includes('0.50 - 1.20 (دقيق)'), 'Rendered HTML must contain exact verbatim FBS range "0.50 - 1.20 (دقيق)"');
    assert.ok(htmlAll.includes('صائم - بالغين'), 'Rendered HTML must contain exact verbatim FBS label "صائم - بالغين"');
    assert.ok(
      htmlAll.includes('&lt; 2.50 (مخصّص)') || htmlAll.includes('< 2.50 (مخصّص)'),
      'Rendered HTML must contain exact verbatim TSH text-only range "< 2.50 (مخصّص)"'
    );
    assert.ok(
      htmlAll.includes('0.30 - 0.90 (أطفال)') && htmlAll.includes('أطفال - مخصّص'),
      'printRangeScope="ALL" must display all custom brackets including children bracket'
    );
    // High flag check for 1.8 > 1.2 (red #dc2626 + up arrow ▲ or ↑)
    assert.ok(
      htmlAll.includes('#dc2626') && (htmlAll.includes('▲') || htmlAll.includes('↑')),
      'Rendered HTML must show High flag/arrow for FBS result 1.8 > 1.2'
    );
    // Factory FBS ranges must NOT leak into printed HTML
    assert.ok(!htmlAll.includes('70 - 100'), 'Old factory FBS range "70 - 100" must NOT appear in rendered HTML');
    assert.ok(!htmlAll.includes('70 - 99'), 'Old factory FBS range "70 - 99" must NOT appear in rendered HTML');

    // 5b. printRangeScope = 'APPLICABLE_ONLY' (patient age is 35 -> adult bracket only)
    await updateSettingsSql({ printRangeScope: 'APPLICABLE_ONLY' });
    const printAppRes = await printGet(
      new Request(`http://127.0.0.1:3000/api/samples/${newSample.id}/print`),
      { params: { id: newSample.id } }
    );
    assert.strictEqual(printAppRes.status, 200);
    const htmlApp = await printAppRes.text();

    assert.ok(
      htmlApp.includes('0.50 - 1.20 (دقيق)') && htmlApp.includes('صائم - بالغين'),
      'printRangeScope="APPLICABLE_ONLY" must keep matching adult bracket for 35y patient'
    );
    assert.ok(
      !htmlApp.includes('0.30 - 0.90 (أطفال)'),
      'printRangeScope="APPLICABLE_ONLY" must omit non-matching pediatric bracket (0-17y) for 35y patient'
    );
    assert.ok(
      htmlApp.includes('&lt; 2.50 (مخصّص)') || htmlApp.includes('< 2.50 (مخصّص)'),
      'printRangeScope="APPLICABLE_ONLY" must still show verbatim text-only TSH range'
    );
    console.log('   ✅ Verbatim ranges, High arrow, zero factory leakage, and ALL vs APPLICABLE_ONLY verified');

    console.log('\n==================================================================');
    console.log('✅ ALL 5/5 ISSUE 2 ASSERTIONS PASSED!');
    console.log('==================================================================');
  } finally {
    await shutdownDbCleanly().catch(() => {});
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (ownTmpDir) {
      try {
        fs.rmSync(ownTmpDir, { recursive: true, force: true });
      } catch {}
    }
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('\n❌ ISSUE 2 TEST FAILED:', err);
    process.exit(1);
  });
