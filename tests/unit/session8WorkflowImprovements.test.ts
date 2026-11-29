import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { GET as getPrintRoute } from '../../apps/web/src/app/api/samples/[id]/print/route';
import { BaileysMemoryCache, whatsappWebEngine } from '../../apps/web/src/lib/whatsappWebEngine';

async function run() {
  // 1. WhatsApp Baileys retry cache & outgoing message store (fixes "Waiting for this message")
  const retryCache = new BaileysMemoryCache();
  retryCache.set('msg-1', 2);
  assert.equal(retryCache.get<number>('msg-1'), 2);
  retryCache.del('msg-1');
  assert.equal(retryCache.get<number>('msg-1'), undefined);

  const mockMessage = { conversation: 'Labryo test result' };
  whatsappWebEngine.rememberSentMessage(
    { id: 'WA-MSG-9001', remoteJid: '9647701234567@s.whatsapp.net' },
    mockMessage
  );
  assert.deepEqual(
    whatsappWebEngine.getCachedMessage({ id: 'WA-MSG-9001', remoteJid: '9647701234567@s.whatsapp.net' }),
    mockMessage,
    'Exact composite key must retrieve cached outgoing message for retry receipts'
  );
  assert.deepEqual(
    whatsappWebEngine.getCachedMessage({ id: 'WA-MSG-9001', remoteJid: '12345@lid' }),
    mockMessage,
    'Fallback lookup by message id must work when primary phone sends retry receipt with @lid JID'
  );

  // 2. Print route strict empty-test blocking + selective ?testIds= filtering + HOMA-IR pre-filter calculation
  const g = globalThis as any;
  const prevStore = g.__labStore;
  try {
    g.__labStore = {
      settings: {
        labName: 'مختبر الاختبار',
        paperSize: 'A4',
        headerMode: 'DIGITAL',
      },
      tests: [],
      samples: [
        {
          id: 'smp-unit-empty-all',
          sampleNumber: 9901,
          patientId: 'pat-unit-1',
          createdAt: new Date().toISOString(),
          status: 'RECEIVED',
          patient: { id: 'pat-unit-1', name: 'مريض اختبار', age: 30, gender: 'MALE' },
          tests: [
            {
              id: 'st-empty-1',
              testId: 't-fbs',
              resultValue: '',
              test: { id: 't-fbs', code: 'FBS', name: 'Fasting Blood Sugar', unit: 'mg/dL', refRangeLow: 70, refRangeHigh: 99 },
            },
          ],
        },
        {
          id: 'smp-unit-partial',
          sampleNumber: 9902,
          patientId: 'pat-unit-2',
          createdAt: new Date().toISOString(),
          status: 'IN_PROGRESS',
          patient: { id: 'pat-unit-2', name: 'مريض جزئي', age: 35, gender: 'MALE' },
          tests: [
            {
              id: 'st-fbs-done',
              testId: 't-fbs',
              resultValue: '110',
              test: { id: 't-fbs', code: 'FBS', name: 'Fasting Blood Sugar', unit: 'mg/dL', refRangeLow: 70, refRangeHigh: 99 },
            },
            {
              id: 'st-urea-done',
              testId: 't-urea',
              resultValue: '32',
              test: { id: 't-urea', code: 'UREA', name: 'Blood Urea', unit: 'mg/dL', refRangeLow: 15, refRangeHigh: 45 },
            },
            {
              id: 'st-alt-empty',
              testId: 't-alt',
              resultValue: '',
              test: { id: 't-alt', code: 'ALT', name: 'Alanine Aminotransferase (ALT)', unit: 'U/L', refRangeLow: 7, refRangeHigh: 56 },
            },
          ],
        },
        {
          id: 'smp-unit-homa',
          sampleNumber: 9903,
          patientId: 'pat-unit-3',
          createdAt: new Date().toISOString(),
          status: 'IN_PROGRESS',
          patient: { id: 'pat-unit-3', name: 'مريض أنسولين', age: 40, gender: 'FEMALE' },
          tests: [
            {
              id: 'st-homa-fbs',
              testId: 't-fbs',
              resultValue: '110',
              test: { id: 't-fbs', code: 'FBS', name: 'Fasting Blood Sugar', unit: 'mg/dL', refRangeLow: 70, refRangeHigh: 99 },
            },
            {
              id: 'st-homa-ins',
              testId: 't-insulin',
              resultValue: '15',
              test: { id: 't-insulin', code: 'INSULIN', name: 'Insulin (Fasting)', unit: 'uIU/mL', refRangeLow: 2.6, refRangeHigh: 24.9 },
            },
            {
              id: 'st-homa-calc',
              testId: 't-homa-ir',
              resultValue: '',
              test: { id: 't-homa-ir', code: 'HOMA-IR', name: 'HOMA-IR (Insulin Resistance Index)', unit: 'Index', refRangeLow: 0.5, refRangeHigh: 1.9 },
            },
          ],
        },
      ],
    };

    // 2a. Empty sample must NEVER print, even with force=true
    const emptyRes = await getPrintRoute(
      new Request('http://127.0.0.1:8080/api/samples/smp-unit-empty-all/print?force=true'),
      { params: { id: 'smp-unit-empty-all' } }
    );
    assert.equal(
      emptyRes.headers.get('X-Report-Blocked'),
      'no_completed_results',
      'Empty sample must be blocked from printing even when force=true'
    );

    // 2b. Partial sample with force=true must omit empty ALT test and render completed FBS & Urea
    const partialRes = await getPrintRoute(
      new Request('http://127.0.0.1:8080/api/samples/smp-unit-partial/print?force=true'),
      { params: { id: 'smp-unit-partial' } }
    );
    assert.equal(partialRes.headers.get('X-Report-Blocked'), null);
    const partialHtml = await partialRes.text();
    assert.ok(partialHtml.includes('Fasting Blood Sugar'), 'Completed FBS must be rendered');
    assert.ok(partialHtml.includes('Blood Urea'), 'Completed Urea must be rendered');
    assert.ok(!partialHtml.includes('Alanine Aminotransferase'), 'Empty ALT test must never be printed');

    // 2c. Selective ?testIds=t-fbs must print ONLY FBS and omit Urea
    const selectiveRes = await getPrintRoute(
      new Request('http://127.0.0.1:8080/api/samples/smp-unit-partial/print?force=true&testIds=t-fbs'),
      { params: { id: 'smp-unit-partial' } }
    );
    const selectiveHtml = await selectiveRes.text();
    assert.ok(selectiveHtml.includes('Fasting Blood Sugar'), 'Selected FBS must appear');
    assert.ok(!selectiveHtml.includes('Blood Urea'), 'Unchecked Urea must be omitted');

    // 2d. Selecting only HOMA-IR must still preserve its auto-calculated value (110 * 15 / 405 = 4.07)
    const homaOnlyRes = await getPrintRoute(
      new Request('http://127.0.0.1:8080/api/samples/smp-unit-homa/print?force=true&testIds=t-homa-ir'),
      { params: { id: 'smp-unit-homa' } }
    );
    assert.equal(homaOnlyRes.headers.get('X-Report-Blocked'), null);
    const homaHtml = await homaOnlyRes.text();
    assert.ok(homaHtml.includes('4.07'), 'Auto-calculated HOMA-IR value 4.07 must be printed even when FBS/Insulin are unchecked');
    assert.ok(!homaHtml.includes('Insulin (Fasting)'), 'Unchecked Insulin must not be printed');
  } finally {
    g.__labStore = prevStore;
  }

  // 3. UI & Structural Safeguards verification
  const patientCardSrc = fs.readFileSync(
    path.join(process.cwd(), 'apps/web/src/widgets/unified-workspace/ui/PatientCardPanel.tsx'),
    'utf8'
  );
  assert.ok(!patientCardSrc.includes('أنابيب السحب المطلوبة'), 'Tubes section must be removed from PatientCardPanel');

  const actionBarSrc = fs.readFileSync(
    path.join(process.cwd(), 'apps/web/src/widgets/unified-workspace/ui/UnifiedActionBar.tsx'),
    'utf8'
  );
  assert.ok(actionBarSrc.includes('handleBarcode'), 'UnifiedActionBar must provide Tube Barcode print handler (F6)');
  assert.ok(actionBarSrc.includes('BarcodePrintModal'), 'UnifiedActionBar must mount BarcodePrintModal');
  assert.ok(actionBarSrc.includes('handleDownloadPdf'), 'UnifiedActionBar must provide PDF download');

  const patientsPageSrc = fs.readFileSync(
    path.join(process.cwd(), 'apps/web/src/app/patients/page.tsx'),
    'utf8'
  );
  assert.ok(!patientsPageSrc.includes('ملصق الباركود (F2)'), 'Barcode button must be removed from PatientsPage');
  assert.ok(patientsPageSrc.includes('isTestSelectedForPrint'), 'PatientsPage must provide print selection checkboxes');
  assert.ok(patientsPageSrc.includes('handleDownloadPdf'), 'PatientsPage must provide PDF download');

  console.log('✅ session8WorkflowImprovements.test.ts: All assertions passed.');
}

run().catch((err) => {
  console.error('❌ session8WorkflowImprovements.test.ts failed:', err);
  process.exit(1);
});
