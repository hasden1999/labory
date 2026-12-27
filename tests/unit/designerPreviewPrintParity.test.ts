import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const rootDir = path.resolve(__dirname, '..', '..');
const ownsTempDir = !process.env.DATABASE_URL;
const tempDir = ownsTempDir
  ? fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-designer-parity-'))
  : (process.env.LABRYO_DATA_DIR || os.tmpdir());

if (ownsTempDir) {
  const prismaCli = require.resolve('prisma/build/index.js', { paths: [rootDir] });
  const schemaPath = path.join(rootDir, 'apps', 'web', 'prisma', 'schema.prisma');
  const tempDb = path.join(tempDir, 'isolated.db');
  const pushUrl = prepareSqliteFixture(tempDb);
  const pushRes = spawnSync(
    process.execPath,
    [prismaCli, 'db', 'push', '--schema', schemaPath, '--skip-generate', '--accept-data-loss'],
    {
      cwd: rootDir,
      env: { ...process.env, DATABASE_URL: pushUrl },
      encoding: 'utf8',
      windowsHide: true,
    }
  );
  if (pushRes.status !== 0) {
    throw new Error(`Failed to bootstrap temp SQLite DB: ${pushRes.stdout || ''}\n${pushRes.stderr || ''}`);
  }
  process.env.LABRYO_DATA_DIR = tempDir;
  process.env.DATABASE_URL = `${pushUrl}?connection_limit=1&busy_timeout=5000`;
}

async function run() {
  console.log('🧪 Running Designer Preview/Print Millimeter Parity, Offline Fonts & Legacy Safety Tests...');

  const {
    REPORT_FONT_OPTIONS,
    getBundledFontFileNames,
    ARCHITECTURAL_HEADER_OPTIONS,
    REPORT_HEADER_OPTIONS,
    VECTOR_EMBLEM_CATALOG,
  } = await import('../../packages/domain/src/index');

  const { initDbWAL } = await import('../../apps/web/src/lib/prisma');
  await initDbWAL();
  const { updateSettingsSql } = await import('../../apps/web/src/lib/repos');
  const { POST: postPreviewRoute } = await import('../../apps/web/src/app/api/templates/preview/route');
  const { GET: getBlankRoute } = await import('../../apps/web/src/app/api/templates/blank/print/route');

  // 1. Verify 14 offline fonts + physical .woff2 files with valid wOF2 headers
  assert.strictEqual(REPORT_FONT_OPTIONS.length, 14, 'Must provide 14 report fonts');
  const fontsDir = path.join(rootDir, 'apps', 'web', 'public', 'fonts');
  let verifiedWoff2Count = 0;
  for (const font of REPORT_FONT_OPTIONS) {
    const files = getBundledFontFileNames(font.id);
    if (font.isSystem) {
      assert.strictEqual(files.length, 0);
      continue;
    }
    assert.strictEqual(files.length, 4, `${font.id} must have 4 woff2 subset/weight files`);
    for (const fileName of files) {
      const fullPath = path.join(fontsDir, fileName);
      assert.ok(fs.existsSync(fullPath), `Missing bundled offline font file: ${fileName}`);
      const buf = fs.readFileSync(fullPath);
      assert.strictEqual(buf.subarray(0, 4).toString('ascii'), 'wOF2', `Invalid WOFF2 magic in ${fileName}`);
      verifiedWoff2Count++;
    }
  }
  assert.strictEqual(verifiedWoff2Count, 52, 'Expected 52 verified WOFF2 files (13 families x 4)');

  // 2. Verify all 39 templates (12 architectural + 27 legacy) & 20 emblems exist
  assert.strictEqual(ARCHITECTURAL_HEADER_OPTIONS.length, 12, 'Must provide 12 architectural templates');
  assert.strictEqual(REPORT_HEADER_OPTIONS.length, 39, 'Must provide 39 total templates (12 new + 27 legacy)');
  assert.strictEqual(VECTOR_EMBLEM_CATALOG.length, 20, 'Must provide 20 adaptive vector emblems');

  // 2.5 Verify 100% Legacy Backward Compatibility on a clean pre-existing legacy lab BEFORE any new fields are saved
  const legacyRes = await postPreviewRoute(
    new Request('http://127.0.0.1:8080/api/templates/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        simulationMode: 'normal',
        settings: {
          labName: 'مختبر الأمل القديم',
          headerMode: 'DIGITAL',
          headerStyle: 'prism_wave',
          reportTemplate: 'PRISM_WAVE',
          showFooter: true,
          showFooterSignature: true,
          fontFamily: 'Almarai',
          headerFontFamily: '',
        },
      }),
    }) as any
  );
  assert.strictEqual(legacyRes.status, 200);
  const legacyHtml = (await legacyRes.json()).html as string;
  assert.ok(legacyHtml.includes('مختبر الأمل القديم'), 'Legacy template must keep labName');
  assert.ok(!legacyHtml.includes('<div class="report-edge-art-layer"'), 'Legacy 27 templates must NOT inject architectural edge art');
  assert.ok(legacyHtml.includes('Approved by Clinical Pathologist'), 'Legacy template must preserve exact legacy footer');
  assert.ok(legacyHtml.includes('font-size: 12px; line-height: 1.4; font-weight: 700; color: #0f172a;'), 'Legacy template footer must render high-contrast enlarged dark typography');

  // 3. Verify all 12 architectural templates render cleanly in preview with edge art, independent header font, bottom contact & owner card
  const architecturalSettings = {
    labName: 'مختبر سنا البرق',
    labNameEn: 'SANA ALBARQ LAB',
    labSubtitle: 'للتحليلات المرضية',
    labTagline: 'دقة .. ثقة .. سرعة',
    address: 'بغداد - الكرادة - شارع العرصات',
    phone: '0770 123 4567',
    whatsappNumber: '0780 987 6543',
    workingHours: 'يومياً 8:00 ص – 9:00 م',
    supervisors: [{ name: 'د. أحمد فاضل العزاوي', title: 'اختصاصي التحليلات المرضية' }],
    headerMode: 'DIGITAL',
    paperSize: 'A4',
    topMarginMm: 11,
    rightMarginMm: 14,
    bottomMarginMm: 13,
    leftMarginMm: 9,
    fontFamily: 'Readex Pro',
    headerFontFamily: 'Amiri',
    primaryColor: '#1d4b8f',
    secondaryColor: '#3b82f6',
    logoSource: 'library',
    emblemId: 'atomic_flask',
    headerMotif: 'dna',
    motifOpacity: 24,
    contactPlacement: 'footer',
    footerContactStyle: 'editorial_sweep',
    ownerPlacement: 'footer',
    ownerAlign: 'right',
    ownerCardStyle: 'editorial_clean',
    patientLayout: 'editorial_ribbon',
    tableHeadStyle: 'editorial_tint',
    showSignLine: true,
    showStamp: true,
    showLabName: true,
    showLabSubtitle: true,
    showContactInfo: true,
    showDoctorInfo: true,
    showEdgeArt: true,
  };

  for (const arch of ARCHITECTURAL_HEADER_OPTIONS) {
    const res = await postPreviewRoute(
      new Request('http://127.0.0.1:8080/api/templates/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          simulationMode: 'normal',
          settings: {
            ...architecturalSettings,
            headerStyle: arch.id,
            reportTemplate: arch.template,
          },
        }),
      }) as any
    );
    assert.strictEqual(res.status, 200, `Preview failed for ${arch.id}`);
    const data = await res.json();
    assert.ok(data.html.includes('مختبر سنا البرق'), `${arch.id} missing labName`);
    assert.ok(data.html.includes('report-edge-art-layer'), `${arch.id} missing full-bleed edge art layer`);
    assert.ok(data.html.includes('د. أحمد فاضل العزاوي'), `${arch.id} missing bottom owner block`);
    assert.ok(data.html.includes('بغداد - الكرادة - شارع العرصات'), `${arch.id} missing bottom contact bar`);
    assert.ok(data.html.includes('/fonts/readex-pro-arabic-400.woff2'), `${arch.id} missing body offline font`);
    assert.ok(data.html.includes('/fonts/amiri-arabic-700.woff2'), `${arch.id} missing independent header offline font`);
    assert.ok(data.html.includes('padding: 11mm 14mm 13mm 9mm !important'), `${arch.id} missing exact 4 independent mm margins`);
  }

  // 4. Verify Millimeter-Exact Parity between Preview and Blank Print after saving to SQLite
  await updateSettingsSql({
    ...architecturalSettings,
    headerStyle: 'sana_editorial_sweep',
    reportTemplate: 'SANA_EDITORIAL_SWEEP',
  } as any);

  const previewSanaRes = await postPreviewRoute(
    new Request('http://127.0.0.1:8080/api/templates/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ simulationMode: 'normal', settings: {} }),
    }) as any
  );
  const previewSanaHtml = (await previewSanaRes.json()).html as string;

  const blankSanaRes = await getBlankRoute(
    new Request('http://127.0.0.1:8080/api/templates/blank/print?mode=sample&embed=1') as any
  );
  assert.strictEqual(blankSanaRes.status, 200);
  const blankSanaHtml = await blankSanaRes.text();

  for (const token of [
    'size: A4 portrait',
    'width: 210mm',
    'min-height: 296mm',
    'padding: 11mm 14mm 13mm 9mm !important',
    '/fonts/readex-pro-arabic-400.woff2',
    '/fonts/amiri-arabic-700.woff2',
    'report-edge-art-layer',
    'د. أحمد فاضل العزاوي',
    'بغداد - الكرادة - شارع العرصات',
  ]) {
    assert.ok(previewSanaHtml.includes(token), `Preview HTML missing parity token: ${token}`);
    assert.ok(blankSanaHtml.includes(token), `Blank Print HTML missing parity token: ${token}`);
  }

  // 5. Verify XSS/CSS Injection Sanitization on new fields
  const xssRes = await postPreviewRoute(
    new Request('http://127.0.0.1:8080/api/templates/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        simulationMode: 'normal',
        settings: {
          ...architecturalSettings,
          headerStyle: 'sana_editorial_sweep',
          reportTemplate: 'SANA_EDITORIAL_SWEEP',
          primaryColor: 'red;</style><script>alert(1)</script>',
          labNameEn: '<script>alert(2)</script>',
          labTagline: '<img src=x onerror=alert(3)>',
        },
      }),
    }) as any
  );
  assert.strictEqual(xssRes.status, 200);
  const xssHtml = (await xssRes.json()).html as string;
  assert.ok(!xssHtml.includes('<script>alert('), 'Must block raw script injection in new fields');
  assert.ok(!xssHtml.includes('<img src=x'), 'Must escape raw HTML img tags in tagline');
  assert.ok(xssHtml.includes('&lt;img src=x'), 'Escaped tagline text must be HTML-entity encoded');

  // 6. Verify compact patient meta box renders Age/Sex once beside Patient Name without repeating on line 2
  const { renderPatientMetaBox } = await import('../../apps/web/src/app/api/samples/[id]/print/PrintHeader');
  const compactBoxHtml = renderPatientMetaBox({
    showPatientBox: true,
    safePatientName: 'علي حسين جودة',
    safeDoctorName: 'الطبيب الاستشاري د بشار كمونه',
    clinicalAge: '55 Y',
    gender: 'MALE',
    sampleNumber: 121147,
    primaryCol: '#0284c7',
    createdAt: '2026-12-05T13:14:00.000Z',
    settings: { patientLayout: 'compact', showBarcode: true, barcodePosition: 'PATIENT_BOX' },
    paperSize: 'A4',
  });
  const ageSexMatches = compactBoxHtml.match(/55 Y \/ Male/g) || [];
  assert.strictEqual(ageSexMatches.length, 1, `Compact patient box must render Age/Sex once beside Patient Name, found ${ageSexMatches.length}`);
  assert.ok(compactBoxHtml.includes('علي حسين جودة</strong> (55 Y / Male)'), 'Compact patient box must keep Age/Sex next to Patient Name');
  assert.ok(!compactBoxHtml.includes('Age / Sex:'), 'Compact patient box must not repeat Age / Sex on the second line');

  console.log('✅ All Designer Preview/Print Millimeter Parity, 14 Offline Fonts & Legacy Safety Tests PASSED!');
}

run().catch((err) => {
  console.error('❌ designerPreviewPrintParity.test.ts failed:', err);
  process.exit(1);
});
