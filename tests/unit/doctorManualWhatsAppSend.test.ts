/**
 * Referring Doctor Manual WhatsApp Result Dispatch Verification Suite
 *
 * Strictly isolated against a temporary SQLite DB and LABRYO_DATA_DIR in `os.tmpdir()`.
 * Verifies:
 *  1. Doctor-specific Arabic WhatsApp message formatting (without double "د.").
 *  2. Backward-compatible `/api/whatsapp/send-result` with `recipientRole: 'DOCTOR'`:
 *     - Resolves doctor phone from `Sample.doctor.phone` when omitted.
 *     - Dispatches via Outbox without marking `Sample.status = 'DELIVERED'` or setting `deliveredAt`.
 *     - Records `DOCTOR_RESULT_SENT` audit entry in `AuditLog`.
 *     - Surfaces `recipientRole: 'DOCTOR'` and `doctorName` in `listOutboxJobsSql`.
 *     - Rejects `autoSend: true` for doctors (`403`) — manual-only policy enforced.
 *     - Returns clear `400` when doctor has no valid phone.
 *  3. Patient dispatch backward compatibility (`DELIVERED` preserved, distinct idempotencyKey).
 *  4. Client `shareReportToWhatsApp` passes `recipientRole: 'DOCTOR'` and `markDelivered: false`
 *     and never posts to `/mark-delivered` on desktop fallback.
 *  5. UI source contracts for `/`, `PatientCardPanel`, `/patients`, and `WhatsAppOutboxPanel`.
 *
 * Run with: npx tsx tests/unit/doctorManualWhatsAppSend.test.ts
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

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

function makeFakeJpegBase64(): string {
  const header = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const body = crypto.randomBytes(512);
  const footer = Buffer.from([0xff, 0xd9]);
  return `data:image/jpeg;base64,${Buffer.concat([header, body, footer]).toString('base64')}`;
}

async function runTests() {
  console.log('========================================================================');
  console.log('🩺  REFERRING DOCTOR MANUAL WHATSAPP SEND VERIFICATION SUITE');
  console.log('========================================================================\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-doc-wa-'));
  const tmpDbPath = path.join(tmpDir, 'lab.db');
  const tmpDbUrl = `file:${tmpDbPath.replace(/\\/g, '/')}`;

  const prevEnv = {
    LABRYO_DATA_DIR: process.env.LABRYO_DATA_DIR,
    DATABASE_URL: process.env.DATABASE_URL,
    LAB_LAN_CLIENT_MODE: process.env.LAB_LAN_CLIENT_MODE,
    LAB_DISABLE_DB_LOCK: process.env.LAB_DISABLE_DB_LOCK,
    NEXT_PHASE: process.env.NEXT_PHASE,
  };

  process.env.LABRYO_DATA_DIR = tmpDir;
  process.env.DATABASE_URL = tmpDbUrl;
  delete process.env.LAB_LAN_CLIENT_MODE;
  delete process.env.LAB_DISABLE_DB_LOCK;
  delete process.env.NEXT_PHASE;

  pushSchemaToTempDb(tmpDbPath);

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const {
    buildDoctorResultWhatsAppMessage,
    formatReferringDoctorLabel,
  } = await import('../../apps/web/src/lib/orderHelpers');
  const {
    computeOutboxIdempotencyKey,
    listOutboxJobsSql,
    registerOutboxDispatcher,
    resetOutboxWorkerDefaults,
    stopOutboxWorker,
  } = await import('../../apps/web/src/lib/outboxWorker');
  const { POST: whatsappSendResultPost } = await import(
    '../../apps/web/src/app/api/whatsapp/send-result/route'
  );
  const { shareReportToWhatsApp } = await import('../../apps/web/src/lib/shareReportToWhatsApp');

  let passed = 0;
  const runCase = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed += 1;
    console.log(`  ✓ [${passed}] ${name}`);
  };

  try {
    await initDbWAL();

    // Seed settings, doctors (one with phone, one without), test catalog, patient, and samples
    await prisma.settings.upsert({
      where: { id: 'singleton' },
      create: { id: 'singleton', labName: 'مختبر الاختبار الطبي' },
      update: { labName: 'مختبر الاختبار الطبي' },
    });

    const docWithPhone = await prisma.referringDoctor.create({
      data: {
        name: 'أحمد كاظم',
        phone: '07701234567',
        specialty: 'باطنية',
        isActive: true,
      },
    });
    const docNoPhone = await prisma.referringDoctor.create({
      data: {
        name: 'د. سارة علي',
        phone: null,
        isActive: true,
      },
    });

    const fbsTest = await prisma.testCatalog.create({
      data: {
        code: 'FBS',
        name: 'Fasting Blood Sugar',
        category: 'Clinical Chemistry',
        price: 5000,
        unit: 'mg/dL',
        refRangeLow: 70,
        refRangeHigh: 100,
      },
    });

    const patient = await prisma.patient.create({
      data: {
        name: 'علي حسن كاظم',
        phone: '07719988776',
        gender: 'ذكر',
        age: 42,
        referringDoctorId: docWithPhone.id,
        referringDoctorName: docWithPhone.name,
      },
    });

    const sampleWithDocPhone = await prisma.sample.create({
      data: {
        sampleNumber: 4001,
        patientId: patient.id,
        doctorId: docWithPhone.id,
        referringDoctorName: docWithPhone.name,
        status: 'READY',
        tests: {
          create: [
            {
              testId: fbsTest.id,
              resultValue: '165',
              status: 'COMPLETED',
              isAbnormal: true,
              priceAtTime: 5000,
              unit: 'mg/dL',
            },
          ],
        },
      },
    });

    const sampleNoDocPhone = await prisma.sample.create({
      data: {
        sampleNumber: 4002,
        patientId: patient.id,
        doctorId: docNoPhone.id,
        referringDoctorName: docNoPhone.name,
        status: 'READY',
        tests: {
          create: [
            {
              testId: fbsTest.id,
              resultValue: '92',
              status: 'COMPLETED',
              isAbnormal: false,
              priceAtTime: 5000,
              unit: 'mg/dL',
            },
          ],
        },
      },
    });

    // 1. Message formatting
    await runCase('Doctor WhatsApp message formats greeting without duplicate "د." and includes clinical summary', () => {
      assert.equal(formatReferringDoctorLabel('أحمد كاظم'), 'د. أحمد كاظم');
      assert.equal(formatReferringDoctorLabel('د. سارة علي'), 'د. سارة علي');
      assert.equal(formatReferringDoctorLabel('Dr. Zaid'), 'Dr. Zaid');
      assert.equal(formatReferringDoctorLabel(''), 'الطبيب المحيل');

      const msg = buildDoctorResultWhatsAppMessage({
        labName: 'مختبر الرضا',
        doctorName: 'أحمد كاظم',
        patientName: 'علي حسن',
        patientMeta: '42y • ذكر',
        sampleNumber: 4001,
        lines: [{ name: 'FBS', value: '165', unit: 'mg/dL', flag: 'HIGH' }],
      });
      assert.ok(msg.includes('تحية طيبة د. أحمد كاظم'));
      assert.ok(msg.includes('مريضكم: علي حسن (42y • ذكر)'));
      assert.ok(msg.includes('#4001'));
      assert.ok(msg.includes('FBS: 165 mg/dL [مرتفع H ↑]'));
      assert.ok(!msg.includes('الأخ/الأخت الفاضل'));
    });

    // 2. Idempotency key separates DOCTOR from PATIENT even on same sample/phone/media
    await runCase('Outbox idempotency key isolates DOCTOR dispatches from PATIENT dispatches', () => {
      const media = [{ type: 'image' as const, mediaBase64: 'YWJj', fileName: 'r.jpg', caption: 'same' }];
      const kPatient = computeOutboxIdempotencyKey({
        channel: 'WHATSAPP_RESULT',
        phone: '9647701234567',
        sampleId: sampleWithDocPhone.id,
        recipientRole: 'PATIENT',
        items: media,
      });
      const kDefault = computeOutboxIdempotencyKey({
        channel: 'WHATSAPP_RESULT',
        phone: '9647701234567',
        sampleId: sampleWithDocPhone.id,
        items: media,
      });
      const kDoctor = computeOutboxIdempotencyKey({
        channel: 'WHATSAPP_RESULT',
        phone: '9647701234567',
        sampleId: sampleWithDocPhone.id,
        recipientRole: 'DOCTOR',
        items: media,
      });
      assert.equal(kPatient, kDefault, 'Default patient key must stay byte-identical for backward compatibility');
      assert.notEqual(kDoctor, kPatient, 'Doctor key must not collide with patient key');
    });

    // Register mock outbox dispatcher to capture dispatched phone + caption
    const dispatchedCalls: Array<{ phone: string; caption?: string; fileName?: string }> = [];
    registerOutboxDispatcher(async (params) => {
      dispatchedCalls.push({
        phone: params.phone,
        caption: params.caption,
        fileName: params.fileName,
      });
      return { success: true, messageId: `msg_${dispatchedCalls.length}` };
    });

    const fakeImg = makeFakeJpegBase64();

    // 3. Reject autoSend for DOCTOR (manual-only policy)
    await runCase('POST /api/whatsapp/send-result rejects autoSend: true for recipientRole=DOCTOR with 403', async () => {
      const req = new Request('http://127.0.0.1:3000/api/whatsapp/send-result', {
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3000' },
        body: JSON.stringify({
          sampleId: sampleWithDocPhone.id,
          recipientRole: 'DOCTOR',
          autoSend: true,
          imageBase64: fakeImg,
        }),
      });
      const res = await whatsappSendResultPost(req);
      assert.equal(res.status, 403);
      const data = await res.json();
      assert.equal(data.success, false);
      assert.equal(dispatchedCalls.length, 0);
    });

    // 4. Reject DOCTOR send when doctor has no phone
    await runCase('POST /api/whatsapp/send-result returns 400 when referring doctor has no phone', async () => {
      const req = new Request('http://127.0.0.1:3000/api/whatsapp/send-result', {
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3000' },
        body: JSON.stringify({
          sampleId: sampleNoDocPhone.id,
          recipientRole: 'DOCTOR',
          directSend: true,
          forceSend: true,
          imageBase64: fakeImg,
        }),
      });
      const res = await whatsappSendResultPost(req);
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.ok(String(data.message || '').includes('الطبيب المحيل'));
    });

    // 5. Manual DOCTOR dispatch sends to doctor's phone, keeps Sample status untouched, logs AuditLog & Outbox role
    await runCase('Manual DOCTOR dispatch sends to doctor phone, never marks sample DELIVERED, records AuditLog & Outbox role', async () => {
      const req = new Request('http://127.0.0.1:3000/api/whatsapp/send-result', {
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3000' },
        body: JSON.stringify({
          sampleId: sampleWithDocPhone.id,
          recipientRole: 'DOCTOR',
          directSend: true,
          forceSend: true,
          imageBase64: fakeImg,
        }),
      });
      const res = await whatsappSendResultPost(req);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.success, true);
      assert.equal(data.delivered, true);
      assert.equal(data.recipientRole, 'DOCTOR');
      assert.equal(data.doctorName, 'أحمد كاظم');
      assert.equal(data.markedDelivered, false);
      assert.equal(data.cleanPhone, '9647701234567');
      assert.ok(String(data.message || '').includes('د. أحمد كاظم'));

      // Verify dispatcher received doctor's normalized phone and doctor greeting
      assert.equal(dispatchedCalls.length, 1);
      assert.equal(dispatchedCalls[0].phone, '9647701234567');
      assert.ok(String(dispatchedCalls[0].caption || '').includes('تحية طيبة د. أحمد كاظم'));

      // CRITICAL: Sample status MUST remain READY (NOT DELIVERED) and deliveredAt MUST remain null
      const sampleAfterDoctorSend = await prisma.sample.findUnique({ where: { id: sampleWithDocPhone.id } });
      assert.equal(sampleAfterDoctorSend?.status, 'READY');
      assert.equal(sampleAfterDoctorSend?.deliveredAt, null);

      // Verify AuditLog captured DOCTOR_RESULT_SENT
      const auditRows = await prisma.auditLog.findMany({
        where: { entity: 'SAMPLE', entityId: sampleWithDocPhone.id, action: 'DOCTOR_RESULT_SENT' },
      });
      assert.equal(auditRows.length, 1);
      assert.ok(String(auditRows[0].details || '').includes('د. أحمد كاظم'));
      assert.ok(String(auditRows[0].details || '').includes('9647701234567'));

      // Verify Outbox summary reports recipientRole='DOCTOR' and doctorName
      const listed = await listOutboxJobsSql({ limit: 10, offset: 0 });
      const docJob = listed.jobs.find((j) => j.id === data.jobId);
      assert.ok(docJob, 'Doctor outbox job must be present in outbox list');
      assert.equal(docJob?.recipientRole, 'DOCTOR');
      assert.equal(docJob?.doctorName, 'أحمد كاظم');
      assert.equal(docJob?.patientName, 'علي حسن كاظم');
    });

    // 6. Patient manual send still works independently and marks Sample DELIVERED
    await runCase('Patient manual dispatch remains backward-compatible and still marks sample DELIVERED', async () => {
      const req = new Request('http://127.0.0.1:3000/api/whatsapp/send-result', {
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:3000' },
        body: JSON.stringify({
          sampleId: sampleWithDocPhone.id,
          directSend: true,
          forceSend: true,
          imageBase64: fakeImg,
        }),
      });
      const res = await whatsappSendResultPost(req);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.delivered, true);
      assert.equal(data.recipientRole, 'PATIENT');
      assert.equal(data.markedDelivered, true);
      assert.equal(data.cleanPhone, '9647719988776');

      const sampleAfterPatientSend = await prisma.sample.findUnique({ where: { id: sampleWithDocPhone.id } });
      assert.equal(sampleAfterPatientSend?.status, 'DELIVERED');
      assert.ok(sampleAfterPatientSend?.deliveredAt !== null);

      const listed = await listOutboxJobsSql({ limit: 10, offset: 0 });
      const patJob = listed.jobs.find((j) => j.id === data.jobId);
      assert.equal(patJob?.recipientRole, 'PATIENT');
    });

    // 7. Client shareReportToWhatsApp passes recipientRole='DOCTOR' & markDelivered=false and skips /mark-delivered
    await runCase('shareReportToWhatsApp enforces recipientRole=DOCTOR and markDelivered=false without calling /mark-delivered', async () => {
      const prevFetch = globalThis.fetch;
      const prevWindow = (globalThis as any).window;
      const capturedUrls: string[] = [];
      let sentBody: any = null;

      try {
        (globalThis as any).window = {
          location: { hostname: '127.0.0.1', href: '' },
          open: () => null,
        };
        globalThis.fetch = (async (input: any, init?: any) => {
          const url = String(input);
          capturedUrls.push(url);
          if (url.includes('/api/whatsapp/status')) {
            return new Response(JSON.stringify({ connected: true, hasSavedSession: true }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            });
          }
          if (url.includes('/api/whatsapp/send-result')) {
            sentBody = JSON.parse(String(init?.body || '{}'));
            return new Response(
              JSON.stringify({ success: true, delivered: true, message: 'تم الإرسال للطبيب ✓' }),
              { status: 200, headers: { 'content-type': 'application/json' } }
            );
          }
          return new Response('{}', { status: 200 });
        }) as any;

        const out = await shareReportToWhatsApp({
          sampleId: sampleWithDocPhone.id,
          phone: '07701234567',
          recipientRole: 'DOCTOR',
          doctorName: 'أحمد كاظم',
          markDelivered: true, // Even if caller passes true, DOCTOR forces false
        });
        assert.equal(out.ok, true);
        assert.equal(sentBody?.recipientRole, 'DOCTOR');
        assert.equal(sentBody?.doctorName, 'أحمد كاظم');
        assert.equal(sentBody?.markDelivered, false);
        assert.equal(sentBody?.autoSend, false);
        assert.equal(sentBody?.directSend, true);
        assert.equal(sentBody?.forceSend, true);
        assert.ok(
          !capturedUrls.some((u) => u.includes('/mark-delivered')),
          'Doctor share must never invoke /mark-delivered'
        );
      } finally {
        globalThis.fetch = prevFetch;
        if (prevWindow === undefined) delete (globalThis as any).window;
        else (globalThis as any).window = prevWindow;
      }
    });

    // 8. UI source contracts for `/`, PatientCardPanel, `/patients`, and OutboxPanel
    await runCase('UI contracts include manual doctor buttons, Option-B partial confirm, and zero doctor auto-send', () => {
      const actionBarSrc = fs.readFileSync(
        path.join(ROOT, 'apps/web/src/widgets/unified-workspace/ui/UnifiedActionBar.tsx'),
        'utf8'
      );
      const patientCardSrc = fs.readFileSync(
        path.join(ROOT, 'apps/web/src/widgets/unified-workspace/ui/PatientCardPanel.tsx'),
        'utf8'
      );
      const patientsPageSrc = fs.readFileSync(
        path.join(ROOT, 'apps/web/src/app/patients/page.tsx'),
        'utf8'
      );
      const outboxPanelSrc = fs.readFileSync(
        path.join(ROOT, 'apps/web/src/components/whatsapp/WhatsAppOutboxPanel.tsx'),
        'utf8'
      );

      assert.ok(actionBarSrc.includes('handleDoctorWhatsApp'), 'UnifiedActionBar must define handleDoctorWhatsApp');
      assert.ok(actionBarSrc.includes('pendingIncompleteDoctorSendFormat'), 'UnifiedActionBar must confirm only when tests are incomplete (Option B)');
      assert.ok(actionBarSrc.includes("recipientRole: 'DOCTOR'"), 'UnifiedActionBar must tag doctor shares');
      assert.ok(actionBarSrc.includes('markDelivered: false'), 'UnifiedActionBar must pass markDelivered: false for doctor');
      assert.ok(!actionBarSrc.includes('whatsappAutoSendDoctorEnabled'), 'Doctor auto-send must NOT exist');

      assert.ok(patientCardSrc.includes('handleSaveInlineDoctorPhone'), 'PatientCardPanel must support quick doctor phone add');
      assert.ok(patientCardSrc.includes("action: 'doctor-whatsapp'"), 'PatientCardPanel quick button must delegate to unified doctor action');
      assert.ok(patientCardSrc.includes('canEditDoctorPhone'), 'PatientCardPanel must respect RBAC for doctor phone edits');

      assert.ok(patientsPageSrc.includes('handleSendDoctorWhatsApp'), '/patients must define handleSendDoctorWhatsApp');
      assert.ok(patientsPageSrc.includes('إرسال للطبيب'), '/patients top bar must expose manual doctor button');
      assert.ok(patientsPageSrc.includes('واتساب الطبيب'), '/patients bottom bar must expose manual doctor button');
      assert.ok(patientsPageSrc.includes("recipientRole: 'DOCTOR'"), '/patients must pass recipientRole: DOCTOR');

      assert.ok(outboxPanelSrc.includes('طبيب محيل'), 'WhatsAppOutboxPanel must show doctor badge');
      assert.ok(outboxPanelSrc.includes("recipientRole === 'DOCTOR'"), 'WhatsAppOutboxPanel must distinguish doctor jobs');
    });

    console.log(`\n✅ ALL ${passed}/8 REFERRING DOCTOR MANUAL WHATSAPP TESTS PASSED!\n`);
  } finally {
    stopOutboxWorker();
    resetOutboxWorkerDefaults();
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
  console.error('\n❌ DOCTOR MANUAL WHATSAPP TEST FAILED:', err);
  process.exit(1);
});
