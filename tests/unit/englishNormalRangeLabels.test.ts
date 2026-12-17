/**
 * Regression Suite: English Normal Range Category Labels (Default Print + Range Editor)
 *
 * Ensures that:
 * 1. Standard Arabic demographic/category labels ("للرجال", "للنساء", "رجال", "نساء", "أطفال",
 *    "للجميع", "المعدل الطبيعي العام", "رجال (Male)", "نساء (Female)") normalize to English
 *    ("Male", "Female", "Children", "General") across domain resolution, UI views, and printing.
 * 2. Generic placeholder labels ("General", "للجميع", "المعدل الطبيعي العام") are omitted from
 *    printed Normal Range strings instead of printing "للجميع: ...".
 * 3. Even when a test has `isUserEdited: true` with legacy Arabic presets ("للرجال", "للنساء"),
 *    the printed result report displays "Male" / "Female" in English, while custom free-text labels
 *    like "صائم - بالغين" remain verbatim.
 * 4. ReferenceRangesEditor and Settings catalog range modal insert English labels when clicking
 *    category templates or selecting Male/Female.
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
    ownTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-eng-ranges-'));
    const dbPath = path.join(ownTmpDir, 'lab.db');
    process.env.LABRYO_DATA_DIR = ownTmpDir;
    process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000`;
    pushSchemaToTempDb(dbPath);
  }

  return { prevEnv, ownTmpDir };
}

async function runTests() {
  console.log('==================================================================');
  console.log('🧪 ENGLISH NORMAL RANGE LABELS & EDITOR REGRESSION SUITE');
  console.log('==================================================================\n');

  // 1. Domain normalization unit checks
  const {
    isGenericReferenceRangeLabel,
    normalizeStandardRangeLabelToEnglish,
    normalizeStandardRangeLineToEnglish,
    resolveDynamicReferenceRange,
  } = await import('../../packages/domain/src/rangeClassification');

  assert.strictEqual(normalizeStandardRangeLabelToEnglish('للرجال'), 'Male');
  assert.strictEqual(normalizeStandardRangeLabelToEnglish('رجال'), 'Male');
  assert.strictEqual(normalizeStandardRangeLabelToEnglish('رجال (Male)'), 'Male');
  assert.strictEqual(normalizeStandardRangeLabelToEnglish('للذكور'), 'Male');
  assert.strictEqual(normalizeStandardRangeLabelToEnglish('للنساء'), 'Female');
  assert.strictEqual(normalizeStandardRangeLabelToEnglish('نساء'), 'Female');
  assert.strictEqual(normalizeStandardRangeLabelToEnglish('نساء (Female)'), 'Female');
  assert.strictEqual(normalizeStandardRangeLabelToEnglish('للإناث'), 'Female');
  assert.strictEqual(normalizeStandardRangeLabelToEnglish('للأطفال'), 'Children');
  assert.strictEqual(normalizeStandardRangeLabelToEnglish('أطفال'), 'Children');
  assert.strictEqual(normalizeStandardRangeLabelToEnglish('حديثي الولادة'), 'Newborn');
  assert.strictEqual(normalizeStandardRangeLabelToEnglish('رضع'), 'Infants');
  assert.strictEqual(normalizeStandardRangeLabelToEnglish('كبار السن'), 'Elderly');
  assert.strictEqual(normalizeStandardRangeLabelToEnglish('حوامل'), 'Pregnant');
  assert.strictEqual(normalizeStandardRangeLabelToEnglish('غير حوامل'), 'Non-pregnant');
  assert.strictEqual(normalizeStandardRangeLabelToEnglish('للجميع'), 'General');
  assert.strictEqual(normalizeStandardRangeLabelToEnglish('المعدل الطبيعي العام'), 'General');
  assert.strictEqual(normalizeStandardRangeLabelToEnglish('فئة 2'), 'Category 2');
  // Preserve custom free-text labels verbatim
  assert.strictEqual(normalizeStandardRangeLabelToEnglish('صائم - بالغين'), 'صائم - بالغين');
  assert.strictEqual(normalizeStandardRangeLabelToEnglish('أطفال - مخصّص'), 'أطفال - مخصّص');

  assert.strictEqual(isGenericReferenceRangeLabel('General'), true);
  assert.strictEqual(isGenericReferenceRangeLabel('للجميع'), true);
  assert.strictEqual(isGenericReferenceRangeLabel('المعدل الطبيعي العام'), true);
  assert.strictEqual(isGenericReferenceRangeLabel('Male'), false);
  assert.strictEqual(isGenericReferenceRangeLabel('Female'), false);

  assert.strictEqual(normalizeStandardRangeLineToEnglish('للرجال: 13 - 17'), 'Male: 13 - 17');
  assert.strictEqual(normalizeStandardRangeLineToEnglish('للنساء: 12 - 15'), 'Female: 12 - 15');
  assert.strictEqual(normalizeStandardRangeLineToEnglish('للجميع: 70 - 100'), '70 - 100');
  assert.strictEqual(normalizeStandardRangeLineToEnglish('< 2.50 (مخصّص)'), '< 2.50 (مخصّص)');

  const resolvedMale = resolveDynamicReferenceRange(
    {
      referenceRanges: [
        { label: 'للرجال', sex: 'M', low: 13, high: 17, text: '13 - 17' },
        { label: 'للنساء', sex: 'F', low: 12, high: 15, text: '12 - 15' },
      ],
    },
    { gender: 'MALE', age: 30 },
    '14.5'
  );
  assert.strictEqual(resolvedMale.matchedLabel, 'Male');
  assert.strictEqual(resolvedMale.text, 'Male (13 - 17)');

  const resolvedGeneral = resolveDynamicReferenceRange(
    {
      referenceRanges: [
        { label: 'المعدل الطبيعي العام', sex: 'any', low: 70, high: 100, text: '70 - 100' },
      ],
    },
    { gender: 'MALE', age: 30 },
    '85'
  );
  assert.strictEqual(resolvedGeneral.matchedLabel, null);
  assert.strictEqual(resolvedGeneral.text, '70 - 100');
  console.log('✅ [1/4] Domain label normalization & dynamic range resolution verified');

  // 2. Editor & Catalog source contract checks
  const editorSrc = fs.readFileSync(
    path.join(ROOT, 'apps', 'web', 'src', 'components', 'catalog', 'ReferenceRangesEditor.tsx'),
    'utf8'
  );
  assert.ok(editorSrc.includes("label: 'Male'"), 'ReferenceRangesEditor mf/mfc template must set label: Male');
  assert.ok(editorSrc.includes("label: 'Female'"), 'ReferenceRangesEditor mf/mfc template must set label: Female');
  assert.ok(editorSrc.includes("label: 'Children'"), 'ReferenceRangesEditor mfc template must set label: Children');
  assert.ok(editorSrc.includes("label: 'General'"), 'ReferenceRangesEditor all template must set label: General');
  assert.ok(!editorSrc.includes("label: 'رجال'"), 'ReferenceRangesEditor must NOT insert Arabic label "رجال"');
  assert.ok(!editorSrc.includes("label: 'نساء'"), 'ReferenceRangesEditor must NOT insert Arabic label "نساء"');
  assert.ok(!editorSrc.includes("label: 'للجميع'"), 'ReferenceRangesEditor must NOT insert Arabic label "للجميع"');

  const catalogDataSrc = fs.readFileSync(
    path.join(ROOT, 'packages', 'data', 'src', 'catalog', 'catalogData.ts'),
    'utf8'
  );
  assert.ok(!catalogDataSrc.includes('"label": "المعدل الطبيعي العام"'), 'catalogData must not contain Arabic generic label');
  assert.ok(!catalogDataSrc.includes('"label": "رجال (Male)"'), 'catalogData must not contain Arabic Male label');
  assert.ok(!catalogDataSrc.includes('"label": "نساء (Female)"'), 'catalogData must not contain Arabic Female label');
  console.log('✅ [2/4] ReferenceRangesEditor & catalogData English label contracts verified');

  // 3. translateRefRangeToEnglish checks
  const { translateRefRangeToEnglish } = await import(
    '../../apps/web/src/app/api/samples/[id]/print/PrintBody'
  );
  assert.strictEqual(translateRefRangeToEnglish('للرجال: 13 - 17'), 'Male: 13 - 17');
  assert.strictEqual(translateRefRangeToEnglish('للنساء: 12 - 15'), 'Female: 12 - 15');
  assert.strictEqual(translateRefRangeToEnglish('رجال (Male)'), 'Male');
  assert.strictEqual(translateRefRangeToEnglish('نساء (Female)'), 'Female');
  assert.strictEqual(translateRefRangeToEnglish('المعدل الطبيعي العام'), '');
  console.log('✅ [3/4] translateRefRangeToEnglish verified');

  // 4. Full HTTP print integration test with legacy Arabic user-edited ranges
  const { prevEnv, ownTmpDir } = bootstrapIsolatedEnv();
  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const { createTestSql } = await import('../../apps/web/src/lib/repos/catalogRepo');
  const { createPatientSql } = await import('../../apps/web/src/lib/repos/patientRepo');
  const { createSampleSql, saveSampleResultsSql } = await import('../../apps/web/src/lib/repos/sampleRepo');
  const { updateSettingsSql } = await import('../../apps/web/src/lib/repos/settingsLicenseRepo');
  const { GET: printGet } = await import('../../apps/web/src/app/api/samples/[id]/print/route');

  try {
    await initDbWAL();
    await updateSettingsSql({
      labName: 'QA English Ranges Lab',
      showReferenceRanges: true,
      printRangeScope: 'ALL',
      groupByCategory: true,
      groupingStyle: 'category',
      isConfigured: true,
    });

    const patient = await createPatientSql({
      name: 'Ahmed Ali',
      phone: '07709998877',
      age: 32,
      gender: 'MALE',
    });

    const legacyEditedTest = await createTestSql({
      name: 'Serum Iron Custom',
      code: 'FE_ENG_TEST',
      category: 'Clinical Chemistry & Diabetes',
      price: 10000,
      unit: 'ug/dL',
      referenceRanges: [
        {
          id: 'fe-m',
          label: 'للرجال',
          sex: 'M',
          ageMin: 18,
          ageMax: null,
          ageUnit: 'years',
          low: 65,
          high: 175,
          text: '65 - 175',
          isUserEdited: true,
        },
        {
          id: 'fe-f',
          label: 'للنساء',
          sex: 'F',
          ageMin: 18,
          ageMax: null,
          ageUnit: 'years',
          low: 50,
          high: 170,
          text: '50 - 170',
          isUserEdited: true,
        },
      ],
    });

    const legacyFreeTextTest = await createTestSql({
      name: 'Uric Acid Legacy Text',
      code: 'UA_ENG_TEST',
      category: 'Clinical Chemistry & Diabetes',
      price: 8000,
      unit: 'mg/dL',
      refRangeText: 'للرجال: 3.4 - 7.0 | للنساء: 2.4 - 6.0',
      referenceRanges: [],
    });

    const legacyGenericTest = await createTestSql({
      name: 'Glucose Generic Label',
      code: 'GLU_ENG_TEST',
      category: 'Clinical Chemistry & Diabetes',
      price: 5000,
      unit: 'mg/dL',
      referenceRanges: [
        {
          id: 'glu-all',
          label: 'للجميع',
          sex: 'any',
          ageMin: 0,
          ageMax: null,
          ageUnit: 'years',
          low: 70,
          high: 100,
          text: '70 - 100',
          isUserEdited: true,
        },
      ],
    });

    const sample = await createSampleSql({
      patientId: patient.id,
      testIds: [legacyEditedTest.id, legacyFreeTextTest.id, legacyGenericTest.id],
      paidAmount: 23000,
      allowDuplicate: true,
    });

    await saveSampleResultsSql(sample.id, {
      tests: sample.tests.map((st: any) => ({ id: st.id, resultValue: '90' })),
      markReady: true,
    });

    const res = await printGet(
      new Request(`http://127.0.0.1:3000/api/samples/${sample.id}/print`),
      { params: { id: sample.id } }
    );
    assert.strictEqual(res.status, 200);
    const html = await res.text();

    assert.ok(html.includes('Male:'), 'Printed Normal Range must display "Male:" in English');
    assert.ok(html.includes('Female:'), 'Printed Normal Range must display "Female:" in English');
    assert.ok(html.includes('65 - 175'), 'Printed Normal Range must contain Male values 65 - 175');
    assert.ok(html.includes('50 - 170'), 'Printed Normal Range must contain Female values 50 - 170');
    assert.ok(html.includes('Male: 3.4 - 7.0'), 'Free-text legacy range must convert "للرجال:" to "Male:"');
    assert.ok(html.includes('Female: 2.4 - 6.0'), 'Free-text legacy range must convert "للنساء:" to "Female:"');
    assert.ok(!html.includes('للرجال'), 'Printed HTML must NOT contain Arabic "للرجال"');
    assert.ok(!html.includes('للنساء'), 'Printed HTML must NOT contain Arabic "للنساء"');
    assert.ok(!html.includes('للجميع'), 'Printed HTML must NOT contain Arabic "للجميع"');
    assert.ok(!html.includes('General:'), 'Printed HTML must NOT display placeholder "General:" prefix');
    console.log('✅ [4/4] Live print route verified 100% English Normal Range output for legacy & edited tests');

    console.log('\n==================================================================');
    console.log('✅ ALL 4/4 ENGLISH NORMAL RANGE REGRESSION CHECKS PASSED!');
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

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
