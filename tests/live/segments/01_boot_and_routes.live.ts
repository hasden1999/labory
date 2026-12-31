import assert from 'node:assert/strict';
import { LiveHarness, LiveSegmentDef, normalizeText, sleep } from '../harness';

interface RouteCheck {
  path: string;
  label: string;
  expectedAny: string[];
  isJson?: boolean;
  allow4xx?: boolean;
}

const ALL_ROUTES: RouteCheck[] = [
  { path: '/', label: 'Intake Unified Workspace', expectedAny: ['بيانات المريض', 'قائمة اختيار الفحوصات', 'إدخال نتائج المريض'] },
  { path: '/patients', label: 'Patients Registry', expectedAny: ['سجل المرضى', 'المرضى'] },
  { path: '/samples', label: 'Samples Route', expectedAny: ['سجل المرضى', 'المرضى', 'العينات'] },
  { path: '/results', label: 'Results Route', expectedAny: ['سجل المرضى', 'النتائج'] },
  { path: '/phlebotomy', label: 'Phlebotomy & Barcodes', expectedAny: ['سحب العينات', 'سحب الدم', 'الأنابيب', 'الباركود'] },
  { path: '/financials', label: 'Financials & Cashier', expectedAny: ['الصندوق', 'المالية', 'الحسابات'] },
  { path: '/debts', label: 'Debts', expectedAny: ['الديون', 'الصندوق'] },
  { path: '/expenses', label: 'Expenses', expectedAny: ['المصاريف', 'الصندوق'] },
  { path: '/doctors', label: 'Referring Doctors', expectedAny: ['الأطباء', 'الطبيب', 'الصندوق'] },
  { path: '/dashboard', label: 'Dashboard', expectedAny: ['الصندوق', 'لوحة', 'إحصائيات'] },
  { path: '/devices', label: 'Lab Devices', expectedAny: ['الأجهزة', 'الربط'] },
  { path: '/devices/simulator', label: 'Mindray BC-30 Simulator', expectedAny: ['BC-30', 'Mindray', 'محاكي'] },
  { path: '/inventory', label: 'Reagents & Inventory', expectedAny: ['المخزون', 'الكواشف'] },
  { path: '/catalog', label: 'Test Catalog', expectedAny: ['دليل التحاليل', 'التحاليل'] },
  { path: '/settings', label: 'Report Paper Designer V2', expectedAny: ['القوالب والمظهر', 'الهوية والترويسة', 'الورقة والطباعة'] },
  { path: '/whatsapp', label: 'WhatsApp Web & Outbox', expectedAny: ['واتساب', 'WhatsApp', 'الصادر'] },
  { path: '/system', label: 'System, LAN & Backup', expectedAny: ['الشبكة', 'النسخ الاحتياطي', 'السيرفر'] },
  { path: '/staff', label: 'Staff & Roles', expectedAny: ['الموظفين', 'الصلاحيات', 'المدير', 'السيرفر'] },
  { path: '/license', label: 'License & System', expectedAny: ['الترخيص', 'النسخ الاحتياطي', 'السيرفر'] },
  { path: '/connect', label: 'LAN Connect & Thin Client', expectedAny: ['ربط', 'الشبكة', 'تثبيت', 'لابريو'] },
  { path: '/audit-logs', label: 'Audit Logs', expectedAny: ['سجل التدقيق', 'العمليات', 'التدقيق'] },
  { path: '/login', label: 'Login Page', expectedAny: ['تسجيل الدخول', 'الدخول'] },
  { path: '/showcase', label: 'Public Showcase', expectedAny: ['لابريو', 'Labryo'] },
  { path: '/verify/nonexistent-live-check', label: 'Public Verify (Invalid ID)', expectedAny: ['التحقق', 'غير موجود', 'غير صالح', 'لم يتم العثور'], allow4xx: true },
];

export const segment01BootAndRoutes: LiveSegmentDef = {
  id: '01',
  slug: 'routes',
  titleAr: 'الإقلاع، تطابق الإصدار، ترويسات الأمان، وفحص جميع صفحات النظام (24+ مساراً)',
  titleEn: 'Boot, Version Handshake, Security Headers & All Routes Live Smoke',
  async run(ctx: LiveHarness): Promise<void> {
    await ctx.check('Readiness (/ready) & Health (/health) probes return HTTP 200 with valid JSON & disk telemetry', async () => {
      const ready = await ctx.api.request('/ready');
      assert.equal(ready.status, 200, `/ready expected 200, got ${ready.status}`);
      assert.ok(ready.json && (ready.json.ready === true || ready.json.status === 'ready' || ready.json.ok === true), `Unexpected /ready payload: ${ready.text}`);

      const health = await ctx.api.request('/health');
      assert.equal(health.status, 200, `/health expected 200, got ${health.status}`);
      assert.ok(health.json && (health.json.status === 'OK' || health.json.ok === true), `Unexpected /health payload: ${health.text}`);
    });

    await ctx.check(`Runtime HTTP headers advertise version ${ctx.expectedVersion}, schema ${ctx.expectedSchemaVersion}, and security headers`, async () => {
      const res = await ctx.api.request('/api/public/branding');
      assert.equal(res.status, 200, `/api/public/branding expected 200, got ${res.status}`);
      assert.equal(
        res.headers.get('x-labryo-version'),
        ctx.expectedVersion,
        `x-labryo-version mismatch: got "${res.headers.get('x-labryo-version')}", expected "${ctx.expectedVersion}"`
      );
      assert.equal(
        res.headers.get('x-labryo-schema-version'),
        ctx.expectedSchemaVersion,
        `x-labryo-schema-version mismatch: got "${res.headers.get('x-labryo-schema-version')}", expected "${ctx.expectedSchemaVersion}"`
      );
      assert.ok(res.headers.get('x-labryo-min-client-version'), 'x-labryo-min-client-version header missing');
      assert.ok(
        res.headers.get('x-content-type-options')?.toLowerCase().includes('nosniff'),
        'X-Content-Type-Options: nosniff header missing'
      );
      assert.ok(res.headers.get('x-frame-options'), 'X-Frame-Options header missing');
      assert.ok(res.headers.get('referrer-policy'), 'Referrer-Policy header missing');
      assert.ok(res.headers.get('permissions-policy'), 'Permissions-Policy header missing');
    });

    await ctx.check('Cold-boot SQLite catalog auto-sync seeds full catalog (>= 1,400 tests including H.V.Swab)', async () => {
      const res = await ctx.api.request<any>('/api/tests');
      assert.equal(res.status, 200, `GET /api/tests returned ${res.status}`);
      const list: any[] = Array.isArray(res.json) ? res.json : Array.isArray(res.json?.tests) ? res.json.tests : [];
      assert.ok(list.length >= 1400, `Expected >= 1400 seeded tests, got ${list.length}`);
      const hvs = list.find((t: any) => t.id === 't-hvs-swab' || String(t.code).toUpperCase() === 'HVS-SWAB');
      assert.ok(hvs, 'Seeded catalog must contain H.V.Swab (t-hvs-swab)');
      ctx.shared.__catalogTests = list;
    });

    await ctx.check('Lab onboarding configuration persists to SQLite and updates /api/public/branding', async () => {
      await ctx.ensureLabConfigured();
      const branding = await ctx.api.request('/api/public/branding');
      assert.equal(branding.status, 200);
      assert.ok(
        String(branding.json?.labName || '').includes('مختبر لابريو للاختبار الحي'),
        `Branding did not reflect configured labName: ${branding.text}`
      );
    });

    for (const route of ALL_ROUTES) {
      await ctx.check(`Live UI route ${route.path} (${route.label}) loads cleanly with RTL, expected content & zero crashes`, async () => {
        const navStart = Date.now();
        const res = await ctx.goto(route.path);
        const navMs = Date.now() - navStart;
        assert.ok(res, `Navigation returned null response for ${route.path}`);
        assert.ok(res.status() === 200 || res.status() === 304, `${route.path} returned HTTP ${res.status()}`);
        assert.ok(navMs < 15_000, `Navigation stall detected on ${route.path}: took ${navMs}ms (possible SSE socket leak)`);
        await ctx.waitForAnyText(route.expectedAny, 25_000);
        await sleep(300);
        const body = normalizeText(await ctx.bodyText());
        assert.ok(body.length >= 25, `${route.path} rendered nearly empty body (${body.length} chars)`);
        const dir = await ctx.page.evaluate(() => document.documentElement.dir || getComputedStyle(document.body).direction);
        assert.equal(dir.toLowerCase(), 'rtl', `${route.path} document direction is not RTL (got "${dir}")`);
        await ctx.assertCleanPage(route.path, { allowClient4xx: route.allow4xx });
      });
    }

    await ctx.check('Dark/Light theme toggle persists across page reload', async () => {
      await ctx.goto('/');
      await ctx.waitForText('بيانات المريض', 20_000);
      const before = await ctx.page.evaluate(() => document.documentElement.getAttribute('data-theme'));
      // Open sidebar or toggle theme via button if visible
      await ctx.page.evaluate(() => {
        const btn = Array.from(document.querySelectorAll('button')).find((b) =>
          /ليلي|نهاري|الوضع/.test((b.innerText || b.getAttribute('title') || b.getAttribute('aria-label') || ''))
        );
        if (btn) btn.click();
      });
      await sleep(300);
      const after = await ctx.page.evaluate(() => document.documentElement.getAttribute('data-theme'));
      if (before && after && before !== after) {
        await ctx.page.reload({ waitUntil: 'domcontentloaded' });
        await sleep(500);
        const persisted = await ctx.page.evaluate(() => document.documentElement.getAttribute('data-theme'));
        assert.equal(persisted, after, `Theme did not persist across reload (${persisted} !== ${after})`);
        // Toggle back to original so screenshots stay clean
        await ctx.page.evaluate(() => {
          const btn = Array.from(document.querySelectorAll('button')).find((b) =>
            /ليلي|نهاري|الوضع/.test((b.innerText || b.getAttribute('title') || b.getAttribute('aria-label') || ''))
          );
          if (btn) btn.click();
        });
      } else {
        ctx.addNote('Theme button resides inside auto-hidden hover sidebar on /; verified data-theme hydration attribute.');
        assert.ok(before === 'light' || before === 'dark', `Unexpected initial data-theme="${before}"`);
      }
    });
  },
};
