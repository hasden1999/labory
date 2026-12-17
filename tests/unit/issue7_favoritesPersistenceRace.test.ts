/**
 * Issue 7 Regression Suite: Favorite Tests Persistence, Revision Monotonicity,
 * Logo Protection & JSON Backup Round-Trip (Settings + SystemKV Catalog Locks)
 *
 * Exercises real SQLite + `updateSettingsSql` + `getSettingsSql` +
 * real `PATCH /api/settings` & `GET /api/settings` +
 * `exportFullStoreJsonFromSqlite` & `restoreBackupUnified`.
 *
 * Run with: npx tsx tests/unit/issue7_favoritesPersistenceRace.test.ts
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
    ownTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-issue7-'));
    const dbPath = path.join(ownTmpDir, 'lab.db');
    process.env.LABRYO_DATA_DIR = ownTmpDir;
    process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000`;
    pushSchemaToTempDb(dbPath);
  }

  return { prevEnv, ownTmpDir };
}

async function patchSettings(
  body: Record<string, any>,
  patchHandler: (req: Request) => Promise<Response>,
  cookie?: string
) {
  const req = new Request('http://127.0.0.1:3000/api/settings', {
    method: 'PATCH',
    headers: {
      host: '127.0.0.1:3000',
      'content-type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
  const res = await patchHandler(req);
  assert.strictEqual(res.status, 200, `PATCH /api/settings expected 200, got ${res.status}`);
  return (await res.json()) as any;
}

async function runTests() {
  console.log('==================================================================');
  console.log('🧪 ISSUE 7: FAVORITES PERSISTENCE, REVISION & JSON BACKUP SUITE');
  console.log('==================================================================\n');

  const { prevEnv, ownTmpDir } = bootstrapIsolatedEnv();

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const { GET: settingsGet, PATCH: settingsPatch } = await import(
    '../../apps/web/src/app/api/settings/route'
  );
  const { createSessionSql, hashPassword, SESSION_COOKIE_NAME } = await import(
    '../../apps/web/src/lib/authSession'
  );
  const { getSettingsSql, updateSettingsSql } = await import(
    '../../apps/web/src/lib/repos/settingsLicenseRepo'
  );
  const {
    createTestSql,
    deleteTestSql,
    getUserCategoryEditedIds,
    getUserRangeEditedIds,
    getUserDeletedIds,
    CATEGORY_OVERRIDES_KV_KEY,
    RANGE_OVERRIDES_KV_KEY,
    DELETED_TESTS_KV_KEY,
  } = await import('../../apps/web/src/lib/repos/catalogRepo');
  const { createPatientSql } = await import('../../apps/web/src/lib/repos/patientRepo');
  const { createSampleSql } = await import('../../apps/web/src/lib/repos/sampleRepo');
  const { exportFullStoreJsonFromSqlite, restoreBackupUnified } = await import(
    '../../apps/web/src/lib/backupEngine'
  );

  try {
    await initDbWAL();

    const logoDataUri =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    // 1. Seed lab identity + logoUrl, then save favoriteTestIds via PATCH /api/settings
    console.log('▶ [1/4] Saving logoUrl & favoriteTestIds via PATCH /api/settings and verifying GET /api/settings...');
    await updateSettingsSql({
      labName: 'مختبر المفضلة الثابتة',
      logoUrl: logoDataUri,
      isConfigured: true,
    });

    const favSave = await patchSettings(
      { favoriteTestIds: ['t-cbc', 't-fbs', 't-tsh'] },
      settingsPatch
    );
    assert.deepStrictEqual(favSave.favoriteTestIds, ['t-cbc', 't-fbs', 't-tsh']);
    assert.strictEqual(favSave.logoUrl, logoDataUri);
    let lastRev = Number(favSave.settingsRevision || 0);
    assert.ok(lastRev >= 1, `Expected positive settingsRevision after PATCH, got ${lastRev}`);

    const getRes1 = await settingsGet(
      new Request('http://127.0.0.1:3000/api/settings', {
        headers: { host: '127.0.0.1:3000' },
      })
    );
    assert.strictEqual(getRes1.status, 200);
    const getBody1 = (await getRes1.json()) as any;
    assert.deepStrictEqual(getBody1.favoriteTestIds, ['t-cbc', 't-fbs', 't-tsh']);
    assert.strictEqual(getBody1.logoUrl, logoDataUri);
    assert.strictEqual(getBody1.settingsRevision, lastRev);
    console.log(`   ✅ favoriteTestIds saved & returned by GET /api/settings (revision=${lastRev})`);

    // Seed an OWNER session so subsequent MULTI_USER PATCH/GET calls stay authenticated (AUD-02)
    const ownerStaff = await prisma.staff.create({
      data: {
        name: 'مدير اختبار المفضلة',
        username: 'issue7_owner',
        passwordHash: hashPassword('Issue7Owner!2026'),
        role: 'OWNER',
        active: true,
      },
    });
    const ownerSession = await createSessionSql({
      userId: ownerStaff.id,
      userName: ownerStaff.name,
      role: 'OWNER',
      ipAddress: '127.0.0.1',
    });
    const ownerCookie = `${SESSION_COOKIE_NAME}=${ownerSession.signedToken}`;

    // 2. Partial PATCH updates to unrelated settings must preserve favoriteTestIds & logoUrl and bump settingsRevision monotonically
    console.log('▶ [2/4] Applying 5 unrelated partial PATCHes (paperSize, currency, authMode, cbcConfig, printerPrefs)...');
    const partialPatches: Array<{ label: string; body: Record<string, any> }> = [
      { label: 'paperSize', body: { paperSize: 'A5' } },
      { label: 'currency', body: { currency: 'USD' } },
      { label: 'authMode', body: { authMode: 'MULTI_USER' } },
      { label: 'cbcConfig', body: { cbcConfig: { showHistograms: false, layout: 'COMPACT' } } },
      { label: 'printerPrefs', body: { printerPrefs: { silentPrint: true, copies: 2 } } },
    ];

    for (const p of partialPatches) {
      const updated = await patchSettings(p.body, settingsPatch, ownerCookie);
      const nextRev = Number(updated.settingsRevision || 0);
      assert.ok(
        nextRev > lastRev,
        `settingsRevision must increase monotonically on "${p.label}" PATCH (${lastRev} -> ${nextRev})`
      );
      assert.deepStrictEqual(
        updated.favoriteTestIds,
        ['t-cbc', 't-fbs', 't-tsh'],
        `favoriteTestIds must be 100% preserved after "${p.label}" PATCH`
      );
      assert.strictEqual(
        updated.logoUrl,
        logoDataUri,
        `logoUrl must be 100% preserved after "${p.label}" PATCH`
      );
      lastRev = nextRev;
    }

    // 3. Stale stripped full-snapshot PATCH with empty logoUrl must NOT wipe stored logoUrl
    console.log('▶ [3/4] Verifying stale full-snapshot PATCH with empty logoUrl cannot wipe stored logoUrl...');
    const staleFullSnapRes = await patchSettings(
      {
        isConfigured: true,
        settingsRevision: 1, // stale revision must be ignored, never rolled back
        labName: 'مختبر المفضلة الثابتة',
        currency: 'USD',
        logoUrl: '',
        __strippedLocalSnapshot: true,
      },
      settingsPatch,
      ownerCookie
    );
    assert.ok(
      Number(staleFullSnapRes.settingsRevision) > lastRev,
      'Stale incoming settingsRevision must never roll back monotonic server revision'
    );
    assert.strictEqual(staleFullSnapRes.logoUrl, logoDataUri, 'Protected logoUrl must survive stale stripped snapshot');
    assert.deepStrictEqual(
      staleFullSnapRes.favoriteTestIds,
      ['t-cbc', 't-fbs', 't-tsh'],
      'favoriteTestIds must survive stale stripped snapshot'
    );

    const freshGet = (
      await (
        await settingsGet(
          new Request('http://127.0.0.1:3000/api/settings', {
            headers: { host: '127.0.0.1:3000', cookie: ownerCookie },
          })
        )
      ).json()
    ) as any;
    assert.deepStrictEqual(freshGet.favoriteTestIds, ['t-cbc', 't-fbs', 't-tsh']);
    assert.strictEqual(freshGet.logoUrl, logoDataUri);
    assert.strictEqual(freshGet.paperSize, 'A5');
    assert.strictEqual(freshGet.currency, 'USD');
    assert.strictEqual(freshGet.authMode, 'MULTI_USER');
    console.log('   ✅ favoriteTestIds, logoUrl & monotonic settingsRevision verified across all partial & stale PATCHes');

    // 4. JSON Backup Export & Restore round-trip preserves favoriteTestIds AND catalogLocks (SystemKV)
    console.log('▶ [4/4] Verifying JSON backup export & restore preserves favoriteTestIds and SystemKV catalogLocks...');
    const customTest = await createTestSql({
      name: 'QA Backup Locked Test',
      code: 'QA-BLK-1',
      category: 'Thyroid & Hormones',
      price: 10000,
      refRangeText: '1.0 - 5.0 (Locked)',
    });
    const toDeleteTest = await createTestSql({
      name: 'QA Backup Soft-Deleted Test',
      code: 'QA-BDEL-1',
      category: 'General',
      price: 7000,
    });
    await deleteTestSql(toDeleteTest.id);

    const pat = await createPatientSql({
      name: 'مصطفى كامل جواد',
      phone: '07708887766',
      age: 41,
      gender: 'MALE',
    });
    await createSampleSql({
      patientId: pat.id,
      testIds: [customTest.id],
      paidAmount: 10000,
    });

    const exported = await exportFullStoreJsonFromSqlite();
    assert.deepStrictEqual(
      exported.store.settings.favoriteTestIds,
      ['t-cbc', 't-fbs', 't-tsh'],
      'Exported JSON settings must include favoriteTestIds'
    );
    assert.ok(
      Array.isArray(exported.store.catalogLocks?.userCategoryEditedIds) &&
        exported.store.catalogLocks.userCategoryEditedIds.includes(customTest.id),
      'Exported JSON must include catalogLocks.userCategoryEditedIds'
    );
    assert.ok(
      Array.isArray(exported.store.catalogLocks?.userRangeEditedIds) &&
        exported.store.catalogLocks.userRangeEditedIds.includes(customTest.id),
      'Exported JSON must include catalogLocks.userRangeEditedIds'
    );
    assert.ok(
      Array.isArray(exported.store.catalogLocks?.userDeletedIds) &&
        exported.store.catalogLocks.userDeletedIds.includes(toDeleteTest.id),
      'Exported JSON must include catalogLocks.userDeletedIds'
    );

    // Wipe favoriteTestIds and SystemKV catalogLocks in live DB to prove restore actually restores them
    await updateSettingsSql({ favoriteTestIds: [] });
    await prisma.systemKV.deleteMany({
      where: {
        key: { in: [CATEGORY_OVERRIDES_KV_KEY, RANGE_OVERRIDES_KV_KEY, DELETED_TESTS_KV_KEY] },
      },
    });
    assert.deepStrictEqual((await getSettingsSql()).favoriteTestIds, []);
    assert.strictEqual((await getUserCategoryEditedIds(prisma)).size, 0);
    assert.strictEqual((await getUserRangeEditedIds(prisma)).size, 0);
    assert.strictEqual((await getUserDeletedIds(prisma)).size, 0);

    const restoreRes = await restoreBackupUnified({
      kind: 'jsonText',
      jsonText: JSON.stringify(exported.store),
      fileName: 'issue7_roundtrip.json',
    });
    assert.strictEqual(
      restoreRes.success,
      true,
      `JSON backup restore must succeed; got: ${restoreRes.message}`
    );

    const afterSettings = await getSettingsSql();
    assert.deepStrictEqual(
      afterSettings.favoriteTestIds,
      ['t-cbc', 't-fbs', 't-tsh'],
      'favoriteTestIds MUST survive JSON backup export/restore round-trip'
    );
    assert.strictEqual(afterSettings.logoUrl, logoDataUri, 'logoUrl MUST survive JSON backup round-trip');

    const restoredCatLocks = await getUserCategoryEditedIds(prisma);
    const restoredRangeLocks = await getUserRangeEditedIds(prisma);
    const restoredDelLocks = await getUserDeletedIds(prisma);
    assert.ok(restoredCatLocks.has(customTest.id), 'catalog:userCategoryEditedIds MUST survive JSON backup round-trip');
    assert.ok(restoredRangeLocks.has(customTest.id), 'catalog:userRangeEditedIds MUST survive JSON backup round-trip');
    assert.ok(restoredDelLocks.has(toDeleteTest.id), 'catalog:userDeletedIds MUST survive JSON backup round-trip');
    console.log('   ✅ favoriteTestIds, logoUrl & all 3 SystemKV catalogLocks survived JSON backup round-trip');

    console.log('\n==================================================================');
    console.log('✅ ALL 4/4 ISSUE 7 ASSERTIONS PASSED!');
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
    console.error('\n❌ ISSUE 7 TEST FAILED:', err);
    process.exit(1);
  });
