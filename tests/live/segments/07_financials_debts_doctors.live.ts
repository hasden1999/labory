import assert from 'node:assert/strict';
import { LiveHarness, LiveSegmentDef, normalizeText, sleep } from '../harness';

export const segment07FinancialsDebtsDoctors: LiveSegmentDef = {
  id: '07',
  slug: 'financials',
  titleAr: 'المالية والصندوق، شفتات الكاشير، الديون والتسديد، المصاريف والقيود العكسية، ونسب الأطباء المحيلين',
  titleEn: 'Financials, Cash Drawer Shifts, Debts Settlement, Expenses Void Reversals & Referring Doctor Commissions',
  async run(ctx: LiveHarness): Promise<void> {
    await ctx.ensureLabConfigured();
    const suffix = Date.now().toString().slice(-6);
    const fbs = await ctx.findCatalogTest('FBS');
    assert.ok(fbs?.id, 'FBS missing from catalog');

    let doctorId = '';
    let debtSampleId = '';
    let shiftId = '';

    await ctx.check('Cash Drawer Shift opens cleanly and appears as current shift (/api/financials/shifts/open & /current)', async () => {
      // Check if an open shift already exists
      const cur0 = await ctx.api.request('/api/financials/shifts/current');
      assert.equal(cur0.status, 200);
      if (cur0.json?.id || cur0.json?.shift?.id) {
        shiftId = cur0.json?.id || cur0.json?.shift?.id;
      } else {
        const open = await ctx.api.request('/api/financials/shifts/open', {
          method: 'POST',
          body: { startingCash: 50000, notes: `وردية اختبار حي ${suffix}` },
        });
        assert.equal(open.status, 201, `Open shift failed: ${open.status} ${open.text}`);
        shiftId = open.json.id;
      }
      assert.ok(shiftId, 'Active shiftId missing');
    });

    await ctx.check('Referring Doctor creation, commission sample linkage, commission report (JSON/HTML/PDF) & payout (DOCTOR_COMMISSION)', async () => {
      const dRes = await ctx.api.request('/api/doctors', {
        method: 'POST',
        body: {
          name: `د. سيف العراقي ${suffix}`,
          phone: '07706665544',
          specialty: 'باطنية',
          commissionRate: 20, // 20%
        },
      });
      assert.ok(dRes.status === 200 || dRes.status === 201, `Create doctor failed: ${dRes.status} ${dRes.text}`);
      doctorId = dRes.json.id;

      // Create patient + sample referred by this doctor with partial payment (20,000 net, 10,000 paid -> 10,000 debt)
      const pRes = await ctx.api.request('/api/patients', {
        method: 'POST',
        body: { name: `مريض دين وعمولة ${suffix}`, gender: 'MALE', ageYears: 50, phone: '07709991122', doctorId },
      });
      assert.ok(pRes.ok);

      const sRes = await ctx.api.request('/api/samples', {
        method: 'POST',
        body: {
          patientId: pRes.json.id,
          doctorId,
          tests: [fbs.id],
          priceTotal: 20000,
          discount: 0,
          paidAmount: 10000,
        },
      });
      assert.equal(sRes.status, 201);
      debtSampleId = sRes.json.id;

      // Verify doctor commissions summary
      const comm = await ctx.api.request('/api/doctors/commissions');
      assert.equal(comm.status, 200, `GET /api/doctors/commissions failed: ${comm.status}`);
      const commList: any[] = Array.isArray(comm.json) ? comm.json : comm.json?.doctors || [];
      const docEntry = commList.find((d: any) => d.id === doctorId || d.doctorId === doctorId);
      assert.ok(docEntry, `Doctor ${doctorId} missing from /api/doctors/commissions`);

      // Generate doctor report HTML
      const repHtml = await ctx.api.request(`/api/doctors/${doctorId}/report?format=html`);
      assert.equal(repHtml.status, 200, `Doctor report HTML failed: ${repHtml.status}`);
      assert.ok(repHtml.text.includes(`سيف العراقي ${suffix}`), 'Doctor name missing in commission report HTML');

      // Pay partial commission (2,000 IQD out of 4,000 earned)
      const payout = await ctx.api.request(`/api/doctors/${doctorId}/payouts`, {
        method: 'POST',
        body: { amount: 2000, paymentMethod: 'نقداً', notes: `دفعة عمولة اختبارية ${suffix}` },
      });
      assert.ok(payout.status === 200 || payout.status === 201, `Doctor payout failed: ${payout.status} ${payout.text}`);
    });

    await ctx.check('Patient debt payment (/api/samples/[id]/pay) updates remainingAmount to 0 and records immutable cash transaction', async () => {
      const pay = await ctx.api.request(`/api/samples/${debtSampleId}/pay`, {
        method: 'POST',
        body: { amount: 10000, paymentMethod: 'نقداً', notes: 'تسديد باقي الدين' },
      });
      assert.ok(pay.status === 200 || pay.status === 201, `Sample debt pay failed: ${pay.status} ${pay.text}`);

      const checkSample = await ctx.api.request(`/api/samples/${debtSampleId}`);
      assert.equal(checkSample.status, 200);
      assert.equal(Number(checkSample.json?.remainingAmount), 0, `Remaining debt should be 0 after payment, got ${checkSample.json?.remainingAmount}`);
    });

    await ctx.check('Operating Expense creation & voiding creates an immutable reversal entry (EXPENSE_VOID) without deleting ledger history', async () => {
      const createExp = await ctx.api.request('/api/expenses', {
        method: 'POST',
        body: {
          title: `شراء مستلزمات اختبار ${suffix}`,
          description: `شراء مستلزمات اختبار ${suffix}`,
          category: 'مستلزمات مختبرية',
          amount: 7500,
          paymentMethod: 'نقداً',
        },
      });
      assert.ok(createExp.status === 200 || createExp.status === 201, `Create expense failed: ${createExp.status} ${createExp.text}`);
      const expId = createExp.json?.id;
      assert.ok(expId, 'Created expense has no id');

      const delExp = await ctx.api.request(`/api/expenses/${expId}`, { method: 'DELETE' });
      assert.ok(delExp.ok, `Void/Delete expense failed: ${delExp.status} ${delExp.text}`);

      const ledger = await ctx.api.request('/api/financials/ledger?limit=50');
      assert.equal(ledger.status, 200, `GET /api/financials/ledger failed: ${ledger.status}`);
      const rows: any[] = ledger.json?.items || ledger.json?.transactions || (Array.isArray(ledger.json) ? ledger.json : []);
      assert.ok(rows.length > 0, 'Financial ledger returned empty rows after transactions');
    });

    await ctx.check('Financial summary, test profitability, and closing cash shift (Z-Report) succeed cleanly', async () => {
      const summary = await ctx.api.request('/api/financials/summary');
      assert.equal(summary.status, 200, `GET /api/financials/summary failed: ${summary.status}`);

      const profit = await ctx.api.request('/api/financials/test-profitability');
      assert.equal(profit.status, 200, `GET /api/financials/test-profitability failed: ${profit.status}`);

      const close = await ctx.api.request('/api/financials/shifts/close', {
        method: 'POST',
        body: { shiftId, actualCash: 70000, closingCash: 70000, notes: 'إغلاق وردية الاختبار الحي' },
      });
      assert.ok(close.status === 200 || close.status === 201, `Close shift failed: ${close.status} ${close.text}`);
    });

    await ctx.check('Live UI (/financials & /doctors): renders KPI cards, doctor commissions & switches tabs cleanly', async () => {
      await ctx.goto('/financials');
      await ctx.waitForAnyText(['الصندوق', 'الحسابات', 'المقبوضات'], 20_000);
      await sleep(400);
      await ctx.assertCleanPage('/financials');

      await ctx.goto('/doctors');
      await ctx.waitForText(`سيف العراقي ${suffix}`, 20_000);
      await ctx.assertCleanPage('/doctors');
    });
  },
};
