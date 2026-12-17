/**
 * Issue 3 Regression Suite: English-Only Clinical Sections, Manual Category Override & Print/Barcode Grouping
 *
 * Exercises real SQLite + `INITIAL_TESTS_CATALOG` + `updateTestSql` + `grouping.ts` +
 * `catalogOrdering.ts` + real `GET /api/samples/[id]/print` + real `GET /api/samples/[id]/barcode`.
 *
 * Run with: npx tsx tests/unit/issue3_englishSectionsAndOverride.test.ts
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '..', '..');
const ARABIC_CHAR_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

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
    ownTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-issue3-'));
    const dbPath = path.join(ownTmpDir, 'lab.db');
    process.env.LABRYO_DATA_DIR = ownTmpDir;
    process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000`;
    pushSchemaToTempDb(dbPath);
  }

  return { prevEnv, ownTmpDir };
}

function extractPrintSectionHeaders(html: string): string[] {
  const headers: string[] = [];
  const attrRegex = /<td[^>]*data-section-header="true"[^>]*>([\s\S]*?)<\/td>/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(html)) !== null) {
    const clean = match[1].replace(/<[^>]+>/g, '').trim();
    if (clean) headers.push(clean);
  }
  return headers;
}

function extractBarcodeDeptBadges(html: string): string[] {
  const badges: string[] = [];
  const regex = /<span class="dept-badge"[^>]*>([\s\S]*?)<\/span>/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    badges.push(match[1].replace(/<[^>]+>/g, '').trim());
  }
  return badges;
}

async function runTests() {
  console.log('==================================================================');
  console.log('🧪 ISSUE 3: ENGLISH SECTIONS, MANUAL OVERRIDE & PRINT/BARCODE SUITE');
  console.log('==================================================================\n');

  const { prevEnv, ownTmpDir } = bootstrapIsolatedEnv();

  const { INITIAL_TESTS_CATALOG } = await import('@lab-manager/data');
  const { groupTests, classifyTestCanonical } = await import('@lab-manager/domain');
  const { matchesReceptionCategory } = await import(
    '../../apps/web/src/widgets/unified-workspace/lib/catalogOrdering'
  );
  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const { ensureSqliteCatalogSynced } = await import('../../apps/web/src/lib/sqliteSync');
  const { updateTestSql } = await import('../../apps/web/src/lib/repos/catalogRepo');
  const { createPatientSql } = await import('../../apps/web/src/lib/repos/patientRepo');
  const { createSampleSql, saveSampleResultsSql } = await import('../../apps/web/src/lib/repos/sampleRepo');
  const { updateSettingsSql } = await import('../../apps/web/src/lib/repos/settingsLicenseRepo');
  const { GET: printGet } = await import('../../apps/web/src/app/api/samples/[id]/print/route');
  const { GET: barcodeGet } = await import('../../apps/web/src/app/api/samples/[id]/barcode/route');

  try {
    // 1. Assert ZERO Arabic characters in `category` across all entries of INITIAL_TESTS_CATALOG
    console.log(`▶ [1/5] Checking all ${INITIAL_TESTS_CATALOG.length} entries of INITIAL_TESTS_CATALOG for zero Arabic categories...`);
    assert.ok(INITIAL_TESTS_CATALOG.length >= 1300, `Expected full catalog (~1,371 tests), got ${INITIAL_TESTS_CATALOG.length}`);
    const arabicEntries = INITIAL_TESTS_CATALOG.filter(
      (t: any) => typeof t?.category === 'string' && ARABIC_CHAR_REGEX.test(t.category)
    );
    assert.strictEqual(
      arabicEntries.length,
      0,
      `Found ${arabicEntries.length} catalog entries with Arabic category: ${arabicEntries.slice(0, 5).map((e: any) => `${e.id}:${e.category}`).join(', ')}`
    );
    console.log(`   ✅ All ${INITIAL_TESTS_CATALOG.length} catalog entries have clean English-only categories`);

    // 2. Seed SQLite DB, attach legacy specialtyId/groupId to canonical t-fbs, then update category -> 'Thyroid & Hormones'
    console.log('▶ [2/5] Updating canonical t-fbs (with legacy specialtyId/groupId) to "Thyroid & Hormones" via updateTestSql...');
    await initDbWAL();
    await ensureSqliteCatalogSynced(prisma);

    await prisma.specialty.upsert({
      where: { id: 'spec-chemistry' },
      update: { nameEn: 'Clinical Chemistry', nameAr: null },
      create: { id: 'spec-chemistry', nameEn: 'Clinical Chemistry', nameAr: null, sortOrder: 1 },
    });
    await prisma.testGroup.upsert({
      where: { id: 'grp-diabetes' },
      update: { specialtyId: 'spec-chemistry', nameEn: 'Diabetic Profile', nameAr: null },
      create: { id: 'grp-diabetes', specialtyId: 'spec-chemistry', nameEn: 'Diabetic Profile', nameAr: null, sortOrder: 1 },
    });
    await prisma.testCatalog.update({
      where: { id: 't-fbs' },
      data: { specialtyId: 'spec-chemistry', groupId: 'grp-diabetes' },
    });

    const updatedFbs = await updateTestSql('t-fbs', { category: 'Thyroid & Hormones' });
    assert.ok(updatedFbs, 'updateTestSql("t-fbs") must return updated test');
    assert.strictEqual(updatedFbs.specialtyId, null, 'Explicit category change must clear stale specialtyId to null');
    assert.strictEqual(updatedFbs.groupId, null, 'Explicit category change must clear stale groupId to null');
    assert.strictEqual(updatedFbs.category, 'Thyroid & Hormones');
    assert.strictEqual(updatedFbs.categoryUserEdited, true, 'Updated test must carry categoryUserEdited === true');
    console.log('   ✅ updateTestSql cleared legacy specialtyId/groupId and locked categoryUserEdited=true');

    // 3. Assert groupTests('specialty'), groupTests('category'), and matchesReceptionCategory collision-free behavior
    console.log('▶ [3/5] Verifying groupTests (specialty & category) and collision-free reception category mappings...');
    const groupedSpecialty = groupTests([updatedFbs], 'specialty');
    assert.strictEqual(groupedSpecialty.sections.length, 1, 'Edited FBS must produce 1 section in specialty grouping');
    assert.strictEqual(
      groupedSpecialty.sections[0].nameEn,
      'Thyroid & Hormones',
      `Expected specialty section "Thyroid & Hormones", got "${groupedSpecialty.sections[0].nameEn}"`
    );

    const groupedCategory = groupTests([updatedFbs], 'category');
    assert.strictEqual(groupedCategory.sections.length, 1, 'Edited FBS must produce 1 section in category grouping');
    assert.strictEqual(
      groupedCategory.sections[0].nameEn,
      'Thyroid & Hormones',
      `Expected category section "Thyroid & Hormones", got "${groupedCategory.sections[0].nameEn}"`
    );

    assert.strictEqual(matchesReceptionCategory(updatedFbs, 'HORMONES'), true, 'Edited FBS must match HORMONES');
    assert.strictEqual(matchesReceptionCategory(updatedFbs, 'BIOCHEMISTRY'), false, 'Edited FBS must NOT match BIOCHEMISTRY');

    const lipidTest = { id: 'qa-lipid', name: 'Total Cholesterol', code: 'CHOL', category: 'Lipid Profile & Cardiac' };
    assert.strictEqual(matchesReceptionCategory(lipidTest, 'BIOCHEMISTRY'), true, '"Lipid Profile & Cardiac" must map to BIOCHEMISTRY');
    assert.strictEqual(matchesReceptionCategory(lipidTest, 'HEMATOLOGY'), false, '"Lipid Profile & Cardiac" must NOT map to HEMATOLOGY');

    const bloodBankTest = { id: 'qa-bb', name: 'Major Cross Match', code: 'XM-MAJ', category: 'Blood Bank' };
    assert.strictEqual(matchesReceptionCategory(bloodBankTest, 'BLOOD_BANK'), true, '"Blood Bank" must map to BLOOD_BANK');
    assert.strictEqual(matchesReceptionCategory(bloodBankTest, 'HEMATOLOGY'), false, '"Blood Bank" must NOT map to HEMATOLOGY');
    assert.strictEqual(
      classifyTestCanonical(bloodBankTest).specialtyId,
      'spec-bloodbank',
      '"Blood Bank" must classify to spec-bloodbank (NOT spec-hematology)'
    );
    console.log('   ✅ groupTests, matchesReceptionCategory & classifyTestCanonical all collision-free');

    // 4. Real GET /api/samples/[id]/print in BOTH groupingStyle='specialty' and groupingStyle='category'
    console.log('▶ [4/5] Rendering real GET /api/samples/[id]/print in specialty & category modes...');
    const patient = await createPatientSql({
      name: 'سارة علي محمود',
      phone: '07719998877',
      age: 29,
      gender: 'FEMALE',
    });
    const sample = await createSampleSql({
      patientId: patient.id,
      testIds: ['t-fbs'],
      paidAmount: 5000,
    });
    await saveSampleResultsSql(sample.id, {
      tests: [{ id: sample.tests[0].id, resultValue: '91' }],
      markReady: true,
    });

    for (const style of ['specialty', 'category'] as const) {
      await updateSettingsSql({
        labName: 'QA English Sections Lab',
        groupByCategory: true,
        groupingStyle: style,
        isConfigured: true,
      });
      const res = await printGet(
        new Request(`http://127.0.0.1:3000/api/samples/${sample.id}/print`),
        { params: { id: sample.id } }
      );
      assert.strictEqual(res.status, 200, `Print route (${style}) must return 200`);
      const html = await res.text();
      const headers = extractPrintSectionHeaders(html);
      assert.ok(headers.length > 0, `Print route (${style}) must render at least one section header`);
      assert.ok(
        headers.some((h) => h.includes('Thyroid &amp; Hormones') || h.includes('Thyroid & Hormones')),
        `Print route (${style}) must render "Thyroid & Hormones" header; got headers: ${JSON.stringify(headers)}`
      );
      const arabicHeaders = headers.filter((h) => ARABIC_CHAR_REGEX.test(h));
      assert.strictEqual(
        arabicHeaders.length,
        0,
        `Print route (${style}) must have ZERO Arabic section headers; got: ${JSON.stringify(arabicHeaders)}`
      );
    }
    console.log('   ✅ Print route rendered "Thyroid & Hormones" with ZERO Arabic section headers in both modes');

    // 5. Real GET /api/samples/[id]/barcode -> ZERO Arabic department labels
    console.log('▶ [5/5] Calling real GET /api/samples/[id]/barcode and checking zero Arabic department badges...');
    const barcodeRes = await barcodeGet(
      new Request(`http://127.0.0.1:3000/api/samples/${sample.id}/barcode`),
      { params: { id: sample.id } }
    );
    assert.strictEqual(barcodeRes.status, 200, 'Barcode route must return 200');
    const barcodeHtml = await barcodeRes.text();
    const deptBadges = extractBarcodeDeptBadges(barcodeHtml);
    assert.ok(deptBadges.length > 0, 'Barcode HTML must contain at least one .dept-badge');
    assert.ok(
      deptBadges.some((b) => b.includes('Thyroid &amp; Hormones') || b.includes('Thyroid & Hormones')),
      `Barcode dept badge must reflect user-edited "Thyroid & Hormones"; got: ${JSON.stringify(deptBadges)}`
    );
    const arabicDeptBadges = deptBadges.filter((b) => ARABIC_CHAR_REGEX.test(b));
    assert.strictEqual(
      arabicDeptBadges.length,
      0,
      `Barcode HTML must have ZERO Arabic department badges; got: ${JSON.stringify(arabicDeptBadges)}`
    );
    console.log(`   ✅ Barcode route rendered English department badge (${deptBadges.join(', ')}) with zero Arabic labels`);

    console.log('\n==================================================================');
    console.log('✅ ALL 5/5 ISSUE 3 ASSERTIONS PASSED!');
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
    console.error('\n❌ ISSUE 3 TEST FAILED:', err);
    process.exit(1);
  });
