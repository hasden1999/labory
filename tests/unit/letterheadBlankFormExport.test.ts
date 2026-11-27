import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { POST as postPreviewRoute, GET as getPreviewRoute } from '../../apps/web/src/app/api/templates/preview/route';
import { GET as getBlankRoute } from '../../apps/web/src/app/api/templates/blank/print/route';
import { closeSharedBrowser } from '../../apps/web/src/lib/puppeteerLauncher';

async function run() {
  console.log('🧪 Running Letterhead Blank Form & PDF Export Verification Suite...');

  // 1. Preview POST with simulationMode = 'letterhead'
  console.log('▶ 1. Verifying POST /api/templates/preview (simulationMode: letterhead)...');
  const previewRes = await postPreviewRoute(
    new Request('http://127.0.0.1:8080/api/templates/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        simulationMode: 'letterhead',
        settings: {
          labName: 'مختبر بابل التخصصي',
          paperSize: 'A4',
          showPatientBox: true,
          showFooter: false,
          showLabName: true,
        },
      }),
    }) as any
  );
  assert.strictEqual(previewRes.status, 200, `Preview letterhead failed with status ${previewRes.status}`);
  const previewJson = await previewRes.json();
  assert.strictEqual(previewJson.pageCount, 1, 'Letterhead preview must be a single page');
  const previewHtml: string = previewJson.html;
  assert.ok(previewHtml.includes('مختبر بابل التخصصي'), 'Letterhead preview must keep the lab header name');
  assert.ok(previewHtml.includes('blank-letterhead-canvas'), 'Letterhead preview must render pure letterhead canvas');
  assert.ok(!previewHtml.includes('<table class="blank-table"'), 'Letterhead preview must NOT render blank table');
  assert.ok(!previewHtml.includes('INVESTIGATION'), 'Letterhead preview must NOT render INVESTIGATION column bar');
  assert.ok(!previewHtml.includes('REFERENCE RANGE'), 'Letterhead preview must NOT render REFERENCE RANGE column bar');
  assert.ok(!previewHtml.includes('Patient Name'), 'Letterhead preview must omit patient demographics box even when showPatientBox=true');

  // Verify GET /api/templates/preview?simulationMode=letterhead
  const getPreviewRes = await getPreviewRoute(
    new Request('http://127.0.0.1:8080/api/templates/preview?simulationMode=letterhead') as any
  );
  assert.strictEqual(getPreviewRes.status, 200);
  const getPreviewHtml = await getPreviewRes.text();
  assert.ok(getPreviewHtml.includes('blank-letterhead-canvas'), 'GET preview letterhead must render pure canvas');
  assert.ok(!getPreviewHtml.includes('INVESTIGATION'), 'GET preview letterhead must omit table header');

  // 2. Blank print HTML route: mode=letterhead vs existing modes
  console.log('▶ 2. Verifying GET /api/templates/blank/print?mode=letterhead & backward compatibility...');
  const letterheadRes = await getBlankRoute(
    new Request('http://127.0.0.1:8080/api/templates/blank/print?mode=letterhead&paperSize=A4&embed=1') as any
  );
  assert.strictEqual(letterheadRes.status, 200);
  const letterheadHtml = await letterheadRes.text();
  assert.ok(letterheadHtml.includes('blank-letterhead-canvas'), 'Blank print letterhead must include letterhead canvas');
  assert.ok(!letterheadHtml.includes('<table class="blank-table"'), 'Blank print letterhead must NOT include table');
  assert.ok(!letterheadHtml.includes('INVESTIGATION'), 'Blank print letterhead must NOT include INVESTIGATION header');
  assert.ok(!letterheadHtml.includes('Patient Name'), 'Blank print letterhead must NOT include patient demographics box');

  // Ensure existing unlined mode still preserves the table header (zero regression)
  const unlinedRes = await getBlankRoute(
    new Request('http://127.0.0.1:8080/api/templates/blank/print?mode=blank&unlined=1&paperSize=A4&embed=1') as any
  );
  assert.strictEqual(unlinedRes.status, 200);
  const unlinedHtml = await unlinedRes.text();
  assert.ok(unlinedHtml.includes('<table class="blank-table"'), 'Existing unlined mode must remain intact');

  // 3. PDF Export for letterhead mode (A4 & A5)
  console.log('▶ 3. Verifying PDF export (?mode=letterhead&format=pdf&download=1) for A4 and A5...');
  const pdfA4Res = await getBlankRoute(
    new Request('http://127.0.0.1:8080/api/templates/blank/print?mode=letterhead&paperSize=A4&format=pdf&download=1') as any
  );
  assert.strictEqual(pdfA4Res.status, 200, `A4 PDF export failed with status ${pdfA4Res.status}`);
  assert.strictEqual(pdfA4Res.headers.get('content-type'), 'application/pdf');
  const cdA4 = pdfA4Res.headers.get('content-disposition') || '';
  assert.ok(cdA4.includes('attachment') && cdA4.includes('.pdf'), `Unexpected Content-Disposition: ${cdA4}`);
  const pdfA4Buf = Buffer.from(await pdfA4Res.arrayBuffer());
  assert.ok(pdfA4Buf.length > 1000, `PDF buffer too small (${pdfA4Buf.length} bytes)`);
  assert.strictEqual(pdfA4Buf.subarray(0, 5).toString('ascii'), '%PDF-', 'Output must be a valid PDF binary');

  const pdfA5Res = await getBlankRoute(
    new Request('http://127.0.0.1:8080/api/templates/blank/print?mode=letterhead&paperSize=A5&format=pdf') as any
  );
  assert.strictEqual(pdfA5Res.status, 200, `A5 PDF export failed with status ${pdfA5Res.status}`);
  assert.strictEqual(pdfA5Res.headers.get('content-type'), 'application/pdf');
  const pdfA5Buf = Buffer.from(await pdfA5Res.arrayBuffer());
  assert.strictEqual(pdfA5Buf.subarray(0, 5).toString('ascii'), '%PDF-', 'A5 output must be a valid PDF binary');

  // 4. Static UI checks in PaperDesignerV2 and PrintPreviewModal
  console.log('▶ 4. Verifying UI wiring in PaperDesignerV2.tsx & PrintPreviewModal.tsx...');
  const designerSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'apps/web/src/components/workspace/PaperDesignerV2.tsx'),
    'utf8'
  );
  assert.ok(designerSrc.includes("id: 'letterhead'"), 'PaperDesignerV2 must expose letterhead pill');
  assert.ok(designerSrc.includes('mode=letterhead'), 'PaperDesignerV2 must pass mode=letterhead to print & export');
  assert.ok(designerSrc.includes('exportBlankFormPdf'), 'PaperDesignerV2 must include exportBlankFormPdf handler');

  const modalSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'apps/web/src/components/common/PrintPreviewModal.tsx'),
    'utf8'
  );
  assert.ok(modalSrc.includes('isLetterheadPreview'), 'PrintPreviewModal must detect letterhead preview');
  assert.ok(modalSrc.includes('parsedReportPdfMeta || isBlankPreview'), 'PrintPreviewModal must enable PDF export for blank/letterhead forms');

  console.log('✅ All Letterhead Blank Form & PDF Export tests passed!');
}

run()
  .catch((err) => {
    console.error('❌ Letterhead Blank Form test failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeSharedBrowser().catch(() => {});
  });
