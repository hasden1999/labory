/**
 * Hardening Regression Suite for RBAC Field Guards, Staff/Settings Anti-Lockout,
 * Post-Print Device Overwrite Lock, Add-On Amendments, Issued Reports Registry & UI Contracts.
 *
 * Strictly isolated in os.tmpdir() — never touches production lab.db.
 * Run with: npx tsx tests/security/rbacLockAndAuditHardening.test.ts
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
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

function makeReq(url: string, method: string, cookie?: string, body?: unknown): NextRequest {
  const headers: Record<string, string> = { host: '127.0.0.1:8080' };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return new NextRequest(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function runTests() {
  console.log('========================================================================');
  console.log('🛡️  RBAC, POST-PRINT LOCK, DEVICE LOCK & AUDIT HARDENING REGRESSION SUITE');
  console.log('========================================================================\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-rbac-lock-hardening-'));
  const dbPath = path.join(tmpDir, 'lab.db');
  const prevEnv = {
    LABRYO_DATA_DIR: process.env.LABRYO_DATA_DIR,
    DATABASE_URL: process.env.DATABASE_URL,
    LAB_LAN_CLIENT_MODE: process.env.LAB_LAN_CLIENT_MODE,
    LAB_DISABLE_DB_LOCK: process.env.LAB_DISABLE_DB_LOCK,
    LABRYO_TRUSTED_PROXY_ACTIVE: process.env.LABRYO_TRUSTED_PROXY_ACTIVE,
    LABRYO_PEER_HMAC_KEY: process.env.LABRYO_PEER_HMAC_KEY,
  };

  delete process.env.LAB_LAN_CLIENT_MODE;
  delete process.env.LAB_DISABLE_DB_LOCK;
  delete process.env.LABRYO_TRUSTED_PROXY_ACTIVE;
  delete process.env.LABRYO_PEER_HMAC_KEY;
  process.env.LABRYO_DATA_DIR = tmpDir;
  process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=10000`;

  pushSchemaToTempDb(dbPath);

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const authSession = await import('../../apps/web/src/lib/authSession');
  const repos = await import('../../apps/web/src/lib/repos');
  const settingsRoute = await import('../../apps/web/src/app/api/settings/route');
  const staffRoute = await import('../../apps/web/src/app/api/staff/route');
  const staffIdRoute = await import('../../apps/web/src/app/api/staff/[id]/route');
  const sampleIdRoute = await import('../../apps/web/src/app/api/samples/[id]/route');
  const sampleTestsRoute = await import('../../apps/web/src/app/api/samples/[id]/tests/route');
  const sampleResultsRoute = await import('../../apps/web/src/app/api/samples/[id]/results/route');
  const sampleMarkPrintedRoute = await import('../../apps/web/src/app/api/samples/[id]/mark-printed/route');
  const sampleMarkDeliveredRoute = await import('../../apps/web/src/app/api/samples/[id]/mark-delivered/route');
  const shiftCurrentRoute = await import('../../apps/web/src/app/api/financials/shifts/current/route');
  const shiftOpenRoute = await import('../../apps/web/src/app/api/financials/shifts/open/route');
  const deviceApplyRoute = await import('../../apps/web/src/app/api/devices/incoming-results/[id]/apply/route');
  const auditLogsRoute = await import('../../apps/web/src/app/api/audit-logs/route');

  try {
    await initDbWAL();

    // ------------------------------------------------------------------
    // 1. Server Anti-Lockout on MULTI_USER + Settings Audit Logging
    // ------------------------------------------------------------------
    console.log('▶ [1/6] Testing MULTI_USER anti-lockout guard & /api/settings AuditLog...');
    const prematureMultiRes = await settingsRoute.POST(
      makeReq('http://127.0.0.1:8080/api/settings', 'POST', undefined, { authMode: 'MULTI_USER' })
    );
    assert.equal(prematureMultiRes.status, 400, 'Must block enabling MULTI_USER over HTTP when no active OWNER exists');
    assert.equal((await prematureMultiRes.json()).code, 'NO_ACTIVE_OWNER');

    // Create first OWNER via POST /api/staff and confirm NO duplicate AuditLog rows
    const beforeCreateAuditCount = await prisma.auditLog.count({ where: { entity: 'STAFF', action: 'CREATE' } });
    const createOwnerRes = await staffRoute.POST(
      makeReq('http://127.0.0.1:8080/api/staff', 'POST', undefined, {
        name: 'د. أحمد المالك',
        username: 'owner_main',
        password: 'OwnerPass!2026',
        pin: '4829',
        role: 'OWNER',
      })
    );
    assert.equal(createOwnerRes.status, 201);
    const ownerRow = await createOwnerRes.json();
    const afterCreateAuditCount = await prisma.auditLog.count({ where: { entity: 'STAFF', action: 'CREATE' } });
    assert.equal(
      afterCreateAuditCount - beforeCreateAuditCount,
      1,
      'POST /api/staff must record exactly ONE AuditLog row (no duplicates)'
    );

    // Duplicate PIN check on active staff
    const dupPinRes = await staffRoute.POST(
      makeReq('http://127.0.0.1:8080/api/staff', 'POST', undefined, {
        name: 'فني مكرر PIN',
        username: 'tech_dup_pin',
        password: 'TechPass!2026',
        pin: '4829',
        role: 'TECHNICIAN',
      })
    );
    assert.equal(dupPinRes.status, 400, 'Creating active staff with duplicate PIN must be rejected with 400');

    // Server must block disabling, demoting, or deleting the last active OWNER
    const disableLastOwnerRes = await staffIdRoute.PATCH(
      makeReq(`http://127.0.0.1:8080/api/staff/${ownerRow.id}`, 'PATCH', undefined, { active: false }),
      { params: Promise.resolve({ id: ownerRow.id }) }
    );
    assert.equal(disableLastOwnerRes.status, 400, 'Server must block deactivating last active OWNER');

    const demoteLastOwnerRes = await staffIdRoute.PATCH(
      makeReq(`http://127.0.0.1:8080/api/staff/${ownerRow.id}`, 'PATCH', undefined, { role: 'TECHNICIAN' }),
      { params: Promise.resolve({ id: ownerRow.id }) }
    );
    assert.equal(demoteLastOwnerRes.status, 400, 'Server must block demoting last active OWNER');

    const deleteLastOwnerRes = await staffIdRoute.DELETE(
      makeReq(`http://127.0.0.1:8080/api/staff/${ownerRow.id}`, 'DELETE'),
      { params: Promise.resolve({ id: ownerRow.id }) }
    );
    assert.equal(deleteLastOwnerRes.status, 400, 'Server must block deleting last active OWNER');

    // Now enabling MULTI_USER succeeds AND writes an AuditLog entry on entity=SETTINGS
    const enableMultiRes = await settingsRoute.POST(
      makeReq('http://127.0.0.1:8080/api/settings', 'POST', undefined, { authMode: 'MULTI_USER' })
    );
    assert.equal(enableMultiRes.status, 200, 'Enabling MULTI_USER must succeed once active OWNER exists');

    const settingsAudit = await prisma.auditLog.findFirst({
      where: { entity: 'SETTINGS', action: 'UPDATE' },
      orderBy: { createdAt: 'desc' },
    });
    assert.ok(settingsAudit, 'POST /api/settings must write an AuditLog entry');
    const settingsAuditJson = JSON.parse(settingsAudit.details || '{}');
    assert.equal(settingsAuditJson.newData?.authMode, 'MULTI_USER');
    console.log('   ✅ Anti-lockout, PIN uniqueness, single staff audit & settings audit verified');

    // ------------------------------------------------------------------
    // 2. Field-Level RBAC on PATCH /api/samples/[id], Shifts & Mark-Delivered
    // ------------------------------------------------------------------
    console.log('▶ [2/6] Testing field-level RBAC on PATCH /api/samples/[id], shifts & mark-delivered...');
    const makeRoleSession = async (role: 'OWNER' | 'PATHOLOGIST' | 'TECHNICIAN' | 'RECEPTION' | 'ACCOUNTANT', existingId?: string) => {
      let id = existingId;
      let name = `Staff ${role}`;
      if (!id) {
        const created = await repos.addStaffMemberSql({
          name,
          username: `u_${role.toLowerCase()}_h`,
          password: `Pass_${role}!2026`,
          role,
        });
        id = created.id;
        name = created.name;
      }
      const sess = await authSession.createSessionSql({
        userId: id!,
        userName: name,
        role,
        ipAddress: '127.0.0.1',
      });
      return { id: id!, name, cookie: `${authSession.SESSION_COOKIE_NAME}=${sess.signedToken}` };
    };

    const owner = await makeRoleSession('OWNER', ownerRow.id);
    const patho = await makeRoleSession('PATHOLOGIST');
    const tech = await makeRoleSession('TECHNICIAN');
    const reception = await makeRoleSession('RECEPTION');
    const accountant = await makeRoleSession('ACCOUNTANT');

    // Verify PATCH /api/staff/[id] writes exactly ONE audit row
    const beforePatchStaffAudit = await prisma.auditLog.count({ where: { entity: 'STAFF', action: 'UPDATE' } });
    const renameTechRes = await staffIdRoute.PATCH(
      makeReq(`http://127.0.0.1:8080/api/staff/${tech.id}`, 'PATCH', owner.cookie, { phone: '07701234567' }),
      { params: Promise.resolve({ id: tech.id }) }
    );
    assert.equal(renameTechRes.status, 200);
    const afterPatchStaffAudit = await prisma.auditLog.count({ where: { entity: 'STAFF', action: 'UPDATE' } });
    assert.equal(afterPatchStaffAudit - beforePatchStaffAudit, 1, 'PATCH /api/staff/[id] must write exactly ONE AuditLog');

    const test1 = await repos.createTestSql({
      name: 'Fasting Blood Sugar',
      code: 'FBS',
      category: 'Biochemistry',
      price: 10000,
      unit: 'mg/dL',
      refRangeLow: 70,
      refRangeHigh: 100,
    });
    const test2 = await repos.createTestSql({
      name: 'Blood Urea',
      code: 'UREA',
      category: 'Biochemistry',
      price: 10000,
      unit: 'mg/dL',
      refRangeLow: 15,
      refRangeHigh: 45,
    });
    const sample = await repos.createSampleSql({
      patient: { name: 'سالم كريم اختبار', age: 40, gender: 'ذكر', phone: '07705554433' },
      testIds: [test1.id],
      paidAmount: 4000,
    });

    // TECHNICIAN cannot alter paidAmount or discount via PATCH /api/samples/[id]
    const techMoneyPatch = await sampleIdRoute.PATCH(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}`, 'PATCH', tech.cookie, { paidAmount: 10000 }),
      { params: Promise.resolve({ id: sample.id }) }
    );
    assert.equal(techMoneyPatch.status, 403, 'TECHNICIAN must be blocked (403) from modifying financial fields on sample');

    // RECEPTION cannot alter clinical notes or clinicalContextJson via PATCH /api/samples/[id]
    const recClinicalPatch = await sampleIdRoute.PATCH(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}`, 'PATCH', reception.cookie, {
        notes: 'Unauthorized clinical note',
      }),
      { params: Promise.resolve({ id: sample.id }) }
    );
    assert.equal(recClinicalPatch.status, 403, 'RECEPTION must be blocked (403) from modifying clinical notes');

    // RECEPTION cannot apply > 50% discount on PATCH /api/samples/[id]
    const recBigDiscount = await sampleIdRoute.PATCH(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}`, 'PATCH', reception.cookie, { discountPercent: 80 }),
      { params: Promise.resolve({ id: sample.id }) }
    );
    assert.equal(recBigDiscount.status, 403, 'Discounts > 50% must require OWNER on PATCH /api/samples/[id]');

    // RECEPTION CAN still collect normal debt payment
    const recPayOk = await sampleIdRoute.PATCH(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}`, 'PATCH', reception.cookie, { paidAmount: 10000 }),
      { params: Promise.resolve({ id: sample.id }) }
    );
    assert.equal(recPayOk.status, 200, 'RECEPTION must remain allowed to record payment on PATCH /api/samples/[id]');

    // Shifts & mark-delivered RBAC alignment
    assert.equal(
      (await shiftCurrentRoute.GET(makeReq('http://127.0.0.1:8080/api/financials/shifts/current', 'GET', tech.cookie))).status,
      403,
      'TECHNICIAN must get 403 on GET /api/financials/shifts/current'
    );
    assert.equal(
      (await shiftOpenRoute.POST(makeReq('http://127.0.0.1:8080/api/financials/shifts/open', 'POST', patho.cookie, { startingCash: 0 }))).status,
      403,
      'PATHOLOGIST must get 403 on POST /api/financials/shifts/open'
    );
    assert.equal(
      (
        await sampleMarkDeliveredRoute.POST(
          makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/mark-delivered`, 'POST', accountant.cookie, { channel: 'DIRECT' }),
          { params: Promise.resolve({ id: sample.id }) }
        )
      ).status,
      403,
      'ACCOUNTANT must get 403 on POST /api/samples/[id]/mark-delivered'
    );
    console.log('   ✅ Field-level sample RBAC, shift RBAC & mark-delivered RBAC verified');

    // ------------------------------------------------------------------
    // 3. Post-Print Lock in Device Auto-Ingest & Inbox Apply + Amendment on Force Overwrite
    // ------------------------------------------------------------------
    console.log('▶ [3/6] Testing post-print lock protection in device auto-ingest & inbox apply...');
    // Verify post-print lock is disabled by default, then opt-in via POST /api/settings (and audit-log enabling)
    const defaultLockSettings = await repos.getSettingsSql();
    assert.equal(defaultLockSettings.lockReportsAfterPrint, false, 'lockReportsAfterPrint must default to false');
    const enableLockRes = await settingsRoute.POST(
      makeReq('http://127.0.0.1:8080/api/settings', 'POST', owner.cookie, { lockReportsAfterPrint: true })
    );
    assert.equal(enableLockRes.status, 200);
    const enableLockAudit = await prisma.auditLog.findFirst({
      where: { entity: 'SETTINGS', action: 'UPDATE' },
      orderBy: { createdAt: 'desc' },
    });
    assert.ok(enableLockAudit && enableLockAudit.details?.includes('تفعيل قفل التقارير'), 'Enabling post-print lock must be logged in AuditLog');

    const fbsSt = sample.tests[0];
    const saveRes = await sampleResultsRoute.PUT(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/results`, 'PUT', tech.cookie, {
        results: [{ sampleTestId: fbsSt.id, resultValue: '98' }],
      }),
      { params: Promise.resolve({ id: sample.id }) }
    );
    assert.equal(saveRes.status, 200);

    // Mark sample as PRINTED (status stays COMPLETED — NOT VERIFIED/DELIVERED!)
    const printRes = await sampleMarkPrintedRoute.POST(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/mark-printed`, 'POST', tech.cookie, {
        source: 'electron-silent',
      }),
      { params: Promise.resolve({ id: sample.id }) }
    );
    assert.equal(printRes.status, 200);

    const device = await prisma.labDevice.create({
      data: {
        name: 'Acculab 120T',
        brand: 'Acculab',
        model: '120T',
        category: 'CHEMISTRY',
        connectionType: 'TCP_IP',
        protocol: 'HL7_V2',
        apiKey: 'hardening-dev-key',
      },
    });

    // 3a. Auto-ingest HL7 frame for PRINTED sample must NOT overwrite result; must go to PENDING conflict!
    const hl7Frame = [
      'MSH|^~\\&|ACCULAB|LAB|LABRYO|LAB|20261224120000||ORU^R01|MSG1|P|2.3.1',
      `OBR|1|${sample.sampleNumber}|${sample.sampleNumber}|CHEM`,
      'OBX|1|NM|FBS||210|mg/dL|70-100|H|||F',
    ].join('\r');
    const ingestRes = await repos.processDeviceIngestSql({
      deviceId: device.id,
      protocol: 'HL7_V2',
      rawPayload: hl7Frame,
    });
    assert.equal(ingestRes.appliedItems, 0, 'Auto-ingest MUST NOT overwrite a printed report when lockReportsAfterPrint is enabled');
    assert.ok(ingestRes.conflictCount >= 1, 'Auto-ingest must flag printed report collision as conflict');
    const afterIngestSt = await prisma.sampleTest.findUniqueOrThrow({ where: { id: fbsSt.id } });
    assert.equal(afterIngestSt.resultValue, '98', 'Printed result 98 must remain untouched after analyzer auto-ingest');

    // 3b. Manual inbox apply without forceOverwrite must return 409 locked
    const pendingInc = await prisma.incomingResult.findFirst({
      where: { deviceId: device.id, status: 'PENDING' },
      orderBy: { receivedAt: 'desc' },
    });
    assert.ok(pendingInc, 'Conflicting device reading must wait in PENDING inbox');

    const blockedApplyRes = await deviceApplyRoute.POST(
      makeReq(
        `http://127.0.0.1:8080/api/devices/incoming-results/${pendingInc.id}/apply`,
        'POST',
        patho.cookie,
        { sampleId: sample.id, testCatalogId: test1.id, forceOverwrite: false }
      ),
      { params: Promise.resolve({ id: pendingInc.id }) }
    );
    assert.equal(blockedApplyRes.status, 409, 'Inbox apply without forceOverwrite must reject printed sample with 409');

    // 3c. Explicit forceOverwrite by PATHOLOGIST succeeds AND records SampleAmendment + bumps reportVersion
    const forceApplyRes = await deviceApplyRoute.POST(
      makeReq(
        `http://127.0.0.1:8080/api/devices/incoming-results/${pendingInc.id}/apply`,
        'POST',
        patho.cookie,
        { sampleId: sample.id, testCatalogId: test1.id, forceOverwrite: true }
      ),
      { params: Promise.resolve({ id: pendingInc.id }) }
    );
    assert.equal(forceApplyRes.status, 200);
    const updatedAfterForce = await prisma.sample.findUniqueOrThrow({
      where: { id: sample.id },
      include: { amendments: { orderBy: { version: 'desc' } } },
    });
    assert.equal(updatedAfterForce.reportVersion, 2, 'Device forceOverwrite on printed report must bump reportVersion to 2');
    assert.equal(updatedAfterForce.amendments.length, 1, 'Device forceOverwrite on printed report must record SampleAmendment');
    console.log('   ✅ Device auto-ingest post-print lock & forceOverwrite SampleAmendment verified');

    // ------------------------------------------------------------------
    // 4. Add-On Test After Print Creates Sequential SampleAmendment Row
    // ------------------------------------------------------------------
    console.log('▶ [4/6] Testing Add-On test after print creates SampleAmendment row...');
    const addOnRes = await sampleTestsRoute.POST(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/tests`, 'POST', owner.cookie, {
        testIds: [test2.id],
        allowAddOnAfterPrint: true,
        paymentMode: 'CASH',
      }),
      { params: Promise.resolve({ id: sample.id }) }
    );
    assert.equal(addOnRes.status, 200);
    const afterAddOn = await prisma.sample.findUniqueOrThrow({
      where: { id: sample.id },
      include: { amendments: { orderBy: { version: 'desc' } } },
    });
    assert.equal(afterAddOn.reportVersion, 3, 'Add-On after print must bump reportVersion to 3');
    assert.equal(afterAddOn.amendments.length, 2, 'Add-On after print must append a matching SampleAmendment row');
    assert.equal(afterAddOn.amendments[0].version, 3);
    console.log('   ✅ Sequential SampleAmendment for Add-On tests verified');

    // ------------------------------------------------------------------
    // 5. Issued & Amended Reports Registry (`GET /api/audit-logs?view=reports`) & Lock Toggle Audit
    // ------------------------------------------------------------------
    console.log('▶ [5/6] Testing GET /api/audit-logs?view=reports & lockReportsAfterPrint toggle audit...');
    const toggleLockRes = await settingsRoute.POST(
      makeReq('http://127.0.0.1:8080/api/settings', 'POST', owner.cookie, { lockReportsAfterPrint: false })
    );
    assert.equal(toggleLockRes.status, 200);
    const lockAudit = await prisma.auditLog.findFirst({
      where: { entity: 'SETTINGS', action: 'UPDATE' },
      orderBy: { createdAt: 'desc' },
    });
    assert.ok(lockAudit && lockAudit.details?.includes('تعطيل قفل التقارير'), 'Disabling post-print lock must be logged in AuditLog');

    const reportsRes = await auditLogsRoute.GET(
      makeReq('http://127.0.0.1:8080/api/audit-logs?view=reports&reportFilter=AMENDED', 'GET', owner.cookie)
    );
    assert.equal(reportsRes.status, 200);
    const reportsBody = await reportsRes.json();
    assert.ok(Array.isArray(reportsBody.reports) && reportsBody.reports.length === 1);
    assert.equal(reportsBody.reports[0].sampleNumber, sample.sampleNumber);
    assert.equal(reportsBody.reports[0].reportVersion, 3);
    assert.equal(reportsBody.reports[0].amendments.length, 2);
    assert.equal(reportsBody.stats.totalAmended, 1);

    // Verify full cryptographic AuditLog SHA-256 chain remains 100% intact
    const chain = await repos.verifyAuditLogChainSql();
    assert.equal(chain.valid, true, `Audit chain must remain intact: ${JSON.stringify(chain)}`);
    console.log(`   ✅ Issued reports registry & intact SHA-256 audit chain (${chain.chainedRows} rows) verified`);

    // ------------------------------------------------------------------
    // 6. UI Security & Feature Contracts Check
    // ------------------------------------------------------------------
    console.log('▶ [6/6] Verifying AppShell, UnifiedActionBar, Patients & AuditLogs UI contracts...');
    const readSrc = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const appShellSrc = readSrc('apps/web/src/components/AppShell.tsx');
    const actionBarSrc = readSrc('apps/web/src/widgets/unified-workspace/ui/UnifiedActionBar.tsx');
    const patientsSrc = readSrc('apps/web/src/app/patients/page.tsx');
    const auditPageSrc = readSrc('apps/web/src/app/audit-logs/page.tsx');
    const historyModalSrc = readSrc('apps/web/src/components/common/ReportAmendmentsHistoryModal.tsx');

    assert.ok(appShellSrc.includes('canRoleAccessRoute') && appShellSrc.includes('routeAccessBlocked'), 'AppShell must block direct navigation to unauthorized role routes');
    assert.ok(actionBarSrc.includes('LOCKED_AFTER_PRINT') && actionBarSrc.includes('/amend') && actionBarSrc.includes('allowAddOnAfterPrint'), 'UnifiedActionBar must support post-print lock & Amend modal on /');
    assert.ok(patientsSrc.includes('ReportAmendmentsHistoryModal') && patientsSrc.includes('سجل النسخ'), 'Patients page must mount ReportAmendmentsHistoryModal');
    assert.ok(
      auditPageSrc.includes('verifyChain=1') &&
        auditPageSrc.includes('buildArabicCsv') &&
        auditPageSrc.includes("params.set('view', 'reports')") &&
        auditPageSrc.includes('AMEND') &&
        auditPageSrc.includes('REPORT_PRINTED'),
      'Audit logs page must support chain verification, CSV export, date filters, clinical filters & issued reports tab'
    );
    assert.ok(historyModalSrc.includes('previousSnapshotJson') && historyModalSrc.includes('changesJson'), 'ReportAmendmentsHistoryModal must render diff & previous snapshot');
    console.log('   ✅ All UI security & report history contracts verified');

    console.log('\n✅ ALL 6/6 RBAC, POST-PRINT LOCK & AUDIT HARDENING TESTS PASSED!');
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
  console.error('❌ RBAC, LOCK & AUDIT HARDENING SUITE FAILED:', err);
  process.exit(1);
});
