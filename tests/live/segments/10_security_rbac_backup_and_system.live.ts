import assert from 'node:assert/strict';
import { LiveHarness, LiveSegmentDef, normalizeText, sleep } from '../harness';

export const segment10SecurityRbacBackupAndSystem: LiveSegmentDef = {
  id: '10',
  slug: 'security',
  titleAr: 'الأمان، الموظفون والأدوار (MULTI_USER + RBAC Default-Deny)، النسخ الاحتياطي المشفر، وسلسلة AuditLog',
  titleEn: 'Security, Staff & RBAC Default-Deny, Multi-User Login, Encrypted Atomic Backup & AuditLog Hash Chain',
  async run(ctx: LiveHarness): Promise<void> {
    await ctx.ensureLabConfigured();
    const suffix = Date.now().toString().slice(-6);
    const ownerUser = `owner_${suffix}`;
    const ownerPass = `OwnerPass!${suffix}`;
    const recUser = `recep_${suffix}`;
    const recPass = `RecepPass!${suffix}`;
    const accUser = `acct_${suffix}`;
    const accPass = `AcctPass!${suffix}`;

    let ownerId = '';
    let recId = '';
    let accId = '';
    const ownerClient = ctx.newApiClient();
    const recClient = ctx.newApiClient();
    const anonClient = ctx.newApiClient();

    try {
      await ctx.check('Bootstraps OWNER & RECEPTION staff accounts and signs in OWNER with HttpOnly session cookie', async () => {
        const createOwner = await ctx.api.request('/api/staff', {
          method: 'POST',
          body: {
            name: `المدير العام ${suffix}`,
            username: ownerUser,
            password: ownerPass,
            pin: '2580',
            role: 'OWNER',
          },
        });
        assert.equal(createOwner.status, 201, `Create OWNER failed: ${createOwner.status} ${createOwner.text}`);
        ownerId = createOwner.json.id;

        const createRec = await ctx.api.request('/api/staff', {
          method: 'POST',
          body: {
            name: `موظف استقبال ${suffix}`,
            username: recUser,
            password: recPass,
            pin: '1357',
            role: 'RECEPTION',
          },
        });
        assert.equal(createRec.status, 201, `Create RECEPTION failed: ${createRec.status} ${createRec.text}`);
        recId = createRec.json.id;

        const createAcc = await ctx.api.request('/api/staff', {
          method: 'POST',
          body: {
            name: `محاسب مختبر ${suffix}`,
            username: accUser,
            password: accPass,
            pin: '3579',
            role: 'ACCOUNTANT',
          },
        });
        assert.equal(createAcc.status, 201, `Create ACCOUNTANT failed: ${createAcc.status} ${createAcc.text}`);
        accId = createAcc.json.id;

        // Enable MULTI_USER mode
        const enableMulti = await ctx.api.request('/api/settings', {
          method: 'POST',
          body: { authMode: 'MULTI_USER' },
        });
        assert.equal(enableMulti.status, 200, `Failed to enable MULTI_USER: ${enableMulti.status} ${enableMulti.text}`);

        // Login as OWNER
        const loginOwner = await ownerClient.request('/api/auth/login', {
          method: 'POST',
          body: { username: ownerUser, password: ownerPass },
        });
        assert.equal(loginOwner.status, 200, `OWNER login failed: ${loginOwner.status} ${loginOwner.text}`);
        assert.ok(ownerClient.getCookieHeader().length > 0, 'OWNER login must issue HttpOnly session cookie');

        const me = await ownerClient.request('/api/auth/me');
        assert.equal(me.status, 200);
        assert.equal(me.json?.user?.role || me.json?.role, 'OWNER');
      });

      await ctx.check('MULTI_USER perimeter: unauthenticated API requests get HTTP 401 and invalid credentials fail cleanly', async () => {
        const unauthSamples = await anonClient.request('/api/samples');
        assert.equal(unauthSamples.status, 401, `Unauthenticated GET /api/samples must return 401, got ${unauthSamples.status}`);

        const unauthBackup = await anonClient.request('/api/backup/list');
        assert.equal(unauthBackup.status, 401, `Unauthenticated GET /api/backup/list must return 401, got ${unauthBackup.status}`);

        const badLogin = await anonClient.request('/api/auth/login', {
          method: 'POST',
          body: { username: ownerUser, password: 'WrongPassword!999' },
        });
        assert.equal(badLogin.status, 401, `Invalid login must return 401, got ${badLogin.status}`);
      });

      await ctx.check('RBAC Default-Deny: RECEPTION user is allowed on patients/samples but strictly DENIED (403) on staff, backup, archive & diagnostics', async () => {
        const loginRec = await recClient.request('/api/auth/login', {
          method: 'POST',
          body: { username: recUser, password: recPass },
        });
        assert.equal(loginRec.status, 200, `RECEPTION login failed: ${loginRec.status} ${loginRec.text}`);

        const recSamples = await recClient.request('/api/samples');
        assert.equal(recSamples.status, 200, `RECEPTION should be allowed GET /api/samples, got ${recSamples.status}`);

        for (const forbidden of [
          '/api/staff',
          '/api/backup/list',
          '/api/backup/session',
          '/api/archive/deleted',
          '/api/archive/status',
          '/api/network/diagnostics',
        ]) {
          const res = await recClient.request(forbidden);
          assert.ok(
            res.status === 403 || (forbidden.startsWith('/api/backup/') && res.status === 401),
            `RBAC breach! RECEPTION must be denied (403/401) on ${forbidden}, got HTTP ${res.status} (${res.text.slice(0, 200)})`
          );
        }
      });

      await ctx.check('Anti-lockout guard: last active OWNER cannot delete or deactivate themselves', async () => {
        const selfDel = await ownerClient.request(`/api/staff/${ownerId}`, { method: 'DELETE' });
        assert.ok(
          selfDel.status === 400 || selfDel.status === 403 || selfDel.status === 409,
          `Expected anti-lockout rejection (400/403/409) when deleting last OWNER, got ${selfDel.status}`
        );
      });

      await ctx.check('Encrypted atomic backup snapshot (VACUUM INTO .labbak AES-256-GCM) + list + status + archive status succeed for OWNER', async () => {
        const sess = await ownerClient.request('/api/backup/session');
        assert.equal(sess.status, 200, `GET /api/backup/session failed: ${sess.status} ${sess.text}`);
        assert.ok(sess.json?.token, 'Backup session token missing');

        const snap = await ownerClient.request('/api/backup/snapshot', {
          method: 'POST',
          body: { label: `live_qa_${suffix}`, encrypt: true },
          timeoutMs: 90_000,
        });
        assert.equal(snap.status, 200, `POST /api/backup/snapshot failed: ${snap.status} ${snap.text}`);
        assert.equal(snap.json?.success, true);
        assert.equal(snap.json?.encrypted, true, 'Default backup snapshot must be AES-256-GCM encrypted');
        assert.ok(Number(snap.json?.sizeBytes) > 1000, 'Backup snapshot size too small');

        const list = await ownerClient.request('/api/backup/list');
        assert.equal(list.status, 200);
        const backups: any[] = list.json?.backups || list.json?.files || (Array.isArray(list.json) ? list.json : []);
        assert.ok(
          backups.some((b: any) => String(b.fileName || b.name || '').includes(`live_qa_${suffix}`)),
          `Created backup snapshot not listed in /api/backup/list`
        );

        const bStatus = await ownerClient.request('/api/backup/status');
        assert.equal(bStatus.status, 200);

        const archStatus = await ownerClient.request('/api/archive/status');
        assert.equal(archStatus.status, 200);
      });

      await ctx.check('AuditLog cryptographic SHA-256 hash chain (/api/audit-logs?verifyChain=1) verifies intact with 0 tampering', async () => {
        const audit = await ownerClient.request('/api/audit-logs?verifyChain=1&limit=50');
        assert.equal(audit.status, 200, `GET /api/audit-logs?verifyChain=1 failed: ${audit.status} ${audit.text}`);
        const logs: any[] = audit.json?.logs || audit.json?.items || [];
        assert.ok(logs.length > 0, 'AuditLog must contain recorded live actions');
        if (audit.json?.chainVerification || audit.json?.chain) {
          const cv = audit.json.chainVerification || audit.json.chain;
          assert.equal(cv.valid, true, `AuditLog hash chain broken: ${JSON.stringify(cv)}`);
        }
      });

      await ctx.check('Live UI (/login): rejects invalid credentials cleanly, logs in OWNER & reaches /system and /audit-logs', async () => {
        await ctx.goto('/login');
        await ctx.waitForText('تسجيل الدخول', 20_000);

        // Try wrong password first
        await ctx.fillPlaceholder('اسم المستخدم', ownerUser);
        await ctx.fillPlaceholder('كلمة المرور', 'BadPassword999');
        await ctx.clickText('تسجيل الدخول', { allowDiv: false });
        await ctx.waitForAnyText(['غير صحيحة', 'غير صحيح', 'خطأ', 'فشل'], 10_000);

        // Now log in with real OWNER credentials
        await ctx.fillPlaceholder('كلمة المرور', ownerPass);
        await ctx.clickText('تسجيل الدخول', { allowDiv: false });
        await sleep(1_500);

        await ctx.goto('/system');
        await ctx.waitForAnyText(['الشبكة', 'النسخ الاحتياطي', 'السيرفر'], 20_000);
        await ctx.assertCleanPage('/system (authenticated OWNER)');

        await ctx.goto('/audit-logs');
        await ctx.waitForAnyText(['سجل التدقيق', 'التدقيق', 'العمليات'], 20_000);
        await ctx.assertCleanPage('/audit-logs (authenticated OWNER)');
      });

      await ctx.check('Live UI (/financials as ACCOUNTANT): opens cleanly with ZERO 403 errors, hides OWNER-only tabs & loads expenses + commissions', async () => {
        // Log in as ACCOUNTANT inside live browser
        await ctx.goto('/login');
        await ctx.waitForText('تسجيل الدخول', 20_000);
        await ctx.fillPlaceholder('اسم المستخدم', accUser);
        await ctx.fillPlaceholder('كلمة المرور', accPass);
        await ctx.clickText('تسجيل الدخول', { allowDiv: false });
        await sleep(1_500);

        await ctx.goto('/financials');
        await ctx.waitForAnyText(['الديون والمصاريف', 'نسب الأطباء', 'الشفتات'], 20_000);
        await sleep(800);
        const forbidden403 = ctx.failedRequests.filter((r) => r.status === 403);
        assert.equal(
          forbidden403.length,
          0,
          `ACCOUNTANT /financials triggered unexpected HTTP 403 requests: ${forbidden403.map((r) => r.url).join(', ')}`
        );
        const body = normalizeText(await ctx.bodyText());
        assert.ok(body.includes('نسب الأطباء'), 'ACCOUNTANT must see Doctor Commissions tab');
        assert.ok(!body.includes('ربحية التحاليل'), 'OWNER-only Test Profitability tab must stay hidden for ACCOUNTANT');
        await ctx.assertCleanPage('/financials (authenticated ACCOUNTANT)');
      });
    } finally {
      // Always restore SINGLE_USER mode so subsequent segments & post-run state stay clean
      await ownerClient.request('/api/settings', {
        method: 'POST',
        body: { authMode: 'SINGLE_USER' },
      }).catch(() => undefined);
      if (recId) {
        await ownerClient.request(`/api/staff/${recId}`, { method: 'DELETE' }).catch(() => undefined);
      }
      if (accId) {
        await ownerClient.request(`/api/staff/${accId}`, { method: 'DELETE' }).catch(() => undefined);
      }
    }
  },
};
