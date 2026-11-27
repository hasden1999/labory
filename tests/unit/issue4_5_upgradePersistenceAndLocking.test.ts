/**
 * Issues 4 & 5 Regression Suite: Legacy Upgrade Migration, Customization Lock Backfill,
 * Config-Lock Snapshot Auto-Repair & CatalogCache Signature Sensitivity
 *
 * Exercises real SQLite + `runEnglishSectionsAndLocksMigration` + `ensureSqliteCatalogSynced` +
 * `captureConfigLockSnapshot` + `verifyConfigLockAfterUpgrade` + `catalogCache.ts`.
 *
 * Run with: npx tsx tests/unit/issue4_5_upgradePersistenceAndLocking.test.ts
 */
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
  const dbUrl = `file:${dbPath.replace(/\\/g, '/')}`;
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
    LABRYO_APP_VERSION: process.env.LABRYO_APP_VERSION,
  };

  delete process.env.LAB_LAN_CLIENT_MODE;
  delete process.env.LAB_DISABLE_DB_LOCK;
  delete process.env.NEXT_PHASE;
  process.env.LABRYO_APP_VERSION = '2.5.2';

  const hasRunnerDb =
    typeof process.env.DATABASE_URL === 'string' &&
    process.env.DATABASE_URL.includes('isolated.db') &&
    typeof process.env.LABRYO_DATA_DIR === 'string' &&
    process.env.LABRYO_DATA_DIR.length > 0;

  let ownTmpDir: string | null = null;
  if (!hasRunnerDb) {
    ownTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-issue45-'));
    const dbPath = path.join(ownTmpDir, 'lab.db');
    process.env.LABRYO_DATA_DIR = ownTmpDir;
    process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000`;
    pushSchemaToTempDb(dbPath);
  }

  return { prevEnv, ownTmpDir, dataDir: process.env.LABRYO_DATA_DIR! };
}

async function runTests() {
  console.log('==================================================================');
  console.log('🧪 ISSUES 4 & 5: UPGRADE PERSISTENCE, LOCKING & SIGNATURE SUITE');
  console.log('==================================================================\n');

  const { prevEnv, ownTmpDir, dataDir } = bootstrapIsolatedEnv();

  const { INITIAL_TESTS_CATALOG } = await import('@lab-manager/data');
  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const {
    SYSTEM_KV_KEYS,
    runEnglishSectionsAndLocksMigration,
  } = await import('../../apps/web/src/lib/dbMigration');
  const { ensureSqliteCatalogSynced } = await import('../../apps/web/src/lib/sqliteSync');
  const {
    APP_LAST_BOOTED_VERSION_KV_KEY,
    CONFIG_LOCK_SNAPSHOT_FILENAME,
    captureConfigLockSnapshot,
    verifyConfigLockAfterUpgrade,
  } = await import('../../apps/web/src/lib/configLockSnapshot');
  const {
    getUserCategoryEditedIds,
    getUserRangeEditedIds,
  } = await import('../../apps/web/src/lib/repos/catalogRepo');
  const { getSettingsSql, updateSettingsSql } = await import(
    '../../apps/web/src/lib/repos/settingsLicenseRepo'
  );
  const { catalogCache } = await import('../../apps/web/src/lib/catalogCache');

  const prevWindow = (globalThis as any).window;
  const prevLocalStorage = (globalThis as any).localStorage;

  try {
    await initDbWAL();

    // Locate real canonical catalog entries dynamically so IDs never drift
    const fbsItem = INITIAL_TESTS_CATALOG.find((t: any) => t.id === 't-fbs' || t.code === 'FBS');
    const cholItem = INITIAL_TESTS_CATALOG.find((t: any) => t.code === 'CHOL');
    const ureaItem = INITIAL_TESTS_CATALOG.find((t: any) => t.code === 'UREA');
    const bloodBankItem = INITIAL_TESTS_CATALOG.find((t: any) => t.category === 'Blood Bank');
    assert.ok(fbsItem && cholItem && ureaItem && bloodBankItem, 'Canonical FBS, CHOL, UREA & Blood Bank tests must exist in INITIAL_TESTS_CATALOG');

    // -------------------------------------------------------------------
    // 1. Seed pre-upgrade DB with legacy Arabic categories, un-locked custom range & custom category, and rich Settings
    // -------------------------------------------------------------------
    console.log('▶ [1/4] Seeding simulated pre-upgrade SQLite DB (Arabic categories, un-locked custom edits, Settings)...');
    await prisma.referenceRange.deleteMany({});
    await prisma.testCatalog.deleteMany({});
    await prisma.systemKV.deleteMany({
      where: {
        key: {
          in: [
            SYSTEM_KV_KEYS.MIGRATION_ENGLISH_SECTIONS_V1,
            'catalog:rangesSyncVersion',
            'catalog:userCategoryEditedIds',
            'catalog:userRangeEditedIds',
            'catalog:userDeletedIds',
            APP_LAST_BOOTED_VERSION_KV_KEY,
          ],
        },
      },
    });

    await prisma.testCatalog.createMany({
      data: [
        // Pre-existing customized scalar range WITHOUT isUserEdited or SystemKV lock + legacy Arabic category
        {
          id: fbsItem.id,
          code: fbsItem.code,
          name: fbsItem.name,
          category: 'الكيمياء السريرية والسكري',
          price: 5000,
          refRangeLow: 65,
          refRangeHigh: 95,
          refRangeText: '65 - 95 (Pre-Upgrade Custom)',
          unit: 'mg/dL',
          active: true,
        },
        // Legacy Arabic Lipid category (must become 'Lipid Profile & Cardiac', NOT Hematology)
        {
          id: cholItem.id,
          code: cholItem.code,
          name: cholItem.name,
          category: 'دهون الدم وصحة القلب',
          price: 6000,
          unit: 'mg/dL',
          active: true,
        },
        // Legacy Arabic Blood Bank category (must become 'Blood Bank', NOT Hematology)
        {
          id: bloodBankItem.id,
          code: bloodBankItem.code,
          name: bloodBankItem.name,
          category: 'بنك الدم',
          price: 8000,
          active: true,
        },
        // Pre-existing customized category WITHOUT SystemKV lock
        {
          id: ureaItem.id,
          code: ureaItem.code,
          name: ureaItem.name,
          category: 'Thyroid & Hormones',
          price: 5000,
          unit: 'mg/dL',
          active: true,
        },
      ],
    });

    const sampleLogoDataUri =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    await updateSettingsSql({
      labName: 'مختبر التحديث الآمن التخصصي',
      logoUrl: sampleLogoDataUri,
      favoriteTestIds: ['t-cbc', 't-fbs'],
      cbcConfig: { showHistograms: true, template: 'CLASSIC_5PART', customFlags: true },
      printerPrefs: { silentPrint: true, copies: 2, paperSize: 'A4' },
      isConfigured: true,
    });

    // -------------------------------------------------------------------
    // 2. Run runEnglishSectionsAndLocksMigration + ensureSqliteCatalogSynced
    // -------------------------------------------------------------------
    console.log('▶ [2/4] Running runEnglishSectionsAndLocksMigration + ensureSqliteCatalogSynced...');
    const migRes = await runEnglishSectionsAndLocksMigration(prisma);
    assert.strictEqual(migRes.ran, true, 'Migration must execute on pre-upgrade DB');
    assert.ok(migRes.normalizedCategories >= 3, `Expected >=3 normalized Arabic categories, got ${migRes.normalizedCategories}`);
    assert.ok(migRes.backfilledRangeLocks >= 1, 'Expected pre-existing custom FBS range to be backfilled into range locks');
    assert.ok(migRes.backfilledCategoryLocks >= 1, 'Expected pre-existing custom UREA category to be backfilled into category locks');

    // Run full non-cached catalog sync using a Proxy to bypass `db === prisma` memoization
    await ensureSqliteCatalogSynced(new Proxy(prisma, {}));

    const allTestsAfter = await prisma.testCatalog.findMany({ select: { id: true, category: true } });
    const remainingArabic = allTestsAfter.filter((r) => r.category && ARABIC_CHAR_REGEX.test(r.category));
    assert.strictEqual(
      remainingArabic.length,
      0,
      `0 Arabic categories must remain in TestCatalog; found: ${JSON.stringify(remainingArabic.slice(0, 5))}`
    );

    const cholAfter = await prisma.testCatalog.findUnique({ where: { id: cholItem.id } });
    assert.strictEqual(cholAfter?.category, 'Lipid Profile & Cardiac');

    const bbAfter = await prisma.testCatalog.findUnique({ where: { id: bloodBankItem.id } });
    assert.strictEqual(bbAfter?.category, 'Blood Bank');

    const fbsAfter = await prisma.testCatalog.findUnique({ where: { id: fbsItem.id } });
    assert.strictEqual(fbsAfter?.category, 'Clinical Chemistry & Diabetes');
    assert.strictEqual(fbsAfter?.refRangeLow, 65, 'Pre-existing custom FBS refRangeLow must NOT be overwritten');
    assert.strictEqual(fbsAfter?.refRangeHigh, 95, 'Pre-existing custom FBS refRangeHigh must NOT be overwritten');
    assert.strictEqual(
      fbsAfter?.refRangeText,
      '65 - 95 (Pre-Upgrade Custom)',
      'Pre-existing custom FBS refRangeText must NOT be overwritten'
    );

    const ureaAfter = await prisma.testCatalog.findUnique({ where: { id: ureaItem.id } });
    assert.strictEqual(
      ureaAfter?.category,
      'Thyroid & Hormones',
      'Pre-existing custom UREA category must NOT be overwritten'
    );

    const rangeLocks = await getUserRangeEditedIds(prisma);
    const catLocks = await getUserCategoryEditedIds(prisma);
    assert.ok(rangeLocks.has(fbsItem.id), 'FBS must be recorded in catalog:userRangeEditedIds');
    assert.ok(catLocks.has(ureaItem.id), 'UREA must be recorded in catalog:userCategoryEditedIds');
    console.log('   ✅ Zero Arabic categories remain; pre-existing custom range & category auto-locked and preserved');

    // -------------------------------------------------------------------
    // 3. captureConfigLockSnapshot -> simulate version upgrade clearing favoriteTestIds & cbcConfig -> verifyConfigLockAfterUpgrade restores them
    // -------------------------------------------------------------------
    console.log('▶ [3/4] Testing captureConfigLockSnapshot & verifyConfigLockAfterUpgrade auto-repair across version bump...');
    const captured = await captureConfigLockSnapshot(prisma, dataDir);
    assert.strictEqual(captured, true, 'captureConfigLockSnapshot must succeed');
    const snapFilePath = path.join(dataDir, CONFIG_LOCK_SNAPSHOT_FILENAME);
    assert.ok(fs.existsSync(snapFilePath), 'config_lock_snapshot.json must be written to dataDir');

    // Simulate previous app version 2.4.0 and accidental wipe of favoriteTestIds & cbcConfig
    await prisma.systemKV.upsert({
      where: { key: APP_LAST_BOOTED_VERSION_KV_KEY },
      update: { valueJson: JSON.stringify('2.4.0') },
      create: { key: APP_LAST_BOOTED_VERSION_KV_KEY, valueJson: JSON.stringify('2.4.0') },
    });

    const liveSettingsRow = await prisma.settings.findUniqueOrThrow({ where: { id: 'singleton' } });
    const corruptedExt = JSON.parse(liveSettingsRow.extendedJson || '{}');
    corruptedExt.favoriteTestIds = [];
    corruptedExt.cbcConfig = {};
    await prisma.settings.update({
      where: { id: 'singleton' },
      data: { extendedJson: JSON.stringify(corruptedExt) },
    });

    const damagedSettings = await getSettingsSql();
    assert.deepStrictEqual(damagedSettings.favoriteTestIds, [], 'Sanity check: favoriteTestIds should be cleared before repair');

    const repairRes = await verifyConfigLockAfterUpgrade(prisma, dataDir);
    assert.strictEqual(repairRes.checked, true, 'Upgrade check must run when version changed (2.4.0 -> 2.5.2)');
    assert.strictEqual(repairRes.previousVersion, '2.4.0');
    assert.strictEqual(repairRes.repaired, true, 'verifyConfigLockAfterUpgrade must report repaired: true');
    assert.ok(
      repairRes.repairedFields.includes('Settings.extendedJson.favoriteTestIds'),
      `repairedFields must include favoriteTestIds; got: ${JSON.stringify(repairRes.repairedFields)}`
    );
    assert.ok(
      repairRes.repairedFields.includes('Settings.extendedJson.cbcConfig'),
      `repairedFields must include cbcConfig; got: ${JSON.stringify(repairRes.repairedFields)}`
    );

    const restoredSettings = await getSettingsSql();
    assert.deepStrictEqual(
      restoredSettings.favoriteTestIds,
      ['t-cbc', 't-fbs'],
      'favoriteTestIds must be automatically restored from config lock snapshot'
    );
    assert.deepStrictEqual(
      restoredSettings.cbcConfig,
      { showHistograms: true, template: 'CLASSIC_5PART', customFlags: true },
      'cbcConfig must be automatically restored from config lock snapshot'
    );
    assert.strictEqual(restoredSettings.labName, 'مختبر التحديث الآمن التخصصي');
    assert.strictEqual(restoredSettings.logoUrl, sampleLogoDataUri);
    console.log('   ✅ Automatic upgrade repair restored favoriteTestIds & cbcConfig cleanly');

    // -------------------------------------------------------------------
    // 4. Verify computeTestsSignature in catalogCache.ts detects all 6 critical metadata fields
    // -------------------------------------------------------------------
    console.log('▶ [4/4] Verifying catalogCache computeTestsSignature detects edits to metadata & range labels...');
    const storageMap = new Map<string, string>();
    let testsWriteCount = 0;
    const mockLocalStorage = {
      getItem: (k: string) => (storageMap.has(k) ? storageMap.get(k)! : null),
      setItem: (k: string, v: string) => {
        storageMap.set(k, String(v));
        if (k === 'labryo_cached_tests') testsWriteCount += 1;
      },
      removeItem: (k: string) => {
        storageMap.delete(k);
      },
      clear: () => storageMap.clear(),
    };

    (globalThis as any).window = {};
    (globalThis as any).localStorage = mockLocalStorage;
    catalogCache.clear();

    const makeBaseTest = (): any => ({
      id: 't-sig-1',
      code: 'SIG1',
      name: 'Signature Probe Test',
      category: 'Clinical Chemistry & Diabetes',
      price: 5000,
      unit: 'mg/dL',
      active: true,
      categoryUserEdited: false,
      isUserEdited: false,
      specialtyId: 'spec-chemistry',
      groupId: 'grp-biochem',
      normalMaleLow: 70,
      normalMaleHigh: 100,
      referenceRanges: [
        {
          id: 'rr-sig-1',
          label: 'Adults',
          sex: 'any',
          low: 70,
          high: 100,
          text: '70 - 100',
          isUserEdited: false,
          sortOrder: 0,
        },
      ],
    });

    // Baseline write
    catalogCache.update([makeBaseTest()]);
    assert.strictEqual(testsWriteCount, 1, 'Initial catalogCache.update must persist tests to localStorage');

    // Identical clone -> signature unchanged -> MUST NOT rewrite localStorage
    catalogCache.update([makeBaseTest()]);
    assert.strictEqual(testsWriteCount, 1, 'Identical test payload must produce identical signature (no redundant write)');

    const mutations: Array<{ name: string; mutate: (t: any) => void }> = [
      { name: 'categoryUserEdited', mutate: (t) => { t.categoryUserEdited = true; } },
      { name: 'isUserEdited', mutate: (t) => { t.isUserEdited = true; } },
      { name: 'specialtyId', mutate: (t) => { t.specialtyId = 'spec-hormones'; } },
      { name: 'groupId', mutate: (t) => { t.groupId = 'grp-thyroid'; } },
      { name: 'normalMaleLow', mutate: (t) => { t.normalMaleLow = 68; } },
      { name: 'referenceRanges[0].label', mutate: (t) => { t.referenceRanges[0].label = 'Adults (Fasting)'; } },
    ];

    let current = makeBaseTest();
    let expectedWrites = 1;
    for (const m of mutations) {
      const next = JSON.parse(JSON.stringify(current));
      m.mutate(next);
      catalogCache.update([next]);
      expectedWrites += 1;
      assert.strictEqual(
        testsWriteCount,
        expectedWrites,
        `computeTestsSignature MUST detect change in "${m.name}" and trigger localStorage persistence`
      );
      current = next;
    }
    catalogCache.clear();
    console.log('   ✅ computeTestsSignature detected all 6 field mutations (categoryUserEdited, isUserEdited, specialtyId, groupId, normalMaleLow, referenceRanges[0].label)');

    console.log('\n==================================================================');
    console.log('✅ ALL 4/4 ISSUES 4 & 5 ASSERTIONS PASSED!');
    console.log('==================================================================');
  } finally {
    if (prevWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = prevWindow;
    if (prevLocalStorage === undefined) delete (globalThis as any).localStorage;
    else (globalThis as any).localStorage = prevLocalStorage;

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
    console.error('\n❌ ISSUES 4 & 5 TEST FAILED:', err);
    process.exit(1);
  });
