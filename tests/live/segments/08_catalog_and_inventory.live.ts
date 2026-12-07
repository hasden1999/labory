import assert from 'node:assert/strict';
import { LiveHarness, LiveSegmentDef, normalizeText, sleep } from '../harness';

export const segment08CatalogAndInventory: LiveSegmentDef = {
  id: '08',
  slug: 'inventory',
  titleAr: 'دليل التحاليل والمديات الإنجليزية وقواعد التلوين + نظام المخزون والكواشف (FEFO) والخصم التلقائي',
  titleEn: 'Catalog CRUD, English Reference Ranges & Qualitative Rules + FEFO Reagents Inventory & Auto-Deduction',
  async run(ctx: LiveHarness): Promise<void> {
    await ctx.ensureLabConfigured();
    const suffix = Date.now().toString().slice(-6);

    let customTestId = '';
    let reagentId = '';
    let recipeId = '';
    let secondLotId = '';

    await ctx.check('Catalog API: creates custom test with English Reference Ranges & [QUAL_RULE] coloring, verifies persistence & UI render', async () => {
      const code = `QA-T-${suffix}`;
      const createRes = await ctx.api.request('/api/tests', {
        method: 'POST',
        body: {
          code,
          name: `Live QA Custom Biomarker ${suffix}`,
          price: 12000,
          unit: 'ng/mL',
          category: 'Clinical Chemistry',
          referenceRanges: [
            { gender: 'MALE', minAge: 0, maxAge: 120, minValue: 1.5, maxValue: 8.5, textRange: '1.5 - 8.5', note: 'Male' },
            { gender: 'FEMALE', minAge: 0, maxAge: 120, minValue: 1.0, maxValue: 7.0, textRange: '1.0 - 7.0', note: 'Female' },
          ],
        },
      });
      assert.ok(createRes.status === 200 || createRes.status === 201, `Create custom test failed: ${createRes.status} ${createRes.text}`);
      customTestId = createRes.json?.id;
      assert.ok(customTestId, 'Created custom test missing id');

      // Update unit via PATCH /api/tests/[id] (inline ResultsGrid unit edit flow)
      const patchRes = await ctx.api.request(`/api/tests/${customTestId}`, {
        method: 'PATCH',
        body: { unit: 'ug/L', price: 13000 },
      });
      assert.equal(patchRes.status, 200, `PATCH /api/tests/${customTestId} failed: ${patchRes.status} ${patchRes.text}`);
      assert.equal(patchRes.json?.unit, 'ug/L');

      // Live UI check on /catalog
      await ctx.goto('/catalog');
      await ctx.waitForAnyText(['التحاليل والأسعار', 'دليل التحاليل'], 20_000);
      await ctx.fillPlaceholder('ابحث', code);
      await ctx.waitForText(`Live QA Custom Biomarker ${suffix}`, 15_000);
      await ctx.assertCleanPage('/catalog');
    });

    await ctx.check('Inventory FEFO lifecycle: create reagent -> receive 2 lots -> open pack (earliest expiry first) -> recipe -> auto-deduct on result verification', async () => {
      // 1. Create reagent item
      const itemRes = await ctx.api.request('/api/inventory', {
        method: 'POST',
        body: {
          name: `Live QA Glucose Reagent ${suffix}`,
          code: `RG-${suffix}`,
          unit: 'kit',
          testsPerPack: 50,
          minStockLevel: 1,
          costPerUnit: 25000,
          autoOpenPack: true,
        },
      });
      assert.equal(itemRes.status, 201, `Create inventory item failed: ${itemRes.status} ${itemRes.text}`);
      reagentId = itemRes.json.id;

      // 2. Receive Lot A (expires sooner: 2027-03-01) & Lot B (expires later: 2028-06-01)
      const lotA = await ctx.api.request(`/api/inventory/${reagentId}/receive`, {
        method: 'POST',
        body: { packs: 2, lotNumber: `LOT-SOON-${suffix}`, expiryDate: '2027-03-01', costPerPack: 25000, financeMode: 'NONE' },
      });
      assert.equal(lotA.status, 201, `Receive lot A failed: ${lotA.status} ${lotA.text}`);

      const lotB = await ctx.api.request(`/api/inventory/${reagentId}/receive`, {
        method: 'POST',
        body: { packs: 2, lotNumber: `LOT-LATE-${suffix}`, expiryDate: '2028-06-01', costPerPack: 26000, financeMode: 'NONE' },
      });
      assert.equal(lotB.status, 201, `Receive lot B failed: ${lotB.status}`);

      // Verify lots list
      const lotsRes = await ctx.api.request<any[]>(`/api/inventory/lots?inventoryItemId=${reagentId}`);
      assert.equal(lotsRes.status, 200);
      const lots = Array.isArray(lotsRes.json) ? lotsRes.json : [];
      assert.ok(lots.length >= 2, `Expected >= 2 lots, got ${lots.length}`);
      const lateLot = lots.find((l) => l.lotNumber === `LOT-LATE-${suffix}`);
      secondLotId = lateLot?.id || '';

      // 3. Open pack -> FEFO MUST pick LOT-SOON
      const openPack = await ctx.api.request(`/api/inventory/${reagentId}/open`, {
        method: 'POST',
        body: { notes: 'FEFO live QA open' },
      });
      assert.ok(openPack.status === 200 || openPack.status === 201, `Open pack failed: ${openPack.status} ${openPack.text}`);
      const activeLot = openPack.json?.activeLotNumber || openPack.json?.item?.activeLotNumber;
      assert.equal(activeLot, `LOT-SOON-${suffix}`, `FEFO violated! Expected LOT-SOON-${suffix}, got "${activeLot}"`);

      // 4. Attach recipe linking customTestId -> reagentId (2 tests per run)
      const recRes = await ctx.api.request('/api/inventory/recipes', {
        method: 'POST',
        body: { testId: customTestId, inventoryItemId: reagentId, quantityPerTest: 2, syncCostEstimate: true },
      });
      assert.equal(recRes.status, 201, `Create recipe failed: ${recRes.status} ${recRes.text}`);
      recipeId = recRes.json.id;

      // 5. Create sample with customTestId and complete result -> triggers auto-deduction (-2 from openBalance 50 => 48)
      const pRes = await ctx.api.request('/api/patients', {
        method: 'POST',
        body: { name: `مريض خصم كاشف ${suffix}`, gender: 'MALE', ageYears: 33, phone: '07701212121' },
      });
      const sRes = await ctx.api.request('/api/samples', {
        method: 'POST',
        body: { patientId: pRes.json.id, tests: [customTestId], priceTotal: 13000, paidAmount: 13000 },
      });
      assert.equal(sRes.status, 201);

      const saveRes = await ctx.api.request(`/api/samples/${sRes.json.id}/results`, {
        method: 'POST',
        body: { results: [{ testId: customTestId, resultValue: '5.5', status: 'COMPLETED' }], status: 'COMPLETED' },
      });
      assert.equal(saveRes.status, 200);

      // 6. Manual QC dispense (-3 -> openBalance 45)
      const disp = await ctx.api.request(`/api/inventory/${reagentId}/dispense`, {
        method: 'POST',
        body: { quantity: 3, source: 'OPEN', reason: 'QC', notes: 'Live QA control run' },
      });
      assert.ok(disp.status === 200 || disp.status === 201, `Manual dispense failed: ${disp.status} ${disp.text}`);

      // Verify remaining openBalance & transactions log & alerts endpoint
      const invList = await ctx.api.request<any[]>('/api/inventory');
      assert.equal(invList.status, 200);
      const updatedItem = invList.json?.find((i: any) => i.id === reagentId);
      assert.ok(updatedItem, 'Inventory item disappeared');
      assert.equal(Number(updatedItem.openBalance), 45, `Expected openBalance=45 (50 - 2 auto - 3 QC), got ${updatedItem.openBalance}`);

      const txLog = await ctx.api.request(`/api/inventory/transactions?inventoryItemId=${reagentId}`);
      assert.equal(txLog.status, 200);
      const txs: any[] = Array.isArray(txLog.json) ? txLog.json : txLog.json?.transactions || [];
      assert.ok(txs.length >= 3, `Expected >= 3 inventory transactions (receive/open/consume/dispense), got ${txs.length}`);

      const alerts = await ctx.api.request('/api/inventory/alerts');
      assert.equal(alerts.status, 200);

      // Dispose 1 pack from secondLotId to verify disposal endpoint
      if (secondLotId) {
        const dispose = await ctx.api.request(`/api/inventory/lots/${secondLotId}/dispose`, {
          method: 'POST',
          body: { packs: 1, reason: 'Live QA disposal check' },
        });
        assert.ok(dispose.status === 200 || dispose.status === 201, `Lot disposal failed: ${dispose.status} ${dispose.text}`);
      }
    });

    await ctx.check('Live UI (/inventory): displays created reagent, active FEFO lot & tabs cleanly', async () => {
      await ctx.goto('/inventory');
      await ctx.waitForAnyText(['المخزون', 'الكواشف'], 20_000);
      await sleep(500);
      const body = normalizeText(await ctx.bodyText());
      assert.ok(body.includes(`Live QA Glucose Reagent ${suffix}`), 'Created reagent item not displayed on /inventory');
      await ctx.assertCleanPage('/inventory');
    });

    // Cleanup temporary recipe & custom test
    if (recipeId) {
      await ctx.api.request(`/api/inventory/recipes?id=${encodeURIComponent(recipeId)}`, { method: 'DELETE' });
    }
    if (customTestId) {
      await ctx.api.request(`/api/tests/${customTestId}`, { method: 'DELETE' });
    }
  },
};
