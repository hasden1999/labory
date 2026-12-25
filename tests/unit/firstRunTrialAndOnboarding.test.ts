/**
 * Unit & integration regression tests for Phase 1.1 & 1.2:
 *  - Root-cause fix for fresh-install 48-hour free trial (no immediate HWID lockout)
 *  - Seed DB scrubbing in build-standalone-installer.js & build-legacy-installer.js
 *  - readLicenseFromKvWithClient ignoring TRIAL / INITIAL_* rows
 *  - licensing.ts /reg:64 lookup & no-cache-on-weak-fallback
 *  - TrialLockGuard, 3-step LabOnboardingModal, FirstRunGuidedTour, Providers & ReceptionSidebar contracts
 *
 * Run with: npx tsx tests/unit/firstRunTrialAndOnboarding.test.ts
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(__dirname, '..', '..');

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function provisionFreshPrismaDb(dbPath: string): void {
  const prismaCli = require.resolve('prisma/build/index.js', { paths: [ROOT] });
  const schemaPath = path.join(ROOT, 'apps', 'web', 'prisma', 'schema.prisma');
  const dbUrl = prepareSqliteFixture(dbPath);

  const res = spawnSync(
    process.execPath,
    [prismaCli, 'db', 'push', '--schema', schemaPath, '--skip-generate', '--accept-data-loss'],
    {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: dbUrl },
      encoding: 'utf8',
      windowsHide: true,
    }
  );
  if (res.status !== 0) {
    throw new Error(`prisma db push failed: ${res.stderr || res.stdout}`);
  }
}

function seedDirtyDeveloperDatabase(dbPath: string): void {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA foreign_keys = OFF;');

    // Insert 145 catalog tests so sanitizer >=140 assertion passes
    const insertTest = db.prepare(
      `INSERT INTO "TestCatalog" ("id", "code", "name", "category", "price") VALUES (?, ?, ?, ?, ?)`
    );
    for (let i = 1; i <= 145; i++) {
      insertTest.run(`t-${i}`, `CODE${i}`, `Test ${i}`, 'Chemistry', 5000);
    }

    // Developer's operational records + license leakage in License, SystemKV, Session, OutboxJob, DailyFinancialSummary
    db.prepare(
      `INSERT INTO "Patient" ("id", "name", "gender") VALUES ('p-dev-1', 'مريض تجريبي', 'Male')`
    ).run();
    db.prepare(
      `INSERT INTO "License" ("id", "hardwareId", "signature", "expiryDate", "tier") VALUES ('lic-dev', 'LAB-DEV1-DEV2-DEV3', 'LIC2-FAKE.SIG', ?, 'LIFETIME')`
    ).run(Date.parse('2099-12-31T23:59:59.000Z'));

    const insertKv = db.prepare(
      `INSERT INTO "SystemKV" ("key", "valueJson", "updatedAt") VALUES (?, ?, ?)`
    );
    const now = Date.now();
    insertKv.run(
      'license:meta',
      JSON.stringify({ isActivated: true, hardwareId: 'LAB-DEV1-DEV2-DEV3', licenseKey: 'LIC2-FAKE.SIG', tier: 'LIFETIME' }),
      now
    );
    insertKv.run('license:tamperSeal', JSON.stringify('ABCDEF0123456789'), now);
    insertKv.run('license:maxMonotonicTime', JSON.stringify(new Date().toISOString()), now);
    insertKv.run('license:firstRunDate', JSON.stringify('2025-01-01T00:00:00.000Z'), now);
    insertKv.run('license:trialExpiresAt', JSON.stringify('2025-01-03T00:00:00.000Z'), now);
    insertKv.run('counter:lastVoucherNumber', JSON.stringify(9912), now);
    // Non-license/non-counter KV key must remain intact
    insertKv.run('migration:v146', JSON.stringify({ version: 146, schemaReady: true }), now);

    db.prepare(
      `INSERT INTO "Session" ("id", "userId", "expiresAt") VALUES ('sess-dev-1', 'u-1', ?)`
    ).run(now + 3600_000);
    db.prepare(
      `INSERT INTO "OutboxJob" ("id", "channel", "payloadJson") VALUES ('job-dev-1', 'whatsapp', '{}')`
    ).run();
    db.prepare(
      `INSERT INTO "DailyFinancialSummary" ("day", "revenue") VALUES ('2026-01-01', 150000)`
    ).run();

    db.prepare(
      `INSERT INTO "Settings" ("id", "labName", "doctorName", "phone", "whatsappNumber", "address", "reportHeader", "reportFooter", "labLicense", "logoUrl", "logoPath", "extendedJson")
       VALUES ('singleton', 'مختبر المطور الخاص', 'د. المطور', '07700000000', '07700000000', 'بغداد', 'ترويسة المطور', 'تذييل المطور', 'LIC-99', 'data:image/png;base64,AAA', '/tmp/logo.png', ?)`
    ).run(
      JSON.stringify({
        isConfigured: true,
        labName: 'مختبر المطور الخاص',
        supervisors: [{ name: 'د. المطور', title: 'استشاري' }],
      })
    );

    db.exec('PRAGMA foreign_keys = ON;');
  } finally {
    db.close();
  }
}

function assertSanitizedDatabaseClean(dbPath: string, label: string): void {
  const db = new DatabaseSync(dbPath);
  try {
    const kvLic = db.prepare(`SELECT count(*) as c FROM "SystemKV" WHERE "key" LIKE 'license:%'`).get() as { c: number };
    const kvCnt = db.prepare(`SELECT count(*) as c FROM "SystemKV" WHERE "key" LIKE 'counter:%'`).get() as { c: number };
    const kvMig = db.prepare(`SELECT count(*) as c FROM "SystemKV" WHERE "key" = 'migration:v146'`).get() as { c: number };
    assert.equal(kvLic.c, 0, `${label}: SystemKV license:* must be 0`);
    assert.equal(kvCnt.c, 0, `${label}: SystemKV counter:* must be 0`);
    assert.equal(kvMig.c, 1, `${label}: non-license SystemKV migration key must be preserved`);

    for (const tbl of ['Patient', 'License', 'Session', 'OutboxJob', 'DailyFinancialSummary']) {
      const row = db.prepare(`SELECT count(*) as c FROM "${tbl}"`).get() as { c: number };
      assert.equal(row.c, 0, `${label}: table ${tbl} must be empty`);
    }

    const catalog = db.prepare(`SELECT count(*) as c FROM "TestCatalog"`).get() as { c: number };
    assert.equal(catalog.c, 145, `${label}: TestCatalog rows must be preserved`);

    const settings = db
      .prepare(
        `SELECT labName, doctorName, phone, whatsappNumber, address, reportHeader, reportFooter, labLicense, logoUrl, logoPath, extendedJson FROM "Settings" WHERE id = 'singleton'`
      )
      .get() as Record<string, any>;

    assert.equal(settings.labName, '', `${label}: Settings.labName must be cleared`);
    assert.equal(settings.doctorName, '', `${label}: Settings.doctorName must be cleared`);
    assert.equal(settings.phone, '', `${label}: Settings.phone must be cleared`);
    assert.equal(settings.whatsappNumber, '', `${label}: Settings.whatsappNumber must be cleared`);
    assert.equal(settings.address, '', `${label}: Settings.address must be cleared`);
    assert.equal(settings.reportHeader, '', `${label}: Settings.reportHeader must be cleared`);
    assert.equal(settings.reportFooter, '', `${label}: Settings.reportFooter must be cleared`);
    assert.equal(settings.labLicense, '', `${label}: Settings.labLicense must be cleared`);
    assert.equal(settings.logoUrl, '', `${label}: Settings.logoUrl must be cleared`);
    assert.equal(settings.logoPath, '', `${label}: Settings.logoPath must be cleared`);
    assert.deepEqual(
      JSON.parse(String(settings.extendedJson)),
      { isConfigured: false },
      `${label}: Settings.extendedJson must reset cleanly to {"isConfigured":false}`
    );
  } finally {
    db.close();
  }
}

async function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`  [PASS] ${name}`);
  };

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-first-run-unit-'));
  let prismaToDisconnect: { $disconnect: () => Promise<void> } | null = null;

  try {
    console.log('🧪 Running First-Run 48h Trial & Onboarding Unit Tests...\n');

    // -------------------------------------------------------------------------
    // 1. Seed DB scrubbers in BOTH build-standalone-installer & build-legacy-installer
    // -------------------------------------------------------------------------
    const templateDb = path.join(tmpRoot, 'template_dirty.db');
    provisionFreshPrismaDb(templateDb);
    seedDirtyDeveloperDatabase(templateDb);

    const standaloneDb = path.join(tmpRoot, 'standalone_clean.db');
    const legacyDb = path.join(tmpRoot, 'legacy_clean.db');
    fs.copyFileSync(templateDb, standaloneDb);
    fs.copyFileSync(templateDb, legacyDb);

    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const standaloneBuilder = require('../../tools/build-standalone-installer.js');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const legacyBuilder = require('../../tools/build-legacy-installer.js');

    assert.equal(typeof standaloneBuilder.sanitizeSeedDatabaseFile, 'function');
    assert.equal(typeof legacyBuilder.sanitizeSeedDatabaseFile, 'function');

    standaloneBuilder.sanitizeSeedDatabaseFile(standaloneDb);
    assertSanitizedDatabaseClean(standaloneDb, 'build-standalone-installer.js');
    pass('build-standalone-installer.js scrubs SystemKV(license:*, counter:*), Session/OutboxJob/DailyFinancialSummary, and Settings.extendedJson');

    legacyBuilder.sanitizeSeedDatabaseFile(legacyDb);
    assertSanitizedDatabaseClean(legacyDb, 'build-legacy-installer.js');
    pass('build-legacy-installer.js scrubs SystemKV(license:*, counter:*), Session/OutboxJob/DailyFinancialSummary, and Settings.extendedJson');

    // Verify safe handling when optional tables (Session, OutboxJob, DailyFinancialSummary, SystemKV) do not exist yet
    const minimalDbPath = path.join(tmpRoot, 'minimal_old_schema.db');
    const minDb = new DatabaseSync(minimalDbPath);
    minDb.exec(`
      CREATE TABLE "Patient" (id TEXT PRIMARY KEY);
      CREATE TABLE "Sample" (id TEXT PRIMARY KEY);
      CREATE TABLE "Staff" (id TEXT PRIMARY KEY);
      CREATE TABLE "License" (id TEXT PRIMARY KEY);
      CREATE TABLE "TestCatalog" (id TEXT PRIMARY KEY);
      CREATE TABLE "Settings" (id TEXT PRIMARY KEY, labName TEXT, doctorName TEXT, phone TEXT, whatsappNumber TEXT, address TEXT, reportHeader TEXT, reportFooter TEXT, labLicense TEXT);
      INSERT INTO "Settings" VALUES ('singleton', 'Old', 'Dr', '1', '1', 'Addr', 'H', 'F', 'L');
    `);
    const insMin = minDb.prepare('INSERT INTO "TestCatalog" (id) VALUES (?)');
    for (let i = 1; i <= 141; i++) insMin.run(`m-${i}`);
    minDb.close();
    standaloneBuilder.sanitizeSeedDatabaseFile(minimalDbPath);
    legacyBuilder.sanitizeSeedDatabaseFile(minimalDbPath);
    pass('Both seed scrubbers safely handle databases where newer tables/columns do not exist yet');

    // -------------------------------------------------------------------------
    // 2. Fresh sanitized DB starts an exact 48-hour TRIAL via /api/license/status
    // -------------------------------------------------------------------------
    const isolatedDataDir = path.join(tmpRoot, 'fresh_customer_data');
    fs.mkdirSync(isolatedDataDir, { recursive: true });
    process.env.LABRYO_DATA_DIR = isolatedDataDir;
    process.env.DATABASE_URL = `file:${standaloneDb.replace(/\\/g, '/')}`;
    delete process.env.LAB_LAN_CLIENT_MODE;

    const prismaMod = await import('../../apps/web/src/lib/prisma');
    prismaToDisconnect = prismaMod.prisma;

    const statusRoute = await import('../../apps/web/src/app/api/license/status/route');
    const firstRes = await statusRoute.GET();
    assert.equal(firstRes.status, 200, 'First /api/license/status must return 200 OK');
    const firstBody = await firstRes.json();

    assert.equal(firstBody.status, 'TRIAL', `Expected TRIAL on fresh DB, got ${JSON.stringify(firstBody)}`);
    assert.equal(firstBody.isLicensed, true, 'Fresh trial must have isLicensed=true');
    assert.equal(firstBody.isTrial, true, 'Fresh trial must have isTrial=true');
    assert.equal(firstBody.isExpired, false, 'Fresh trial must have isExpired=false');
    assert.equal(firstBody.daysLeft, 2, 'Fresh trial must start with 2 days');
    assert.ok(
      typeof firstBody.hoursLeft === 'number' && firstBody.hoursLeft >= 47 && firstBody.hoursLeft <= 48,
      `Fresh trial hoursLeft must be 47..48, got ${firstBody.hoursLeft}`
    );

    // Second call (after INITIAL_2_DAYS_FREE_TRIAL has been mirrored to License & SystemKV) MUST stay TRIAL
    const secondRes = await statusRoute.GET();
    assert.equal(secondRes.status, 200, 'Second /api/license/status must return 200 OK');
    const secondBody = await secondRes.json();
    assert.equal(secondBody.status, 'TRIAL', 'Repeat status check must remain TRIAL (no false INVALID lockout)');
    assert.equal(secondBody.isLicensed, true);
    assert.equal(secondBody.isExpired, false);
    assert.ok(secondBody.hoursLeft >= 47 && secondBody.hoursLeft <= 48);
    pass('Fresh sanitized DB initiates exact 48h TRIAL (status=TRIAL, isLicensed=true, isExpired=false, hoursLeft=48) and stays valid on repeat checks');

    // -------------------------------------------------------------------------
    // 3. readLicenseFromKvWithClient ignores TRIAL and INITIAL_* License rows
    // -------------------------------------------------------------------------
    const repoMod = await import('../../apps/web/src/lib/repos/settingsLicenseRepo');

    const trialOnlyClient = {
      $queryRawUnsafe: async () => [],
      license: {
        findFirst: async () => ({
          id: 'lic-trial',
          hardwareId: 'LAB-1111-2222-3333',
          signature: 'INITIAL_2_DAYS_FREE_TRIAL',
          expiryDate: new Date(Date.now() + 48 * 3600_000),
          tier: 'TRIAL',
        }),
      },
    } as any;

    const trialFallback = await repoMod.readLicenseFromKvWithClient(trialOnlyClient);
    assert.equal(
      trialFallback,
      null,
      'readLicenseFromKvWithClient must NEVER return isActivated=true for TRIAL / INITIAL_* rows'
    );

    const initialPrefixClient = {
      $queryRawUnsafe: async () => [],
      license: {
        findFirst: async () => ({
          id: 'lic-init',
          hardwareId: 'LAB-1111-2222-3333',
          signature: 'INITIAL_SEED_PLACEHOLDER',
          expiryDate: new Date(Date.now() + 48 * 3600_000),
          tier: 'MONTHLY',
        }),
      },
    } as any;

    const initialFallback = await repoMod.readLicenseFromKvWithClient(initialPrefixClient);
    assert.equal(initialFallback, null, 'readLicenseFromKvWithClient must ignore INITIAL_* signatures');

    const realKeyClient = {
      $queryRawUnsafe: async () => [],
      license: {
        findFirst: async () => ({
          id: 'lic-real',
          hardwareId: 'LAB-1111-2222-3333',
          signature: 'LIC2-eyJ2MiI6dHJ1ZX0.signature',
          expiryDate: new Date('2099-12-31T23:59:59.000Z'),
          tier: 'LIFETIME',
        }),
      },
    } as any;

    const realFallback = await repoMod.readLicenseFromKvWithClient(realKeyClient);
    assert.ok(realFallback && realFallback.isActivated === true, 'Real LIC2- row must still recover cleanly');
    assert.equal(realFallback?.licenseKey, 'LIC2-eyJ2MiI6dHJ1ZX0.signature');
    pass('readLicenseFromKvWithClient strictly ignores TRIAL / INITIAL_* rows while recovering real LIC2-/LIC- keys');

    // -------------------------------------------------------------------------
    // 4. licensing.ts /reg:64 & weak-fallback non-persistence checks
    // -------------------------------------------------------------------------
    const licensingMod = await import('../../apps/web/src/lib/licensing');
    assert.equal(licensingMod.isWeakFallbackMachineId('win32-x64-DESKTOP-ABC'), true);
    assert.equal(licensingMod.isWeakFallbackMachineId('win32-ia32-lab-pc'), true);
    assert.equal(licensingMod.isWeakFallbackMachineId('linux-x64-ci-runner'), true);
    assert.equal(licensingMod.isWeakFallbackMachineId('d4e5f6a7-1234-4b5c-9d8e-0123456789ab'), false);

    const licensingSrc = readSource('apps/web/src/lib/licensing.ts');
    assert.ok(
      licensingSrc.includes('query HKLM\\\\SOFTWARE\\\\Microsoft\\\\Cryptography /v MachineGuid /reg:64'),
      'licensing.ts must try /reg:64 first for 32/64-bit Windows MachineGuid consistency'
    );
    assert.ok(
      licensingSrc.includes("'query HKLM\\\\SOFTWARE\\\\Microsoft\\\\Cryptography /v MachineGuid'"),
      'licensing.ts must keep fallback query without /reg:64 for true 32-bit Windows'
    );
    assert.ok(
      licensingSrc.includes('if (isWeakFallbackMachineId(rawId)) return;'),
      'savePersistedHwidCache must refuse persisting weak platform-arch-COMPUTERNAME fallback'
    );
    pass('licensing.ts uses /reg:64 with 32-bit fallback and never persists weak fallback to .hwid_seal.json');

    // -------------------------------------------------------------------------
    // 5. Installer scripts staging scrubbing & upgraded Smoke Gate assertions
    // -------------------------------------------------------------------------
    for (const rel of ['tools/build-standalone-installer.js', 'tools/build-legacy-installer.js']) {
      const src = readSource(rel);
      assert.ok(src.includes("entry === 'secrets'"), `${rel} must scrub secrets/ from staging`);
      assert.ok(src.includes("entry === 'whatsapp_auth'"), `${rel} must scrub whatsapp_auth/ from staging`);
      assert.ok(src.includes("parsed.status === 'TRIAL'"), `${rel} Smoke Gate must assert status === 'TRIAL'`);
      assert.ok(src.includes('parsed.isLicensed === true'), `${rel} Smoke Gate must assert isLicensed === true`);
      assert.ok(src.includes('parsed.isExpired === false'), `${rel} Smoke Gate must assert isExpired === false`);
      assert.ok(src.includes('parsed.hoursLeft >= 47'), `${rel} Smoke Gate must assert hoursLeft >= 47`);
      assert.ok(src.includes("fetchUrl('/api/settings')"), `${rel} Smoke Gate must verify /api/settings`);
      assert.ok(src.includes('parsed.isConfigured !== false'), `${rel} Smoke Gate must assert isConfigured === false`);
    }
    pass('Both installer builders scrub secrets/ & whatsapp_auth/ and enforce TRIAL/48h + isConfigured=false in Smoke Gate');

    // -------------------------------------------------------------------------
    // 6. TrialLockGuard, LabOnboardingModal, FirstRunGuidedTour, Providers & ReceptionSidebar
    // -------------------------------------------------------------------------
    const trialGuardSrc = readSource('apps/web/src/components/TrialLockGuard.tsx');
    assert.ok(trialGuardSrc.includes('placeholder="LIC2-..."'), 'TrialLockGuard must use LIC2-... placeholder');
    assert.ok(!trialGuardSrc.includes('placeholder="LIC-..."'), 'TrialLockGuard must not keep old LIC-... placeholder');
    assert.ok(trialGuardSrc.includes('فترتك التجريبية المجانية نشطة'), 'TrialLockGuard must show welcoming 48h trial banner');
    assert.ok(trialGuardSrc.includes('تفعيل النسخة'), 'TrialLockGuard banner must include quick activation button');
    assert.ok(trialGuardSrc.includes('showActivateModal'), 'TrialLockGuard must include inline activation modal');
    assert.ok(trialGuardSrc.includes('trial-shell-frame'), 'TrialLockGuard must preserve AppShell viewport framing');
    pass('TrialLockGuard uses LIC2-... placeholder, welcoming 48h banner, inline activation modal, and safe AppShell sizing');

    const onboardingSrc = readSource('apps/web/src/components/LabOnboardingModal.tsx');
    assert.ok(onboardingSrc.includes('الخطوة {step} من 3'), 'LabOnboardingModal must be a 3-step wizard');
    assert.ok(onboardingSrc.includes("maxHeight: '90vh'"), 'LabOnboardingModal must constrain height to 90vh for 1366x768');
    assert.ok(onboardingSrc.includes('var(--bg-surface'), 'LabOnboardingModal must respect --bg-surface CSS variable');
    assert.ok(onboardingSrc.includes('var(--bg-card)'), 'LabOnboardingModal must respect --bg-card CSS variable');
    assert.ok(onboardingSrc.includes('var(--accent-cyan)'), 'LabOnboardingModal must respect --accent-cyan CSS variable');
    assert.ok(onboardingSrc.includes('var(--border-color)'), 'LabOnboardingModal must respect --border-color CSS variable');
    assert.ok(onboardingSrc.includes('هوية المختبر والمشرفين'), 'Step 1 must cover lab identity & supervisors');
    assert.ok(onboardingSrc.includes('بيانات التواصل والعملة'), 'Step 2 must cover contact info & currency');
    assert.ok(onboardingSrc.includes('تصميم الورق والطباعة'), 'Step 3 must cover paper design & printing');
    assert.ok(onboardingSrc.includes('resizeLogoFileToDataUrl'), 'Step 1 must support optional logo upload with canvas resize');
    assert.ok(onboardingSrc.includes('+ إضافة مشرف'), 'Step 1 must include + إضافة مشرف button');
    assert.ok(
      onboardingSrc.includes('PREPRINTED') &&
        onboardingSrc.includes('DIGITAL') &&
        onboardingSrc.includes('SANA_EDITORIAL_SWEEP') &&
        !onboardingSrc.includes('DIGITAL_TEMPLATES'),
      'Step 3 must offer Digital vs PREPRINTED without exposing template names/picker and auto-select SANA_EDITORIAL_SWEEP'
    );
    assert.ok(onboardingSrc.includes('FieldLabelWithTooltip') && onboardingSrc.includes('FieldHintLine'), 'LabOnboardingModal must provide tooltip (?) and explanation hint under every field');
    assert.ok(onboardingSrc.includes("new CustomEvent('labryo:start-guided-tour', { detail: { auto: true } })"), 'LabOnboardingModal must dispatch labryo:start-guided-tour after saving');
    pass('LabOnboardingModal implements 3-step RTL wizard, dark/light tokens, logo upload, hints under every field, and guided tour trigger');

    const tourSrc = readSource('apps/web/src/components/FirstRunGuidedTour.tsx');
    assert.ok(tourSrc.includes("labryo_guided_tour_v1_done"), 'FirstRunGuidedTour must track completion in localStorage');
    assert.ok(tourSrc.includes("labryo:start-guided-tour"), 'FirstRunGuidedTour must listen to labryo:start-guided-tour');
    for (const stepTitle of [
      'استقبال المريض السريع',
      'اختيار التحاليل والباقات',
      'إدخال النتائج والطباعة وواتساب',
      'ربط أجهزة المختبر والشبكة المحلية (LAN)',
      'النسخ الاحتياطي والفترة التجريبية (48 ساعة)',
    ]) {
      assert.ok(tourSrc.includes(stepTitle), `FirstRunGuidedTour must include step: ${stepTitle}`);
    }
    assert.ok(tourSrc.includes('التالي') && tourSrc.includes('السابق') && tourSrc.includes('تخطي') && tourSrc.includes('إنهاء الجولة'), 'FirstRunGuidedTour must provide Next/Prev/Skip/Finish controls');

    const providersSrc = readSource('apps/web/src/components/Providers.tsx');
    assert.ok(providersSrc.includes('<FirstRunGuidedTour />'), 'Providers.tsx must mount FirstRunGuidedTour');

    const sidebarSrc = readSource('apps/web/src/widgets/unified-workspace/ui/ReceptionSidebar.tsx');
    assert.ok(sidebarSrc.includes('دليل الاستخدام'), 'ReceptionSidebar must include دليل الاستخدام button');
    assert.ok(sidebarSrc.includes("labryo:start-guided-tour"), 'ReceptionSidebar دليل الاستخدام button must dispatch labryo:start-guided-tour');
    pass('FirstRunGuidedTour (5 steps + spotlight/fallback), Providers wiring, and ReceptionSidebar replay button verified');

    console.log(`\n✅ firstRunTrialAndOnboarding.test.ts: All ${passed}/${passed} checks passed!`);
  } finally {
    if (prismaToDisconnect) {
      try {
        await prismaToDisconnect.$disconnect();
      } catch {}
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('\n❌ firstRunTrialAndOnboarding.test.ts failed:', err);
  process.exit(1);
});
