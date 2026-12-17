/**
 * Unit & Isolated-DB Regression Suite for Phase 3:
 * - Arabic Excel-ready CSV export (UTF-8 BOM, RFC 4180 quoting, OWASP formula-injection neutralization)
 * - Printable Arabic RTL Shift Z-Report HTML generator (strict XSS escaping + variance classification)
 * - Real isolated-DB Cash Drawer Shift lifecycle (open -> cash/electronic samples & expense -> live expected cash -> close discrepancy -> history)
 * - Real isolated-DB `getTestProfitabilitySql` contract verification
 * - Financials UI lazy-loading & CSV integration contracts
 *
 * Strictly isolated inside `os.tmpdir()` — never reads or modifies production `lab.db`.
 *
 * Run with: npx tsx tests/unit/phase3FinancialsShiftsAndCsv.test.ts
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  UTF8_BOM,
  buildArabicCsv,
  buildShiftZReportHtml,
  classifyShiftVariance,
  escapeHtml,
  sanitizeCsvCell,
} from '../../apps/web/src/lib/csvExport';

const ROOT = path.resolve(__dirname, '..', '..');

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function pushSchemaToTempDb(dbPath: string): void {
  const prismaCli = require.resolve('prisma/build/index.js', { paths: [ROOT] });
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

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`  [PASS] ${name}`);
  };

  console.log('🧪 Running Phase 3 Financials Shifts, Z-Report, Profitability & Arabic CSV Tests...\n');

  // ---------------------------------------------------------------------------
  // 1. Arabic CSV Exporter: UTF-8 BOM, Arabic preservation, quoting & formula neutralization
  // ---------------------------------------------------------------------------
  {
    const headers = ['اسم المريض', 'التصنيف', 'المبلغ', 'ملاحظات'];
    const rows = [
      ['أحمد محمد علي', 'فحوصات مخبرية', 25000, 'دفع نقدي, مع "وصل" رسمي'],
      ['سارة حسن', 'مصاريف تشغيلية', -7500, 'سطر أول\nسطر ثاني'],
      ['=CMD|\'/C calc\'!A0', '+SUM(A1:A9)', '-2+3', '@HYPERLINK("http://evil.test","click")'],
      ['\t=1+1', '\r=2+2', '-12500.50', ' =1+2'],
    ];

    const csv = buildArabicCsv(headers, rows);
    assert.ok(csv.startsWith(UTF8_BOM), 'CSV must start with UTF-8 BOM (\\uFEFF) for Excel Arabic compatibility');
    assert.ok(csv.includes('اسم المريض,التصنيف,المبلغ,ملاحظات'), 'Arabic headers must be preserved verbatim');
    assert.ok(csv.includes('أحمد محمد علي,فحوصات مخبرية,25000,"دفع نقدي, مع ""وصل"" رسمي"'), 'Commas and double quotes must follow RFC 4180 escaping');
    assert.ok(csv.includes('سارة حسن,مصاريف تشغيلية,-7500,"سطر أول\nسطر ثاني"'), 'Negative numeric values must stay numeric and multiline cells must be quoted');

    // Formula-injection neutralization checks
    assert.equal(sanitizeCsvCell("=CMD|'/C calc'!A0"), "'=CMD|'/C calc'!A0", 'Must neutralize leading =');
    assert.equal(sanitizeCsvCell('+SUM(A1:A9)'), "'+SUM(A1:A9)", 'Must neutralize leading +');
    assert.equal(sanitizeCsvCell('-2+3'), "'-2+3", 'Must neutralize non-numeric leading -');
    assert.equal(sanitizeCsvCell('@SUM(1+1)'), "'@SUM(1+1)", 'Must neutralize leading @');
    assert.equal(sanitizeCsvCell('\t=1+1'), "'\t=1+1", 'Must neutralize leading tab');
    assert.equal(sanitizeCsvCell('\r=2+2'), "'\r=2+2", 'Must neutralize leading CR');
    assert.equal(sanitizeCsvCell(' =1+2'), "' =1+2", 'Must neutralize leading whitespace before formula trigger');

    // Legitimate numeric strings and numbers stay unprefixed
    assert.equal(sanitizeCsvCell(-12500), '-12500', 'Negative number must remain numeric');
    assert.equal(sanitizeCsvCell('-12500.50'), '-12500.50', 'Pure negative decimal string must remain numeric');
    assert.equal(sanitizeCsvCell('50000'), '50000', 'Pure unsigned numeric string must remain numeric');

    // Ensure raw formula payloads never appear unprefixed in final CSV output
    assert.ok(csv.includes("'=CMD|'/C calc'!A0"), 'Built CSV must neutralize =CMD payload');
    assert.ok(csv.includes("'+SUM(A1:A9)"), 'Built CSV must neutralize +SUM payload');
    assert.ok(csv.includes("'-2+3"), 'Built CSV must neutralize -2+3 payload');
    assert.ok(csv.includes('"\'@HYPERLINK(""http://evil.test"",""click"")"'), 'Built CSV must neutralize and quote @HYPERLINK payload');
    assert.ok(csv.includes("'\t=1+1"), 'Built CSV must neutralize tab-prefixed formula');
    assert.ok(csv.includes('"\'\r=2+2"'), 'Built CSV must neutralize and quote CR-prefixed formula');
    assert.ok(csv.includes(',-12500.50,'), 'Built CSV must preserve pure numeric string without apostrophe');

    pass('buildArabicCsv prepends UTF-8 BOM, preserves Arabic & RFC 4180 quoting, and neutralizes CSV formula injection');
  }

  // ---------------------------------------------------------------------------
  // 2. Z-Report HTML Generator: strict XSS escaping & variance formatting
  // ---------------------------------------------------------------------------
  {
    assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');

    const xssLab = {
      labName: 'مختبر النور <script>alert("lab")</script>',
      labSubtitle: 'بغداد <img src=x onerror=alert(1)>',
      address: 'شارع فلسطين " onload="alert(2)',
      phone: '07701234567',
      currency: 'د.ع',
      doctorName: 'د. علي <b>المدير</b>',
    };

    // Matched (0)
    const matchedHtml = buildShiftZReportHtml(
      {
        id: 'shift-matched-001',
        shiftNumber: 12,
        openedById: 'كاشير <script>evil()</script>',
        closedById: 'سارة',
        openedAt: '2026-11-25T08:00:00.000Z',
        closedAt: '2026-11-25T16:00:00.000Z',
        startingCash: 50000,
        cashSales: 120000,
        expenses: 20000,
        expectedCash: 150000,
        actualCash: 150000,
        discrepancy: 0,
        status: 'CLOSED',
        notes: 'ملاحظة مهمة <img src=x onerror=alert("notes")>',
      },
      xssLab
    );

    assert.ok(matchedHtml.includes('dir="rtl"'), 'Z-Report HTML must be Arabic RTL');
    assert.ok(matchedHtml.includes('@media print'), 'Z-Report HTML must include @media print rules');
    assert.ok(matchedHtml.includes('max-width: 95mm'), 'Z-Report HTML must support 80mm thermal print layout');
    assert.ok(!matchedHtml.includes('<script>'), 'Z-Report HTML must NEVER contain unescaped <script> tags');
    assert.ok(!matchedHtml.includes('<img src=x'), 'Z-Report HTML must NEVER contain unescaped <img> XSS payloads');
    assert.ok(matchedHtml.includes('&lt;script&gt;alert(&quot;lab&quot;)&lt;/script&gt;'), 'labName must be HTML-escaped');
    assert.ok(matchedHtml.includes('&lt;img src=x onerror=alert(&quot;notes&quot;)&gt;'), 'notes must be HTML-escaped');
    assert.ok(matchedHtml.includes('مطابق'), 'Zero discrepancy must render مطابق badge');
    assert.ok(matchedHtml.includes('توقيع الكاشير / المستلم'), 'Z-Report must contain Cashier signature line');
    assert.ok(matchedHtml.includes('توقيع مدير / صاحب المختبر'), 'Z-Report must contain Owner signature line');

    // Shortage (< 0)
    const shortageVar = classifyShiftVariance(-15000, 'د.ع');
    assert.equal(shortageVar.status, 'SHORTAGE');
    assert.equal(shortageVar.label, 'عجز');
    assert.equal(shortageVar.formattedSigned, '-15,000 د.ع');
    const shortageHtml = buildShiftZReportHtml(
      {
        id: 'shift-short-002',
        shiftNumber: 13,
        startingCash: 50000,
        expectedCash: 100000,
        actualCash: 85000,
        discrepancy: -15000,
        status: 'CLOSED',
      },
      { labName: 'مختبر الشفاء', currency: 'د.ع' }
    );
    assert.ok(shortageHtml.includes('عجز'), 'Negative discrepancy must render عجز badge');
    assert.ok(shortageHtml.includes('-15,000 د.ع'), 'Negative discrepancy must display formatted signed shortage');

    // Surplus (> 0)
    const surplusVar = classifyShiftVariance(7500, 'د.ع');
    assert.equal(surplusVar.status, 'SURPLUS');
    assert.equal(surplusVar.label, 'زيادة');
    assert.equal(surplusVar.formattedSigned, '+7,500 د.ع');
    const surplusHtml = buildShiftZReportHtml(
      {
        id: 'shift-surplus-003',
        shiftNumber: 14,
        startingCash: 50000,
        expectedCash: 100000,
        actualCash: 107500,
        discrepancy: 7500,
        status: 'CLOSED',
      },
      { labName: 'مختبر الشفاء', currency: 'د.ع' }
    );
    assert.ok(surplusHtml.includes('زيادة'), 'Positive discrepancy must render زيادة badge');
    assert.ok(surplusHtml.includes('+7,500 د.ع'), 'Positive discrepancy must display formatted signed surplus');

    pass('buildShiftZReportHtml strictly escapes XSS payloads and formats مطابق / عجز / زيادة variance with signatures');
  }

  // ---------------------------------------------------------------------------
  // 3. Real Isolated-DB Shift Open -> Sample & Expense -> Shift Close + Test Profitability
  // ---------------------------------------------------------------------------
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-phase3-shifts-'));
  const tmpDbPath = path.join(tmpDir, 'lab.db');
  const tmpDbUrl = `file:${tmpDbPath.replace(/\\/g, '/')}`;

  const prevEnv = {
    LABRYO_DATA_DIR: process.env.LABRYO_DATA_DIR,
    DATABASE_URL: process.env.DATABASE_URL,
    LAB_LAN_CLIENT_MODE: process.env.LAB_LAN_CLIENT_MODE,
    NEXT_PHASE: process.env.NEXT_PHASE,
  };

  process.env.LABRYO_DATA_DIR = tmpDir;
  process.env.DATABASE_URL = tmpDbUrl;
  delete process.env.LAB_LAN_CLIENT_MODE;
  delete process.env.NEXT_PHASE;

  pushSchemaToTempDb(tmpDbPath);

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const {
    openShiftSql,
    getCurrentShiftSql,
    closeShiftSql,
    getShiftHistorySql,
    createExpenseSql,
    getTestProfitabilitySql,
    createSampleSql,
  } = await import('../../apps/web/src/lib/repos');

  try {
    await initDbWAL();

    // Seed two deterministic catalog tests with distinct prices and reagent cost estimates
    await prisma.testCatalog.createMany({
      data: [
        {
          id: 'test-p3-fbs',
          code: 'FBS',
          name: 'Fasting Blood Sugar',
          category: 'Biochemistry',
          price: 10000,
          costEstimate: 2000,
          active: true,
        },
        {
          id: 'test-p3-cbc',
          code: 'CBC',
          name: 'Complete Blood Count',
          category: 'Hematology',
          price: 15000,
          costEstimate: 4500,
          active: true,
        },
      ],
    });

    // 3a. Verify no shift is open initially
    const initialShift = await getCurrentShiftSql();
    assert.equal(initialShift, null, 'Fresh DB must have no open shift initially');

    // 3b. Open Shift #1
    const opened = await openShiftSql({
      startingCash: 50000,
      openedById: 'أحمد الكاشير',
      notes: 'شفت صباحي',
    });
    assert.equal(opened.shiftNumber, 1);
    assert.equal(opened.status, 'OPEN');
    assert.equal(opened.startingCash, 50000);
    assert.equal(opened.openedById, 'أحمد الكاشير');

    // Opening a second concurrent shift must fail
    await assert.rejects(
      () => openShiftSql({ startingCash: 10000 }),
      /مفتوحة/,
      'Opening a second shift while one is OPEN must throw an error'
    );

    await waitMs(15);

    // 3c. Create Cash Sample (25,000 IQD paid in cash: FBS + CBC) & Electronic Sample (10,000 IQD via ZainCash: FBS)
    await createSampleSql({
      patient: { name: 'حسين كريم', age: 34, gender: 'ذكر', phone: '07701112233' },
      testIds: ['test-p3-fbs', 'test-p3-cbc'],
      priceTotal: 25000,
      discount: 0,
      paidAmount: 25000,
      paymentMethod: 'نقداً',
    });

    await createSampleSql({
      patient: { name: 'نور الهدى', age: 29, gender: 'أنثى', phone: '07704445566' },
      testIds: ['test-p3-fbs'],
      priceTotal: 10000,
      discount: 0,
      paidAmount: 10000,
      paymentMethod: 'ZainCash',
    });

    // 3d. Create Cash Expense (7,000 IQD)
    await createExpenseSql({
      description: 'شراء أنابيب سحب دم',
      amount: 7000,
      category: 'شراء كواشف ومستلزمات',
      paymentMethod: 'نقداً',
      staffName: 'أحمد الكاشير',
    });

    await waitMs(15);

    // 3e. Verify Live Expected Cash inside open shift (50,000 + 25,000 - 7,000 = 68,000; electronic 10,000 excluded from drawer)
    const liveShift = await getCurrentShiftSql();
    assert.ok(liveShift, 'Current shift must be returned while OPEN');
    assert.equal(liveShift.startingCash, 50000);
    assert.equal(liveShift.cashSales, 25000, 'Cash sample paidAmount must be counted in cashSales');
    assert.equal(liveShift.electronicSales, 10000, 'ZainCash sample must be separated into electronicSales');
    assert.equal(liveShift.expenses, 7000, 'Cash expense must be deducted from drawer');
    assert.equal(liveShift.expectedCash, 68000, 'Expected drawer cash must equal startingCash + cashSales - expenses');

    // 3f. Close Shift #1 with actualCash = 65,000 -> discrepancy = -3,000 (عجز)
    const closedShift = await closeShiftSql({
      shiftId: opened.id,
      actualCash: 65000,
      closedById: 'سارة المشرفة',
      notes: 'عجز 3000 للمراجعة',
    });
    assert.equal(closedShift.status, 'CLOSED');
    assert.equal(closedShift.expectedCash, 68000);
    assert.equal(closedShift.actualCash, 65000);
    assert.equal(closedShift.discrepancy, -3000);
    assert.equal(closedShift.closedById, 'سارة المشرفة');

    // Render Z-Report from real closed shift + captured breakdown
    const realZReportHtml = buildShiftZReportHtml(
      {
        ...closedShift,
        cashSales: liveShift.cashSales,
        electronicSales: liveShift.electronicSales,
        expenses: liveShift.expenses,
      },
      { labName: 'مختبر بغداد المركزي', currency: 'د.ع' }
    );
    assert.ok(realZReportHtml.includes('عجز'), 'Real closed shift Z-Report must flag shortage');
    assert.ok(realZReportHtml.includes('-3,000 د.ع'), 'Real closed shift Z-Report must render -3,000 variance');
    assert.ok(realZReportHtml.includes('أحمد الكاشير') && realZReportHtml.includes('سارة المشرفة'));

    // Verify no current open shift now
    assert.equal(await getCurrentShiftSql(), null, 'getCurrentShiftSql must return null after closing shift');

    // Open & close Shift #2 with a surplus (+5,000) and verify history ordering
    const shift2 = await openShiftSql({ startingCash: 20000, openedById: 'مصطفى' });
    assert.equal(shift2.shiftNumber, 2);
    await waitMs(10);
    const closed2 = await closeShiftSql({ shiftId: shift2.id, actualCash: 25000 });
    assert.equal(closed2.discrepancy, 5000);

    const history = await getShiftHistorySql(10);
    assert.equal(history.length, 2, 'Shift history must contain both closed shifts');
    assert.equal(history[0].shiftNumber, 2);
    assert.equal(history[0].discrepancy, 5000);
    assert.equal(history[1].shiftNumber, 1);
    assert.equal(history[1].discrepancy, -3000);

    pass('Real isolated-DB Shift Open -> Cash/Electronic Samples + Expense -> Close Variance -> History verified');

    // 3g. Verify `getTestProfitabilitySql` contract across `today` and `all`
    const profToday = await getTestProfitabilitySql('today');
    const profAll = await getTestProfitabilitySql('all');
    assert.equal(profToday.length, 2, 'Today profitability must include both executed tests');
    assert.equal(profAll.length, 2, 'All-time profitability must include both executed tests');

    const fbsRow = profToday.find((r) => r.testId === 'test-p3-fbs');
    const cbcRow = profToday.find((r) => r.testId === 'test-p3-cbc');
    assert.ok(fbsRow && cbcRow, 'Both FBS and CBC must appear in profitability breakdown');

    assert.equal(fbsRow.code, 'FBS');
    assert.equal(fbsRow.count, 2);
    assert.equal(fbsRow.totalRevenue, 20000);
    assert.equal(fbsRow.totalCost, 4000);
    assert.equal(fbsRow.netProfit, 16000);
    assert.equal(fbsRow.marginPercent, 80);

    assert.equal(cbcRow.code, 'CBC');
    assert.equal(cbcRow.count, 1);
    assert.equal(cbcRow.totalRevenue, 15000);
    assert.equal(cbcRow.totalCost, 4500);
    assert.equal(cbcRow.netProfit, 10500);
    assert.equal(cbcRow.marginPercent, 70);

    // Ordered by totalRevenue DESC -> FBS (20,000) before CBC (15,000)
    assert.equal(profToday[0].testId, 'test-p3-fbs', 'Profitability rows must be sorted by totalRevenue DESC');

    pass('Real isolated-DB getTestProfitabilitySql contract (revenue, cost, netProfit, marginPercent) verified');
  } finally {
    await shutdownDbCleanly().catch(() => {});
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }

  // ---------------------------------------------------------------------------
  // 4. UI Integration & Phase 2 Performance Preservation Contracts
  // ---------------------------------------------------------------------------
  {
    const finPageSrc = readSource('apps/web/src/app/financials/page.tsx');
    assert.ok(
      finPageSrc.includes("import('../../components/financials/ShiftsAndProfitabilityPanel')"),
      'financials/page.tsx must lazy-load ShiftsAndProfitabilityPanel via next/dynamic'
    );
    assert.ok(
      finPageSrc.includes("import('../../components/common/PrintPreviewModal')"),
      'financials/page.tsx must preserve lazy PrintPreviewModal'
    );
    assert.ok(
      finPageSrc.includes('الملخص والصندوق') &&
        finPageSrc.includes('الشفتات و Z-Report') &&
        finPageSrc.includes('ربحية التحاليل'),
      'financials/page.tsx must provide all three sub-navigation tabs'
    );
    assert.ok(
      finPageSrc.includes('downloadArabicCsv') &&
        finPageSrc.includes('handleExportLedgerCsv') &&
        finPageSrc.includes('handleExportDebtsCsv'),
      'financials/page.tsx must provide Arabic CSV export for Ledger and Unpaid Debts'
    );

    const panelSrc = readSource('apps/web/src/components/financials/ShiftsAndProfitabilityPanel.tsx');
    assert.ok(panelSrc.includes('/financials/shifts/current'), 'Panel must query /financials/shifts/current');
    assert.ok(panelSrc.includes('/financials/shifts/open'), 'Panel must post to /financials/shifts/open');
    assert.ok(panelSrc.includes('/financials/shifts/close'), 'Panel must post to /financials/shifts/close');
    assert.ok(panelSrc.includes('/financials/shifts/history'), 'Panel must query /financials/shifts/history');
    assert.ok(panelSrc.includes('/financials/test-profitability'), 'Panel must query /financials/test-profitability');
    assert.ok(panelSrc.includes('buildShiftZReportHtml'), 'Panel must render Z-Report via buildShiftZReportHtml');
    assert.ok(panelSrc.includes('downloadArabicCsv'), 'Panel must export Shifts and Profitability via downloadArabicCsv');

    pass('Financials UI sub-navigation, lazy dynamic import, and Shifts/Profitability API contracts verified');
  }

  console.log(`\n✅ phase3FinancialsShiftsAndCsv.test.ts: All ${passed}/${passed} checks passed!`);
}

runTests().catch((err) => {
  console.error('\n❌ phase3FinancialsShiftsAndCsv.test.ts failed:', err);
  process.exit(1);
});
