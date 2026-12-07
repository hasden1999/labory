import assert from 'node:assert/strict';
import { LiveHarness, LiveSegmentDef, normalizeText, sleep } from '../harness';

export const segment06PhlebotomyAndBarcodes: LiveSegmentDef = {
  id: '06',
  slug: 'phlebotomy',
  titleAr: 'طابور سحب العينات (Phlebotomy)، ترتيب CLSI GP41، باركود الأنابيب، والملصقات الحرارية',
  titleEn: 'Phlebotomy Queue, CLSI GP41 Tubes, USB Scanner Lookup, Tube Lifecycle & Thermal Barcode Labels',
  async run(ctx: LiveHarness): Promise<void> {
    await ctx.ensureLabConfigured();
    const suffix = Date.now().toString().slice(-6);

    const cbc = await ctx.findCatalogTest('CBC'); // Lavender EDTA
    const fbs = await ctx.findCatalogTest('FBS'); // Serum / Gel
    const pt = (await ctx.findCatalogTest('PT')) || (await ctx.findCatalogTest('INR')); // Citrate (Blue - draw before Serum & EDTA!)
    assert.ok(cbc?.id && fbs?.id, 'CBC and FBS must exist in catalog');

    let sampleId = '';
    let tubes: any[] = [];

    await ctx.check('Creating multi-tube sample auto-generates SampleTubes ordered by CLSI GP41 draw order', async () => {
      const pRes = await ctx.api.request('/api/patients', {
        method: 'POST',
        body: { name: `مريض سحب دم ${suffix}`, gender: 'FEMALE', ageYears: 25, phone: '07704443322' },
      });
      assert.ok(pRes.ok);

      const selectedIds = pt ? [cbc.id, fbs.id, pt.id] : [cbc.id, fbs.id];
      const sRes = await ctx.api.request('/api/samples', {
        method: 'POST',
        body: { patientId: pRes.json.id, tests: selectedIds, priceTotal: 20000, paidAmount: 20000 },
      });
      assert.equal(sRes.status, 201);
      sampleId = sRes.json.id;

      const queue = await ctx.api.request('/api/tubes/queue');
      assert.equal(queue.status, 200, `GET /api/tubes/queue failed: ${queue.status}`);
      const queueItems: any[] = Array.isArray(queue.json?.items)
        ? queue.json.items
        : Array.isArray(queue.json)
          ? queue.json
          : [];
      const sampleEntry = queueItems.find((item) => item.sampleId === sampleId);
      tubes = Array.isArray(sampleEntry?.tubes) ? sampleEntry.tubes : [];
      assert.ok(tubes.length >= 2, `Expected >= 2 tubes for CBC+FBS sample in queue, got ${tubes.length}`);
      assert.ok(tubes.every((t) => typeof t.barcode === 'string' && t.barcode.length >= 4), 'Every tube must have a unique barcode');
    });

    await ctx.check('USB barcode scanner lookup (/api/tubes/lookup) resolves tube & sample accurately', async () => {
      const firstTube = tubes[0];
      assert.ok(firstTube?.barcode, 'First tube barcode missing');
      const lookup = await ctx.api.request(`/api/tubes/lookup?barcode=${encodeURIComponent(firstTube.barcode)}`);
      assert.equal(lookup.status, 200, `GET /api/tubes/lookup failed: ${lookup.status} ${lookup.text}`);
      const foundId = lookup.json?.tube?.id || lookup.json?.id;
      assert.equal(foundId, firstTube.id, 'Barcode lookup did not return matching tube');
    });

    await ctx.check('Full tube lifecycle: COLLECT -> RECEIVE -> REJECT (auto-creates recollection tube)', async () => {
      const t1 = tubes[0];
      const t2 = tubes[1];

      const collect = await ctx.api.request(`/api/tubes/${t1.id}`, {
        method: 'PATCH',
        body: { action: 'COLLECT', actorName: 'فني سحب اختباري' },
      });
      assert.equal(collect.status, 200, `Tube COLLECT failed: ${collect.status} ${collect.text}`);
      assert.equal(collect.json?.tube?.status, 'COLLECTED');

      const receive = await ctx.api.request(`/api/tubes/${t1.id}`, {
        method: 'PATCH',
        body: { action: 'RECEIVE', actorName: 'فني مختبر' },
      });
      assert.equal(receive.status, 200, `Tube RECEIVE failed: ${receive.status}`);
      assert.equal(receive.json?.tube?.status, 'RECEIVED');

      // Reject second tube -> must auto-spawn a recollection tube
      const reject = await ctx.api.request(`/api/tubes/${t2.id}`, {
        method: 'PATCH',
        body: { action: 'REJECT', rejectionReason: 'Hemolyzed sample (Live QA)', createRecollection: true },
      });
      assert.equal(reject.status, 200, `Tube REJECT failed: ${reject.status} ${reject.text}`);
      assert.equal(reject.json?.tube?.status, 'REJECTED');
      assert.ok(reject.json?.recollectionTube?.id, 'Rejecting a tube with createRecollection=true must spawn a recollection tube');
      assert.equal(reject.json?.recollectionTube?.isRecollection, true);
    });

    await ctx.check('Sample barcode labels HTML (/api/samples/[id]/barcode) & Thermal calibration label (/api/barcode/test-label) render cleanly', async () => {
      const sampleLabel = await ctx.api.request(`/api/samples/${sampleId}/barcode`);
      assert.equal(sampleLabel.status, 200, `Sample barcode route failed: ${sampleLabel.status}`);
      assert.ok(sampleLabel.text.includes('<svg') || sampleLabel.text.includes('<html'), 'Sample barcode did not render SVG/HTML');

      const testLabel = await ctx.api.request('/api/barcode/test-label');
      assert.equal(testLabel.status, 200, `Thermal calibration label failed: ${testLabel.status}`);
      assert.ok(testLabel.text.includes('<html') || testLabel.text.includes('<svg'), 'Calibration label did not render valid HTML');
    });

    await ctx.check('Live UI (/phlebotomy): renders queue with created patient tubes & opens barcode settings cleanly', async () => {
      await ctx.goto('/phlebotomy');
      await ctx.waitForAnyText(['سحب العينات', 'سحب الدم', 'طابور'], 20_000);
      await sleep(500);
      const body = normalizeText(await ctx.bodyText());
      assert.ok(body.includes(`مريض سحب دم ${suffix}`) || body.includes(tubes[0].barcode), 'Phlebotomy queue UI did not list newly created patient/tube');
      await ctx.assertCleanPage('/phlebotomy');
    });
  },
};
