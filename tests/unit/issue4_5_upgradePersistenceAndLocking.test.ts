/**
 * Issues 4 & 5 Regression Suite: Legacy Upgrade Migration, Customization Lock Backfill,
 * Config-Lock Snapshot Auto-Repair & CatalogCache Signature Sensitivity
 *
 * Exercises real SQLite + `runEnglishSectionsAndLocksMigration` + `ensureSqliteCatalogSynced` +
 * `captureConfigLockSnapshot` + `verifyConfigLockAfterUpgrade` + `catalogCache.ts`.
 *
 * Run with: npx tsx tests/unit/issue4_5_upgradePersistenceAndLocking.test.ts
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
    runBootUpgradeGuards,
    runEnglishSectionsAndLocksMigration,
  } = await import('../../apps/web/src/lib/dbMigration');
  const { ensureSqliteCatalogSynced } = await import('../../apps/web/src/lib/sqliteSync');
  const {
    APP_LAST_BOOTED_VERSION_KV_KEY,
    APP_LAST_UPGRADE_REPORT_KV_KEY,
    CONFIG_LOCK_SNAPSHOT_FILENAME,
    UPGRADE_REPORT_FILENAME,
    captureConfigLockSnapshot,
    verifyConfigLockAfterUpgrade,
  } = await import('../../apps/web/src/lib/configLockSnapshot');
  const { POST: normalizeSectionsPost } = await import(
    '../../apps/web/src/app/api/tests/normalize-sections/route'
  );
  const { POST: refreshRangesPost } = await import(
    '../../apps/web/src/app/api/tests/refresh-ranges/route'
  );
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

    // -------------------------------------------------------------------
    // 5. Wave 3: Boot guards NEVER auto-rewrite Arabic categories; ConfigLock v2 exact value-drift repair + dual Zero-PHI report
    // -------------------------------------------------------------------
    console.log('▶ [5/7] Verifying runBootUpgradeGuards preserves Arabic categories, ConfigLock v2 repairs value-drift & writes Zero-PHI report...');
    await prisma.testCatalog.upsert({
      where: { id: 'custom-arabic-boot-guard' },
      update: { category: 'قسم فحوصات العيادة الخاصة', price: 22500, active: true },
      create: {
        id: 'custom-arabic-boot-guard',
        code: 'ARBG1',
        name: 'Arabic Boot Guard Probe',
        category: 'قسم فحوصات العيادة الخاصة',
        price: 22500,
        active: true,
      },
    });
    await prisma.systemKV.deleteMany({ where: { key: SYSTEM_KV_KEYS.MIGRATION_ENGLISH_SECTIONS_V1 } });

    await updateSettingsSql({
      labName: 'مختبر التحديث الآمن التخصصي',
      doctorName: 'د. سري للاختبار',
      reportTemplate: 'EXECUTIVE',
      fontFamily: 'Cairo',
      logoWidthMm: 44,
      primaryColor: '#7c3aed',
      cbcRangeMode: 'SMART_DEMOGRAPHIC',
      cbcDemographicMatrix: { adultMaleHb: { low: 13.5, high: 17.5 } },
      isConfigured: true,
    });
    await prisma.testCatalog.update({ where: { id: fbsItem.id }, data: { price: 14500 } });
    await prisma.referenceRange.deleteMany({ where: { testId: fbsItem.id } });
    await prisma.referenceRange.create({
      data: {
        id: 'rr-fbs-v2-lock',
        testId: fbsItem.id,
        label: 'Lab Custom Fasting',
        sex: 'any',
        low: 65,
        high: 95,
        text: '65 - 95 (Locked)',
        isUserEdited: true,
        sortOrder: 0,
      },
    });

    await captureConfigLockSnapshot(prisma, dataDir);
    const snapJson = JSON.parse(fs.readFileSync(snapFilePath, 'utf8'));
    assert.strictEqual(snapJson.version, 2, 'ConfigLock snapshot must be upgraded to envelope version 2');
    assert.strictEqual(snapJson.payload.catalogPriceMap[fbsItem.id]?.price, 14500, 'ConfigLock v2 must capture full catalogPriceMap');

    // Inject non-null value drifts (WITHOUT bumping settingsRevision) + bump LABRYO_APP_VERSION
    process.env.LABRYO_APP_VERSION = '2.5.3';
    const preDriftRow = await prisma.settings.findUniqueOrThrow({ where: { id: 'singleton' } });
    const preDriftExt = JSON.parse(preDriftRow.extendedJson || '{}');
    await prisma.settings.update({
      where: { id: 'singleton' },
      data: {
        reportTemplate: 'CLASSIC',
        fontFamily: 'Tajawal',
        logoWidthMm: null,
        extendedJson: JSON.stringify({ ...preDriftExt, reportTemplate: 'CLASSIC', fontFamily: 'Tajawal', primaryColor: '#0284c7' }),
      },
    });
    await prisma.testCatalog.update({ where: { id: fbsItem.id }, data: { price: 5000 } });
    await prisma.referenceRange.update({
      where: { id: 'rr-fbs-v2-lock' },
      data: { low: 70, high: 110, text: '70 - 110 (Drifted)' },
    });

    await runBootUpgradeGuards(prisma, dataDir);

    // Custom Arabic category must remain UNTOUCHED by boot upgrade guards
    const arabicRowAfterBoot = await prisma.testCatalog.findUnique({ where: { id: 'custom-arabic-boot-guard' } });
    assert.strictEqual(
      arabicRowAfterBoot?.category,
      'قسم فحوصات العيادة الخاصة',
      'runBootUpgradeGuards MUST NOT automatically rewrite Arabic TestCatalog.category'
    );

    // All non-null value drifts must be repaired by ConfigLock v2
    const repairedV2Settings = await prisma.settings.findUniqueOrThrow({ where: { id: 'singleton' } });
    const repairedV2Ext = JSON.parse(repairedV2Settings.extendedJson || '{}');
    assert.strictEqual(repairedV2Settings.reportTemplate, 'EXECUTIVE', 'ConfigLock v2 must repair reportTemplate value-drift');
    assert.strictEqual(repairedV2Settings.fontFamily, 'Cairo', 'ConfigLock v2 must repair fontFamily value-drift');
    assert.strictEqual(repairedV2Settings.logoWidthMm, 44, 'ConfigLock v2 must repair logoWidthMm');
    assert.strictEqual(repairedV2Ext.primaryColor, '#7c3aed', 'ConfigLock v2 must repair extendedJson.primaryColor value-drift');
    const repairedFbsPrice = await prisma.testCatalog.findUniqueOrThrow({ where: { id: fbsItem.id } });
    assert.strictEqual(repairedFbsPrice.price, 14500, 'ConfigLock v2 must repair catalogPriceMap price drift');
    const repairedFbsRanges = await prisma.referenceRange.findMany({ where: { testId: fbsItem.id } });
    assert.strictEqual(repairedFbsRanges.length, 1);
    assert.strictEqual(repairedFbsRanges[0].low, 65, 'ConfigLock v2 must repair locked ReferenceRange.low');
    assert.strictEqual(repairedFbsRanges[0].high, 95, 'ConfigLock v2 must repair locked ReferenceRange.high');

    // Dual Zero-PHI upgrade report (SystemKV + dataDir/upgrade_report.json)
    const reportPath = path.join(dataDir, UPGRADE_REPORT_FILENAME);
    assert.ok(fs.existsSync(reportPath), 'upgrade_report.json must be written atomically to dataDir');
    const fileReportRaw = fs.readFileSync(reportPath, 'utf8');
    const fileReport = JSON.parse(fileReportRaw);
    const kvReportRow = await prisma.systemKV.findUnique({ where: { key: APP_LAST_UPGRADE_REPORT_KV_KEY } });
    assert.ok(kvReportRow?.valueJson, 'SystemKV[app:lastUpgradeReport] must be persisted');
    const kvReport = JSON.parse(kvReportRow.valueJson);
    assert.strictEqual(fileReport.status, 'REPAIRED');
    assert.strictEqual(kvReport.status, 'REPAIRED');
    assert.strictEqual(fileReport.repaired, true);
    assert.ok(fileReport.repairedCount >= 5);
    assert.strictEqual(fileReport.staleSnapshotWarning, false);
    assert.strictEqual(fileReportRaw.includes('مختبر التحديث الآمن التخصصي'), false, 'Zero-PHI: upgrade report must NOT contain labName');
    assert.strictEqual(fileReportRaw.includes('د. سري للاختبار'), false, 'Zero-PHI: upgrade report must NOT contain doctorName');
    console.log('   ✅ Boot guards preserved Arabic categories; ConfigLock v2 repaired value-drift + wrote dual Zero-PHI report');

    // -------------------------------------------------------------------
    // 6. Wave 3: Stale-snapshot safety (liveRev > snapRev MUST NOT clobber newer user edits)
    // -------------------------------------------------------------------
    console.log('▶ [6/7] Verifying stale-snapshot (liveRev > snapRev) never clobbers newer edits while restoring nulled cbcRangeMode...');
    await updateSettingsSql({
      fontFamily: 'Readex Pro',
      reportTemplate: 'CLINICAL_MODERN',
      cbcRangeMode: '',
    });
    // Wait: do NOT recapture snapshot so liveRev > snapRev!
    process.env.LABRYO_APP_VERSION = '2.5.4';
    const staleRes = await verifyConfigLockAfterUpgrade(prisma, dataDir);
    assert.strictEqual(staleRes.staleSnapshotWarning, true, 'Must report staleSnapshotWarning when liveRev > snapRev');
    const afterStaleSettings = await prisma.settings.findUniqueOrThrow({ where: { id: 'singleton' } });
    const afterStaleExt = JSON.parse(afterStaleSettings.extendedJson || '{}');
    assert.strictEqual(afterStaleSettings.fontFamily, 'Readex Pro', 'Stale snapshot MUST NOT clobber newer fontFamily');
    assert.strictEqual(afterStaleSettings.reportTemplate, 'CLINICAL_MODERN', 'Stale snapshot MUST NOT clobber newer reportTemplate');
    assert.strictEqual(afterStaleExt.cbcRangeMode, 'SMART_DEMOGRAPHIC', 'Stale snapshot fallback must restore empty cbcRangeMode');
    console.log('   ✅ Stale-snapshot guard preserved newer edits and safely restored nulled cbcRangeMode');

    // -------------------------------------------------------------------
    // 7. Wave 3: Opt-in OWNER endpoints POST /api/tests/normalize-sections & POST /api/tests/refresh-ranges
    // -------------------------------------------------------------------
    console.log('▶ [7/7] Exercising OWNER opt-in routes (dryRun preview + apply + locked-skip + AuditLog)...');
    await prisma.testCatalog.upsert({
      where: { id: 'optin-unlocked-arabic' },
      update: { category: 'بنك الدم', price: 9000, active: true },
      create: {
        id: 'optin-unlocked-arabic',
        code: 'OPTBB1',
        name: 'Opt-In Unlocked Arabic Probe',
        category: 'بنك الدم',
        price: 9000,
        active: true,
      },
    });
    // Lock custom-arabic-boot-guard so default normalize-sections skips it
    await prisma.systemKV.upsert({
      where: { key: 'catalog:userCategoryEditedIds' },
      update: { valueJson: JSON.stringify(['custom-arabic-boot-guard', ureaItem.id]) },
      create: { key: 'catalog:userCategoryEditedIds', valueJson: JSON.stringify(['custom-arabic-boot-guard', ureaItem.id]) },
    });

    const dryNormResp = await normalizeSectionsPost(
      new Request('http://127.0.0.1:3000/api/tests/normalize-sections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun: true }),
      })
    );
    assert.strictEqual(dryNormResp.status, 200);
    const dryNormBody = await dryNormResp.json();
    assert.strictEqual(dryNormBody.dryRun, true);
    assert.ok(dryNormBody.normalizedCategories >= 1);
    assert.ok(dryNormBody.skippedLockedCount >= 1);
    const stillArabic = await prisma.testCatalog.findUniqueOrThrow({ where: { id: 'optin-unlocked-arabic' } });
    assert.strictEqual(stillArabic.category, 'بنك الدم', 'dryRun: true must NOT mutate DB');

    const applyNormResp = await normalizeSectionsPost(
      new Request('http://127.0.0.1:3000/api/tests/normalize-sections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun: false }),
      })
    );
    assert.strictEqual(applyNormResp.status, 200);
    const applyNormBody = await applyNormResp.json();
    assert.strictEqual(applyNormBody.ran, true);
    const nowEnglish = await prisma.testCatalog.findUniqueOrThrow({ where: { id: 'optin-unlocked-arabic' } });
    assert.strictEqual(nowEnglish.category, 'Blood Bank', 'Unlocked Arabic test must be normalized to Blood Bank');
    const lockedStillArabic = await prisma.testCatalog.findUniqueOrThrow({ where: { id: 'custom-arabic-boot-guard' } });
    assert.strictEqual(lockedStillArabic.category, 'قسم فحوصات العيادة الخاصة', 'Locked Arabic test must be skipped when includeUserEdited=false');

    // Opt-in refresh-ranges: blank out untouched CHOL range, verify dryRun + apply restores it while FBS locked stays 65-95
    await prisma.testCatalog.update({
      where: { id: cholItem.id },
      data: { refRangeLow: null, refRangeHigh: null, refRangeText: null },
    });
    const dryRangeResp = await refreshRangesPost(
      new Request('http://127.0.0.1:3000/api/tests/refresh-ranges', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun: true, testIds: [cholItem.id, fbsItem.id] }),
      })
    );
    assert.strictEqual(dryRangeResp.status, 200);
    const dryRangeBody = await dryRangeResp.json();
    assert.strictEqual(dryRangeBody.dryRun, true);
    assert.strictEqual(dryRangeBody.updatedTestsCount, 1, 'Only untouched CHOL (not locked FBS) must be proposed for range refresh');

    const applyRangeResp = await refreshRangesPost(
      new Request('http://127.0.0.1:3000/api/tests/refresh-ranges', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun: false, testIds: [cholItem.id, fbsItem.id] }),
      })
    );
    assert.strictEqual(applyRangeResp.status, 200);
    const fbsStillLocked = await prisma.testCatalog.findUniqueOrThrow({ where: { id: fbsItem.id } });
    assert.strictEqual(fbsStillLocked.refRangeLow, 65, 'Locked FBS range must NEVER be overwritten by refresh-ranges');
    const auditActions = await prisma.auditLog.findMany({
      where: { action: { in: ['CATALOG_NORMALIZE_SECTIONS', 'CATALOG_REFRESH_RANGES'] } },
      select: { action: true },
    });
    const actionSet = new Set(auditActions.map((a) => a.action));
    assert.ok(actionSet.has('CATALOG_NORMALIZE_SECTIONS'), 'AuditLog must record CATALOG_NORMALIZE_SECTIONS');
    assert.ok(actionSet.has('CATALOG_REFRESH_RANGES'), 'AuditLog must record CATALOG_REFRESH_RANGES');
    console.log('   ✅ Opt-in OWNER endpoints (dryRun + apply + lock protection + AuditLog) passed cleanly');

    console.log('\n==================================================================');
    console.log('✅ ALL 7/7 ISSUES 4 & 5 + WAVE 3 ASSERTIONS PASSED!');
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
