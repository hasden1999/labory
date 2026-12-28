/**
 * Unit & Integration Regression Suite for Thermal POS Receipt Printer (80mm / 58mm)
 * & Optional Cash Drawer Kick.
 *
 * Covers:
 *  1. `posReceiptConfig` defaults, clamping, query overrides, and SQLite round-trip persistence
 *     with zero impact on existing A4/A5 report, Social Security receipt, and Barcode settings.
 *  2. `renderPosThermalReceiptHtml` (80mm/58mm, DETAILED/TOTAL_ONLY, strictly NO lab logo,
 *     Code-128 barcode, signed QR via `computeSampleVerifyToken`, debt vs settled highlight,
 *     test-print calibration ruler, embed mode, and strict XSS escaping).
 *  3. API route handlers `GET /api/samples/[id]/pos-receipt` & `GET /api/pos-receipt/test-print`
 *     with `MULTI_USER` RBAC enforcement (401 / 403 / 200 / 404) & zero mutation of `printCount`.
 *  4. `apps/desktop/main.js` `resolvePrintPageSize`, `buildElectronPrintOptions` (thermal +
 *     strict non-regression for A4, A5, /receipt, /barcode), and `pos:open-cash-drawer` IPC origin guard.
 *  5. `apps/desktop/services/electronPdfRenderer.js` `printUrl` dynamic height clamping (45..2000mm)
 *     and guaranteed `(840, 1122)` window size restoration in `finally` even on failure.
 *  6. `apps/desktop/services/cashDrawerService.js` + `cashDrawerKick.ps1` security (live printer
 *     whitelist, pin normalization, 800ms cooldown, safe `execFile` args without shell).
 *  7. `apps/web/src/lib/printHelper.ts` (`extractSampleIdFromPrintPath`, `resolveConfiguredPosReceiptPrinter`,
 *     and `printUrlDirectly` never calling `/mark-printed` on `/pos-receipt`).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '..', '..');
const DESKTOP_DIR = path.join(ROOT, 'apps', 'desktop');

const ownsTempDir = !process.env.DATABASE_URL;
const tempDir = ownsTempDir
  ? fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-pos-receipt-test-'))
  : process.env.LABRYO_DATA_DIR || os.tmpdir();

if (ownsTempDir) {
  const prismaCli = require.resolve('prisma/build/index.js', { paths: [ROOT] });
  const schemaPath = path.join(ROOT, 'apps', 'web', 'prisma', 'schema.prisma');
  const tempDb = path.join(tempDir, 'isolated.db');
  const pushUrl = prepareSqliteFixture(tempDb);
  const pushRes = spawnSync(
    process.execPath,
    [prismaCli, 'db', 'push', '--schema', schemaPath, '--skip-generate', '--accept-data-loss'],
    {
      cwd: ROOT,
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

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie') || '';
  const match = setCookie.match(/labryo_session=([^;]+)/);
  assert.ok(match && match[1], `Expected labryo_session cookie, got: ${setCookie}`);
  return `labryo_session=${match[1]}`;
}

async function run() {
  console.log('==================================================================');
  console.log('🧾 Thermal POS Receipt Printer & Cash Drawer Verification Suite');
  console.log('==================================================================\n');

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const {
    DEFAULT_POS_RECEIPT_CONFIG,
    POS_RECEIPT_QUICK_PRESETS,
    getDefaultPrintableWidthMm,
    getDefaultSidePaddingMm,
    readPosReceiptConfig,
    sanitizePosReceiptSettingsInPlace,
    applyPosReceiptQueryOverrides,
  } = await import('../../apps/web/src/lib/posReceiptConfig');
  const { renderPosThermalReceiptHtml } = await import('../../apps/web/src/lib/posReceiptHtml');
  const { buildReportQrPayload, generateRealQrSvg } = await import('../../apps/web/src/lib/barcodeQr');
  const { computeSampleVerifyToken } = await import('../../apps/web/src/lib/verifyToken');
  const { getSettingsSql, updateSettingsSql } = await import(
    '../../apps/web/src/lib/repos/settingsLicenseRepo'
  );
  const {
    extractSampleIdFromPrintPath,
    resolveConfiguredPosReceiptPrinter,
    printUrlDirectly,
  } = await import('../../apps/web/src/lib/printHelper');
  const authSession = await import('../../apps/web/src/lib/authSession');
  const loginRoute = await import('../../apps/web/src/app/api/auth/login/route');
  const staffRoute = await import('../../apps/web/src/app/api/staff/route');
  const samplePosReceiptRoute = await import(
    '../../apps/web/src/app/api/samples/[id]/pos-receipt/route'
  );
  const testPrintRoute = await import('../../apps/web/src/app/api/pos-receipt/test-print/route');

  let passedSections = 0;

  try {
    await initDbWAL();
    authSession.resetLoginRateLimiter();

    // =========================================================================
    // 1. Config defaults, clamping, query overrides & SQLite persistence
    // =========================================================================
    console.log('▶ [1/7] Testing posReceiptConfig defaults, clamping, query overrides & SQLite round-trip...');
    {
      const defCfg = readPosReceiptConfig({});
      assert.deepEqual(defCfg, DEFAULT_POS_RECEIPT_CONFIG, 'Empty input must resolve to exact defaults');
      assert.equal(getDefaultPrintableWidthMm('80mm'), 72);
      assert.equal(getDefaultPrintableWidthMm('58mm'), 48);
      assert.equal(getDefaultSidePaddingMm('80mm'), 1.5);
      assert.equal(getDefaultSidePaddingMm('58mm'), 1);
      assert.equal(POS_RECEIPT_QUICK_PRESETS.length, 4, 'Must expose 4 quick presets');

      // Clamping on 58mm (including extended offset/margin/fontScale/density/codes)
      const clamped58Low = readPosReceiptConfig({
        posReceiptPaperWidth: '58mm',
        posReceiptPrintableWidthMm: 22,
        posReceiptOffsetXMm: -40,
        posReceiptTopMarginMm: -5,
        posReceiptSidePaddingMm: -2,
        posReceiptAlignment: 'invalid',
        posReceiptFontScale: 40,
        posReceiptDensity: 'compact',
        posReceiptBoldMode: true,
        posReceiptBarcodeSize: 'compact',
        posReceiptQrSize: 'small',
        posReceiptCopies: 0,
        posReceiptFeedExtraMm: -5,
        posReceiptSilentPrint: false,
        posReceiptPriceMode: 'total_only',
        posReceiptTitle: `  ${'T'.repeat(120)}\r\n`,
        posReceiptCashDrawerPin: 'PIN5',
        posReceiptHeaderNote: `  ${'A'.repeat(250)}\r\n`,
        posReceiptFooterText: `  ${'B'.repeat(400)}\r\n`,
      });
      assert.equal(clamped58Low.posReceiptPaperWidth, '58mm');
      assert.equal(clamped58Low.posReceiptPrintableWidthMm, 40, '58mm printable width min clamp = 40');
      assert.equal(clamped58Low.posReceiptOffsetXMm, -10, 'offsetXMm min clamp = -10');
      assert.equal(clamped58Low.posReceiptTopMarginMm, 0, 'topMarginMm min clamp = 0');
      assert.equal(clamped58Low.posReceiptSidePaddingMm, 0, 'sidePaddingMm min clamp = 0');
      assert.equal(clamped58Low.posReceiptAlignment, 'LEFT', 'Invalid alignment must fall back to LEFT');
      assert.equal(clamped58Low.posReceiptFontScale, 70, 'fontScale min clamp = 70');
      assert.equal(clamped58Low.posReceiptDensity, 'COMPACT');
      assert.equal(clamped58Low.posReceiptBoldMode, true);
      assert.equal(clamped58Low.posReceiptBarcodeSize, 'COMPACT');
      assert.equal(clamped58Low.posReceiptQrSize, 'SMALL');
      assert.equal(clamped58Low.posReceiptCopies, 1, 'copies min clamp = 1');
      assert.equal(clamped58Low.posReceiptFeedExtraMm, 0, 'feedExtraMm min clamp = 0');
      assert.equal(clamped58Low.posReceiptSilentPrint, false);
      assert.equal(clamped58Low.posReceiptPriceMode, 'TOTAL_ONLY');
      assert.equal(clamped58Low.posReceiptTitle.length, 80, 'receiptTitle max length = 80');
      assert.equal(clamped58Low.posReceiptCashDrawerPin, 'pin5');
      assert.equal(clamped58Low.posReceiptHeaderNote.length, 160, 'headerNote max length = 160');
      assert.equal(clamped58Low.posReceiptFooterText.length, 260, 'footerText max length = 260');

      // Clamping high on 58mm & 80mm
      const clamped58High = readPosReceiptConfig({
        posReceiptPaperWidth: 58,
        posReceiptPrintableWidthMm: 78,
        posReceiptOffsetXMm: 42,
        posReceiptTopMarginMm: 50,
        posReceiptSidePaddingMm: 20,
        posReceiptAlignment: 'center',
        posReceiptFontScale: 180,
        posReceiptDensity: 'RELAXED',
        posReceiptBarcodeSize: 'TALL',
        posReceiptQrSize: 'LARGE',
        posReceiptCopies: 9,
        posReceiptFeedExtraMm: 99,
        posReceiptCashDrawerPin: 'both',
        posReceiptFooterText: '',
      });
      assert.equal(clamped58High.posReceiptPrintableWidthMm, 56, '58mm printable width max clamp = 56');
      assert.equal(clamped58High.posReceiptOffsetXMm, 15, 'offsetXMm max clamp = 15');
      assert.equal(clamped58High.posReceiptTopMarginMm, 20, 'topMarginMm max clamp = 20');
      assert.equal(clamped58High.posReceiptSidePaddingMm, 8, 'sidePaddingMm max clamp = 8');
      assert.equal(clamped58High.posReceiptAlignment, 'CENTER');
      assert.equal(clamped58High.posReceiptFontScale, 140, 'fontScale max clamp = 140');
      assert.equal(clamped58High.posReceiptDensity, 'RELAXED');
      assert.equal(clamped58High.posReceiptBarcodeSize, 'TALL');
      assert.equal(clamped58High.posReceiptQrSize, 'LARGE');
      assert.equal(clamped58High.posReceiptCopies, 3, 'copies max clamp = 3');
      assert.equal(clamped58High.posReceiptFeedExtraMm, 30, 'feedExtraMm max clamp = 30');
      assert.equal(clamped58High.posReceiptCashDrawerPin, 'both');
      assert.equal(clamped58High.posReceiptFooterText, '', 'Explicit empty footerText must be preserved');

      const clamped80Low = readPosReceiptConfig({
        posReceiptPaperWidth: '80mm',
        posReceiptPrintableWidthMm: 45,
        posReceiptCashDrawerPin: 'evil;calc',
      });
      assert.equal(clamped80Low.posReceiptPrintableWidthMm, 58, '80mm printable width min clamp = 58');
      assert.equal(clamped80Low.posReceiptCashDrawerPin, 'pin2', 'Invalid pin must fall back to pin2');

      const clamped80High = readPosReceiptConfig({
        posReceiptPaperWidth: '80mm',
        posReceiptPrintableWidthMm: 120,
      });
      assert.equal(clamped80High.posReceiptPrintableWidthMm, 80, '80mm printable width max clamp = 80');

      // sanitizePosReceiptSettingsInPlace
      const mutObj: Record<string, any> = {
        paperSize: 'A4',
        posReceiptPaperWidth: '58mm',
        posReceiptPrintableWidthMm: 99,
        posReceiptCopies: 7,
      };
      sanitizePosReceiptSettingsInPlace(mutObj);
      assert.equal(mutObj.paperSize, 'A4', 'Unrelated settings keys must remain untouched');
      assert.equal(mutObj.posReceiptPrintableWidthMm, 56);
      assert.equal(mutObj.posReceiptCopies, 3);

      // Query overrides (switching 80mm -> 58mm auto-resets printable width to 48mm if not explicitly passed)
      const overriddenWidth = applyPosReceiptQueryOverrides(
        DEFAULT_POS_RECEIPT_CONFIG,
        new URLSearchParams('width=58mm')
      );
      assert.equal(overriddenWidth.posReceiptPaperWidth, '58mm');
      assert.equal(overriddenWidth.posReceiptPrintableWidthMm, 48);

      const overriddenFull = applyPosReceiptQueryOverrides(
        DEFAULT_POS_RECEIPT_CONFIG,
        new URLSearchParams(
          'width=58mm&printableWidthMm=52.4&offsetXMm=2.5&topMarginMm=4.5&sidePaddingMm=2&alignment=CENTER&fontScale=125&density=COMPACT&boldMode=1&barcodeSize=TALL&qrSize=SMALL&copies=2&feedExtraMm=14&priceMode=TOTAL_ONLY&receiptTitle=CustomTitle&showLabContact=0&showPatientPhone=1&showTestIndex=0&showSignatureLine=1&showBarcode=0&showQr=0&showDoctor=0&showAgeGender=0&showCashier=0&showPaymentDetails=0&headerNote=TestHeader&footerText=TestFooter'
        )
      );
      assert.equal(overriddenFull.posReceiptPrintableWidthMm, 52.4);
      assert.equal(overriddenFull.posReceiptOffsetXMm, 2.5);
      assert.equal(overriddenFull.posReceiptTopMarginMm, 4.5);
      assert.equal(overriddenFull.posReceiptSidePaddingMm, 2);
      assert.equal(overriddenFull.posReceiptAlignment, 'CENTER');
      assert.equal(overriddenFull.posReceiptFontScale, 125);
      assert.equal(overriddenFull.posReceiptDensity, 'COMPACT');
      assert.equal(overriddenFull.posReceiptBoldMode, true);
      assert.equal(overriddenFull.posReceiptBarcodeSize, 'TALL');
      assert.equal(overriddenFull.posReceiptQrSize, 'SMALL');
      assert.equal(overriddenFull.posReceiptCopies, 2);
      assert.equal(overriddenFull.posReceiptFeedExtraMm, 14);
      assert.equal(overriddenFull.posReceiptPriceMode, 'TOTAL_ONLY');
      assert.equal(overriddenFull.posReceiptTitle, 'CustomTitle');
      assert.equal(overriddenFull.posReceiptShowLabContact, false);
      assert.equal(overriddenFull.posReceiptShowPatientPhone, true);
      assert.equal(overriddenFull.posReceiptShowTestIndex, false);
      assert.equal(overriddenFull.posReceiptShowSignatureLine, true);
      assert.equal(overriddenFull.posReceiptShowBarcode, false);
      assert.equal(overriddenFull.posReceiptShowQr, false);
      assert.equal(overriddenFull.posReceiptShowDoctor, false);
      assert.equal(overriddenFull.posReceiptShowAgeGender, false);
      assert.equal(overriddenFull.posReceiptShowCashier, false);
      assert.equal(overriddenFull.posReceiptShowPaymentDetails, false);
      assert.equal(overriddenFull.posReceiptHeaderNote, 'TestHeader');
      assert.equal(overriddenFull.posReceiptFooterText, 'TestFooter');

      // SQLite round-trip persistence with zero impact on existing report / receipt / barcode settings
      await updateSettingsSql({
        labName: 'مختبر الشفاء التخصصي',
        address: 'بغداد - الكرادة',
        phone: '07701234567',
        paperSize: 'A5',
        reportTemplate: 'CLASSIC',
        receiptDisplayMode: 'TOTAL_ONLY',
        barcodePrinterName: 'Xprinter XP-365B',
        barcodeLabelSize: '40x20',
        printerPrefs: {
          'ws-front-1': {
            reportPrinterName: 'HP LaserJet M404',
            barcodePrinterName: 'Xprinter XP-365B',
          },
        },
      } as any);

      await updateSettingsSql({
        posReceiptPrinterName: 'EPSON TM-T88V',
        posReceiptPaperWidth: '58mm',
        posReceiptPrintableWidthMm: 70, // intentionally out of 58mm range -> should clamp to 56
        posReceiptOffsetXMm: 3.5,
        posReceiptTopMarginMm: 5,
        posReceiptSidePaddingMm: 2,
        posReceiptAlignment: 'CENTER',
        posReceiptFontScale: 160, // clamp -> 140
        posReceiptDensity: 'COMPACT',
        posReceiptBoldMode: true,
        posReceiptBarcodeSize: 'TALL',
        posReceiptQrSize: 'SMALL',
        posReceiptCopies: 5, // clamp -> 3
        posReceiptFeedExtraMm: 50, // clamp -> 30
        posReceiptSilentPrint: false,
        posReceiptPriceMode: 'TOTAL_ONLY',
        posReceiptAutoPrintOnSave: true,
        posReceiptTitle: 'فاتورة مختبر',
        posReceiptShowLabContact: false,
        posReceiptShowPatientPhone: true,
        posReceiptShowTestIndex: false,
        posReceiptShowSignatureLine: true,
        posReceiptShowBarcode: false,
        posReceiptShowQr: true,
        posReceiptHeaderNote: 'ملاحظة الاستقبال',
        posReceiptFooterText: 'شكراً لزيارتكم',
        posReceiptCashDrawerEnabled: true,
        posReceiptCashDrawerAutoOnPrint: false,
        posReceiptCashDrawerPin: 'pin5',
        printerPrefs: {
          'ws-front-1': {
            reportPrinterName: 'HP LaserJet M404',
            barcodePrinterName: 'Xprinter XP-365B',
            posReceiptPrinterName: 'Xprinter XP-80C',
          },
        },
      } as any);

      const reloaded = await getSettingsSql();
      assert.equal(reloaded.posReceiptPrinterName, 'EPSON TM-T88V');
      assert.equal(reloaded.posReceiptPaperWidth, '58mm');
      assert.equal(reloaded.posReceiptPrintableWidthMm, 56);
      assert.equal(reloaded.posReceiptOffsetXMm, 3.5);
      assert.equal(reloaded.posReceiptTopMarginMm, 5);
      assert.equal(reloaded.posReceiptSidePaddingMm, 2);
      assert.equal(reloaded.posReceiptAlignment, 'CENTER');
      assert.equal(reloaded.posReceiptFontScale, 140);
      assert.equal(reloaded.posReceiptDensity, 'COMPACT');
      assert.equal(reloaded.posReceiptBoldMode, true);
      assert.equal(reloaded.posReceiptBarcodeSize, 'TALL');
      assert.equal(reloaded.posReceiptQrSize, 'SMALL');
      assert.equal(reloaded.posReceiptCopies, 3);
      assert.equal(reloaded.posReceiptFeedExtraMm, 30);
      assert.equal(reloaded.posReceiptSilentPrint, false);
      assert.equal(reloaded.posReceiptPriceMode, 'TOTAL_ONLY');
      assert.equal(reloaded.posReceiptAutoPrintOnSave, true);
      assert.equal(reloaded.posReceiptTitle, 'فاتورة مختبر');
      assert.equal(reloaded.posReceiptShowLabContact, false);
      assert.equal(reloaded.posReceiptShowPatientPhone, true);
      assert.equal(reloaded.posReceiptShowTestIndex, false);
      assert.equal(reloaded.posReceiptShowSignatureLine, true);
      assert.equal(reloaded.posReceiptShowBarcode, false);
      assert.equal(reloaded.posReceiptShowQr, true);
      assert.equal(reloaded.posReceiptHeaderNote, 'ملاحظة الاستقبال');
      assert.equal(reloaded.posReceiptFooterText, 'شكراً لزيارتكم');
      assert.equal(reloaded.posReceiptCashDrawerEnabled, true);
      assert.equal(reloaded.posReceiptCashDrawerAutoOnPrint, false);
      assert.equal(reloaded.posReceiptCashDrawerPin, 'pin5');
      // Existing report/receipt/barcode settings MUST remain intact
      assert.equal(reloaded.paperSize, 'A5', 'Existing report paperSize must not be impacted');
      assert.equal(reloaded.reportTemplate, 'CLASSIC', 'Existing reportTemplate must not be impacted');
      assert.equal(reloaded.receiptDisplayMode, 'TOTAL_ONLY', 'Existing Social Security receiptDisplayMode must not be impacted');
      assert.equal(reloaded.barcodePrinterName, 'Xprinter XP-365B', 'Existing barcodePrinterName must not be impacted');
      assert.equal(reloaded.barcodeLabelSize, '40x20', 'Existing barcodeLabelSize must not be impacted');
      assert.equal(reloaded.printerPrefs?.['ws-front-1']?.reportPrinterName, 'HP LaserJet M404');
      assert.equal(reloaded.printerPrefs?.['ws-front-1']?.barcodePrinterName, 'Xprinter XP-365B');
      assert.equal(reloaded.printerPrefs?.['ws-front-1']?.posReceiptPrinterName, 'Xprinter XP-80C');

      // Reset POS defaults for subsequent API tests
      await updateSettingsSql({ ...DEFAULT_POS_RECEIPT_CONFIG } as any);
    }
    passedSections += 1;

    // =========================================================================
    // 2. renderPosThermalReceiptHtml (80mm/58mm, no logo, QR, barcode, debt/settled, ruler, XSS)
    // =========================================================================
    console.log('▶ [2/7] Testing renderPosThermalReceiptHtml (80mm/58mm, no-logo, QR token, debt/settled, ruler, XSS)...');
    {
      const sampleCreatedAt = '2026-12-27T10:15:00.000Z';
      const sampleStub = {
        id: 'sample-pos-001',
        sampleNumber: 4052,
        createdAt: sampleCreatedAt,
        tests: [],
      };
      const settingsWithLogo = {
        labName: 'مختبر النور السريري',
        address: 'البصرة - العشار',
        phone: '07711112222',
        currency: 'د.ع',
        qrCodeMode: 'VERIFY_URL',
        serverBaseUrl: 'http://192.168.1.50:8080',
        // Logo fields present in DB settings — MUST NEVER appear on thermal POS receipt!
        logoSource: 'upload',
        logoUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
        logoPath: '/uploads/lab-logo.png',
        emblemId: 'dna_orb_crest',
      };

      // 80mm DETAILED with debt + barcode + signed QR
      const html80 = renderPosThermalReceiptHtml({
        config: {
          ...DEFAULT_POS_RECEIPT_CONFIG,
          posReceiptPaperWidth: '80mm',
          posReceiptPrintableWidthMm: 72,
          posReceiptFeedExtraMm: 10,
          posReceiptPriceMode: 'DETAILED',
          posReceiptShowBarcode: true,
          posReceiptShowQr: true,
        },
        settings: settingsWithLogo,
        sample: sampleStub,
        patient: { name: 'محمد جاسم كريم', age: 42, gender: 'MALE' },
        tests: [
          { name: 'CBC', price: 10000 },
          { name: 'HbA1c', price: 15000 },
        ],
        doctorName: 'د. حيدر الموسوي',
        cashierName: 'نور الاستقبال',
        totalGross: 25000,
        discount: 5000,
        netPayable: 20000,
        paidAmount: 12000,
        remainingAmount: 8000,
        baseUrl: 'http://192.168.1.50:8080',
        cspNonce: 'nonce-abc-123',
        isEmbedded: false,
        isTestPrint: false,
      });

      assert.ok(html80.includes('id="labryo-thermal-receipt-root"'), 'Must wrap in #labryo-thermal-receipt-root');
      assert.ok(html80.includes('size: auto;'), 'Thermal @page must use valid Chromium CSS `size: auto;`');
      assert.ok(!html80.includes('size: 80mm auto;'), 'Must NOT use invalid CSS `size: 80mm auto;`');
      assert.ok(html80.includes('width: 72mm;'), '80mm printableWidthMm must be 72mm');
      assert.ok(
        html80.includes('direction: ltr !important;') && html80.includes('margin: 0 !important;'),
        'Print CSS must anchor receipt at left edge (x=0) so A4/wide driver fallback never prints blank paper'
      );
      assert.ok(html80.includes('padding: 2mm 1.5mm 10mm 1.5mm;'), 'feedExtraMm padding-bottom must be applied');
      assert.ok(html80.includes('class="tests-table"'), 'DETAILED mode must render itemized tests table');
      assert.ok(html80.includes('CBC') && html80.includes('HbA1c'), 'DETAILED mode must list test names');
      assert.ok(html80.includes('class="pay-debt-highlight"') && html80.includes('المتبقي (دين):'), 'Remaining > 0 must render debt highlight');
      assert.ok(!html80.includes('class="pay-settled-badge"'), 'Debt receipt must not show settled badge');
      assert.ok(html80.includes('class="barcode-section"') && html80.includes('<rect '), 'Code-128 barcode SVG must render');
      assert.ok(html80.includes('class="qr-section"'), 'QR section must render');
      assert.ok(html80.includes('class="print-actions-bar"'), 'Non-embedded HTML must include preview action bar');
      assert.ok(html80.includes('<script nonce="nonce-abc-123">'), 'Script tag must carry CSP nonce');

      // Strictly ZERO lab logo anywhere in output
      assert.ok(!/<img\b/i.test(html80), 'Thermal POS receipt must NEVER contain any <img> tag');
      assert.ok(!html80.includes('data:image/'), 'Thermal POS receipt must NEVER embed base64 logo data');
      assert.ok(!html80.includes('lab-logo.png'), 'Thermal POS receipt must NEVER reference logoPath');
      assert.ok(!html80.includes('dna_orb_crest'), 'Thermal POS receipt must NEVER render lab emblem');

      // Cryptographically verify QR SVG encodes exact HMAC-signed verifyToken from computeSampleVerifyToken
      const expectedToken = computeSampleVerifyToken(sampleStub.id, sampleCreatedAt);
      const expectedQrPayload = buildReportQrPayload({
        mode: 'VERIFY_URL',
        sample: sampleStub,
        patient: { name: 'محمد جاسم كريم', age: 42, gender: 'MALE' },
        settings: settingsWithLogo,
        baseUrl: 'http://192.168.1.50:8080',
        verifyToken: expectedToken,
      });
      assert.ok(
        expectedQrPayload.includes(`/verify/${sampleStub.id}?t=${expectedToken}`),
        'Verify QR payload must contain HMAC ?t= token'
      );
      const expectedQrSvg = generateRealQrSvg(expectedQrPayload, 112, '#000000');
      assert.ok(
        html80.includes(expectedQrSvg),
        'Rendered QR SVG must match exact signed computeSampleVerifyToken QR matrix'
      );

      // 58mm TOTAL_ONLY settled + embedded + test-print calibration ruler + no barcode/QR -> ZERO <svg>
      const html58 = renderPosThermalReceiptHtml({
        config: {
          ...DEFAULT_POS_RECEIPT_CONFIG,
          posReceiptPaperWidth: '58mm',
          posReceiptPrintableWidthMm: 48,
          posReceiptPriceMode: 'TOTAL_ONLY',
          posReceiptShowBarcode: false,
          posReceiptShowQr: false,
        },
        settings: settingsWithLogo,
        sample: sampleStub,
        patient: { name: 'زينب علي', age: 29, gender: 'FEMALE' },
        tests: [
          { name: 'TSH', price: 12000 },
          { name: 'Vitamin D', price: 18000 },
        ],
        totalGross: 30000,
        discount: 0,
        netPayable: 30000,
        paidAmount: 30000,
        remainingAmount: 0,
        cspNonce: 'nonce-58mm',
        isEmbedded: true,
        isTestPrint: true,
      });
      assert.ok(html58.includes('size: auto;'), '58mm @page must use valid `size: auto;`');
      assert.ok(!html58.includes('size: 58mm auto;'), 'Must NOT use invalid CSS `size: 58mm auto;`');
      assert.ok(html58.includes('width: 48mm;'), '58mm printableWidthMm must be 48mm');
      assert.ok(html58.includes('class="total-only-row"'), 'TOTAL_ONLY mode must render single summary row');
      assert.ok(!html58.includes('class="tests-table"'), 'TOTAL_ONLY mode must not render itemized table');
      assert.ok(html58.includes('class="pay-settled-badge"') && html58.includes('مدفوع بالكامل'), 'Remaining === 0 must render settled badge');
      assert.ok(!html58.includes('class="pay-debt-highlight"'), 'Settled receipt must not render debt highlight');
      assert.ok(html58.includes('class="calibration-ruler"') && html58.includes('48mm (58mm)'), 'Test print must render calibration ruler');
      assert.ok(html58.includes('class="test-print-banner"'), 'Test print must render test banner');
      assert.ok(!html58.includes('class="print-actions-bar"'), 'Embedded mode must omit preview action bar');
      assert.ok(!/<svg\b/i.test(html58), 'With barcode & QR disabled, zero SVG/emblem tags should exist');
      assert.ok(!/<img\b/i.test(html58), '58mm receipt must never include <img>');

      // Extended layout customization: custom title, patient phone, signature line, bold mode, offsetX, topMargin
      const htmlCustom = renderPosThermalReceiptHtml({
        config: {
          ...DEFAULT_POS_RECEIPT_CONFIG,
          posReceiptOffsetXMm: 3,
          posReceiptTopMarginMm: 5,
          posReceiptSidePaddingMm: 2.5,
          posReceiptAlignment: 'LEFT',
          posReceiptDensity: 'COMPACT',
          posReceiptBoldMode: true,
          posReceiptBarcodeSize: 'TALL',
          posReceiptQrSize: 'SMALL',
          posReceiptTitle: 'فاتورة مختبر خاصة',
          posReceiptShowLabContact: false,
          posReceiptShowPatientPhone: true,
          posReceiptShowTestIndex: false,
          posReceiptShowSignatureLine: true,
        },
        settings: settingsWithLogo,
        sample: sampleStub,
        patient: { name: 'سعد كريم', age: 40, gender: 'MALE', phone: '07801234567' },
        tests: [{ name: 'CBC', price: 10000 }],
        totalGross: 10000,
        discount: 0,
        netPayable: 10000,
        paidAmount: 10000,
        remainingAmount: 0,
        cspNonce: 'nonce-custom',
        isEmbedded: true,
      });
      assert.ok(htmlCustom.includes('فاتورة مختبر خاصة'), 'Custom receipt title must render');
      assert.ok(htmlCustom.includes('07801234567'), 'Patient phone must render when posReceiptShowPatientPhone=true');
      assert.ok(!htmlCustom.includes('البصرة - العشار'), 'Lab contact must be hidden when posReceiptShowLabContact=false');
      assert.ok(!htmlCustom.includes('class="test-idx'), 'Test index must be hidden when posReceiptShowTestIndex=false');
      assert.ok(htmlCustom.includes('class="signature-section"'), 'Signature section must render when posReceiptShowSignatureLine=true');
      assert.ok(htmlCustom.includes('margin: 0 0 0 3mm !important;'), 'Positive offsetXMm must shift LEFT-aligned print block');
      assert.ok(htmlCustom.includes('padding: 5mm 2.5mm 8mm 2.5mm !important;'), 'Custom topMarginMm & sidePaddingMm must apply');
      assert.ok(htmlCustom.includes('height: 15.5mm !important;'), 'TALL barcode size must apply');
      assert.ok(htmlCustom.includes('font-weight: 800;'), 'Bold mode must increase base font weight');

      // Strict XSS escaping across every dynamic text field
      const xssPayload = '<script>alert("xss")</script><img src=x onerror=alert(2)>';
      const htmlXss = renderPosThermalReceiptHtml({
        config: {
          ...DEFAULT_POS_RECEIPT_CONFIG,
          posReceiptTitle: xssPayload,
          posReceiptHeaderNote: xssPayload,
          posReceiptFooterText: xssPayload,
          posReceiptShowBarcode: false,
          posReceiptShowQr: false,
        },
        settings: {
          labName: xssPayload,
          address: xssPayload,
          phone: xssPayload,
          currency: '<b>IQD</b>',
        },
        sample: { id: 'xss-1', sampleNumber: '"><svg onload=alert(3)>' },
        patient: { name: xssPayload, age: 30, gender: 'MALE' },
        tests: [{ name: xssPayload, price: 5000 }],
        doctorName: xssPayload,
        cashierName: xssPayload,
        totalGross: 5000,
        discount: 0,
        netPayable: 5000,
        paidAmount: 5000,
        remainingAmount: 0,
        cspNonce: 'nonce-xss',
        isEmbedded: true,
      });
      assert.ok(!htmlXss.includes('<script>alert('), 'Raw <script> injection must be escaped');
      assert.ok(!/<img\b/i.test(htmlXss), 'Raw <img> injection must be escaped');
      assert.ok(!/<[^>]*\bonerror\s*=/i.test(htmlXss), 'No raw HTML tag may contain onerror handler');
      assert.ok(!/<svg\b/i.test(htmlXss), 'Raw <svg onload> injection must be escaped');
      assert.ok(htmlXss.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'), 'Escaped <script> entities must be present');
      assert.ok(htmlXss.includes('&lt;img src=x onerror=alert(2)&gt;'), 'Escaped <img> entities must be present');
      assert.ok(htmlXss.includes('&quot;&gt;&lt;svg onload=alert(3)&gt;'), 'Escaped sampleNumber injection must be present');
    }
    passedSections += 1;

    // =========================================================================
    // 3. API Route Handlers & RBAC (401 / 403 / 200 / 404 + zero printCount mutation)
    // =========================================================================
    console.log('▶ [3/7] Testing API route handlers & MULTI_USER RBAC (401, 403 TECHNICIAN, 200, 404)...');
    {
      // Seed real patient, test catalog entry, and sample in isolated SQLite DB
      const testCat = await prisma.testCatalog.create({
        data: {
          code: 'POS-CBC',
          name: 'Complete Blood Count (CBC)',
          category: 'Hematology',
          price: 15000,
        },
      });
      const patientRow = await prisma.patient.create({
        data: {
          name: 'علي حسن محمود',
          age: 35,
          gender: 'MALE',
          phone: '07709998888',
        },
      });
      const sampleRow = await prisma.sample.create({
        data: {
          sampleNumber: 7701,
          patientId: patientRow.id,
          priceTotal: 15000,
          discount: 2000,
          paidAmount: 10000,
          remainingAmount: 3000,
          printCount: 0,
          printedAt: null,
          tests: {
            create: [
              {
                testId: testCat.id,
                priceAtTime: 15000,
              },
            ],
          },
        },
      });

      // Create OWNER, RECEPTION, ACCOUNTANT, TECHNICIAN accounts while in SINGLE_USER loopback
      const createStaffAccount = async (username: string, password: string, role: string, pin: string) => {
        const res = await staffRoute.POST(
          new Request('http://127.0.0.1:8080/api/staff', {
            method: 'POST',
            headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' },
            body: JSON.stringify({ name: `Staff ${role}`, username, password, role, pin }),
          })
        );
        assert.equal(res.status, 201, `Creating ${role} staff must return 201`);
      };

      await createStaffAccount('pos_owner', 'OwnerPass!2026', 'OWNER', '1111');
      await createStaffAccount('pos_recep', 'RecepPass!2026', 'RECEPTION', '2222');
      await createStaffAccount('pos_acct', 'AcctPass!2026', 'ACCOUNTANT', '3333');
      await createStaffAccount('pos_tech', 'TechPass!2026', 'TECHNICIAN', '4444');

      // Enable MULTI_USER mode to exercise strict RBAC
      await updateSettingsSql({ authMode: 'MULTI_USER' } as any);

      const loginAs = async (username: string, password: string): Promise<string> => {
        const res = await loginRoute.POST(
          new Request('http://127.0.0.1:8080/api/auth/login', {
            method: 'POST',
            headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' },
            body: JSON.stringify({ username, password }),
          })
        );
        assert.equal(res.status, 200, `Login for ${username} must succeed`);
        return extractSessionCookie(res);
      };

      const ownerCookie = await loginAs('pos_owner', 'OwnerPass!2026');
      const recepCookie = await loginAs('pos_recep', 'RecepPass!2026');
      const acctCookie = await loginAs('pos_acct', 'AcctPass!2026');
      const techCookie = await loginAs('pos_tech', 'TechPass!2026');

      // 401 Unauthenticated on BOTH routes
      const unauthSampleRes = await samplePosReceiptRoute.GET(
        new Request(`http://127.0.0.1:8080/api/samples/${sampleRow.id}/pos-receipt`, {
          headers: { host: '127.0.0.1:8080' },
        }),
        { params: Promise.resolve({ id: sampleRow.id }) }
      );
      assert.equal(unauthSampleRes.status, 401, 'Unauthenticated GET /api/samples/[id]/pos-receipt must return 401');

      const unauthTestRes = await testPrintRoute.GET(
        new Request('http://127.0.0.1:8080/api/pos-receipt/test-print', {
          headers: { host: '127.0.0.1:8080' },
        })
      );
      assert.equal(unauthTestRes.status, 401, 'Unauthenticated GET /api/pos-receipt/test-print must return 401');

      // 200 for TECHNICIAN on /api/pos-receipt/test-print (ALL_STAFF so paired LAN Thin Clients with legacy OPERATOR/TECHNICIAN role can preview & calibrate)
      const techTestRes = await testPrintRoute.GET(
        new Request('http://127.0.0.1:8080/api/pos-receipt/test-print?preview=1', {
          headers: { host: '127.0.0.1:8080', cookie: techCookie },
        })
      );
      assert.equal(techTestRes.status, 200, 'TECHNICIAN must receive 200 on GET /api/pos-receipt/test-print');
      const techTestHtml = await techTestRes.text();
      assert.ok(techTestHtml.includes('id="labryo-thermal-receipt-root"'), 'TECHNICIAN test-print must render thermal receipt HTML');

      // 200 for TECHNICIAN on /api/samples/[id]/pos-receipt (ALL_STAFF)
      const techSampleRes = await samplePosReceiptRoute.GET(
        new Request(`http://127.0.0.1:8080/api/samples/${sampleRow.id}/pos-receipt?embed=1`, {
          headers: { host: '127.0.0.1:8080', cookie: techCookie },
        }),
        { params: Promise.resolve({ id: sampleRow.id }) }
      );
      assert.equal(techSampleRes.status, 200, 'TECHNICIAN must receive 200 on GET /api/samples/[id]/pos-receipt');

      // 200 for RECEPTION, ACCOUNTANT, OWNER on test-print
      for (const [roleName, cookie] of [
        ['RECEPTION', recepCookie],
        ['ACCOUNTANT', acctCookie],
        ['OWNER', ownerCookie],
      ] as const) {
        const res = await testPrintRoute.GET(
          new Request('http://127.0.0.1:8080/api/pos-receipt/test-print?width=58mm&embed=1', {
            headers: { host: '127.0.0.1:8080', cookie },
          })
        );
        assert.equal(res.status, 200, `${roleName} must receive 200 on test-print`);
        assert.ok((res.headers.get('content-type') || '').includes('text/html'));
        assert.ok((res.headers.get('content-security-policy') || '').includes("'nonce-"));
        const body = await res.text();
        assert.ok(body.includes('id="labryo-thermal-receipt-root"'));
        assert.ok(body.includes('size: auto;'));
        assert.ok(body.includes('class="calibration-ruler"'));
        assert.ok(!body.includes('class="print-actions-bar"'), 'embed=1 must strip preview action bar');
        assert.ok(!/<img\b/i.test(body), 'test-print must contain zero <img>');
      }

      // 200 for RECEPTION on /api/samples/[id]/pos-receipt with real financial data
      const recepSampleRes = await samplePosReceiptRoute.GET(
        new Request(`http://127.0.0.1:8080/api/samples/${sampleRow.id}/pos-receipt?width=80mm&embed=1`, {
          headers: { host: '127.0.0.1:8080', cookie: recepCookie },
        }),
        { params: Promise.resolve({ id: sampleRow.id }) }
      );
      assert.equal(recepSampleRes.status, 200);
      const sampleHtml = await recepSampleRes.text();
      assert.ok(sampleHtml.includes('علي حسن محمود'), 'Receipt must display patient name');
      assert.ok(sampleHtml.includes('Complete Blood Count (CBC)'), 'Receipt must list sample test');
      assert.ok(sampleHtml.includes('3,000'), 'Receipt must show remaining debt 3,000');
      assert.ok(sampleHtml.includes('pay-debt-highlight'), 'Receipt must highlight remaining debt');
      assert.ok(!/<img\b/i.test(sampleHtml), 'Sample POS receipt must have zero <img>');
      assert.ok(!sampleHtml.includes('class="print-actions-bar"'), 'embed=1 must omit action bar');

      // 404 for missing sample
      const missingRes = await samplePosReceiptRoute.GET(
        new Request('http://127.0.0.1:8080/api/samples/non-existent-sample-999/pos-receipt', {
          headers: { host: '127.0.0.1:8080', cookie: ownerCookie },
        }),
        { params: Promise.resolve({ id: 'non-existent-sample-999' }) }
      );
      assert.equal(missingRes.status, 404, 'Missing sample must return 404');

      // Clinical report printCount/printedAt must NEVER be mutated by POS receipt route
      const sampleAfter = await prisma.sample.findUniqueOrThrow({ where: { id: sampleRow.id } });
      assert.equal(sampleAfter.printCount, 0, 'POS receipt GET must never increment clinical printCount');
      assert.equal(sampleAfter.printedAt, null, 'POS receipt GET must never set clinical printedAt');

      // Restore SINGLE_USER mode
      await updateSettingsSql({ authMode: 'SINGLE_USER' } as any);
    }
    passedSections += 1;

    // =========================================================================
    // 4. apps/desktop/main.js resolvePrintPageSize, buildElectronPrintOptions & IPC security
    // =========================================================================
    console.log('▶ [4/7] Testing main.js buildElectronPrintOptions, resolvePrintPageSize & IPC origin guard...');
    {
      const mainTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-pos-main-'));
      const origLoad = (Module as any)._load;
      const mainJsPath = path.join(DESKTOP_DIR, 'main.js');
      const registeredIpcHandlers = new Map<string, (...args: any[]) => any>();

      (Module as any)._load = function (request: string, parent: any, isMain: boolean) {
        if (request === 'electron') {
          return {
            app: {
              getVersion: () => '2.6.4',
              getName: () => 'Labryo LIMS',
              getPath: (name: string) => (name === 'userData' ? path.join(mainTmp, 'userData') : mainTmp),
              getAppPath: () => DESKTOP_DIR,
              isPackaged: false,
              disableHardwareAcceleration: () => {},
              commandLine: { appendSwitch: () => {} },
              requestSingleInstanceLock: () => true,
              whenReady: () => new Promise(() => {}),
              on: () => {},
              quit: () => {},
            },
            BrowserWindow: class {},
            ipcMain: {
              handle: (ch: string, fn: (...args: any[]) => any) => registeredIpcHandlers.set(ch, fn),
              on: () => {},
            },
            shell: { openExternal: () => Promise.resolve() },
            dialog: {},
            Tray: class {},
            Menu: { buildFromTemplate: () => ({}) },
            nativeImage: { createEmpty: () => ({}) },
            Notification: { isSupported: () => false },
            powerMonitor: { on: () => {} },
            screen: {
              getPrimaryDisplay: () => ({ workAreaSize: { width: 1440, height: 900 } }),
              on: () => {},
            },
          };
        }
        return origLoad.call(this, request, parent, isMain);
      };

      try {
        delete require.cache[require.resolve(mainJsPath)];
        const mainExports = require(mainJsPath);

        // Thermal POS Receipt 80mm
        const pos80 = mainExports.buildElectronPrintOptions(
          'http://127.0.0.1:8080/api/samples/s1/pos-receipt?width=80mm&autoprint=1&embed=1',
          { silent: true, deviceName: 'EPSON TM-T88V', copies: 2 }
        );
        assert.equal(pos80.isThermalReceipt, true);
        assert.equal(pos80.isBarcodePrint, false);
        assert.equal(pos80.silent, true);
        assert.ok(!pos80.cleanUrl.includes('autoprint='), 'autoprint query param must be stripped');
        assert.deepEqual(pos80.autoMeasureThermalHeight, {
          widthMm: 80,
          minHeightMm: 45,
          maxHeightMm: 2000,
        });
        assert.equal(pos80.viewportSize.width, Math.round((80 / 25.4) * 96));
        assert.equal(pos80.thermalCopies, 2);
        assert.equal(pos80.electronPrintOpts.copies, undefined, 'Copies are handled via reliable sequential loop rather than driver copies flag');
        assert.equal(pos80.electronPrintOpts.deviceName, 'EPSON TM-T88V');
        assert.equal(pos80.electronPrintOpts.scaleFactor, undefined, 'Must NOT pass scaleFactor to Windows thermal print');
        assert.equal(pos80.electronPrintOpts.landscape, false);
        assert.deepEqual(pos80.electronPrintOpts.margins, {
          marginType: 'custom',
          top: 0,
          bottom: 0,
          left: 0,
          right: 0,
        });
        assert.equal(pos80.electronPrintOpts.pageSize, undefined, 'pageSize is deferred to dynamic height measurement / driver default');

        // Thermal POS test-print 58mm + copies clamping
        const pos58 = mainExports.buildElectronPrintOptions(
          'http://127.0.0.1:8080/api/pos-receipt/test-print?width=58mm',
          { silent: false, copies: 9 }
        );
        assert.equal(pos58.isThermalReceipt, true);
        assert.equal(pos58.silent, false);
        assert.equal(pos58.autoMeasureThermalHeight.widthMm, 58);
        assert.equal(pos58.viewportSize.width, Math.round((58 / 25.4) * 96));
        assert.equal(pos58.thermalCopies, 3, 'copies must clamp to max 3');

        // Explicit isThermalReceipt flag + thermalWidthMm override + copies low clamp
        const posFlag = mainExports.buildElectronPrintOptions(
          'http://127.0.0.1:8080/api/custom-thermal',
          { isThermalReceipt: true, thermalWidthMm: 58, copies: 0 }
        );
        assert.equal(posFlag.isThermalReceipt, true);
        assert.equal(posFlag.autoMeasureThermalHeight.widthMm, 58);
        assert.equal(posFlag.thermalCopies, 1, 'copies must clamp to min 1');

        // STRICT NON-REGRESSION: A4 / A5 clinical reports, /receipt, /barcode
        assert.equal(
          mainExports.resolvePrintPageSize('http://127.0.0.1:8080/api/samples/s1/print?paperSize=A4'),
          'A4'
        );
        assert.equal(
          mainExports.resolvePrintPageSize('http://127.0.0.1:8080/api/samples/s1/print?paperSize=A5'),
          'A5'
        );
        assert.equal(
          mainExports.resolvePrintPageSize('http://127.0.0.1:8080/api/samples/s1/receipt'),
          'A5',
          'Social Security /receipt must still default to A5'
        );
        assert.deepEqual(
          mainExports.resolvePrintPageSize('http://127.0.0.1:8080/api/samples/s1/barcode'),
          { width: 50000, height: 25000 },
          'Barcode default label size must remain 50x25mm'
        );
        assert.deepEqual(
          mainExports.resolvePrintPageSize('http://127.0.0.1:8080/api/samples/s1/barcode?widthMm=40&heightMm=20'),
          { width: 40000, height: 20000 }
        );

        const a4Opts = mainExports.buildElectronPrintOptions(
          'http://127.0.0.1:8080/api/samples/s1/print?paperSize=A4',
          { paperSize: 'A4', deviceName: 'HP A4' }
        );
        assert.equal(a4Opts.isBarcodePrint, false);
        assert.equal(a4Opts.isThermalReceipt, undefined);
        assert.equal(a4Opts.autoMeasureThermalHeight, undefined);
        assert.equal(a4Opts.electronPrintOpts.pageSize, 'A4');

        const a5Opts = mainExports.buildElectronPrintOptions(
          'http://127.0.0.1:8080/api/samples/s1/print?paperSize=A5',
          { paperSize: 'A5' }
        );
        assert.equal(a5Opts.electronPrintOpts.pageSize, 'A5');
        assert.equal(a5Opts.autoMeasureThermalHeight, undefined);

        const receiptOpts = mainExports.buildElectronPrintOptions(
          'http://127.0.0.1:8080/api/samples/s1/receipt?force=true',
          {}
        );
        assert.equal(receiptOpts.electronPrintOpts.pageSize, 'A5');
        assert.equal(receiptOpts.isBarcodePrint, false);
        assert.equal(receiptOpts.autoMeasureThermalHeight, undefined);

        const barcodeOpts = mainExports.buildElectronPrintOptions(
          'http://127.0.0.1:8080/api/samples/s1/barcode?widthMm=50&heightMm=25',
          {}
        );
        assert.equal(barcodeOpts.isBarcodePrint, true);
        assert.deepEqual(barcodeOpts.electronPrintOpts.pageSize, { width: 50000, height: 25000 });
        assert.equal(barcodeOpts.autoMeasureThermalHeight, undefined);

        // Verify pos:open-cash-drawer IPC channel is registered & rejects when no main window
        assert.ok(
          registeredIpcHandlers.has('pos:open-cash-drawer'),
          'main.js must register pos:open-cash-drawer IPC handler'
        );
        const ipcHandler = registeredIpcHandlers.get('pos:open-cash-drawer')!;
        const noWinRes = await ipcHandler({ senderFrame: { url: 'https://evil.example/' } }, {});
        assert.equal(noWinRes.success, false);

        // Verify preload.js exposes openCashDrawer -> pos:open-cash-drawer
        const preloadSrc = fs.readFileSync(path.join(DESKTOP_DIR, 'preload.js'), 'utf8');
        assert.ok(
          preloadSrc.includes("openCashDrawer: (params) => ipcRenderer.invoke('pos:open-cash-drawer'"),
          'preload.js must expose window.electronDesktop.openCashDrawer'
        );
      } finally {
        (Module as any)._load = origLoad;
        fs.rmSync(mainTmp, { recursive: true, force: true });
      }
    }
    passedSections += 1;

    // =========================================================================
    // 5. electronPdfRenderer.js printUrl dynamic height & (840, 1122) restore in finally
    // =========================================================================
    console.log('▶ [5/7] Testing electronPdfRenderer.js printUrl dynamic height clamping & (840, 1122) restoration...');
    {
      const { ElectronPdfRenderer } = require(
        path.join(DESKTOP_DIR, 'services', 'electronPdfRenderer.js')
      );

      let measuredPxToReturn: any = 450;
      let throwOnLoad = false;
      let failFirstPrintAttempt = false;
      let printAttemptCounter = 0;
      const contentSizeHistory: Array<[number, number]> = [];
      const printCalls: any[] = [];
      const loadCalls: Array<{ url: string; opts?: any }> = [];

      class MockBrowserWindow {
        webContents: any;
        constructor() {
          this.webContents = {
            setWindowOpenHandler: () => {},
            setZoomFactor: () => {},
            on: () => {},
            isDestroyed: () => false,
            executeJavaScript: async (script: string) => {
              if (script.includes('labryo-thermal-receipt-root')) {
                return measuredPxToReturn;
              }
              return undefined;
            },
            print: (opts: any, cb: (ok: boolean, reason?: string) => void) => {
              printAttemptCounter += 1;
              printCalls.push(opts);
              if (failFirstPrintAttempt && printAttemptCounter === 1) {
                cb(false, 'Invalid printer settings');
                return;
              }
              cb(true, '');
            },
          };
        }
        isDestroyed() {
          return false;
        }
        on() {}
        destroy() {}
        setContentSize(w: number, h: number) {
          contentSizeHistory.push([w, h]);
        }
        getContentSize() {
          return contentSizeHistory[contentSizeHistory.length - 1] || [840, 1122];
        }
        async loadURL(url: string, opts?: any) {
          loadCalls.push({ url, opts });
          if (throwOnLoad) {
            throw new Error('Simulated loadURL failure');
          }
        }
      }

      const renderer = new ElectronPdfRenderer({
        BrowserWindow: MockBrowserWindow,
        idleDestroyMs: 0,
        logger: { warn: () => {}, log: () => {}, error: () => {} },
      });

      try {
        // 5a. Normal dynamic height: 450px -> (450/96)*25.4 = 119.0625mm -> 119063 microns
        measuredPxToReturn = 450;
        contentSizeHistory.length = 0;
        printCalls.length = 0;
        const okNormal = await renderer.printUrl(
          'http://127.0.0.1:8080/api/samples/s1/pos-receipt?embed=1',
          { silent: true, printBackground: true },
          {
            viewportSize: { width: 302, height: 600 },
            autoMeasureThermalHeight: { widthMm: 80, minHeightMm: 45, maxHeightMm: 2000 },
          }
        );
        assert.equal(okNormal.success, true);
        assert.deepEqual(printCalls[0].pageSize, {
          width: 80000,
          height: Math.round(((450 / 96) * 25.4) * 1000),
        });
        assert.deepEqual(
          contentSizeHistory[contentSizeHistory.length - 1],
          [840, 1122],
          'Hidden window must be restored to (840, 1122) after thermal print'
        );

        // 5b. Min clamp (45mm): 40px (~10.58mm) -> 45000 microns
        measuredPxToReturn = 40;
        printCalls.length = 0;
        await renderer.printUrl(
          'http://127.0.0.1:8080/api/samples/s1/pos-receipt?width=58mm&embed=1',
          { silent: true },
          {
            autoMeasureThermalHeight: { widthMm: 58, minHeightMm: 45, maxHeightMm: 2000 },
          }
        );
        assert.deepEqual(printCalls[0].pageSize, { width: 58000, height: 45000 });
        assert.deepEqual(contentSizeHistory[contentSizeHistory.length - 1], [840, 1122]);

        // 5c. Max clamp (2000mm): 15000px (~3968mm) -> 2000000 microns
        measuredPxToReturn = 15000;
        printCalls.length = 0;
        await renderer.printUrl(
          'http://127.0.0.1:8080/api/samples/s1/pos-receipt?embed=1',
          { silent: true },
          {
            autoMeasureThermalHeight: { widthMm: 80, minHeightMm: 45, maxHeightMm: 2000 },
          }
        );
        assert.deepEqual(printCalls[0].pageSize, { width: 80000, height: 2000000 });
        assert.deepEqual(contentSizeHistory[contentSizeHistory.length - 1], [840, 1122]);

        // 5d. Restoration of (840, 1122) in `finally` EVEN WHEN loadURL throws!
        contentSizeHistory.length = 0;
        throwOnLoad = true;
        await assert.rejects(
          () =>
            renderer.printUrl(
              'http://127.0.0.1:8080/api/samples/s1/pos-receipt?embed=1',
              { silent: true },
              {
                viewportSize: { width: 302, height: 600 },
                autoMeasureThermalHeight: { widthMm: 80, minHeightMm: 45, maxHeightMm: 2000 },
              }
            ),
          /Simulated loadURL failure/
        );
        assert.deepEqual(
          contentSizeHistory[0],
          [302, 600],
          'Thermal viewport must have been set before failure'
        );
        assert.deepEqual(
          contentSizeHistory[contentSizeHistory.length - 1],
          [840, 1122],
          'Hidden window MUST restore (840, 1122) in finally even on error'
        );

        // 5e. Blank/403 receipt guard MUST abort BEFORE calling webContents.print (never print blank paper!)
        throwOnLoad = false;
        failFirstPrintAttempt = false;
        printCalls.length = 0;
        measuredPxToReturn = {
          ok: false,
          hasRoot: false,
          textPreview: '{"success":false,"error":"FORBIDDEN_DEVICE_ROLE","message":"صلاحية هذا الجهاز المقترن لا تسمح بهذه العملية."}',
          href: 'http://192.168.1.10:8080/api/pos-receipt/test-print',
        };
        const abortedBlank = await renderer.printUrl(
          'http://192.168.1.10:8080/api/pos-receipt/test-print?embed=1',
          { silent: true },
          {
            allowOrigin: 'http://192.168.1.10:8080',
            autoMeasureThermalHeight: { widthMm: 80, minHeightMm: 45, maxHeightMm: 2000 },
          }
        );
        assert.equal(abortedBlank.success, false, 'Missing receipt root must abort print');
        assert.equal(printCalls.length, 0, 'Must NEVER invoke webContents.print on error/blank receipt DOM');
        assert.ok(
          String(abortedBlank.error || '').includes('صلاحية هذا الجهاز'),
          'Extracted server error message must be surfaced to user'
        );

        // 5f. Driver fallback + sequential copies + LAN deviceToken header forwarding
        measuredPxToReturn = { ok: true, hasRoot: true, heightPx: 500, textLen: 120 };
        failFirstPrintAttempt = true;
        printAttemptCounter = 0;
        printCalls.length = 0;
        loadCalls.length = 0;
        const fakeLanToken = `lab_${'a'.repeat(48)}`;
        const fallbackRes = await renderer.printUrl(
          'http://192.168.1.10:8080/api/samples/s1/pos-receipt?embed=1',
          { silent: true, printBackground: true, deviceName: 'XP-80C' },
          {
            allowOrigin: 'http://192.168.1.10:8080',
            deviceToken: fakeLanToken,
            thermalCopies: 2,
            autoMeasureThermalHeight: { widthMm: 80, minHeightMm: 45, maxHeightMm: 2000 },
          }
        );
        assert.equal(fallbackRes.success, true, 'Fallback strategy must succeed after custom pageSize rejection');
        assert.equal(printCalls.length, 3, '1 failed attempt + 1 fallback attempt (copy 1) + 1 repeat attempt (copy 2)');
        assert.equal(printCalls[1].pageSize, undefined, 'Fallback attempt must omit rejected custom pageSize');
        assert.ok(
          String(loadCalls[0]?.opts?.extraHeaders || '').includes(`x-device-token: ${fakeLanToken}`),
          'LAN Thin Client print must forward x-device-token header'
        );
        assert.ok(
          String(loadCalls[0]?.opts?.extraHeaders || '').includes(`Cookie: labryo_device_token=${fakeLanToken}`),
          'LAN Thin Client print must also inject labryo_device_token cookie when cookie store is empty'
        );
      } finally {
        await renderer.destroy();
      }
    }
    passedSections += 1;

    // =========================================================================
    // 6. cashDrawerService.js & cashDrawerKick.ps1 security + cooldown + execFile args
    // =========================================================================
    console.log('▶ [6/7] Testing cashDrawerService.js whitelist, pin normalization, 800ms cooldown & safe execFile...');
    {
      const cashDrawerSvc = require(path.join(DESKTOP_DIR, 'services', 'cashDrawerService.js'));
      const psScriptPath = path.join(DESKTOP_DIR, 'services', 'cashDrawerKick.ps1');
      assert.ok(fs.existsSync(psScriptPath), 'cashDrawerKick.ps1 must exist');

      // Static audit of cashDrawerKick.ps1
      const psContent = fs.readFileSync(psScriptPath, 'utf8');
      assert.ok(psContent.includes('0x1B, 0x70, 0x00, 0x19, 0xFA'), 'Must hardcode ESC/POS pin2 bytes');
      assert.ok(psContent.includes('0x1B, 0x70, 0x01, 0x19, 0xFA'), 'Must hardcode ESC/POS pin5 bytes');
      assert.ok(psContent.includes('XPS_PASS') && psContent.includes('1804'), 'Must support XPS_PASS fallback on Win32 1804');
      assert.ok(
        psContent.includes('FreeCoTaskMem') &&
          psContent.includes('EndPagePrinter') &&
          psContent.includes('EndDocPrinter') &&
          psContent.includes('ClosePrinter'),
        'Must release unmanaged handles in finally'
      );
      assert.ok(!/\bInvoke-Expression\b|\biex\b/i.test(psContent), 'Must never use Invoke-Expression');

      // Pin normalization
      assert.equal(cashDrawerSvc.normalizeCashDrawerPin('pin2'), 'pin2');
      assert.equal(cashDrawerSvc.normalizeCashDrawerPin(' PIN5 '), 'pin5');
      assert.equal(cashDrawerSvc.normalizeCashDrawerPin('BOTH'), 'both');
      assert.equal(cashDrawerSvc.normalizeCashDrawerPin('pin2; calc.exe'), 'pin2');
      assert.equal(cashDrawerSvc.normalizeCashDrawerPin(null), 'pin2');

      // Strict printer whitelist
      const installedPrinters = [
        { name: 'EPSON TM-T88V', displayName: 'EPSON TM-T88V', isDefault: false },
        { name: 'Xprinter XP-80C', displayName: 'Xprinter XP-80C', isDefault: true },
      ];
      assert.equal(
        cashDrawerSvc.resolveTargetPrinterName('EPSON TM-T88V', installedPrinters),
        'EPSON TM-T88V'
      );
      assert.equal(
        cashDrawerSvc.resolveTargetPrinterName('', installedPrinters),
        'Xprinter XP-80C',
        'Empty requested name must fall back to default printer'
      );
      assert.equal(
        cashDrawerSvc.resolveTargetPrinterName('Fake Printer; rm -rf /', installedPrinters),
        null,
        'Unlisted printer must be rejected'
      );
      assert.equal(
        cashDrawerSvc.resolveTargetPrinterName('EPSON TM-T88V\r\nwhoami', installedPrinters),
        null,
        'Control characters must be rejected'
      );
      assert.equal(
        cashDrawerSvc.resolveTargetPrinterName('', [{ name: 'NoDefault', isDefault: false }]),
        null,
        'Missing default printer with empty request must return null'
      );

      // Controller behavioral tests: whitelist, execFile args, 800ms cooldown, platform guard
      let fakeNow = 10_000;
      const execCalls: Array<{ file: string; args: string[]; opts: any }> = [];
      let mockExecStdout = '{"ok":true,"datatype":"RAW","win32Error":0,"message":"OK"}\n';

      const controller = cashDrawerSvc.createCashDrawerController({
        platform: 'win32',
        now: () => fakeNow,
        cooldownMs: 800,
        resolveScriptPath: () => psScriptPath,
        logger: { warn: () => {}, log: () => {}, error: () => {} },
        execFile: (file: string, args: string[], opts: any, cb: Function) => {
          execCalls.push({ file, args, opts });
          cb(null, mockExecStdout, '');
        },
      });

      // Unlisted printer rejected BEFORE execFile (and does not consume cooldown)
      const spoofedRes = await controller.openCashDrawer({
        deviceName: 'Unknown Printer $(calc)',
        pin: 'pin2',
        installedPrinters,
      });
      assert.equal(spoofedRes.success, false);
      assert.equal(execCalls.length, 0, 'Unlisted printer must never invoke powershell.exe');

      // Valid kick -> exact safe execFile invocation
      const firstKick = await controller.openCashDrawer({
        deviceName: 'EPSON TM-T88V',
        pin: 'pin5',
        installedPrinters,
      });
      assert.equal(firstKick.success, true);
      assert.equal(firstKick.datatype, 'RAW');
      assert.equal(execCalls.length, 1);
      assert.equal(execCalls[0].file, 'powershell.exe');
      assert.deepEqual(execCalls[0].args, [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        psScriptPath,
        '-PrinterName',
        'EPSON TM-T88V',
        '-Pin',
        'pin5',
      ]);
      assert.equal(execCalls[0].opts.windowsHide, true);
      assert.equal(execCalls[0].opts.timeout, 6000);
      assert.equal(execCalls[0].opts.shell, undefined, 'execFile must NEVER enable shell');

      // Cooldown enforcement (< 800ms rejected without spawning process)
      fakeNow += 400;
      const cooldownBlocked = await controller.openCashDrawer({
        deviceName: 'EPSON TM-T88V',
        pin: 'pin5',
        installedPrinters,
      });
      assert.equal(cooldownBlocked.success, false);
      assert.equal(execCalls.length, 1, 'Cooldown must block second invocation within 800ms');

      // After >= 800ms elapsed -> succeeds again (and handles XPS_PASS datatype)
      fakeNow += 450; // total +850ms since first kick
      mockExecStdout = '{"ok":true,"datatype":"XPS_PASS","win32Error":0,"message":"OK"}\n';
      const secondKick = await controller.openCashDrawer({
        deviceName: '',
        pin: 'invalid-pin',
        installedPrinters,
      });
      assert.equal(secondKick.success, true);
      assert.equal(secondKick.datatype, 'XPS_PASS');
      assert.equal(execCalls.length, 2);
      assert.equal(execCalls[1].args[7], 'Xprinter XP-80C', 'Empty deviceName must resolve to default printer');
      assert.equal(execCalls[1].args[9], 'pin2', 'Invalid pin must normalize to pin2');

      // Non-Windows platform guard
      const linuxController = cashDrawerSvc.createCashDrawerController({
        platform: 'linux',
        execFile: () => {
          throw new Error('Must not execute on non-win32');
        },
      });
      const linuxRes = await linuxController.openCashDrawer({ installedPrinters });
      assert.equal(linuxRes.success, false);
    }
    passedSections += 1;

    // =========================================================================
    // 7. printHelper.ts (extractSampleIdFromPrintPath, per-workstation printer, no /mark-printed)
    // =========================================================================
    console.log('▶ [7/7] Testing printHelper.ts path extraction, per-workstation printer & no /mark-printed...');
    {
      assert.equal(extractSampleIdFromPrintPath('/api/samples/samp-42/print'), 'samp-42');
      assert.equal(extractSampleIdFromPrintPath('/api/samples/samp-42/pos-receipt'), null);
      assert.equal(extractSampleIdFromPrintPath('/api/samples/samp-42/receipt'), null);
      assert.equal(extractSampleIdFromPrintPath('/api/samples/samp-42/barcode'), null);
      assert.equal(extractSampleIdFromPrintPath('/api/pos-receipt/test-print'), null);

      // Mock minimal window/document/localStorage/fetch for client helper checks
      const prevWindow = (globalThis as any).window;
      const prevDocument = (globalThis as any).document;
      const prevFetch = (globalThis as any).fetch;
      const validLanTok = `lab_${'b'.repeat(48)}`;
      const storageMap = new Map<string, string>([
        ['labryo_workstation_id', 'ws-cashier-2'],
        ['labryo_device_token', validLanTok],
      ]);
      const fetchCalls: string[] = [];
      const electronPrintCalls: Array<{ url: string; opts: any }> = [];

      try {
        (globalThis as any).window = {
          location: { origin: 'http://127.0.0.1:8080' },
          localStorage: {
            getItem: (k: string) => storageMap.get(k) ?? null,
            setItem: (k: string, v: string) => storageMap.set(k, v),
          },
          electronDesktop: {
            printDocument: async (url: string, opts: any) => {
              electronPrintCalls.push({ url, opts });
              return { success: true };
            },
          },
        };
        (globalThis as any).document = {};
        (globalThis as any).fetch = async (url: string) => {
          fetchCalls.push(String(url));
          return new Response('{}', { status: 200 });
        };

        // Per-workstation printerPrefs takes priority over global posReceiptPrinterName
        assert.equal(
          resolveConfiguredPosReceiptPrinter({
            posReceiptPrinterName: 'Global POS',
            printerPrefs: {
              'ws-cashier-2': { posReceiptPrinterName: 'Desk2 Thermal 80mm' },
            },
          }),
          'Desk2 Thermal 80mm'
        );

        // Falls back to global posReceiptPrinterName when workstation pref is absent
        assert.equal(
          resolveConfiguredPosReceiptPrinter({
            posReceiptPrinterName: 'Global POS',
            printerPrefs: {
              'ws-other': { posReceiptPrinterName: 'Other Thermal' },
            },
          }),
          'Global POS'
        );

        // printUrlDirectly on /pos-receipt must pass embed=1, thermal options, NO paperSize, and NEVER call /mark-printed
        const printRes = await printUrlDirectly('/api/samples/samp-99/pos-receipt?width=80mm', {
          isThermalReceipt: true,
          thermalWidthMm: 80,
          copies: 2,
          feedExtraMm: 10,
          silent: true,
          deviceName: 'Desk2 Thermal 80mm',
        });
        assert.equal(printRes.success, true);
        assert.equal(printRes.mode, 'electron-silent');
        assert.equal(electronPrintCalls.length, 1);
        const dispatchedUrl = new URL(electronPrintCalls[0].url);
        assert.equal(dispatchedUrl.searchParams.get('embed'), '1', 'Thermal print must inject embed=1');
        assert.equal(dispatchedUrl.searchParams.get('paperSize'), null, 'Thermal print must NOT inject A4/A5 paperSize');
        assert.equal(dispatchedUrl.searchParams.get('force'), null, 'Thermal print must NOT inject report force=true');
        assert.equal(electronPrintCalls[0].opts.isThermalReceipt, true);
        assert.equal(electronPrintCalls[0].opts.thermalWidthMm, 80);
        assert.equal(electronPrintCalls[0].opts.copies, 2);
        assert.equal(electronPrintCalls[0].opts.deviceName, 'Desk2 Thermal 80mm');
        assert.equal(electronPrintCalls[0].opts.deviceToken, validLanTok, 'Must forward valid LAN deviceToken to Electron printDocument');
        assert.equal(
          fetchCalls.some((u) => u.includes('/mark-printed')),
          false,
          'Thermal POS receipt print MUST NEVER call /mark-printed'
        );
      } finally {
        if (prevWindow === undefined) delete (globalThis as any).window;
        else (globalThis as any).window = prevWindow;
        if (prevDocument === undefined) delete (globalThis as any).document;
        else (globalThis as any).document = prevDocument;
        if (prevFetch === undefined) delete (globalThis as any).fetch;
        else (globalThis as any).fetch = prevFetch;
      }
    }
    passedSections += 1;

    console.log(`\n✅ ALL ${passedSections}/7 Thermal POS Receipt & Cash Drawer tests PASSED!`);
  } finally {
    await shutdownDbCleanly().catch(() => {});
    if (ownsTempDir) {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {}
    }
  }
}

run().catch((err) => {
  console.error('❌ posReceiptAndCashDrawer.test.ts FAILED:', err);
  process.exit(1);
});
