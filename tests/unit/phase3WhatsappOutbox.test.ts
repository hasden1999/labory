/**
 * Phase 3 WhatsApp Outbox Monitor, DEAD_LETTER Retry/Edit-Phone Fix &
 * Externalized Media Storage Verification Suite.
 *
 * Strictly isolated against a temporary SQLite DB and LABRYO_DATA_DIR in `os.tmpdir()`.
 * Never reads or modifies production `apps/web/prisma/lab.db` or `apps/web/data/`.
 *
 * Run with: npx tsx tests/unit/phase3WhatsappOutbox.test.ts
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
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

function makeFakeJpeg(sizeBytes: number): Buffer {
  const header = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const body = crypto.randomBytes(Math.max(16, sizeBytes - header.length - 2));
  const footer = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([header, body, footer]);
}

function makeFakePdf(sizeBytes: number): Buffer {
  const header = Buffer.from('%PDF-1.4\n%LabryoTest\n', 'ascii');
  const body = crypto.randomBytes(Math.max(16, sizeBytes - header.length));
  return Buffer.concat([header, body]);
}

async function runTests() {
  console.log('====================================================================');
  console.log('💬 PHASE 3 WHATSAPP OUTBOX MEDIA EXTERNALIZATION & MONITOR TEST SUITE');
  console.log('====================================================================\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-phase3-outbox-'));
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
    cancelOutboxJobSql,
    configureOutboxWorker,
    enqueueAndTryDispatchOutbox,
    enqueueOutboxJob,
    listOutboxJobsSql,
    normalizeAndValidateOutboxPhone,
    processOutboxOnce,
    pruneOrphanedOutboxMediaFiles,
    registerOutboxDispatcher,
    resetOutboxWorkerDefaults,
    resolveOutboxMediaDir,
    resolveSafeOutboxMediaPath,
    retryOutboxJobSql,
    stopOutboxWorker,
  } = await import('../../apps/web/src/lib/outboxWorker');
  const { updateSettingsSql } = await import('../../apps/web/src/lib/repos/settingsLicenseRepo');
  const { GET: outboxListGet } = await import(
    '../../apps/web/src/app/api/whatsapp/outbox/route'
  );
  const { POST: outboxRetryPost, DELETE: outboxCancelDelete } = await import(
    '../../apps/web/src/app/api/whatsapp/outbox/[id]/retry/route'
  );

  let passed = 0;
  const pass = (label: string) => {
    passed += 1;
    console.log(`  [PASS] ${label}`);
  };

  try {
    // Initialize SQLite WAL & settle any async startup worker before deterministic test control
    await initDbWAL();
    await new Promise((r) => setTimeout(r, 60));
    await processOutboxOnce();
    stopOutboxWorker();

    configureOutboxWorker({
      maxAttempts: 3,
      backoffBaseMs: 5,
      maxBackoffMs: 25,
      pollIntervalMs: 60_000,
    });

    // -------------------------------------------------------------------------
    // 1. Externalized media creation & zero Base64 bloat in SQLite payloadJson
    // -------------------------------------------------------------------------
    const jpegBytes = makeFakeJpeg(160 * 1024);
    const pdfBytes = makeFakePdf(48 * 1024);
    const jpegDataUri = `data:image/jpeg;base64,${jpegBytes.toString('base64')}`;
    const pdfBase64 = pdfBytes.toString('base64');

    const enqueued = await enqueueOutboxJob({
      channel: 'WHATSAPP_RESULT',
      sampleId: 'smp-101',
      payload: {
        kind: 'WHATSAPP_RESULT',
        phone: '9647701234567',
        sampleId: 'smp-101',
        sampleNumber: 101,
        patientName: 'أحمد علي',
        items: [
          {
            type: 'image',
            mediaBase64: jpegDataUri,
            fileName: 'report_101.jpg',
            mimetype: 'image/jpeg',
            caption: 'تقرير التحاليل الطبية - عينة #101',
          },
          {
            type: 'document',
            mediaBase64: pdfBase64,
            fileName: 'report_101.pdf',
            mimetype: 'application/pdf',
            caption: 'نسخة PDF',
          },
        ],
        markDeliveredOnSuccess: false,
      },
    });

    assert.equal(enqueued.deduplicated, false, 'Initial enqueue must not be deduplicated');
    assert.ok(
      enqueued.job.payloadJson.length < 1500,
      `OutboxJob.payloadJson must stay tiny without Base64 bloat (got ${enqueued.job.payloadJson.length} chars)`
    );
    assert.ok(
      !enqueued.job.payloadJson.includes('mediaBase64'),
      'payloadJson must NOT store mediaBase64 keys'
    );
    assert.ok(
      !enqueued.job.payloadJson.includes(jpegBytes.toString('base64').slice(0, 48)),
      'payloadJson must NOT contain inline JPEG Base64 bytes'
    );

    const parsedExternalized = JSON.parse(enqueued.job.payloadJson);
    assert.equal(parsedExternalized.items.length, 2);
    const [imgMeta, pdfMeta] = parsedExternalized.items;
    assert.ok(String(imgMeta.mediaFilePath).startsWith('outbox_media/obx_'));
    assert.ok(String(imgMeta.mediaFilePath).endsWith('.jpg'));
    assert.equal(imgMeta.mimeType, 'image/jpeg');
    assert.equal(imgMeta.fileName, 'report_101.jpg');
    assert.ok(String(pdfMeta.mediaFilePath).endsWith('.pdf'));
    assert.equal(pdfMeta.mimeType, 'application/pdf');

    const imgDiskPath = resolveSafeOutboxMediaPath(imgMeta.mediaFilePath);
    const pdfDiskPath = resolveSafeOutboxMediaPath(pdfMeta.mediaFilePath);
    assert.ok(imgDiskPath && fs.existsSync(imgDiskPath), 'Externalized JPEG file must exist on disk');
    assert.ok(pdfDiskPath && fs.existsSync(pdfDiskPath), 'Externalized PDF file must exist on disk');
    assert.ok(fs.readFileSync(imgDiskPath).equals(jpegBytes), 'Externalized JPEG bytes must match exactly');
    assert.ok(fs.readFileSync(pdfDiskPath).equals(pdfBytes), 'Externalized PDF bytes must match exactly');
    pass('Externalized media writes decoded binaries to <DATA_DIR>/outbox_media with zero Base64 in SQLite');

    // -------------------------------------------------------------------------
    // 2. Strict path traversal guard
    // -------------------------------------------------------------------------
    const traversalInputs = [
      '../secret.txt',
      '..\\secret.txt',
      'outbox_media/../../etc/passwd',
      '/etc/passwd',
      'C:\\Windows\\win.ini',
      'nested/sub/file.jpg',
      'valid.jpg\0.png',
      path.join(tmpDir, 'lab.db'),
    ];
    for (const badPath of traversalInputs) {
      assert.equal(
        resolveSafeOutboxMediaPath(badPath),
        null,
        `resolveSafeOutboxMediaPath must reject unsafe path: ${badPath}`
      );
    }
    assert.ok(
      resolveSafeOutboxMediaPath('outbox_media/obx_safe_1.jpg')?.startsWith(resolveOutboxMediaDir()),
      'Safe relative outbox_media path must resolve inside outbox_media'
    );

    // Tampered DB row attempting path traversal must dead-letter without dispatching
    let tamperedDispatched = false;
    registerOutboxDispatcher(async () => {
      tamperedDispatched = true;
      return { success: true, messageId: 'should-never-send' };
    });
    const tamperedJob = await prisma.outboxJob.create({
      data: {
        channel: 'WHATSAPP_MEDIA',
        status: 'PENDING',
        attempts: 0,
        nextRetryAt: new Date(Date.now() - 1000),
        payloadJson: JSON.stringify({
          kind: 'WHATSAPP_MEDIA',
          phone: '9647701234567',
          items: [
            {
              type: 'document',
              mediaFilePath: '../lab.db',
              mimeType: 'application/pdf',
              fileName: 'evil.pdf',
            },
          ],
        }),
      },
    });

    // -------------------------------------------------------------------------
    // 3. Worker reads from externalized mediaFilePath & deletes files after SENT
    // -------------------------------------------------------------------------
    const dispatchedCalls: Array<{
      phone: string;
      type: string;
      bufferLen: number;
      isBuffer: boolean;
      raw: Buffer | string;
      fileName?: string;
    }> = [];

    registerOutboxDispatcher(async (params) => {
      if (params.fileName === 'evil.pdf') {
        tamperedDispatched = true;
      }
      dispatchedCalls.push({
        phone: params.phone,
        type: params.type,
        bufferLen: Buffer.isBuffer(params.mediaBuffer)
          ? params.mediaBuffer.length
          : String(params.mediaBuffer).length,
        isBuffer: Buffer.isBuffer(params.mediaBuffer),
        raw: params.mediaBuffer,
        fileName: params.fileName,
      });
      return { success: true, messageId: `msg-${dispatchedCalls.length}` };
    });

    const summary1 = await processOutboxOnce();
    assert.equal(tamperedDispatched, false, 'Path traversal job must NEVER be dispatched');
    const tamperedAfter = await prisma.outboxJob.findUnique({ where: { id: tamperedJob.id } });
    assert.equal(tamperedAfter?.status, 'DEAD_LETTER', 'Path traversal job must immediately DEAD_LETTER');

    assert.equal(summary1.sent, 1, 'Externalized valid job must be sent');
    assert.equal(dispatchedCalls.length, 2, 'Both externalized items (JPEG + PDF) must be dispatched');
    assert.equal(dispatchedCalls[0].isBuffer, true, 'Externalized item must dispatch as Buffer');
    assert.ok((dispatchedCalls[0].raw as Buffer).equals(jpegBytes), 'Dispatched JPEG buffer must match');
    assert.ok((dispatchedCalls[1].raw as Buffer).equals(pdfBytes), 'Dispatched PDF buffer must match');

    const sentRow = await prisma.outboxJob.findUnique({ where: { id: enqueued.job.id } });
    assert.equal(sentRow?.status, 'SENT');
    assert.equal(fs.existsSync(imgDiskPath), false, 'Externalized JPEG must be deleted after SENT');
    assert.equal(fs.existsSync(pdfDiskPath), false, 'Externalized PDF must be deleted after SENT');
    pass('Worker dispatches externalized Buffers, blocks path traversal, and deletes media files after SENT');

    // -------------------------------------------------------------------------
    // 4. Backward compatibility with legacy inline Base64 OutboxJob rows
    // -------------------------------------------------------------------------
    const legacyB64 = Buffer.from('legacy-report-bytes-v1').toString('base64');
    const legacyJob = await prisma.outboxJob.create({
      data: {
        channel: 'WHATSAPP_RESULT',
        status: 'PENDING',
        attempts: 0,
        nextRetryAt: new Date(Date.now() - 1000),
        payloadJson: JSON.stringify({
          kind: 'WHATSAPP_RESULT',
          phone: '9647705554433',
          patientName: 'مريض قديم',
          sampleNumber: 55,
          items: [
            {
              type: 'image',
              mediaBase64: legacyB64,
              fileName: 'legacy_55.jpg',
              mimetype: 'image/jpeg',
            },
          ],
          markDeliveredOnSuccess: false,
        }),
      },
    });

    dispatchedCalls.length = 0;
    const summaryLegacy = await processOutboxOnce();
    assert.equal(summaryLegacy.sent, 1);
    assert.equal(dispatchedCalls.length, 1);
    assert.equal(dispatchedCalls[0].raw, legacyB64, 'Legacy inline Base64 row must still dispatch cleanly');

    const legacyAfter = await prisma.outboxJob.findUnique({ where: { id: legacyJob.id } });
    assert.equal(legacyAfter?.status, 'SENT');
    assert.ok(!legacyAfter?.payloadJson.includes(legacyB64), 'Legacy inline Base64 should be stripped after SENT');
    pass('Backward-compatible dispatch works for legacy inline Base64 rows and strips blob on SENT');

    // -------------------------------------------------------------------------
    // 5. DEAD_LETTER idempotency unblock on re-enqueue
    // -------------------------------------------------------------------------
    registerOutboxDispatcher(async () => ({
      success: false,
      error: 'رقم هاتف المريض غير صالح لإرسال رسائل واتساب.',
    }));

    const idemKey = 'idem-deadletter-unblock-sample-202';
    const firstAttempt = await enqueueAndTryDispatchOutbox({
      channel: 'WHATSAPP_RESULT',
      sampleId: 'smp-202',
      idempotencyKey: idemKey,
      payload: {
        kind: 'WHATSAPP_RESULT',
        phone: '9647702223344',
        sampleId: 'smp-202',
        sampleNumber: 202,
        patientName: 'سارة حسن',
        items: [
          {
            type: 'image',
            mediaBase64: makeFakeJpeg(4096).toString('base64'),
            fileName: 'sample_202.jpg',
            mimetype: 'image/jpeg',
          },
        ],
        markDeliveredOnSuccess: false,
      },
    });
    assert.equal(firstAttempt.status, 'DEAD_LETTER', 'Permanent phone error must move job to DEAD_LETTER');
    assert.equal(firstAttempt.delivered, false);

    // Verify media file is still kept while DEAD_LETTER so manual retry can succeed
    const dlRecord = await prisma.outboxJob.findUnique({ where: { id: firstAttempt.jobId } });
    const dlMediaRel = JSON.parse(dlRecord!.payloadJson).items[0].mediaFilePath as string;
    const dlMediaAbs = resolveSafeOutboxMediaPath(dlMediaRel)!;
    assert.equal(fs.existsSync(dlMediaAbs), true, 'DEAD_LETTER media file must remain available for retry');

    // Now re-enqueue with the EXACT same idempotency key after fixing dispatcher
    let resendCount = 0;
    registerOutboxDispatcher(async () => {
      resendCount += 1;
      return { success: true, messageId: `msg-resend-${resendCount}` };
    });

    const secondAttempt = await enqueueAndTryDispatchOutbox({
      channel: 'WHATSAPP_RESULT',
      sampleId: 'smp-202',
      idempotencyKey: idemKey,
      payload: {
        kind: 'WHATSAPP_RESULT',
        phone: '9647702223344',
        sampleId: 'smp-202',
        sampleNumber: 202,
        patientName: 'سارة حسن',
        items: [
          {
            type: 'image',
            mediaBase64: makeFakeJpeg(4096).toString('base64'),
            fileName: 'sample_202.jpg',
            mimetype: 'image/jpeg',
          },
        ],
        markDeliveredOnSuccess: false,
      },
    });
    assert.equal(secondAttempt.deduplicated, false, 'Re-enqueueing a DEAD_LETTER job must NOT be silently blocked');
    assert.equal(secondAttempt.status, 'SENT', 'Re-enqueued DEAD_LETTER job must dispatch and succeed');
    assert.equal(secondAttempt.delivered, true);
    assert.equal(resendCount, 1);
    assert.equal(fs.existsSync(dlMediaAbs), false, 'Old DEAD_LETTER media file must be cleaned up on re-enqueue');

    // A 3rd call once already SENT must still deduplicate properly
    const thirdAttempt = await enqueueAndTryDispatchOutbox({
      channel: 'WHATSAPP_RESULT',
      sampleId: 'smp-202',
      idempotencyKey: idemKey,
      payload: {
        kind: 'WHATSAPP_RESULT',
        phone: '9647702223344',
        sampleId: 'smp-202',
        sampleNumber: 202,
        patientName: 'سارة حسن',
        items: [
          {
            type: 'image',
            mediaBase64: makeFakeJpeg(4096).toString('base64'),
            fileName: 'sample_202.jpg',
            mimetype: 'image/jpeg',
          },
        ],
        markDeliveredOnSuccess: false,
      },
    });
    assert.equal(thirdAttempt.deduplicated, true, 'Already-SENT job must remain deduplicated');
    assert.equal(resendCount, 1, 'Already-SENT job must NOT be re-sent');
    pass('Re-enqueueing after DEAD_LETTER resets and unblocks resend while keeping SENT idempotency intact');

    // -------------------------------------------------------------------------
    // 6. retryOutboxJobSql + phone edit unblocking DEAD_LETTER
    // -------------------------------------------------------------------------
    const deliveredPhones: string[] = [];
    registerOutboxDispatcher(async (params) => {
      if (params.phone === '9647700000000') {
        return { success: false, error: 'رقم هاتف المريض غير صالح لإرسال رسائل واتساب.' };
      }
      deliveredPhones.push(params.phone);
      return { success: true, messageId: 'msg-corrected-phone' };
    });

    const wrongPhoneOutcome = await enqueueAndTryDispatchOutbox({
      channel: 'WHATSAPP_RESULT',
      sampleId: 'smp-303',
      payload: {
        kind: 'WHATSAPP_RESULT',
        phone: '9647700000000',
        sampleId: 'smp-303',
        sampleNumber: 303,
        patientName: 'نور كريم',
        items: [
          {
            type: 'image',
            mediaBase64: makeFakeJpeg(3072).toString('base64'),
            fileName: 'sample_303.jpg',
            mimetype: 'image/jpeg',
          },
        ],
        markDeliveredOnSuccess: false,
      },
    });
    assert.equal(wrongPhoneOutcome.status, 'DEAD_LETTER');

    const wrongPhoneRow = await prisma.outboxJob.findUnique({ where: { id: wrongPhoneOutcome.jobId } });
    const wrongPhoneMediaAbs = resolveSafeOutboxMediaPath(
      JSON.parse(wrongPhoneRow!.payloadJson).items[0].mediaFilePath
    )!;
    assert.equal(fs.existsSync(wrongPhoneMediaAbs), true);

    // Retry with corrected Iraqi local phone format (`07709998877` -> `9647709998877`)
    const retried = await retryOutboxJobSql(wrongPhoneOutcome.jobId, {
      phone: '07709998877',
      kickWorker: false,
    });
    assert.ok(retried, 'retryOutboxJobSql must return updated job summary');
    assert.equal(retried.status, 'PENDING');
    assert.equal(retried.attempts, 0);
    assert.equal(retried.lastError, null);
    assert.equal(retried.phone, '9647709998877');

    const retrySummary = await processOutboxOnce();
    assert.equal(retrySummary.sent, 1);
    assert.deepEqual(deliveredPhones, ['9647709998877']);
    assert.equal(fs.existsSync(wrongPhoneMediaAbs), false, 'Media file must be deleted after corrected retry succeeds');
    pass('retryOutboxJobSql resets status/attempts/lastError, normalizes edited phone, and unblocks DEAD_LETTER');

    // -------------------------------------------------------------------------
    // 7. cancelOutboxJobSql marks CANCELLED & deletes temp media file
    // -------------------------------------------------------------------------
    const toCancel = await enqueueOutboxJob({
      channel: 'WHATSAPP_RESULT',
      sampleId: 'smp-404',
      payload: {
        kind: 'WHATSAPP_RESULT',
        phone: '9647801231234',
        sampleId: 'smp-404',
        sampleNumber: 404,
        patientName: 'علي جاسم',
        items: [
          {
            type: 'document',
            mediaBase64: makeFakePdf(4096).toString('base64'),
            fileName: 'sample_404.pdf',
            mimetype: 'application/pdf',
          },
        ],
        markDeliveredOnSuccess: false,
      },
    });
    const cancelMediaAbs = resolveSafeOutboxMediaPath(
      JSON.parse(toCancel.job.payloadJson).items[0].mediaFilePath
    )!;
    assert.equal(fs.existsSync(cancelMediaAbs), true);

    const cancelled = await cancelOutboxJobSql(toCancel.job.id);
    assert.ok(cancelled);
    assert.equal(cancelled.status, 'CANCELLED');
    assert.equal(cancelled.deletedMediaFiles, 1);
    assert.equal(fs.existsSync(cancelMediaAbs), false, 'Cancelled job media file must be deleted safely');
    pass('cancelOutboxJobSql transitions job to CANCELLED and safely removes media file');

    // -------------------------------------------------------------------------
    // 8. Orphaned outbox_media file pruning (> 30 days)
    // -------------------------------------------------------------------------
    const mediaDir = resolveOutboxMediaDir();
    fs.mkdirSync(mediaDir, { recursive: true });
    const oldOrphanPath = path.join(mediaDir, 'obx_orphan_old.jpg');
    const recentOrphanPath = path.join(mediaDir, 'obx_orphan_recent.jpg');
    fs.writeFileSync(oldOrphanPath, makeFakeJpeg(1024));
    fs.writeFileSync(recentOrphanPath, makeFakeJpeg(1024));

    const nowMs = Date.now();
    const daysAgo = (d: number) => new Date(nowMs - d * 24 * 60 * 60 * 1000);
    fs.utimesSync(oldOrphanPath, daysAgo(35), daysAgo(35));
    fs.utimesSync(recentOrphanPath, daysAgo(5), daysAgo(5));

    // Also create an active PENDING job whose media file is 35 days old -> MUST NOT be pruned!
    const activeOldJob = await enqueueOutboxJob({
      channel: 'WHATSAPP_RESULT',
      sampleId: 'smp-505',
      payload: {
        kind: 'WHATSAPP_RESULT',
        phone: '9647712223344',
        sampleId: 'smp-505',
        sampleNumber: 505,
        patientName: 'زينب محمد',
        items: [
          {
            type: 'image',
            mediaBase64: makeFakeJpeg(2048).toString('base64'),
            fileName: 'sample_505.jpg',
            mimetype: 'image/jpeg',
          },
        ],
        markDeliveredOnSuccess: false,
      },
    });
    const activeOldMediaAbs = resolveSafeOutboxMediaPath(
      JSON.parse(activeOldJob.job.payloadJson).items[0].mediaFilePath
    )!;
    fs.utimesSync(activeOldMediaAbs, daysAgo(35), daysAgo(35));

    const pruneRes = await pruneOrphanedOutboxMediaFiles({ maxAgeDays: 30, nowMs });
    assert.equal(fs.existsSync(oldOrphanPath), false, 'Orphan file older than 30 days must be pruned');
    assert.equal(fs.existsSync(recentOrphanPath), true, 'Recent orphan file (<30d) must be kept');
    assert.equal(fs.existsSync(activeOldMediaAbs), true, 'Active PENDING job media must NEVER be pruned');
    assert.ok(pruneRes.deleted >= 1);
    assert.ok(pruneRes.skippedActive >= 1);
    pass('pruneOrphanedOutboxMediaFiles removes >30-day orphans while preserving recent & active job files');

    // -------------------------------------------------------------------------
    // 9. listOutboxJobsSql counts, pagination & zero Base64 exposure
    // -------------------------------------------------------------------------
    // Add one FAILED job to verify `failed` counter as well
    await prisma.outboxJob.create({
      data: {
        channel: 'WHATSAPP_RESULT',
        status: 'FAILED',
        attempts: 2,
        lastError: 'Connection Closed',
        nextRetryAt: new Date(Date.now() + 60_000),
        payloadJson: JSON.stringify({
          kind: 'WHATSAPP_RESULT',
          phone: '9647708887766',
          patientName: 'حيدر صادق',
          sampleNumber: 606,
          items: [
            {
              type: 'image',
              mediaBase64: 'SHOULD_NEVER_LEAK_IN_LIST_OUTPUT',
              fileName: 'sample_606.jpg',
              mimeType: 'image/jpeg',
            },
          ],
        }),
      },
    });

    const listAll = await listOutboxJobsSql({ limit: 50, offset: 0 });
    assert.equal(listAll.counts.sent, 4, `Expected 4 SENT jobs, got ${listAll.counts.sent}`);
    assert.equal(listAll.counts.pending, 1, `Expected 1 PENDING job, got ${listAll.counts.pending}`);
    assert.equal(listAll.counts.failed, 1, `Expected 1 FAILED job, got ${listAll.counts.failed}`);
    assert.equal(listAll.counts.deadLetter, 1, `Expected 1 DEAD_LETTER job, got ${listAll.counts.deadLetter}`);
    assert.equal(listAll.counts.cancelled, 1, `Expected 1 CANCELLED job, got ${listAll.counts.cancelled}`);
    assert.equal(listAll.counts.total, 8, `Expected 8 total jobs, got ${listAll.counts.total}`);
    assert.equal(listAll.total, 8);

    const serializedList = JSON.stringify(listAll.jobs);
    assert.ok(!serializedList.includes('SHOULD_NEVER_LEAK_IN_LIST_OUTPUT'), 'listOutboxJobsSql must strip Base64');
    assert.ok(!serializedList.includes('payloadJson'), 'listOutboxJobsSql must not expose raw payloadJson');

    const failedSampleJob = listAll.jobs.find((j) => j.sampleNumber === 606);
    assert.ok(failedSampleJob);
    assert.equal(failedSampleJob.patientName, 'حيدر صادق');
    assert.equal(failedSampleJob.phone, '9647708887766');
    assert.equal(failedSampleJob.hasMedia, true);
    assert.equal(failedSampleJob.attempts, 2);
    assert.equal(failedSampleJob.maxAttempts, 3);
    assert.equal(failedSampleJob.lastError, 'Connection Closed');
    assert.ok(Boolean(failedSampleJob.createdAt && failedSampleJob.updatedAt));

    const filteredFailed = await listOutboxJobsSql({ status: 'FAILED,DEAD_LETTER', limit: 10, offset: 0 });
    assert.equal(filteredFailed.total, 2);
    assert.equal(filteredFailed.jobs.length, 2);
    assert.equal(filteredFailed.counts.total, 8, 'Counts must remain global even when filtered');

    const paged = await listOutboxJobsSql({ limit: 2, offset: 2 });
    assert.equal(paged.jobs.length, 2);
    pass('listOutboxJobsSql returns stripped paginated jobs, metadata fields, and accurate status counts');

    // -------------------------------------------------------------------------
    // 10. API Routes (/api/whatsapp/outbox & /[id]/retry) + RBAC + UI Mount
    // -------------------------------------------------------------------------
    assert.equal(normalizeAndValidateOutboxPhone('٠٧٧٠١٢٣٤٥٦٧'), '9647701234567');
    assert.throws(() => normalizeAndValidateOutboxPhone('not-a-phone'));
    assert.throws(() => normalizeAndValidateOutboxPhone('12345'));

    // SINGLE_USER loopback GET
    const getRes = await outboxListGet(
      new Request('http://127.0.0.1:8080/api/whatsapp/outbox?status=FAILED,DEAD_LETTER&limit=20', {
        headers: { host: '127.0.0.1:8080' },
      })
    );
    assert.equal(getRes.status, 200);
    const getJson = await getRes.json();
    assert.equal(getJson.success, true);
    assert.equal(getJson.total, 2);
    assert.equal(getJson.counts.failed, 1);
    assert.equal(getJson.counts.deadLetter, 1);

    // Invalid phone on POST /retry -> HTTP 400
    const badPhoneRes = await outboxRetryPost(
      new Request(`http://127.0.0.1:8080/api/whatsapp/outbox/${failedSampleJob.id}/retry`, {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' },
        body: JSON.stringify({ phone: 'abc-invalid' }),
      }),
      { params: { id: failedSampleJob.id } }
    );
    assert.equal(badPhoneRes.status, 400);

    // Valid phone edit on POST /retry -> HTTP 200
    registerOutboxDispatcher(async () => ({ success: true, messageId: 'msg-api-retry' }));
    const okRetryRes = await outboxRetryPost(
      new Request(`http://127.0.0.1:8080/api/whatsapp/outbox/${failedSampleJob.id}/retry`, {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' },
        body: JSON.stringify({ phone: '07801112233' }),
      }),
      { params: { id: failedSampleJob.id } }
    );
    assert.equal(okRetryRes.status, 200);
    const okRetryJson = await okRetryRes.json();
    assert.equal(okRetryJson.success, true);
    assert.equal(okRetryJson.job.phone, '9647801112233');
    assert.equal(okRetryJson.job.status, 'PENDING');
    assert.equal(okRetryJson.job.attempts, 0);

    // Wait for background kick to finish cleanly
    await processOutboxOnce();

    // DELETE /retry cancels job & removes media
    const delRes = await outboxCancelDelete(
      new Request(`http://127.0.0.1:8080/api/whatsapp/outbox/${activeOldJob.job.id}/retry`, {
        method: 'DELETE',
        headers: { host: '127.0.0.1:8080' },
      }),
      { params: { id: activeOldJob.job.id } }
    );
    assert.equal(delRes.status, 200);
    const delJson = await delRes.json();
    assert.equal(delJson.job.status, 'CANCELLED');
    assert.equal(fs.existsSync(activeOldMediaAbs), false);

    // Switch to MULTI_USER -> unauthenticated requests MUST fail with 401
    await updateSettingsSql({ authMode: 'MULTI_USER' } as any);
    const unauthGet = await outboxListGet(
      new Request('http://127.0.0.1:8080/api/whatsapp/outbox', {
        headers: { host: '127.0.0.1:8080' },
      })
    );
    assert.equal(unauthGet.status, 401, 'MULTI_USER mode must enforce session auth on GET /api/whatsapp/outbox');

    const unauthPost = await outboxRetryPost(
      new Request(`http://127.0.0.1:8080/api/whatsapp/outbox/${failedSampleJob.id}/retry`, {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' },
        body: '{}',
      }),
      { params: { id: failedSampleJob.id } }
    );
    assert.equal(unauthPost.status, 401, 'MULTI_USER mode must enforce session auth on POST /retry');
    await updateSettingsSql({ authMode: 'SINGLE_USER' } as any);

    // Verify UI panel & lazy mount in dedicated WhatsAppSettingsView (/whatsapp)
    const waPageSrc = fs.readFileSync(
      path.join(ROOT, 'apps', 'web', 'src', 'app', 'whatsapp', 'page.tsx'),
      'utf8'
    );
    const waViewSrc = fs.readFileSync(
      path.join(ROOT, 'apps', 'web', 'src', 'components', 'whatsapp', 'WhatsAppSettingsView.tsx'),
      'utf8'
    );
    const panelSrc = fs.readFileSync(
      path.join(ROOT, 'apps', 'web', 'src', 'components', 'whatsapp', 'WhatsAppOutboxPanel.tsx'),
      'utf8'
    );
    assert.ok(
      waPageSrc.includes('WhatsAppSettingsView'),
      'whatsapp/page.tsx must render WhatsAppSettingsView'
    );
    assert.ok(
      waViewSrc.includes("import('./WhatsAppOutboxPanel')"),
      'WhatsAppSettingsView.tsx must lazy-load WhatsAppOutboxPanel via next/dynamic'
    );
    assert.ok(
      waViewSrc.includes('<WhatsAppOutboxPanel'),
      'WhatsAppSettingsView.tsx must mount <WhatsAppOutboxPanel /> in dedicated WhatsApp page'
    );
    assert.ok(panelSrc.includes('قيد الإرسال') && panelSrc.includes('تم الإرسال') && panelSrc.includes('فشل / متوقف') && panelSrc.includes('الإجمالي'));
    assert.ok(panelSrc.includes('إعادة إرسال') && panelSrc.includes('تعديل الرقم وإرسال') && panelSrc.includes('مشاركة مباشرة'));
    assert.ok(panelSrc.includes('https://wa.me/'));
    pass('API routes enforce RBAC (SINGLE_USER/MULTI_USER), validate phone digits, and UI panel mounts cleanly');

    // -------------------------------------------------------------------------
    // 11. Manual image resend (allowResend: true) unblocks identical SENT images
    //     while auto-send deduplication & in-flight concurrent click guard hold
    // -------------------------------------------------------------------------
    const deterministicImgBase64 = makeFakeJpeg(6144).toString('base64');
    const deterministicPayload = {
      kind: 'WHATSAPP_RESULT' as const,
      phone: '9647709998877',
      sampleId: 'smp-img-resend-901',
      sampleNumber: 901,
      patientName: 'تجربة إعادة إرسال الصور',
      items: [
        {
          type: 'image' as const,
          mediaBase64: deterministicImgBase64,
          fileName: 'report_901_page_1.jpg',
          mimetype: 'image/jpeg',
          caption: 'تقرير التحاليل الطبية - عينة #901',
        },
      ],
      markDeliveredOnSuccess: false,
    };

    let imageDispatchCalls = 0;
    let shouldFailTransiently = false;
    registerOutboxDispatcher(async (p) => {
      assert.equal(p.type, 'image', 'Manual image resend must dispatch type=image');
      if (shouldFailTransiently) {
        return { success: false, error: 'temporary socket disconnect' };
      }
      imageDispatchCalls += 1;
      return { success: true, messageId: `msg-img-resend-${imageDispatchCalls}` };
    });

    // 1st send (initial)
    const imgSend1 = await enqueueAndTryDispatchOutbox({
      channel: 'WHATSAPP_RESULT',
      sampleId: 'smp-img-resend-901',
      allowResend: true,
      payload: deterministicPayload,
    });
    assert.equal(imgSend1.delivered, true);
    assert.equal(imgSend1.deduplicated, false);
    assert.equal(imageDispatchCalls, 1);

    // Automatic background trigger (allowResend omitted/false) with identical bytes MUST deduplicate
    const autoDup = await enqueueAndTryDispatchOutbox({
      channel: 'WHATSAPP_RESULT',
      sampleId: 'smp-img-resend-901',
      payload: deterministicPayload,
    });
    assert.equal(autoDup.delivered, true);
    assert.equal(autoDup.deduplicated, true, 'Auto-send must still deduplicate identical SENT images');
    assert.equal(autoDup.jobId, imgSend1.jobId);
    assert.equal(imageDispatchCalls, 1, 'Auto-send duplicate must NOT call dispatcher again');

    // Explicit manual resend #1 with identical bytes MUST dispatch a fresh OutboxJob
    const manualResend1 = await enqueueAndTryDispatchOutbox({
      channel: 'WHATSAPP_RESULT',
      sampleId: 'smp-img-resend-901',
      allowResend: true,
      payload: deterministicPayload,
    });
    assert.equal(manualResend1.delivered, true);
    assert.equal(manualResend1.deduplicated, false, 'Manual resend must NOT be silently dropped after SENT');
    assert.notEqual(manualResend1.jobId, imgSend1.jobId, 'Manual resend must preserve original SENT row and create a new job');
    assert.equal(imageDispatchCalls, 2, 'Manual resend #1 must actually dispatch image to WhatsApp');

    // Explicit manual resend #2 with identical bytes MUST also dispatch cleanly
    const manualResend2 = await enqueueAndTryDispatchOutbox({
      channel: 'WHATSAPP_RESULT',
      sampleId: 'smp-img-resend-901',
      allowResend: true,
      payload: deterministicPayload,
    });
    assert.equal(manualResend2.delivered, true);
    assert.equal(manualResend2.deduplicated, false);
    assert.notEqual(manualResend2.jobId, manualResend1.jobId);
    assert.equal(imageDispatchCalls, 3, 'Manual resend #2 must actually dispatch image to WhatsApp');

    // Rapid duplicate click while a resend is actively PENDING/queued MUST coalesce (no double-queue)
    shouldFailTransiently = true;
    const queuedResend = await enqueueAndTryDispatchOutbox({
      channel: 'WHATSAPP_RESULT',
      sampleId: 'smp-img-resend-901',
      allowResend: true,
      payload: deterministicPayload,
    });
    assert.equal(queuedResend.delivered, false);
    assert.equal(queuedResend.queued, true);
    assert.equal(queuedResend.status, 'PENDING');

    const rapidDoubleClick = await enqueueAndTryDispatchOutbox({
      channel: 'WHATSAPP_RESULT',
      sampleId: 'smp-img-resend-901',
      allowResend: true,
      payload: deterministicPayload,
    });
    assert.equal(rapidDoubleClick.deduplicated, true, 'Duplicate click during in-flight PENDING resend must coalesce');
    assert.equal(rapidDoubleClick.queued, true);
    assert.equal(rapidDoubleClick.jobId, queuedResend.jobId);

    // Once the queued resend completes (SENT), a subsequent manual resend dispatches cleanly again
    shouldFailTransiently = false;
    await prisma.outboxJob.update({
      where: { id: queuedResend.jobId },
      data: { nextRetryAt: new Date(Date.now() - 1000) },
    });
    const flushSummary = await processOutboxOnce();
    assert.equal(flushSummary.sent, 1);
    assert.equal(imageDispatchCalls, 4);

    const manualResendAfterFlush = await enqueueAndTryDispatchOutbox({
      channel: 'WHATSAPP_RESULT',
      sampleId: 'smp-img-resend-901',
      allowResend: true,
      payload: deterministicPayload,
    });
    assert.equal(manualResendAfterFlush.delivered, true);
    assert.equal(manualResendAfterFlush.deduplicated, false);
    assert.equal(imageDispatchCalls, 5);

    // Verify send-result route wires allowResend for forceSend, skips fake AuditLog on deduplicated, & flags PDF fallback
    const sendResultRouteSrc = fs.readFileSync(
      path.join(ROOT, 'apps', 'web', 'src', 'app', 'api', 'whatsapp', 'send-result', 'route.ts'),
      'utf8'
    );
    assert.ok(
      sendResultRouteSrc.includes('allowResend: allowManualResend'),
      'send-result route must enable allowResend for manual forceSend requests'
    );
    assert.ok(
      sendResultRouteSrc.includes('if (!outcome.deduplicated)'),
      'send-result route must not record duplicate REPORT_DELIVERED audit log when deduplicated'
    );
    assert.ok(
      sendResultRouteSrc.includes('fellBackToPdf'),
      'send-result route must honestly report fallback when image generation falls back to PDF'
    );
    pass('Manual image resends (allowResend) bypass historical SENT dedup while preserving auto-send dedup and in-flight coalescing');

    console.log(`\n✅ phase3WhatsappOutbox.test.ts: All ${passed}/${passed} checks passed!`);
  } finally {
    stopOutboxWorker();
    resetOutboxWorkerDefaults();
    await shutdownDbCleanly().catch(() => {});

    if (prevEnv.LABRYO_DATA_DIR === undefined) delete process.env.LABRYO_DATA_DIR;
    else process.env.LABRYO_DATA_DIR = prevEnv.LABRYO_DATA_DIR;
    if (prevEnv.DATABASE_URL === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevEnv.DATABASE_URL;
    if (prevEnv.LAB_LAN_CLIENT_MODE === undefined) delete process.env.LAB_LAN_CLIENT_MODE;
    else process.env.LAB_LAN_CLIENT_MODE = prevEnv.LAB_LAN_CLIENT_MODE;
    if (prevEnv.LAB_DISABLE_DB_LOCK === undefined) delete process.env.LAB_DISABLE_DB_LOCK;
    else process.env.LAB_DISABLE_DB_LOCK = prevEnv.LAB_DISABLE_DB_LOCK;
    if (prevEnv.NEXT_PHASE === undefined) delete process.env.NEXT_PHASE;
    else process.env.NEXT_PHASE = prevEnv.NEXT_PHASE;

    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('\n❌ phase3WhatsappOutbox.test.ts failed:', err);
  process.exit(1);
});
