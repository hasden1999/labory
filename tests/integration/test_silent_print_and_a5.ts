import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-print-test-'));
process.env.LABRYO_DATA_DIR = tempDir;

async function run() {
  console.log('🧪 Running Silent Print & A5 Paper Parity Integration Suite...');

  // 1. Verify Electron Desktop Main & Preload silent print wiring
  const mainSrc = fs.readFileSync('apps/desktop/main.js', 'utf8');
  const preloadSrc = fs.readFileSync('apps/desktop/preload.js', 'utf8');

  assert.ok(preloadSrc.includes("getPrinters: () => ipcRenderer.invoke('get-printers')"), 'Preload must expose getPrinters');
  assert.ok(mainSrc.includes("ipcMain.handle('get-printers'"), 'Main process must handle get-printers');
  assert.ok(mainSrc.includes('async function executeSilentPrint'), 'Main process must define executeSilentPrint');
  assert.ok(mainSrc.includes("margins: { marginType: 'none' }"), 'Silent print must disable extra OS margins');
  assert.ok(mainSrc.includes('electronPrintOpts.pageSize = resolvedPageSize'), 'Silent print must forward resolved pageSize (A4/A5)');
  assert.ok(!mainSrc.includes('{ silent: false, printBackground: true }'), 'Window-open print handler must not force silent: false');

  // 2. Verify PrintPreviewModal & printHelper behavior
  const { printUrlDirectly } = await import('../../apps/web/src/lib/printHelper');
  let capturedCall: { url: string; printOptions: any } | null = null;
  (globalThis as any).window = {
    location: { origin: 'http://127.0.0.1:8080' },
    electronDesktop: {
      printDocument: async (url: string, printOptions: any) => {
        capturedCall = { url, printOptions };
        return { success: true };
      },
    },
  };
  (globalThis as any).document = {};

  const printRes = await printUrlDirectly('/api/samples/1001/print?force=true&paperSize=A5&embed=1&autoprint=true', {
    deviceName: 'Canon_LBP6000',
  });
  assert.strictEqual(printRes.success, true, 'printUrlDirectly must succeed via electronDesktop');
  assert.strictEqual(printRes.mode, 'electron-silent', 'printUrlDirectly must use electron-silent mode inside Electron');
  assert.ok(capturedCall, 'electronDesktop.printDocument must be invoked');
  assert.strictEqual((capturedCall as any).printOptions.silent, true, 'Electron printDocument must be called with silent: true');
  assert.strictEqual((capturedCall as any).printOptions.paperSize, 'A5', 'Electron printDocument must extract paperSize A5');
  assert.strictEqual((capturedCall as any).printOptions.deviceName, 'Canon_LBP6000', 'Electron printDocument must forward selected deviceName');
  assert.ok(!(capturedCall as any).url.includes('autoprint='), 'autoprint query param must be stripped');
  assert.ok(!(capturedCall as any).url.includes('embed='), 'embed query param must be stripped');

  // 3. Verify Settings -> Print route A5 parity & embed=1 hiding duplicate buttons
  const { getStore, updateSettings } = await import('../../apps/web/src/lib/serverStore');
  const { GET: getPrintRoute } = await import('../../apps/web/src/app/api/samples/[id]/print/route');
  const { GET: getReceiptRoute } = await import('../../apps/web/src/app/api/samples/[id]/receipt/route');
  const { GET: getBlankRoute } = await import('../../apps/web/src/app/api/templates/blank/print/route');

  const store = getStore();
  updateSettings({ paperSize: 'A5', labName: 'مختبر الاختبار الطبي التخصصي', labNameFontSize: 26 });

  const testSampleId = 'test-a5-sample-1';
  store.samples.push({
    id: testSampleId,
    sampleNumber: 9001,
    patientId: 'pat-a5-1',
    patient: { id: 'pat-a5-1', name: 'Test A5 Patient', age: 30, gender: 'MALE', phone: '' },
    doctor: { id: 'doc-1', name: 'Dr. Tester' },
    status: 'COMPLETED',
    createdAt: new Date().toISOString(),
    priceTotal: 15000,
    discount: 0,
    paidAmount: 15000,
    remainingAmount: 0,
    tests: [
      {
        id: 'st-a5-glu',
        testId: 't-glu',
        test: { id: 't-glu', name: 'Fasting Blood Sugar', code: 'FBS', unit: 'mg/dL', refRangeLow: 70, refRangeHigh: 100, refRangeText: '70 - 100' },
        resultValue: '92',
      },
      {
        id: 'st-a5-cbc',
        testId: 't-cbc',
        test: { id: 't-cbc', name: 'Complete Blood Count (CBC)', code: 'CBC', category: 'Hematology' },
        resultValue: '[CBC - COMPLETE BLOOD COUNT]\nERYTHROID: RBC: 4.8 | HGB: 14.5 | HCT: 43.0 | MCV: 89.5 | MCH: 30.2 | MCHC: 33.7 | RDW: 12.8\nPLATELETS: PLT: 245 | MPV: 9.2\nLEUKOCYTES: WBC: 7.2\nDIFFERENTIAL: Neut: 60 | Lymph: 32 | Mono: 5 | Eos: 2 | Baso: 1',
      },
    ],
  } as any);

  // Without ?paperSize query param -> must inherit A5 from settings!
  const printRespA5 = await getPrintRoute(
    new Request(`http://127.0.0.1:8080/api/samples/${testSampleId}/print?force=true&embed=1`),
    { params: { id: testSampleId } }
  );
  assert.strictEqual(printRespA5.status, 200);
  const printHtmlA5 = await printRespA5.text();
  assert.ok(printHtmlA5.includes('size: A5 portrait'), 'Print CSS must apply A5 portrait from settings');
  assert.ok(printHtmlA5.includes('report-card paper-a5'), 'Report card must include paper-a5 class');
  assert.ok(printHtmlA5.includes('cbc-a5-sheet'), 'CBC card must include cbc-a5-sheet class on A5');
  assert.ok(!printHtmlA5.includes('<div class="print-btn-bar">'), 'embed=1 must hide inner Print Report button bar');
  assert.ok(!printHtmlA5.includes('font-size: 26px;'), 'A5 header must scale down oversized labNameFontSize (26px)');

  // Receipt embed=1 & paperSize=A5
  const receiptResp = await getReceiptRoute(
    new Request(`http://127.0.0.1:8080/api/samples/${testSampleId}/receipt?force=true&embed=1`),
    { params: { id: testSampleId } }
  );
  assert.strictEqual(receiptResp.status, 200);
  const receiptHtml = await receiptResp.text();
  assert.ok(receiptHtml.includes('size: A5 portrait'), 'Receipt must inherit A5 portrait from settings');
  assert.ok(!receiptHtml.includes('<div class="print-actions-bar">'), 'embed=1 must hide inner receipt action bar');

  // Blank form embed=1 & paperSize=A5
  const blankResp = await getBlankRoute(
    new Request(`http://127.0.0.1:8080/api/templates/blank/print?mode=blank&embed=1`) as any
  );
  assert.strictEqual(blankResp.status, 200);
  const blankHtml = await blankResp.text();
  assert.ok(blankHtml.includes('size: A5 portrait'), 'Blank form must inherit A5 portrait from settings');
  assert.ok(blankHtml.includes('paper-a5'), 'Blank form must apply paper-a5 class');
  assert.ok(!blankHtml.includes('<div class="action-bar no-print">'), 'embed=1 must hide inner blank form action bar');

  // 4. Verify UI pages no longer call window.open for report printing or expose duplicate inline preview modal
  const uiFiles = [
    'apps/web/src/widgets/unified-workspace/ui/UnifiedActionBar.tsx',
    'apps/web/src/app/patients/page.tsx',
    'apps/web/src/app/financials/page.tsx',
    'apps/web/src/components/workspace/TechnicianCommandCenter.tsx',
    'apps/web/src/components/workspace/PaperDesignerV2.tsx',
  ];
  for (const f of uiFiles) {
    const src = fs.readFileSync(f, 'utf8');
    assert.ok(src.includes('PrintPreviewModal'), `${f} must use shared PrintPreviewModal`);
    assert.ok(!src.includes('window.open('), `${f} must not bypass PrintPreviewModal via window.open`);
  }

  console.log('✅ All Silent Print & A5 Paper Parity checks passed!');
  fs.rmSync(tempDir, { recursive: true, force: true });
  process.exit(0);
}

run().catch((err) => {
  console.error('❌ Silent Print & A5 test failed:', err);
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
  process.exit(1);
});
