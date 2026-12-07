import assert from 'node:assert/strict';
import { LiveHarness, LiveSegmentDef, normalizeText, sleep } from '../harness';

export const segment09DevicesLanAndWhatsapp: LiveSegmentDef = {
  id: '09',
  slug: 'devices-lan-wa',
  titleAr: 'الأجهزة الطبية (ASTM/HL7) والمحاكي، الشبكة المحلية (LAN) وعميل الشبكة النحيف، وواتساب/الصادر',
  titleEn: 'Medical Analyzers (ASTM/HL7) & Simulator, LAN Pairing & Thin Client, and WhatsApp Outbox',
  async run(ctx: LiveHarness): Promise<void> {
    await ctx.ensureLabConfigured();
    const suffix = Date.now().toString().slice(-6);
    const fbs = await ctx.findCatalogTest('FBS');
    assert.ok(fbs?.id, 'FBS missing from catalog');

    let deviceId = '';

    await ctx.check('Medical Analyzer CRUD + test mapping + HL7/ASTM ingestion & unmatched inbox application work end-to-end', async () => {
      // 1. Create a virtual ASTM/HL7 analyzer
      const createDev = await ctx.api.request('/api/devices', {
        method: 'POST',
        body: {
          name: `Live QA Mindray BC-30 ${suffix}`,
          brand: 'Mindray',
          model: 'BC-30',
          category: 'HEMATOLOGY',
          connectionType: 'TCP_IP',
          protocol: 'HL7_V2',
          ipAddress: '127.0.0.1',
          port: 5000,
          isActive: true,
          autoMatchSample: true,
        },
      });
      assert.ok(createDev.status === 200 || createDev.status === 201, `Create device failed: ${createDev.status} ${createDev.text}`);
      deviceId = createDev.json?.id || createDev.json?.device?.id;
      assert.ok(deviceId, `Device ID missing in response: ${createDev.text}`);

      // 2. Add test mapping GLU -> FBS
      const mapRes = await ctx.api.request(`/api/devices/${deviceId}/mappings`, {
        method: 'POST',
        body: { deviceTestCode: 'GLU', testCatalogId: fbs.id },
      });
      assert.ok(mapRes.status === 200 || mapRes.status === 201, `Create device mapping failed: ${mapRes.status} ${mapRes.text}`);

      // 3. Create live sample waiting for analyzer result
      const pRes = await ctx.api.request('/api/patients', {
        method: 'POST',
        body: { name: `مريض جهاز تحليل ${suffix}`, gender: 'MALE', ageYears: 42, phone: '07707778899' },
      });
      const sRes = await ctx.api.request('/api/samples', {
        method: 'POST',
        body: { patientId: pRes.json.id, tests: [fbs.id], priceTotal: 5000, paidAmount: 5000 },
      });
      assert.equal(sRes.status, 201);
      const sample = sRes.json;

      // 4. Ingest live HL7 message targeting sampleNumber
      const hl7Payload = [
        `MSH|^~\\&|MINDRAY|BC30|LABRYO|LAB|20261207120000||ORU^R01|MSG${suffix}|P|2.3.1`,
        `PID|1||${sample.sampleNumber}||Test^Patient`,
        `OBR|1|${sample.sampleNumber}|${sample.sampleNumber}|CHEM|||20261207120000`,
        `OBX|1|NM|GLU^Glucose||112|mg/dL|70-110|H|||F`,
      ].join('\r');

      const ingestRes = await ctx.api.request('/api/devices/ingest', {
        method: 'POST',
        body: { deviceId, rawPayload: hl7Payload, protocol: 'HL7_V2' },
      });
      assert.ok(ingestRes.ok, `POST /api/devices/ingest failed: ${ingestRes.status} ${ingestRes.text}`);

      // Verify raw logs and incoming results routes work cleanly
      const rawLogs = await ctx.api.request('/api/devices/raw-logs');
      assert.equal(rawLogs.status, 200);
      const incoming = await ctx.api.request('/api/devices/incoming-results');
      assert.equal(incoming.status, 200);

      // Verify result either auto-applied to sample OR sits in incoming-results ready to apply
      const updatedSample = await ctx.api.request(`/api/samples/${sample.id}`);
      const fbsRow = (updatedSample.json?.tests || []).find((t: any) => t.testId === fbs.id);
      if (!fbsRow?.resultValue) {
        const rows: any[] = Array.isArray(incoming.json) ? incoming.json : incoming.json?.results || [];
        const match = rows.find((r: any) => String(r.sampleNumber) === String(sample.sampleNumber) || r.deviceId === deviceId);
        if (match?.id) {
          const apply = await ctx.api.request(`/api/devices/incoming-results/${match.id}/apply`, {
            method: 'POST',
            body: { sampleId: sample.id },
          });
          assert.ok(apply.ok, `Applying unmatched incoming result failed: ${apply.status} ${apply.text}`);
        }
      }

      const finalSample = await ctx.api.request(`/api/samples/${sample.id}`);
      const finalFbs = (finalSample.json?.tests || []).find((t: any) => t.testId === fbs.id);
      assert.equal(String(finalFbs?.resultValue), '112', `Expected ingested GLU=112 on sample #${sample.sampleNumber}, got "${finalFbs?.resultValue}"`);
    });

    await ctx.check('Live UI (/devices & /devices/simulator): displays virtual analyzer & interactive BC-30 simulator cleanly', async () => {
      await ctx.goto('/devices');
      await ctx.waitForText(`Live QA Mindray BC-30 ${suffix}`, 20_000);
      await ctx.assertCleanPage('/devices');

      await ctx.goto('/devices/simulator');
      await ctx.waitForAnyText(['BC-30', 'Mindray', 'محاكي'], 20_000);
      await ctx.assertCleanPage('/devices/simulator');
    });

    await ctx.check('LAN Network Status (/api/network/status), Thin Client links (/api/network/shortcut) & /connect UI work cleanly', async () => {
      const status = await ctx.api.request('/api/network/status');
      assert.equal(status.status, 200, `GET /api/network/status failed: ${status.status}`);
      assert.ok(status.json?.lanUrl || status.json?.localIp, `Missing lanUrl/localIp in network status: ${status.text}`);

      // Verify Thin Client JSON availability metadata (Win 10/11 & Win7 x64)
      const tcInfo = await ctx.api.request('/api/network/shortcut?format=thin_client_status');
      assert.equal(tcInfo.status, 200, `GET /api/network/shortcut?format=thin_client_status failed: ${tcInfo.status}`);
      assert.equal(tcInfo.json?.success, true, `Unexpected thin_client_status payload: ${tcInfo.text}`);
      assert.ok(tcInfo.json?.modern?.downloadUrl && tcInfo.json?.win7?.downloadUrl, `Missing modern/win7 Thin Client downloadUrl: ${tcInfo.text}`);

      // Verify direct remote redirect returns HTTP 302 to GitHub Releases without downloading 108 MB
      const tcRedirect = await ctx.api.request('/api/network/shortcut?format=thin_client&variant=modern&source=remote', {
        redirect: 'manual',
      });
      assert.equal(tcRedirect.status, 302, `Expected 302 redirect for remote thin_client, got ${tcRedirect.status}`);
      const loc = tcRedirect.headers.get('location') || '';
      assert.ok(loc.includes('github.com/hasden1999/lab-releases'), `Unexpected Thin Client redirect Location: ${loc}`);

      await ctx.goto('/connect');
      await ctx.waitForAnyText(['ربط', 'تثبيت', 'الشبكة', 'لابريو'], 20_000);
      await sleep(300);
      await ctx.assertCleanPage('/connect');
    });

    await ctx.check('WhatsApp page (/whatsapp) & Outbox API (/api/whatsapp/outbox) load cleanly without unintended external side effects', async () => {
      const outbox = await ctx.api.request('/api/whatsapp/outbox');
      assert.equal(outbox.status, 200, `GET /api/whatsapp/outbox failed: ${outbox.status} ${outbox.text}`);
      assert.equal(outbox.json?.success, true);
      assert.ok(Array.isArray(outbox.json?.jobs), 'outbox.jobs must be an array');

      await ctx.goto('/whatsapp');
      await ctx.waitForAnyText(['واتساب', 'WhatsApp', 'الصادر'], 20_000);
      await sleep(300);
      await ctx.assertCleanPage('/whatsapp');
    });

    // Clean up temporary virtual device
    if (deviceId) {
      await ctx.api.request(`/api/devices/${deviceId}`, { method: 'DELETE' });
    }
  },
};
