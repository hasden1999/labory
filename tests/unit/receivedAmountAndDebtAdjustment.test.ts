/**
 * Unit & Isolated SQLite Regression Suite for Received Amount & Debt Adjustment:
 * - Creating samples with full, partial, and zero received amounts (from `/` main workspace)
 * - Reducing `paidAmount` on an already-paid sample via `updateSampleSql` (from `/` or `/patients`)
 *   and verifying atomic sync across `Sample`, `FinancialTransaction`, `DailyFinancialSummary`,
 *   `Debtor`, `DebtRecord`, `listSamplesSql({ debtOnly: true })`, and `getDebtorsSummarySql`
 * - Clamping overpayment (`paidAmount > netTotal`) so cashbox is never inflated
 * - Re-paying debt partially via `paySampleRemainingSql` and settling in full
 * - UI contracts: discount percentage presets removed from `UnifiedActionBar.tsx`,
 *   direct `المستلم:` + `بعد الخصم:` inputs present, and `/patients` dual-mode payment modal
 *
 * Strictly isolated inside `os.tmpdir()` — never touches production `apps/web/prisma/lab.db`.
 *
 * Run with: npx tsx tests/unit/receivedAmountAndDebtAdjustment.test.ts
 */

import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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

  console.log('🧪 Running Received Amount & Debt Adjustment Regression Suite...\n');

  // 1. UI contract assertions
  const actionBarSrc = readSource('apps/web/src/widgets/unified-workspace/ui/UnifiedActionBar.tsx');
  assert.ok(
    !actionBarSrc.includes('[0, 10, 20, 25, 50, 100]'),
    'Discount percentage preset buttons must be removed from UnifiedActionBar.tsx'
  );
  assert.ok(
    actionBarSrc.includes('id="labryo-paid-amount-input"') && actionBarSrc.includes('المستلم:'),
    'UnifiedActionBar.tsx must render the received amount input (المستلم:)'
  );
  assert.ok(
    actionBarSrc.includes('id="labryo-net-price-input"') && actionBarSrc.includes('بعد الخصم:'),
    'UnifiedActionBar.tsx must preserve the direct post-discount net price input (بعد الخصم:)'
  );
  pass('UnifiedActionBar UI contract: presets removed, received amount + post-discount kept');

  const patientsSrc = readSource('apps/web/src/app/patients/page.tsx');
  assert.ok(
    patientsSrc.includes("payModalMode === 'ADD_PAYMENT'") && patientsSrc.includes("setPayModalMode('SET_PAID')"),
    'patients/page.tsx must support both ADD_PAYMENT and SET_PAID modes'
  );
  assert.ok(
    !patientsSrc.includes('Fallback to sample PATCH if /pay is unavailable'),
    'patients/page.tsx must NOT silently catch /pay errors and add to old paidAmount via PATCH'
  );
  pass('Patients page modal contract: dual mode without additive /pay fallback bug');

  // 2. Real isolated SQLite integration tests
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-pay-adjust-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const dbUrl = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000`;

  pushSchemaToTempDb(dbPath);

  process.env.DATABASE_URL = dbUrl;
  process.env.LABRYO_SQLITE_PRIMARY = '1';
  process.env.LABRYO_DATA_DIR = tmpDir;

  const prismaMod = await import('../../apps/web/src/lib/prisma');
  const { ensureDbReady, createSampleSql, updateSampleSql, listSamplesSql } = await import(
    '../../apps/web/src/lib/repos'
  );
  const {
    getFinancialSummarySql,
    getDebtorsSummarySql,
    paySampleRemainingSql,
  } = await import('../../apps/web/src/lib/repos/financialRepo');

  try {
    await prismaMod.initDbWAL();
    const client = await ensureDbReady();

    // Seed a test catalog item priced at 50,000 IQD
    await client.testCatalog.create({
      data: {
        id: 't-pay-test-50k',
        code: 'PAY50K',
        name: 'Payment Test Panel',
        category: 'Biochemistry',
        price: 50000,
        active: true,
      },
    });

    // Case A: Sample created as fully paid (50,000), then owner lowers received amount to 20,000
    const s1 = await createSampleSql({
      patientName: 'علي حسين اختبار الدفع',
      patientGender: 'MALE',
      patientAge: '30',
      testIds: ['t-pay-test-50k'],
      priceTotal: 50000,
      discount: 0,
      paidAmount: 50000,
      paymentMethod: 'CASH',
    });

    assert.strictEqual(s1.paidAmount, 50000);
    assert.strictEqual(s1.remainingAmount, 0);
    assert.strictEqual(s1.paymentStatus, 'PAID');

    // Adjust received amount down to 20,000 (creates 30,000 debt)
    const s1Lowered = await updateSampleSql(s1.id, {
      paidAmount: 20000,
      paymentMethod: 'CASH',
    });
    assert.ok(s1Lowered, 'Updated sample must be returned');
    assert.strictEqual(s1Lowered.paidAmount, 20000);
    assert.strictEqual(s1Lowered.remainingAmount, 30000);
    assert.strictEqual(s1Lowered.paymentStatus, 'PARTIAL');

    const finAfterLower = await getFinancialSummarySql('all');
    assert.strictEqual(finAfterLower.totalPaid, 20000, 'Cashbox revenue must drop to 20,000');
    assert.strictEqual(finAfterLower.totalDebt, 30000, 'Total debt must rise to 30,000');

    const debtSamplesA = await listSamplesSql({ debtOnly: true });
    assert.strictEqual(debtSamplesA.samples.length, 1);
    assert.strictEqual(debtSamplesA.samples[0].id, s1.id);
    assert.strictEqual(debtSamplesA.samples[0].remainingAmount, 30000);

    const debtorsA = await getDebtorsSummarySql('PATIENT', 'UNPAID');
    assert.strictEqual(debtorsA.debtors.length, 1);
    assert.strictEqual(debtorsA.debtors[0].remainingBalance, 30000);
    pass('Lowering paidAmount on paid sample updates Sample, Cashbox, Debts list, and Debtor ledger');

    // Case B: Adjust received amount down to 0 (full debt / آجل كامل)
    const s1Zero = await updateSampleSql(s1.id, {
      paidAmount: 0,
      paymentMethod: 'DEBT',
    });
    assert.ok(s1Zero);
    assert.strictEqual(s1Zero.paidAmount, 0);
    assert.strictEqual(s1Zero.remainingAmount, 50000);
    assert.strictEqual(s1Zero.paymentStatus, 'PENDING');

    const finAfterZero = await getFinancialSummarySql('all');
    assert.strictEqual(finAfterZero.totalPaid, 0, 'Cashbox revenue must be 0 after full debt conversion');
    assert.strictEqual(finAfterZero.totalDebt, 50000, 'Total debt must be 50,000');

    const remainingFts = await client.financialTransaction.findMany({
      where: { sampleId: s1.id },
      orderBy: { voucherNumber: 'asc' },
    });
    const netSampleFt = remainingFts.reduce(
      (sum, ft) =>
        sum +
        (ft.type === 'REFUND' || ft.type === 'REVENUE_VOID' || ft.type === 'VOID'
          ? -Math.abs(Number(ft.amount || 0))
          : Number(ft.amount || 0)),
      0
    );
    assert.strictEqual(
      netSampleFt,
      0,
      'Immutable FinancialTransaction ledger + REFUND reversals must net to 0 (AUD-20/AUD-103)'
    );
    assert.ok(
      remainingFts.some((ft) => ft.type === 'REFUND'),
      'Lowering paidAmount to 0 must append immutable REFUND reversal vouchers rather than deleting FinancialTransaction rows'
    );
    pass('Setting paidAmount to 0 converts sample to full debt and zeroes cashbox via immutable REFUND reversals');

    // Case C: Overpayment attempt via PATCH is clamped to netTotal (50,000)
    const s1Over = await updateSampleSql(s1.id, {
      paidAmount: 90000,
      paymentMethod: 'CASH',
    });
    assert.ok(s1Over);
    assert.strictEqual(s1Over.paidAmount, 50000, 'paidAmount must be clamped to netTotal');
    assert.strictEqual(s1Over.remainingAmount, 0);
    assert.strictEqual(s1Over.paymentStatus, 'PAID');

    const finAfterClamp = await getFinancialSummarySql('all');
    assert.strictEqual(finAfterClamp.totalPaid, 50000, 'Overpayment must not inflate cashbox');
    assert.strictEqual(finAfterClamp.totalDebt, 0);
    pass('Overpayment is strictly clamped to netTotal with accurate cashbox balance');

    // Case D: Direct creation from `/` with partial received amount (15,000 of 50,000), then installment via /pay
    const s2 = await createSampleSql({
      patientName: 'فاطمة محمد دفع جزئي',
      patientGender: 'FEMALE',
      patientAge: '28',
      testIds: ['t-pay-test-50k'],
      priceTotal: 50000,
      discount: 0,
      paidAmount: 15000,
      paymentMethod: 'CASH',
    });

    assert.strictEqual(s2.paidAmount, 15000);
    assert.strictEqual(s2.remainingAmount, 35000);
    assert.strictEqual(s2.paymentStatus, 'PARTIAL');

    const payRes = await paySampleRemainingSql(s2.id, {
      amount: 10000,
      paymentMethod: 'CASH',
      notes: 'دفعة جزئية',
    });
    assert.strictEqual(payRes.sample.paidAmount, 25000);
    assert.strictEqual(payRes.sample.remainingAmount, 25000);
    assert.strictEqual(payRes.sample.paymentStatus, 'PARTIAL');

    const finAfterPartialPay = await getFinancialSummarySql('all');
    assert.strictEqual(finAfterPartialPay.totalPaid, 75000, '50,000 (s1) + 25,000 (s2)');
    assert.strictEqual(finAfterPartialPay.totalDebt, 25000, 'Remaining 25,000 on s2');

    // Settle remaining 25,000
    const settleRes = await paySampleRemainingSql(s2.id, {
      amount: 25000,
      paymentMethod: 'CASH',
    });
    assert.strictEqual(settleRes.sample.paidAmount, 50000);
    assert.strictEqual(settleRes.sample.remainingAmount, 0);
    assert.strictEqual(settleRes.sample.paymentStatus, 'PAID');

    const finFinal = await getFinancialSummarySql('all');
    assert.strictEqual(finFinal.totalPaid, 100000);
    assert.strictEqual(finFinal.totalDebt, 0);
    pass('Partial creation from `/` + subsequent installments reconcile cashbox and debts 100%');

    console.log(`\n✅ All ${passed} Received Amount & Debt Adjustment tests passed!`);
  } finally {
    await prismaMod.shutdownDbCleanly().catch(() => {});
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ Test suite failed:', err);
  process.exit(1);
});
