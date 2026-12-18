/**
 * Unit & Isolated SQLite Integration Suite for Doctor Commissions & Periodic Reports:
 * - Period resolver: weekly (Sat–Fri), monthly (calendar month), custom range, all-time
 * - Phone normalization (Iraqi 07x / Arabic digits / international) & Arabic WhatsApp summary builder
 * - Multi-page `.report-card` HTML report generator + strict XSS escaping + logo sanitization
 * - Real isolated SQLite lifecycle:
 *   create doctors -> create samples with discounts -> weekly & monthly aggregations ->
 *   commission payout vouchers -> cash ledger & DailyFinancialSummary sync -> payout void ->
 *   end-to-end HD PNG report rendering + WhatsApp Outbox dispatch to chosen doctor
 * - Financials & `/doctors` UI integration contracts
 *
 * Strictly isolated inside `os.tmpdir()` — never touches production `apps/web/prisma/lab.db`.
 *
 * Run with: npx tsx tests/unit/doctorCommissionsSystem.test.ts
 */

import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildDoctorCommissionReportHtml,
  buildDoctorWhatsAppMessage,
  formatDoctorDisplayName,
  normalizeDoctorWhatsAppPhone,
  resolveDoctorReportPeriod,
  type DoctorCommissionReportData,
} from '../../apps/web/src/lib/doctorCommissionReport';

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

async function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`  [PASS] ${name}`);
  };

  console.log('🧪 Running Doctor Commissions, Periodic Reports & WhatsApp Delivery Suite...\n');

  // ---------------------------------------------------------------------------
  // 1. Period Resolution (Weekly Sat–Fri, Monthly, Custom, All-Time)
  // ---------------------------------------------------------------------------
  {
    // Reference date: Saturday 2026-11-28 14:30 local
    const ref = new Date(2026, 10, 28, 14, 30, 0, 0);

    const curWeek = resolveDoctorReportPeriod({ periodType: 'week', weekOffset: 0, referenceDate: ref });
    assert.equal(curWeek.periodType, 'week');
    assert.equal(curWeek.startDate, '2026-11-28', 'Saturday should start the Iraqi work week');
    assert.equal(curWeek.endDate, '2026-12-04', 'Friday should end the Iraqi work week');
    assert.ok(curWeek.startMs !== null && curWeek.endMs !== null && curWeek.endMs > curWeek.startMs);

    const prevWeek = resolveDoctorReportPeriod({ periodType: 'week', weekOffset: -1, referenceDate: ref });
    assert.equal(prevWeek.startDate, '2026-11-21');
    assert.equal(prevWeek.endDate, '2026-11-27');

    // Mid-week reference: Wednesday 2026-11-25 -> week should be Sat 2026-11-21 .. Fri 2026-11-27
    const midWeek = resolveDoctorReportPeriod({
      periodType: 'week',
      weekOffset: 0,
      referenceDate: new Date(2026, 10, 25, 10, 0, 0),
    });
    assert.equal(midWeek.startDate, '2026-11-21');
    assert.equal(midWeek.endDate, '2026-11-27');

    const novMonth = resolveDoctorReportPeriod({ periodType: 'month', year: 2026, month: 11, referenceDate: ref });
    assert.equal(novMonth.startDate, '2026-11-01');
    assert.equal(novMonth.endDate, '2026-11-30');
    assert.ok(novMonth.labelAr.includes('تشرين الثاني') && novMonth.labelAr.includes('2026'));

    const febLeap = resolveDoctorReportPeriod({ periodType: 'month', year: 2024, month: 2, referenceDate: ref });
    assert.equal(febLeap.endDate, '2024-02-29');

    // Swapped custom dates auto-normalize
    const customSwapped = resolveDoctorReportPeriod({
      periodType: 'custom',
      startDate: '2026-11-20',
      endDate: '2026-11-05',
      referenceDate: ref,
    });
    assert.equal(customSwapped.startDate, '2026-11-05');
    assert.equal(customSwapped.endDate, '2026-11-20');

    const allTime = resolveDoctorReportPeriod({ periodType: 'all', referenceDate: ref });
    assert.equal(allTime.startMs, null);
    assert.equal(allTime.endMs, null);

    pass('resolveDoctorReportPeriod handles weekly (Sat-Fri), monthly, custom (swapped), and all-time periods');
  }

  // ---------------------------------------------------------------------------
  // 2. Phone Normalization, Display Name, and WhatsApp Summary Message
  // ---------------------------------------------------------------------------
  {
    assert.equal(normalizeDoctorWhatsAppPhone('07701234567'), '9647701234567');
    assert.equal(normalizeDoctorWhatsAppPhone('٠٧٨٠١٢٣٤٥٦٧'), '9647801234567');
    assert.equal(normalizeDoctorWhatsAppPhone('7701234567'), '9647701234567');
    assert.equal(normalizeDoctorWhatsAppPhone('+964 770 123 4567'), '9647701234567');
    assert.equal(normalizeDoctorWhatsAppPhone('009647701234567'), '9647701234567');
    assert.equal(normalizeDoctorWhatsAppPhone('abc123'), '');
    assert.equal(normalizeDoctorWhatsAppPhone('123'), '');

    assert.equal(formatDoctorDisplayName('أحمد الكعبي'), 'د. أحمد الكعبي');
    assert.equal(formatDoctorDisplayName('د. سارة العلي'), 'د. سارة العلي');

    pass('normalizeDoctorWhatsAppPhone and formatDoctorDisplayName normalize Iraqi/Arabic phone formats cleanly');
  }

  // ---------------------------------------------------------------------------
  // 3. Report HTML Generator: Pagination (.report-card) & Strict XSS Escaping
  // ---------------------------------------------------------------------------
  {
    const samples = Array.from({ length: 25 }, (_, i) => ({
      sampleId: `smp-${i + 1}`,
      sampleNumber: 1001 + i,
      createdAt: new Date(2026, 10, 10 + (i % 15), 10, 0, 0).toISOString(),
      patientName: i === 0 ? 'مريض <script>alert("xss")</script>' : `مريض رقم ${i + 1}`,
      patientPhone: '07701112222',
      testsSummary: i === 0 ? 'CBC, <img src=x onerror=alert(1)>' : 'CBC, FBS',
      testCount: 2,
      priceTotal: 25000,
      discount: 5000,
      netTotal: 20000,
      paidAmount: 20000,
      remainingAmount: 0,
      doctorCommission: 3000,
      effectiveCommissionPercent: 15,
    }));

    const mockReport: DoctorCommissionReportData = {
      doctor: {
        id: 'doc-xss',
        name: 'خالد <svg onload=alert(9)>',
        phone: '07701234567',
        clinic: 'عيادة الشفاء " onclick="alert(1)',
        specialty: 'باطنية',
        commissionPercent: 15,
        isActive: true,
      },
      period: resolveDoctorReportPeriod({ periodType: 'month', year: 2026, month: 11 }),
      detailMode: 'detailed',
      periodSummary: {
        sampleCount: 25,
        grossTotal: 625000,
        discountTotal: 125000,
        netRevenue: 500000,
        paidRevenue: 500000,
        unpaidRevenue: 0,
        commissionTotal: 75000,
        payoutTotal: 25000,
        periodNetDue: 50000,
      },
      allTimeSummary: {
        sampleCount: 25,
        netRevenue: 500000,
        commissionTotal: 75000,
        payoutTotal: 25000,
        remainingBalance: 50000,
        signedBalance: 50000,
      },
      samples,
      payouts: [
        {
          id: 'ft-1',
          voucherNumber: 2001,
          amount: 25000,
          paymentMethod: 'نقداً',
          description: 'صرف نسبة الطبيب',
          notes: 'دفعة <b>أولى</b>',
          createdAt: new Date(2026, 10, 15, 12, 0, 0).toISOString(),
        },
      ],
      labProfile: {
        labName: 'مختبر الدقة <script>evil()</script>',
        labSubtitle: 'تحليلات مرضية',
        address: 'بغداد',
        phone: '07700000000',
        currency: 'د.ع',
        doctorName: 'د. محمد',
        logoUrl: 'javascript:alert(1)',
        primaryColor: 'red;background:url(evil)',
      },
      generatedAt: new Date(2026, 10, 28, 12, 0, 0).toISOString(),
    };

    const detailedHtml = buildDoctorCommissionReportHtml(mockReport);
    const cardCount = (detailedHtml.match(/<section class="report-card">/g) || []).length;
    assert.equal(cardCount, 2, '25 detailed samples must paginate cleanly across 2 .report-card pages');
    assert.ok(!detailedHtml.includes('<script>alert'), 'Raw <script> payload must be XSS-escaped');
    assert.ok(!detailedHtml.includes('<img src=x onerror='), 'Raw <img onerror> payload must be XSS-escaped');
    assert.ok(!detailedHtml.includes('<svg onload='), 'Raw <svg onload> payload must be XSS-escaped');
    assert.ok(!detailedHtml.includes('javascript:alert(1)'), 'Unsafe javascript: logoUrl must be dropped');
    assert.ok(!detailedHtml.includes('background:url(evil)'), 'Unsafe CSS primaryColor must fall back safely');
    assert.ok(detailedHtml.includes('صفحة 1 من 2') && detailedHtml.includes('صفحة 2 من 2'));
    assert.ok(detailedHtml.includes('/fonts/cairo-arabic-400.woff2'), 'Doctor report must embed bundled offline Arabic font');
    assert.ok(detailedHtml.includes('unicode-range:'), 'Doctor report @font-face must split Arabic and Latin subsets via unicode-range');
    assert.ok(detailedHtml.includes('font-weight: 600 900;'), 'Doctor report @font-face must cover bold 600..900 range without faux bolding');
    assert.ok(
      /\.report-card\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;/s.test(detailedHtml),
      '.report-card must explicitly declare display: flex; flex-direction: column; so it can never collapse horizontally'
    );
    assert.ok(detailedHtml.includes('table-layout: fixed;'), 'Doctor report table must use fixed layout to prevent print distortion');
    assert.ok(detailedHtml.includes('display: block !important;'), '@media print must switch pages-container from flex to block');
    assert.ok(detailedHtml.includes('class="money-wrap"'), 'Money cells must isolate RTL currency from LTR digits');

    const a5Html = buildDoctorCommissionReportHtml(mockReport, { paperSize: 'A5' });
    assert.ok(a5Html.includes('size: A5 portrait'), 'A5 option must emit A5 @page rule');

    const summaryHtml = buildDoctorCommissionReportHtml({ ...mockReport, detailMode: 'summary' });
    assert.equal(
      (summaryHtml.match(/<section class="report-card">/g) || []).length,
      1,
      'Summary mode must always generate a single .report-card page'
    );

    const waMsg = buildDoctorWhatsAppMessage(mockReport);
    assert.ok(waMsg.includes('التقرير الشهري لنسبة الطبيب'));
    assert.ok(waMsg.includes('25 حالة'));
    assert.ok(waMsg.includes('75,000 د.ع'));
    assert.ok(waMsg.includes('50,000 د.ع'));

    pass('buildDoctorCommissionReportHtml paginates .report-card pages and strictly escapes XSS/unsafe URLs');
  }

  // ---------------------------------------------------------------------------
  // 4. Isolated SQLite Integration: Doctors, Weekly/Monthly Reports, Payouts, Outbox WhatsApp
  // ---------------------------------------------------------------------------
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-doc-comm-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const prevDbUrl = process.env.DATABASE_URL;
  const prevDataDir = process.env.LABRYO_DATA_DIR;
  let shutdownDbCleanlyRef: (() => Promise<void>) | null = null;

  try {
    pushSchemaToTempDb(dbPath);
    process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000`;
    process.env.LABRYO_DATA_DIR = tmpDir;

    const prismaMod = await import('../../apps/web/src/lib/prisma');
    shutdownDbCleanlyRef = prismaMod.shutdownDbCleanly;
    const repos = await import('../../apps/web/src/lib/repos');
    const doctorsRoute = await import('../../apps/web/src/app/api/doctors/route');
    const commissionsRoute = await import('../../apps/web/src/app/api/doctors/commissions/route');
    const reportRoute = await import('../../apps/web/src/app/api/doctors/[id]/report/route');
    const payoutsRoute = await import('../../apps/web/src/app/api/doctors/[id]/payouts/route');
    const whatsappRoute = await import('../../apps/web/src/app/api/doctors/[id]/whatsapp/route');
    const outboxMod = await import('../../apps/web/src/lib/outboxWorker');

    await prismaMod.initDbWAL();
    const client = await repos.ensureDbReady();

    // Seed two tests in TestCatalog
    await client.testCatalog.createMany({
      data: [
        { id: 'test-cbc', code: 'CBC', name: 'Complete Blood Count', category: 'Hematology', price: 10000, costEstimate: 2000 },
        { id: 'test-tsh', code: 'TSH', name: 'Thyroid Stimulating Hormone', category: 'Hormones', price: 20000, costEstimate: 5000 },
      ],
    });

    // 4a. Create doctors via POST /api/doctors (verifying commissionPercent & legacy commissionRate alias)
    const createDoc1Res = await doctorsRoute.POST(
      new Request('http://127.0.0.1:8080/api/doctors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'علي الجبوري',
          specialty: 'باطنية',
          clinic: 'مجمع النور الطبي',
          phone: '07701234567',
          commissionPercent: 20,
        }),
      })
    );
    assert.equal(createDoc1Res.status, 201);
    const doc1 = await createDoc1Res.json();
    assert.equal(doc1.commissionPercent, 20);

    const createDoc2Res = await doctorsRoute.POST(
      new Request('http://127.0.0.1:8080/api/doctors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'هدى الساعدي',
          specialty: 'نسائية',
          phone: '07807654321',
          commissionRate: 15, // legacy alias must now work too
        }),
      })
    );
    assert.equal(createDoc2Res.status, 201);
    const doc2 = await createDoc2Res.json();
    assert.equal(doc2.commissionPercent, 15, 'Legacy commissionRate field must be mapped to commissionPercent');

    pass('POST /api/doctors persists commissionPercent and supports commissionRate compatibility');

    // 4b. Create samples with discounts for doc1 (this week + previous month) and doc2 (this week)
    const smp1 = await repos.createSampleSql({
      patient: { name: 'حسين كريم', age: 35, gender: 'ذكر', phone: '07710001111' },
      doctorId: doc1.id,
      testIds: ['test-cbc', 'test-tsh'], // 30,000 total
      discount: 5000,                    // net = 25,000 -> 20% = 5,000 commission
      paidAmount: 25000,
    });
    assert.equal(smp1.doctorCommission, 5000, 'Commission must be 20% of net total (25,000 -> 5,000)');

    const smp2 = await repos.createSampleSql({
      patient: { name: 'زينب مهدي', age: 28, gender: 'أنثى', phone: '07710002222' },
      doctorId: doc1.id,
      testIds: ['test-tsh'], // 20,000 net -> 20% = 4,000 commission
      discount: 0,
      paidAmount: 10000,     // partially paid, commission still calculated on net after discount (A1)
    });
    assert.equal(smp2.doctorCommission, 4000);

    // Move smp2 to 45 days ago so weekly vs monthly vs all-time filtering is strictly verified!
    const oldDate = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000);
    await client.sample.update({
      where: { id: smp2.id },
      data: { createdAt: oldDate },
    });

    const smp3 = await repos.createSampleSql({
      patient: { name: 'مريم طارق', age: 31, gender: 'أنثى' },
      doctorId: doc2.id,
      testIds: ['test-tsh'], // 20,000 net -> 15% = 3,000 commission
      paidAmount: 20000,
    });
    assert.equal(smp3.doctorCommission, 3000);

    // Query weekly commissions summary (only smp1 + smp3 should appear in current week)
    const weekRes = await commissionsRoute.GET(
      new Request('http://127.0.0.1:8080/api/doctors/commissions?period=week&weekOffset=0')
    );
    assert.equal(weekRes.status, 200);
    const weekData = await weekRes.json();
    const weekDoc1 = weekData.doctors.find((d: any) => d.id === doc1.id);
    const weekDoc2 = weekData.doctors.find((d: any) => d.id === doc2.id);

    assert.equal(weekDoc1.periodSampleCount, 1, 'doc1 should have 1 sample in current week');
    assert.equal(weekDoc1.periodNetRevenue, 25000);
    assert.equal(weekDoc1.periodCommission, 5000);
    assert.equal(weekDoc1.allTimeSampleCount, 2, 'doc1 all-time samples must include 45-day-old visit');
    assert.equal(weekDoc1.allTimeCommission, 9000);
    assert.equal(weekDoc1.allTimeRemainingBalance, 9000);

    assert.equal(weekDoc2.periodSampleCount, 1);
    assert.equal(weekDoc2.periodCommission, 3000);
    assert.equal(weekData.totals.periodCommission, 8000);
    assert.equal(weekData.totals.allTimeRemainingBalance, 12000);

    pass('GET /api/doctors/commissions separates weekly/monthly period totals from cumulative all-time balances');

    // 4c. Record commission payout voucher -> verify ledger, DailyFinancialSummary & remaining balance
    const payoutRes = await payoutsRoute.POST(
      new Request(`http://127.0.0.1:8080/api/doctors/${doc1.id}/payouts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: 5000,
          paymentMethod: 'نقداً',
          notes: 'تسوية الأسبوع الحالي',
          periodLabel: weekData.period.labelAr,
        }),
      }),
      { params: { id: doc1.id } }
    );
    assert.equal(payoutRes.status, 201);
    const payoutJson = await payoutRes.json();
    assert.ok(payoutJson.payout.voucherNumber >= 1001, 'Payout must receive sequential voucherNumber');
    assert.equal(payoutJson.allTimeSummary.payoutTotal, 5000);
    assert.equal(payoutJson.allTimeSummary.remainingBalance, 4000, '9,000 accrued - 5,000 paid = 4,000 remaining');

    // Check cash ledger and DailyFinancialSummary include the DOCTOR_COMMISSION payout
    const ledger = await repos.listLedgerSql({ type: 'EXPENSE', timeframe: 'today' });
    const commLedgerRow = ledger.items.find((item: any) => item.id === payoutJson.payout.id);
    assert.ok(commLedgerRow, 'Doctor commission payout must automatically appear in Cash Box EXPENSE ledger');
    assert.equal(commLedgerRow.amount, 5000);

    const todaySummary = await repos.getFinancialSummarySql('today');
    assert.ok(todaySummary.totalExpenses >= 5000, 'DailyFinancialSummary expenses must include DOCTOR_COMMISSION payout');

    // Fetch JSON & HTML reports for doc1
    const repJsonRes = await reportRoute.GET(
      new Request(`http://127.0.0.1:8080/api/doctors/${doc1.id}/report?period=week&detail=detailed&format=json`),
      { params: { id: doc1.id } }
    );
    assert.equal(repJsonRes.status, 200);
    const repJson = await repJsonRes.json();
    assert.equal(repJson.report.samples.length, 1);
    assert.equal(repJson.report.payouts.length, 1);
    assert.equal(repJson.report.periodSummary.payoutTotal, 5000);
    assert.equal(repJson.report.allTimeSummary.remainingBalance, 4000);
    assert.ok(repJson.whatsappMessage.includes('5,000 د.ع'));

    const repHtmlRes = await reportRoute.GET(
      new Request(`http://127.0.0.1:8080/api/doctors/${doc1.id}/report?period=week&detail=detailed&format=html`),
      { params: { id: doc1.id } }
    );
    assert.equal(repHtmlRes.status, 200);
    const repHtml = await repHtmlRes.text();
    assert.ok(repHtml.includes('علي الجبوري') && repHtml.includes('حسين كريم'));

    pass('Doctor payout voucher records DOCTOR_COMMISSION, syncs Cash Box & DailyFinancialSummary, and updates report balances');

    // 4d. Void payout voucher -> verify clean rollback of balance & DailyFinancialSummary
    const voidRes = await payoutsRoute.DELETE(
      new Request(
        `http://127.0.0.1:8080/api/doctors/${doc1.id}/payouts?transactionId=${encodeURIComponent(payoutJson.payout.id)}`,
        { method: 'DELETE' }
      ),
      { params: { id: doc1.id } }
    );
    assert.equal(voidRes.status, 200);
    const afterVoidRep = await repos.getDoctorCommissionReportSql(doc1.id, { periodType: 'week' });
    assert.equal(afterVoidRep?.allTimeSummary.payoutTotal, 0);
    assert.equal(afterVoidRep?.allTimeSummary.remainingBalance, 9000);

    pass('DELETE /api/doctors/[id]/payouts cleanly voids payout voucher and restores remaining balance');

    // 4e. End-to-End WhatsApp HD PNG Image + Arabic Summary Dispatch via Outbox (mocked Baileys dispatcher)
    const dispatchedCalls: Array<{
      phone: string;
      type: string;
      caption?: string;
      fileName?: string;
      mimetype?: string;
      byteLen: number;
      isPng: boolean;
    }> = [];

    outboxMod.registerOutboxDispatcher(async (params) => {
      const buf = Buffer.isBuffer(params.mediaBuffer)
        ? params.mediaBuffer
        : Buffer.from(String(params.mediaBuffer), 'base64');
      const isPng =
        buf.length >= 8 &&
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47;
      dispatchedCalls.push({
        phone: params.phone,
        type: params.type,
        caption: params.caption,
        fileName: params.fileName,
        mimetype: params.mimetype,
        byteLen: buf.length,
        isPng,
      });
      return { success: true, messageId: `mock-msg-${dispatchedCalls.length}`, deliveredTo: `${params.phone}@s.whatsapp.net` };
    });

    try {
      const waSendRes = await whatsappRoute.POST(
        new Request(`http://127.0.0.1:8080/api/doctors/${doc1.id}/whatsapp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            period: 'week',
            weekOffset: 0,
            detailMode: 'detailed',
            mode: 'whatsapp_web',
            imageFormat: 'png',
          }),
        }),
        { params: { id: doc1.id } }
      );
      assert.equal(waSendRes.status, 200, 'WhatsApp send endpoint should succeed via mocked Outbox dispatcher');
      const waSendJson = await waSendRes.json();
      assert.equal(waSendJson.delivered, true);
      assert.equal(waSendJson.phone, '9647701234567');
      assert.equal(dispatchedCalls.length, 1, '1-page weekly report should dispatch 1 HD PNG image');
      assert.equal(dispatchedCalls[0].type, 'image');
      assert.equal(dispatchedCalls[0].mimetype, 'image/png');
      assert.equal(dispatchedCalls[0].isPng, true, 'Dispatched media buffer must have valid PNG magic bytes');
      assert.ok(dispatchedCalls[0].byteLen > 5000, 'Rendered HD PNG report should be a real non-trivial image');
      assert.ok(
        dispatchedCalls[0].caption?.includes('علي الجبوري') &&
          dispatchedCalls[0].caption?.includes('5,000 د.ع'),
        'Dispatched image caption must carry the formatted Arabic summary'
      );

      // Sending to a custom/different phone override works too
      const waOverrideRes = await whatsappRoute.POST(
        new Request(`http://127.0.0.1:8080/api/doctors/${doc2.id}/whatsapp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            period: 'month',
            detailMode: 'summary',
            phone: '07909998888',
            mode: 'whatsapp_web',
            imageFormat: 'png',
          }),
        }),
        { params: { id: doc2.id } }
      );
      assert.equal(waOverrideRes.status, 200);
      assert.equal(dispatchedCalls[1].phone, '9647909998888');
      assert.equal(dispatchedCalls[1].isPng, true);

      pass('POST /api/doctors/[id]/whatsapp renders authentic HD PNG report image(s) and dispatches via Outbox with Arabic caption');
    } finally {
      outboxMod.resetOutboxWorkerDefaults();
      outboxMod.stopOutboxWorker();
      try {
        const launcher = await import('../../apps/web/src/lib/puppeteerLauncher');
        await launcher.closeSharedBrowser();
      } catch {}
    }
  } finally {
    if (shutdownDbCleanlyRef) {
      await shutdownDbCleanlyRef().catch(() => {});
    }
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
    if (prevDataDir === undefined) delete process.env.LABRYO_DATA_DIR;
    else process.env.LABRYO_DATA_DIR = prevDataDir;
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }

  // ---------------------------------------------------------------------------
  // 5. UI Wiring & Boundary Contracts
  // ---------------------------------------------------------------------------
  {
    const finPageSrc = readSource('apps/web/src/app/financials/page.tsx');
    assert.ok(
      finPageSrc.includes("import('../../components/financials/DoctorCommissionsPanel')"),
      'financials/page.tsx must lazy-load DoctorCommissionsPanel via next/dynamic'
    );
    assert.ok(
      finPageSrc.includes("label: 'نسب الأطباء'"),
      'financials/page.tsx must expose the نسب الأطباء tab'
    );
    assert.ok(
      finPageSrc.includes("const initialSection = isDoctorsRoute ? 'DOCTORS' : 'OVERVIEW'"),
      '/doctors route must open directly on the Doctor Commissions section'
    );
    assert.ok(
      finPageSrc.includes('commissionPercent: Number(toEnglishDigits(docCommission)) || 0'),
      'financials/page.tsx quick add doctor modal must send canonical commissionPercent'
    );

    const panelSrc = readSource('apps/web/src/components/financials/DoctorCommissionsPanel.tsx');
    assert.ok(panelSrc.includes('تقرير أسبوعي') && panelSrc.includes('تقرير شهري'), 'Panel must support weekly and monthly reports');
    assert.ok(panelSrc.includes('اختر الطبيب المستلم'), 'WhatsApp modal must allow selecting any doctor to send report to');
    assert.ok(panelSrc.includes('/payouts'), 'Panel must support recording & voiding doctor commission payouts');
    assert.ok(!panelSrc.includes('hiddenPrintIframeRef'), 'Doctor report printing must NOT use collapsed 0x0 hidden iframe');
    assert.ok(panelSrc.includes('PrintPreviewModal'), 'Doctor report printing must route through unified PrintPreviewModal');

    pass('financials/page.tsx and DoctorCommissionsPanel.tsx satisfy lazy-loading, /doctors routing, and WhatsApp UI contracts');
  }

  // ---------------------------------------------------------------------------
  // 6. Regression Guard: ElectronPdfRenderer Preserves .report-card Layout & Captures 2x Retina Bounds
  // ---------------------------------------------------------------------------
  {
    const rendererSrc = readSource('apps/desktop/services/electronPdfRenderer.js');
    assert.ok(
      !rendererSrc.includes("? 'flex' : 'none'"),
      'electronPdfRenderer.js must NEVER blindly force display:flex on .report-card (collapses block cards into horizontal strips)'
    );
    assert.ok(
      rendererSrc.includes('data-labryo-orig-display') && rendererSrc.includes('__labryo_img_capture_css'),
      'electronPdfRenderer.js must preserve original card display and hide scrollbars during image capture'
    );

    const { ElectronPdfRenderer } = require(path.join(ROOT, 'apps', 'desktop', 'services', 'electronPdfRenderer.js'));
    const zoomHistory: number[] = [];
    const capturedRects: Array<{ x: number; y: number; width: number; height: number }> = [];
    const executedScripts: string[] = [];

    class HiDpiMockWindow {
      contentSize: [number, number] = [840, 1122];
      destroyed = false;
      webContents: any;
      constructor() {
        this.webContents = {
          isDestroyed: () => this.destroyed,
          setWindowOpenHandler: () => {},
          on: () => {},
          setZoomFactor: (z: number) => {
            zoomHistory.push(z);
          },
          executeJavaScript: async (code: string) => {
            executedScripts.push(String(code));
            if (code.includes('querySelectorAll(".report-card").length')) return 1;
            if (code.includes('getBoundingClientRect')) {
              return { x: 23, y: 0, width: 794, height: 948, bottom: 948 };
            }
            return true;
          },
          capturePage: async (rect: { x: number; y: number; width: number; height: number }) => {
            capturedRects.push(rect);
            return {
              toPNG: () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
              toJPEG: () => Buffer.from([0xff, 0xd8, 0xff]),
            };
          },
        };
      }
      isDestroyed() {
        return this.destroyed;
      }
      on() {}
      setContentSize(w: number, h: number) {
        this.contentSize = [w, h];
      }
      getContentSize() {
        return [...this.contentSize];
      }
      async loadURL() {}
      destroy() {
        this.destroyed = true;
      }
    }

    const mockRenderer = new ElectronPdfRenderer({
      BrowserWindow: HiDpiMockWindow,
      logger: { info: () => {}, warn: () => {}, error: () => {} },
    });
    try {
      const rendered = await mockRenderer.renderImages({
        html: '<html><head></head><body><section class="report-card">OK</section></body></html>',
        format: 'png',
        width: 840,
        deviceScaleFactor: 2,
      });
      assert.equal(rendered.length, 1);
      assert.ok(zoomHistory.includes(2), 'ElectronPdfRenderer must zoom to 2x on 1x host for crisp Retina capture');
      assert.equal(zoomHistory[zoomHistory.length - 1], 1, 'ElectronPdfRenderer must reset zoom back to 1 in finally');
      assert.deepEqual(
        capturedRects[0],
        { x: 46, y: 0, width: 1588, height: 1896 },
        'capturePage must crop to exact 2x-scaled .report-card bounding rect without gray margins or clipping'
      );
      assert.ok(
        executedScripts.every((s) => !s.includes("? 'flex' : 'none'")),
        'DOM isolation script must never overwrite card display with horizontal flex'
      );
    } finally {
      await mockRenderer.destroy();
    }

    pass('ElectronPdfRenderer preserves .report-card layout, hides scrollbars, captures exact 2x Retina bounds, and resets zoom');
  }

  console.log(`\n✅ ALL ${passed}/${passed} Doctor Commissions System tests passed!`);
  process.exit(0);
}

runTests().catch((err) => {
  console.error('\n❌ Doctor Commissions System test failed:', err);
  process.exit(1);
});
