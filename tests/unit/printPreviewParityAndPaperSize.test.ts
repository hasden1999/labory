import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const rootDir = path.resolve(__dirname, '..', '..');
const ownsTempDir = !process.env.DATABASE_URL;
const tempDir = ownsTempDir
  ? fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-parity-paper-'))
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
  console.log('🧪 Running Preview/Print Parity, Footer Safety & Paper Size Regression Tests...');

  const { initDbWAL } = await import('../../apps/web/src/lib/prisma');
  await initDbWAL();
  const { updateSettingsSql, getSettingsSql } = await import('../../apps/web/src/lib/repos');
  const { POST: postPreviewRoute } = await import('../../apps/web/src/app/api/templates/preview/route');
  const { GET: getBlankRoute } = await import('../../apps/web/src/app/api/templates/blank/print/route');
  const { renderPrintHeader } = await import('../../apps/web/src/app/api/samples/[id]/print/PrintHeader');
  const { computeGeneralPageMaxWeight } = await import('../../apps/web/src/app/api/samples/[id]/print/PrintBody');
  const { resolveSafeReportPaperSize } = await import('../../apps/web/src/lib/printHelper');

  // 1. Empty fields must NOT inject fake placeholder text in Preview or Blank Print
  const origSettings = await getSettingsSql();
  try {
    await updateSettingsSql({
      labName: 'مختبر الدقة الحقيقي',
      labSubtitle: '',
      address: '',
      phone: '',
      reportFooter: '',
      showLabName: true,
      showContactInfo: true,
      showFooter: true,
      headerMode: 'DIGITAL',
      headerStyle: 'prism_wave',
      reportTemplate: 'PRISM_WAVE',
    } as any);

    const previewRes = await postPreviewRoute(
      new Request('http://127.0.0.1:8080/api/templates/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          simulationMode: 'normal',
          settings: {
            labName: 'مختبر الدقة الحقيقي',
            labSubtitle: '',
            address: '',
            phone: '',
            reportFooter: '',
            showLabName: true,
            showContactInfo: true,
            showFooter: true,
            headerMode: 'DIGITAL',
            headerStyle: 'prism_wave',
            reportTemplate: 'PRISM_WAVE',
          },
        }),
      }) as any
    );
    assert.strictEqual(previewRes.status, 200);
    const previewHtml = (await previewRes.json()).html as string;
    assert.ok(previewHtml.includes('مختبر الدقة الحقيقي'), 'Preview must keep real labName');
    assert.ok(!previewHtml.includes('بغداد - شارع الكندي'), 'Preview must NOT fabricate fake address when empty');
    assert.ok(!previewHtml.includes('07700000000'), 'Preview must NOT fabricate fake phone when empty');
    assert.ok(!previewHtml.includes('مختبر الشفاء التخصصي'), 'Preview must NOT fabricate fake labName');
    assert.ok(
      !previewHtml.includes('This report has been electronically verified'),
      'Preview must NOT fabricate fake English footer when reportFooter is empty'
    );

    const blankRes = await getBlankRoute(
      new Request('http://127.0.0.1:8080/api/templates/blank/print?mode=sample&embed=1') as any
    );
    assert.strictEqual(blankRes.status, 200);
    const blankHtml = await blankRes.text();
    assert.ok(!blankHtml.includes('شارع الأطباء - مقابل المجمع الطبي'), 'Blank print must NOT fabricate fake address');
    assert.ok(!blankHtml.includes('07701234567'), 'Blank print must NOT fabricate fake phone');
    assert.ok(!blankHtml.includes('مختبر الرضا للتحليلات الطبية'), 'Blank print must NOT fabricate fake labName');
    assert.ok(blankHtml.includes('min-height: 295mm !important'), 'Blank print @media print must keep 2mm A4 safety margin');
    assert.ok(blankHtml.includes('break-inside: avoid !important'), 'Blank print @media print must protect footer from splitting');
    console.log('  ✅ 1. Preview & Blank Print no longer inject misleading fake address/phone/footer placeholders');
  } finally {
    if (origSettings) {
      await updateSettingsSql(origSettings);
    }
  }

  // 2. Legacy 27 templates honor explicit footer-only placement while staying 100% unchanged when unset
  {
    const baseHeaderArgs = {
      safeLabName: 'مختبر النخبة',
      safeLabSubtitle: 'تحليلات سريرية',
      safeAddress: 'بغداد - المنصور',
      safePhone: '07711223344',
      safeDocName: 'د. حيدر الموسوي',
      safeDocTitle: 'اختصاصي تحليلات',
      supervisors: [{ name: 'د. حيدر الموسوي', title: 'اختصاصي تحليلات' }],
      safeLicense: '',
      isPreprinted: false,
      showLabName: true,
      showLabSubtitle: true,
      showContactInfo: true,
      showDoctorInfo: true,
      qrEnabled: false,
      showBarcode: false,
      template: 'PRISM_WAVE',
      headerStyle: 'prism_wave',
      primaryCol: '#0284c7',
      paperSize: 'A4' as const,
    };

    const legacyUnset = renderPrintHeader({
      ...baseHeaderArgs,
      settings: { headerStyle: 'prism_wave', reportTemplate: 'PRISM_WAVE' },
    });
    assert.ok(legacyUnset.includes('بغداد - المنصور'), 'Legacy lab without contactPlacement must keep address in header');
    assert.ok(legacyUnset.includes('د. حيدر الموسوي'), 'Legacy lab without ownerPlacement must keep supervisor in header');

    const footerOnly = renderPrintHeader({
      ...baseHeaderArgs,
      settings: {
        headerStyle: 'prism_wave',
        reportTemplate: 'PRISM_WAVE',
        contactPlacement: 'footer',
        ownerPlacement: 'footer',
      },
    });
    assert.ok(!footerOnly.includes('بغداد - المنصور'), 'Explicit contactPlacement=footer must hide address from legacy header');
    assert.ok(!footerOnly.includes('د. حيدر الموسوي'), 'Explicit ownerPlacement=footer must hide supervisor from legacy header');

    const emptyContacts = renderPrintHeader({
      ...baseHeaderArgs,
      safeAddress: '',
      safePhone: '',
      settings: { headerStyle: 'prism_wave', reportTemplate: 'PRISM_WAVE' },
    });
    assert.ok(!emptyContacts.includes('&nbsp;•&nbsp;'), 'Empty address & phone must not leave dangling bullet separator');
    console.log('  ✅ 2. Legacy 27 templates preserve existing labs 100% and honor explicit footer-only placement');
  }

  // 3. resolveSafeReportPaperSize ALWAYS returns concrete A4/A5 (never undefined -> prevents Windows US Letter clipping)
  {
    assert.strictEqual(
      resolveSafeReportPaperSize(new URL('http://127.0.0.1:8080/api/samples/s1/print?archiveYear=2025')),
      'A4',
      'Report URL without paperSize must default cleanly to A4 (never undefined)'
    );
    assert.strictEqual(
      resolveSafeReportPaperSize(new URL('http://127.0.0.1:8080/api/samples/s1/print?paperSize=A5')),
      'A5',
      'URL paperSize=A5 must be preserved'
    );
    assert.strictEqual(
      resolveSafeReportPaperSize(new URL('http://127.0.0.1:8080/api/samples/s1/print?paperSize=A4'), 'A5'),
      'A5',
      'Explicit paperSize must override URL parameter'
    );
    assert.strictEqual(
      resolveSafeReportPaperSize(new URL('http://127.0.0.1:8080/api/samples/s1/receipt')),
      'A5',
      'Receipt URL without paperSize must default to A5'
    );
    console.log('  ✅ 3. resolveSafeReportPaperSize guarantees concrete A4/A5 and eliminates silent US Letter fallback');
  }

  // 4. computeGeneralPageMaxWeight keeps Chromium-calibrated budgets, reserves modern footer & tall headers, and avoids preprinted double-counting
  {
    const baseA4 = computeGeneralPageMaxWeight({
      isA5: false,
      customCellPadding: '7px 10px',
      tableRowSpacing: 'COMFORTABLE',
      testNameFontSize: 12,
      resultValueFontSize: 12,
      refRangeFontSize: 11,
    });
    assert.strictEqual(baseA4, 19.46, 'Chromium-calibrated COMFORTABLE+MEDIUM A4 budget must be strictly 19.46');

    const withModernFooter = computeGeneralPageMaxWeight({
      isA5: false,
      customCellPadding: '7px 10px',
      tableRowSpacing: 'COMFORTABLE',
      testNameFontSize: 12,
      resultValueFontSize: 12,
      refRangeFontSize: 11,
      hasModernFooterOwner: true,
      hasModernFooterContact: true,
    });
    assert.strictEqual(withModernFooter, 17, 'Modern owner+contact footer must reserve 78px (~2.46 rows) on COMFORTABLE A4');

    const baseA5 = computeGeneralPageMaxWeight({
      isA5: true,
      customCellPadding: '7px 10px',
      tableRowSpacing: 'COMFORTABLE',
      testNameFontSize: 12,
      resultValueFontSize: 12,
      refRangeFontSize: 11,
    });
    const withTallHeaderAndFooter = computeGeneralPageMaxWeight({
      isA5: true,
      customCellPadding: '7px 10px',
      tableRowSpacing: 'COMFORTABLE',
      testNameFontSize: 12,
      resultValueFontSize: 12,
      refRangeFontSize: 11,
      hasModernFooterOwner: true,
      hasModernFooterContact: true,
      headerPaddingY: 26,
      supervisorsInHeaderCount: 3,
      logoWidthMm: 36,
    });
    assert.strictEqual(withTallHeaderAndFooter, 7.36, `Tall header+footer on A5 must match Chromium budget 7.36 (got ${withTallHeaderAndFooter})`);
    assert.ok(withTallHeaderAndFooter < baseA5 && withTallHeaderAndFooter >= 4, `Tall header+footer on A5 must tighten budget safely (got ${withTallHeaderAndFooter})`);

    const preprintedNoCodes = computeGeneralPageMaxWeight({
      isA5: false,
      customCellPadding: '11px 14px',
      tableRowSpacing: 'RELAXED',
      testNameFontSize: 13.5,
      resultValueFontSize: 13.5,
      refRangeFontSize: 12,
      topMarginMm: 35,
      bottomMarginMm: 25,
      isPreprinted: true,
    });
    const preprintedWithTallDigitalParams = computeGeneralPageMaxWeight({
      isA5: false,
      customCellPadding: '11px 14px',
      tableRowSpacing: 'RELAXED',
      testNameFontSize: 13.5,
      resultValueFontSize: 13.5,
      refRangeFontSize: 12,
      topMarginMm: 35,
      bottomMarginMm: 25,
      isPreprinted: true,
      headerPaddingY: 26,
      supervisorsInHeaderCount: 3,
      logoWidthMm: 36,
    });
    assert.strictEqual(preprintedNoCodes, 15.07, 'Preprinted 35/25 RELAXED+LARGE budget must be 15.07');
    assert.strictEqual(preprintedWithTallDigitalParams, preprintedNoCodes, 'Preprinted mode must ignore digital header penalties');
    console.log('  ✅ 4. computeGeneralPageMaxWeight enforces Chromium-calibrated budgets for digital, modern footer, tall headers & preprinted');
  }

  // 5. Static verification of UI safeguards (explicit draft commit isolation, safe printer margin notice, interactive dialog button)
  {
    const designerSrc = fs.readFileSync(
      path.join(rootDir, 'apps/web/src/components/workspace/PaperDesignerV2.tsx'),
      'utf8'
    );
    assert.ok(!designerSrc.includes('flushPendingAutoSave'), 'PaperDesignerV2 must NOT auto-flush unsaved draft edits on unmount/pagehide');
    assert.ok(designerSrc.includes('computeDesignerSettingsDiff'), 'PaperDesignerV2 must commit only modified fields via computeDesignerSettingsDiff');

    const step3Src = fs.readFileSync(
      path.join(rootDir, 'apps/web/src/components/workspace/designer/Step3PaperTable.tsx'),
      'utf8'
    );
    assert.ok(step3Src.includes('تنبيه هامش الطابعة الورقية'), 'Step3PaperTable must warn gently when margins are below physical printer bounds');
    assert.ok(step3Src.includes('ضبط هوامش آمنة تلقائياً'), 'Step3PaperTable must provide one-click safe margin button without auto-mutating existing labs');

    const modalSrc = fs.readFileSync(
      path.join(rootDir, 'apps/web/src/components/common/PrintPreviewModal.tsx'),
      'utf8'
    );
    assert.ok(modalSrc.includes('handleInteractivePrint'), 'PrintPreviewModal must expose interactive printer dialog option for driver A5/tray control');

    const printRouteSrc = fs.readFileSync(
      path.join(rootDir, 'apps/web/src/app/api/samples/[id]/print/route.ts'),
      'utf8'
    );
    assert.ok(printRouteSrc.includes("min-height: ${isA5 ? '207mm' : '295mm'} !important;"), 'Print route @media print must provide safe page height buffer');
    assert.ok(printRouteSrc.includes('break-inside: avoid !important;'), 'Print route @media print must prevent footer splits');
    console.log('  ✅ 5. UI auto-save flush, non-invasive printer margin warning, and interactive print dialog verified');
  }

  console.log('\n🎉 All Preview/Print Parity, Footer Safety & Paper Size Regression Tests PASSED!');
}

run().catch((err) => {
  console.error('❌ printPreviewParityAndPaperSize.test.ts failed:', err);
  process.exit(1);
});
