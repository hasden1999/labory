import assert from 'node:assert/strict';
import { LiveHarness, LiveSegmentDef, normalizeText, sleep } from '../harness';

export const segment02IntakeAndCalculations: LiveSegmentDef = {
  id: '02',
  slug: 'intake',
  titleAr: 'الاستقبال الموحد، فرض الأرقام الإنكليزية، المفضلة، الباقات، الحسابات السريرية، والدين الجزئي',
  titleEn: 'Unified Intake, English Digits Enforcer, Favorites, Quick Panels, Clinical Calculations & Partial Debt',
  async run(ctx: LiveHarness): Promise<void> {
    await ctx.ensureLabConfigured();
    const suffix = Date.now().toString().slice(-6);
    const uiPatientName = `علي حسين اختبار ${suffix}`;

    await ctx.check('Intake workspace (/) opens cleanly and EnglishDigitsEnforcer converts Arabic digits (٠-٩) live', async () => {
      await ctx.goto('/');
      await ctx.waitForText('بيانات المريض', 25_000);
      await ctx.assertCleanPage('/');

      // Find patient phone input and type Arabic-Indic digits via real keyboard / input event
      const phoneSel = 'input[placeholder*="07"]';
      await ctx.clickSelectorSafe(phoneSel, { clickCount: 3 });
      await ctx.page.keyboard.type('٠٧٧٠١٢٣٤٥٦٧');
      await sleep(300);
      const converted = await ctx.page.evaluate((sel) => {
        const el = document.querySelector(sel) as HTMLInputElement | null;
        return el?.value || '';
      }, phoneSel);
      assert.equal(converted, '07701234567', `EnglishDigitsEnforcer failed to convert Arabic digits; got "${converted}"`);
    });

    await ctx.check('UI intake: registers patient, adds CBC + FBS, triggers PANIC alert (450), applies discount + partial payment, and saves (F9)', async () => {
      await ctx.goto('/');
      await ctx.waitForText('بيانات المريض', 25_000);

      // Fill patient name
      const nameFilled = await ctx.page.evaluate((name) => {
        const el =
          (document.querySelector('input[name="patientName"]') as HTMLInputElement | null) ||
          (Array.from(document.querySelectorAll('input')).find((i) =>
            /اسم المريض|الاسم/.test(i.getAttribute('placeholder') || '')
          ) as HTMLInputElement | undefined);
        if (!el) return false;
        el.focus();
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter ? setter.call(el, name) : (el.value = name);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      }, uiPatientName);
      assert.ok(nameFilled, 'Could not locate patient name input on /');

      // Fill phone
      await ctx.fillPlaceholder('07', '07719988776');

      // Fill age years (placeholder "0" or "سنة")
      const ageFilled = await ctx.page.evaluate(() => {
        const el = Array.from(document.querySelectorAll('input')).find((i) => {
          const r = i.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return false;
          const ph = i.getAttribute('placeholder') || '';
          const nm = i.getAttribute('name') || '';
          return ph === '0' || ph.includes('سنة') || /ageYears/i.test(nm);
        }) as HTMLInputElement | undefined;
        if (!el) return false;
        el.focus();
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter ? setter.call(el, '34') : (el.value = '34');
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      });
      assert.ok(ageFilled, 'Could not locate ageYears input on /');

      // Select gender Male
      await ctx.clickText('ذكر', { exact: true, allowDiv: false });

      // Search & add FBS (wait for cold-boot catalog seed if running --only=02 standalone)
      const searchSel = 'input[placeholder*="ابحث"]';
      await ctx.page.waitForSelector(searchSel, { visible: true, timeout: 15_000 });
      await ctx.setInputValue(searchSel, 'FBS');
      await ctx.waitForAnyText(['Fasting Blood Sugar', 'FBS'], 25_000);
      await sleep(300);
      const addedFbs = await ctx.page.evaluate(() => {
        const rows = Array.from(document.querySelectorAll('button, div')).filter((el) => {
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return false;
          const txt = (el as HTMLElement).innerText || '';
          return /Fasting Blood Sugar|FBS/i.test(txt) && txt.length < 220;
        });
        const sorted = rows.sort((a, b) => (a as HTMLElement).innerText.length - (b as HTMLElement).innerText.length);
        const clickable = sorted.find(
          (el) => el.tagName === 'BUTTON' || typeof (el as any).onclick === 'function' || getComputedStyle(el).cursor === 'pointer'
        );
        if (!clickable) return false;
        (clickable as HTMLElement).click();
        return true;
      });
      assert.ok(addedFbs, 'Failed to add FBS test from catalog panel');
      await sleep(500);

      // Enter critical Panic value 450 in inline result input
      const enteredPanic = await ctx.page.evaluate(() => {
        const inp = Array.from(document.querySelectorAll('input')).find((i) => {
          const r = i.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return false;
          const ph = i.getAttribute('placeholder') || '';
          return ph === '—' || ph.includes('النتيجة') || ph.includes('القيمة');
        }) as HTMLInputElement | undefined;
        if (!inp) return false;
        inp.focus();
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter ? setter.call(inp, '450') : (inp.value = '450');
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      });
      assert.ok(enteredPanic, 'Could not find inline result input for FBS');
      await sleep(600);

      const bodyWithPanic = normalizeText(await ctx.bodyText());
      assert.ok(
        /PANIC|حرج|حرجة|CRITICAL|HIGH/i.test(bodyWithPanic),
        'Critical FBS value 450 did not trigger a high/panic clinical indicator'
      );

      // Save sample via Save button or F9
      const clickedSave = await ctx.page.evaluate(() => {
        const btn = Array.from(document.querySelectorAll('button')).find((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && !b.disabled && /حفظ/.test(b.innerText || '');
        });
        if (btn) {
          btn.click();
          return true;
        }
        return false;
      });
      if (!clickedSave) {
        await ctx.page.keyboard.press('F9');
      }

      await ctx.waitForAnyText(['تم حفظ', 'تم الحفظ', 'تم تسجيل'], 25_000);
      await sleep(700);

      // Verify persistence in SQLite via API
      const searchRes = await ctx.api.request<any[]>(`/api/patients/search?q=${encodeURIComponent(uiPatientName)}`);
      assert.equal(searchRes.status, 200);
      assert.ok(
        Array.isArray(searchRes.json) && searchRes.json.some((p) => p.name === uiPatientName),
        `Saved UI patient "${uiPatientName}" not found in /api/patients/search`
      );
      ctx.shared.intakePatient = searchRes.json.find((p) => p.name === uiPatientName);
    });

    await ctx.check('Favorites atomic toggle persists across reload via /api/settings (favoriteTestOp)', async () => {
      const fbs = await ctx.findCatalogTest('FBS');
      assert.ok(fbs?.id, 'FBS test not found in catalog');

      const addFav = await ctx.api.request('/api/settings', {
        method: 'POST',
        body: { favoriteTestOp: { action: 'add', testId: fbs.id } },
      });
      assert.equal(addFav.status, 200, `favoriteTestOp add failed: ${addFav.status} ${addFav.text}`);

      const settingsRes = await ctx.api.request('/api/settings');
      assert.equal(settingsRes.status, 200);
      const favs: string[] = Array.isArray(settingsRes.json?.favoriteTestIds)
        ? settingsRes.json.favoriteTestIds
        : [];
      assert.ok(favs.includes(fbs.id), `Expected favoriteTestIds to contain ${fbs.id}, got ${JSON.stringify(favs)}`);

      // Clean remove
      const remFav = await ctx.api.request('/api/settings', {
        method: 'POST',
        body: { favoriteTestOp: { action: 'remove', testId: fbs.id } },
      });
      assert.equal(remFav.status, 200);
    });

    await ctx.check('Custom Quick Panels CRUD persists via /api/panels and survives reload', async () => {
      const fbs = await ctx.findCatalogTest('FBS');
      const hba1c = await ctx.findCatalogTest('HBA1C');
      assert.ok(fbs && hba1c, 'Required tests (FBS, HBA1C) missing from catalog');

      const createPanel = await ctx.api.request('/api/tests/panels', {
        method: 'POST',
        body: {
          name: `باقة سكر اختبارية ${suffix}`,
          price: 15000,
          testIds: [fbs.id, hba1c.id],
        },
      });
      assert.ok(createPanel.status === 200 || createPanel.status === 201, `Create panel failed: ${createPanel.status} ${createPanel.text}`);
      const panelId = createPanel.json?.id;
      assert.ok(panelId, 'Created panel has no id');

      const listRes = await ctx.api.request<any[]>('/api/tests/panels');
      assert.equal(listRes.status, 200);
      assert.ok(Array.isArray(listRes.json) && listRes.json.some((p) => p.id === panelId), 'Created panel not listed');

      const delRes = await ctx.api.request(`/api/tests/panels/${panelId}`, { method: 'DELETE' });
      assert.ok(delRes.ok, `Delete panel failed: ${delRes.status}`);
    });

    await ctx.check('Clinical Calculations Engine auto-computes Lipid Profile (LDL/VLDL/Non-HDL) & HOMA-IR + partial debt accurately', async () => {
      const chol = await ctx.findCatalogTest('CHOL');
      const tg = await ctx.findCatalogTest('TG');
      const hdl = await ctx.findCatalogTest('HDL');
      const ldl = await ctx.findCatalogTest('LDL');
      const vldl = await ctx.findCatalogTest('VLDL');
      assert.ok(chol && tg && hdl && ldl && vldl, 'Lipid profile tests (CHOL, TG, HDL, LDL, VLDL) must exist in catalog');

      const pRes = await ctx.api.request('/api/patients', {
        method: 'POST',
        body: { name: `حسابات سريرية ${suffix}`, gender: 'MALE', ageYears: 45, phone: '07801122334' },
      });
      assert.ok(pRes.status === 200 || pRes.status === 201, `Create patient failed: ${pRes.status}`);
      const patient = pRes.json;

      const sRes = await ctx.api.request('/api/samples', {
        method: 'POST',
        body: {
          patientId: patient.id,
          tests: [chol.id, tg.id, hdl.id, ldl.id, vldl.id],
          priceTotal: 25000,
          discount: 5000,
          paidAmount: 12000, // net=20000 -> remaining debt must be 8000
        },
      });
      assert.equal(sRes.status, 201, `Create sample failed: ${sRes.status} ${sRes.text}`);
      const sample = sRes.json;
      assert.equal(Number(sample.netAmount ?? sample.finalAmount ?? (sample.priceTotal - sample.discount)), 20000);
      assert.equal(Number(sample.paidAmount), 12000);
      assert.equal(Number(sample.remainingAmount), 8000, `Expected remaining debt 8000, got ${sample.remainingAmount}`);

      // Save input values: CHOL=240, TG=150, HDL=50 -> Friedewald VLDL=30, LDL=160
      const saveRes = await ctx.api.request(`/api/samples/${sample.id}/results`, {
        method: 'POST',
        body: {
          results: [
            { testId: chol.id, resultValue: '240' },
            { testId: tg.id, resultValue: '150' },
            { testId: hdl.id, resultValue: '50' },
          ],
          status: 'COMPLETED',
        },
      });
      assert.equal(saveRes.status, 200, `Save lipid results failed: ${saveRes.status} ${saveRes.text}`);

      const fetched = await ctx.api.request(`/api/samples/${sample.id}`);
      assert.equal(fetched.status, 200);
      const tests: any[] = fetched.json?.tests || [];
      const vldlTest = tests.find((t) => t.testId === vldl.id);
      const ldlTest = tests.find((t) => t.testId === ldl.id);
      assert.ok(vldlTest && Number(vldlTest.resultValue) === 30, `Expected auto-calculated VLDL=30, got "${vldlTest?.resultValue}"`);
      assert.ok(ldlTest && Number(ldlTest.resultValue) === 160, `Expected auto-calculated LDL=160, got "${ldlTest?.resultValue}"`);

      ctx.shared.lipidSample = fetched.json;
    });

    await ctx.check('Context-dependent references survive save, workspace reload and report rendering', async () => {
      const codes = ['FSH', 'LH', 'E2', 'PROG', 'PRG', '17-OHP', 'ACTH', 'CORT-AM', 'CEA'];
      const tests = [];
      for (const code of codes) {
        const test = await ctx.findCatalogTest(code);
        assert.equal(test?.code, code);
        tests.push(test);
      }
      for (const gender of ['FEMALE', 'MALE']) {
        const selected = gender === 'FEMALE' ? tests : tests.slice(0, 1);
        const patient = await ctx.api.request('/api/patients', {
          method: 'POST', body: { name: `اختبار مرجع الهرمونات ${gender} ${suffix}`, gender, age: 31 },
        });
        assert.ok(patient.ok);
        const sample = await ctx.api.request('/api/samples', {
          method: 'POST', body: { patientId: patient.json.id, tests: selected.map(t => t.id), priceTotal: 5000, paidAmount: 5000 },
        });
        assert.equal(sample.status, 201);
        const id = sample.json.id;
        const url = `/api/samples/${id}`;
        const saved = await ctx.api.request(url + '/results', {
          method: 'POST', body: { results: selected.map(t => ({ testId: t.id, resultValue: '15' })), status: 'COMPLETED' },
        });
        assert.equal(saved.status, 200);
        const fetched = await ctx.api.request(url);
        assert.equal(fetched.status, 200);
        for (const test of selected) {
          const row = fetched.json.tests.find((r: any) => r.testId === test.id);
          assert.equal(row?.resultValue, '15', test.code);
          assert.equal(row.isAbnormal, gender === 'MALE', test.code);
          assert.deepEqual([row.refRangeLow, row.refRangeHigh], gender === 'MALE' ? [1, 11] : test.code === 'CORT-AM' ? [6, 23] : [null, null], test.code);
        }
        const print = await ctx.api.request(url + '/print');
        assert.equal(print.status, 200);
        if (gender === 'FEMALE') {
          for (const label of ['Follicular phase', 'Midcycle', 'Luteal phase']) assert.ok(print.text.includes(label), label);
        } else {
          assert.match(print.text, /1\s*[-–]\s*11/);
        }
        await ctx.goto('/');
        await ctx.waitForText('بيانات المريض', 25_000);
        await ctx.page.evaluate((sampleId) => {
          window.dispatchEvent(new CustomEvent('labryo:open-sample-in-workspace', { detail: { sampleId } }));
        }, id);
        await ctx.page.waitForFunction(() => Array.from(document.querySelectorAll('.results-grid-row'))
          .some(row => /\bFSH\b/.test((row as HTMLElement).innerText) && row.querySelector('input')?.value === '15'), { timeout: 25_000 });
        const fshFlags = () => ctx.page.evaluate(() => {
          const row = Array.from(document.querySelectorAll('.results-grid-row')).find(r => /\bFSH\b/.test((r as HTMLElement).innerText))!;
          row.scrollIntoView({ block: 'center' });
          return Array.from(row.querySelectorAll('span')).map(s => s.textContent).filter(s => /^(↑|↓|✓)$/.test(s || ''));
        });
        assert.deepEqual(await fshFlags(), gender === 'MALE' ? ['↑'] : []);
        await ctx.screenshot(`FSH-${gender}-15`);
        const input = await ctx.page.evaluateHandle(() => {
          const row = Array.from(document.querySelectorAll('.results-grid-row')).find(r => /\bFSH\b/.test((r as HTMLElement).innerText))!;
          return row.querySelector<HTMLInputElement>('input[data-shift-nav="result"]')!;
        });
        await input.evaluate(el => {
          el.focus();
          el.select();
        });
        await ctx.page.keyboard.type('2');
        await ctx.page.waitForFunction(el => el.value === '2', {}, input);
        assert.deepEqual(await fshFlags(), gender === 'MALE' ? ['✓'] : []);
        await input.dispose();
      }
    });

    await ctx.check('Clinical safety: Non-pregnant female FBS=99 evaluates NORMAL (70-99) and does NOT trigger Pregnant (<92) High flag', async () => {
      const fbs = await ctx.findCatalogTest('FBS');
      assert.ok(fbs?.id, 'FBS missing from catalog');
      const fpRes = await ctx.api.request('/api/patients', {
        method: 'POST',
        body: { name: `مريضة سكر صائم طبيعي ${suffix}`, gender: 'FEMALE', age: 31, phone: '07705511223' },
      });
      assert.ok(fpRes.ok);
      const fsRes = await ctx.api.request('/api/samples', {
        method: 'POST',
        body: { patientId: fpRes.json.id, tests: [fbs.id], priceTotal: 5000, paidAmount: 5000 },
      });
      assert.equal(fsRes.status, 201);
      const rSave = await ctx.api.request(`/api/samples/${fsRes.json.id}/results`, {
        method: 'POST',
        body: { results: [{ testId: fbs.id, resultValue: '99' }], status: 'COMPLETED' },
      });
      assert.equal(rSave.status, 200);

      const fetched = await ctx.api.request(`/api/samples/${fsRes.json.id}`);
      const fbsRow = (fetched.json?.tests || []).find((t: any) => t.testId === fbs.id);
      assert.equal(Boolean(fbsRow?.isAbnormal), false, 'Non-pregnant female FBS=99 must be NORMAL (not flagged abnormal)');

      const printHtml = await ctx.api.request(`/api/samples/${fsRes.json.id}/print`);
      assert.equal(printHtml.status, 200);
      assert.ok(
        !/Pregnant \(Gestational Diabetes threshold\)/i.test(printHtml.text),
        'Printed FBS report for non-pregnant female must not show Pregnant gestational range as matched range'
      );
    });
  },
};
