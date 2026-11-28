import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import {
  APP_RUNTIME_VERSION,
  APP_SCHEMA_VERSION,
  MIN_COMPATIBLE_WEB_VERSION,
  MIN_COMPATIBLE_DESKTOP_SHELL_VERSION,
  LABRYO_VERSION_HEADERS,
  compareSemverVersions,
} from '../../apps/web/src/lib/appVersion';
import {
  CLIENT_CACHE_VERSION_KEY,
  VERSION_MISMATCH_EVENT,
  PURGEABLE_VERSIONED_STORAGE_KEYS,
  purgeVersionedBrowserCaches,
  inspectServerVersionHeaders,
  recordVersionReloadAttempt,
  isVersionReloadLoopGuarded,
  checkDesktopShellCompatibility,
  registerInMemoryCacheClearer,
  __resetVersionHandshakeStateForTests,
} from '../../apps/web/src/lib/versionHandshake';
import {
  DEFAULT_LAB_PROFILE,
  reconcileAuthoritativeServerSettings,
} from '../../apps/web/src/components/LabContext';
import {
  CBC_STORAGE_KEYS,
  CBC_DEVICE_IDS,
  hydrateCbcConfigFromServer,
  readLocalCbcSnapshot,
  getPendingLegacyCbcBackup,
  getDeviceCbcFields,
  getActiveCbcFieldKeys,
  getLastSelectedCbcDevice,
} from '../../apps/web/src/lib/cbcDeviceConfig';
import { mergeFrequenciesStable } from '../../apps/web/src/widgets/unified-workspace/model/useUnifiedWorkspace';
import { middleware } from '../../apps/web/src/middleware';
import {
  getSettingsSql,
  updateSettingsSql,
  CbcMigrationConflictError,
} from '../../apps/web/src/lib/repos/settingsLicenseRepo';
import { PATCH as patchSettingsRoute } from '../../apps/web/src/app/api/settings/route';
import { GET as getTestsRoute } from '../../apps/web/src/app/api/tests/route';
import { GET as getEventsRoute } from '../../apps/web/src/app/api/network/events/route';
import { getServerBootId } from '../../apps/web/src/lib/networkDeviceManager';

class MemoryStorage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(index: number) {
    return Array.from(this.map.keys())[index] ?? null;
  }
  getItem(k: string): string | null {
    return this.map.has(k) ? this.map.get(k)! : null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, String(v));
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
  clear(): void {
    this.map.clear();
  }
}

function installMockBrowser() {
  const localStorage = new MemoryStorage();
  const sessionStorage = new MemoryStorage();
  const dispatched: Array<{ type: string; detail: any }> = [];
  const win = {
    localStorage,
    sessionStorage,
    location: { hostname: '192.168.1.100', origin: 'http://192.168.1.100:8080', reload: () => {} },
    dispatchEvent: (evt: any) => {
      dispatched.push({ type: evt.type, detail: evt.detail });
      return true;
    },
  };
  (globalThis as any).window = win;
  (globalThis as any).localStorage = localStorage;
  (globalThis as any).sessionStorage = sessionStorage;
  if (typeof (globalThis as any).CustomEvent !== 'function') {
    (globalThis as any).CustomEvent = class {
      type: string;
      detail: any;
      constructor(type: string, init?: { detail?: any }) {
        this.type = type;
        this.detail = init?.detail;
      }
    };
  }
  return { localStorage, sessionStorage, dispatched };
}

function uninstallMockBrowser() {
  delete (globalThis as any).window;
  delete (globalThis as any).localStorage;
  delete (globalThis as any).sessionStorage;
}

async function testMiddlewareAdditiveVersionHeaders() {
  console.log('▶ [1/8] Testing additive LAN version headers in middleware.ts...');
  const loopbackReq = new NextRequest('http://127.0.0.1:8080/api/settings', {
    headers: { host: '127.0.0.1:8080' },
  });
  const loopbackRes = await middleware(loopbackReq);
  assert.strictEqual(
    loopbackRes.headers.get(LABRYO_VERSION_HEADERS.VERSION),
    (process.env.LABRYO_APP_VERSION || APP_RUNTIME_VERSION).trim()
  );
  assert.strictEqual(loopbackRes.headers.get(LABRYO_VERSION_HEADERS.SCHEMA_VERSION), APP_SCHEMA_VERSION);
  assert.strictEqual(
    loopbackRes.headers.get(LABRYO_VERSION_HEADERS.MIN_CLIENT_VERSION),
    MIN_COMPATIBLE_WEB_VERSION
  );

  // Also present on non-loopback 401 unauthorized API response without altering JSON shape
  const lanUnauthReq = new NextRequest('http://192.168.1.50:8080/api/patients', {
    headers: { host: '192.168.1.50:8080' },
  });
  const lanUnauthRes = await middleware(lanUnauthReq);
  assert.strictEqual(lanUnauthRes.status, 401);
  assert.strictEqual(
    lanUnauthRes.headers.get(LABRYO_VERSION_HEADERS.VERSION),
    (process.env.LABRYO_APP_VERSION || APP_RUNTIME_VERSION).trim()
  );
  const body = await lanUnauthRes.json();
  assert.strictEqual(body.error, 'UNAUTHORIZED_DEVICE');
  console.log('   ✓ Additive version headers emitted on all middleware paths');
}

function testLabContextReconciliation() {
  console.log('▶ [2/8] Testing LabContext SQLite SoT & revision downgrade recovery...');
  const staleLocalProfile = {
    ...DEFAULT_LAB_PROFILE,
    labName: 'Stale Local Lab',
    settingsRevision: 42,
    customLetterheadUrl: 'data:image/png;base64,OLD',
    cbcConfig: { lastDevice: 'MINDRAY_5PART' },
    isConfigured: true,
  };

  // 2a. Cold boot (hasConfirmedServerSync = false): MUST accept restored DB with lower revision 30 < 42
  const coldBootRes = reconcileAuthoritativeServerSettings({
    prev: staleLocalProfile,
    remote: {
      labName: 'Restored Central Lab',
      settingsRevision: 30,
      isConfigured: true,
      // Note: customLetterheadUrl and cbcConfig intentionally omitted/deleted on restored DB
    },
    isClientDevice: false,
    hasConfirmedServerSync: false,
  });
  assert.strictEqual(coldBootRes.accepted, true, 'Cold boot must accept lower restored settingsRevision');
  assert.strictEqual(coldBootRes.merged.labName, 'Restored Central Lab');
  assert.strictEqual(coldBootRes.merged.settingsRevision, 30);
  assert.strictEqual(coldBootRes.merged.customLetterheadUrl, '', 'Deleted server fields must not resurrect from prev');
  assert.strictEqual(coldBootRes.merged.cbcConfig, undefined, 'Deleted cbcConfig must not resurrect from prev');

  // 2b. Same-boot out-of-order stale response (hasConfirmedServerSync = true, bypass = false) IS rejected
  const staleInFlight = reconcileAuthoritativeServerSettings({
    prev: staleLocalProfile,
    remote: { labName: 'Older In-Flight', settingsRevision: 30, isConfigured: true },
    isClientDevice: false,
    hasConfirmedServerSync: true,
    bypassRevisionDowngradeGuard: false,
  });
  assert.strictEqual(staleInFlight.accepted, false, 'Out-of-order lower revision within same boot must be dropped');

  // 2c. Post-restore SSE reconnect (bypassRevisionDowngradeGuard = true) MUST accept lower revision
  const postRestore = reconcileAuthoritativeServerSettings({
    prev: staleLocalProfile,
    remote: { labName: 'Restored Pre-Update Lab', settingsRevision: 12, isConfigured: true },
    isClientDevice: true,
    hasConfirmedServerSync: true,
    bypassRevisionDowngradeGuard: true,
  });
  assert.strictEqual(postRestore.accepted, true, 'Reconnect after serverBootId change must accept lower revision');
  assert.strictEqual(postRestore.merged.labName, 'Restored Pre-Update Lab');

  // 2d. Localhost unconfigured DB must NOT be masked by stale localStorage
  const unconfiguredHost = reconcileAuthoritativeServerSettings({
    prev: staleLocalProfile,
    remote: { labName: '', isConfigured: false, settingsRevision: 0 },
    isClientDevice: false,
    hasConfirmedServerSync: false,
  });
  assert.strictEqual(unconfiguredHost.isConfigured, false, 'Localhost SQLite isConfigured=false must stay false');
  console.log('   ✓ LabContext SQLite SoT & revision downgrade recovery passed');
}

async function testCbcResetAndConflictSafeMigration() {
  console.log('▶ [3/8] Testing CBC cross-PC reset propagation & HTTP 409 conflict-safe migration...');
  const { localStorage } = installMockBrowser();
  const original = await getSettingsSql();

  try {
    // 3a. Simulate upgraded empty SQLite DB + workstation local CBC customizations
    await updateSettingsSql({
      cbcRangeMode: undefined,
      cbcDemographicMatrix: undefined,
      cbcConfig: {},
    });
    const emptyDbSettings = await getSettingsSql();
    // Ensure fresh pre-migration state in localStorage
    localStorage.clear();
    localStorage.setItem(CBC_STORAGE_KEYS.LAST_DEVICE, 'MINDRAY_5PART');
    localStorage.setItem(CBC_STORAGE_KEYS.RANGE_MODE, 'GENERAL');
    localStorage.setItem(
      `${CBC_STORAGE_KEYS.CUSTOM_RANGES_PREFIX}MINDRAY_5PART`,
      JSON.stringify({ wbc: { name: 'WBC-Custom', refMin: 4.2, refMax: 10.5 } })
    );
    localStorage.setItem(
      `${CBC_STORAGE_KEYS.ACTIVE_FIELDS_PREFIX}MINDRAY_5PART`,
      JSON.stringify(['wbc', 'rbc', 'hgb', 'plt'])
    );

    const emptyHydration = hydrateCbcConfigFromServer({
      ...emptyDbSettings,
      cbcRangeMode: undefined,
      cbcDemographicMatrix: undefined,
      cbcConfig: undefined,
    });
    assert.strictEqual(emptyHydration.serverAuthoritative, false);
    assert.strictEqual(
      emptyHydration.needsManualMigrationPrompt,
      true,
      'Empty upgraded DB with local CBC data must prompt instead of silently uploading'
    );
    assert.strictEqual(getLastSelectedCbcDevice(), 'MINDRAY_5PART');
    assert.strictEqual(readLocalCbcSnapshot().hasCustomData, true);

    // 3b. Concurrent migration: PC #1 succeeds with expectedSettingsRevision; PC #2 gets HTTP 409!
    const baseRev = Number(emptyDbSettings.settingsRevision || 0);
    const pc1Req = new Request('http://127.0.0.1:8080/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedSettingsRevision: baseRev,
        cbcRangeMode: 'GENERAL',
        cbcDemographicMatrix: { GENERAL: { wbc: { min: 4.1, max: 10.8 } } },
        cbcConfig: {
          lastDevice: 'MINDRAY_5PART',
          customProfilesByDevice: {
            MINDRAY_5PART: { wbc: { name: 'WBC-PC1' } },
          },
          activeFieldsByDevice: {
            MINDRAY_5PART: ['wbc', 'rbc', 'hgb', 'plt'],
          },
          _migrationV1: {
            status: 'MIGRATED',
            migratedAt: new Date().toISOString(),
            sourceWorkstation: 'pc-1',
            schemaVersion: 1,
          },
        },
      }),
    });
    const pc1Res = await patchSettingsRoute(pc1Req);
    assert.strictEqual(pc1Res.status, 200, 'First migrating PC must succeed with HTTP 200');
    const pc1Json = await pc1Res.json();
    assert.strictEqual(pc1Json.cbcConfig?.lastDevice, 'MINDRAY_5PART');
    assert.ok(pc1Json.settingsRevision > baseRev);

    // PC #2 attempts migration with stale baseRev -> MUST get HTTP 409 CBC_MIGRATION_CONFLICT!
    const pc2Req = new Request('http://127.0.0.1:8080/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedSettingsRevision: baseRev,
        cbcRangeMode: 'DEMOGRAPHIC',
        cbcConfig: {
          lastDevice: 'SWELAB_3PART',
          _migrationV1: {
            status: 'MIGRATED',
            migratedAt: new Date().toISOString(),
            sourceWorkstation: 'pc-2',
            schemaVersion: 1,
          },
        },
      }),
    });
    const pc2Res = await patchSettingsRoute(pc2Req);
    assert.strictEqual(pc2Res.status, 409, 'Second concurrent migrating PC must receive HTTP 409');
    const pc2Json = await pc2Res.json();
    assert.strictEqual(pc2Json.error, 'CBC_MIGRATION_CONFLICT');
    assert.strictEqual(pc2Json.serverCbcConfig?.lastDevice, 'MINDRAY_5PART');
    assert.strictEqual(pc2Json.serverSettingsRevision, pc1Json.settingsRevision);

    // 3c. Already-migrated DB: PC #2 with differing local config archives backup non-destructively!
    localStorage.clear();
    localStorage.setItem(CBC_STORAGE_KEYS.LAST_DEVICE, 'SWELAB_3PART');
    localStorage.setItem(
      `${CBC_STORAGE_KEYS.CUSTOM_RANGES_PREFIX}SWELAB_3PART`,
      JSON.stringify({ hgb: { name: 'HGB-PC2' } })
    );
    const pc2Hydrated = hydrateCbcConfigFromServer(pc1Json);
    assert.strictEqual(pc2Hydrated.serverAuthoritative, true);
    assert.ok(pc2Hydrated.localBackupArchive, 'PC #2 differing local CBC config must be archived');
    assert.strictEqual(getPendingLegacyCbcBackup()?.lastDevice, 'SWELAB_3PART');
    // And server config now wins in live localStorage (SWELAB_3PART stale key removed!)
    assert.strictEqual(getLastSelectedCbcDevice(), 'MINDRAY_5PART');
    assert.strictEqual(localStorage.getItem(`${CBC_STORAGE_KEYS.CUSTOM_RANGES_PREFIX}SWELAB_3PART`), null);
    assert.deepStrictEqual(getActiveCbcFieldKeys('MINDRAY_5PART'), ['wbc', 'rbc', 'hgb', 'plt']);

    // 3d. Cross-PC reset propagation: PC #1 resets MINDRAY_5PART custom profile -> SQLite deletes key -> PC #2 removes local key!
    const afterReset = await updateSettingsSql({
      cbcConfig: {
        customProfilesByDevice: {
          MINDRAY_5PART: null,
        },
        activeFieldsByDevice: {
          MINDRAY_5PART: null,
        },
      },
    });
    assert.strictEqual(afterReset.cbcConfig?.customProfilesByDevice?.MINDRAY_5PART, undefined);
    hydrateCbcConfigFromServer(afterReset);
    assert.strictEqual(
      localStorage.getItem(`${CBC_STORAGE_KEYS.CUSTOM_RANGES_PREFIX}MINDRAY_5PART`),
      null,
      'Absent server device custom profile MUST be removed from localStorage across all 5 devices'
    );
    assert.strictEqual(
      localStorage.getItem(`${CBC_STORAGE_KEYS.ACTIVE_FIELDS_PREFIX}MINDRAY_5PART`),
      null,
      'Absent server activeFieldsByDevice MUST be removed from localStorage'
    );
    assert.strictEqual(
      getDeviceCbcFields('MINDRAY_5PART').find((f) => f.key === 'wbc')?.name,
      'WBC',
      'Factory default WBC name must be restored after cross-PC reset'
    );
    assert.strictEqual(CBC_DEVICE_IDS.length, 5);
  } finally {
    uninstallMockBrowser();
    await updateSettingsSql(original);
  }
  console.log('   ✓ CBC cross-PC reset & HTTP 409 conflict-safe migration passed');
}

async function testAtomicFavoriteTestOps() {
  console.log('▶ [4/8] Testing atomic favoriteTestOp (zero 2-PC concurrent clobber)...');
  const original = await getSettingsSql();
  try {
    await updateSettingsSql({ favoriteTestIds: [] });
    // PC #1 adds test-a, PC #2 adds test-b independently without sending full arrays
    const r1 = await updateSettingsSql({ favoriteTestOp: { action: 'add', testId: 'test-a', testCode: 'CBC' } });
    assert.deepStrictEqual(r1.favoriteTestIds, ['test-a']);
    const r2 = await updateSettingsSql({ favoriteTestOp: { action: 'add', testId: 'test-b', testCode: 'FBS' } });
    assert.deepStrictEqual(r2.favoriteTestIds, ['test-a', 'test-b']);
    const r3 = await updateSettingsSql({ favoriteTestOp: { action: 'remove', testId: 'test-a', testCode: 'CBC' } });
    assert.deepStrictEqual(r3.favoriteTestIds, ['test-b']);
    assert.strictEqual((r3 as any).favoriteTestOp, undefined, 'favoriteTestOp must never persist into extendedJson');
  } finally {
    await updateSettingsSql(original);
  }
  console.log('   ✓ Atomic favoriteTestOp passed');
}

function testFrequencyNonShadowing() {
  console.log('▶ [5/8] Testing server frequency authority (zero stale local shadowing)...');
  const stalePrev = { CBC: 1, OLD_TEST: 99 };
  const serverIncoming = { CBC: 500, FBS: 320 };
  const sessionDelta = { CBC: 2, TSH: 1 };

  const merged = mergeFrequenciesStable(stalePrev, serverIncoming, sessionDelta);
  assert.strictEqual(merged.CBC, 502, 'Server count (500) + session delta (2) must beat stale local count (1)');
  assert.strictEqual(merged.FBS, 320);
  assert.strictEqual(merged.TSH, 1);
  assert.strictEqual(merged.OLD_TEST, undefined, 'Stale deleted/unseen local keys must not shadow server baseline');
  console.log('   ✓ Frequency non-shadowing passed');
}

function testVersionHandshakeAndCachePurge() {
  console.log('▶ [6/8] Testing versioned cache purge, reload loop guard & ia32 v2.4.6 shell compatibility...');
  const { localStorage, sessionStorage, dispatched } = installMockBrowser();
  __resetVersionHandshakeStateForTests();

  let inMemoryCleared = 0;
  const unregister = registerInMemoryCacheClearer(() => {
    inMemoryCleared += 1;
  });

  try {
    // Seed ALL 4 storage classes
    // Class (A) Auth/Pairing -> MUST survive
    localStorage.setItem('labryo_device_token', 'lab_deadbeef');
    localStorage.setItem('lab_token', 'ls1.tok');
    localStorage.setItem('admin_token', 'ls1.admin');
    localStorage.setItem('lab_user', '{"id":"u1"}');
    localStorage.setItem('user_role', 'OWNER');
    // Class (B) Workstation prefs -> MUST survive
    localStorage.setItem('lab_theme_v2', 'dark');
    localStorage.setItem('labryo_guided_tour_v1_done', 'true');
    localStorage.setItem('labryo_workstation_id', 'ws_1234567890ab');
    localStorage.setItem('labryo_selected_printer_v1:ws_1234567890ab:report', 'HP LaserJet');
    sessionStorage.setItem('pwa_prompt_dismissed', 'true');
    // Legacy unmigrated CBC -> MUST survive purge so conflict-safe migration runs
    localStorage.setItem('labryo_cbc_last_device', 'MINDRAY_5PART');
    // Class (D) + versioned Class (C) -> MUST be purged
    for (const k of PURGEABLE_VERSIONED_STORAGE_KEYS) {
      localStorage.setItem(k, 'stale-value');
    }

    const res = purgeVersionedBrowserCaches('2.6.0', 'boot_999');
    assert.strictEqual(res.removedKeys.length, PURGEABLE_VERSIONED_STORAGE_KEYS.length);
    assert.strictEqual(localStorage.getItem(CLIENT_CACHE_VERSION_KEY), '2.6.0');
    assert.strictEqual(inMemoryCleared, 1, 'In-memory cache clearers must run on purge');

    for (const k of PURGEABLE_VERSIONED_STORAGE_KEYS) {
      assert.strictEqual(localStorage.getItem(k), null, `Purgeable key ${k} must be removed`);
    }
    // Verify 100% preservation of Class A, Class B, and unmigrated CBC
    assert.strictEqual(localStorage.getItem('labryo_device_token'), 'lab_deadbeef');
    assert.strictEqual(localStorage.getItem('lab_token'), 'ls1.tok');
    assert.strictEqual(localStorage.getItem('admin_token'), 'ls1.admin');
    assert.strictEqual(localStorage.getItem('lab_user'), '{"id":"u1"}');
    assert.strictEqual(localStorage.getItem('user_role'), 'OWNER');
    assert.strictEqual(localStorage.getItem('lab_theme_v2'), 'dark');
    assert.strictEqual(localStorage.getItem('labryo_guided_tour_v1_done'), 'true');
    assert.strictEqual(localStorage.getItem('labryo_workstation_id'), 'ws_1234567890ab');
    assert.strictEqual(localStorage.getItem('labryo_selected_printer_v1:ws_1234567890ab:report'), 'HP LaserJet');
    assert.strictEqual(sessionStorage.getItem('pwa_prompt_dismissed'), 'true');
    assert.strictEqual(localStorage.getItem('labryo_cbc_last_device'), 'MINDRAY_5PART');

    // Test mismatch detection & 60s reload loop guard
    const now = 1_700_000_000_000;
    const mismatch = inspectServerVersionHeaders(
      {
        [LABRYO_VERSION_HEADERS.VERSION]: '2.6.0',
        [LABRYO_VERSION_HEADERS.SCHEMA_VERSION]: APP_SCHEMA_VERSION,
        [LABRYO_VERSION_HEADERS.MIN_CLIENT_VERSION]: '2.5.0',
      },
      { clientVersion: '2.5.2', nowMs: now }
    );
    assert.ok(mismatch);
    assert.strictEqual(mismatch!.isBreaking, false);
    assert.strictEqual(mismatch!.reloadLoopGuarded, false);
    assert.strictEqual(dispatched.length, 1);
    assert.strictEqual(dispatched[0].type, VERSION_MISMATCH_EVENT);

    recordVersionReloadAttempt('2.5.2', '2.6.0', now);
    assert.strictEqual(isVersionReloadLoopGuarded('2.5.2', '2.6.0', now + 10_000), true);
    assert.strictEqual(isVersionReloadLoopGuarded('2.5.2', '2.6.0', now + 65_000), false);

    // Breaking drift when client < minClientVersion
    __resetVersionHandshakeStateForTests();
    const breaking = inspectServerVersionHeaders(
      {
        [LABRYO_VERSION_HEADERS.VERSION]: '3.0.0',
        [LABRYO_VERSION_HEADERS.SCHEMA_VERSION]: '150',
        [LABRYO_VERSION_HEADERS.MIN_CLIENT_VERSION]: '2.9.0',
      },
      { clientVersion: '2.5.2', nowMs: now }
    );
    assert.strictEqual(breaking?.isBreaking, true);

    // ia32 v2.4.6 shell compatibility check
    const legacyShell = checkDesktopShellCompatibility('2.4.6');
    assert.strictEqual(legacyShell.compatible, true, 'ia32 v2.4.6 Electron LAN client must remain compatible');
    assert.strictEqual(legacyShell.minShellVersion, MIN_COMPATIBLE_DESKTOP_SHELL_VERSION);
    assert.strictEqual(checkDesktopShellCompatibility('2.3.9').compatible, false);
    assert.strictEqual(compareSemverVersions('2.5.3', '2.5.3-beta.1'), 1);
  } finally {
    unregister();
    uninstallMockBrowser();
  }
  console.log('   ✓ Versioned cache purge, reload loop guard & ia32 v2.4.6 compatibility passed');
}

async function testBootIdInEtagAndSseConnected() {
  console.log('▶ [7/8] Testing serverBootId in /api/tests ETag & SSE connected frame...');
  const bootId = getServerBootId();
  assert.ok(bootId.length > 0, 'getServerBootId() must return non-empty boot ID');

  const testsRes = await getTestsRoute(new Request('http://127.0.0.1:8080/api/tests'));
  assert.strictEqual(testsRes.status, 200);
  const etag = testsRes.headers.get('etag') || '';
  assert.ok(etag.includes(`tests-${bootId}-`), `Expected ETag to include serverBootId (${bootId}), got ${etag}`);
  const testsJson = await testsRes.json();
  assert.strictEqual(typeof testsJson.catalogVersion, 'number', 'JSON catalogVersion must remain numeric');

  // Verify SSE connected event emits serverBootId & serverVersion
  const ac = new AbortController();
  const sseReq = new NextRequest('http://127.0.0.1:8080/api/network/events', {
    headers: { host: '127.0.0.1:8080' },
    signal: ac.signal,
  });
  const sseRes = await getEventsRoute(sseReq);
  assert.strictEqual(sseRes.status, 200);
  const reader = sseRes.body!.getReader();
  const { value } = await reader.read();
  ac.abort();
  await reader.cancel().catch(() => {});
  const chunk = new TextDecoder().decode(value);
  assert.ok(chunk.includes('event: connected'), 'First SSE frame must be connected event');
  const dataLine = chunk.split('\n').find((l) => l.startsWith('data: '));
  assert.ok(dataLine, 'SSE connected frame must include data JSON');
  const parsed = JSON.parse(dataLine!.slice(6));
  assert.strictEqual(parsed.serverBootId, bootId);
  assert.strictEqual(parsed.serverVersion, (process.env.LABRYO_APP_VERSION || APP_RUNTIME_VERSION).trim());
  console.log('   ✓ serverBootId verified in ETag and SSE connected frame');
}

function testStaticHygieneAndPrinterIsolation() {
  console.log('▶ [8/8] Testing PaperDesignerV2 demo-data removal, PrintPreviewModal wsKey & UpdateNotificationBanner...');
  const root = path.resolve(__dirname, '..', '..');

  const designerSrc = fs.readFileSync(
    path.join(root, 'apps/web/src/components/workspace/PaperDesignerV2.tsx'),
    'utf8'
  );
  assert.ok(
    !designerSrc.includes("labProfile.labName || 'مختبر الرضا"),
    'PaperDesignerV2 must not hydrate hardcoded demo labName into mutable state'
  );
  assert.ok(
    !designerSrc.includes("labProfile.doctorName || 'د. أحمد الرضا'"),
    'PaperDesignerV2 must not hydrate hardcoded demo supervisor into mutable state'
  );

  const printModalSrc = fs.readFileSync(
    path.join(root, 'apps/web/src/components/common/PrintPreviewModal.tsx'),
    'utf8'
  );
  assert.ok(
    !printModalSrc.includes('return `lan_${host}`'),
    'PrintPreviewModal must not collide LAN clients on server IP lan_${host}'
  );
  assert.ok(
    printModalSrc.includes("localStorage.setItem('labryo_workstation_id'"),
    'PrintPreviewModal must auto-generate and persist stable labryo_workstation_id'
  );

  const bannerSrc = fs.readFileSync(
    path.join(root, 'apps/web/src/components/common/UpdateNotificationBanner.tsx'),
    'utf8'
  );
  assert.ok(
    !bannerSrc.includes('labryo_intake_draft'),
    'UpdateNotificationBanner must replace legacy labryo_intake_draft with hasPendingIntakeChanges()'
  );
  assert.ok(
    bannerSrc.includes('hasPendingIntakeChanges()'),
    'UpdateNotificationBanner must call hasPendingIntakeChanges()'
  );

  const conflictErr = new CbcMigrationConflictError({ lastDevice: 'SWELAB_3PART' }, 5);
  assert.strictEqual(conflictErr.status, 409);
  assert.strictEqual(conflictErr.code, 'CBC_MIGRATION_CONFLICT');
  console.log('   ✓ Static hygiene & workstation isolation invariants passed');
}

async function main() {
  console.log('🧪 Running Wave 4A State SoT, Versioned Cache & LAN Handshake Verification Suite...');
  await testMiddlewareAdditiveVersionHeaders();
  testLabContextReconciliation();
  await testCbcResetAndConflictSafeMigration();
  await testAtomicFavoriteTestOps();
  testFrequencyNonShadowing();
  testVersionHandshakeAndCachePurge();
  await testBootIdInEtagAndSseConnected();
  testStaticHygieneAndPrinterIsolation();
  console.log('✅ ALL WAVE 4A STATE SOT & LAN HANDSHAKE TESTS PASSED.');
}

main().catch((err) => {
  console.error('❌ Wave 4A test suite failed:', err);
  process.exit(1);
});
