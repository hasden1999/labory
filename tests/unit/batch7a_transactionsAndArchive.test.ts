import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..', '..');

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
  console.log('======================================================================');
  console.log('🛡️  BATCH 7A ATOMIC TRANSACTIONS, REVERSALS & DELETED ARCHIVE SUITE');
  console.log('======================================================================\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-batch7a-'));
  const dbPath = path.join(tmpDir, 'lab.db');
  const prevDbUrl = process.env.DATABASE_URL;
  const prevDataDir = process.env.LABRYO_DATA_DIR;
  let shutdownDbCleanlyRef: (() => Promise<void>) | null = null;

  try {
    pushSchemaToTempDb(dbPath);
    process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=10000`;
    process.env.LABRYO_DATA_DIR = tmpDir;

    const prismaMod = await import('../../apps/web/src/lib/prisma');
    shutdownDbCleanlyRef = prismaMod.shutdownDbCleanly;
    await prismaMod.initDbWAL();

    const repos = await import('../../apps/web/src/lib/repos');
    const deletedRoute = await import('../../apps/web/src/app/api/archive/deleted/route');
    const restoreRoute = await import('../../apps/web/src/app/api/archive/restore/route');
    const client = await repos.ensureDbReady();

    // Seed baseline tests & panel
    await client.testCatalog.createMany({
      data: [
        { id: 't-7a-cbc', code: 'CBC', name: 'Complete Blood Count', category: 'Hematology', price: 15000, costEstimate: 3000, active: true },
        { id: 't-7a-fbs', code: 'FBS', name: 'Fasting Blood Sugar', category: 'Biochemistry', price: 15000, costEstimate: 2000, active: true },
        { id: 't-7a-tsh', code: 'TSH', name: 'Thyroid Stimulating Hormone', category: 'Hormones', price: 20000, costEstimate: 4000, active: true },
      ],
    });
    await client.testPanel.create({
      data: { id: 'pnl-7a-1', name: 'Basic Panel', price: 30000 },
    });

    // ------------------------------------------------------------------
    // 1. AUD-59: Concurrent TOCTOU Settlement Race Protection
    // ------------------------------------------------------------------
    console.log('▶ [1/7] Testing AUD-59 concurrent TOCTOU debtor settlement race...');
    const unpaidSample = await repos.createSampleSql({
      patient: { name: 'مريض سباق التسوية', age: 34, gender: 'ذكر', phone: '07701112233' },
      testIds: ['t-7a-cbc', 't-7a-fbs'], // 30,000 total
      paidAmount: 0,
      paymentMethod: 'آجل',
    });
    const patDebtor = await client.debtor.findUnique({ where: { patientId: unpaidSample.patientId } });
    assert.ok(patDebtor, 'Unpaid sample must create patient Debtor');

    const raceResults = await Promise.allSettled([
      repos.settleAllDebtorSql(patDebtor.id, { paymentMethod: 'نقداً' }),
      repos.settleAllDebtorSql(patDebtor.id, { paymentMethod: 'نقداً' }),
      repos.settleAllDebtorSql(patDebtor.id, { paymentMethod: 'نقداً' }),
    ]);

    const fulfilled = raceResults.filter((r) => r.status === 'fulfilled');
    const rejected = raceResults.filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 1, `Exactly 1 concurrent settlement must succeed, got ${fulfilled.length}`);
    assert.equal(rejected.length, 2, `The other 2 concurrent settlements must fail cleanly, got ${rejected.length}`);

    const debtPayTxs = await client.financialTransaction.findMany({
      where: { debtorId: patDebtor.id, type: 'DEBT_PAYMENT' },
    });
    assert.equal(debtPayTxs.length, 1, 'Exactly ONE DEBT_PAYMENT voucher must exist after concurrent race');
    assert.equal(Number(debtPayTxs[0].amount), 30000);

    const stmtAfterSettle = await repos.getDebtorStatementSql(patDebtor.id);
    assert.equal(stmtAfterSettle.summary.remainingBalance, 0, 'Remaining balance must be exactly 0');

    // Verify follow-up unpaid visit on the same patient is NOT double-credited by prior settlement
    await repos.createSampleSql({
      patientId: unpaidSample.patientId,
      testIds: ['t-7a-tsh'], // 20,000 unpaid
      paidAmount: 0,
      paymentMethod: 'آجل',
      allowDuplicate: true,
    });
    const stmtSecondVisit = await repos.getDebtorStatementSql(patDebtor.id);
    assert.equal(
      stmtSecondVisit.summary.remainingBalance,
      20000,
      'Subsequent unpaid sample must show exact 20,000 balance (no double-crediting)'
    );
    console.log('   ✅ AUD-59 verified (1/3 concurrent settle won, 0 double vouchers, exact balance)');

    // ------------------------------------------------------------------
    // 2. AUD-20: Soft-Disable Preservation (Zero ON DELETE CASCADE Wipe)
    // ------------------------------------------------------------------
    console.log('▶ [2/7] Testing AUD-20 soft-disable preservation for Inventory, Doctor, Staff & Device...');
    // 2a. Inventory item + lot + transaction + recipe
    const invItem = await repos.addInventoryItemSql({
      name: 'كاشف غلوكوز اختباري',
      category: 'كيمياء',
      quantity: 3,
      testsPerPack: 100,
      unit: 'عبوة',
      lotNumber: 'LOT-7A-01',
      costPerUnit: 15000,
    });
    await repos.upsertTestReagentRecipeSql({
      testId: 't-7a-fbs',
      inventoryItemId: invItem.id,
      quantityPerTest: 1,
    });
    assert.equal(await repos.deleteInventoryItemSql(invItem.id), true);
    assert.equal(await repos.deleteInventoryItemSql(invItem.id), false, 'Repeated soft-disable must return false');
    const invRowAfter = await client.inventoryItem.findUnique({
      where: { id: invItem.id },
      include: { lots: true, transactions: true, recipes: true },
    });
    assert.ok(invRowAfter, 'Soft-disabled InventoryItem must stay in SQLite');
    assert.equal(invRowAfter.isActive, false);
    assert.ok(invRowAfter.lots.length >= 1, 'InventoryLot history must NOT be wiped by CASCADE');
    assert.ok(invRowAfter.transactions.length >= 1, 'InventoryTransaction history must NOT be wiped');
    assert.ok(invRowAfter.recipes.length >= 1, 'TestReagentRecipe must NOT be wiped');
    assert.ok(!(await repos.listInventoryItemsSql()).some((x) => x.id === invItem.id), 'Active inventory list must hide soft-disabled item');

    // 2b. Referring doctor + linked sample
    const doc = await repos.createDoctorSql({ name: 'د. سلمى الجبوري', specialty: 'باطنية', commissionPercent: 10 });
    const docSample = await repos.createSampleSql({
      patient: { name: 'مريض إحالة طبيب', age: 40, gender: 'أنثى' },
      doctorId: doc.id,
      testIds: ['t-7a-cbc'],
      paidAmount: 15000,
    });
    assert.equal(await repos.deleteDoctorSql(doc.id), true);
    assert.equal(await repos.deleteDoctorSql(doc.id), false, 'Repeated doctor disable must return false');
    const docAfter = await client.referringDoctor.findUnique({ where: { id: doc.id } });
    assert.ok(docAfter && docAfter.isActive === false, 'ReferringDoctor must be soft-disabled');
    const linkedSampleAfter = await client.sample.findUnique({ where: { id: docSample.id } });
    assert.equal(linkedSampleAfter?.doctorId, doc.id, 'Historical Sample.doctorId must remain intact');
    assert.ok(!(await repos.getDoctorsLiteSql()).some((d) => d.id === doc.id), 'Active doctor dropdown must hide soft-disabled doctor');

    // 2c. Staff + PIN + Session
    const staff = await repos.addStaffMemberSql({
      name: 'فني مختبر تجريبي',
      username: 'tech_7a',
      password: 'TechPass!7A',
      pin: '4829',
      role: 'TECHNICIAN',
    });
    await client.session.create({
      data: {
        id: 'sess-7a-1',
        userId: staff.id,
        userName: staff.name,
        role: staff.role,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    assert.equal(await repos.deleteStaffMemberSql(staff.id), true);
    assert.equal(await repos.deleteStaffMemberSql(staff.id), false);
    const staffAfter = await client.staff.findUnique({ where: { id: staff.id } });
    assert.ok(staffAfter && staffAfter.active === false, 'Staff must be soft-disabled, never hard-deleted');
    assert.equal(
      await client.session.count({ where: { userId: staff.id, revokedAt: null } }),
      0,
      'All active sessions must be atomically revoked'
    );
    const pinKvAfter = await client.systemKV.findUnique({ where: { key: `staff:pin:${staff.id}` } });
    assert.equal(pinKvAfter, null, 'Staff PIN KV must be atomically cleared');

    // 2d. LabDevice + DeviceTestMapping
    const device = await repos.createDeviceSql({
      name: 'Mindray 7A Test',
      brand: 'Mindray',
      model: 'BC-30s',
      protocol: 'HL7_V2',
    });
    await repos.addDeviceMappingSql(device.id, {
      deviceTestCode: 'WBC',
      testCatalogId: 't-7a-cbc',
    });
    assert.equal(await repos.deleteDeviceSql(device.id), true);
    assert.equal(await repos.deleteDeviceSql(device.id), false);
    const devAfter = await client.labDevice.findUnique({
      where: { id: device.id },
      include: { mappings: true },
    });
    assert.ok(devAfter && devAfter.isActive === false && devAfter.status === 'OFFLINE');
    assert.equal(devAfter.mappings.length, 1, 'DeviceTestMapping must NOT be wiped by CASCADE');
    assert.ok(!(await repos.listDevicesSql()).some((d) => d.id === device.id), 'Active devices list must hide soft-disabled device');
    console.log('   ✅ AUD-20 soft-disable preservation verified across all 4 operational entities');

    // ------------------------------------------------------------------
    // 3. AUD-20 & AUD-103: Immutable Accounting Reversals (No FT Delete)
    // ------------------------------------------------------------------
    console.log('▶ [3/7] Testing AUD-20/103 immutable accounting reversals & sequential vouchers...');
    const summaryBeforeExp = await repos.getFinancialSummarySql('today');
    const exp = await repos.createExpenseSql({
      description: 'قرطاسية اختبارية',
      amount: 12000,
      category: 'مصاريف تشغيلية',
      paymentMethod: 'نقداً',
    });
    const summaryWithExp = await repos.getFinancialSummarySql('today');
    assert.equal(summaryWithExp.totalExpenses, summaryBeforeExp.totalExpenses + 12000);

    assert.equal(await repos.deleteExpenseSql(exp.id), true);
    const origExpFt = await client.financialTransaction.findUnique({ where: { id: `ft-exp-${exp.id}` } });
    const voidExpFt = await client.financialTransaction.findUnique({ where: { id: `ft-void-exp-${exp.id}` } });
    assert.ok(origExpFt, 'Original EXPENSE FinancialTransaction must remain immutable');
    assert.ok(voidExpFt && voidExpFt.type === 'EXPENSE_VOID', 'Immutable EXPENSE_VOID reversal must be appended');
    assert.ok(
      Number(voidExpFt.voucherNumber) > Number(origExpFt.voucherNumber),
      'Reversal voucherNumber must be strictly monotonic'
    );
    const summaryAfterExpVoid = await repos.getFinancialSummarySql('today');
    assert.equal(
      summaryAfterExpVoid.totalExpenses,
      summaryBeforeExp.totalExpenses,
      'DailyFinancialSummary expenses must net back to exact pre-expense value'
    );

    // Doctor commission payout reversal (re-enable doc briefly or payout on existing doc)
    const payoutRes = await repos.recordDoctorCommissionPayoutSql(doc.id, {
      amount: 1500,
      paymentMethod: 'نقداً',
      notes: 'صرف اختبار 7A',
    });
    const voidCommRes = await repos.deleteDoctorCommissionPayoutSql(doc.id, payoutRes.payout.id);
    assert.equal(voidCommRes.deleted, true);
    assert.equal(
      (await repos.deleteDoctorCommissionPayoutSql(doc.id, payoutRes.payout.id)).deleted,
      false,
      'Cannot double-void the same commission payout'
    );
    const origCommFt = await client.financialTransaction.findUnique({ where: { id: payoutRes.payout.id } });
    const voidCommFt = await client.financialTransaction.findUnique({
      where: { id: `ft-void-comm-${payoutRes.payout.id}` },
    });
    assert.ok(origCommFt && voidCommFt && voidCommFt.type === 'COMMISSION_VOID');
    assert.ok(Number(voidCommFt.voucherNumber) > Number(origCommFt.voucherNumber));
    const docRepAfterVoid = await repos.getDoctorCommissionReportSql(doc.id, { periodType: 'month' });
    assert.equal(docRepAfterVoid?.allTimeSummary.payoutTotal, 0, 'Voided payout must net to 0');

    // Payment reduction on sample -> REFUND reversal (never deletes INCOME_SAMPLE)
    const beforeReduceCount = await client.financialTransaction.count({
      where: { sampleId: docSample.id, type: 'INCOME_SAMPLE' },
    });
    const reducedSample = await repos.updateSampleSql(docSample.id, { paidAmount: 10000 });
    assert.equal(reducedSample?.paidAmount, 10000);
    assert.equal(
      await client.financialTransaction.count({ where: { sampleId: docSample.id, type: 'INCOME_SAMPLE' } }),
      beforeReduceCount,
      'Reducing paidAmount must NEVER delete prior INCOME_SAMPLE rows'
    );
    const refundFt = await client.financialTransaction.findFirst({
      where: { sampleId: docSample.id, type: 'REFUND' },
    });
    assert.ok(refundFt && Number(refundFt.amount) === 5000, 'Reducing paidAmount by 5000 must append REFUND of 5000');
    console.log('   ✅ AUD-20/103 immutable accounting reversals verified (Expense, Commission, Payment reduction)');

    // ------------------------------------------------------------------
    // 4. AUD-60, AUD-98 & AUD-20: DEBT DebtRecord, Single-Tx targetStatus, Resulted Test Soft-Cancel
    // ------------------------------------------------------------------
    console.log('▶ [4/7] Testing AUD-60/98/20 addSampleTests DEBT record, atomic targetStatus & resulted test soft-cancel...');
    const testSample = await repos.createSampleSql({
      patient: { name: 'مريض فحوصات 7A', age: 29, gender: 'ذكر' },
      testIds: ['t-7a-cbc', 't-7a-fbs'], // 30,000 fully paid
      paidAmount: 30000,
    });
    const afterAddDebt = await repos.addSampleTestsSql(testSample.id, {
      testIds: ['t-7a-tsh'], // +20,000 on DEBT
      paymentMode: 'DEBT',
    });
    assert.equal(afterAddDebt.remainingAmount, 20000);
    assert.ok(Array.isArray(afterAddDebt.tubes) && afterAddDebt.tubes.length >= 1, 'Tubes must be synced atomically');
    const addedDebtRec = await client.debtRecord.findFirst({
      where: { sampleId: testSample.id, type: 'DEBT', amount: 20000 },
    });
    assert.ok(addedDebtRec, 'AUD-60: addSampleTestsSql(DEBT) must atomically create DebtRecord');

    // Save result + explicit targetStatus in ONE atomic transaction
    const fbsRow = afterAddDebt.tests.find((t: any) => t.testId === 't-7a-fbs');
    const savedRes = await repos.saveSampleResultsSql(testSample.id, {
      results: [{ sampleTestId: fbsRow.id, resultValue: '104' }],
      targetStatus: 'IN_PROGRESS',
    });
    assert.equal(savedRes.status, 'IN_PROGRESS');

    // Removing a resulted SampleTest must SOFT-CANCEL (preserve row + resultValue in DB!)
    const afterCancelTest = await repos.removeSampleTestSql(testSample.id, fbsRow.id);
    assert.ok(!afterCancelTest.tests.some((t: any) => t.id === fbsRow.id), 'Cancelled test must be excluded from active tests');
    const dbFbsAfterCancel = await client.sampleTest.findUnique({ where: { id: fbsRow.id } });
    assert.ok(dbFbsAfterCancel, 'Resulted SampleTest row must NEVER be hard-deleted');
    assert.equal(dbFbsAfterCancel.status, 'CANCELLED');
    assert.equal(dbFbsAfterCancel.resultValue, '104', 'Forensic resultValue must be preserved on CANCELLED row');

    // Removing an unresulted test from a fully paid sample appends overpayment REFUND voucher
    const paidSingleSample = await repos.createSampleSql({
      patient: { name: 'مريض استرداد فحص', age: 25, gender: 'أنثى' },
      testIds: ['t-7a-cbc', 't-7a-fbs'], // 30,000 paid
      paidAmount: 30000,
    });
    const unresultedFbs = paidSingleSample.tests.find((t: any) => t.testId === 't-7a-fbs');
    const afterRemoveOverpaid = await repos.removeSampleTestSql(paidSingleSample.id, unresultedFbs.id);
    assert.equal(afterRemoveOverpaid.paidAmount, 15000);
    const overpayRefundFt = await client.financialTransaction.findFirst({
      where: { sampleId: paidSingleSample.id, type: 'REFUND', amount: 15000 },
    });
    assert.ok(overpayRefundFt, 'Removing test from fully paid sample must record overpayment REFUND voucher');
    console.log('   ✅ AUD-60/98/20 verified (DEBT record, atomic targetStatus, soft-cancel & overpayment refund)');

    // ------------------------------------------------------------------
    // 5. AUD-57 & AUD-99: Atomic Currency Conversion + Settings.currency
    // ------------------------------------------------------------------
    console.log('▶ [5/7] Testing AUD-57 atomic catalog currency conversion...');
    const convRes = await repos.convertAllTestPricesSql('$', 1 / 1500);
    assert.equal(convRes.currency, '$');
    assert.ok(convRes.updatedTests >= 3 && convRes.updatedPanels >= 1);
    const settingsAfterConv = await repos.getSettingsSql();
    assert.equal(settingsAfterConv.currency, '$', 'Settings.currency must update atomically with prices');
    const cbcUsd = await client.testCatalog.findUnique({ where: { id: 't-7a-cbc' } });
    assert.equal(Number(cbcUsd?.price), 10, '15,000 IQD / 1500 = $10');
    // Convert back to IQD so subsequent financial checks remain clean
    await repos.convertAllTestPricesSql('د.ع', 1500);
    assert.equal((await repos.getSettingsSql()).currency, 'د.ع');
    console.log('   ✅ AUD-57 atomic bulk currency conversion verified');

    // ------------------------------------------------------------------
    // 6. AUD-62: Deleted Archive Listing, Atomic Restore & Financial Parity + Audit Chain
    // ------------------------------------------------------------------
    console.log('▶ [6/7] Testing AUD-62 Deleted Archive APIs, atomic restore & DailyFinancialSummary parity...');
    const revBeforeDelete = (await repos.getFinancialSummarySql('today')).income;
    const sampleCountBeforeDelete = (await repos.getFinancialSummarySql('today')).sampleCount;

    const restorableSample = await repos.createSampleSql({
      patient: { name: 'مريض سلة المحذوفات', age: 45, gender: 'ذكر', phone: '07801239876' },
      testIds: ['t-7a-cbc'], // 15,000 paid
      paidAmount: 15000,
    });
    const revAfterCreate = (await repos.getFinancialSummarySql('today')).income;
    assert.equal(revAfterCreate, revBeforeDelete + 15000);

    // Soft-delete patient (cascading soft-delete + REFUND reversal on sample)
    assert.equal(await repos.deletePatientSql(restorableSample.patientId), true);
    const revAfterDelete = (await repos.getFinancialSummarySql('today')).income;
    const cntAfterDelete = (await repos.getFinancialSummarySql('today')).sampleCount;
    assert.equal(revAfterDelete, revBeforeDelete, 'Deleting patient must reverse paid sample revenue in DailyFinancialSummary');
    assert.equal(cntAfterDelete, sampleCountBeforeDelete, 'Deleting patient must decrement DailyFinancialSummary sampleCount');

    // Call GET /api/archive/deleted (single-user loopback = OWNER)
    const deletedRes = await deletedRoute.GET(
      new Request('http://127.0.0.1:8080/api/archive/deleted', {
        method: 'GET',
        headers: { host: '127.0.0.1:8080' },
      })
    );
    assert.equal(deletedRes.status, 200);
    const deletedJson = (await deletedRes.json()) as any;
    assert.ok(deletedJson.items.patients.some((p: any) => p.id === restorableSample.patientId), 'Deleted patient must appear in archive');
    assert.ok(deletedJson.items.samples.some((s: any) => s.id === restorableSample.id), 'Deleted sample must appear in archive');
    assert.ok(deletedJson.items.inventory.some((i: any) => i.id === invItem.id), 'Disabled inventory item must appear in archive');
    assert.ok(deletedJson.items.doctors.some((d: any) => d.id === doc.id), 'Disabled doctor must appear in archive');
    assert.ok(deletedJson.items.staff.some((st: any) => st.id === staff.id), 'Disabled staff must appear in archive');
    assert.ok(deletedJson.items.devices.some((dv: any) => dv.id === device.id), 'Disabled device must appear in archive');

    // Restore Patient + Sample atomically via POST /api/archive/restore
    const restorePatRes = await restoreRoute.POST(
      new Request('http://127.0.0.1:8080/api/archive/restore', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityType: 'PATIENT', id: restorableSample.patientId, restoreSamples: true }),
      })
    );
    assert.equal(restorePatRes.status, 200);
    const restorePatJson = (await restorePatRes.json()) as any;
    assert.equal(restorePatJson.restored, true);
    assert.ok(restorePatJson.restoredSampleIds.includes(restorableSample.id));

    const revAfterRestore = (await repos.getFinancialSummarySql('today')).income;
    const cntAfterRestore = (await repos.getFinancialSummarySql('today')).sampleCount;
    assert.equal(revAfterRestore, revAfterCreate, 'Restoring patient+sample must restore DailyFinancialSummary revenue to exact dinar');
    assert.equal(cntAfterRestore, sampleCountBeforeDelete + 1, 'Restoring sample must restore DailyFinancialSummary sampleCount');

    // Restore operational entities too
    for (const [entityType, id] of [
      ['INVENTORY', invItem.id],
      ['DOCTOR', doc.id],
      ['STAFF', staff.id],
      ['DEVICE', device.id],
    ] as const) {
      const r = await restoreRoute.POST(
        new Request('http://127.0.0.1:8080/api/archive/restore', {
          method: 'POST',
          headers: { host: '127.0.0.1:8080', 'Content-Type': 'application/json' },
          body: JSON.stringify({ entityType, id }),
        })
      );
      assert.equal(r.status, 200, `Restoring ${entityType} must return 200`);
    }
    assert.ok((await repos.listInventoryItemsSql()).some((x) => x.id === invItem.id), 'Restored inventory must reappear');
    assert.ok((await repos.getDoctorsLiteSql()).some((d) => d.id === doc.id), 'Restored doctor must reappear');
    assert.ok((await repos.listDevicesSql()).some((d) => d.id === device.id), 'Restored device must reappear');

    // Verify cryptographic AuditLog hash chain stayed 100% valid across every single tx
    const chainCheck = await repos.verifyAuditLogChainSql();
    assert.equal(chainCheck.valid, true, `AuditLog hash chain must remain valid: ${JSON.stringify(chainCheck)}`);
    assert.ok(chainCheck.chainedRows >= 15, `Expected >= 15 chained audit entries, got ${chainCheck.chainedRows}`);
    console.log(`   ✅ AUD-62 verified (archive list + atomic restore + 100% financial parity + ${chainCheck.chainedRows} valid chained audits)`);

    // ------------------------------------------------------------------
    // 7. AUD-99: Static Audit — Zero Unbounded Interactive $transaction Calls
    // ------------------------------------------------------------------
    console.log('▶ [7/7] Verifying AUD-99 explicit transaction timeout options across all repos...');
    const repoDir = path.join(ROOT, 'apps', 'web', 'src', 'lib', 'repos');
    const repoFiles = fs.readdirSync(repoDir).filter((f) => f.endsWith('.ts'));
    const unboundedTxCalls: string[] = [];
    for (const file of repoFiles) {
      const src = fs.readFileSync(path.join(repoDir, file), 'utf8');
      const needle = 'client.$transaction(';
      let idx = 0;
      while ((idx = src.indexOf(needle, idx)) !== -1) {
        const lineNum = src.slice(0, idx).split('\n').length;
        // Walk balanced parentheses from the opening `(` of `client.$transaction(`
        let depth = 0;
        let endIdx = idx + needle.length - 1;
        let inSingle = false;
        let inDouble = false;
        let inBacktick = false;
        for (let p = idx + needle.length - 1; p < src.length; p++) {
          const ch = src[p];
          const prev = p > 0 ? src[p - 1] : '';
          if (ch === "'" && !inDouble && !inBacktick && prev !== '\\') inSingle = !inSingle;
          else if (ch === '"' && !inSingle && !inBacktick && prev !== '\\') inDouble = !inDouble;
          else if (ch === '`' && !inSingle && !inDouble && prev !== '\\') inBacktick = !inBacktick;
          else if (!inSingle && !inDouble && !inBacktick) {
            if (ch === '(') depth += 1;
            else if (ch === ')') {
              depth -= 1;
              if (depth === 0) {
                endIdx = p;
                break;
              }
            }
          }
        }
        const tail = src.slice(Math.max(idx, endIdx - 120), endIdx + 1);
        if (
          !tail.includes('SQLITE_TX_OPTIONS') &&
          !tail.includes('BULK_CATALOG_TX_OPTIONS') &&
          !tail.includes('timeout:')
        ) {
          unboundedTxCalls.push(`${file}:${lineNum}`);
        }
        idx += needle.length;
      }
    }
    assert.deepEqual(
      unboundedTxCalls,
      [],
      `All repo $transaction calls must configure explicit timeout options; missing: ${unboundedTxCalls.join(', ')}`
    );
    console.log('   ✅ AUD-99 verified (0 unbounded $transaction calls across all repositories)');

    console.log('\n✅ ALL 7/7 Batch 7A Atomic Transactions, Reversals & Archive tests passed!');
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
}

runTests().catch((err) => {
  console.error('\n❌ Batch 7A test failed:', err);
  process.exit(1);
});
