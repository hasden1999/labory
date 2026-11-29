import assert from 'node:assert';
import { prisma, initDbWAL, shutdownDbCleanly } from '../../apps/web/src/lib/prisma';
import {
  addInventoryItemSql,
  createSampleSql,
  deleteSampleSql,
  dispenseInventorySql,
  disposeExpiredLotSql,
  getInventoryAlertsSql,
  getTestProfitabilitySql,
  listInventoryItemsSql,
  listInventoryLotsSql,
  listInventoryTransactionsSql,
  openInventoryVialSql,
  receiveInventoryLotSql,
  rejectSampleSql,
  removeSampleTestSql,
  saveSampleResultsSql,
  upsertTestReagentRecipeSql,
} from '../../apps/web/src/lib/repos';

async function runTests() {
  console.log('🧪 [Unit] Running Inventory, Reagents, Lots (FEFO), Recipes & Result-Deduction Suite...');
  await initDbWAL();

  try {
    // Seed 3 catalog tests
    const cbcTest = await prisma.testCatalog.upsert({
      where: { id: 'test-inv-cbc' },
      create: {
        id: 'test-inv-cbc',
        code: 'CBC-INV',
        name: 'Complete Blood Count (Test)',
        category: 'Hematology',
        price: 10000,
        costEstimate: 0,
        active: true,
      },
      update: { price: 10000, costEstimate: 0, active: true },
    });

    const crpTest = await prisma.testCatalog.upsert({
      where: { id: 'test-inv-crp' },
      create: {
        id: 'test-inv-crp',
        code: 'CRP-INV',
        name: 'C-Reactive Protein (Test)',
        category: 'Serology',
        price: 8000,
        costEstimate: 0,
        active: true,
      },
      update: { price: 8000, costEstimate: 0, active: true },
    });

    const gluTest = await prisma.testCatalog.upsert({
      where: { id: 'test-inv-glu' },
      create: {
        id: 'test-inv-glu',
        code: 'GLU-INV',
        name: 'Glucose (Test)',
        category: 'Clinical Chemistry',
        price: 5000,
        costEstimate: 0,
        active: true,
      },
      update: { price: 5000, costEstimate: 0, active: true },
    });

    // ==================== 1. FEFO Lots & Open Vial Stability ====================
    console.log('▶ [1/7] Testing FEFO lot ordering, open pack, and expired lot protection...');
    const now = Date.now();
    const in60Days = new Date(now + 60 * 86_400_000).toISOString();
    const in10Days = new Date(now + 10 * 86_400_000).toISOString();
    const past5Days = new Date(now - 5 * 86_400_000).toISOString();

    const glucose = await addInventoryItemSql({
      name: 'Glucose Reagent Kit',
      category: 'REAGENT',
      unit: 'عبوة',
      testsPerPack: 100,
      consumptionUnit: 'فحص',
      quantity: 3,
      reorderThreshold: 1,
      costPerUnit: 25000,
      openVialDays: 30,
      alertThresholdDays: 20,
      lotNumber: 'LOT-LATER',
      expiryDate: in60Days,
      supplier: 'مكتب الشفاء العلمي',
    });

    assert.strictEqual(glucose.quantity, 3, 'Initial sealed packs must be 3');
    assert.strictEqual(glucose.testsPerPack, 100, 'testsPerPack must be 100');
    assert.strictEqual(glucose.openBalance, 0, 'Initial open balance must be 0');
    assert.strictEqual(glucose.costPerTest, 250, 'costPerTest must be 25000 / 100 = 250');

    // Receive an earlier-expiring lot (FEFO target) + an expired lot
    await receiveInventoryLotSql(glucose.id, {
      packs: 2,
      lotNumber: 'LOT-SOON',
      expiryDate: in10Days,
      costPerPack: 24000,
      financeMode: 'NONE',
    });
    const afterExpired = await receiveInventoryLotSql(glucose.id, {
      packs: 2,
      lotNumber: 'LOT-EXPIRED',
      expiryDate: past5Days,
      costPerPack: 20000,
      financeMode: 'NONE',
    });

    // Usable sealed packs exclude expired lots (3 + 2 = 5), expiredLotsCount = 1
    assert.strictEqual(afterExpired.quantity, 5, 'Usable sealed packs must exclude expired lot (3+2=5)');
    assert.strictEqual(afterExpired.expiredLotsCount, 1, 'Must report 1 expired lot');
    assert.strictEqual(afterExpired.isExpired, true, 'Item must flag isExpired while expired lot exists');
    assert.strictEqual(afterExpired.isExpiringSoon, true, 'Item must flag isExpiringSoon for 10-day lot');

    // Open 1 pack -> MUST pick LOT-SOON (FEFO) and ignore LOT-EXPIRED
    const afterOpen = await openInventoryVialSql(glucose.id);
    assert.strictEqual(afterOpen.activeLotNumber, 'LOT-SOON', 'FEFO must open earliest non-expired lot (LOT-SOON)');
    assert.strictEqual(afterOpen.quantity, 4, 'Sealed packs must drop 5 -> 4');
    assert.strictEqual(afterOpen.openBalance, 100, 'Open balance must become 100 tests');
    assert.ok(afterOpen.calculatedStabilityExpiry, 'Stability expiry must be computed from openVialDays');

    // Explicit open on expired lot must be rejected
    const expiredLot = afterOpen.lots.find((l: any) => l.lotNumber === 'LOT-EXPIRED');
    assert.ok(expiredLot, 'Expired lot must exist');
    await assert.rejects(
      () => openInventoryVialSql(glucose.id, { lotId: expiredLot.id }),
      /منتهية الصلاحية/,
      'Opening an expired lot must throw clear error'
    );

    // Dispose expired lot -> clears expired flag & records EXPIRED_DISPOSAL
    const afterDispose = await disposeExpiredLotSql(expiredLot.id, 'تلف بعد انتهاء الصلاحية');
    assert.strictEqual(afterDispose.expiredLotsCount, 0, 'Expired lot count must drop to 0 after disposal');
    assert.strictEqual(afterDispose.isExpired, false, 'Item must no longer be flagged expired');
    console.log('   ✅ FEFO lot opening, open-vial stability & expired lot disposal passed');

    // ==================== 2. Multi-Reagent Recipes (Many-to-Many) & Cost Sync ====================
    console.log('▶ [2/7] Testing multi-reagent recipes (BOM) and automatic costEstimate sync...');
    const diluent = await addInventoryItemSql({
      name: 'CBC Diluent 20L',
      category: 'REAGENT',
      unit: 'عبوة',
      testsPerPack: 50,
      consumptionUnit: 'فحص',
      quantity: 2,
      costPerUnit: 50000, // 1000 / test
      openFirstPack: true,
    });
    const lyse = await addInventoryItemSql({
      name: 'CBC Lyse 500ml',
      category: 'REAGENT',
      unit: 'عبوة',
      testsPerPack: 50,
      consumptionUnit: 'فحص',
      quantity: 2,
      costPerUnit: 25000, // 500 / test
      openFirstPack: true,
    });
    const edtaTube = await addInventoryItemSql({
      name: 'EDTA K3 Tube',
      category: 'CONSUMABLE',
      unit: 'أنبوب',
      testsPerPack: 1,
      consumptionUnit: 'أنبوب',
      quantity: 50,
      costPerUnit: 200, // 200 / test
    });

    assert.strictEqual(diluent.quantity, 1, 'openFirstPack must decrement sealed packs 2 -> 1');
    assert.strictEqual(diluent.openBalance, 50, 'openFirstPack must populate openBalance = 50');

    await upsertTestReagentRecipeSql({
      testId: cbcTest.id,
      inventoryItemId: diluent.id,
      quantityPerTest: 1,
      syncCostEstimate: true,
    });
    await upsertTestReagentRecipeSql({
      testId: cbcTest.id,
      inventoryItemId: lyse.id,
      quantityPerTest: 1,
      syncCostEstimate: true,
    });
    await upsertTestReagentRecipeSql({
      testId: cbcTest.id,
      inventoryItemId: edtaTube.id,
      quantityPerTest: 1,
      syncCostEstimate: true,
    });
    await upsertTestReagentRecipeSql({
      testId: gluTest.id,
      inventoryItemId: glucose.id,
      quantityPerTest: 1,
      syncCostEstimate: true,
    });

    const refreshedCbc = await prisma.testCatalog.findUniqueOrThrow({ where: { id: cbcTest.id } });
    assert.strictEqual(refreshedCbc.costEstimate, 1700, 'CBC costEstimate must sync to 1000+500+200 = 1700');
    console.log('   ✅ Multi-reagent recipe BOM and TestCatalog.costEstimate sync passed');

    // ==================== 3. Result-Completion Deduction (NOT on creation) + Idempotency ====================
    console.log('▶ [3/7] Testing deduction strictly upon result approval & zero double-deduction...');
    const sample = await createSampleSql({
      patient: { name: 'مريض اختبار الكواشف', gender: 'ذكر', age: 32 },
      testIds: [cbcTest.id, gluTest.id],
      paidAmount: 15000,
    });

    // Verify ZERO deduction occurred upon sample creation
    const beforeApproval = await listInventoryItemsSql();
    const dil0 = beforeApproval.find((i) => i.id === diluent.id);
    const lyse0 = beforeApproval.find((i) => i.id === lyse.id);
    const edta0 = beforeApproval.find((i) => i.id === edtaTube.id);
    const glu0 = beforeApproval.find((i) => i.id === glucose.id);
    assert.strictEqual(dil0.openBalance, 50, 'Must NOT deduct Diluent before result approval');
    assert.strictEqual(lyse0.openBalance, 50, 'Must NOT deduct Lyse before result approval');
    assert.strictEqual(edta0.quantity, 50, 'Must NOT deduct EDTA tube before result approval');
    assert.strictEqual(glu0.openBalance, 100, 'Must NOT deduct Glucose before result approval');

    const cbcSampleTest = sample.tests.find((t: any) => t.testId === cbcTest.id);
    const gluSampleTest = sample.tests.find((t: any) => t.testId === gluTest.id);
    assert.strictEqual(cbcSampleTest.costAtTime, 1700, 'SampleTest.costAtTime must stamp exact recipe cost 1700');

    // Approve CBC result ONLY
    await saveSampleResultsSql(sample.id, {
      results: [{ sampleTestId: cbcSampleTest.id, resultValue: 'WBC 7.2 | HGB 14.5 | PLT 240' }],
    });

    const afterCbc = await listInventoryItemsSql();
    assert.strictEqual(afterCbc.find((i) => i.id === diluent.id).openBalance, 49, 'Diluent must deduct 1 on CBC approval');
    assert.strictEqual(afterCbc.find((i) => i.id === lyse.id).openBalance, 49, 'Lyse must deduct 1 on CBC approval');
    assert.strictEqual(afterCbc.find((i) => i.id === edtaTube.id).quantity, 49, 'EDTA consumable must deduct 1 from FEFO lot on CBC approval');
    assert.strictEqual(afterCbc.find((i) => i.id === glucose.id).openBalance, 100, 'Glucose must remain untouched while pending');

    // Re-save/edit CBC result -> MUST NOT double deduct!
    await saveSampleResultsSql(sample.id, {
      results: [{ sampleTestId: cbcSampleTest.id, resultValue: 'WBC 7.4 | HGB 14.6 | PLT 245' }],
    });
    const afterEdit = await listInventoryItemsSql();
    assert.strictEqual(afterEdit.find((i) => i.id === diluent.id).openBalance, 49, 'Editing result must NOT double deduct Diluent');
    assert.strictEqual(afterEdit.find((i) => i.id === edtaTube.id).quantity, 49, 'Editing result must NOT double deduct EDTA');

    // Check profitability report picks up exact recipe cost
    const prof = await getTestProfitabilitySql('all');
    const cbcProf = prof.find((r) => r.testId === cbcTest.id);
    assert.ok(cbcProf && cbcProf.totalCost === 1700, `Profitability must report exact reagent cost 1700, got ${cbcProf?.totalCost}`);
    console.log('   ✅ Result-completion deduction, idempotency & profitability link passed');

    // ==================== 4. Gentle Alert Without Blocking When Open Pack Empty ====================
    console.log('▶ [4/7] Testing gentle technician alert without blocking when openBalance is 0...');
    const crpKit = await addInventoryItemSql({
      name: 'CRP Latex Kit',
      category: 'KIT',
      unit: 'عبوة',
      testsPerPack: 50,
      consumptionUnit: 'فحص',
      quantity: 2,
      openBalance: 0,
      autoOpenPack: false,
      costPerUnit: 15000,
    });
    await upsertTestReagentRecipeSql({
      testId: crpTest.id,
      inventoryItemId: crpKit.id,
      quantityPerTest: 1,
    });

    const crpSample = await createSampleSql({
      patient: { name: 'مريض CRP', gender: 'أنثى', age: 27 },
      testIds: [crpTest.id],
      paidAmount: 8000,
    });
    const crpSt = crpSample.tests[0];
    const savedCrp = await saveSampleResultsSql(crpSample.id, {
      results: [{ sampleTestId: crpSt.id, resultValue: 'Negative' }],
      markReady: true,
    });

    assert.strictEqual(savedCrp.status, 'READY', 'Saving result must NOT be blocked when openBalance is 0');
    assert.ok(Array.isArray(savedCrp.reagentAlerts) && savedCrp.reagentAlerts.length > 0, 'Must emit gentle reagentAlerts');
    assert.ok(
      savedCrp.reagentAlerts.some((a: any) => a.itemId === crpKit.id && a.severity === 'NEEDS_OPEN_PACK'),
      'Must emit NEEDS_OPEN_PACK gentle alert'
    );
    const crpAfter = (await listInventoryItemsSql()).find((i) => i.id === crpKit.id);
    assert.strictEqual(crpAfter.quantity, 2, 'Sealed packs must remain 2 when autoOpenPack is false');
    console.log('   ✅ Non-blocking gentle NEEDS_OPEN_PACK alert passed');

    // ==================== 5. Automatic Idempotent Refund (Clear, Remove, Reject, Delete) ====================
    console.log('▶ [5/7] Testing automatic idempotent refund on clearing result & deleting/rejecting...');
    // Clear CBC result back to PENDING -> refunds Diluent, Lyse, EDTA back to 50
    await saveSampleResultsSql(sample.id, {
      results: [{ sampleTestId: cbcSampleTest.id, resultValue: '', status: 'PENDING' }],
    });
    const afterClear = await listInventoryItemsSql();
    assert.strictEqual(afterClear.find((i) => i.id === diluent.id).openBalance, 50, 'Clearing result must refund Diluent -> 50');
    assert.strictEqual(afterClear.find((i) => i.id === lyse.id).openBalance, 50, 'Clearing result must refund Lyse -> 50');
    assert.strictEqual(afterClear.find((i) => i.id === edtaTube.id).quantity, 50, 'Clearing result must refund EDTA -> 50');

    // Re-complete both CBC & Glucose -> deducts once cleanly
    await saveSampleResultsSql(sample.id, {
      results: [
        { sampleTestId: cbcSampleTest.id, resultValue: 'Normal CBC' },
        { sampleTestId: gluSampleTest.id, resultValue: '98' },
      ],
    });
    assert.strictEqual((await listInventoryItemsSql()).find((i) => i.id === glucose.id).openBalance, 99, 'Glucose must drop 100 -> 99');

    // Remove Glucose test from sample -> refunds Glucose -> 100
    await removeSampleTestSql(sample.id, gluSampleTest.id);
    assert.strictEqual((await listInventoryItemsSql()).find((i) => i.id === glucose.id).openBalance, 100, 'Removing test must refund Glucose -> 100');

    // Reject & then delete sample -> refunds CBC once (no double refund!)
    await rejectSampleSql(sample.id, { reason: 'عينة متخثرة' });
    await deleteSampleSql(sample.id);
    const afterRejectAndDelete = await listInventoryItemsSql();
    assert.strictEqual(afterRejectAndDelete.find((i) => i.id === diluent.id).openBalance, 50, 'Reject + Delete must refund Diluent exactly once (50)');
    assert.strictEqual(afterRejectAndDelete.find((i) => i.id === edtaTube.id).quantity, 50, 'Reject + Delete must refund EDTA exactly once (50)');
    console.log('   ✅ Automatic idempotent refunds passed');

    // ==================== 6. Manual Dispense (QC/Waste) & Flexible Finance Modes ====================
    console.log('▶ [6/7] Testing manual dispense (QC) & flexible optional finance modes...');
    const afterQc = await dispenseInventorySql(glucose.id, {
      quantity: 3,
      source: 'OPEN',
      reason: 'QC',
      notes: 'ضبط جودة صباحي',
    });
    assert.strictEqual(afterQc.openBalance, 97, 'QC dispense of 3 must reduce openBalance 100 -> 97');

    const expBefore = await prisma.expense.count();
    const debtBefore = await prisma.debtRecord.count();

    await receiveInventoryLotSql(glucose.id, {
      packs: 2,
      lotNumber: 'LOT-CASH',
      costPerPack: 30000,
      financeMode: 'EXPENSE',
      paymentMethod: 'نقداً',
    });
    assert.strictEqual(await prisma.expense.count(), expBefore + 1, 'EXPENSE mode must create 1 Expense record');

    await receiveInventoryLotSql(glucose.id, {
      packs: 1,
      lotNumber: 'LOT-CREDIT',
      costPerPack: 30000,
      supplier: 'شركة الدواء الطبية',
      financeMode: 'SUPPLIER_DEBT',
    });
    assert.strictEqual(await prisma.debtRecord.count(), debtBefore + 1, 'SUPPLIER_DEBT mode must create 1 DebtRecord');
    const supDebtor = await prisma.debtor.findFirst({ where: { name: 'شركة الدواء الطبية', type: 'SUPPLIER' } });
    assert.ok(supDebtor, 'SUPPLIER_DEBT mode must create SUPPLIER debtor account');
    console.log('   ✅ Manual QC dispense & optional Expense/Supplier-Debt posting passed');

    // ==================== 7. Alerts, Lots List & Paginated Transactions Log ====================
    console.log('▶ [7/7] Testing alerts summary, FEFO lots listing & transactions log...');
    const alerts = await getInventoryAlertsSql();
    assert.strictEqual(alerts.summary.needsOpenPackCount, 1, 'CRP kit with 0 open & 2 sealed must appear in needsOpenPack');
    assert.strictEqual(alerts.summary.expiringSoonCount >= 1, true, 'Glucose LOT-SOON must appear in expiringSoon');

    const lots = await listInventoryLotsSql({ itemId: glucose.id });
    assert.ok(lots.length >= 4, 'All Glucose lots must be tracked');

    const txRes = await listInventoryTransactionsSql({ itemId: glucose.id, limit: 20 });
    assert.ok(txRes.total >= 6, 'Transactions log must contain PURCHASE, OPEN_PACK, DEDUCTION, REFUND, QC, EXPIRED_DISPOSAL');
    assert.ok(txRes.transactions.some((t) => t.reason === 'QC'), 'Must include QC transaction');
    assert.ok(txRes.transactions.some((t) => t.reason === 'EXPIRED_DISPOSAL'), 'Must include EXPIRED_DISPOSAL transaction');
    assert.ok(txRes.transactions.some((t) => t.reason === 'TEST_REFUND'), 'Must include TEST_REFUND transaction');
    console.log('   ✅ Alerts, lots listing & full transactions ledger passed');

    console.log('\n✅ ALL 7/7 INVENTORY, REAGENTS & RESULT-DEDUCTION TESTS PASSED!');
  } finally {
    await shutdownDbCleanly().catch(() => {});
  }
}

runTests().catch((err) => {
  console.error('❌ [Unit] inventoryReagentsSystem.test.ts failed:', err);
  process.exit(1);
});
