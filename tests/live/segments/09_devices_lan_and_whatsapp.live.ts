import assert from 'node:assert/strict';
import type { HTTPResponse } from 'puppeteer';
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

    await ctx.check('Live WhatsApp status & wake contract (/api/whatsapp/status & /api/whatsapp/wake): zero QR side-effects and zero authDir leak', async () => {
      const statusRes = await ctx.api.request<Record<string, any>>('/api/whatsapp/status');
      assert.equal(statusRes.status, 200, `GET /api/whatsapp/status failed: ${statusRes.status} ${statusRes.text}`);
      assert.ok(statusRes.json && typeof statusRes.json === 'object', `Invalid status JSON: ${statusRes.text}`);
      assert.equal(statusRes.json.connected, false, `Expected connected === false in isolated env, got ${statusRes.json.connected}`);
      assert.equal('authDir' in statusRes.json, false, `GET /api/whatsapp/status leaked authDir: ${statusRes.text}`);

      const wakeRes = await ctx.api.request<Record<string, any>>('/api/whatsapp/wake', {
        method: 'POST',
        body: { reason: 'live-power-resume' },
      });
      assert.equal(wakeRes.status, 200, `POST /api/whatsapp/wake failed: ${wakeRes.status} ${wakeRes.text}`);
      assert.ok(wakeRes.json && typeof wakeRes.json === 'object', `Invalid wake JSON: ${wakeRes.text}`);
      assert.equal(wakeRes.json.ok, true, `Expected ok === true from /api/whatsapp/wake: ${wakeRes.text}`);
      assert.equal(wakeRes.json.connected, false, `Expected connected === false from /api/whatsapp/wake: ${wakeRes.text}`);
      assert.ok(
        !wakeRes.json.qr && !wakeRes.json.qrDataUrl,
        `POST /api/whatsapp/wake must NEVER start QR pairing without saved credentials: ${wakeRes.text}`
      );
      assert.notEqual(
        wakeRes.json.status,
        'PAIRING',
        `POST /api/whatsapp/wake must not transition to PAIRING without saved credentials: ${wakeRes.text}`
      );
      assert.equal('authDir' in wakeRes.json, false, `POST /api/whatsapp/wake leaked authDir: ${wakeRes.text}`);
    });

    await ctx.check('Live POST /api/whatsapp/send-result renders real report image(s), persists durable PENDING outbox job, renders in /whatsapp UI, and cancels cleanly', async () => {
      const waPatientName = `مريض اختبار واتساب حي ${suffix}`;
      const pRes = await ctx.api.request('/api/patients', {
        method: 'POST',
        body: {
          name: waPatientName,
          gender: 'MALE',
          ageYears: 34,
          phone: '07708889911',
        },
      });
      assert.ok(pRes.status === 200 || pRes.status === 201, `Create WA patient failed: ${pRes.status} ${pRes.text}`);
      const patientId = pRes.json?.id;
      assert.ok(patientId, `WA patient ID missing: ${pRes.text}`);

      const sRes = await ctx.api.request('/api/samples', {
        method: 'POST',
        body: {
          patientId,
          tests: [fbs.id],
          priceTotal: 5000,
          paidAmount: 5000,
        },
      });
      assert.equal(sRes.status, 201, `Create WA sample failed: ${sRes.status} ${sRes.text}`);
      const sampleId = sRes.json?.id;
      assert.ok(sampleId, `WA sample ID missing: ${sRes.text}`);

      const rRes = await ctx.api.request(`/api/samples/${encodeURIComponent(sampleId)}/results`, {
        method: 'PUT',
        body: {
          results: [{ testId: fbs.id, resultValue: '108' }],
          status: 'COMPLETED',
          markReady: true,
        },
      });
      assert.equal(rRes.status, 200, `PUT /api/samples/${sampleId}/results failed: ${rRes.status} ${rRes.text}`);

      let jobId = '';
      let cleanedUp = false;
      try {
        // Call send-result WITHOUT pre-supplied imagesBase64 so the production server renders real report image(s)
        const sendRes = await ctx.api.request('/api/whatsapp/send-result', {
          method: 'POST',
          body: {
            sampleId,
            phone: '07708889911',
            autoSend: true,
            directSend: true,
            forceSend: true,
          },
          timeoutMs: 90_000,
        });
        assert.equal(
          sendRes.status,
          202,
          `Expected HTTP 202 from POST /api/whatsapp/send-result, got ${sendRes.status}: ${sendRes.text}`
        );
        assert.equal(sendRes.json?.success, true, `Expected success === true: ${sendRes.text}`);
        assert.equal(sendRes.json?.delivered, false, `Expected delivered === false while offline: ${sendRes.text}`);
        assert.equal(sendRes.json?.queued, true, `Expected queued === true: ${sendRes.text}`);
        jobId = String(sendRes.json?.jobId || '');
        assert.ok(jobId, `Expected non-empty jobId in 202 response: ${sendRes.text}`);
        assert.equal(sendRes.json?.status, 'PENDING', `Expected status === PENDING: ${sendRes.text}`);
        assert.ok(
          Number(sendRes.json?.imagesSentCount) >= 1,
          `Expected imagesSentCount >= 1 (real rendered report images), got ${sendRes.json?.imagesSentCount}`
        );

        // Immediately verify durable Outbox persistence with attempts === 0 and hasMedia === true
        const outbox1 = await ctx.api.request('/api/whatsapp/outbox');
        assert.equal(outbox1.status, 200, `GET /api/whatsapp/outbox failed: ${outbox1.status} ${outbox1.text}`);
        const jobs1: any[] = Array.isArray(outbox1.json?.jobs) ? outbox1.json.jobs : [];
        const job1 = jobs1.find((j) => j.id === jobId);
        assert.ok(job1, `Queued jobId=${jobId} not listed in GET /api/whatsapp/outbox`);
        assert.equal(job1.status, 'PENDING', `Expected outbox job status PENDING, got ${job1.status}`);
        assert.equal(job1.attempts, 0, `Expected attempts === 0 (not burned while offline), got ${job1.attempts}`);
        assert.equal(job1.hasMedia, true, `Expected hasMedia === true for queued report image job`);

        // Verify live /whatsapp monitor renders the queued patient & "قيد الانتظار" badge cleanly
        await ctx.goto('/whatsapp');
        await ctx.waitForText(waPatientName, 25_000);
        await ctx.waitForText('قيد الانتظار', 20_000);
        await sleep(300);
        await ctx.assertCleanPage('/whatsapp (outbox monitor)');
        assert.equal(
          ctx.consoleErrors.length,
          0,
          `Unexpected console errors on /whatsapp outbox monitor: ${ctx.consoleErrors.join(' | ')}`
        );

        // Wait 3 seconds and confirm job stays PENDING (never dead-lettered)
        await sleep(3_000);
        let outbox2 = await ctx.api.request('/api/whatsapp/outbox');
        assert.equal(outbox2.status, 200);
        let job2 = (Array.isArray(outbox2.json?.jobs) ? outbox2.json.jobs : []).find((j: any) => j.id === jobId);
        if (job2?.status === 'PROCESSING') {
          await sleep(250);
          outbox2 = await ctx.api.request('/api/whatsapp/outbox');
          assert.equal(outbox2.status, 200);
          job2 = (Array.isArray(outbox2.json?.jobs) ? outbox2.json.jobs : []).find((j: any) => j.id === jobId);
        }
        assert.ok(job2, `Queued jobId=${jobId} missing from outbox after 3s wait`);
        assert.equal(job2.status, 'PENDING', `Expected job ${jobId} to remain PENDING after 3s, got ${job2.status}`);
        assert.equal(job2.attempts, 0, `Expected attempts === 0 after 3s offline wait, got ${job2.attempts}`);

        // Clean up via DELETE /api/whatsapp/outbox/[id]/retry
        const cancelRes = await ctx.api.request(`/api/whatsapp/outbox/${encodeURIComponent(jobId)}/retry`, {
          method: 'DELETE',
        });
        assert.equal(
          cancelRes.status,
          200,
          `DELETE /api/whatsapp/outbox/${jobId}/retry failed: ${cancelRes.status} ${cancelRes.text}`
        );
        assert.equal(
          cancelRes.json?.job?.status,
          'CANCELLED',
          `Expected cancelled job.status === 'CANCELLED', got ${cancelRes.text}`
        );
        cleanedUp = true;
      } finally {
        if (jobId && !cleanedUp) {
          await ctx.api
            .request(`/api/whatsapp/outbox/${encodeURIComponent(jobId)}/retry`, { method: 'DELETE' })
            .catch(() => undefined);
        }
      }
    });

    await ctx.check('Live workspace (/): new-sample registration + immediate WhatsApp click inside <900ms auto-save window has zero 409 race, zero duplicate samples, single status check & real report images', async () => {
      const racePatientName = `مريض سباق واتساب ${suffix}`;

      // Track initial ReceptionSidebar 2800ms passive status fetch so it never collides with click assertions
      let initialPassiveStatusSeen = false;
      const onInitialPassiveStatus = (res: HTTPResponse) => {
        try {
          const parsed = new URL(res.url());
          if (parsed.pathname === '/api/whatsapp/status' && res.request().method() === 'GET') {
            initialPassiveStatusSeen = true;
          }
        } catch {}
      };
      ctx.page.on('response', onInitialPassiveStatus);

      const postSamples: Array<{ status: number; url: string }> = [];
      const putResults: Array<{ status: number; url: string }> = [];
      const getWaStatus: Array<{ status: number; url: string }> = [];
      const getSampleImages: Array<{ status: number; url: string }> = [];
      const networkShareDesktop: Array<{ status: number; url: string }> = [];
      let trackingClickWindow = false;

      const onTrackedResponse = (res: HTTPResponse) => {
        if (!trackingClickWindow) return;
        try {
          const parsed = new URL(res.url());
          const pathname = parsed.pathname;
          const method = res.request().method().toUpperCase();
          const status = res.status();

          if (pathname === '/api/samples' && method === 'POST') {
            postSamples.push({ status, url: res.url() });
          } else if (/^\/api\/samples\/[^/]+\/results$/.test(pathname) && (method === 'PUT' || method === 'POST' || method === 'PATCH')) {
            putResults.push({ status, url: res.url() });
          } else if (pathname === '/api/whatsapp/status' && method === 'GET') {
            getWaStatus.push({ status, url: res.url() });
          } else if (/^\/api\/samples\/[^/]+\/images$/.test(pathname) && method === 'GET') {
            getSampleImages.push({ status, url: res.url() });
          } else if (pathname === '/api/whatsapp/share-desktop') {
            networkShareDesktop.push({ status, url: res.url() });
          }
        } catch {}
      };
      ctx.page.on('response', onTrackedResponse);

      let installedFetchHook = false;
      try {
        const navStartAt = Date.now();
        await ctx.goto('/');
        await ctx.waitForText('بيانات المريض', 25_000);

        // Pre-filter catalog to FBS while patient form is still empty (zero auto-save timer yet)
        const searchSel = 'input[placeholder*="ابحث"]';
        await ctx.page.waitForSelector(searchSel, { visible: true, timeout: 15_000 });
        await ctx.setInputValue(searchSel, 'FBS');
        await ctx.waitForAnyText(['Fasting Blood Sugar', 'FBS'], 25_000);

        // Let ReceptionSidebar's one-time 2800ms passive GET /api/whatsapp/status settle before click tracking
        const passiveDeadline = navStartAt + 3_800;
        while (!initialPassiveStatusSeen && Date.now() < passiveDeadline) {
          await sleep(100);
        }
        ctx.page.off('response', onInitialPassiveStatus);
        await sleep(150);

        // Intercept ONLY /api/whatsapp/share-desktop (and stub window.open) in the page so Chromium
        // never launches WhatsApp Desktop / PowerShell on the host while ALL real APIs hit the production server.
        await ctx.page.evaluate(() => {
          const win = window as any;
          if (!win.__liveWaOrigFetch) {
            win.__liveWaOrigFetch = window.fetch.bind(window);
          }
          if (!win.__liveWaOrigOpen) {
            win.__liveWaOrigOpen = window.open;
          }
          win.__liveWaDesktopPayloads = [] as any[];
          win.__liveWaOpenCalls = [] as string[][];

          const origFetch: typeof window.fetch = win.__liveWaOrigFetch;
          window.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
            const urlStr =
              typeof input === 'string'
                ? input
                : input instanceof URL
                  ? input.toString()
                  : input && typeof (input as Request).url === 'string'
                    ? (input as Request).url
                    : '';
            if (/\/api\/whatsapp\/share-desktop(\?|$)/.test(urlStr)) {
              let parsedBody: any = null;
              try {
                const rawBody = typeof init?.body === 'string' ? init.body : '';
                parsedBody = rawBody ? JSON.parse(rawBody) : null;
              } catch {
                parsedBody = null;
              }
              win.__liveWaDesktopPayloads.push(parsedBody);
              return new Response(JSON.stringify({ ok: true, mode: 'desktop' }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
              });
            }
            return init !== undefined ? origFetch(input, init) : origFetch(input);
          }) as typeof window.fetch;

          window.open = ((...args: any[]) => {
            win.__liveWaOpenCalls.push(args.map((a) => String(a ?? '')));
            return null;
          }) as typeof window.open;
        });
        installedFetchHook = true;

        // Start tracking ALL real network responses from this point onward
        trackingClickWindow = true;

        // Fill brand-new patient rapidly + select Male + pick FBS (all well inside the 900ms auto-save debounce window)
        const patientFilled = await ctx.page.evaluate((name: string) => {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
          const setVal = (el: HTMLInputElement | null | undefined, val: string): boolean => {
            if (!el) return false;
            el.focus();
            if (setter) setter.call(el, val);
            else el.value = val;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
          };

          const nameEl =
            (document.querySelector('input[name="patientName"]') as HTMLInputElement | null) ||
            (Array.from(document.querySelectorAll('input')).find((i) =>
              /اسم المريض|الاسم/.test(i.getAttribute('placeholder') || '')
            ) as HTMLInputElement | undefined);

          const phoneEl = Array.from(document.querySelectorAll('input')).find((i) => {
            const r = i.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && (i.getAttribute('placeholder') || '').includes('07');
          }) as HTMLInputElement | undefined;

          const ageEl = Array.from(document.querySelectorAll('input')).find((i) => {
            const r = i.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) return false;
            const ph = i.getAttribute('placeholder') || '';
            const nm = i.getAttribute('name') || '';
            return ph === '0' || ph.includes('سنة') || /ageYears/i.test(nm);
          }) as HTMLInputElement | undefined;

          const maleBtn = Array.from(document.querySelectorAll('button')).find((b) => {
            const r = b.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && (b.innerText || '').trim() === 'ذكر';
          }) as HTMLButtonElement | undefined;

          const okName = setVal(nameEl, name);
          const okPhone = setVal(phoneEl, '07712223344');
          const okAge = setVal(ageEl, '29');
          if (maleBtn) maleBtn.click();
          return { okName, okPhone, okAge, okMale: Boolean(maleBtn) };
        }, racePatientName);

        assert.ok(
          patientFilled.okName && patientFilled.okPhone && patientFilled.okAge && patientFilled.okMale,
          `Failed to fill patient fields on /: ${JSON.stringify(patientFilled)}`
        );

        await sleep(30);

        // Pick FBS from the already-filtered catalog
        const addedFbs = await ctx.page.evaluate(() => {
          const rows = Array.from(document.querySelectorAll('button, div')).filter((el) => {
            const r = el.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) return false;
            const txt = (el as HTMLElement).innerText || '';
            return /Fasting Blood Sugar|FBS/i.test(txt) && txt.length < 220;
          });
          const sorted = rows.sort(
            (a, b) => (a as HTMLElement).innerText.length - (b as HTMLElement).innerText.length
          );
          const clickable = sorted.find(
            (el) =>
              el.tagName === 'BUTTON' ||
              typeof (el as any).onclick === 'function' ||
              getComputedStyle(el).cursor === 'pointer'
          );
          if (!clickable) return false;
          (clickable as HTMLElement).click();
          return true;
        });
        assert.ok(addedFbs, 'Failed to pick FBS test from catalog panel on /');

        // Wait for the FBS inline result input to mount, then enter 98 immediately
        await ctx.page.waitForFunction(
          () =>
            Array.from(document.querySelectorAll('input')).some((i) => {
              const r = i.getBoundingClientRect();
              if (r.width <= 0 || r.height <= 0) return false;
              const ph = i.getAttribute('placeholder') || '';
              return (
                i.getAttribute('data-shift-nav') === 'result' ||
                ph === '—' ||
                ph.includes('النتيجة') ||
                ph.includes('القيمة')
              );
            }),
          { timeout: 10_000, polling: 20 }
        );

        const enteredResult = await ctx.page.evaluate(() => {
          const inp = Array.from(document.querySelectorAll('input')).find((i) => {
            const r = i.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) return false;
            const ph = i.getAttribute('placeholder') || '';
            return (
              i.getAttribute('data-shift-nav') === 'result' ||
              ph === '—' ||
              ph.includes('النتيجة') ||
              ph.includes('القيمة')
            );
          }) as HTMLInputElement | undefined;
          if (!inp) return false;
          inp.focus();
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
          if (setter) setter.call(inp, '98');
          else inp.value = '98';
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          inp.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        });
        assert.ok(enteredResult, 'Could not enter inline FBS result 98 on /');
        const resultEnteredAt = Date.now();

        // Wait immediately for the WhatsApp action button to become enabled (<300ms, inside 900ms auto-save window)
        await ctx.page.waitForFunction(
          () => {
            const btn = document.querySelector('button[title*="عبر واتساب (F8)"]') as HTMLButtonElement | null;
            return Boolean(btn && !btn.disabled);
          },
          { timeout: 5_000, polling: 20 }
        );

        const clickDelayMs = Date.now() - resultEnteredAt;
        assert.ok(
          clickDelayMs < 900,
          `WhatsApp click occurred after auto-save debounce window (${clickDelayMs}ms >= 900ms)`
        );

        // Fire TWO rapid synchronous clicks + rapid F8 shortcut to prove re-entrancy guard prevents double submission
        const clickedWa = await ctx.page.evaluate(() => {
          const btn = document.querySelector('button[title*="عبر واتساب (F8)"]') as HTMLButtonElement | null;
          if (!btn || btn.disabled) return false;
          btn.click();
          btn.click();
          return true;
        });
        assert.ok(clickedWa, 'Failed to click enabled WhatsApp button on /');

        await sleep(25);
        await ctx.page.keyboard.press('F8');

        // Wait for the real POST /api/samples -> PUT /results -> GET /whatsapp/status -> GET /images -> share-desktop flow to finish
        await ctx.page.waitForFunction(
          () => {
            const win = window as any;
            const payloads = Array.isArray(win.__liveWaDesktopPayloads) ? win.__liveWaDesktopPayloads : [];
            const btn = document.querySelector('button[title*="عبر واتساب (F8)"]') as HTMLButtonElement | null;
            return payloads.length >= 1 && Boolean(btn && !btn.disabled);
          },
          { timeout: 60_000, polling: 150 }
        );

        // Wait past the 900ms auto-save debounce to verify ZERO delayed duplicate saves or extra status calls
        await sleep(1_200);

        const captured = await ctx.page.evaluate(() => {
          const win = window as any;
          return {
            desktopPayloads: Array.isArray(win.__liveWaDesktopPayloads) ? win.__liveWaDesktopPayloads : [],
            openCalls: Array.isArray(win.__liveWaOpenCalls) ? win.__liveWaOpenCalls : [],
          };
        });

        const conflict409 = postSamples.filter((r) => r.status === 409);
        assert.equal(
          conflict409.length,
          0,
          `Expected ZERO 409 responses on POST /api/samples, got ${conflict409.length}`
        );
        const created201 = postSamples.filter((r) => r.status === 200 || r.status === 201);
        assert.equal(
          created201.length,
          1,
          `Expected EXACTLY 1 successful POST /api/samples, got ${created201.length} (all: ${JSON.stringify(postSamples)})`
        );
        assert.ok(
          putResults.some((r) => r.status === 200),
          `Expected real PUT /api/samples/*/results to return 200, observed: ${JSON.stringify(putResults)}`
        );
        assert.equal(
          getWaStatus.length,
          1,
          `Expected EXACTLY 1 GET /api/whatsapp/status call (zero duplicate status checks), got ${getWaStatus.length}`
        );
        assert.equal(getWaStatus[0]?.status, 200, `Expected GET /api/whatsapp/status HTTP 200, got ${getWaStatus[0]?.status}`);
        assert.ok(
          getSampleImages.length >= 1 && getSampleImages.every((r) => r.status === 200),
          `Expected real GET /api/samples/*/images HTTP 200, observed: ${JSON.stringify(getSampleImages)}`
        );
        assert.equal(
          networkShareDesktop.length,
          0,
          `Guard violated: /api/whatsapp/share-desktop reached real server (${networkShareDesktop.length} calls)`
        );
        assert.equal(
          captured.desktopPayloads.length,
          1,
          `Expected EXACTLY 1 captured share-desktop dispatch (re-entrancy guard), got ${captured.desktopPayloads.length}`
        );
        assert.equal(
          captured.desktopPayloads[0]?.phone,
          '9647712223344',
          `Unexpected normalized phone in share-desktop payload: ${captured.desktopPayloads[0]?.phone}`
        );
        assert.ok(
          Array.isArray(captured.desktopPayloads[0]?.imagesBase64) &&
            captured.desktopPayloads[0].imagesBase64.length >= 1 &&
            String(captured.desktopPayloads[0].imagesBase64[0]).startsWith('data:image/'),
          'Captured share-desktop payload must contain >= 1 real rendered data:image/ report image'
        );
        assert.equal(
          captured.openCalls.length,
          0,
          `Expected zero external window.open calls, got: ${JSON.stringify(captured.openCalls)}`
        );

        // Verify via GET /api/samples?query=... that EXACTLY ONE sample was created in SQLite
        const samplesRes = await ctx.api.request<any>(
          `/api/samples?query=${encodeURIComponent(racePatientName)}`
        );
        assert.equal(samplesRes.status, 200, `GET /api/samples?query failed: ${samplesRes.status} ${samplesRes.text}`);
        const sampleList: any[] = Array.isArray(samplesRes.json)
          ? samplesRes.json
          : Array.isArray(samplesRes.json?.samples)
            ? samplesRes.json.samples
            : [];
        const matchingSamples = sampleList.filter((s) => s?.patient?.name === racePatientName);
        assert.equal(
          matchingSamples.length,
          1,
          `Expected EXACTLY ONE sample created for "${racePatientName}", found ${matchingSamples.length}`
        );
        const savedFbsRow = (matchingSamples[0]?.tests || []).find((t: any) => t.testId === fbs.id);
        assert.equal(
          String(savedFbsRow?.resultValue ?? ''),
          '98',
          `Expected persisted FBS resultValue "98", got "${savedFbsRow?.resultValue}"`
        );

        await ctx.assertCleanPage('/ (immediate WhatsApp race)');
        assert.equal(
          ctx.consoleErrors.length,
          0,
          `Unexpected console errors during workspace WhatsApp click: ${ctx.consoleErrors.join(' | ')}`
        );
      } finally {
        trackingClickWindow = false;
        ctx.page.off('response', onInitialPassiveStatus);
        ctx.page.off('response', onTrackedResponse);
        if (installedFetchHook) {
          await ctx.page
            .evaluate(() => {
              const win = window as any;
              if (win.__liveWaOrigFetch) {
                window.fetch = win.__liveWaOrigFetch;
                delete win.__liveWaOrigFetch;
              }
              if (win.__liveWaOrigOpen) {
                window.open = win.__liveWaOrigOpen;
                delete win.__liveWaOrigOpen;
              }
              delete win.__liveWaDesktopPayloads;
              delete win.__liveWaOpenCalls;
            })
            .catch(() => undefined);
        }
      }
    });

    await ctx.check('Live SSE labryo:whatsapp-status & ReceptionSidebar real-time status dot transitions cleanly in Chromium', async () => {
      const currentPath = (() => {
        try {
          return new URL(ctx.page.url()).pathname;
        } catch {
          return '';
        }
      })();
      if (currentPath !== '/') {
        await ctx.goto('/');
        await ctx.waitForText('بيانات المريض', 25_000);
        // Wait past ReceptionSidebar's 2800ms mount-time passive status check so it cannot overwrite dispatched test states
        await sleep(3_200);
      } else {
        ctx.resetPageDiagnostics();
      }

      // Open the auto-hide sidebar on '/' so the live status dot is visibly rendered during verification
      const openedSidebar = await ctx.page.evaluate(() => {
        const toggleBtn = document.querySelector(
          'button[aria-label="إظهار قائمة الأقسام الرئيسية"]'
        ) as HTMLButtonElement | null;
        if (toggleBtn) {
          toggleBtn.click();
          return true;
        }
        return false;
      });

      const dotSelector = 'aside.reception-sidebar a[href="/whatsapp"] span[title]';
      try {
        await ctx.page.waitForSelector(dotSelector, { timeout: 15_000 });

        const transitions: Array<{
          detail: Record<string, any>;
          expectedTitle: string;
          expectedBg: string;
        }> = [
          {
            detail: { connected: true, status: 'CONNECTED' },
            expectedTitle: 'واتساب متصل ونشط',
            expectedBg: 'rgb(22, 163, 74)',
          },
          {
            detail: { connected: false, status: 'RECONNECTING', reconnecting: true },
            expectedTitle: 'واتساب يعيد الاتصال تلقائياً...',
            expectedBg: 'rgb(245, 158, 11)',
          },
          {
            detail: { connected: false, status: 'DISCONNECTED' },
            expectedTitle: 'واتساب غير مرتبط',
            expectedBg: 'rgb(148, 163, 184)',
          },
        ];

        for (const step of transitions) {
          await ctx.page.evaluate((payload: Record<string, any>) => {
            window.dispatchEvent(new CustomEvent('labryo:whatsapp-status', { detail: payload }));
          }, step.detail);

          await ctx.page.waitForFunction(
            (sel: string, expTitle: string, expBg: string) => {
              const dot = document.querySelector(sel) as HTMLElement | null;
              if (!dot) return false;
              return (
                dot.getAttribute('title') === expTitle &&
                getComputedStyle(dot).backgroundColor === expBg
              );
            },
            { timeout: 5_000, polling: 50 },
            dotSelector,
            step.expectedTitle,
            step.expectedBg
          );

          const observed = await ctx.page.evaluate((sel: string) => {
            const dot = document.querySelector(sel) as HTMLElement | null;
            return {
              title: dot?.getAttribute('title') || '',
              bg: dot ? getComputedStyle(dot).backgroundColor : '',
            };
          }, dotSelector);

          assert.equal(
            observed.title,
            step.expectedTitle,
            `Expected sidebar dot title "${step.expectedTitle}", got "${observed.title}"`
          );
          assert.equal(
            observed.bg,
            step.expectedBg,
            `Expected sidebar dot backgroundColor "${step.expectedBg}", got "${observed.bg}"`
          );
        }

        await ctx.assertCleanPage('/ (ReceptionSidebar live whatsapp dot)');
        assert.equal(
          ctx.consoleErrors.length,
          0,
          `Unexpected console errors on / during sidebar WhatsApp dot check: ${ctx.consoleErrors.join(' | ')}`
        );
      } finally {
        if (openedSidebar) {
          await ctx.page
            .evaluate(() => {
              const toggleBtn = document.querySelector(
                'button[aria-label="إظهار قائمة الأقسام الرئيسية"]'
              ) as HTMLButtonElement | null;
              if (toggleBtn) toggleBtn.click();
            })
            .catch(() => undefined);
        }
      }
    });

    // Clean up temporary virtual device
    if (deviceId) {
      await ctx.api.request(`/api/devices/${deviceId}`, { method: 'DELETE' });
    }
  },
};
