import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseReportDateOverride,
  toDateTimeLocalInputValue,
} from '../../apps/web/src/lib/formatters';
import { buildReportPdfUrl } from '../../apps/web/src/lib/shareReportToWhatsApp';
import { computeSampleVerifyToken } from '../../apps/web/src/lib/verifyToken';
import { prisma } from '../../apps/web/src/lib/prisma';
import { createPatientSql, createSampleSql, saveSampleResultsSql, listCatalogTestsSql } from '../../apps/web/src/lib/repos';
import { GET as getPrintRoute } from '../../apps/web/src/app/api/samples/[id]/print/route';
import { GET as getReceiptRoute } from '../../apps/web/src/app/api/samples/[id]/receipt/route';
import { POST as postMarkPrintedRoute } from '../../apps/web/src/app/api/samples/[id]/mark-printed/route';

async function run() {
  console.log('🧪 Running Auto-Reset After Save/Print & Ephemeral Print Date Override Unit Tests...');

  // 1. Unit tests for parseReportDateOverride & toDateTimeLocalInputValue
  console.log('▶ 1. Verifying parseReportDateOverride validation & anti-XSS safety...');
  const parsedFull = parseReportDateOverride('2026-12-07T16:45');
  assert.ok(parsedFull, 'Valid YYYY-MM-DDTHH:mm must parse');
  assert.equal(parsedFull.localDateTime, '2026-12-07T16:45');
  assert.equal(parsedFull.localDate, '2026-12-07');
  assert.equal(parsedFull.displayText, '2026-12-07 16:45');

  const parsedArabicDigits = parseReportDateOverride('٢٠٢٦-٠٥-١٤ ٠٩:٣٠');
  assert.ok(parsedArabicDigits, 'Eastern Arabic digits must normalize to Western digits');
  assert.equal(parsedArabicDigits.localDateTime, '2026-05-14T09:30');

  const fallbackSampleDate = new Date(2025, 2, 10, 11, 25, 0, 0);
  const parsedDateOnly = parseReportDateOverride('2026-08-20', fallbackSampleDate);
  assert.ok(parsedDateOnly, 'Date-only string must inherit time from fallback sample timestamp');
  assert.equal(parsedDateOnly.localDateTime, '2026-08-20T11:25');

  assert.equal(parseReportDateOverride('2026-02-30T10:00'), null, 'Invalid calendar date Feb 30 must be rejected');
  assert.equal(parseReportDateOverride('2026-13-01T10:00'), null, 'Invalid month 13 must be rejected');
  assert.equal(parseReportDateOverride('2026-05-14T25:00'), null, 'Invalid hour 25 must be rejected');
  assert.equal(parseReportDateOverride('1800-01-01T10:00'), null, 'Out-of-range year must be rejected');
  assert.equal(parseReportDateOverride('2026-05-14<script>alert(1)</script>'), null, 'XSS payload must be rejected');
  assert.equal(parseReportDateOverride(''), null, 'Empty string must return null');

  assert.equal(
    toDateTimeLocalInputValue(fallbackSampleDate),
    '2025-03-10T11:25',
    'toDateTimeLocalInputValue must format local date-time without UTC drift'
  );

  // 2. PDF URL builder preserves reportDate only when explicitly provided
  console.log('▶ 2. Verifying buildReportPdfUrl reportDate forwarding...');
  const pdfWithDate = buildReportPdfUrl({
    sampleId: 'smp-123',
    paperSize: 'A4',
    reportDate: '2026-12-07T16:45',
  });
  assert.ok(pdfWithDate.includes('reportDate=2026-12-07T16%3A45'), 'PDF URL must include reportDate when set');
  const pdfWithoutDate = buildReportPdfUrl({ sampleId: 'smp-123', paperSize: 'A4' });
  assert.ok(!pdfWithoutDate.includes('reportDate='), 'PDF URL must omit reportDate when unset');

  // 3. Live SQLite integration: print route, receipt route, mark-printed audit, and strict DB immutability
  console.log('▶ 3. Verifying live print/receipt ephemeral date override & DB immutability...');
  const catalog = await listCatalogTestsSql();
  const testItem =
    catalog.find((t: any) => String(t.code || '').toUpperCase() === 'FBS') ||
    catalog.find((t: any) => String(t.code || '').toUpperCase() === 'GLU') ||
    catalog[0];
  assert.ok(testItem?.id, 'Catalog must provide at least one test');

  const patient = await createPatientSql({
    name: 'مريض اختبار التاريخ المؤقت',
    gender: 'MALE',
    age: 34,
  });
  assert.ok(patient?.id, 'Patient creation must succeed');

  const createdSample = await createSampleSql({
    patientId: patient.id,
    tests: [testItem.id],
    priceTotal: Number(testItem.price || 5000),
    paidAmount: Number(testItem.price || 5000),
  });
  assert.ok(createdSample?.id, 'Sample creation must succeed');

  // Backdate the sample in SQLite to simulate a historical visit from 2025-03-10 08:15
  const historicalDate = new Date(2025, 2, 10, 8, 15, 0, 0);
  await prisma.sample.update({
    where: { id: createdSample.id },
    data: { createdAt: historicalDate, collectionTime: historicalDate },
  });

  await saveSampleResultsSql(createdSample.id, {
    results: [
      {
        testId: testItem.id,
        resultValue: '98',
        isAbnormal: false,
        interpretation: 'Normal',
      },
    ],
    status: 'COMPLETED',
    markReady: true,
  });

  const beforeRow = await prisma.sample.findUnique({ where: { id: createdSample.id } });
  assert.ok(beforeRow, 'Sample must exist in SQLite');
  const originalCreatedMs = beforeRow.createdAt.getTime();
  const originalCollectionMs = beforeRow.collectionTime.getTime();
  const originalVerifyToken = computeSampleVerifyToken(createdSample.id, beforeRow.createdAt);

  // 3a. Print WITHOUT override shows official historical date
  const basePrintRes = await getPrintRoute(
    new Request(`http://127.0.0.1:8080/api/samples/${createdSample.id}/print?force=true&embed=1`) as any,
    { params: Promise.resolve({ id: createdSample.id }) }
  );
  assert.equal(basePrintRes.status, 200, 'Default print route must return 200');
  const baseHtml = await basePrintRes.text();
  assert.ok(baseHtml.includes('2025-03-10 08:15'), 'Default report must render official historical date');
  assert.ok(
    baseHtml.includes('name="labryo-original-sample-date" content="2025-03-10T08:15"'),
    'Default report must expose original sample date metadata for PrintPreviewModal'
  );

  // 3b. Print WITH ephemeral reportDate override renders overridden date only in display while keeping meta & DB untouched
  const overridePrintRes = await getPrintRoute(
    new Request(
      `http://127.0.0.1:8080/api/samples/${createdSample.id}/print?force=true&embed=1&reportDate=2026-12-07T16:45`
    ) as any,
    { params: Promise.resolve({ id: createdSample.id }) }
  );
  assert.equal(overridePrintRes.status, 200, 'Print route with reportDate override must return 200');
  const overrideHtml = await overridePrintRes.text();
  assert.ok(overrideHtml.includes('2026-12-07 16:45'), 'Overridden report must display the temporary print date');
  assert.ok(
    overrideHtml.includes('name="labryo-original-sample-date" content="2025-03-10T08:15"'),
    'Overridden report must still report the untouched official visit date in meta'
  );

  // 3c. Print WITH invalid/XSS reportDate silently falls back to official date
  const invalidPrintRes = await getPrintRoute(
    new Request(
      `http://127.0.0.1:8080/api/samples/${createdSample.id}/print?force=true&embed=1&reportDate=${encodeURIComponent('2026-99-99<script>alert(1)</script>')}`
    ) as any,
    { params: Promise.resolve({ id: createdSample.id }) }
  );
  assert.equal(invalidPrintRes.status, 200);
  const invalidHtml = await invalidPrintRes.text();
  assert.ok(invalidHtml.includes('2025-03-10 08:15'), 'Invalid reportDate must fall back to official visit date');
  assert.ok(!invalidHtml.includes('<script>alert(1)</script>'), 'XSS payload must never appear in report HTML');

  // 3d. Receipt route supports ephemeral reportDate override too
  const receiptOverrideRes = await getReceiptRoute(
    new Request(
      `http://127.0.0.1:8080/api/samples/${createdSample.id}/receipt?force=true&embed=1&reportDate=2026-12-07T16:45`
    ) as any,
    { params: Promise.resolve({ id: createdSample.id }) }
  );
  assert.equal(receiptOverrideRes.status, 200, 'Receipt route with reportDate must return 200');
  const receiptHtml = await receiptOverrideRes.text();
  assert.ok(receiptHtml.includes('2026-12-07'), 'Receipt with reportDate must display overridden day');
  assert.ok(
    receiptHtml.includes('name="labryo-original-sample-date" content="2025-03-10T08:15"'),
    'Receipt must expose original sample date metadata'
  );

  // 3e. Mark-printed audits customReportDate while official Sample dates stay 100% immutable
  const markRes = await postMarkPrintedRoute(
    new Request(`http://127.0.0.1:8080/api/samples/${createdSample.id}/mark-printed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'electron-silent',
        section: 'all',
        paperSize: 'A4',
        customReportDate: '2026-12-07T16:45',
      }),
    }) as any,
    { params: Promise.resolve({ id: createdSample.id }) }
  );
  assert.equal(markRes.status, 200, 'POST /mark-printed with customReportDate must succeed');

  const afterRow = await prisma.sample.findUnique({ where: { id: createdSample.id } });
  assert.ok(afterRow, 'Sample must still exist');
  assert.equal(
    afterRow.createdAt.getTime(),
    originalCreatedMs,
    'Official Sample.createdAt MUST remain 100% immutable after ephemeral date printing'
  );
  assert.equal(
    afterRow.collectionTime.getTime(),
    originalCollectionMs,
    'Official Sample.collectionTime MUST remain 100% immutable after ephemeral date printing'
  );
  assert.equal(
    computeSampleVerifyToken(createdSample.id, afterRow.createdAt),
    originalVerifyToken,
    'QR verifyToken MUST remain unchanged'
  );

  const auditLogs = await prisma.auditLog.findMany({
    where: { entity: 'SAMPLE', entityId: createdSample.id, action: 'REPORT_PRINTED' },
    orderBy: { createdAt: 'desc' },
    take: 3,
  });
  assert.ok(
    auditLogs.some((row) => String(row.details || '').includes('2026-12-07T16:45')),
    'AuditLog must record customReportDate when printing with a temporary date override'
  );

  // 4. UI Contract checks for Feature 1 (auto-reset after save/print) & Feature 2 (PrintPreviewModal ephemeral picker)
  console.log('▶ 4. Verifying UI wiring in UnifiedActionBar.tsx & PrintPreviewModal.tsx...');
  const root = path.resolve(__dirname, '../..');
  const actionBarSrc = fs.readFileSync(
    path.join(root, 'apps/web/src/widgets/unified-workspace/ui/UnifiedActionBar.tsx'),
    'utf8'
  );
  const modalSrc = fs.readFileSync(
    path.join(root, 'apps/web/src/components/common/PrintPreviewModal.tsx'),
    'utf8'
  );

  // Feature 1: Save, Same-Day Merge, and Print onAfterPrint reset workspace for next patient
  assert.ok(
    actionBarSrc.includes('resetWorkspaceAfterPrintRef'),
    'UnifiedActionBar must track post-print auto-reset intent'
  );
  assert.ok(
    actionBarSrc.includes('onAfterPrint={(info) =>'),
    'UnifiedActionBar must wire PrintPreviewModal onAfterPrint callback'
  );
  assert.ok(
    actionBarSrc.includes('const created = await executeCreateNewSample({ suppressSuccessToast: true });') &&
      actionBarSrc.includes('executeNewPatientReset({'),
    'UnifiedActionBar handleSave must automatically reset workspace after saving a patient/order'
  );

  // Feature 2: PrintPreviewModal ephemeral date picker & zero persistence
  assert.ok(
    modalSrc.includes('type="datetime-local"') &&
      modalSrc.includes('تاريخ الطباعة:') &&
      modalSrc.includes('handleSetTodayPrintDate') &&
      modalSrc.includes('handleResetOriginalPrintDate') &&
      modalSrc.includes('مؤقت للطباعة فقط'),
    'PrintPreviewModal must expose ephemeral print date controls with Today and Original reset buttons'
  );
  assert.ok(
    modalSrc.includes('labryo-original-sample-date'),
    'PrintPreviewModal must read official visit date from iframe metadata without extra API calls'
  );
  assert.ok(
    modalSrc.includes('onAfterPrint?.({'),
    'PrintPreviewModal must notify parent via onAfterPrint only after confirmed print dispatch'
  );
  assert.ok(
    modalSrc.includes('}, [isModalOpen]);'),
    'PrintPreviewModal must preserve getDesktopPrinters modal-open caching contract'
  );

  console.log('✅ Auto-Reset After Save/Print & Ephemeral Print Date Override Unit Tests PASSED!');
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
