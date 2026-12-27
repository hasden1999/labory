import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return new NextRequest(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function runTests() {
  console.log('======================================================================');
  console.log('🛡️  BATCH 7B POST-PRINT LOCK, AMENDMENTS, SNAPSHOTS & FK SUITE (v153)');
  console.log('======================================================================\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-batch7b-'));
  const dbPath = path.join(tmpDir, 'lab.db');
  const prevDbUrl = process.env.DATABASE_URL;
  const prevDataDir = process.env.LABRYO_DATA_DIR;
  let shutdownDbCleanlyRef: (() => Promise<void>) | null = null;

  try {
    pushSchemaToTempDb(dbPath);
    process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=10000`;
    process.env.LABRYO_DATA_DIR = tmpDir;

    const prismaMod = await import('../../apps/web/src/lib/prisma');
    shutdownDbCleanlyRef = prismaMod.shutdownDbCleanly;
    await prismaMod.initDbWAL();

    const repos = await import('../../apps/web/src/lib/repos');
    const authSession = await import('../../apps/web/src/lib/authSession');
    const dbMig = await import('../../apps/web/src/lib/dbMigration');
    const sampleIdRoute = await import('../../apps/web/src/app/api/samples/[id]/route');
    const sampleResultsRoute = await import('../../apps/web/src/app/api/samples/[id]/results/route');
    const sampleTestsRoute = await import('../../apps/web/src/app/api/samples/[id]/tests/route');
    const sampleStatusRoute = await import('../../apps/web/src/app/api/samples/[id]/status/route');
    const sampleRejectRoute = await import('../../apps/web/src/app/api/samples/[id]/reject/route');
    const samplePrintRoute = await import('../../apps/web/src/app/api/samples/[id]/print/route');
    const sampleAmendRoute = await import('../../apps/web/src/app/api/samples/[id]/amend/route');
    const sampleMarkPrintedRoute = await import('../../apps/web/src/app/api/samples/[id]/mark-printed/route');
    const sampleMarkDeliveredRoute = await import('../../apps/web/src/app/api/samples/[id]/mark-delivered/route');

    const client = await repos.ensureDbReady();

    // Verify fresh DB default: post-print edit lock is disabled by default
    const initialSettings = await repos.getSettingsSql();
    assert.equal(initialSettings.lockReportsAfterPrint, false, 'Post-print lock must be disabled by default');
    assert.equal(repos.isPostPrintLockEnabled(undefined), false, 'isPostPrintLockEnabled(undefined) must be false');
    assert.equal(repos.isPostPrintLockEnabled({}), false, 'isPostPrintLockEnabled({}) must be false');
    assert.equal(repos.isPostPrintLockEnabled({ lockReportsAfterPrint: true }), true, 'isPostPrintLockEnabled({ lockReportsAfterPrint: true }) must be true');

    // Seed settings (MULTI_USER mode to also verify RBAC on /amend) & test catalog
    await repos.updateSettingsSql({
      labName: 'Labryo Clinical Lab',
      authMode: 'MULTI_USER',
    });

    await client.testCatalog.createMany({
      data: [
        {
          id: 't-7b-fbs',
          code: 'FBS',
          name: 'Fasting Blood Sugar',
          category: 'Biochemistry',
          unit: 'mg/dL',
          refRangeLow: 70,
          refRangeHigh: 100,
          price: 10000,
          costEstimate: 2000,
          active: true,
        },
        {
          id: 't-7b-urea',
          code: 'UREA',
          name: 'Blood Urea',
          category: 'Biochemistry',
          unit: 'mg/dL',
          refRangeLow: 15,
          refRangeHigh: 45,
          price: 10000,
          costEstimate: 2000,
          active: true,
        },
        {
          id: 't-7b-creat',
          code: 'CREAT',
          name: 'Serum Creatinine',
          category: 'Biochemistry',
          unit: 'mg/dL',
          refRangeLow: 0.6,
          refRangeHigh: 1.3,
          price: 10000,
          costEstimate: 2000,
          active: true,
        },
      ],
    });

    const createRoleUser = async (role: 'OWNER' | 'PATHOLOGIST' | 'TECHNICIAN' | 'RECEPTION') => {
      const staff = await client.staff.create({
        data: {
          name: `Test ${role}`,
          username: `u_${role.toLowerCase()}_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
          passwordHash: authSession.hashPassword('Pass1234!'),
          role,
          active: true,
        },
      });
      const sess = await authSession.createSessionSql({
        userId: staff.id,
        userName: staff.name,
        role,
        ipAddress: '127.0.0.1',
        userAgent: 'batch7b-test',
      });
      return {
        id: staff.id,
        name: staff.name,
        cookie: `${authSession.SESSION_COOKIE_NAME}=${sess.signedToken}`,
      };
    };

    const owner = await createRoleUser('OWNER');
    const patho = await createRoleUser('PATHOLOGIST');
    const tech = await createRoleUser('TECHNICIAN');
    const reception = await createRoleUser('RECEPTION');

    // ------------------------------------------------------------------
    // 1. Pre-print workflow + POST /mark-printed freezes demographics & locks sample
    // ------------------------------------------------------------------
    console.log('▶ [1/7] Testing pre-print edits & POST /api/samples/[id]/mark-printed...');
    const sample = await repos.createSampleSql({
      patient: { name: 'مريض اختبار القفل', age: 34, gender: 'ذكر', phone: '07709998877' },
      testIds: ['t-7b-fbs', 't-7b-urea'], // 20,000 IQD
      paidAmount: 10000, // 10,000 IQD remaining debt
      paymentMethod: 'نقداً',
    });
    const fbsSt = (sample.tests || []).find((t: any) => t.testId === 't-7b-fbs');
    const ureaSt = (sample.tests || []).find((t: any) => t.testId === 't-7b-urea');
    assert.ok(fbsSt && ureaSt, 'Sample tests must exist');

    // Pre-print result entry succeeds
    const enterRes = await sampleResultsRoute.PUT(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/results`, 'PUT', tech.cookie, {
        results: [
          { sampleTestId: fbsSt.id, resultValue: '92' },
          { sampleTestId: ureaSt.id, resultValue: '30' },
        ],
      }),
      { params: { id: sample.id } }
    );
    assert.equal(enterRes.status, 200, 'Pre-print result save must succeed');

    // Confirm printing via POST /mark-printed
    const markPrintRes = await sampleMarkPrintedRoute.POST(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/mark-printed`, 'POST', tech.cookie, {
        source: 'electron-silent',
        section: 'all',
        paperSize: 'A4',
      }),
      { params: { id: sample.id } }
    );
    assert.equal(markPrintRes.status, 200, 'POST /mark-printed must succeed');
    const markPrintJson = await markPrintRes.json();
    assert.equal(markPrintJson.printCount, 1);
    assert.ok(markPrintJson.printedAt, 'printedAt must be stamped');
    assert.equal(markPrintJson.reportVersion, 1);
    assert.ok(
      String(markPrintJson.patientAgeSnapshot || '').includes('34'),
      `patientAgeSnapshot must freeze patient age 34, got "${markPrintJson.patientAgeSnapshot}"`
    );
    assert.equal(markPrintJson.patientGenderSnapshot, 'MALE', 'patientGenderSnapshot must freeze MALE');

    // Verify female gender snapshot normalization (Arabic 'أنثى' -> 'FEMALE')
    const femaleSnap = repos.buildPatientDemographicsSnapshot(
      { age: 29, gender: 'أنثى' },
      new Date()
    );
    assert.equal(femaleSnap.genderSnapshot, 'FEMALE', 'Arabic female gender must freeze as FEMALE');

    const printAudit = await client.auditLog.findFirst({
      where: { entity: 'SAMPLE', entityId: sample.id, action: 'REPORT_PRINTED' },
      orderBy: { createdAt: 'desc' },
    });
    assert.ok(printAudit, 'REPORT_PRINTED audit log must be recorded');

    // Default behavior (lockReportsAfterPrint=false): direct edit after print MUST be allowed
    const unlockedEditRes = await sampleResultsRoute.PUT(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/results`, 'PUT', tech.cookie, {
        results: [{ sampleTestId: fbsSt.id, resultValue: '93' }],
      }),
      { params: { id: sample.id } }
    );
    assert.equal(unlockedEditRes.status, 200, 'Direct result edit after print must succeed when post-print lock is disabled by default');
    const restoreOriginalRes = await sampleResultsRoute.PUT(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/results`, 'PUT', tech.cookie, {
        results: [{ sampleTestId: fbsSt.id, resultValue: '92' }],
      }),
      { params: { id: sample.id } }
    );
    assert.equal(restoreOriginalRes.status, 200);
    console.log('   ✅ Pre-print save, POST /mark-printed snapshot freeze & default unlocked post-print edit verified');

    // Explicitly enable post-print lock for opt-in immutability tests below
    await repos.updateSettingsSql({ lockReportsAfterPrint: true });

    // ------------------------------------------------------------------
    // 2. Post-print immutability lock (409 LOCKED_AFTER_PRINT) vs financial debt payment allowed
    // ------------------------------------------------------------------
    console.log('▶ [2/7] Testing 409 LOCKED_AFTER_PRINT across clinical mutations & allowing debt payment...');

    // 2a. Direct results overwrite -> 409 LOCKED_AFTER_PRINT
    const blockedResultRes = await sampleResultsRoute.PUT(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/results`, 'PUT', owner.cookie, {
        results: [{ sampleTestId: fbsSt.id, resultValue: '190' }],
      }),
      { params: { id: sample.id } }
    );
    assert.equal(blockedResultRes.status, 409, 'Direct result edit after print must return 409');
    assert.equal((await blockedResultRes.json()).code, 'LOCKED_AFTER_PRINT');

    // 2b. Add test after print -> 409 LOCKED_AFTER_PRINT
    const blockedAddTestRes = await sampleTestsRoute.POST(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/tests`, 'POST', owner.cookie, {
        testIds: ['t-7b-creat'],
      }),
      { params: { id: sample.id } }
    );
    assert.equal(blockedAddTestRes.status, 409, 'Adding test after print must return 409');
    assert.equal((await blockedAddTestRes.json()).code, 'LOCKED_AFTER_PRINT');

    // 2c. Remove test after print -> 409 LOCKED_AFTER_PRINT
    const blockedRemoveTestRes = await sampleTestsRoute.DELETE(
      makeReq(
        `http://127.0.0.1:8080/api/samples/${sample.id}/tests?sampleTestId=${ureaSt.id}`,
        'DELETE',
        owner.cookie
      ),
      { params: { id: sample.id } }
    );
    assert.equal(blockedRemoveTestRes.status, 409, 'Removing test after print must return 409');
    assert.equal((await blockedRemoveTestRes.json()).code, 'LOCKED_AFTER_PRINT');

    // 2d. Delete sample after print -> 409 LOCKED_AFTER_PRINT
    const blockedDeleteRes = await sampleIdRoute.DELETE(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}`, 'DELETE', owner.cookie),
      { params: { id: sample.id } }
    );
    assert.equal(blockedDeleteRes.status, 409, 'Deleting printed sample must return 409');
    assert.equal((await blockedDeleteRes.json()).code, 'LOCKED_AFTER_PRINT');

    // 2e. Reject sample after print -> 409 LOCKED_AFTER_PRINT
    const blockedRejectRes = await sampleRejectRoute.POST(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/reject`, 'POST', owner.cookie, {
        reason: 'HEMOLYZED',
      }),
      { params: { id: sample.id } }
    );
    assert.equal(blockedRejectRes.status, 409, 'Rejecting printed sample must return 409');
    assert.equal((await blockedRejectRes.json()).code, 'LOCKED_AFTER_PRINT');

    // 2f. Status downgrade after print -> 409 LOCKED_AFTER_PRINT
    const blockedDowngradeRes = await sampleStatusRoute.PATCH(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/status`, 'PATCH', owner.cookie, {
        status: 'IN_PROGRESS',
      }),
      { params: { id: sample.id } }
    );
    assert.equal(blockedDowngradeRes.status, 409, 'Downgrading printed sample status must return 409');
    assert.equal((await blockedDowngradeRes.json()).code, 'LOCKED_AFTER_PRINT');

    // 2g. Forward transition printed -> VERIFIED is allowed for PATHOLOGIST
    const forwardVerifyRes = await sampleStatusRoute.PATCH(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/status`, 'PATCH', patho.cookie, {
        status: 'VERIFIED',
      }),
      { params: { id: sample.id } }
    );
    assert.equal(forwardVerifyRes.status, 200, 'Forward transition printed -> VERIFIED must succeed');
    const verifiedDto = await forwardVerifyRes.json();
    assert.equal(verifiedDto.status, 'VERIFIED');
    assert.equal(verifiedDto.verifiedById, patho.id);
    assert.ok(verifiedDto.verifiedAt, 'Sample.verifiedAt must be stamped');

    // 2h. Collecting remaining debt payment on printed/verified sample MUST STILL SUCCEED!
    const payRemainingRes = await sampleIdRoute.PATCH(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}`, 'PATCH', reception.cookie, {
        paidAmount: 20000,
      }),
      { params: { id: sample.id } }
    );
    assert.equal(payRemainingRes.status, 200, 'Collecting remaining debt after print/verify must succeed');
    const paidDto = await payRemainingRes.json();
    assert.equal(paidDto.remainingAmount, 0);
    assert.equal(paidDto.paidAmount, 20000);
    console.log('   ✅ All 6 direct clinical mutations blocked (409) & post-print payment allowed');

    // ------------------------------------------------------------------
    // 3. Formal Amendment API (POST /api/samples/[id]/amend): RBAC, validation, snapshot & revision
    // ------------------------------------------------------------------
    console.log('▶ [3/7] Testing POST /api/samples/[id]/amend RBAC, reason check & SampleAmendment...');

    // 3a. RECEPTION & TECHNICIAN blocked with 403
    const recAmendRes = await sampleAmendRoute.POST(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/amend`, 'POST', reception.cookie, {
        reason: 'Recheck after instrument calibration',
        results: [{ sampleTestId: fbsSt.id, resultValue: '115' }],
      }),
      { params: { id: sample.id } }
    );
    assert.equal(recAmendRes.status, 403, 'RECEPTION must receive 403 on /amend');

    const techAmendRes = await sampleAmendRoute.POST(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/amend`, 'POST', tech.cookie, {
        reason: 'Recheck after instrument calibration',
        results: [{ sampleTestId: fbsSt.id, resultValue: '115' }],
      }),
      { params: { id: sample.id } }
    );
    assert.equal(techAmendRes.status, 403, 'TECHNICIAN must receive 403 on /amend');

    // 3b. Short/empty reason rejected with 400
    const shortReasonRes = await sampleAmendRoute.POST(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/amend`, 'POST', patho.cookie, {
        reason: 'fix',
        results: [{ sampleTestId: fbsSt.id, resultValue: '115' }],
      }),
      { params: { id: sample.id } }
    );
    assert.equal(shortReasonRes.status, 400, 'Reason < 5 chars must return 400');
    assert.equal((await shortReasonRes.json()).code, 'INVALID_AMENDMENT_REASON');

    // 3c. PATHOLOGIST formal amendment succeeds (including XSS payload in reason to test escaping)
    const xssReason = 'Corrected dilution factor <script>alert(1)</script> after repeat run';
    const amendRes = await sampleAmendRoute.POST(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/amend`, 'POST', patho.cookie, {
        reason: xssReason,
        results: [{ sampleTestId: fbsSt.id, resultValue: '126' }],
      }),
      { params: { id: sample.id } }
    );
    assert.equal(amendRes.status, 200, 'PATHOLOGIST formal amendment must succeed');
    const amendedDto = await amendRes.json();
    assert.equal(amendedDto.reportVersion, 2, 'reportVersion must increment to 2');
    assert.equal(amendedDto.lastAmendmentReason, xssReason);
    assert.equal((amendedDto.tests || []).find((t: any) => t.id === fbsSt.id)?.resultValue, '126');

    const amendRows = await client.sampleAmendment.findMany({
      where: { sampleId: sample.id },
      orderBy: { version: 'desc' },
    });
    assert.equal(amendRows.length, 1, 'Exactly 1 SampleAmendment row must be created');
    assert.equal(amendRows[0].version, 2);
    assert.equal(amendRows[0].amendedById, patho.id);
    const prevSnap = JSON.parse(amendRows[0].previousSnapshotJson);
    assert.equal(prevSnap.reportVersion, 1);
    assert.equal(
      prevSnap.tests.find((t: any) => t.sampleTestId === fbsSt.id)?.resultValue,
      '92',
      'previousSnapshotJson must preserve original FBS value 92'
    );
    const diffChanges = JSON.parse(amendRows[0].changesJson);
    assert.equal(diffChanges[0].oldValue, '92');
    assert.equal(diffChanges[0].newValue, '126');

    const amendAudit = await client.auditLog.findFirst({
      where: { entity: 'SAMPLE', entityId: sample.id, action: 'AMEND' },
      orderBy: { createdAt: 'desc' },
    });
    assert.ok(amendAudit, 'AMEND audit log row must be created');
    assert.equal(amendAudit.userId, patho.id);
    console.log('   ✅ Formal /amend RBAC, reason check, SampleAmendment snapshot & AuditLog verified');

    // ------------------------------------------------------------------
    // 4. Printed HTML AMENDED Banner, XSS Escaping & Frozen Demographic Snapshot
    // ------------------------------------------------------------------
    console.log('▶ [4/7] Testing AMENDED / REVISED REPORT banner, XSS escape & frozen age/sex...');

    // Mutate patient's live age & gender AFTER printing
    await client.patient.update({
      where: { id: sample.patientId },
      data: { age: 88, gender: 'أنثى' },
    });

    const printRes = await samplePrintRoute.GET(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/print?preview=1`, 'GET', patho.cookie),
      { params: { id: sample.id } }
    );
    assert.equal(printRes.status, 200);
    const html = await printRes.text();
    assert.ok(
      html.includes('AMENDED / REVISED REPORT (Rev #2)'),
      'Printed report must display AMENDED / REVISED REPORT (Rev #2) banner'
    );
    assert.ok(
      html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'),
      'Amendment reason must be HTML-escaped in print output'
    );
    assert.ok(
      !html.includes('<script>alert(1)</script>'),
      'Unescaped XSS script tag must never appear in printed report'
    );
    assert.ok(
      html.includes('34 Y / Male') || html.includes('34Y / Male') || (html.includes('34') && html.includes('Male') && !html.includes('88')),
      'Printed report MUST render frozen patientAgeSnapshot (34) and patientGenderSnapshot (Male), NOT live mutated 88 / Female'
    );
    console.log('   ✅ AMENDED banner, XSS escaping & frozen historical demographics verified');

    // ------------------------------------------------------------------
    // 5. POST /mark-delivered & Client Hook Wiring Verification
    // ------------------------------------------------------------------
    console.log('▶ [5/7] Testing POST /api/samples/[id]/mark-delivered & print/WhatsApp hook wiring...');
    const deliverRes = await sampleMarkDeliveredRoute.POST(
      makeReq(`http://127.0.0.1:8080/api/samples/${sample.id}/mark-delivered`, 'POST', reception.cookie, {
        channel: 'WHATSAPP_DESKTOP',
      }),
      { params: { id: sample.id } }
    );
    assert.equal(deliverRes.status, 200);
    const deliverJson = await deliverRes.json();
    assert.equal(deliverJson.status, 'DELIVERED');
    assert.ok(deliverJson.deliveredAt, 'deliveredAt must be stamped');

    const delivAudit = await client.auditLog.findFirst({
      where: { entity: 'SAMPLE', entityId: sample.id, action: 'REPORT_DELIVERED' },
      orderBy: { createdAt: 'desc' },
    });
    assert.ok(delivAudit, 'REPORT_DELIVERED audit log must be created');

    const printHelperSrc = fs.readFileSync(path.join(ROOT, 'apps', 'web', 'src', 'lib', 'printHelper.ts'), 'utf8');
    assert.ok(printHelperSrc.includes('/mark-printed'), 'printHelper.ts must invoke /mark-printed');
    assert.ok(printHelperSrc.includes('skipMarkPrinted'), 'printHelper.ts must prevent double printCount');
    const waShareSrc = fs.readFileSync(path.join(ROOT, 'apps', 'web', 'src', 'lib', 'shareReportToWhatsApp.ts'), 'utf8');
    assert.ok(waShareSrc.includes('/mark-delivered'), 'shareReportToWhatsApp.ts must invoke /mark-delivered');
    console.log('   ✅ POST /mark-delivered & client hook wiring verified');

    // ------------------------------------------------------------------
    // 6. AUD-102: Legacy FK-less TestGroup & ReferenceRange auto-rebuild + CASCADE
    // ------------------------------------------------------------------
    console.log('▶ [6/7] Testing AUD-102 TestGroup & ReferenceRange FK migration + ON DELETE CASCADE...');
    await client.specialty.create({
      data: { id: 'spec-7b-1', nameEn: 'Clinical Chemistry' },
    });

    // Simulate legacy pre-v153 tables created WITHOUT FOREIGN KEY constraints + orphan rows
    await client.$queryRawUnsafe('PRAGMA foreign_keys = OFF;');
    try {
      await client.$executeRawUnsafe('DROP TABLE IF EXISTS "TestGroup";');
      await client.$executeRawUnsafe(`
        CREATE TABLE "TestGroup" (
          "id" TEXT NOT NULL PRIMARY KEY,
          "specialtyId" TEXT NOT NULL,
          "nameEn" TEXT NOT NULL,
          "nameAr" TEXT,
          "sortOrder" INTEGER NOT NULL DEFAULT 0,
          "isActive" BOOLEAN NOT NULL DEFAULT true,
          "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
      await client.$executeRawUnsafe(
        `INSERT INTO "TestGroup" ("id","specialtyId","nameEn") VALUES ('grp-valid','spec-7b-1','Valid Group'),('grp-orphan','missing-spec','Orphan Group');`
      );

      await client.$executeRawUnsafe('DROP TABLE IF EXISTS "ReferenceRange";');
      await client.$executeRawUnsafe(`
        CREATE TABLE "ReferenceRange" (
          "id" TEXT NOT NULL PRIMARY KEY,
          "testId" TEXT NOT NULL,
          "label" TEXT NOT NULL,
          "sex" TEXT NOT NULL DEFAULT 'any',
          "ageUnit" TEXT NOT NULL DEFAULT 'years',
          "low" REAL,
          "high" REAL,
          "isUserEdited" BOOLEAN NOT NULL DEFAULT false,
          "sortOrder" INTEGER NOT NULL DEFAULT 0,
          "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
      await client.$executeRawUnsafe(
        `INSERT INTO "ReferenceRange" ("id","testId","label","low","high") VALUES ('rr-valid','t-7b-fbs','Adult',70,100),('rr-orphan','missing-test','Orphan',1,2);`
      );
    } finally {
      await client.$queryRawUnsafe('PRAGMA foreign_keys = ON;');
    }

    const fkRes = await dbMig.ensureV153FkConstraints(client, true);
    assert.equal(fkRes.rebuiltTestGroup, true, 'Legacy TestGroup without FK must be rebuilt');
    assert.equal(fkRes.rebuiltReferenceRange, true, 'Legacy ReferenceRange without FK must be rebuilt');
    assert.equal(fkRes.cleanedOrphanGroups, 1, 'Orphan TestGroup row must be cleaned');
    assert.equal(fkRes.cleanedOrphanRanges, 1, 'Orphan ReferenceRange row must be cleaned');

    const tgFks: any[] = await client.$queryRawUnsafe('PRAGMA foreign_key_list("TestGroup");');
    const rrFks: any[] = await client.$queryRawUnsafe('PRAGMA foreign_key_list("ReferenceRange");');
    assert.ok(tgFks.some((f) => f.table === 'Specialty' && f.on_delete === 'CASCADE'), 'TestGroup FK -> Specialty ON DELETE CASCADE must exist');
    assert.ok(rrFks.some((f) => f.table === 'TestCatalog' && f.on_delete === 'CASCADE'), 'ReferenceRange FK -> TestCatalog ON DELETE CASCADE must exist');

    const fkViolations: any[] = await client.$queryRawUnsafe('PRAGMA foreign_key_check;');
    assert.equal(fkViolations.length, 0, 'Zero FK violations allowed after v153 rebuild');

    // Confirm real ON DELETE CASCADE works
    await client.specialty.delete({ where: { id: 'spec-7b-1' } });
    const remainingGrp = await client.testGroup.findUnique({ where: { id: 'grp-valid' } });
    assert.equal(remainingGrp, null, 'Deleting Specialty must cascade-delete child TestGroup');
    console.log('   ✅ AUD-102 legacy FK rebuild, orphan cleanup & ON DELETE CASCADE verified');

    // ------------------------------------------------------------------
    // 7. Audit Chain Integrity + Backup/Archive/Anonymizer v153 Coverage
    // ------------------------------------------------------------------
    console.log('▶ [7/7] Verifying AuditLog SHA-256 chain & Backup/Archive/Anonymizer v153 wiring...');
    const chainCheck = await repos.verifyAuditLogChainSql();
    assert.equal(chainCheck.valid, true, `AuditLog SHA-256 chain must stay intact: ${JSON.stringify(chainCheck)}`);
    assert.ok(chainCheck.chainedRows >= 4, `Expected >= 4 chained rows, got ${chainCheck.chainedRows}`);

    const backupSrc = fs.readFileSync(path.join(ROOT, 'apps', 'web', 'src', 'lib', 'backupEngine.ts'), 'utf8');
    assert.ok(backupSrc.includes("'SampleAmendment'"), 'backupEngine.ts must include SampleAmendment in restore order');
    const archiveSrc = fs.readFileSync(path.join(ROOT, 'apps', 'web', 'src', 'lib', 'archiveEngine.ts'), 'utf8');
    assert.ok(archiveSrc.includes('CREATE TABLE IF NOT EXISTS "SampleAmendment"'), 'archiveEngine.ts must archive SampleAmendment');
    assert.ok(archiveSrc.includes('patientAgeSnapshot'), 'archiveEngine.ts must preserve patientAgeSnapshot');
    const anonSrc = fs.readFileSync(path.join(ROOT, 'tools', 'anonymize-db.mjs'), 'utf8');
    assert.ok(anonSrc.includes("tables.has('SampleAmendment')"), 'anonymize-db.mjs must scrub SampleAmendment PHI');
    console.log(`   ✅ Audit chain intact (${chainCheck.chainedRows} chained rows) & v153 backup/archive/anonymizer verified`);

    console.log('\n======================================================================');
    console.log('✅ ALL 7 BATCH 7B POST-PRINT LOCK & AMENDMENT TESTS PASSED!');
    console.log('======================================================================');
  } finally {
    if (shutdownDbCleanlyRef) {
      await shutdownDbCleanlyRef().catch(() => {});
    }
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
    if (prevDataDir === undefined) delete process.env.LABRYO_DATA_DIR;
    else process.env.LABRYO_DATA_DIR = prevDataDir;
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ Batch 7B test suite FAILED:', err);
  process.exit(1);
});
