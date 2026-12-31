/**
 * Pre-Release Audit Phase 1 & Phase 2 Regression Test Suite
 *
 * Strictly isolated against a temporary SQLite DB and LABRYO_DATA_DIR in `os.tmpdir()`.
 * Verifies every critical & high bug caught during the pre-release live audit.
 *
 * Run with: npx tsx tests/unit/preReleaseAuditFixesRegression.test.ts
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { NextRequest } from 'next/server';

const require = createRequire(import.meta.url);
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

async function runTests() {
  console.log('========================================================================');
  console.log('🛡️  PRE-RELEASE AUDIT FIXES REGRESSION SUITE');
  console.log('========================================================================\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-audit-reg-'));
  const tmpDbPath = path.join(tmpDir, 'lab.db');
  const tmpDbUrl = `file:${tmpDbPath.replace(/\\/g, '/')}`;

  process.env.LABRYO_DATA_DIR = tmpDir;
  process.env.DATABASE_URL = tmpDbUrl;
  delete process.env.LAB_LAN_CLIENT_MODE;
  delete process.env.LAB_DISABLE_DB_LOCK;
  delete process.env.NEXT_PHASE;

  pushSchemaToTempDb(tmpDbPath);

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const repos = await import('../../apps/web/src/lib/repos');
  const {
    buildDoctorResultWhatsAppMessage,
    isValidWhatsAppPhone,
  } = await import('../../apps/web/src/lib/orderHelpers');
  const { emptyResult, resultWriteOptions } = await import('../../apps/web/src/lib/resultSafety');
  const {
    expandHexColor6,
    resolveEffectiveA5AppearanceSettings,
  } = await import('../../apps/web/src/lib/appearanceThemePack');
  const {
    evaluateCustomSimpleFormField,
    hasAbnormalCustomSimpleFormResult,
    parseAndValidateSimpleTestFormPack,
    parseCustomSimpleFormResult,
    removeCustomSimpleFormFromRegistry,
    upsertCustomSimpleFormInRegistry,
  } = await import('../../apps/web/src/lib/customSimpleForms');
  const { renderUnifiedReportFooter } = await import(
    '../../apps/web/src/app/api/samples/[id]/print/ReportFooterBuilder'
  );
  const {
    buildResetDesignSnapshot,
    computeDesignerSettingsDiff,
    createInitialSnapshot,
    snapshotToSettingsPayload,
  } = await import('../../apps/web/src/components/workspace/designer/designerState');
  const { PUT: putResultsRoute } = await import('../../apps/web/src/app/api/samples/[id]/results/route');
  const { POST: sendResultRoute } = await import('../../apps/web/src/app/api/whatsapp/send-result/route');
  const {
    enqueueOutboxJob,
    processOutboxOnce,
    registerOutboxDispatcher,
    resetOutboxWorkerDefaults,
    stopOutboxWorker,
  } = await import('../../apps/web/src/lib/outboxWorker');

  let passed = 0;
  const runCase = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed += 1;
    console.log(`  ✓ [${passed}] ${name}`);
  };

  try {
    await initDbWAL();
    await repos.updateSettingsSql({
      labName: 'مختبر التدقيق الطبي',
      authMode: 'SINGLE_USER',
      lockReportsAfterPrint: false,
      isConfigured: true,
    });

    // 1. Doctor WhatsApp LOW / PANIC_LOW flags & phone length validation
    await runCase('Doctor WhatsApp renders LOW & PANIC_LOW as [منخفض L ↓] (never HIGH) and validates phone length', () => {
      const msg = buildDoctorResultWhatsAppMessage({
        labName: 'مختبر الاختبار',
        doctorName: 'أحمد',
        patientName: 'مريض',
        sampleNumber: 5001,
        lines: [
          { name: 'Hemoglobin', value: '6.2', unit: 'g/dL', flag: 'LOW' },
          { name: 'FBS', value: '35', unit: 'mg/dL', flag: 'PANIC_LOW' },
          { name: 'Urea', value: '120', unit: 'mg/dL', flag: 'HIGH' },
        ],
      });
      assert.ok(msg.includes('Hemoglobin: 6.2 g/dL [منخفض L ↓]'));
      assert.ok(msg.includes('FBS: 35 mg/dL [منخفض L ↓]'));
      assert.ok(msg.includes('Urea: 120 mg/dL [مرتفع H ↑]'));
      assert.ok(!msg.includes('Hemoglobin: 6.2 g/dL [مرتفع H ↑]'));
      assert.ok(!msg.includes('FBS: 35 mg/dL [مرتفع H ↑]'));

      assert.equal(isValidWhatsAppPhone('07701234567'), true);
      assert.equal(isValidWhatsAppPhone('9647701234567'), true);
      assert.equal(isValidWhatsAppPhone('123'), false);
      assert.equal(isValidWhatsAppPhone('077'), false);
      assert.equal(isValidWhatsAppPhone('12345678901234567'), false);
    });

    // 2. Doctor send-result: autoSend+forceSend blocked, patient.referringDoctor fallback safe (no cross-doctor leak), short phone rejected
    await runCase('Doctor WhatsApp API blocks autoSend+forceSend, safely resolves patient.referringDoctor fallback, and prevents cross-doctor phone leak', async () => {
      const docA = await prisma.referringDoctor.create({
        data: { name: 'د. أحمد السامرائي', phone: '07701234567', isActive: true },
      });
      const docBNoPhone = await prisma.referringDoctor.create({
        data: { name: 'د. سارة بلا رقم', phone: null, isActive: true },
      });
      const fbs = await prisma.testCatalog.create({
        data: { id: 'reg-fbs', code: 'FBS', name: 'FBS', category: 'Chemistry', price: 5000, unit: 'mg/dL', refRangeLow: 70, refRangeHigh: 100 },
      });
      const pat = await prisma.patient.create({
        data: { name: 'مريض طبيب ملف المريض', gender: 'MALE', age: 35, referringDoctorId: docA.id, referringDoctorName: docA.name },
      });
      // Sample 1: no sample.doctorId -> SHOULD fall back to patient.referringDoctor (docA)
      const sFallback = await prisma.sample.create({
        data: {
          sampleNumber: 5001,
          patientId: pat.id,
          status: 'READY',
          tests: { create: [{ testId: fbs.id, resultValue: '92', status: 'COMPLETED', priceAtTime: 5000 }] },
        },
      });
      // Sample 2: explicit different doctor with null phone -> MUST NOT fall back to docA's phone!
      const sOtherDoc = await prisma.sample.create({
        data: {
          sampleNumber: 5002,
          patientId: pat.id,
          doctorId: docBNoPhone.id,
          referringDoctorName: docBNoPhone.name,
          status: 'READY',
          tests: { create: [{ testId: fbs.id, resultValue: '95', status: 'COMPLETED', priceAtTime: 5000 }] },
        },
      });

      const fakeImg = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]).toString('base64');
      registerOutboxDispatcher(async () => ({ success: true, messageId: 'ok-1' }));

      // autoSend:true + forceSend:true MUST still return 403 for DOCTOR
      const autoForceRes = await sendResultRoute(new Request('http://127.0.0.1:3000/api/whatsapp/send-result', {
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3000' },
        body: JSON.stringify({ sampleId: sFallback.id, recipientRole: 'DOCTOR', autoSend: true, forceSend: true, phone: '07701234567', imageBase64: fakeImg }),
      }));
      assert.equal(autoForceRes.status, 403);

      // Short invalid phone MUST return 400
      const shortPhoneRes = await sendResultRoute(new Request('http://127.0.0.1:3000/api/whatsapp/send-result', {
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3000' },
        body: JSON.stringify({ sampleId: sFallback.id, recipientRole: 'DOCTOR', directSend: true, forceSend: true, phone: '077', imageBase64: fakeImg }),
      }));
      assert.equal(shortPhoneRes.status, 400);

      // Fallback when sample.doctorId is null succeeds using docA phone
      const fallbackRes = await sendResultRoute(new Request('http://127.0.0.1:3000/api/whatsapp/send-result', {
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3000' },
        body: JSON.stringify({ sampleId: sFallback.id, recipientRole: 'DOCTOR', directSend: true, forceSend: true, imageBase64: fakeImg }),
      }));
      assert.equal(fallbackRes.status, 200);
      const fallbackJson = await fallbackRes.json();
      assert.equal(fallbackJson.cleanPhone, '9647701234567');

      // Explicit different doctor without phone MUST return 400 (no cross-doctor leak!)
      const noLeakRes = await sendResultRoute(new Request('http://127.0.0.1:3000/api/whatsapp/send-result', {
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3000' },
        body: JSON.stringify({ sampleId: sOtherDoc.id, recipientRole: 'DOCTOR', directSend: true, forceSend: true, imageBase64: fakeImg }),
      }));
      assert.equal(noLeakRes.status, 400);

      // Background outbox worker dispatch for DOCTOR records DOCTOR_RESULT_SENT audit log & preserves READY status
      const queued = await enqueueOutboxJob({
        channel: 'WHATSAPP_RESULT',
        sampleId: sFallback.id,
        allowResend: true,
        payload: {
          kind: 'WHATSAPP_RESULT',
          phone: '9647701234567',
          sampleId: sFallback.id,
          sampleNumber: 5001,
          patientName: pat.name,
          recipientRole: 'DOCTOR',
          doctorName: docA.name,
          markDeliveredOnSuccess: false,
          items: [{ type: 'image', mediaBase64: fakeImg, caption: 'test', fileName: 'r.jpg' }],
        },
      });
      await prisma.outboxJob.update({
        where: { id: queued.job.id },
        data: { nextRetryAt: new Date(Date.now() - 5000) },
      });
      await processOutboxOnce();
      const bgAudit = await prisma.auditLog.findFirst({
        where: { action: 'DOCTOR_RESULT_SENT', entityId: sFallback.id, details: { contains: 'Outbox' } },
      });
      assert.ok(bgAudit, 'Background outbox DOCTOR delivery must record DOCTOR_RESULT_SENT audit log');
      const sAfter = await prisma.sample.findUniqueOrThrow({ where: { id: sFallback.id } });
      assert.equal(sAfter.status, 'READY', 'Sample must not be marked DELIVERED after DOCTOR send');
      resetOutboxWorkerDefaults();
    });

    // 3. lockReportsAfterPrint=false allows manual sample edit AFTER print even with If-Match + status/markReady
    await runCase('lockReportsAfterPrint=false permits manual post-print edit with If-Match + status/markReady, and getPatientDetailSql preserves revision fields', async () => {
      const fbs = await prisma.testCatalog.findUniqueOrThrow({ where: { id: 'reg-fbs' } });
      const created = await repos.createSampleSql({
        patient: { name: 'مريض القفل المعطل', age: 30, gender: 'MALE' },
        testIds: [fbs.id],
      });
      const stId = created.tests[0].id;
      const save1 = await putResultsRoute(
        new NextRequest(`http://127.0.0.1:8080/api/samples/${created.id}/results`, {
          method: 'PUT',
          headers: { 'If-Match': resultWriteOptions(created).ifMatch },
          body: JSON.stringify({ results: [{ id: stId, testId: fbs.id, resultValue: '95' }], status: 'COMPLETED', markReady: true }),
        }),
        { params: Promise.resolve({ id: created.id }) }
      );
      assert.equal(save1.status, 200);
      await repos.markSamplePrintedSql(created.id);
      const printed = await repos.lookupSampleByIdOrNumber(created.id);
      const saveAfterPrint = await putResultsRoute(
        new NextRequest(`http://127.0.0.1:8080/api/samples/${created.id}/results`, {
          method: 'PUT',
          headers: { 'If-Match': resultWriteOptions(printed).ifMatch },
          body: JSON.stringify({ results: [{ id: stId, testId: fbs.id, resultValue: '99' }], status: 'COMPLETED', markReady: true }),
        }),
        { params: Promise.resolve({ id: created.id }) }
      );
      assert.equal(saveAfterPrint.status, 200, 'Manual printed sample must remain editable when lockReportsAfterPrint=false');

      const detail = await repos.getPatientDetailSql(created.patientId);
      assert.ok(detail && detail.samples.length > 0);
      const detSample = detail.samples[0] as any;
      assert.ok(detSample.updatedAt, 'getPatientDetailSql must include updatedAt');
      assert.equal(detSample.printCount, 1);
      assert.ok('technicianNotes' in detSample.tests[0]);
      assert.ok('isDirectOverride' in detSample.tests[0]);
      assert.ok('isAutoImported' in detSample.tests[0]);
    });

    // 4. Appearance pack fixes: footer stamp preserved, a5Overrides resolved, hex3 expansion, reset clears DB, diff summary readable
    await runCase('Appearance pack: footer stamp persists with supervisorsLayout, a5Overrides resolve, reset clears SQLite, and diff summary avoids [object Object]', async () => {
      const a5Pack = JSON.parse(
        fs.readFileSync(path.join(ROOT, 'docs', 'json-packs', 'examples', 'appearance-a5-modern-compact.json'), 'utf8')
      );
      const footerHtml = renderUnifiedReportFooter({
        settings: {
          ...a5Pack.appearance,
          labName: 'مختبر التدقيق',
          showStamp: true,
          showFooterSignature: true,
          ownerPlacement: 'footer',
          primaryColor: '#138',
        },
        template: 'SANA_EDITORIAL_SWEEP',
        paperSize: 'A5',
        isPreprinted: false,
        showFooter: true,
        showFooterSignature: true,
        showLabName: true,
        showContactInfo: true,
        showDoctorInfo: true,
        borderColor: '#cbd5e1',
        safeLabName: 'مختبر التدقيق',
        safeFooter: '',
        safeAddress: 'بغداد',
        safePhone: '07701234567',
        safeDocName: 'د. علي',
        safeDocTitle: 'اختصاص',
        supervisors: [
          { name: 'د. علي', title: 'اختصاص' },
          { name: 'م. زينب', title: 'بايولوجي' },
        ],
        primaryCol: '#138',
        qrEnabled: false,
        qrPosition: 'HEADER',
        qrSvgHtml: '',
        showBarcode: false,
        barcodePosition: 'HEADER',
        sampleNumber: '5001',
      });
      assert.ok(footerHtml.includes('data-supervisors-fullrow="1"'));
      assert.ok(footerHtml.includes('VERIFIED'), 'Lab stamp SVG must stay visible alongside flexible footer supervisors');
      assert.ok(!footerHtml.includes('#13855'), '3-digit hex must be expanded before appending alpha');
      assert.equal(expandHexColor6('#138'), '#113388');

      const a5Eff = resolveEffectiveA5AppearanceSettings({ a5Overrides: a5Pack.appearance.a5Overrides }, 'A5');
      assert.equal(a5Eff.topMarginMm, 8);
      assert.equal(a5Eff.headerPaddingY, 5);
      assert.equal(a5Eff.labNameFontSize, 20);
      assert.deepEqual(resolveEffectiveA5AppearanceSettings({ a5Overrides: a5Pack.appearance.a5Overrides }, 'A4'), {});

      // Reset clears a5Overrides & appearancePackBaseline in SQLite and formats diff cleanly
      await repos.updateSettingsSql({
        a5Overrides: a5Pack.appearance.a5Overrides,
        appearancePackBaseline: {
          packId: a5Pack.meta.packId,
          packNameAr: a5Pack.meta.nameAr,
          packVersion: 1,
          importedAt: new Date().toISOString(),
          fingerprint: 'abc12345',
          appearance: a5Pack.appearance,
        },
      });
      const baseSnap = createInitialSnapshot({ labName: 'مختبر التدقيق' });
      baseSnap.a5Overrides = a5Pack.appearance.a5Overrides;
      baseSnap.supervisorsLayout = a5Pack.appearance.supervisorsLayout;
      const resetSnap = buildResetDesignSnapshot(baseSnap);
      const diff = computeDesignerSettingsDiff(baseSnap, resetSnap, 'all');
      assert.ok(!diff.summaryItems.some((item) => item.from.includes('[object Object]') || item.to.includes('[object Object]')));

      const resetPayload = snapshotToSettingsPayload(resetSnap);
      assert.equal(resetPayload.a5Overrides, null);
      assert.equal(resetPayload.appearancePackBaseline, null);
      const savedAfterReset = await repos.updateSettingsSql(resetPayload);
      assert.equal((savedAfterReset as any).a5Overrides, undefined);
      assert.equal((savedAfterReset as any).appearancePackBaseline, undefined);
    });

    // 5. Custom Simple Forms: < / > allowed, > evaluation, isAbnormal persisted, emptyResult rejects notes-only, malformed _snapshot safe, uninstall helper
    await runCase('Custom Simple Forms: clinical < / > allowed, abnormality persisted, notes-only rejected, corrupt _snapshot safe, and uninstall works', async () => {
      const sfPack = JSON.parse(
        fs.readFileSync(path.join(ROOT, 'docs', 'json-packs', 'examples', 'simple-form-breast-discharge.json'), 'utf8')
      );
      // Clinical < and > operators must be allowed while HTML tags stay blocked
      const packWithInequality = JSON.parse(JSON.stringify(sfPack));
      packWithInequality.formDefinition.fields[0].normalRange = '< 5 /HPF';
      packWithInequality.formDefinition.fields[0].countOptions = ['< 2', '2 - 5', '> 5', '> 20'];
      const validIneq = parseAndValidateSimpleTestFormPack(packWithInequality);
      assert.equal(validIneq.ok, true, `Clinical < / > must be accepted: ${validIneq.errors.join('; ')}`);

      const packWithXss = JSON.parse(JSON.stringify(sfPack));
      packWithXss.formDefinition.fields[0].normalRange = '<script>alert(1)</script>';
      assert.equal(parseAndValidateSimpleTestFormPack(packWithXss).ok, false);

      // "> 5" with maxNormalCount=5 must evaluate as abnormal
      const evalGt = evaluateCustomSimpleFormField(sfPack.formDefinition.fields[0], { descriptor: 'FEW', count: '> 5' });
      assert.equal(evalGt.isAbnormal, true);

      // Abnormal custom simple form result saves with isAbnormal=true in SQLite
      const customTest = await prisma.testCatalog.create({
        data: { id: 'custom-test-reg-breast', code: 'BREAST-REG', name: 'Breast Reg', category: 'Microbiology', price: 15000 },
      });
      const sample = await repos.createSampleSql({
        patient: { name: 'مريضة فحص مخصص', age: 28, gender: 'FEMALE' },
        testIds: [customTest.id],
      });
      const abnormalJson = JSON.stringify({
        _formType: 'CUSTOM_SIMPLE_FORM',
        _schemaId: sfPack.meta.packId,
        _snapshot: sfPack.formDefinition,
        values: { pus_cell: { descriptor: 'MANY', count: '20 - 25', unit: 'HPF' } },
      });
      assert.equal(hasAbnormalCustomSimpleFormResult(abnormalJson), true);
      const savedAbn = await repos.saveSampleResultsSql(sample.id, {
        results: [{ sampleTestId: sample.tests[0].id, testId: customTest.id, resultValue: abnormalJson }],
      });
      assert.equal(savedAbn.tests[0].isAbnormal, true, 'Abnormal custom simple form must persist isAbnormal=true');

      // Notes-only JSON treated as emptyResult -> true
      const notesOnlyJson = JSON.stringify({
        _formType: 'CUSTOM_SIMPLE_FORM',
        _schemaId: sfPack.meta.packId,
        _snapshot: sfPack.formDefinition,
        values: {},
        notes: 'ملاحظة فقط',
      });
      assert.equal(emptyResult(notesOnlyJson), true);

      // Corrupt _snapshot: {} is stripped cleanly instead of throwing
      const corruptParsed = parseCustomSimpleFormResult(
        JSON.stringify({ _formType: 'CUSTOM_SIMPLE_FORM', _schemaId: sfPack.meta.packId, _snapshot: {}, values: { pus_cell: { descriptor: 'FEW', count: '1' } } })
      );
      assert.ok(corruptParsed);
      assert.equal(corruptParsed._snapshot, undefined);

      // Registry removal frees capacity cleanly
      const reg1 = upsertCustomSimpleFormInRegistry(undefined, sfPack, {
        testId: customTest.id,
        testCode: customTest.code,
        testName: customTest.name,
        category: customTest.category,
        price: customTest.price,
      });
      assert.ok(reg1.items[sfPack.meta.packId]);
      const regRemoved = removeCustomSimpleFormFromRegistry(reg1, sfPack.meta.packId);
      assert.ok(regRemoved);
      assert.equal(Object.keys(regRemoved.items).length, 0);
    });

    // 6. Barcode Printer Diagnostics (inFlight coalescing, Bounds landscape swap, PS1 ASCII escape) & LAN cookie guard & Golden dir isolation
    await runCase('PrinterDiagnostics coalescing & Landscape Bounds, NetworkSyncProvider localhost guard, and Golden LABRYO_GOLDEN_DIR isolation', async () => {
      const { createPrinterDiagnosticsController } = require(
        path.join(ROOT, 'apps', 'desktop', 'services', 'printerDiagnosticsService.js')
      );
      let execCalls = 0;
      const svc = createPrinterDiagnosticsController({
        platform: 'win32',
        resolveScriptPath: () => path.join(ROOT, 'apps', 'desktop', 'services', 'printerInspect.ps1'),
        execFile: (_cmd: string, _args: string[], _opts: any, cb: any) => {
          execCalls += 1;
          setTimeout(() => {
            cb(null, JSON.stringify({
              ok: true,
              printerName: 'LABEL 8',
              paperName: '50x25',
              paperWidthMm: 50,
              paperHeightMm: 25,
              landscape: true,
              dpiX: 203,
              dpiY: 203,
            }), '');
          }, 40);
        },
      });
      const [r1, r2, r3] = await Promise.all([
        svc.inspectPrinter({ deviceName: 'LABEL 8', installedPrinters: [{ name: 'LABEL 8', isDefault: true }] }),
        svc.inspectPrinter({ deviceName: 'LABEL 8', installedPrinters: [{ name: 'LABEL 8', isDefault: true }] }),
        svc.inspectPrinter({ deviceName: 'LABEL 8', installedPrinters: [{ name: 'LABEL 8', isDefault: true }] }),
      ]);
      assert.equal(execCalls, 1, 'Concurrent inspectPrinter calls for same printer must coalesce');
      assert.equal(r1.success, true);
      assert.equal(r2.boundsWidthMm, 25, 'Landscape fallback must swap width/height to effective printable bounds');
      assert.equal(r3.boundsHeightMm, 50);

      const ps1 = fs.readFileSync(path.join(ROOT, 'apps', 'desktop', 'services', 'printerInspect.ps1'), 'utf8');
      assert.ok(ps1.includes('-gt 127'), 'printerInspect.ps1 must escape non-ASCII chars for Win7 PS 2.0 safety');
      assert.ok(ps1.includes('boundsWidthMm'), 'printerInspect.ps1 must emit boundsWidthMm from $dps.Bounds');

      const syncSrc = fs.readFileSync(path.join(ROOT, 'apps', 'web', 'src', 'components', 'NetworkSyncProvider.tsx'), 'utf8');
      const idxCheck = syncSrc.indexOf('if (!isClientDevice) return');
      const idxCookie = syncSrc.indexOf('document.cookie = `labryo_device_token=');
      assert.ok(idxCheck > 0 && idxCookie > idxCheck, 'NetworkSyncProvider must exit on localhost BEFORE writing device token cookie');

      const g1 = fs.readFileSync(path.join(ROOT, 'tests', 'golden', 'pdf_render.test.ts'), 'utf8');
      const g2 = fs.readFileSync(path.join(ROOT, 'tests', 'golden', 'pdf_arabic_and_flags.test.ts'), 'utf8');
      assert.ok(g1.includes('LABRYO_GOLDEN_DIR'));
      assert.ok(g2.includes('LABRYO_GOLDEN_DIR'));
    });

    console.log(`\n🎉 ALL ${passed} PRE-RELEASE AUDIT REGRESSION TESTS PASSED!`);
  } finally {
    stopOutboxWorker();
    await shutdownDbCleanly().catch(() => {});
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ PRE-RELEASE AUDIT REGRESSION FAILED:', err);
  process.exitCode = 1;
});
