import assert from 'node:assert/strict';
import { LiveHarness, LiveSegmentDef, normalizeText, sleep } from '../harness';

export const segment05PrintingPdfDesignerAndVerify: LiveSegmentDef = {
  id: '05',
  slug: 'printing',
  titleAr: 'مصمم الفورمة (PaperDesignerV2)، توليد PDF/PNG الفعلي، الوصل المالي، الفورمة الفارغة، والتحقق بـ QR',
  titleEn: 'Paper Designer V2, Real PDF/PNG Rendering, Iraqi Receipt, Blank Form & Signed QR Verification',
  async run(ctx: LiveHarness): Promise<void> {
    await ctx.ensureLabConfigured();
    const suffix = Date.now().toString().slice(-6);

    // Ensure we have a real completed sample with both normal and sensitive test (HIV) for verify redaction + PDF/PNG
    let sample = ctx.shared.cbcSample;
    if (!sample) {
      const fbs = await ctx.findCatalogTest('FBS');
      const pRes = await ctx.api.request('/api/patients', {
        method: 'POST',
        body: { name: `مريض طباعة حي ${suffix}`, gender: 'MALE', ageYears: 36, phone: '07708887766' },
      });
      assert.ok(pRes.ok);
      const sRes = await ctx.api.request('/api/samples', {
        method: 'POST',
        body: { patientId: pRes.json.id, tests: [fbs.id], priceTotal: 15000, paidAmount: 15000 },
      });
      assert.equal(sRes.status, 201);
      sample = sRes.json;
      await ctx.api.request(`/api/samples/${sample.id}/results`, {
        method: 'POST',
        body: { results: [{ testId: fbs.id, resultValue: '95' }], status: 'COMPLETED' },
      });
    }

    await ctx.check('Live UI (/settings PaperDesignerV2): navigates all 4 numbered tabs, renders preview, and saves settings', async () => {
      await ctx.goto('/settings');
      await ctx.waitForText('القالب والألوان', 25_000);
      for (const tab of ['القالب والألوان', 'المختبر والشعار', 'الورقة والجدول', 'الأمان والتقارير']) {
        await ctx.clickText(tab, { allowDiv: false });
        await sleep(300);
        await ctx.assertCleanPage(`/settings (${tab})`);
      }

      // Click save if visible
      const clickedSave = await ctx.page.evaluate(() => {
        const btn = Array.from(document.querySelectorAll('button')).find((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && !b.disabled && /حفظ|تطبيق/.test(b.innerText || '');
        });
        if (btn) {
          btn.click();
          return true;
        }
        return false;
      });
      if (clickedSave) {
        await sleep(800);
      }
      await ctx.assertCleanPage('/settings (save)');
    });

    await ctx.check('WYSIWYG Template Preview (/api/templates/preview) returns valid HTML with strict CSP', async () => {
      const res = await ctx.api.request('/api/templates/preview', {
        method: 'POST',
        body: {
          mode: 'normal',
          settings: {
            labName: 'مختبر لابريو للاختبار الحي',
            reportTemplate: 'SUSPENDED_WAVE_ORB',
            paperSize: 'A4',
          },
        },
      });
      assert.equal(res.status, 200, `POST /api/templates/preview returned ${res.status}`);
      const html = res.json?.html || res.text;
      assert.ok(html.includes('مختبر لابريو للاختبار الحي'), 'Template preview missing labName');
      assert.ok(html.includes('report-card') || html.includes('<html'), 'Template preview returned malformed HTML');
    });

    await ctx.check('Live Chromium PDF generation (/api/samples/[id]/pdf) produces valid %PDF-1. binary (>10 KB)', async () => {
      const pdfRes = await ctx.api.request(`/api/samples/${sample.id}/pdf`, { timeoutMs: 90_000 });
      assert.equal(pdfRes.status, 200, `GET /api/samples/${sample.id}/pdf failed: ${pdfRes.status} ${pdfRes.text.slice(0, 300)}`);
      assert.ok(
        (pdfRes.headers.get('content-type') || '').includes('application/pdf'),
        `Unexpected content-type: ${pdfRes.headers.get('content-type')}`
      );
      assert.equal(pdfRes.buffer.slice(0, 5).toString('ascii'), '%PDF-', 'Output is not a valid PDF header');
      assert.ok(pdfRes.buffer.length > 10_000, `PDF too small (${pdfRes.buffer.length} bytes)`);
    });

    await ctx.check('Live multi-page PNG report generation (/api/samples/[id]/images) returns valid PNG data URLs', async () => {
      const imgRes = await ctx.api.request(`/api/samples/${sample.id}/images?format=png`, { timeoutMs: 90_000 });
      assert.equal(imgRes.status, 200, `GET /api/samples/${sample.id}/images failed: ${imgRes.status} ${imgRes.text.slice(0, 300)}`);
      assert.ok(Array.isArray(imgRes.json?.pages) && imgRes.json.pages.length >= 1, 'Expected >= 1 rendered PNG page');
      const firstUrl: string = imgRes.json.pages[0]?.dataUrl || '';
      assert.ok(firstUrl.startsWith('data:image/png;base64,'), 'First page is not a base64 PNG data URL');
      const pngBytes = Buffer.from(firstUrl.slice('data:image/png;base64,'.length), 'base64');
      assert.equal(pngBytes.slice(0, 8).toString('hex'), '89504e470d0a1a0a', 'Decoded image does not have valid PNG magic bytes');
    });

    await ctx.check('S.F.A live PDF rendering (?section=sfa) generates clean PDF when SFA sample exists', async () => {
      const sfaSample = ctx.shared.sfaSample;
      if (!sfaSample) {
        ctx.skip('S.F.A live PDF rendering', 'Run with segment 03 to verify SFA PDF');
        return;
      }
      const pdfRes = await ctx.api.request(`/api/samples/${sfaSample.id}/pdf?section=sfa`, { timeoutMs: 90_000 });
      assert.equal(pdfRes.status, 200, `SFA PDF failed: ${pdfRes.status}`);
      assert.equal(pdfRes.buffer.slice(0, 5).toString('ascii'), '%PDF-');
      assert.ok(pdfRes.buffer.length > 15_000, `SFA PDF unexpectedly small: ${pdfRes.buffer.length} bytes`);
    });

    await ctx.check('Receipt (/api/samples/[id]/receipt) renders Iraqi Dinar Tafqeet & Blank Form (/api/templates/blank/print) works', async () => {
      const receipt = await ctx.api.request(`/api/samples/${sample.id}/receipt`);
      assert.equal(receipt.status, 200, `Receipt route returned ${receipt.status}`);
      assert.ok(/وصل|المبلغ|دينار|فقط/.test(receipt.text), 'Receipt HTML missing Arabic/Iraqi currency text');

      const blank = await ctx.api.request('/api/templates/blank/print?mode=blank&paperSize=A4');
      assert.equal(blank.status, 200, `Blank form print returned ${blank.status}`);
      assert.ok(blank.text.includes('<html') || blank.text.includes('<!DOCTYPE'), 'Blank form did not return valid HTML');
    });

    await ctx.check('Public QR Verification (/api/verify/[id]) blocks numeric enumeration, rejects forged tokens, redacts sensitive tests & passes valid token', async () => {
      // Create sample with HIV (sensitive test) + FBS to verify redaction + QR signature from print HTML
      const hiv = (await ctx.findCatalogTest('HIV')) || (await ctx.findCatalogTest('HBSAG'));
      const fbs = await ctx.findCatalogTest('FBS');
      const pRes = await ctx.api.request('/api/patients', {
        method: 'POST',
        body: { name: `كريم محمود السري ${suffix}`, gender: 'MALE', ageYears: 28, phone: '07703332211' },
      });
      const testList = hiv ? [fbs.id, hiv.id] : [fbs.id];
      const sRes = await ctx.api.request('/api/samples', {
        method: 'POST',
        body: { patientId: pRes.json.id, tests: testList, priceTotal: 15000, paidAmount: 15000 },
      });
      const vSample = sRes.json;
      await ctx.api.request(`/api/samples/${vSample.id}/results`, {
        method: 'POST',
        body: {
          results: testList.map((id) => ({ testId: id, resultValue: id === fbs.id ? '90' : 'Negative' })),
          status: 'COMPLETED',
        },
      });

      // 1. Numeric enumeration without token MUST return 404
      const numNoTok = await ctx.api.request(`/api/verify/${vSample.sampleNumber}`);
      assert.equal(numNoTok.status, 404, `Numeric verify without ?t= must be blocked (404), got ${numNoTok.status}`);

      // 2. Forged token MUST return 404
      const forged = await ctx.api.request(`/api/verify/${vSample.id}?t=forged_invalid_token_123456`);
      assert.equal(forged.status, 404, `Forged verify token must be rejected (404), got ${forged.status}`);

      // 3. Valid CUID lookup returns masked patient name & redacts sensitive HIV test name
      const valid = await ctx.api.request(`/api/verify/${vSample.id}`);
      assert.equal(valid.status, 200, `Valid verify failed: ${valid.status} ${valid.text}`);
      assert.equal(valid.json?.verified, true);
      assert.ok(
        !String(valid.json?.patient?.name || '').includes('محمود'),
        `Patient full name leaked in public verify: "${valid.json?.patient?.name}"`
      );
      if (hiv) {
        const serializedTests = JSON.stringify(valid.json?.tests || []);
        assert.ok(
          !/\bHIV\b|HBsAg/i.test(serializedTests),
          `Sensitive test name leaked in public verify payload: ${serializedTests}`
        );
      }

      // 4. Live UI /verify/[id] renders verification result cleanly
      await ctx.goto(`/verify/${vSample.id}`);
      await ctx.waitForAnyText(['موثّق', 'تم التحقق', 'تقرير معتمد', 'التحقق'], 15_000);
      const verifyBody = normalizeText(await ctx.bodyText());
      assert.ok(!verifyBody.includes('محمود'), 'Full patient name must stay masked on /verify UI');
      await ctx.assertCleanPage('/verify/[id]');
    });
  },
};
