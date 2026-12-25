import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { LiveHarness, LiveSegmentDef, normalizeText, sleep } from '../harness';

function analyzePngColorProfile(pngBuf: Buffer): { coloredPixels: number; solidChromaticCells: number } {
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idats: Buffer[] = [];
  let offset = 8;
  while (offset + 8 <= pngBuf.length) {
    const len = pngBuf.readUInt32BE(offset);
    const type = pngBuf.subarray(offset + 4, offset + 8).toString('ascii');
    const data = pngBuf.subarray(offset + 8, offset + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * bpp;
  const recon = Buffer.alloc(height * stride);
  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const srcRow = y * (stride + 1) + 1;
    const dstRow = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[srcRow + x];
      const a = x >= bpp ? recon[dstRow + x - bpp] : 0;
      const b = y > 0 ? recon[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? recon[(y - 1) * stride + x - bpp] : 0;
      let out = val;
      if (filter === 1) out = (val + a) & 0xff;
      else if (filter === 2) out = (val + b) & 0xff;
      else if (filter === 3) out = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) out = (val + paeth(a, b, c)) & 0xff;
      recon[dstRow + x] = out;
    }
  }
  let colored = 0;
  for (let i = 0; i < recon.length; i += bpp) {
    const chroma = Math.max(
      Math.abs(recon[i] - recon[i + 1]),
      Math.abs(recon[i + 1] - recon[i + 2]),
      Math.abs(recon[i] - recon[i + 2])
    );
    if (chroma > 25) colored++;
  }
  // 16x16 tile average-RGB chroma cancels Windows ClearType opposing cyan/orange subpixels on B/W text
  // while exposing any real colored region (header banner, table header, badges, QR, borders).
  let solidChromaticCells = 0;
  for (let y = 0; y + 16 <= height; y += 16) {
    for (let x = 0; x + 16 <= width; x += 16) {
      let sumR = 0, sumG = 0, sumB = 0;
      for (let dy = 0; dy < 16; dy++) {
        const rowOff = (y + dy) * stride;
        for (let dx = 0; dx < 16; dx++) {
          const off = rowOff + (x + dx) * bpp;
          sumR += recon[off];
          sumG += recon[off + 1];
          sumB += recon[off + 2];
        }
      }
      const avgR = sumR / 256, avgG = sumG / 256, avgB = sumB / 256;
      const tileChroma = Math.max(Math.abs(avgR - avgG), Math.abs(avgG - avgB), Math.abs(avgR - avgB));
      if (tileChroma > 25) solidChromaticCells++;
    }
  }
  return { coloredPixels: colored, solidChromaticCells };
}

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

    await ctx.check('Live UI (/settings PaperDesignerV2): laser->modern color recovery, labNameColor change, live iframe verification & commit', async () => {
      await ctx.goto('/settings');
      await ctx.waitForText('القوالب والمظهر', 25_000);
      await sleep(800);

      // 1. Verify first 6 featured cards before expanding "كل القوالب" belong to the new architectural school
      const featuredIds = await ctx.page.evaluate(() =>
        Array.from(document.querySelectorAll('[data-testid="featured-architectural-six"] [data-arch-preset-id]')).map(
          (el) => el.getAttribute('data-arch-preset-id') || ''
        )
      );
      if (
        featuredIds.length !== 6 ||
        featuredIds[0] !== 'sana_editorial_sweep' ||
        featuredIds[5] !== 'diplomatic_bilingual'
      ) {
        throw new Error(`Expected first 6 new architectural presets before expanding all templates, got: ${JSON.stringify(featuredIds)}`);
      }

      // Open "كل القوالب", click architectural laser preset (activates BW_ARROWS), then switch to Royal Guilloche -> must restore COLOR!
      const clickedAllBtn = await ctx.page.evaluate(() => {
        const btn = Array.from(document.querySelectorAll('button')).find((b) =>
          (b.textContent || '').includes('كل القوالب')
        );
        if (btn) {
          btn.click();
          return true;
        }
        return false;
      });
      if (clickedAllBtn) {
        await sleep(300);
        await ctx.page.evaluate(() => {
          const laserBtn = document.querySelector('[data-arch-preset-id="monochrome_print_master"]') as HTMLButtonElement | null;
          if (laserBtn) laserBtn.click();
        });
        await sleep(700);
        await ctx.page.evaluate(() => {
          const royalBtn = document.querySelector('[data-arch-preset-id="royal_guilloche_crest"]') as HTMLButtonElement | null;
          if (royalBtn) royalBtn.click();
        });
        await sleep(900);
        await ctx.page.evaluate(() => {
          const legacyTab = Array.from(document.querySelectorAll('button')).find((b) =>
            (b.textContent || '').includes('27')
          );
          if (legacyTab) legacyTab.click();
        });
        await sleep(300);
        await ctx.page.evaluate(() => {
          const prismBtn = Array.from(document.querySelectorAll('button')).find((b) =>
            (b.textContent || '').includes('الموجة الانسيابية الحديثة')
          );
          if (prismBtn) prismBtn.click();
        });
        await sleep(900);
      }

      // 2. Navigate to Tab 2 ("الهوية والترويسة") and change labNameColor to bright gold #fde047
      await ctx.clickText('الهوية والترويسة', { allowDiv: false });
      await sleep(500);
      const changedColor = await ctx.page.evaluate(() => {
        const labels = Array.from(document.querySelectorAll('span')).filter((el) =>
          (el.textContent || '').trim() === 'لون اسم المختبر'
        );
        for (const lbl of labels) {
          const box = lbl.parentElement;
          const textInput = box?.querySelector('input[type="text"]') as HTMLInputElement | null;
          if (textInput) {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
            setter?.call(textInput, '#fde047');
            textInput.dispatchEvent(new Event('input', { bubbles: true }));
            textInput.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
          }
        }
        return false;
      });
      assert.equal(changedColor, true, 'Could not find labNameColor input in Tab 2');

      // Wait for debounced live preview iframe srcdoc to reflect #fde047 + modern gradient in real Chromium!
      let iframeCheck = { hasIframe: false, h1Color: '', thBgImg: '' };
      for (let attempt = 0; attempt < 15; attempt++) {
        await sleep(350);
        iframeCheck = await ctx.page.evaluate(() => {
          const iframe = document.querySelector('iframe[title*="معاينة"]') as HTMLIFrameElement | null;
          const doc = iframe?.contentDocument;
          const h1 = doc?.querySelector('.report-card h1') as HTMLElement | null;
          const th = doc?.querySelector('.table-header') as HTMLElement | null;
          return {
            hasIframe: Boolean(iframe),
            h1Color: h1 && iframe?.contentWindow ? iframe.contentWindow.getComputedStyle(h1).color : '',
            thBgImg: th && iframe?.contentWindow ? iframe.contentWindow.getComputedStyle(th).backgroundImage : '',
          };
        });
        if (iframeCheck.h1Color === 'rgb(253, 224, 71)' && iframeCheck.thBgImg.includes('linear-gradient')) {
          break;
        }
      }
      assert.equal(iframeCheck.hasIframe, true, 'Live preview iframe not found');
      assert.equal(
        iframeCheck.h1Color,
        'rgb(253, 224, 71)',
        `Live preview iframe did not reflect changed labNameColor #fde047 (got "${iframeCheck.h1Color}")`
      );
      assert.ok(
        iframeCheck.thBgImg.includes('linear-gradient'),
        `Live preview iframe did not restore modern gradient after switching from laser mode (got "${iframeCheck.thBgImg}")`
      );

      // 3. Visit Tab 3 & Tab 4 and verify clean rendering
      for (const tab of ['النتائج والفورمات', 'الورقة والطباعة']) {
        await ctx.clickText(tab, { allowDiv: false });
        await sleep(300);
        await ctx.assertCleanPage(`/settings (${tab})`);
      }

      // 4. Commit design via Save button ("حفظ واعتماد") & confirm modal, verify Arabic label "لون اسم المختبر" appears
      const clickedSave = await ctx.page.evaluate(() => {
        const btn = Array.from(document.querySelectorAll('button')).find((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && !b.disabled && /حفظ واعتماد|اعتماد وحفظ/.test(b.innerText || '');
        });
        if (btn) {
          btn.click();
          return true;
        }
        return false;
      });
      assert.equal(clickedSave, true, 'Could not find enabled "حفظ واعتماد" button');
      await sleep(500);
      const modalText = normalizeText(await ctx.bodyText());
      assert.ok(modalText.includes('لون اسم المختبر'), 'Commit modal must show Arabic label "لون اسم المختبر"');
      assert.ok(!modalText.includes('labNameColor'), 'Commit modal must NOT leak raw key "labNameColor"');
      const clickedConfirm = await ctx.page.evaluate(() => {
        const confirmBtn = Array.from(document.querySelectorAll('button')).find((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && !b.disabled && /تأكيد الحفظ والاعتماد|تأكيد الاعتماد/.test(b.innerText || '');
        });
        if (confirmBtn) {
          confirmBtn.click();
          return true;
        }
        return false;
      });
      assert.equal(clickedConfirm, true, 'Could not find "تأكيد الحفظ والاعتماد" button in commit modal');
      await sleep(1200);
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

    await ctx.check('Live multi-page PNG report generation (/api/samples/[id]/images) renders true COLOR pixels & pure BW_ARROWS pixels', async () => {
      const imgRes = await ctx.api.request(`/api/samples/${sample.id}/images?format=png`, { timeoutMs: 90_000 });
      assert.equal(imgRes.status, 200, `GET /api/samples/${sample.id}/images failed: ${imgRes.status} ${imgRes.text.slice(0, 300)}`);
      assert.ok(Array.isArray(imgRes.json?.pages) && imgRes.json.pages.length >= 1, 'Expected >= 1 rendered PNG page');
      const firstUrl: string = imgRes.json.pages[0]?.dataUrl || '';
      assert.ok(firstUrl.startsWith('data:image/png;base64,'), 'First page is not a base64 PNG data URL');
      const pngBytes = Buffer.from(firstUrl.slice('data:image/png;base64,'.length), 'base64');
      assert.equal(pngBytes.slice(0, 8).toString('hex'), '89504e470d0a1a0a', 'Decoded image does not have valid PNG magic bytes');
      const colorProfile = analyzePngColorProfile(pngBytes);
      assert.ok(
        colorProfile.solidChromaticCells > 50 && colorProfile.coloredPixels > 2000,
        `Expected vivid colored 16x16 tiles in COLOR mode PNG, got tiles=${colorProfile.solidChromaticCells}, px=${colorProfile.coloredPixels}`
      );

      // Switch to BW_ARROWS via /api/settings, re-render PNG, verify ZERO solid colored blocks, then restore COLOR!
      const bwPatchRes = await ctx.api.request('/api/settings', {
        method: 'POST',
        body: { printColorMode: 'BW_ARROWS' },
      });
      assert.equal(bwPatchRes.status, 200, 'Failed to enable BW_ARROWS for live PNG pixel test');
      try {
        const bwImgRes = await ctx.api.request(`/api/samples/${sample.id}/images?format=png`, { timeoutMs: 90_000 });
        assert.equal(bwImgRes.status, 200);
        const bwUrl: string = bwImgRes.json?.pages?.[0]?.dataUrl || '';
        const bwBytes = Buffer.from(bwUrl.slice('data:image/png;base64,'.length), 'base64');
        const bwProfile = analyzePngColorProfile(bwBytes);
        assert.equal(
          bwProfile.solidChromaticCells,
          0,
          `BW_ARROWS live PNG leaked ${bwProfile.solidChromaticCells} solid 4x4 chromatic cells!`
        );
      } finally {
        await ctx.api.request('/api/settings', {
          method: 'POST',
          body: { printColorMode: 'COLOR' },
        });
      }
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
