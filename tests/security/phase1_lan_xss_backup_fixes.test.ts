/**
 * Phase 1 Security, XSS, QR Verification & Backup Restore Regression Suite
 *
 * Strictly isolated inside `os.tmpdir()` — never reads or modifies production `lab.db` or `apps/web/data/`.
 *
 * Run with: npx tsx tests/security/phase1_lan_xss_backup_fixes.test.ts
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '..', '..');

function pushSchemaToTempDb(dbPath: string): void {
  const prismaCli = require.resolve('prisma/build/index.js');
  const schemaPath = path.join(ROOT, 'apps', 'web', 'prisma', 'schema.prisma');
  const dbUrl = prepareSqliteFixture(dbPath);
  execFileSync(
    process.execPath,
    [prismaCli, 'db', 'push', '--schema', schemaPath, '--skip-generate', '--accept-data-loss'],
    {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: dbUrl },
      stdio: 'pipe',
      windowsHide: true,
    }
  );
}

async function runTests() {
  console.log('==================================================================');
  console.log('🛡️  PHASE 1 LAN, XSS, QR VERIFY & BACKUP RESTORE SECURITY SUITE');
  console.log('==================================================================\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-phase1-sec-'));
  const tmpDbPath = path.join(tmpDir, 'lab.db');
  const tmpDbUrl = `file:${tmpDbPath.replace(/\\/g, '/')}`;

  const prevEnv = {
    LABRYO_DATA_DIR: process.env.LABRYO_DATA_DIR,
    DATABASE_URL: process.env.DATABASE_URL,
    LABRYO_DEVICE_SECRET: process.env.LABRYO_DEVICE_SECRET,
    JWT_SECRET: process.env.JWT_SECRET,
    LAB_LAN_CLIENT_MODE: process.env.LAB_LAN_CLIENT_MODE,
    NEXT_PHASE: process.env.NEXT_PHASE,
    LABRYO_ALLOW_AUTO_PAIR: process.env.LABRYO_ALLOW_AUTO_PAIR,
  };

  process.env.LABRYO_DATA_DIR = tmpDir;
  process.env.DATABASE_URL = tmpDbUrl;
  delete process.env.LABRYO_DEVICE_SECRET;
  delete process.env.JWT_SECRET;
  delete process.env.LAB_LAN_CLIENT_MODE;
  delete process.env.NEXT_PHASE;

  pushSchemaToTempDb(tmpDbPath);

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const { NextRequest } = await import('next/server');
  const { middleware } = await import('../../apps/web/src/middleware');
  const netMgr = await import('../../apps/web/src/lib/networkDeviceManager');
  const devicesRoute = await import('../../apps/web/src/app/api/network/devices/route');
  const eventsRoute = await import('../../apps/web/src/app/api/network/events/route');
  const pairRoute = await import('../../apps/web/src/app/api/network/pair/route');
  const barcodeRoute = await import('../../apps/web/src/app/api/samples/[id]/barcode/route');
  const printRoute = await import('../../apps/web/src/app/api/samples/[id]/print/route');
  const { sanitizeCssColor } = await import('../../apps/web/src/app/api/samples/[id]/print/PrintHeader');
  const { renderCbcTemplate, parseCbcData } = await import(
    '../../apps/web/src/app/api/samples/[id]/print/cbc/CbcPrintTemplates'
  );
  const { resolveSafePuppeteerBaseUrl } = await import('../../apps/web/src/lib/puppeteerPdfGenerator');
  const { createBackupSnapshotUnified, restoreBackupUnified } = await import(
    '../../apps/web/src/lib/backupEngine'
  );

  // Re-clear secrets in case dotenv loaded repo .env during module import
  delete process.env.LABRYO_DEVICE_SECRET;
  delete process.env.JWT_SECRET;

  let probeServer: http.Server | null = null;

  try {
    await initDbWAL();

    // -----------------------------------------------------------------
    // 1. No hardcoded 'labryo_device_seal' fallback + Per-install key
    // -----------------------------------------------------------------
    console.log('▶ [1/7] Verifying per-install LAN device secret & zero hardcoded fallback...');
    const mgrSource = fs.readFileSync(path.join(ROOT, 'apps/web/src/lib/networkDeviceManager.ts'), 'utf8');
    const mwSource = fs.readFileSync(path.join(ROOT, 'apps/web/src/middleware.ts'), 'utf8');
    assert.ok(!mgrSource.includes('labryo_device_seal'), 'networkDeviceManager.ts must not reference labryo_device_seal');
    assert.ok(!mwSource.includes('labryo_device_seal'), 'middleware.ts must not reference labryo_device_seal');

    // Without env secrets, Node generates & persists a 32-byte hex key in <DATA_DIR>/secrets/device_seal.key
    const sealSecret = netMgr.getDeviceTokenSecret();
    const sealPath = path.join(tmpDir, 'secrets', 'device_seal.key');
    assert.ok(fs.existsSync(sealPath), 'device_seal.key must be created under <DATA_DIR>/secrets/');
    assert.ok(/^[0-9a-f]{64}$/.test(sealSecret), 'device_seal.key must be 32-byte (64 hex) random secret');

    // Forge an offline token using the old hardcoded 'labryo_device_seal'
    const forgedNonce = crypto.randomBytes(16).toString('hex');
    const forgedSig = crypto
      .createHmac('sha256', 'labryo_device_seal')
      .update(`device:${forgedNonce}`)
      .digest('hex')
      .slice(0, 16);
    const forgedToken = `lab_${forgedNonce}${forgedSig}`;

    assert.strictEqual(
      netMgr.isDeviceTokenActive(forgedToken).active,
      false,
      'Forged token signed with labryo_device_seal must be rejected by isDeviceTokenActive'
    );

    // Edge middleware WITHOUT LABRYO_DEVICE_SECRET/JWT_SECRET must fail closed (401)
    const forgedMwRes = await middleware(
      new NextRequest('http://192.168.1.50:8080/api/patients', {
        headers: {
          host: '192.168.1.50:8080',
          'x-device-token': forgedToken,
        },
      })
    );
    assert.strictEqual(
      forgedMwRes.status,
      401,
      'Edge middleware must reject forged labryo_device_seal token when no env secret is configured'
    );

    // Now simulate Electron desktop injecting LABRYO_DEVICE_SECRET from device_seal.key
    process.env.LABRYO_DEVICE_SECRET = sealSecret;

    // Spin up a lightweight local loopback bridge to test real Edge middleware -> /api/network/devices?checkToken=...
    probeServer = http.createServer(async (req, res) => {
      try {
        const addr = probeServer!.address() as { port: number };
        const fullUrl = `http://127.0.0.1:${addr.port}${req.url || '/'}`;
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (typeof v === 'string') headers.set(k, v);
        }
        const nextReq = new NextRequest(fullUrl, { method: req.method || 'GET', headers });
        const routeRes = await devicesRoute.GET(nextReq);
        res.statusCode = routeRes.status;
        routeRes.headers.forEach((v, k) => res.setHeader(k, v));
        res.end(await routeRes.text());
      } catch (err: any) {
        res.statusCode = 500;
        res.end(JSON.stringify({ error: err?.message || 'probe error' }));
      }
    });
    await new Promise<void>((resolve) => probeServer!.listen(0, '127.0.0.1', () => resolve()));
    const probePort = (probeServer.address() as { port: number }).port;

    // Pair an active VIEWER device and an active ADMIN device
    const viewerReq = netMgr.createPairingRequest('Viewer Tablet', 'android', '192.168.1.60');
    const viewerDev = netMgr.approvePairingRequest(viewerReq.requestId, 'VIEWER');
    assert.ok(viewerDev && viewerDev.token, 'Viewer device should be approved');

    const adminReq = netMgr.createPairingRequest('Admin Laptop', 'windows', '192.168.1.61');
    const adminDev = netMgr.approvePairingRequest(adminReq.requestId, 'ADMIN');
    assert.ok(adminDev && adminDev.token, 'Admin device should be approved');

    assert.strictEqual(netMgr.isDeviceTokenActive(viewerDev!.token).active, true);

    // Active device passes Edge middleware with live loopback revocation check
    const activeMwRes = await middleware(
      new NextRequest(`http://192.168.1.50:${probePort}/api/patients`, {
        headers: {
          host: `192.168.1.50:${probePort}`,
          'x-device-token': viewerDev!.token,
        },
      })
    );
    assert.strictEqual(
      activeMwRes.headers.get('x-middleware-next'),
      '1',
      'Active paired device must pass Edge middleware'
    );

    // Block the viewer device -> invalidate middleware cache via POST /api/network/devices -> immediately rejected!
    netMgr.setDeviceBlocked(viewerDev!.id, true);
    assert.strictEqual(netMgr.isDeviceTokenActive(viewerDev!.token).active, false);
    await middleware(
      new NextRequest(`http://127.0.0.1:${probePort}/api/network/devices`, {
        method: 'POST',
        headers: { host: `127.0.0.1:${probePort}` },
      })
    );
    const blockedMwRes = await middleware(
      new NextRequest(`http://192.168.1.50:${probePort}/api/patients`, {
        headers: {
          host: `192.168.1.50:${probePort}`,
          'x-device-token': viewerDev!.token,
        },
      })
    );
    assert.strictEqual(blockedMwRes.status, 401, 'Blocked device must be rejected immediately by middleware');

    // Unblock -> works again; then Revoke -> permanently rejected!
    netMgr.setDeviceBlocked(viewerDev!.id, false);
    await middleware(
      new NextRequest(`http://127.0.0.1:${probePort}/api/network/devices`, {
        method: 'POST',
        headers: { host: `127.0.0.1:${probePort}` },
      })
    );
    const unblockedMwRes = await middleware(
      new NextRequest(`http://192.168.1.50:${probePort}/api/patients`, {
        headers: {
          host: `192.168.1.50:${probePort}`,
          'x-device-token': viewerDev!.token,
        },
      })
    );
    assert.strictEqual(unblockedMwRes.headers.get('x-middleware-next'), '1', 'Unblocked device must resume access');

    // Pair a throwaway device and test full revoke
    const revReq = netMgr.createPairingRequest('Temp Phone', 'ios', '192.168.1.62');
    const revDev = netMgr.approvePairingRequest(revReq.requestId, 'OPERATOR')!;
    netMgr.revokeDevice(revDev.id);
    assert.strictEqual(netMgr.isDeviceTokenActive(revDev.token).active, false);
    const revokedMwRes = await middleware(
      new NextRequest(`http://192.168.1.50:${probePort}/api/patients`, {
        headers: {
          host: `192.168.1.50:${probePort}`,
          'x-device-token': revDev.token,
        },
      })
    );
    assert.strictEqual(revokedMwRes.status, 401, 'Revoked device must be rejected immediately by middleware');
    console.log('   ✅ Per-install secret & real-time Edge revocation/blocking verified');

    // -----------------------------------------------------------------
    // 2. X-Real-IP / X-Forwarded-For Spoof Rejection & Token Leak Fix
    // -----------------------------------------------------------------
    console.log('▶ [2/7] Verifying loopback impersonation rejection, token redaction & HttpOnly cookie...');

    // (a) Unauthenticated request spoofing X-Real-IP: 127.0.0.1 -> 401 on /api/network/devices
    for (const spoofHeader of ['x-real-ip', 'x-forwarded-for']) {
      const spoofGet = await devicesRoute.GET(
        new NextRequest('http://127.0.0.1:8080/api/network/devices', {
          headers: { host: '127.0.0.1:8080', [spoofHeader]: '127.0.0.1' },
        })
      );
      assert.strictEqual(spoofGet.status, 401, `Spoofed ${spoofHeader} without token must get 401 on GET /api/network/devices`);

      const spoofPost = await devicesRoute.POST(
        new NextRequest('http://127.0.0.1:8080/api/network/devices', {
          method: 'POST',
          headers: {
            host: '127.0.0.1:8080',
            'content-type': 'application/json',
            [spoofHeader]: '127.0.0.1',
          },
          body: JSON.stringify({ action: 'revoke', deviceId: adminDev!.id }),
        })
      );
      assert.strictEqual(spoofPost.status, 401, `Spoofed ${spoofHeader} without token must get 401 on POST /api/network/devices`);
    }

    // (b) Exact #11 §2.2 exploit: VIEWER sends ONLY labryo_device_token cookie + X-Real-IP: 127.0.0.1
    const viewerSpoofGet = await devicesRoute.GET(
      new NextRequest('http://192.168.1.50:8080/api/network/devices', {
        headers: {
          host: '192.168.1.50:8080',
          'x-real-ip': '127.0.0.1',
          cookie: `labryo_device_token=${viewerDev!.token}`,
        },
      })
    );
    assert.strictEqual(viewerSpoofGet.status, 200);
    const viewerGetBody = (await viewerSpoofGet.json()) as { paired: any[]; pending: any[] };
    assert.ok(Array.isArray(viewerGetBody.paired) && viewerGetBody.paired.length >= 2);
    for (const dev of viewerGetBody.paired) {
      assert.strictEqual('token' in dev, false, 'GET /api/network/devices must NEVER leak plaintext device token');
    }
    assert.strictEqual(viewerGetBody.pending.length, 0, 'Non-admin VIEWER must not see pending pairing codes');

    const viewerSpoofPost = await devicesRoute.POST(
      new NextRequest('http://192.168.1.50:8080/api/network/devices', {
        method: 'POST',
        headers: {
          host: '192.168.1.50:8080',
          'content-type': 'application/json',
          'x-real-ip': '127.0.0.1',
          cookie: `labryo_device_token=${viewerDev!.token}`,
        },
        body: JSON.stringify({ action: 'block', deviceId: adminDev!.id }),
      })
    );
    assert.strictEqual(
      viewerSpoofPost.status,
      403,
      'VIEWER spoofing X-Real-IP: 127.0.0.1 with cookie must get 403 on POST block/revoke/approve'
    );

    // (c) /api/network/events rejects unpaired LAN IPs, spoofed X-Real-IP, and revoked tokens
    const unauthEventsLan = await eventsRoute.GET(
      new NextRequest('http://192.168.1.50:8080/api/network/events', {
        headers: { host: '192.168.1.50:8080' },
      })
    );
    assert.strictEqual(unauthEventsLan.status, 401, 'Unauthenticated LAN client must get 401 on /api/network/events');

    const spoofEvents = await eventsRoute.GET(
      new NextRequest('http://127.0.0.1:8080/api/network/events', {
        headers: { host: '127.0.0.1:8080', 'x-real-ip': '127.0.0.1' },
      })
    );
    assert.strictEqual(spoofEvents.status, 401, 'Spoofed X-Real-IP: 127.0.0.1 must get 401 on /api/network/events');

    const revokedEvents = await eventsRoute.GET(
      new NextRequest(`http://192.168.1.50:8080/api/network/events?token=${revDev.token}`, {
        headers: { host: '192.168.1.50:8080' },
      })
    );
    assert.strictEqual(revokedEvents.status, 401, 'Revoked token must get 401 on /api/network/events');

    const ac = new AbortController();
    const validEvents = await eventsRoute.GET(
      new NextRequest('http://192.168.1.50:8080/api/network/events', {
        headers: {
          host: '192.168.1.50:8080',
          cookie: `labryo_device_token=${viewerDev!.token}`,
        },
        signal: ac.signal,
      })
    );
    assert.strictEqual(validEvents.status, 200, 'Active paired device must connect to SSE /api/network/events');
    ac.abort();

    // (d) /api/network/pair sets HttpOnly + SameSite=lax cookie
    const pairVerifyRes = await pairRoute.POST(
      new NextRequest('http://192.168.1.50:8080/api/network/pair', {
        method: 'POST',
        headers: { host: '192.168.1.50:8080', 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'verify', token: viewerDev!.token }),
      })
    );
    assert.strictEqual(pairVerifyRes.status, 200);
    const setCookieHeader = (pairVerifyRes.headers.get('set-cookie') || '').toLowerCase();
    assert.ok(setCookieHeader.includes('labryo_device_token='), 'pair verify must set labryo_device_token cookie');
    assert.ok(setCookieHeader.includes('httponly'), 'labryo_device_token cookie must set HttpOnly');
    assert.ok(setCookieHeader.includes('samesite=lax'), 'labryo_device_token cookie must set SameSite=Lax');
    console.log('   ✅ Loopback impersonation blocked, plaintext tokens redacted, SSE secured, HttpOnly cookie verified');

    // -----------------------------------------------------------------
    // 3. Barcode HTML Escaping + Strict CSP & Print CSS Sanitization + Nonce CSP
    // -----------------------------------------------------------------
    console.log('▶ [3/7] Verifying Barcode XSS escaping + CSP & Print CSS color sanitization + nonce CSP...');

    assert.strictEqual(sanitizeCssColor('#0284c7', '#000'), '#0284c7');
    assert.strictEqual(sanitizeCssColor('#fff', '#000'), '#fff');
    assert.strictEqual(sanitizeCssColor('rgb(15, 23, 42)', '#000'), 'rgb(15, 23, 42)');
    assert.strictEqual(sanitizeCssColor('rgba(2, 132, 199, 0.5)', '#000'), 'rgba(2, 132, 199, 0.5)');
    assert.strictEqual(sanitizeCssColor('hsl(200, 90%, 40%)', '#000'), 'hsl(200, 90%, 40%)');
    assert.strictEqual(sanitizeCssColor('navy', '#000'), 'navy');
    assert.strictEqual(
      sanitizeCssColor('#fff}</style><script>alert(1)</script>', '#0284c7'),
      '#0284c7',
      'CSS style breakout payload must be rejected'
    );
    assert.strictEqual(
      sanitizeCssColor('red; background: url(javascript:alert(1))', '#0284c7'),
      '#0284c7',
      'CSS url(javascript:) payload must be rejected'
    );
    assert.strictEqual(
      sanitizeCssColor('expression(alert(1))', '#0284c7'),
      '#0284c7',
      'CSS expression() payload must be rejected'
    );

    // Seed malicious lab settings, patient, catalog test, and sample in isolated temp SQLite DB
    const xssLabName = 'Lab <script>alert("LAB_XSS")</script>';
    const xssPatientName = 'Ali <img src=x onerror=alert("PAT_XSS")>';
    const xssTestCode = 'GLU"><svg onload=alert("CODE_XSS")>';
    const xssCssColor = '#fff}</style><script>alert("CSS_XSS")</script>';

    await prisma.settings.upsert({
      where: { id: 'singleton' },
      update: {
        labName: xssLabName,
        extendedJson: JSON.stringify({
          primaryColor: xssCssColor,
          headerBgColor: xssCssColor,
          headerTextColor: xssCssColor,
          formBgColor: xssCssColor,
          textColor: xssCssColor,
          borderColor: xssCssColor,
          secondaryColor: xssCssColor,
          watermarkColor: xssCssColor,
          enableWatermark: true,
          watermarkText: 'WM <script>alert("WM")</script>',
        }),
      },
      create: {
        id: 'singleton',
        labName: xssLabName,
        extendedJson: JSON.stringify({
          primaryColor: xssCssColor,
          headerBgColor: xssCssColor,
          headerTextColor: xssCssColor,
          formBgColor: xssCssColor,
          textColor: xssCssColor,
          borderColor: xssCssColor,
          secondaryColor: xssCssColor,
          watermarkColor: xssCssColor,
          enableWatermark: true,
          watermarkText: 'WM <script>alert("WM")</script>',
        }),
      },
    });

    await prisma.testCatalog.create({
      data: {
        id: 'test-xss-1',
        code: xssTestCode,
        name: 'Glucose <script>alert("TEST")</script>',
        category: 'Chemistry',
        price: 5000,
        unit: 'mg/dL',
        refRangeText: '70 - 110',
      },
    });
    await prisma.patient.create({
      data: {
        id: 'pat-xss-1',
        name: xssPatientName,
        normalizedName: 'ali',
        phone: '07701112222',
        normalizedPhone: '07701112222',
        age: 32,
        gender: 'MALE',
      },
    });
    await prisma.sample.create({
      data: {
        id: 'smp-xss-1',
        sampleNumber: 550001,
        patientId: 'pat-xss-1',
        status: 'COMPLETED',
        priceTotal: 5000,
        paidAmount: 5000,
        remainingAmount: 0,
        paymentStatus: 'PAID',
        paymentMethod: 'نقداً',
        tests: {
          create: {
            id: 'st-xss-1',
            testId: 'test-xss-1',
            priceAtTime: 5000,
            resultValue: '98',
            status: 'COMPLETED',
          },
        },
      },
    });

    const barcodeRes = await barcodeRoute.GET(
      new Request('http://127.0.0.1:8080/api/samples/smp-xss-1/barcode'),
      { params: { id: 'smp-xss-1' } }
    );
    assert.strictEqual(barcodeRes.status, 200);
    const barcodeCsp = barcodeRes.headers.get('content-security-policy') || '';
    assert.ok(barcodeCsp.includes("default-src 'self'"), 'Barcode must send strict CSP default-src');
    assert.ok(barcodeCsp.includes("script-src 'self'"), 'Barcode must restrict script-src');
    assert.ok(!barcodeCsp.includes("script-src 'self' 'unsafe-inline'"), 'Barcode CSP must not allow script-src unsafe-inline');
    const barcodeHtml = await barcodeRes.text();
    assert.ok(!barcodeHtml.includes('<script>alert("LAB_XSS")'), 'Barcode must escape settings.labName');
    assert.ok(!barcodeHtml.includes('<img src=x onerror=alert("PAT_XSS")'), 'Barcode must escape patient.name');
    assert.ok(!barcodeHtml.includes('<svg onload=alert("CODE_XSS")'), 'Barcode must escape testCodesText');
    assert.ok(barcodeHtml.includes('&lt;script&gt;alert(&quot;LAB_XSS&quot;)'), 'Barcode must contain escaped labName');
    assert.ok(barcodeHtml.includes('&lt;img src=x onerror=alert(&quot;PAT_XSS&quot;)'), 'Barcode must contain escaped patient.name');

    const printRes = await printRoute.GET(
      new Request('http://127.0.0.1:8080/api/samples/smp-xss-1/print?force=true'),
      { params: { id: 'smp-xss-1' } }
    );
    assert.strictEqual(printRes.status, 200);
    const printCsp = printRes.headers.get('content-security-policy') || '';
    assert.ok(printCsp.includes("'nonce-"), 'Print route CSP must use a per-request script nonce');
    assert.ok(!printCsp.includes("script-src 'self' 'unsafe-inline'"), 'Print route CSP must not permit script-src unsafe-inline');
    const printHtml = await printRes.text();
    assert.ok(!printHtml.includes('alert("CSS_XSS")'), 'Malicious CSS color breakout payload must not appear in print HTML');
    assert.ok(!printHtml.includes('<script>alert("LAB_XSS")'), 'Malicious lab name must be escaped in print HTML');
    assert.ok(!printHtml.includes('<script>alert("WM")'), 'Malicious watermark text must be escaped in print HTML');
    console.log('   ✅ Barcode HTML escaping + strict CSP & Print CSS sanitization + nonce CSP verified');

    // -----------------------------------------------------------------
    // 4. CBC Print Templates Escaping across all 13 Layouts
    // -----------------------------------------------------------------
    console.log('▶ [4/7] Verifying CBC template escaping across all 13 templates...');
    const cbcRaw = [
      'ERYTHROID: RBC: 4.8 | HGB: 14.0 | HCT: 42.0 | MCV: 88.0 | MCH: 29.0 | MCHC: 33.0 | RDW: 13.0 | RDWa: 42.0',
      'PLATELETS: PLT: 250 | MPV: 9.0 | PDW: 12.0 | PDWa: 11.5 | PCT: 0.22 | P-LCR: 25.0 | P-LCC: 60',
      'LEUKOCYTES: WBC: 7.0',
      'DIFFERENTIAL_3PART: GRA%: 60.0 | GRA#: 4.2 | LYM%: 32.0 | LYM#: 2.24 | MID%: 8.0 | MID#: 0.56',
      'DIFFERENTIAL: Neut: 60.0 | Lymph: 32.0 | Mono: 5.0 | Eos: 2.0 | Baso: 1.0',
    ].join('\n');
    const parsedCbc = parseCbcData(cbcRaw);

    const maliciousMatrix = {
      GENERAL: {
        hgb: { min: 11.5, max: 17.5, formatted: '11.5-17.5 <script>alert("CBC_REF")</script>' },
        wbc: { min: 4.0, max: 11.0, formatted: '4.0-11.0 <img src=x onerror=alert("CBC_WBC")>' },
      },
    };
    const allCbcLayouts = [
      'CLASSIC_5PART',
      'SWELAB_3PART',
      'MINDRAY_3PART',
      'MINDRAY_5PART',
      'SYSMEX_3PART',
      'WITH_HISTOGRAMS',
      'COMPACT_GRID',
      'DUAL_COLUMN',
      'PEDIATRIC_CARDS',
      'CLINICAL_MINIMAL',
      'REFERENCE_BANDS',
      'FLAG_FOCUS',
      'FULL_DIFFERENTIAL',
    ];
    for (const layout of allCbcLayouts) {
      const cbcHtml = renderCbcTemplate({
        layout,
        cbc: { resultValue: cbcRaw },
        parsed: parsedCbc,
        priorCbcParsed: parsedCbc,
        priorCbcDate: '2026-01-01<script>alert("PRIOR")</script>',
        isFemale: false,
        specialFormFontSize: 12,
        customCellPadding: '4px 8px',
        textColor: '#000}</style><script>alert("T")</script>',
        headerBgColor: '#000;background:url(javascript:alert(1))',
        borderColor: '#cbd5e1',
        settings: {
          cbcRangeMode: 'GENERAL',
          cbcDemographicMatrix: maliciousMatrix,
        },
        generateHistogramSvg: () => '<svg></svg>',
        sample: { sampleNumber: 123456 },
        patient: { ageYears: 30, gender: 'MALE' },
      });
      assert.ok(!cbcHtml.includes('<script>alert("CBC_REF")'), `[${layout}] CBC ref range must be HTML-escaped`);
      assert.ok(!cbcHtml.includes('<img src=x onerror=alert("CBC_WBC")'), `[${layout}] CBC WBC ref must be HTML-escaped`);
      assert.ok(!cbcHtml.includes('<script>alert("PRIOR")'), `[${layout}] priorCbcDate must be HTML-escaped`);
      assert.ok(!cbcHtml.includes('alert("T")'), `[${layout}] textColor must be CSS-sanitized`);
      assert.ok(!cbcHtml.includes('javascript:alert'), `[${layout}] headerBgColor must be CSS-sanitized`);
    }
    console.log(`   ✅ All ${allCbcLayouts.length} CBC templates verified safe against HTML/CSS injection`);

    // -----------------------------------------------------------------
    // 5. Puppeteer baseUrl Validation & No Static serverStore.getStore()
    // -----------------------------------------------------------------
    console.log('▶ [5/7] Verifying Puppeteer baseUrl validation & lazy serverStore removal...');
    assert.strictEqual(resolveSafePuppeteerBaseUrl('http://127.0.0.1:8080'), 'http://127.0.0.1:8080');
    assert.strictEqual(resolveSafePuppeteerBaseUrl('http://localhost:3000'), 'http://localhost:3000');
    assert.strictEqual(
      resolveSafePuppeteerBaseUrl('http://evil.com/"><script>alert(1)</script>'),
      'http://127.0.0.1:8080',
      'Malicious <base href> injection must be rejected and replaced with loopback URL'
    );
    assert.strictEqual(
      resolveSafePuppeteerBaseUrl('http://192.168.1.99:8080', '8081'),
      'http://127.0.0.1:8081',
      'Non-loopback host must fall back to local 127.0.0.1 with safe port'
    );
    const imgGenSrc = fs.readFileSync(path.join(ROOT, 'apps/web/src/lib/puppeteerImageGenerator.ts'), 'utf8');
    assert.ok(
      !imgGenSrc.includes('serverStore'),
      'puppeteerImageGenerator.ts must not reference retired serverStore'
    );
    assert.ok(
      imgGenSrc.includes('lookupSampleByIdOrNumber('),
      'puppeteerImageGenerator.ts must look up samples directly via SQLite repo'
    );
    console.log('   ✅ Puppeteer baseUrl validation & SQLite-primary bypass verified');

    // -----------------------------------------------------------------
    // 6. TestPanelItem Backup Restore Round-Trip Preservation
    // -----------------------------------------------------------------
    console.log('▶ [6/7] Verifying TestPanelItem round-trip preservation on .labbak restore...');
    // Seed 6 more patients/samples so backup exceeds blank-wipe threshold, plus TestPanel + TestPanelItem
    await prisma.testCatalog.create({
      data: {
        id: 'test-panel-a',
        code: 'CHOL',
        name: 'Total Cholesterol',
        category: 'Lipids',
        price: 6000,
      },
    });
    await prisma.testCatalog.create({
      data: {
        id: 'test-panel-b',
        code: 'TG',
        name: 'Triglycerides',
        category: 'Lipids',
        price: 6000,
      },
    });
    await prisma.testPanel.create({
      data: {
        id: 'panel-lipid-1',
        name: 'Lipid Profile Panel',
        description: 'Cholesterol + Triglycerides',
        price: 10000,
        items: {
          create: [
            { id: 'tpi-1', testId: 'test-panel-a' },
            { id: 'tpi-2', testId: 'test-panel-b' },
          ],
        },
      },
    });
    for (let i = 1; i <= 6; i++) {
      await prisma.patient.create({
        data: {
          id: `pat-bak-${i}`,
          name: `Backup Patient ${i}`,
          normalizedName: `backup patient ${i}`,
          phone: `0770999000${i}`,
          normalizedPhone: `0770999000${i}`,
          age: 25 + i,
          gender: 'MALE',
        },
      });
      await prisma.sample.create({
        data: {
          id: `smp-bak-${i}`,
          sampleNumber: 550010 + i,
          patientId: `pat-bak-${i}`,
          status: 'READY',
          priceTotal: 6000,
          paidAmount: 6000,
          remainingAmount: 0,
          paymentStatus: 'PAID',
          paymentMethod: 'نقداً',
        },
      });
    }

    const beforeItems = await prisma.testPanelItem.findMany({ orderBy: { id: 'asc' } });
    assert.strictEqual(beforeItems.length, 2, 'Expected 2 TestPanelItem rows before backup');

    const snapshot = await createBackupSnapshotUnified({ reason: 'TEST_PANEL_ITEM_QA', encrypt: false });
    assert.ok(snapshot.fileName.endsWith('.labbak'), 'Backup snapshot must produce .labbak');

    // Wipe TestPanelItem + TestPanel from live DB, then restore from .labbak
    await prisma.testPanelItem.deleteMany({});
    await prisma.testPanel.deleteMany({});
    assert.strictEqual(await prisma.testPanelItem.count(), 0, 'TestPanelItem should be empty before restore');

    const restoreRes = await restoreBackupUnified({ kind: 'fileName', fileName: snapshot.fileName });
    assert.strictEqual(restoreRes.success, true, `Restore must succeed: ${restoreRes.message}`);

    const restoredPanels = await prisma.testPanel.findMany({ include: { items: true } });
    assert.strictEqual(restoredPanels.length, 1, 'TestPanel must be restored');
    assert.strictEqual(restoredPanels[0].id, 'panel-lipid-1');
    const restoredItems = await prisma.testPanelItem.findMany({ orderBy: { id: 'asc' } });
    assert.strictEqual(restoredItems.length, 2, 'All TestPanelItem rows MUST survive .labbak restore!');
    assert.deepStrictEqual(
      restoredItems.map((r) => ({ id: r.id, panelId: r.panelId, testId: r.testId })),
      [
        { id: 'tpi-1', panelId: 'panel-lipid-1', testId: 'test-panel-a' },
        { id: 'tpi-2', panelId: 'panel-lipid-1', testId: 'test-panel-b' },
      ]
    );
    console.log('   ✅ TestPanelItem round-trip preservation on .labbak restore verified');

    // -----------------------------------------------------------------
    // 7. /verify/[id]/page.tsx & /login/page.tsx Bug Fixes
    // -----------------------------------------------------------------
    console.log('▶ [7/7] Verifying /verify/[id] & /login JSX and QR status fixes...');
    const verifySrc = fs.readFileSync(path.join(ROOT, 'apps/web/src/app/verify/[id]/page.tsx'), 'utf8');
    const loginSrc = fs.readFileSync(path.join(ROOT, 'apps/web/src/app/login/page.tsx'), 'utf8');

    assert.ok(verifySrc.includes("sample.status === 'COMPLETED'"), '/verify/[id] must treat COMPLETED status as ready');
    assert.ok(!verifySrc.includes("'<Check size={12} />'") && !verifySrc.includes('نهائياً <Check size={12} />\''), '/verify/[id] must render JSX <Check />, not a literal string');
    assert.ok(!verifySrc.includes('/api/samples/${sample.id}/print'), '/verify/[id] must not link unpaired QR scanners to 401-blocked /api/samples/[id]/print');
    assert.ok(verifySrc.includes('window.print()'), '/verify/[id] must offer self-contained window.print() summary');

    assert.ok(!loginSrc.includes("تسجيل الدخول <Check size={12} />'"), '/login must render JSX <Check />, not a literal string');
    assert.ok(loginSrc.includes('<Check size={12} />'), '/login must still render the <Check /> JSX icon');
    console.log('   ✅ /verify/[id] & /login fixes verified');

    console.log('\n✅ ALL 7/7 PHASE 1 LAN, XSS, QR VERIFY & BACKUP RESTORE SECURITY CHECKS PASSED!');
  } finally {
    if (probeServer) {
      await new Promise<void>((resolve) => probeServer!.close(() => resolve()));
    }
    await shutdownDbCleanly().catch(() => {});
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ PHASE 1 SECURITY TEST FAILED:', err);
  process.exit(1);
});
