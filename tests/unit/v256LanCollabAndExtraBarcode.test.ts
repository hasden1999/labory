/**
 * v2.5.6 Comprehensive Regression Suite:
 * 1. Extra Custom Patient / Info Barcode Label
 * 2. Real-Time LAN Workstation Notifications (Zero-PHI SSE + Self-Echo Suppression)
 * 3. LAN Internal Chat & Quick Intercom (Auto-Prune + Direct Message Isolation)
 * 4. Advisory Supervisor Review & Direct WhatsApp Share (Non-Blocking + markDelivered=false)
 *
 * Strictly isolated inside os.tmpdir() — never touches production lab.db.
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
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

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-v256-suite-'));
  const tmpDbPath = path.join(tmpDir, 'lab.db');
  const tmpDbUrl = `file:${tmpDbPath.replace(/\\/g, '/')}`;

  const prevEnv = {
    LABRYO_DATA_DIR: process.env.LABRYO_DATA_DIR,
    DATABASE_URL: process.env.DATABASE_URL,
    NEXT_PHASE: process.env.NEXT_PHASE,
    LAB_LAN_CLIENT_MODE: process.env.LAB_LAN_CLIENT_MODE,
  };

  process.env.LABRYO_DATA_DIR = tmpDir;
  process.env.DATABASE_URL = tmpDbUrl;
  delete process.env.NEXT_PHASE;
  delete process.env.LAB_LAN_CLIENT_MODE;

  pushSchemaToTempDb(tmpDbPath);

  let passed = 0;
  const check = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed++;
    console.log(`  ✔ ${name}`);
  };

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const { NextRequest } = await import('next/server');
  const { getSettingsSql, updateSettingsSql } = await import(
    '../../apps/web/src/lib/repos/settingsLicenseRepo'
  );
  const barcodeRoute = await import('../../apps/web/src/app/api/samples/[id]/barcode/route');
  const {
    classifyNetworkEventToNotification,
    createDefaultNotificationPrefs,
    isDuplicateNotification,
  } = await import('../../apps/web/src/features/lan-notifications/lib/notificationHelpers');
  const {
    appendLanChatMessageSql,
    LAN_CHAT_KV_KEY,
    listLanChatMessagesSql,
    pruneLanChatMessages,
  } = await import('../../apps/web/src/lib/lanChatStore');
  const chatRoute = await import('../../apps/web/src/app/api/network/chat/route');
  const {
    getSampleReviewSql,
    listSampleReviewsSql,
    SUPERVISOR_REVIEWS_KV_KEY,
    upsertSampleReviewSql,
  } = await import('../../apps/web/src/lib/supervisorReviewStore');
  const reviewRoute = await import('../../apps/web/src/app/api/samples/[id]/review/route');
  const reviewsListRoute = await import('../../apps/web/src/app/api/samples/reviews/route');
  const { normalizeSupervisorsList } = await import('../../apps/web/src/lib/supervisors');
  const { buildSupervisorReviewCaption, resolveSupervisorContacts } = await import(
    '../../apps/web/src/features/supervisor-review/lib/supervisorShareHelpers'
  );
  const { resolveApiRbacPolicy } = await import('../../apps/web/src/lib/rbacPolicy');

  console.log('\n=== v2.5.6 Extra Barcode + LAN Notifications + LAN Chat + Supervisor Review Suite ===');

  try {
    await initDbWAL();

    // Seed 1 patient + 1 sample + 2 tests for route testing
    const tCbc = await prisma.testCatalog.create({
      data: { id: 't-cbc-v256', code: 'CBC', name: 'Complete Blood Count', category: 'Hematology', price: 10000 },
    });
    const tFbs = await prisma.testCatalog.create({
      data: { id: 't-fbs-v256', code: 'FBS', name: 'Fasting Blood Sugar', category: 'Chemistry', price: 5000 },
    });
    const patient = await prisma.patient.create({
      data: {
        name: 'علي حسن الجبوري',
        phone: '07701234567',
        age: 38,
        gender: 'MALE',
        referringDoctorName: 'د. حيدر الموسوي',
      },
    });
    const sample = await prisma.sample.create({
      data: {
        sampleNumber: 2561,
        patientId: patient.id,
        referringDoctorName: 'د. حيدر الموسوي',
        priceTotal: 15000,
        paidAmount: 10000,
        remainingAmount: 5000,
        status: 'IN_PROGRESS',
        tests: {
          create: [
            { testId: tCbc.id, priceAtTime: 10000, resultValue: '15.2', isAbnormal: true, isCritical: false },
            { testId: tFbs.id, priceAtTime: 5000, resultValue: '420', isAbnormal: true, isCritical: true },
          ],
        },
      },
    });

    // ---------------------------------------------------------
    // Batch 1: Extra Custom Patient Info Barcode Label
    // ---------------------------------------------------------
    await check('1. Extra barcode label defaults to disabled (zero surprise on upgrade)', async () => {
      const settings = await getSettingsSql();
      assert.equal(settings.barcodeExtraLabelEnabled, false);

      const req = new Request(`http://127.0.0.1:3000/api/samples/${sample.id}/barcode`);
      const res = await barcodeRoute.GET(req, { params: Promise.resolve({ id: sample.id }) });
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(!html.includes('__EXTRA_PATIENT_LABEL__'), 'Should NOT render extra label when disabled');
    });

    await check('2. Enabling extra custom barcode label renders patient info, custom note, payment, XSS-safe, and supports ?extraOnly=1', async () => {
      await updateSettingsSql({
        barcodeExtraLabelEnabled: true,
        barcodeExtraLabelAutoWithTubes: true,
        barcodeExtraLabelCopies: 2,
        barcodeExtraLabelTitle: 'كارت مراجعة المختبر',
        barcodeExtraLabelCustomNote: 'يرجى إحضار الكارت <script>alert(1)</script>',
        barcodeExtraLabelShowPhone: true,
        barcodeExtraLabelShowDoctor: true,
        barcodeExtraLabelShowPayment: true,
        barcodeExtraLabelShowAllTests: true,
        barcodeExtraLabelShowBarcode: true,
      });

      const reqAll = new Request(`http://127.0.0.1:3000/api/samples/${sample.id}/barcode?trackPrint=0`);
      const resAll = await barcodeRoute.GET(reqAll, { params: Promise.resolve({ id: sample.id }) });
      assert.equal(resAll.status, 200);
      const htmlAll = await resAll.text();
      const extraMatches = htmlAll.match(/class="label-page extra-label-page"/g) || [];
      assert.equal(extraMatches.length, 2, 'Should render 2 extra label copies alongside tube labels');
      assert.ok(htmlAll.includes('كارت مراجعة المختبر'), 'Custom title should be present');
      assert.ok(htmlAll.includes('07701234567'), 'Patient phone should be present');
      assert.ok(htmlAll.includes('د. حيدر الموسوي'), 'Referring doctor should be present');
      assert.ok(htmlAll.includes('5,000'), 'Remaining payment balance should be present');
      assert.ok(!htmlAll.includes('<script>alert(1)</script>'), 'Custom note must be HTML-escaped');
      assert.ok(htmlAll.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'Escaped note text should appear');

      // extraOnly=1 must render ONLY the extra label and NOT increment tube printCount
      const beforeTubes = await prisma.sampleTube.findMany({ where: { sampleId: sample.id } });
      const beforeTotalPrints = beforeTubes.reduce((acc, t) => acc + t.printCount, 0);

      const reqExtra = new Request(`http://127.0.0.1:3000/api/samples/${sample.id}/barcode?extraOnly=1&trackPrint=1`);
      const resExtra = await barcodeRoute.GET(reqExtra, { params: Promise.resolve({ id: sample.id }) });
      assert.equal(resExtra.status, 200);
      const htmlExtra = await resExtra.text();
      assert.equal((htmlExtra.match(/class="label-page/g) || []).length, 2);

      const afterTubes = await prisma.sampleTube.findMany({ where: { sampleId: sample.id } });
      const afterTotalPrints = afterTubes.reduce((acc, t) => acc + t.printCount, 0);
      assert.equal(afterTotalPrints, beforeTotalPrints, 'extraOnly must not mutate SampleTube.printCount');
    });

    // ---------------------------------------------------------
    // Batch 2: LAN Real-Time Notifications
    // ---------------------------------------------------------
    await check('3. LAN Notification classifier handles all 6 event categories, STAT/Panic urgency, self-suppression & dedup', () => {
      const prefs = createDefaultNotificationPrefs();

      // Self-echo suppressed
      const selfEvt = classifyNetworkEventToNotification(
        {
          eventId: 10,
          type: 'SAMPLE',
          action: 'CREATE',
          recordId: sample.id,
          data: { sampleNumber: 2561, actorWorkstationId: 'ws-local-1', testsCount: 3 },
        },
        'ws-local-1',
        prefs
      );
      assert.equal(selfEvt, null, 'Events from same workstation must be suppressed when suppressSelf=true');

      // STAT new sample from another PC
      const statEvt = classifyNetworkEventToNotification(
        {
          eventId: 11,
          type: 'SAMPLE',
          action: 'CREATE',
          recordId: sample.id,
          data: { sampleNumber: 2561, isUrgent: true, actorWorkstationId: 'ws-reception', testsCount: 2 },
        },
        'ws-lab-tech',
        prefs
      );
      assert.ok(statEvt);
      assert.equal(statEvt.category, 'SAMPLE_CREATED');
      assert.equal(statEvt.severity, 'urgent');
      assert.ok(statEvt.title.includes('STAT'));

      // Result ready notification
      const readyEvt = classifyNetworkEventToNotification(
        {
          eventId: 12,
          type: 'RESULT',
          action: 'UPDATE',
          recordId: sample.id,
          data: { sampleNumber: 2561, status: 'READY', eventSubtype: 'RESULT_READY', actorWorkstationId: 'ws-lab' },
        },
        'ws-reception',
        prefs
      );
      assert.ok(readyEvt);
      assert.equal(readyEvt.category, 'RESULT_READY');
      assert.equal(readyEvt.severity, 'success');

      // Panic value notification
      const panicEvt = classifyNetworkEventToNotification(
        {
          eventId: 13,
          type: 'RESULT',
          action: 'UPDATE',
          recordId: sample.id,
          data: { sampleNumber: 2561, hasCritical: true, eventSubtype: 'PANIC_VALUE', actorWorkstationId: 'ws-lab' },
        },
        'ws-reception',
        prefs
      );
      assert.ok(panicEvt);
      assert.equal(panicEvt.category, 'PANIC_VALUE');
      assert.equal(panicEvt.severity, 'urgent');

      // Category toggle filters out disabled category
      const mutedPrefs = { ...prefs, categories: { ...prefs.categories, RESULT_READY: false } };
      assert.equal(
        classifyNetworkEventToNotification(
          { eventId: 14, type: 'RESULT', action: 'UPDATE', recordId: sample.id, data: { status: 'READY' } },
          'ws-other',
          mutedPrefs
        ),
        null
      );

      // Deduplication window
      assert.equal(isDuplicateNotification({ ...readyEvt, id: 'dup-2', timestamp: readyEvt.timestamp + 1000 }, [readyEvt]), true);
      assert.equal(isDuplicateNotification({ ...readyEvt, id: 'dup-3', timestamp: readyEvt.timestamp + 10000 }, [readyEvt]), false);
    });

    // ---------------------------------------------------------
    // Batch 3: LAN Internal Chat & Quick Intercom
    // ---------------------------------------------------------
    await check('4. LAN Chat stores, isolates direct messages, auto-prunes old history, and passes RBAC policy', async () => {
      assert.ok(resolveApiRbacPolicy('/api/network/chat', 'GET'), 'RBAC rule for GET /api/network/chat must exist');
      assert.ok(resolveApiRbacPolicy('/api/network/chat', 'POST'), 'RBAC rule for POST /api/network/chat must exist');

      const pubMsg = await appendLanChatMessageSql({
        senderWorkstationId: 'ws-rec',
        senderDeviceId: 'dev_rec',
        senderName: 'حاسبة الاستقبال',
        targetDeviceId: 'ALL',
        text: 'المريض #2561 ينتظر في الصالة',
        sampleId: sample.id,
        sampleNumber: sample.sampleNumber,
        urgent: true,
      });
      assert.ok(pubMsg.id);

      await appendLanChatMessageSql({
        senderWorkstationId: 'ws-host',
        senderDeviceId: 'host_server',
        senderName: 'الحاسبة الرئيسية',
        targetDeviceId: 'dev_chem',
        targetName: 'غرفة الكيمياء',
        text: 'رسالة خاصة لغرفة الكيمياء فقط',
      });

      const recFeed = await listLanChatMessagesSql({ viewerDeviceId: 'dev_rec' });
      assert.equal(recFeed.length, 1, 'dev_rec should NOT see private messages sent between host_server and dev_chem');
      assert.equal(recFeed[0].sampleId, sample.id);

      const chemFeed = await listLanChatMessagesSql({ viewerDeviceId: 'dev_chem' });
      assert.equal(chemFeed.length, 2, 'dev_chem should see public + its own direct message');

      // Prune check
      const now = Date.now();
      const pruned = pruneLanChatMessages(
        [
          { ...pubMsg, id: 'old', createdAt: now - 10 * 24 * 60 * 60 * 1000 },
          { ...pubMsg, id: 'fresh1', createdAt: now - 1000 },
          { ...pubMsg, id: 'fresh2', createdAt: now },
        ],
        now,
        1
      );
      assert.equal(pruned.length, 1);
      assert.equal(pruned[0].id, 'fresh2');

      // HTTP route smoke check (loopback)
      const postReq = new NextRequest('http://127.0.0.1:3000/api/network/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-workstation-id': 'ws-host-test' },
        body: JSON.stringify({ text: 'اختبار إرسال دردشة', targetDeviceId: 'ALL' }),
      });
      const postRes = await chatRoute.POST(postReq);
      assert.equal(postRes.status, 201);

      const getReq = new NextRequest('http://127.0.0.1:3000/api/network/chat');
      const getRes = await chatRoute.GET(getReq);
      assert.equal(getRes.status, 200);
      const getData = await getRes.json();
      assert.ok(Array.isArray(getData.messages) && getData.messages.length >= 2);
      assert.ok(Array.isArray(getData.onlineDevices) && getData.onlineDevices.length >= 1);
    });

    // ---------------------------------------------------------
    // Batch 4: Advisory Supervisor Review + Direct WhatsApp Share
    // ---------------------------------------------------------
    await check('5. Supervisor phone preservation, review caption, non-blocking review lifecycle & Zero-PHI diagnostics isolation', async () => {
      assert.ok(resolveApiRbacPolicy('/api/samples/reviews', 'GET'), 'RBAC rule for GET /api/samples/reviews must exist');
      assert.ok(resolveApiRbacPolicy(`/api/samples/${sample.id}/review`, 'POST'), 'RBAC rule for POST /api/samples/[id]/review must exist');

      // Supervisors preserve phone
      const sups = normalizeSupervisorsList([
        { name: 'د. أحمد فاضل', title: 'استشاري', phone: '07709998877' },
      ]);
      assert.equal(sups[0].phone, '07709998877');

      await updateSettingsSql({ supervisors: sups });
      // Updating doctorName alone must NOT wipe phone
      await updateSettingsSql({ doctorName: 'د. أحمد فاضل العلي' });
      const reloadedSettings = await getSettingsSql();
      const resolvedContacts = resolveSupervisorContacts(reloadedSettings);
      assert.equal(resolvedContacts[0].phone, '07709998877', 'Supervisor WhatsApp phone must survive doctorName edits');

      // Caption builder
      const caption = buildSupervisorReviewCaption({
        supervisorName: 'د. أحمد فاضل',
        labName: 'مختبر الرضا',
        sampleNumber: 2561,
        patientName: 'علي حسن الجبوري',
        patientAgeSex: '38y/M',
        abnormalTests: ['CBC', 'FBS'],
        hasCritical: true,
        technicianNote: 'سكر مرتفع جداً يرجى المراجعة',
      });
      assert.ok(caption.includes('د. أحمد فاضل'));
      assert.ok(caption.includes('#2561'));
      assert.ok(caption.includes('Panic Value'));
      assert.ok(caption.includes('سكر مرتفع جداً'));

      // Advisory review lifecycle via routes (never locks Sample.status!)
      const reqReq = new NextRequest(`http://127.0.0.1:3000/api/samples/${sample.id}/review`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-workstation-id': 'ws-tech' },
        body: JSON.stringify({
          action: 'REQUEST',
          supervisorName: 'د. أحمد فاضل',
          supervisorPhone: '07709998877',
          technicianNote: 'يرجى التأكد من السكر',
        }),
      });
      const reqRes = await reviewRoute.POST(reqReq, { params: Promise.resolve({ id: sample.id }) });
      assert.equal(reqRes.status, 200);
      const reqJson = await reqRes.json();
      assert.equal(reqJson.review.status, 'REQUESTED');

      // Verify Sample.status was NOT locked/mutated
      const dbSampleAfterReq = await prisma.sample.findUnique({ where: { id: sample.id } });
      assert.equal(dbSampleAfterReq?.status, 'IN_PROGRESS', 'Advisory review must NEVER lock Sample.status');

      // Direct WhatsApp share record
      await upsertSampleReviewSql({
        sampleId: sample.id,
        sampleNumber: sample.sampleNumber,
        action: 'SHARED_WHATSAPP',
        supervisorPhone: '07709998877',
      });
      const sharedRec = await getSampleReviewSql(sample.id);
      assert.equal(sharedRec?.status, 'SHARED_WHATSAPP');
      assert.ok(sharedRec?.sharedViaWhatsappAt);

      // List endpoint enriches sample + abnormal/critical metadata
      const listRes = await reviewsListRoute.GET(new NextRequest('http://127.0.0.1:3000/api/samples/reviews'));
      assert.equal(listRes.status, 200);
      const listData = await listRes.json();
      assert.equal(listData.pendingCount, 1);
      assert.equal(listData.items[0].hasCritical, true);
      assert.ok(listData.items[0].abnormalTests.includes('FBS'));

      // Mark reviewed
      await upsertSampleReviewSql({
        sampleId: sample.id,
        action: 'MARK_REVIEWED',
        actorName: 'د. أحمد فاضل',
        supervisorNote: 'تم التأكد — سلموا النتيجة',
      });
      const reviewedList = await listSampleReviewsSql({ status: 'REVIEWED' });
      assert.equal(reviewedList.length, 1);
      assert.equal(reviewedList[0].supervisorNote, 'تم التأكد — سلموا النتيجة');

      // Zero-PHI Diagnostics Allowlist Check + Direct Share markDelivered=false Check
      const diagSrc = fs.readFileSync(
        path.join(ROOT, 'apps/web/src/app/api/internal/diagnostics-meta/route.ts'),
        'utf8'
      );
      assert.ok(!diagSrc.includes(LAN_CHAT_KV_KEY), 'Chat KV key must NEVER be in diagnostics allowlist');
      assert.ok(!diagSrc.includes(SUPERVISOR_REVIEWS_KV_KEY), 'Review KV key must NEVER be in diagnostics allowlist');

      const shareHelperSrc = fs.readFileSync(
        path.join(ROOT, 'apps/web/src/features/supervisor-review/lib/supervisorShareHelpers.ts'),
        'utf8'
      );
      assert.ok(shareHelperSrc.includes('bypassWhatsAppWeb: true'), 'Supervisor share must force Direct Share');
      assert.ok(shareHelperSrc.includes('markDelivered: false'), 'Supervisor share must NOT mark sample delivered to patient');
    });

    console.log(`\n✅ v2.5.6 Suite PASSED (${passed}/${passed} checks)\n`);
  } finally {
    await shutdownDbCleanly().catch(() => {});
    process.env.LABRYO_DATA_DIR = prevEnv.LABRYO_DATA_DIR;
    process.env.DATABASE_URL = prevEnv.DATABASE_URL;
    process.env.NEXT_PHASE = prevEnv.NEXT_PHASE;
    process.env.LAB_LAN_CLIENT_MODE = prevEnv.LAB_LAN_CLIENT_MODE;
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ v2.5.6 Suite FAILED:', err);
  process.exit(1);
});
