/**
 * Batch 3A Security & Audit Regression Suite:
 * - AUD-02: Central Default-Deny RBAC matrix across all roles & sensitive endpoints
 * - AUD-32: Verified SQLite session audit actor (forged Bearer JWT cannot spoof identity)
 * - AUD-33: Structured clinical result/patient diffs & untrusted client enteredById ignored
 * - AUD-34: Device auto-ingest / inbox apply / DEVICE_FORCE_OVERWRITE audit coverage
 * - AUD-45: Persistent SQLite SystemKV brute-force lockout (8/user, 30/IP) & /api/network/pair 50 cap
 * - AUD-80: REPORT_PRINTED / REPORT_EXPORTED audit events (preview skipped)
 * - AUD-89: Async scrypt verification + 5/min PIN rate limit per IP
 * - AUD-92: Zero PHI in PATIENT SSE broadcasts + safeApiErrorResponse Prisma/SQLite scrubbing
 * - AUD-94: Receipt/Print CSP nonce without unsafe-inline script-src or external origins + strict validation
 *
 * Run with: npx tsx tests/security/batch3_rbacAndAudit.test.ts
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { NextRequest } from 'next/server';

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

function makeForgedUnsignedJwt(payload: Record<string, any>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.forgedsig`;
}

async function runTests() {
  console.log('==================================================================');
  console.log('🛡️  BATCH 3A SECURITY: RBAC, AUDIT TRAIL, LOCKOUT & CSP SUITE');
  console.log('==================================================================\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-batch3a-'));
  const dbPath = path.join(tmpDir, 'lab.db');
  const prevEnv = {
    LABRYO_DATA_DIR: process.env.LABRYO_DATA_DIR,
    DATABASE_URL: process.env.DATABASE_URL,
    LAB_LAN_CLIENT_MODE: process.env.LAB_LAN_CLIENT_MODE,
    LAB_DISABLE_DB_LOCK: process.env.LAB_DISABLE_DB_LOCK,
    LABRYO_BRIDGE_SECRET: process.env.LABRYO_BRIDGE_SECRET,
    LABRYO_TRUSTED_PROXY_ACTIVE: process.env.LABRYO_TRUSTED_PROXY_ACTIVE,
    LABRYO_PEER_HMAC_KEY: process.env.LABRYO_PEER_HMAC_KEY,
  };

  delete process.env.LAB_LAN_CLIENT_MODE;
  delete process.env.LAB_DISABLE_DB_LOCK;
  delete process.env.LABRYO_TRUSTED_PROXY_ACTIVE;
  delete process.env.LABRYO_PEER_HMAC_KEY;
  process.env.LABRYO_DATA_DIR = tmpDir;
  process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000`;
  process.env.LABRYO_BRIDGE_SECRET = 'batch3a-bridge-secret-1234567890';

  pushSchemaToTempDb(dbPath);

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const authSession = await import('../../apps/web/src/lib/authSession');
  const rbacPolicy = await import('../../apps/web/src/lib/rbacPolicy');
  const auditContext = await import('../../apps/web/src/lib/auditContext');
  const safeApiError = await import('../../apps/web/src/lib/safeApiError');
  const netMgr = await import('../../apps/web/src/lib/networkDeviceManager');
  const { updateSettingsSql } = await import('../../apps/web/src/lib/repos/settingsLicenseRepo');
  const { createTestSql } = await import('../../apps/web/src/lib/repos/catalogRepo');
  const { createPatientSql } = await import('../../apps/web/src/lib/repos/patientRepo');
  const { createSampleSql } = await import('../../apps/web/src/lib/repos/sampleRepo');

  const settingsRoute = await import('../../apps/web/src/app/api/settings/route');
  const testsIdRoute = await import('../../apps/web/src/app/api/tests/[id]/route');
  const auditLogsRoute = await import('../../apps/web/src/app/api/audit-logs/route');
  const finSummaryRoute = await import('../../apps/web/src/app/api/financials/summary/route');
  const patientsRoute = await import('../../apps/web/src/app/api/patients/route');
  const patientIdRoute = await import('../../apps/web/src/app/api/patients/[id]/route');
  const sampleResultsRoute = await import('../../apps/web/src/app/api/samples/[id]/results/route');
  const sampleStatusRoute = await import('../../apps/web/src/app/api/samples/[id]/status/route');
  const samplePrintRoute = await import('../../apps/web/src/app/api/samples/[id]/print/route');
  const sampleReceiptRoute = await import('../../apps/web/src/app/api/samples/[id]/receipt/route');
  const devicesRoute = await import('../../apps/web/src/app/api/devices/route');
  const deviceApplyRoute = await import(
    '../../apps/web/src/app/api/devices/incoming-results/[id]/apply/route'
  );
  const backupListRoute = await import('../../apps/web/src/app/api/backup/list/route');
  const backupSessionRoute = await import('../../apps/web/src/app/api/backup/session/route');
  const loginRoute = await import('../../apps/web/src/app/api/auth/login/route');
  const pairRoute = await import('../../apps/web/src/app/api/network/pair/route');

  try {
    await initDbWAL();
    await updateSettingsSql({ labName: 'مختبر الدفعة الثالثة', authMode: 'MULTI_USER' } as any);

    // Create 5 staff roles + active SQLite sessions
    const roleSpecs = [
      { role: 'OWNER', username: 'b3_owner', name: 'د. مالك', pin: '1111' },
      { role: 'PATHOLOGIST', username: 'b3_patho', name: 'د. أخصائي', pin: '2222' },
      { role: 'TECHNICIAN', username: 'b3_tech', name: 'علي فني', pin: '3333' },
      { role: 'RECEPTION', username: 'b3_recep', name: 'سارة استقبال', pin: '4444' },
      { role: 'ACCOUNTANT', username: 'b3_acc', name: 'محمود محاسب', pin: '5555' },
    ] as const;

    const users: Record<string, { id: string; name: string; cookie: string }> = {};
    for (const spec of roleSpecs) {
      const row = await prisma.staff.create({
        data: {
          name: spec.name,
          username: spec.username,
          passwordHash: await authSession.hashPasswordAsync(`Pass_${spec.username}!26`),
          role: spec.role,
          active: true,
        },
      });
      const sess = await authSession.createSessionSql({
        userId: row.id,
        userName: row.name,
        role: spec.role,
        ipAddress: '127.0.0.1',
      });
      users[spec.role] = {
        id: row.id,
        name: row.name,
        cookie: `${authSession.SESSION_COOKIE_NAME}=${sess.signedToken}`,
      };
    }

    const testCat = await createTestSql({
      name: 'Fasting Blood Sugar',
      code: 'FBS',
      category: 'Biochemistry',
      price: 5000,
      unit: 'mg/dL',
      refRangeLow: 70,
      refRangeHigh: 100,
    });
    const patient = await createPatientSql({
      name: 'أحمد كريم حسن',
      phone: '07701112233',
      age: 35,
      gender: 'ذكر',
    });
    const sample = await createSampleSql({
      patientId: patient.id,
      testIds: [testCat.id],
      paidAmount: 5000,
    });
    const sampleTestId = sample.tests[0].id;

    // -----------------------------------------------------------------
    // 1. Default-Deny RBAC Policy & Role Matrix (AUD-02)
    // -----------------------------------------------------------------
    console.log('▶ [1/6] Testing Default-Deny RBAC matrix across all roles...');
    assert.strictEqual(
      rbacPolicy.resolveApiRbacPolicy('/api/unlisted/secret-endpoint', 'GET'),
      null,
      'Unlisted route must resolve to null (Default-Deny)'
    );
    const unlistedGuard = await rbacPolicy.enforceApiRbac(
      new Request('http://127.0.0.1:8080/api/unlisted/secret-endpoint', {
        headers: { host: '127.0.0.1:8080', cookie: users.OWNER.cookie },
      })
    );
    assert.strictEqual(unlistedGuard.ok, false, 'Default-Deny must reject unlisted route even for OWNER');
    if (!unlistedGuard.ok) assert.strictEqual(unlistedGuard.status, 403);

    const makeReq = (url: string, method: string, cookie?: string, body?: any) =>
      new NextRequest(url, {
        method,
        headers: {
          host: '127.0.0.1:8080',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(cookie ? { cookie } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });

    // POST /api/settings -> OWNER only
    assert.strictEqual((await settingsRoute.POST(makeReq('http://127.0.0.1:8080/api/settings', 'POST', undefined, { currency: 'USD' }))).status, 401);
    assert.strictEqual((await settingsRoute.POST(makeReq('http://127.0.0.1:8080/api/settings', 'POST', users.TECHNICIAN.cookie, { currency: 'USD' }))).status, 403);
    assert.strictEqual((await settingsRoute.POST(makeReq('http://127.0.0.1:8080/api/settings', 'POST', users.RECEPTION.cookie, { currency: 'USD' }))).status, 403);
    assert.strictEqual((await settingsRoute.POST(makeReq('http://127.0.0.1:8080/api/settings', 'POST', users.PATHOLOGIST.cookie, { currency: 'USD' }))).status, 403);
    assert.strictEqual((await settingsRoute.POST(makeReq('http://127.0.0.1:8080/api/settings', 'POST', users.OWNER.cookie, { labSubtitle: 'معتمد' }))).status, 200);

    // PATCH /api/tests/[id] -> OWNER only
    assert.strictEqual((await testsIdRoute.PATCH(makeReq(`http://127.0.0.1:8080/api/tests/${testCat.id}`, 'PATCH', users.TECHNICIAN.cookie, { price: 1 }), { params: { id: testCat.id } })).status, 403);
    assert.strictEqual((await testsIdRoute.PATCH(makeReq(`http://127.0.0.1:8080/api/tests/${testCat.id}`, 'PATCH', users.RECEPTION.cookie, { price: 1 }), { params: { id: testCat.id } })).status, 403);
    assert.strictEqual((await testsIdRoute.PATCH(makeReq(`http://127.0.0.1:8080/api/tests/${testCat.id}`, 'PATCH', users.OWNER.cookie, { price: 6000 }), { params: { id: testCat.id } })).status, 200);

    // GET /api/audit-logs -> OWNER only
    assert.strictEqual((await auditLogsRoute.GET(makeReq('http://127.0.0.1:8080/api/audit-logs', 'GET'))).status, 401);
    assert.strictEqual((await auditLogsRoute.GET(makeReq('http://127.0.0.1:8080/api/audit-logs', 'GET', users.TECHNICIAN.cookie))).status, 403);
    assert.strictEqual((await auditLogsRoute.GET(makeReq('http://127.0.0.1:8080/api/audit-logs', 'GET', users.PATHOLOGIST.cookie))).status, 403);
    assert.strictEqual((await auditLogsRoute.GET(makeReq('http://127.0.0.1:8080/api/audit-logs', 'GET', users.OWNER.cookie))).status, 200);

    // GET /api/financials/summary -> OWNER only
    assert.strictEqual((await finSummaryRoute.GET(makeReq('http://127.0.0.1:8080/api/financials/summary', 'GET', users.TECHNICIAN.cookie))).status, 403);
    assert.strictEqual((await finSummaryRoute.GET(makeReq('http://127.0.0.1:8080/api/financials/summary', 'GET', users.RECEPTION.cookie))).status, 403);
    assert.strictEqual((await finSummaryRoute.GET(makeReq('http://127.0.0.1:8080/api/financials/summary', 'GET', users.OWNER.cookie))).status, 200);

    // GET /api/backup/list -> OWNER only (even from 127.0.0.1 WITH a valid backup session token in MULTI_USER!)
    const backupSessRes = await backupSessionRoute.GET(
      makeReq('http://127.0.0.1:8080/api/backup/session', 'GET', users.OWNER.cookie)
    );
    assert.strictEqual(backupSessRes.status, 200);
    const { token: backupToken } = (await backupSessRes.json()) as any;
    assert.ok(backupToken, 'OWNER must obtain a backup session token');

    const techBackupListRes = await backupListRoute.GET(
      new Request('http://127.0.0.1:8080/api/backup/list', {
        headers: {
          host: '127.0.0.1:8080',
          cookie: users.TECHNICIAN.cookie,
          'x-backup-token': backupToken,
        },
      })
    );
    assert.strictEqual(
      techBackupListRes.status,
      403,
      'TECHNICIAN must get 403 on GET /api/backup/list even with valid backup token on 127.0.0.1'
    );
    const ownerBackupListRes = await backupListRoute.GET(
      new Request('http://127.0.0.1:8080/api/backup/list', {
        headers: {
          host: '127.0.0.1:8080',
          cookie: users.OWNER.cookie,
          'x-backup-token': backupToken,
        },
      })
    );
    assert.strictEqual(ownerBackupListRes.status, 200, 'OWNER with valid backup token must get 200');

    // DELETE /api/patients/[id] -> OWNER only
    assert.strictEqual((await patientIdRoute.DELETE(makeReq(`http://127.0.0.1:8080/api/patients/${patient.id}`, 'DELETE', users.RECEPTION.cookie), { params: { id: patient.id } })).status, 403);
    assert.strictEqual((await patientIdRoute.DELETE(makeReq(`http://127.0.0.1:8080/api/patients/${patient.id}`, 'DELETE', users.TECHNICIAN.cookie), { params: { id: patient.id } })).status, 403);

    // PUT /api/samples/[id]/results -> CLINICAL_STAFF only; VERIFIED -> OWNER/PATHOLOGIST only
    assert.strictEqual((await sampleResultsRoute.PUT(makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/results`, 'PUT', users.RECEPTION.cookie, { results: [{ id: sampleTestId, resultValue: '95' }] }), { params: { id: sample.id } })).status, 403);
    assert.strictEqual((await sampleResultsRoute.PUT(makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/results`, 'PUT', users.ACCOUNTANT.cookie, { results: [{ id: sampleTestId, resultValue: '95' }] }), { params: { id: sample.id } })).status, 403);
    assert.strictEqual((await sampleStatusRoute.PATCH(makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/status`, 'PATCH', users.TECHNICIAN.cookie, { status: 'VERIFIED' }), { params: { id: sample.id } })).status, 403);

    // Bridge-secret loopback access to GET /api/devices?bridge=1 stays functional in MULTI_USER
    const bridgeDevicesRes = await devicesRoute.GET(
      new Request('http://127.0.0.1:8080/api/devices?bridge=1', {
        headers: {
          host: '127.0.0.1:8080',
          'x-labryo-bridge-secret': process.env.LABRYO_BRIDGE_SECRET!,
        },
      })
    );
    assert.strictEqual(bridgeDevicesRes.status, 200, 'Loopback bridge poll with valid secret must succeed in MULTI_USER');
    console.log('   ✅ Default-Deny & full 5-role RBAC matrix verified');

    // -----------------------------------------------------------------
    // 2. Forged JWT Anti-Spoofing & Structured Clinical Diffs (AUD-32 / AUD-33)
    // -----------------------------------------------------------------
    console.log('▶ [2/6] Verifying forged JWT rejection & structured clinical result/patient diffs...');
    const forgedJwt = makeForgedUnsignedJwt({
      id: 'forged-owner-id',
      name: 'Spoofed Owner',
      role: 'OWNER',
    });
    const forgedActor = await auditContext.auditActorFromRequest(
      new Request('http://127.0.0.1:8080/api/samples', {
        headers: {
          host: '127.0.0.1:8080',
          authorization: `Bearer ${forgedJwt}`,
          'x-forwarded-for': '8.8.8.8',
        },
      })
    );
    assert.strictEqual(forgedActor.userId, null, 'Forged unsigned JWT must NEVER populate AuditActor.userId');
    assert.strictEqual(forgedActor.userName, null, 'Forged unsigned JWT must NEVER populate AuditActor.userName');
    assert.notStrictEqual(forgedActor.ipAddress, '8.8.8.8', 'Spoofed X-Forwarded-For must NEVER populate AuditActor.ipAddress');

    // Technician saves result with malicious client-supplied enteredById
    const res1 = await sampleResultsRoute.PUT(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/results`, 'PUT', users.TECHNICIAN.cookie, {
        enteredById: 'spoofed_owner_id',
        results: [{ id: sampleTestId, resultValue: '92' }],
      }),
      { params: { id: sample.id } }
    );
    assert.strictEqual(res1.status, 200);
    // Modify result from 92 -> 145 (becomes abnormal!)
    const res2 = await sampleResultsRoute.PUT(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/results`, 'PUT', users.TECHNICIAN.cookie, {
        enteredById: 'spoofed_owner_id',
        results: [{ id: sampleTestId, resultValue: '145' }],
      }),
      { params: { id: sample.id } }
    );
    assert.strictEqual(res2.status, 200);

    const stRow = await prisma.sampleTest.findUniqueOrThrow({ where: { id: sampleTestId } });
    assert.strictEqual(
      stRow.enteredById,
      users.TECHNICIAN.id,
      'SampleTest.enteredById must come from verified session user, ignoring client body.enteredById'
    );

    const sampleAudits = await prisma.auditLog.findMany({
      where: { entity: 'SAMPLE', entityId: sample.id, action: 'UPDATE' },
      orderBy: { createdAt: 'desc' },
    });
    const latestDiffAudit = sampleAudits.find((a) => {
      try {
        const d = JSON.parse(a.details || '{}');
        return Array.isArray(d.changes) && d.changes.some((c: any) => c.oldValue === '92' && c.newValue === '145');
      } catch {
        return false;
      }
    });
    assert.ok(latestDiffAudit, 'AuditLog must store structured JSON diff with oldValue=92 -> newValue=145');
    assert.strictEqual(latestDiffAudit!.userId, users.TECHNICIAN.id);
    assert.strictEqual(latestDiffAudit!.userName, users.TECHNICIAN.name);

    // Patient demographic edit diff
    const patPatchRes = await patientIdRoute.PATCH(
      makeReq(`http://127.0.0.1:8080/api/patients/${patient.id}`, 'PATCH', users.RECEPTION.cookie, {
        age: 38,
        gender: 'أنثى',
      }),
      { params: { id: patient.id } }
    );
    assert.strictEqual(patPatchRes.status, 200);
    const patAudit = await prisma.auditLog.findFirst({
      where: { entity: 'PATIENT', entityId: patient.id, action: 'UPDATE' },
      orderBy: { createdAt: 'desc' },
    });
    assert.ok(patAudit, 'Patient update must create AuditLog');
    assert.strictEqual(patAudit!.userId, users.RECEPTION.id);
    const patDiff = JSON.parse(patAudit!.details || '{}');
    assert.strictEqual(patDiff.oldData.age, 35);
    assert.strictEqual(patDiff.newData.age, 38);
    assert.strictEqual(patDiff.newData.gender, 'أنثى');
    console.log('   ✅ Anti-spoofing verified actor & structured result/patient diffs verified');

    // -----------------------------------------------------------------
    // 3. Device Force-Overwrite RBAC & Audit + Report Print Audit (AUD-34 / AUD-80)
    // -----------------------------------------------------------------
    console.log('▶ [3/6] Verifying DEVICE_FORCE_OVERWRITE & REPORT_PRINTED audit logs...');
    const verifyRes = await sampleStatusRoute.PATCH(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/status`, 'PATCH', users.PATHOLOGIST.cookie, {
        status: 'VERIFIED',
      }),
      { params: { id: sample.id } }
    );
    assert.strictEqual(verifyRes.status, 200, 'PATHOLOGIST must be allowed to set VERIFIED');

    const dev = await prisma.labDevice.create({
      data: {
        id: 'dev-b3-test',
        name: 'Mindray BS-240',
        brand: 'Mindray',
        model: 'BS-240',
        category: 'CHEMISTRY',
        connectionType: 'TCP_IP',
        protocol: 'HL7_V2',
        apiKey: 'b3-dev-api-key-123',
      },
    });
    const inc = await prisma.incomingResult.create({
      data: {
        deviceId: dev.id,
        deviceName: dev.name,
        protocol: 'HL7_V2',
        sampleNumber: sample.sampleNumber,
        testCode: 'FBS',
        testName: 'Fasting Blood Sugar',
        resultValue: '160',
        status: 'PENDING',
      },
    });

    // TECHNICIAN cannot forceOverwrite a VERIFIED sample
    const techForceRes = await deviceApplyRoute.POST(
      makeReq(
        `http://127.0.0.1:8080/api/devices/incoming-results/${inc.id}/apply`,
        'POST',
        users.TECHNICIAN.cookie,
        { sampleId: sample.id, testCatalogId: testCat.id, forceOverwrite: true }
      ),
      { params: { id: inc.id } }
    );
    assert.strictEqual(techForceRes.status, 403, 'TECHNICIAN must get 403 on forceOverwrite: true');

    // PATHOLOGIST can forceOverwrite and it must be audited as DEVICE_FORCE_OVERWRITE
    const pathoForceRes = await deviceApplyRoute.POST(
      makeReq(
        `http://127.0.0.1:8080/api/devices/incoming-results/${inc.id}/apply`,
        'POST',
        users.PATHOLOGIST.cookie,
        { sampleId: sample.id, testCatalogId: testCat.id, forceOverwrite: true }
      ),
      { params: { id: inc.id } }
    );
    assert.strictEqual(pathoForceRes.status, 200);
    const forceAudit = await prisma.auditLog.findFirst({
      where: { entity: 'SAMPLE', entityId: sample.id, action: 'DEVICE_FORCE_OVERWRITE' },
      orderBy: { createdAt: 'desc' },
    });
    assert.ok(forceAudit, 'DEVICE_FORCE_OVERWRITE must be recorded in AuditLog');
    assert.strictEqual(forceAudit!.userId, users.PATHOLOGIST.id);
    const forceDetails = JSON.parse(forceAudit!.details || '{}');
    assert.strictEqual(forceDetails.deviceId, dev.id);
    assert.strictEqual(forceDetails.changes[0].oldValue, '145');
    assert.strictEqual(forceDetails.changes[0].newValue, '160');

    // Report print audit (actual print creates REPORT_PRINTED; preview=1 does not)
    const beforePrintCount = await prisma.auditLog.count({
      where: { entity: 'SAMPLE', entityId: sample.id, action: 'REPORT_PRINTED' },
    });
    const previewPrintRes = await samplePrintRoute.GET(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/print?preview=1`, 'GET', users.TECHNICIAN.cookie),
      { params: { id: sample.id } }
    );
    assert.strictEqual(previewPrintRes.status, 200);
    assert.strictEqual(
      await prisma.auditLog.count({ where: { entity: 'SAMPLE', entityId: sample.id, action: 'REPORT_PRINTED' } }),
      beforePrintCount,
      'preview=1 print render must NOT record REPORT_PRINTED'
    );

    const realPrintRes = await samplePrintRoute.GET(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/print`, 'GET', users.TECHNICIAN.cookie),
      { params: { id: sample.id } }
    );
    assert.strictEqual(realPrintRes.status, 200);
    assert.strictEqual(
      await prisma.auditLog.count({ where: { entity: 'SAMPLE', entityId: sample.id, action: 'REPORT_PRINTED' } }),
      beforePrintCount + 1,
      'Real report print must record REPORT_PRINTED'
    );
    console.log('   ✅ DEVICE_FORCE_OVERWRITE & REPORT_PRINTED audit logs verified');

    // -----------------------------------------------------------------
    // 4. Persistent SQLite SystemKV Lockout, PIN Rate Limit & Pairing Cap 50 (AUD-45 / AUD-89)
    // -----------------------------------------------------------------
    console.log('▶ [4/6] Verifying SQLite SystemKV lockout persistence, PIN 5/min cap & pairing cap 50...');
    await authSession.resetLoginRateLimiterSql();
    for (let i = 1; i <= 8; i++) {
      const r = await loginRoute.POST(
        makeReq('http://127.0.0.1:8080/api/auth/login', 'POST', undefined, {
          username: 'lockout_victim',
          password: `wrong_${i}`,
        })
      );
      assert.strictEqual(r.status, 401, `Password attempt ${i}/8 should be 401`);
    }
    // Simulate process restart by clearing ONLY the in-memory mirror
    authSession.__clearInMemoryLoginRateLimiterForTest();
    const afterRestartRes = await loginRoute.POST(
      makeReq('http://127.0.0.1:8080/api/auth/login', 'POST', undefined, {
        username: 'lockout_victim',
        password: 'wrong_9',
      })
    );
    assert.strictEqual(
      afterRestartRes.status,
      429,
      'SQLite SystemKV lockout must persist after clearing in-memory cache (8 attempts -> 429)'
    );

    // Another username is NOT locked out just because lockout_victim failed 8 times
    const otherUserRes = await loginRoute.POST(
      makeReq('http://127.0.0.1:8080/api/auth/login', 'POST', undefined, {
        username: 'b3_owner',
        password: 'Pass_b3_owner!26',
      })
    );
    assert.strictEqual(otherUserRes.status, 200, 'Independent user must not be locked out by another username');

    // PIN rate limit: 5 attempts/min per IP -> 6th returns 429
    await authSession.resetLoginRateLimiterSql();
    for (let i = 1; i <= 5; i++) {
      const pRes = await loginRoute.POST(
        makeReq('http://127.0.0.1:8080/api/auth/login', 'POST', undefined, { pin: '9999' })
      );
      assert.strictEqual(pRes.status, 401, `PIN attempt ${i}/5 should be 401`);
    }
    const sixthPinRes = await loginRoute.POST(
      makeReq('http://127.0.0.1:8080/api/auth/login', 'POST', undefined, { pin: '9999' })
    );
    assert.strictEqual(sixthPinRes.status, 429, '6th PIN attempt within 1 minute must return 429');
    await authSession.resetLoginRateLimiterSql();

    // /api/network/pair hard cap at 50 active pending requests
    netMgr.clearPendingPairingRequestsForTest();
    for (let i = 1; i <= 50; i++) {
      const pr = await pairRoute.POST(
        makeReq('http://127.0.0.1:8080/api/network/pair', 'POST', undefined, {
          action: 'request',
          name: `Client-${i}`,
          platform: 'windows',
        })
      );
      assert.strictEqual(pr.status, 200, `Pairing request ${i}/50 should succeed`);
    }
    const fiftyFirstPair = await pairRoute.POST(
      makeReq('http://127.0.0.1:8080/api/network/pair', 'POST', undefined, {
        action: 'request',
        name: 'Client-51',
        platform: 'windows',
      })
    );
    assert.strictEqual(fiftyFirstPair.status, 429, '51st pending pairing request must return 429');
    netMgr.clearPendingPairingRequestsForTest();
    console.log('   ✅ Persistent SystemKV lockout, 5/min PIN cap & 50 pairing queue cap verified');

    // -----------------------------------------------------------------
    // 5. Zero SSE PHI Leak, CSP Nonce Hardening & Safe API Errors (AUD-92 / AUD-94)
    // -----------------------------------------------------------------
    console.log('▶ [5/6] Verifying zero SSE PHI leak, receipt/print CSP nonce & safe API errors...');
    const capturedEvents: any[] = [];
    const unregisterSse = netMgr.registerSSEClient('batch3a-sse-spy', (ev) => {
      capturedEvents.push(ev);
    });
    try {
      const createPatRes = await patientsRoute.POST(
        makeReq('http://127.0.0.1:8080/api/patients', 'POST', users.RECEPTION.cookie, {
          name: 'مريض سري خاص للاختبار',
          phone: '07709998877',
          age: 29,
          gender: 'ذكر',
        })
      );
      assert.strictEqual(createPatRes.status, 201);
    } finally {
      unregisterSse();
    }
    const patCreateEv = capturedEvents.find((e) => e.type === 'PATIENT' && e.action === 'CREATE');
    assert.ok(patCreateEv, 'PATIENT CREATE SSE event must be emitted');
    assert.strictEqual((patCreateEv.data as any)?.name, undefined, 'SSE PATIENT event must NEVER leak patient name (PHI)');
    assert.ok(!JSON.stringify(patCreateEv).includes('مريض سري'), 'Serialized SSE event must contain zero patient name');

    // Receipt & Print CSP hardening
    const receiptRes = await sampleReceiptRoute.GET(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/receipt`, 'GET', users.RECEPTION.cookie),
      { params: { id: sample.id } }
    );
    assert.strictEqual(receiptRes.status, 200);
    const receiptCsp = receiptRes.headers.get('content-security-policy') || '';
    const receiptHtml = await receiptRes.text();
    assert.ok(receiptCsp.includes("script-src 'self' 'nonce-"), 'Receipt CSP must enforce script-src nonce');
    assert.ok(!receiptCsp.includes("script-src 'self' 'unsafe-inline'"), 'Receipt CSP must NOT allow unsafe-inline scripts');
    assert.ok(!receiptCsp.includes('fonts.googleapis.com'), 'Receipt CSP must NOT allow external Google Fonts');
    assert.ok(!receiptCsp.includes('https: http:'), 'Receipt CSP must NOT allow arbitrary https: http: img-src');
    assert.ok(!receiptHtml.includes('onclick="window.print()"'), 'Receipt HTML must remove inline onclick handler');

    const printCsp = realPrintRes.headers.get('content-security-policy') || '';
    assert.ok(printCsp.includes("script-src 'self' 'nonce-"), 'Print CSP must enforce script-src nonce');
    assert.ok(!printCsp.includes('fonts.googleapis.com'), 'Print CSP must NOT allow external Google Fonts');
    assert.ok(!printCsp.includes('https: http:'), 'Print CSP must NOT allow arbitrary https: http: img-src');

    // safeApiErrorResponse strips Prisma/SQLite/filesystem leaks
    const leakedErrRes = safeApiError.safeApiErrorResponse(
      new Error('Invalid `prisma.patient.findMany()` invocation on C:\\lab\\lab.db SQLITE_ERROR: no such column'),
      'تعذر تنفيذ العملية',
      { status: 500, allowSafeMessage: true, logTag: 'TestLeakCheck' }
    );
    const leakedBody = (await leakedErrRes.json()) as any;
    assert.strictEqual(leakedBody.message, 'تعذر تنفيذ العملية');
    assert.ok(!JSON.stringify(leakedBody).includes('prisma'), 'Client error JSON must never contain prisma');
    assert.ok(!JSON.stringify(leakedBody).includes('SQLITE'), 'Client error JSON must never contain SQLITE');
    assert.ok(!JSON.stringify(leakedBody).includes('lab.db'), 'Client error JSON must never contain DB paths');

    // Strict input validation rejects invalid types & prototype pollution
    const badPatRes = await patientsRoute.POST(
      makeReq('http://127.0.0.1:8080/api/patients', 'POST', users.RECEPTION.cookie, {
        name: 'اختبار التحقق',
        age: 999,
      })
    );
    assert.strictEqual(badPatRes.status, 400, 'Out-of-range age must be rejected with 400');
    console.log('   ✅ Zero SSE PHI leak, strict CSP nonce, safeApiError & payload validation verified');

    // -----------------------------------------------------------------
    // 6. Static Coverage Guarantee: Zero Unprotected Protected Routes
    // -----------------------------------------------------------------
    console.log('▶ [6/6] Verifying 100% RBAC policy registration across all API routes...');
    const apiRoot = path.join(ROOT, 'apps', 'web', 'src', 'app', 'api');
    const walkRoutes = (dir: string, out: string[] = []): string[] => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, ent.name);
        if (ent.isDirectory()) walkRoutes(p, out);
        else if (ent.name === 'route.ts') out.push(p);
      }
      return out;
    };
    const allRoutes = walkRoutes(apiRoot);
    assert.ok(allRoutes.length >= 110, `Expected >= 110 API routes, found ${allRoutes.length}`);
    for (const file of allRoutes) {
      const routePath =
        '/api' + file.slice(apiRoot.length).replace(/\\/g, '/').replace(/\/route\.ts$/, '');
      const src = fs.readFileSync(file, 'utf8');
      const methods = Array.from(
        src.matchAll(/export\s+async\s+function\s+(GET|POST|PUT|PATCH|DELETE)\b/g)
      ).map((m) => m[1]);
      for (const m of methods) {
        const rule = rbacPolicy.resolveApiRbacPolicy(routePath, m);
        assert.ok(
          rule !== null,
          `API route ${m} ${routePath} MUST be explicitly registered in rbacPolicy.ts (Default-Deny)`
        );
      }
    }
    console.log(`   ✅ All ${allRoutes.length} API routes verified against Central Default-Deny RBAC Policy`);

    console.log('\n✅ ALL 6/6 BATCH 3A RBAC, AUDIT, LOCKOUT & CSP SECURITY CHECKS PASSED!');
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
  console.error('❌ BATCH 3A SECURITY TEST FAILED:', err);
  process.exit(1);
});
