/**
 * LAN Secondary Computers Default Full Permissions Regression Suite
 *
 * Verifies:
 * 1. Fresh-install default `defaultLanDeviceRole = 'ADMIN'` (Full Permissions) across LabContext, SQLite defaults & hydration.
 * 2. Approving a secondary LAN computer without an explicit role grants `ADMIN` (Full Permissions) by default.
 * 3. `ADMIN` paired LAN devices in `SINGLE_USER` mode have full operational & administrative access
 *    (settings, catalog, financials summary, audit logs, staff, sample delete, network diagnostics, /api/auth/me)
 *    with accurate `AuditLog` attribution (`device:<id>` + verified LAN IP).
 * 4. Physical host-only endpoints (`/api/backup/session`, `/api/whatsapp/share-desktop`, `/api/network/status` POST)
 *    remain strictly loopback-only even for `ADMIN` LAN devices.
 * 5. Lab owner can restrict any device via `set_role` (or change `defaultLanDeviceRole` / pick role at approval),
 *    immediately enforcing backend RBAC, blocking self-escalation, and broadcasting `ROLE_UPDATED` via SSE.
 * 6. `MULTI_USER` mode and unpaired/blocked LAN devices remain 100% locked down.
 * 7. UI contracts in NetworkSettingsPanel, NetworkSyncProvider, ReceptionSidebar, AppShell & SystemSettingsView.
 *
 * Strictly isolated inside `os.tmpdir()` — never touches production `lab.db` or `apps/web/data/`.
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { NextRequest } from 'next/server';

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
  console.log('=========================================================================');
  console.log('🧪 LAN SECONDARY COMPUTERS DEFAULT FULL PERMISSIONS REGRESSION SUITE');
  console.log('=========================================================================\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-lan-full-perms-'));
  const dbPath = path.join(tmpDir, 'lab.db');
  const testHmacKey = crypto.randomBytes(32).toString('hex');
  const testDeviceSecret = crypto.randomBytes(32).toString('hex');

  const prevEnv = {
    LABRYO_DATA_DIR: process.env.LABRYO_DATA_DIR,
    DATABASE_URL: process.env.DATABASE_URL,
    LABRYO_TRUSTED_PROXY_ACTIVE: process.env.LABRYO_TRUSTED_PROXY_ACTIVE,
    LABRYO_PEER_HMAC_KEY: process.env.LABRYO_PEER_HMAC_KEY,
    LABRYO_DEVICE_SECRET: process.env.LABRYO_DEVICE_SECRET,
    LAB_LAN_CLIENT_MODE: process.env.LAB_LAN_CLIENT_MODE,
    NEXT_PHASE: process.env.NEXT_PHASE,
    LABRYO_ALLOW_AUTO_PAIR: process.env.LABRYO_ALLOW_AUTO_PAIR,
  };

  process.env.LABRYO_DATA_DIR = tmpDir;
  process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=10000`;
  process.env.LABRYO_TRUSTED_PROXY_ACTIVE = '1';
  process.env.LABRYO_PEER_HMAC_KEY = testHmacKey;
  process.env.LABRYO_DEVICE_SECRET = testDeviceSecret;
  delete process.env.LAB_LAN_CLIENT_MODE;
  delete process.env.NEXT_PHASE;

  pushSchemaToTempDb(dbPath);

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const { signTrustedPeerHeadersSync } = await import('../../apps/web/src/lib/trustedPeerIpNode');
  const netMgr = await import('../../apps/web/src/lib/networkDeviceManager');
  const { DEFAULT_LAB_PROFILE } = await import('../../apps/web/src/components/LabContext');
  const { getSettingsSql, hydrateSettingsFromRow, updateSettingsSql } = await import(
    '../../apps/web/src/lib/repos/settingsLicenseRepo'
  );
  const { createTestSql } = await import('../../apps/web/src/lib/repos/catalogRepo');
  const { createPatientSql } = await import('../../apps/web/src/lib/repos/patientRepo');
  const { createSampleSql } = await import('../../apps/web/src/lib/repos/sampleRepo');

  const devicesRoute = await import('../../apps/web/src/app/api/network/devices/route');
  const pairRoute = await import('../../apps/web/src/app/api/network/pair/route');
  const statusRoute = await import('../../apps/web/src/app/api/network/status/route');
  const diagnosticsRoute = await import('../../apps/web/src/app/api/network/diagnostics/route');
  const meRoute = await import('../../apps/web/src/app/api/auth/me/route');
  const settingsRoute = await import('../../apps/web/src/app/api/settings/route');
  const testsIdRoute = await import('../../apps/web/src/app/api/tests/[id]/route');
  const finSummaryRoute = await import('../../apps/web/src/app/api/financials/summary/route');
  const auditLogsRoute = await import('../../apps/web/src/app/api/audit-logs/route');
  const staffRoute = await import('../../apps/web/src/app/api/staff/route');
  const patientsRoute = await import('../../apps/web/src/app/api/patients/route');
  const sampleIdRoute = await import('../../apps/web/src/app/api/samples/[id]/route');
  const sampleResultsRoute = await import('../../apps/web/src/app/api/samples/[id]/results/route');
  const backupSessionRoute = await import('../../apps/web/src/app/api/backup/session/route');
  const shareDesktopRoute = await import('../../apps/web/src/app/api/whatsapp/share-desktop/route');

  const loopbackHeaders = () => ({
    host: '127.0.0.1:8080',
    ...signTrustedPeerHeadersSync('127.0.0.1', testHmacKey)!,
  });

  const lanHeaders = (ip: string, token?: string) => ({
    host: '192.168.1.10:8080',
    ...signTrustedPeerHeadersSync(ip, testHmacKey)!,
    ...(token ? { 'x-device-token': token } : {}),
  });

  try {
    await initDbWAL();

    // -----------------------------------------------------------------
    // 1. Fresh-install default setting is ADMIN (Full Permissions)
    // -----------------------------------------------------------------
    console.log('▶ [1/7] Verifying fresh-install defaultLanDeviceRole = ADMIN...');
    assert.equal(DEFAULT_LAB_PROFILE.defaultLanDeviceRole, 'ADMIN');
    const freshSettings = await getSettingsSql();
    assert.equal(freshSettings.defaultLanDeviceRole, 'ADMIN');
    assert.equal(
      hydrateSettingsFromRow({ id: 'singleton', labName: '', extendedJson: '{"isConfigured":false}' })
        .defaultLanDeviceRole,
      'ADMIN'
    );
    console.log('   ✅ Fresh-install defaults verified');

    // -----------------------------------------------------------------
    // 2. Pairing approval without explicit role grants ADMIN (Full Permissions)
    // -----------------------------------------------------------------
    console.log('▶ [2/7] Verifying default pairing approval assigns ADMIN (full permissions)...');
    const pairReq1 = netMgr.createPairingRequest('حاسبة المختبر الفرعية 1', 'windows', '192.168.1.55');
    const approveRes1 = await devicesRoute.POST(
      new NextRequest('http://127.0.0.1:8080/api/network/devices', {
        method: 'POST',
        headers: { ...loopbackHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'approve', requestId: pairReq1.requestId }),
      })
    );
    assert.equal(approveRes1.status, 200);
    const approveJson1 = (await approveRes1.json()) as any;
    assert.equal(approveJson1.device.role, 'ADMIN', 'Default approval must assign ADMIN role');

    const checkRes1 = await pairRoute.POST(
      new NextRequest('http://192.168.1.10:8080/api/network/pair', {
        method: 'POST',
        headers: { ...lanHeaders('192.168.1.55'), 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'check', requestId: pairReq1.requestId }),
      })
    );
    const checkJson1 = (await checkRes1.json()) as any;
    assert.equal(checkJson1.status, 'APPROVED');
    assert.equal(checkJson1.device.role, 'ADMIN');
    const pc1Token: string = checkJson1.device.token;
    const pc1Id: string = checkJson1.device.id;
    assert.ok(pc1Token && pc1Token.startsWith('lab_'));

    // Direct networkDeviceManager default argument also defaults to ADMIN
    const directReq = netMgr.createPairingRequest('حاسبة مباشرة', 'windows', '192.168.1.56');
    const directDev = netMgr.approvePairingRequest(directReq.requestId);
    assert.ok(directDev && directDev.role === 'ADMIN');

    // auto_pair (when explicitly enabled) also uses defaultLanDeviceRole = ADMIN
    process.env.LABRYO_ALLOW_AUTO_PAIR = '1';
    const autoPairRes = await pairRoute.POST(
      new NextRequest('http://192.168.1.10:8080/api/network/pair', {
        method: 'POST',
        headers: { ...lanHeaders('192.168.1.57'), 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'auto_pair', name: 'حاسبة تلقائية', platform: 'windows' }),
      })
    );
    assert.equal(autoPairRes.status, 200);
    assert.equal(((await autoPairRes.json()) as any).device.role, 'ADMIN');
    delete process.env.LABRYO_ALLOW_AUTO_PAIR;
    console.log('   ✅ Default pairing approval (HTTP, direct, auto_pair) grants ADMIN verified');

    // -----------------------------------------------------------------
    // 3. Full permissions for default ADMIN LAN PC across lab & sensitive routes
    // -----------------------------------------------------------------
    console.log('▶ [3/7] Verifying full operational & admin access from ADMIN secondary PC...');
    const testCat = await createTestSql({
      name: 'Random Blood Sugar',
      code: 'RBS',
      category: 'Biochemistry',
      price: 5000,
      unit: 'mg/dL',
      refRangeLow: 70,
      refRangeHigh: 140,
    });
    const patient = await createPatientSql({
      name: 'حسين علي اختبار',
      phone: '07701234567',
      age: 30,
      gender: 'ذكر',
    });
    const sample1 = await createSampleSql({
      patientId: patient.id,
      testIds: [testCat.id],
      paidAmount: 5000,
    });
    const sample2 = await createSampleSql({
      patientId: patient.id,
      testIds: [testCat.id],
      paidAmount: 5000,
      allowDuplicate: true,
    });

    // /api/auth/me resolves ADMIN secondary PC as OWNER with full permissions
    const meRes = await meRoute.GET(
      new Request('http://192.168.1.10:8080/api/auth/me', {
        headers: lanHeaders('192.168.1.55', pc1Token),
      })
    );
    assert.equal(meRes.status, 200);
    const meJson = (await meRes.json()) as any;
    assert.equal(meJson.authenticated, true);
    assert.equal(meJson.authMode, 'SINGLE_USER');
    assert.equal(meJson.user.role, 'OWNER');
    assert.equal(meJson.user.isAdmin, true);
    assert.equal(meJson.user.deviceRole, 'ADMIN');
    assert.ok(meJson.permissions.includes('settings:manage'));
    assert.ok(meJson.permissions.includes('financials:manage'));

    // POST /api/settings (sensitiveAdmin) -> 200
    const settingsRes = await settingsRoute.POST(
      new Request('http://192.168.1.10:8080/api/settings', {
        method: 'POST',
        headers: { ...lanHeaders('192.168.1.55', pc1Token), 'content-type': 'application/json' },
        body: JSON.stringify({ labSubtitle: 'تم التحديث من الحاسبة الفرعية' }),
      })
    );
    assert.equal(settingsRes.status, 200, 'ADMIN secondary PC must be allowed to update /api/settings');

    // AuditLog attributes write to device:<id> + verified LAN IP
    const settingsAudit = await prisma.auditLog.findFirst({
      where: { entity: 'SETTINGS', action: 'UPDATE' },
      orderBy: { createdAt: 'desc' },
    });
    assert.ok(settingsAudit);
    assert.equal(settingsAudit.userId, `device:${pc1Id}`);
    assert.equal(settingsAudit.ipAddress, '192.168.1.55');

    // PATCH /api/tests/[id] (catalog price edit, sensitiveAdmin) -> 200
    const testPatchRes = await testsIdRoute.PATCH(
      new Request(`http://192.168.1.10:8080/api/tests/${testCat.id}`, {
        method: 'PATCH',
        headers: { ...lanHeaders('192.168.1.55', pc1Token), 'content-type': 'application/json' },
        body: JSON.stringify({ price: 6000 }),
      }),
      { params: { id: testCat.id } }
    );
    assert.equal(testPatchRes.status, 200, 'ADMIN secondary PC must be allowed to edit catalog prices');

    // GET /api/financials/summary (sensitiveAdmin) -> 200
    const finRes = await finSummaryRoute.GET(
      new Request('http://192.168.1.10:8080/api/financials/summary', {
        headers: lanHeaders('192.168.1.55', pc1Token),
      })
    );
    assert.equal(finRes.status, 200, 'ADMIN secondary PC must be allowed to view /api/financials/summary');

    // GET /api/audit-logs (sensitiveAdmin) -> 200
    const auditRes = await auditLogsRoute.GET(
      new NextRequest('http://192.168.1.10:8080/api/audit-logs', {
        headers: lanHeaders('192.168.1.55', pc1Token),
      })
    );
    assert.equal(auditRes.status, 200, 'ADMIN secondary PC must be allowed to view /api/audit-logs');

    // GET /api/network/diagnostics (sensitiveAdmin) -> 200
    const diagRes = await diagnosticsRoute.GET(
      new NextRequest('http://192.168.1.10:8080/api/network/diagnostics', {
        headers: lanHeaders('192.168.1.55', pc1Token),
      })
    );
    assert.equal(diagRes.status, 200, 'ADMIN secondary PC must be allowed to view /api/network/diagnostics');

    // POST /api/staff (sensitiveAdmin) -> 201
    const staffCreateRes = await staffRoute.POST(
      new Request('http://192.168.1.10:8080/api/staff', {
        method: 'POST',
        headers: { ...lanHeaders('192.168.1.55', pc1Token), 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'د. مدير من الفرعية',
          username: 'lan_owner_1',
          password: 'LanOwnerPass!2026',
          role: 'OWNER',
        }),
      })
    );
    assert.equal(staffCreateRes.status, 201, 'ADMIN secondary PC must be allowed to manage /api/staff');

    // DELETE /api/samples/[id] (sensitiveAdmin) -> 200
    const delSampleRes = await sampleIdRoute.DELETE(
      new Request(`http://192.168.1.10:8080/api/samples/${sample1.id}`, {
        method: 'DELETE',
        headers: lanHeaders('192.168.1.55', pc1Token),
      }),
      { params: Promise.resolve({ id: sample1.id }) }
    );
    assert.equal(delSampleRes.status, 200, 'ADMIN secondary PC must be allowed to delete samples');
    console.log('   ✅ Full lab & admin permissions + AuditLog attribution verified for ADMIN secondary PC');

    // -----------------------------------------------------------------
    // 4. Host-machine physical endpoints stay strictly loopback-only
    // -----------------------------------------------------------------
    console.log('▶ [4/7] Verifying host-only physical endpoints stay loopback-only...');
    const lanBackupRes = await backupSessionRoute.GET(
      new Request('http://192.168.1.10:8080/api/backup/session', {
        headers: lanHeaders('192.168.1.55', pc1Token),
      })
    );
    assert.equal(lanBackupRes.status, 403, 'Backup session must remain strictly loopback-only');

    const lanShareDesktopRes = await shareDesktopRoute.POST(
      new NextRequest('http://192.168.1.10:8080/api/whatsapp/share-desktop', {
        method: 'POST',
        headers: { ...lanHeaders('192.168.1.55', pc1Token), 'content-type': 'application/json' },
        body: JSON.stringify({ sampleId: sample2.id, phone: '07701234567' }),
      })
    );
    assert.equal(lanShareDesktopRes.status, 403, 'Host desktop WhatsApp automation must remain loopback-only');

    const lanNicPostRes = await statusRoute.POST(
      new NextRequest('http://192.168.1.10:8080/api/network/status', {
        method: 'POST',
        headers: { ...lanHeaders('192.168.1.55', pc1Token), 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'set_preferred_ip', ip: '192.168.1.99' }),
      })
    );
    assert.equal(lanNicPostRes.status, 403, 'Host NIC configuration must remain loopback-only');
    console.log('   ✅ Host-only physical endpoints strictly protected');

    // -----------------------------------------------------------------
    // 5. Lab owner restricts secondary PC via set_role -> immediate enforcement & anti-escalation
    // -----------------------------------------------------------------
    console.log('▶ [5/7] Verifying lab owner can restrict secondary PC via set_role & block self-escalation...');
    const sseEvents: any[] = [];
    const unsubSse = netMgr.registerSSEClient('lan-perms-spy', (ev) => sseEvents.push(ev));
    try {
      const restrictRes = await devicesRoute.POST(
        new NextRequest('http://127.0.0.1:8080/api/network/devices', {
          method: 'POST',
          headers: { ...loopbackHeaders(), 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'set_role', deviceId: pc1Id, role: 'RECEPTION' }),
        })
      );
      assert.equal(restrictRes.status, 200);
      assert.equal(((await restrictRes.json()) as any).device.role, 'RECEPTION');
    } finally {
      unsubSse();
    }

    assert.ok(
      sseEvents.some(
        (ev) =>
          ev.type === 'SYSTEM' &&
          ev.action === 'DEVICE_UPDATE' &&
          ev.data?.actionType === 'ROLE_UPDATED' &&
          ev.data?.role === 'RECEPTION'
      ),
      'set_role must broadcast DEVICE_UPDATE (ROLE_UPDATED) SSE event'
    );

    // /api/auth/me immediately reflects restricted RECEPTION role
    const restrictedMe = (await (
      await meRoute.GET(
        new Request('http://192.168.1.10:8080/api/auth/me', {
          headers: lanHeaders('192.168.1.55', pc1Token),
        })
      )
    ).json()) as any;
    assert.equal(restrictedMe.user.role, 'RECEPTION');
    assert.equal(restrictedMe.user.isAdmin, false);
    assert.equal(restrictedMe.user.deviceRole, 'RECEPTION');

    // Restricted RECEPTION device is immediately blocked from sensitiveAdmin & clinical results & self-escalation
    assert.equal(
      (
        await settingsRoute.POST(
          new Request('http://192.168.1.10:8080/api/settings', {
            method: 'POST',
            headers: { ...lanHeaders('192.168.1.55', pc1Token), 'content-type': 'application/json' },
            body: JSON.stringify({ currency: 'USD' }),
          })
        )
      ).status,
      403,
      'Restricted RECEPTION device must be blocked from POST /api/settings'
    );
    assert.equal(
      (
        await finSummaryRoute.GET(
          new Request('http://192.168.1.10:8080/api/financials/summary', {
            headers: lanHeaders('192.168.1.55', pc1Token),
          })
        )
      ).status,
      403,
      'Restricted RECEPTION device must be blocked from /api/financials/summary'
    );
    assert.equal(
      (
        await sampleResultsRoute.PUT(
          new Request(`http://192.168.1.10:8080/api/samples/${sample2.id}/results`, {
            method: 'PUT',
            headers: { ...lanHeaders('192.168.1.55', pc1Token), 'content-type': 'application/json' },
            body: JSON.stringify({ results: [{ id: sample2.tests[0].id, resultValue: '99' }] }),
          }),
          { params: { id: sample2.id } }
        )
      ).status,
      403,
      'Restricted RECEPTION device must be blocked from entering lab results'
    );
    assert.equal(
      (
        await devicesRoute.POST(
          new NextRequest('http://192.168.1.10:8080/api/network/devices', {
            method: 'POST',
            headers: { ...lanHeaders('192.168.1.55', pc1Token), 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'set_role', deviceId: pc1Id, role: 'ADMIN' }),
          })
        )
      ).status,
      403,
      'Restricted device must NOT be able to escalate its own role back to ADMIN'
    );

    // Reception-allowed route still works
    const recPatientsRes = await patientsRoute.GET(
      new Request('http://192.168.1.10:8080/api/patients', {
        headers: lanHeaders('192.168.1.55', pc1Token),
      })
    );
    assert.equal(recPatientsRes.status, 200, 'Restricted RECEPTION device retains reception access');

    // Lab owner restores full permissions -> immediate restoration
    const restoreAdminRes = await devicesRoute.POST(
      new NextRequest('http://127.0.0.1:8080/api/network/devices', {
        method: 'POST',
        headers: { ...loopbackHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'set_role', deviceId: pc1Id, role: 'ADMIN' }),
      })
    );
    assert.equal(restoreAdminRes.status, 200);
    assert.equal(
      (
        await finSummaryRoute.GET(
          new Request('http://192.168.1.10:8080/api/financials/summary', {
            headers: lanHeaders('192.168.1.55', pc1Token),
          })
        )
      ).status,
      200,
      'Restoring ADMIN role must immediately re-enable full access'
    );
    console.log('   ✅ Device restriction, SSE broadcast, anti-escalation & restoration verified');

    // -----------------------------------------------------------------
    // 6. Lab-wide defaultLanDeviceRole override & MULTI_USER / Unpaired guards
    // -----------------------------------------------------------------
    console.log('▶ [6/7] Verifying custom defaultLanDeviceRole override, MULTI_USER & unpaired security...');
    await updateSettingsSql({ defaultLanDeviceRole: 'TECHNICIAN' });
    const reqTechDefault = netMgr.createPairingRequest('حاسبة فني تلقائي', 'windows', '192.168.1.58');
    const approveTechRes = await devicesRoute.POST(
      new NextRequest('http://127.0.0.1:8080/api/network/devices', {
        method: 'POST',
        headers: { ...loopbackHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'approve', requestId: reqTechDefault.requestId }),
      })
    );
    assert.equal(approveTechRes.status, 200);
    assert.equal(
      ((await approveTechRes.json()) as any).device.role,
      'TECHNICIAN',
      'New approvals without explicit role must inherit custom defaultLanDeviceRole'
    );

    // Explicit role override at approval time takes precedence over default
    const reqAccOverride = netMgr.createPairingRequest('حاسبة محاسب مخصصة', 'windows', '192.168.1.59');
    const approveAccRes = await devicesRoute.POST(
      new NextRequest('http://127.0.0.1:8080/api/network/devices', {
        method: 'POST',
        headers: { ...loopbackHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'approve',
          requestId: reqAccOverride.requestId,
          role: 'ACCOUNTANT',
        }),
      })
    );
    assert.equal(approveAccRes.status, 200);
    assert.equal(((await approveAccRes.json()) as any).device.role, 'ACCOUNTANT');

    // Unpaired LAN computer -> 401
    assert.equal(
      (
        await settingsRoute.POST(
          new Request('http://192.168.1.10:8080/api/settings', {
            method: 'POST',
            headers: { ...lanHeaders('192.168.1.99'), 'content-type': 'application/json' },
            body: JSON.stringify({ labSubtitle: 'unpaired' }),
          })
        )
      ).status,
      401,
      'Unpaired LAN computer must receive 401'
    );

    // MULTI_USER mode -> even ADMIN paired LAN computer MUST log in with staff session
    await updateSettingsSql({ authMode: 'MULTI_USER' });
    const multiMe = (await (
      await meRoute.GET(
        new Request('http://192.168.1.10:8080/api/auth/me', {
          headers: lanHeaders('192.168.1.55', pc1Token),
        })
      )
    ).json()) as any;
    assert.equal(multiMe.authenticated, false, 'MULTI_USER must not auto-authenticate paired ADMIN LAN device');
    assert.equal(
      (
        await settingsRoute.POST(
          new Request('http://192.168.1.10:8080/api/settings', {
            method: 'POST',
            headers: { ...lanHeaders('192.168.1.55', pc1Token), 'content-type': 'application/json' },
            body: JSON.stringify({ labSubtitle: 'bypass-attempt' }),
          })
        )
      ).status,
      401,
      'MULTI_USER must reject ADMIN paired LAN device without staff session (401)'
    );
    console.log('   ✅ Custom defaultLanDeviceRole, explicit override, unpaired 401 & MULTI_USER lockdown verified');

    // -----------------------------------------------------------------
    // 7. UI Contracts check
    // -----------------------------------------------------------------
    console.log('▶ [7/7] Verifying UI wiring contracts across NetworkSettingsPanel, Sync, Sidebar & AppShell...');
    const readSrc = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const netPanelSrc = readSrc('apps/web/src/components/network/NetworkSettingsPanel.tsx');
    const syncSrc = readSrc('apps/web/src/components/NetworkSyncProvider.tsx');
    const sidebarSrc = readSrc('apps/web/src/widgets/unified-workspace/ui/ReceptionSidebar.tsx');
    const appShellSrc = readSrc('apps/web/src/components/AppShell.tsx');

    assert.ok(netPanelSrc.includes('defaultLanDeviceRole'), 'NetworkSettingsPanel must expose defaultLanDeviceRole control');
    assert.ok(netPanelSrc.includes("action: 'set_role'"), 'NetworkSettingsPanel must support changing paired device permissions');
    assert.ok(netPanelSrc.includes('SELECTABLE_PAIRED_DEVICE_ROLES'), 'NetworkSettingsPanel must offer role selection on approval and device list');
    assert.ok(!netPanelSrc.includes("handleApprovePairing(req.requestId, 'OPERATOR')"), 'NetworkSettingsPanel must no longer hardcode OPERATOR on approval');
    assert.ok(syncSrc.includes("actionType === 'ROLE_UPDATED'") && syncSrc.includes('notifyAuthStateChanged'), 'NetworkSyncProvider must refresh auth state on live ROLE_UPDATED events');
    assert.ok(sidebarSrc.includes('canPairedDeviceRoleAccessRoute'), 'ReceptionSidebar must honor restricted LAN device roles while keeping ADMIN full access');
    assert.ok(appShellSrc.includes('canPairedDeviceRoleAccessRoute'), 'AppShell must enforce restricted LAN device routes while keeping ADMIN full access');
    console.log('   ✅ All UI wiring contracts verified');

    console.log('\n✅ ALL 7/7 LAN SECONDARY COMPUTERS DEFAULT FULL PERMISSIONS CHECKS PASSED!');
  } finally {
    await shutdownDbCleanly().catch(() => {});
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ LAN DEVICE DEFAULT FULL PERMISSIONS TEST FAILED:', err);
  process.exit(1);
});
