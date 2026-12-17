/**
 * Batch 2 Security Hardening Regression Suite (P0 Perimeter, Loopback Proxy, RCE, TCP Allowlist, XSS, Uploads, Baileys Encryption)
 *
 * Covers: AUD-01, AUD-03, AUD-04, AUD-05, AUD-07, AUD-46, AUD-47, AUD-49, AUD-50.
 * Strictly isolated inside `os.tmpdir()` — never mutates production `lab.db` or `apps/web/data/`.
 *
 * Run with: npx tsx tests/security/batch2_perimeterHardening.test.ts
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '..', '..');

const VALID_1X1_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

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
  console.log('🛡️  BATCH 2 PERIMETER SECURITY HARDENING REGRESSION SUITE');
  console.log('==================================================================\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-batch2-sec-'));
  const tmpDbPath = path.join(tmpDir, 'lab.db');
  const tmpDbUrl = `file:${tmpDbPath.replace(/\\/g, '/')}`;

  const prevEnv = {
    DATABASE_URL: process.env.DATABASE_URL,
    LABRYO_DATA_DIR: process.env.LABRYO_DATA_DIR,
    LABRYO_TRUSTED_PROXY_ACTIVE: process.env.LABRYO_TRUSTED_PROXY_ACTIVE,
    LABRYO_PEER_HMAC_KEY: process.env.LABRYO_PEER_HMAC_KEY,
    LABRYO_DEVICE_SECRET: process.env.LABRYO_DEVICE_SECRET,
    NODE_ENV: process.env.NODE_ENV,
  };

  process.env.LABRYO_DATA_DIR = tmpDir;
  process.env.DATABASE_URL = tmpDbUrl;
  pushSchemaToTempDb(tmpDbPath);
  const testHmacKey = crypto.randomBytes(32).toString('hex');
  const testBridgeSecret = crypto.randomBytes(32).toString('hex');

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const { NextRequest } = await import('next/server');
  const { middleware } = await import('../../apps/web/src/middleware');
  const { isStrictLoopbackAccessRequest } = await import('../../apps/web/src/lib/backupSecurity');
  const { verifyTrustedPeerIp, signTrustedPeerHeaders, isVerifiedLoopbackRequest } = await import(
    '../../apps/web/src/lib/trustedPeerIp'
  );
  const { verifyTrustedPeerIpSync, signTrustedPeerHeadersSync, isVerifiedLoopbackRequestSync } = await import(
    '../../apps/web/src/lib/trustedPeerIpNode'
  );
  const { POST: shutdownPost } = await import('../../apps/web/src/app/api/internal/shutdown/route');
  const { POST: networkStatusPost } = await import('../../apps/web/src/app/api/network/status/route');
  const { GET: diagnosticsGet } = await import('../../apps/web/src/app/api/network/diagnostics/route');
  const { GET: brandingGet } = await import('../../apps/web/src/app/api/public/branding/route');
  const { POST: shareDesktopPost } = await import('../../apps/web/src/app/api/whatsapp/share-desktop/route');
  const { GET: blankPrintGet } = await import('../../apps/web/src/app/api/templates/blank/print/route');
  const { POST: previewPost } = await import('../../apps/web/src/app/api/templates/preview/route');
  const { POST: settingsPost } = await import('../../apps/web/src/app/api/settings/route');
  const { GET: agentCodeGet } = await import('../../apps/web/src/app/api/devices/agent-code/route');
  const { GET: whatsappStatusGet } = await import('../../apps/web/src/app/api/whatsapp/status/route');
  const { encryptedMultiFileAuthState, whatsappWebEngine, loadNodeModule } = await import(
    '../../apps/web/src/lib/whatsappWebEngine'
  );
  const { createPairingRequest, getDiagnostics } = await import('../../apps/web/src/lib/networkDeviceManager');
  const { validateUploadedImageDataUrl } = await import('../../apps/web/src/lib/imageUploadValidator');
  const { POST: loginPost } = await import('../../apps/web/src/app/api/auth/login/route');
  const { hashPassword } = await import('../../apps/web/src/lib/authSession');
  const { TrustedSocketProxy, allocateInternalLoopbackPort } = require(
    path.join(ROOT, 'apps', 'desktop', 'services', 'trustedSocketProxy.js')
  );
  const { DeviceBridgeService } = require(
    path.join(ROOT, 'apps', 'desktop', 'services', 'deviceBridgeService.js')
  );

  let upstreamEcho: http.Server | null = null;
  let proxyInstance: any = null;

  try {
    await initDbWAL();

    // -----------------------------------------------------------------
    // 1. AUD-01: TrustedSocketProxy strips spoofs & enforces HMAC fail-closed
    // -----------------------------------------------------------------
    console.log('▶ [1/8] Testing TrustedSocketProxy header stripping & HMAC fail-closed loopback...');
    let lastUpstreamHeaders: http.IncomingHttpHeaders = {};
    upstreamEcho = http.createServer((req, res) => {
      lastUpstreamHeaders = req.headers;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    const upstreamPort = await allocateInternalLoopbackPort();
    await new Promise<void>((resolve) => upstreamEcho!.listen(upstreamPort, '127.0.0.1', () => resolve()));

    const publicProxyPort = await allocateInternalLoopbackPort();
    proxyInstance = new TrustedSocketProxy({
      listenHost: '127.0.0.1',
      listenPort: publicProxyPort,
      targetHost: '127.0.0.1',
      targetPort: upstreamPort,
      hmacKey: testHmacKey,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    await proxyInstance.start();

    // Send a request attempting to spoof forwarding + peer headers through the proxy
    await new Promise<void>((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: publicProxyPort,
          path: '/probe',
          method: 'GET',
          headers: {
            'x-forwarded-for': '192.168.1.99',
            'x-real-ip': '10.0.0.5',
            'x-labryo-peer-ip': '192.168.1.99',
            'x-labryo-peer-ts': '1000000000',
            'x-labryo-peer-sig': '0'.repeat(64),
          },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve());
        }
      );
      req.on('error', reject);
      req.end();
    });

    assert.strictEqual(lastUpstreamHeaders['x-forwarded-for'], undefined, 'Proxy must strip client x-forwarded-for');
    assert.strictEqual(lastUpstreamHeaders['x-real-ip'], undefined, 'Proxy must strip client x-real-ip');
    assert.strictEqual(lastUpstreamHeaders['x-labryo-peer-ip'], '127.0.0.1', 'Proxy must stamp kernel peer IP');
    const verifiedFromProxy = await verifyTrustedPeerIp(
      new Headers({
        'x-labryo-peer-ip': String(lastUpstreamHeaders['x-labryo-peer-ip'] || ''),
        'x-labryo-peer-ts': String(lastUpstreamHeaders['x-labryo-peer-ts'] || ''),
        'x-labryo-peer-sig': String(lastUpstreamHeaders['x-labryo-peer-sig'] || ''),
      }),
      { hmacKey: testHmacKey }
    );
    assert.strictEqual(verifiedFromProxy, '127.0.0.1', 'Proxy HMAC signature must verify cleanly via Web Crypto');

    // Enforce fail-closed proxy mode globally for perimeter checks
    process.env.LABRYO_TRUSTED_PROXY_ACTIVE = '1';
    process.env.LABRYO_PEER_HMAC_KEY = testHmacKey;
    process.env.LABRYO_DEVICE_SECRET = testBridgeSecret;

    const lanPeerHeaders = signTrustedPeerHeadersSync('192.168.1.55', testHmacKey)!;
    const loopbackPeerHeaders = (await signTrustedPeerHeaders('127.0.0.1', testHmacKey))!;
    const expiredPeerHeaders = signTrustedPeerHeadersSync('127.0.0.1', testHmacKey, Math.floor(Date.now() / 1000) - 120)!;

    // Spoofed Host: 127.0.0.1 + X-Forwarded-For: 127.0.0.1 WITHOUT valid loopback HMAC -> REJECTED 100%
    const spoofedNoSigReq = new NextRequest('http://127.0.0.1:8080/api/patients', {
      headers: {
        host: '127.0.0.1:8080',
        'x-forwarded-for': '127.0.0.1',
      },
    });
    assert.strictEqual(await isVerifiedLoopbackRequest(spoofedNoSigReq), false, 'Unsigned spoofed loopback must fail');
    assert.strictEqual(isVerifiedLoopbackRequestSync(spoofedNoSigReq), false, 'Sync unsigned spoofed loopback must fail');
    assert.strictEqual(isStrictLoopbackAccessRequest(spoofedNoSigReq), false, 'backupSecurity must reject unsigned spoof');
    assert.strictEqual((await middleware(spoofedNoSigReq)).status, 401, 'middleware must reject unsigned spoofed loopback');

    // Spoofed Host: 127.0.0.1 coming from real LAN peer IP 192.168.1.55 -> REJECTED 100%
    const lanSpoofHostReq = new NextRequest('http://127.0.0.1:8080/api/patients', {
      headers: {
        host: '127.0.0.1:8080',
        ...lanPeerHeaders,
      },
    });
    assert.strictEqual(await isVerifiedLoopbackRequest(lanSpoofHostReq), false, 'LAN peer spoofing Host=127.0.0.1 must fail');
    assert.strictEqual(isStrictLoopbackAccessRequest(lanSpoofHostReq), false, 'backupSecurity must reject LAN peer spoofing Host=127.0.0.1');
    assert.strictEqual((await middleware(lanSpoofHostReq)).status, 401, 'middleware must reject LAN peer spoofing Host=127.0.0.1');

    // Expired signature (>60s skew) -> REJECTED
    const expiredReq = new NextRequest('http://127.0.0.1:8080/api/patients', {
      headers: { host: '127.0.0.1:8080', ...expiredPeerHeaders },
    });
    assert.strictEqual(verifyTrustedPeerIpSync(expiredReq.headers), null, 'Expired HMAC (>60s) must be rejected');
    assert.strictEqual(await isVerifiedLoopbackRequest(expiredReq), false);

    // /api/network/status POST must reject spoofed X-Forwarded-For & LAN peer
    const spoofStatusRes = await networkStatusPost(
      new NextRequest('http://127.0.0.1:8080/api/network/status', {
        method: 'POST',
        headers: {
          host: '127.0.0.1:8080',
          'content-type': 'application/json',
          'x-forwarded-for': '127.0.0.1',
          ...lanPeerHeaders,
        },
        body: JSON.stringify({ action: 'set_preferred_ip', ip: '192.168.1.99' }),
      })
    );
    assert.strictEqual(spoofStatusRes.status, 403, 'POST /api/network/status must reject LAN spoof with 403');

    // /api/internal/shutdown must reject missing bridge secret EVEN on signed loopback
    const shutdownNoSecret = await shutdownPost(
      new Request('http://127.0.0.1:8080/api/internal/shutdown', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', ...loopbackPeerHeaders },
      })
    );
    assert.strictEqual(shutdownNoSecret.status, 403, '/api/internal/shutdown must require x-labryo-bridge-secret');

    // Unpaired LAN browser hitting GET / behind TrustedSocketProxy (Next.js internal request.url = http://localhost:<port>/)
    // MUST be redirected to the client-facing LAN Host (http://192.168.1.104:8080/connect), never internal localhost:<port>
    const lanUnpairedBrowserReq = new NextRequest('http://localhost:59778/', {
      headers: {
        host: '192.168.1.104:8080',
        ...lanPeerHeaders,
      },
    });
    const lanRedirectRes = await middleware(lanUnpairedBrowserReq);
    assert.strictEqual(lanRedirectRes.status, 307, 'Unpaired LAN page request must return 307 redirect to /connect');
    assert.strictEqual(
      lanRedirectRes.headers.get('location'),
      'http://192.168.1.104:8080/connect',
      'Middleware must redirect unpaired LAN browsers to client-facing Host/connect, never internal localhost:<port>'
    );

    // Malformed Host header injection attempt on redirect must fall back safely (never open-redirect)
    const badHostRedirectReq = new NextRequest('http://localhost:59778/', {
      headers: {
        host: 'evil.example.com/attacker@192.168.1.104:8080',
        ...lanPeerHeaders,
      },
    });
    const badHostRedirectRes = await middleware(badHostRedirectReq);
    assert.strictEqual(badHostRedirectRes.status, 307);
    assert.ok(
      String(badHostRedirectRes.headers.get('location') || '').endsWith('/connect') &&
        !String(badHostRedirectRes.headers.get('location') || '').includes('evil.example.com'),
      'Malformed Host header must never produce an open redirect'
    );

    // Genuine signed loopback passes middleware
    const genuineLoopbackReq = new NextRequest('http://127.0.0.1:8080/api/patients', {
      headers: { host: '127.0.0.1:8080', ...loopbackPeerHeaders },
    });
    assert.strictEqual(await isVerifiedLoopbackRequest(genuineLoopbackReq), true);
    assert.strictEqual((await middleware(genuineLoopbackReq)).headers.get('x-middleware-next'), '1');
    console.log('   ✅ TrustedSocketProxy stripping + HMAC fail-closed verified across middleware, backup, status & shutdown');

    // -----------------------------------------------------------------
    // 2. AUD-46: Public branding, removed /api/settings & /api/network/diagnostics, redacted pairing code
    // -----------------------------------------------------------------
    console.log('▶ [2/8] Testing AUD-46 public path tightening, OWNER-only diagnostics & pairing code redaction...');
    const unauthSettingsMw = await middleware(
      new NextRequest('http://192.168.1.50:8080/api/settings', {
        headers: { host: '192.168.1.50:8080', ...lanPeerHeaders },
      })
    );
    assert.strictEqual(unauthSettingsMw.status, 401, 'Unpaired LAN GET /api/settings must be blocked by middleware');

    const unauthDiagMw = await middleware(
      new NextRequest('http://192.168.1.50:8080/api/network/diagnostics', {
        headers: { host: '192.168.1.50:8080', ...lanPeerHeaders },
      })
    );
    assert.strictEqual(unauthDiagMw.status, 401, 'Unpaired LAN GET /api/network/diagnostics must be blocked by middleware');

    const unauthDiagRoute = await diagnosticsGet(
      new NextRequest('http://192.168.1.50:8080/api/network/diagnostics', {
        headers: { host: '192.168.1.50:8080', ...lanPeerHeaders },
      })
    );
    assert.strictEqual(unauthDiagRoute.status, 401, 'GET /api/network/diagnostics route must enforce OWNER auth');

    const publicBrandingMw = await middleware(
      new NextRequest('http://192.168.1.50:8080/api/public/branding', {
        headers: { host: '192.168.1.50:8080', ...lanPeerHeaders },
      })
    );
    assert.strictEqual(publicBrandingMw.headers.get('x-middleware-next'), '1', '/api/public/branding must be publicly accessible');
    const brandingRes = await brandingGet();
    assert.strictEqual(brandingRes.status, 200);
    const brandingJson = (await brandingRes.json()) as Record<string, unknown>;
    assert.deepStrictEqual(
      Object.keys(brandingJson).sort(),
      ['authMode', 'labName', 'labSubtitle', 'logoUrl'],
      '/api/public/branding must return ONLY minimal branding fields'
    );

    const pairReq = createPairingRequest('Test Tablet', 'android', '192.168.1.88');
    const diagLogs = getDiagnostics().logs;
    const leakedCode = diagLogs.some((ev) => ev.message.includes(pairReq.code));
    assert.strictEqual(leakedCode, false, '6-digit pairing code must NEVER be logged in network event history');
    assert.ok(
      diagLogs.some((ev) => ev.message.includes('[REDACTED_CODE]')),
      'Pairing event log must contain [REDACTED_CODE]'
    );
    console.log('   ✅ AUD-46 public branding, diagnostics OWNER guard & pairing code redaction verified');

    // -----------------------------------------------------------------
    // 3. AUD-03: /api/whatsapp/share-desktop RCE, Path Traversal & SSRF rejection
    // -----------------------------------------------------------------
    console.log('▶ [3/8] Testing AUD-03 share-desktop RCE, path traversal & non-loopback rejection...');
    const shareSrc = fs.readFileSync(
      path.join(ROOT, 'apps', 'web', 'src', 'app', 'api', 'whatsapp', 'share-desktop', 'route.ts'),
      'utf8'
    );
    assert.ok(shareSrc.includes("execFile('powershell.exe'"), 'share-desktop must use execFile without shell');
    assert.ok(!/\bexec\s*\(/.test(shareSrc), 'share-desktop must NEVER call shell exec()');
    assert.ok(!shareSrc.includes('req.nextUrl.origin'), 'share-desktop must NOT trust req.nextUrl.origin (SSRF)');

    const lanShareRes = await shareDesktopPost(
      new NextRequest('http://127.0.0.1:8080/api/whatsapp/share-desktop', {
        method: 'POST',
        headers: {
          host: '127.0.0.1:8080',
          'content-type': 'application/json',
          ...lanPeerHeaders,
        },
        body: JSON.stringify({ sampleId: 'smp-1', phone: '07701234567' }),
      })
    );
    assert.strictEqual(lanShareRes.status, 403, 'Non-loopback share-desktop call must return 403');

    for (const badId of ['x&calc.exe', '../../evil', 'smp;whoami', 'id|calc']) {
      const badRes = await shareDesktopPost(
        new NextRequest('http://127.0.0.1:8080/api/whatsapp/share-desktop', {
          method: 'POST',
          headers: {
            host: '127.0.0.1:8080',
            'content-type': 'application/json',
            ...loopbackPeerHeaders,
          },
          body: JSON.stringify({ sampleId: badId, phone: '07701234567' }),
        })
      );
      assert.strictEqual(badRes.status, 400, `Malicious sampleId "${badId}" must return 400`);
    }
    console.log('   ✅ AUD-03 share-desktop execFile, loopback lock & sampleId validation verified');

    // -----------------------------------------------------------------
    // 4. AUD-04: Device Bridge TCP 5000 strict IP allowlist & drop
    // -----------------------------------------------------------------
    console.log('▶ [4/8] Testing AUD-04 DeviceBridgeService IP allowlist & unregistered LAN rejection...');
    const bridge = new DeviceBridgeService();
    bridge.cachedWebDevices = [
      {
        id: 'dev-dh33',
        name: 'Dymind DH33',
        brand: 'Dymind',
        model: 'DH33',
        connectionType: 'TCP_IP',
        protocol: 'ASTM_1394',
        ipAddress: '192.168.1.201',
        apiKey: 'secret-dh33-key',
        isActive: true,
      },
    ];
    let unauthorizedAlert: any = null;
    bridge.onUnauthorizedInbound = (evt: any) => {
      unauthorizedAlert = evt;
    };

    const astmPayload = '1H|\\^&|||Dymind^DH33\r\n2P|1||999\r\n3L|1|N\r\n';
    const rejectedDev = await bridge.resolveInboundDevice(astmPayload, 'ASTM_1394', {
      remoteAddress: '::ffff:192.168.1.99',
    });
    assert.strictEqual(rejectedDev, null, 'Unregistered LAN IP must NEVER match even with matching sender header');
    assert.ok(unauthorizedAlert && unauthorizedAlert.remoteIp === '192.168.1.99', 'Unauthorized attempt callback must fire');

    const acceptedDev = await bridge.resolveInboundDevice(astmPayload, 'ASTM_1394', {
      remoteAddress: '::ffff:192.168.1.201',
    });
    assert.strictEqual(acceptedDev?.id, 'dev-dh33', 'Registered TCP_IP analyzer IP must match cleanly');

    // Verify processSessionBuffer drops unregistered ASTM socket without ever forwarding to LIS
    let forwardedCount = 0;
    bridge.forwardToLis = async () => {
      forwardedCount += 1;
      return { ok: true, statusCode: 201, data: { success: true } };
    };
    let sockDestroyed = false;
    const writtenBytes: number[] = [];
    const rogueSock = {
      remoteAddress: '192.168.1.99',
      write: (b: Buffer) => writtenBytes.push(b[0]),
      destroy: () => {
        sockDestroyed = true;
      },
    };
    const buildAstmFrame = (payloadStr: string) => {
      const body = Buffer.concat([Buffer.from(payloadStr, 'utf8'), Buffer.from([0x03])]);
      let sum = 0;
      for (let i = 0; i < body.length; i++) sum = (sum + body[i]) & 0xff;
      const cs = sum.toString(16).toUpperCase().padStart(2, '0');
      return Buffer.concat([Buffer.from([0x02]), body, Buffer.from(cs, 'ascii'), Buffer.from([0x0d, 0x0a])]);
    };
    const rogueSession = bridge.createSession('192.168.1.99:54321', null, null, true);
    rogueSession.buffer = Buffer.concat([
      buildAstmFrame('1H|\\^&|||Dymind^DH33\r'),
      buildAstmFrame('2L|1|N\r'),
    ]);
    await bridge.processSessionBuffer(rogueSock, rogueSession);
    assert.strictEqual(forwardedCount, 0, 'Unregistered LAN ASTM frame must NEVER be forwarded to LIS');
    assert.strictEqual(sockDestroyed, true, 'Unregistered LAN socket must be destroyed');
    assert.ok(writtenBytes.includes(0x15), 'Unregistered LAN ASTM frame must receive NAK');
    console.log('   ✅ AUD-04 DeviceBridgeService IP allowlist & immediate drop verified');

    // -----------------------------------------------------------------
    // 5. AUD-05: XSS template whitelist, CSS sanitization, CSP nonce & HttpOnly login cookie
    // -----------------------------------------------------------------
    console.log('▶ [5/8] Testing AUD-05 XSS template whitelist, CSP nonce & HttpOnly-only login...');
    const xssBlankRes = await blankPrintGet(
      new NextRequest(
        'http://127.0.0.1:8080/api/templates/blank/print?template="><script>alert(1)</script>',
        { headers: { host: '127.0.0.1:8080', ...loopbackPeerHeaders } }
      )
    );
    assert.strictEqual(xssBlankRes.status, 400, 'Reflected XSS ?template= payload must return 400');
    const xssBlankCsp = xssBlankRes.headers.get('content-security-policy') || '';
    assert.ok(xssBlankCsp.includes("script-src 'nonce-"), 'Rejected blank/print must still send nonce CSP');
    const xssBlankBody = await xssBlankRes.text();
    assert.ok(!xssBlankBody.includes('<script>alert(1)</script>'), 'XSS payload must not be reflected');

    const okBlankRes = await blankPrintGet(
      new NextRequest('http://127.0.0.1:8080/api/templates/blank/print?template=CLASSIC', {
        headers: { host: '127.0.0.1:8080', ...loopbackPeerHeaders },
      })
    );
    assert.strictEqual(okBlankRes.status, 200);
    const okBlankCsp = okBlankRes.headers.get('content-security-policy') || '';
    assert.ok(okBlankCsp.includes("script-src 'nonce-"), 'Valid blank/print must send per-request nonce CSP');
    const okBlankHtml = await okBlankRes.text();
    assert.ok(!okBlankHtml.includes('onclick="window.print()"'), 'Inline onclick handlers must be removed for strict CSP');

    const xssPreviewRes = await previewPost(
      new NextRequest('http://127.0.0.1:8080/api/templates/preview', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json', ...loopbackPeerHeaders },
        body: JSON.stringify({
          settings: {
            reportTemplate: '"><script>alert("T")</script>',
            primaryColor: '#fff}</style><script>alert("CSS")</script>',
            useLetterheadBackground: true,
            customLetterheadUrl: 'https://evil.example/payload.png',
          },
        }),
      })
    );
    assert.strictEqual(xssPreviewRes.status, 200);
    assert.ok((xssPreviewRes.headers.get('content-security-policy') || '').includes("script-src 'none'"));
    const previewJson = (await xssPreviewRes.json()) as { html: string };
    assert.ok(!previewJson.html.includes('alert("T")'), 'Preview must reject untrusted template XSS');
    assert.ok(!previewJson.html.includes('alert("CSS")'), 'Preview must sanitize CSS color breakout');
    assert.ok(!previewJson.html.includes('evil.example'), 'Preview must strip external http(s) customLetterheadUrl');

    // Login route must NOT return `token` in JSON body and MUST set HttpOnly cookie
    await prisma.staff.create({
      data: {
        id: 'staff-b2-owner',
        name: 'مدير الاختبار',
        username: 'b2_owner',
        passwordHash: hashPassword('Batch2Pass!2026'),
        role: 'OWNER',
        active: true,
      },
    });
    const loginRes = await loginPost(
      new Request('http://127.0.0.1:8080/api/auth/login', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json', ...loopbackPeerHeaders },
        body: JSON.stringify({ username: 'b2_owner', password: 'Batch2Pass!2026' }),
      })
    );
    assert.strictEqual(loginRes.status, 200);
    const loginJson = (await loginRes.json()) as Record<string, unknown>;
    assert.strictEqual('token' in loginJson, false, '/api/auth/login JSON response must NEVER include raw session token');
    const setCookie = (loginRes.headers.get('set-cookie') || '').toLowerCase();
    assert.ok(setCookie.includes('labryo_session=') && setCookie.includes('httponly'), 'HttpOnly labryo_session cookie must be set');
    console.log('   ✅ AUD-05 XSS whitelists, CSP nonce & HttpOnly-only login verified');

    // -----------------------------------------------------------------
    // 6. AUD-47: /api/devices/agent-code OWNER-only + zero plaintext apiKey
    // -----------------------------------------------------------------
    console.log('▶ [6/8] Testing AUD-47 agent-code OWNER guard & zero embedded plaintext apiKey...');
    const createdDev = await prisma.labDevice.create({
      data: {
        id: 'dev-b2-agent',
        name: "Evil'; process.exit(1);//",
        brand: 'Mindray',
        model: 'BC-30s',
        category: 'HEMATOLOGY',
        connectionType: 'TCP_IP',
        protocol: 'HL7_V2',
        apiKey: 'SUPER_SECRET_DEVICE_KEY_998877',
        isActive: true,
      },
    });
    const unauthAgentRes = await agentCodeGet(
      new Request(`http://192.168.1.50:8080/api/devices/agent-code?deviceId=${createdDev.id}`, {
        headers: { host: '192.168.1.50:8080', ...lanPeerHeaders },
      })
    );
    assert.strictEqual(unauthAgentRes.status, 401, 'Unauthenticated LAN agent-code download must return 401');

    const ownerAgentRes = await agentCodeGet(
      new Request(`http://127.0.0.1:8080/api/devices/agent-code?deviceId=${createdDev.id}`, {
        headers: { host: '127.0.0.1:8080', ...loopbackPeerHeaders },
      })
    );
    assert.strictEqual(ownerAgentRes.status, 200);
    const agentCodeText = await ownerAgentRes.text();
    assert.ok(!agentCodeText.includes('SUPER_SECRET_DEVICE_KEY_998877'), 'Generated agent script must NEVER embed plaintext apiKey');
    assert.ok(agentCodeText.includes('process.env.LABRYO_DEVICE_API_KEY'), 'Generated agent script must read LABRYO_DEVICE_API_KEY from env');
    assert.ok(!agentCodeText.includes("'; process.exit(1)"), 'Device name must be sanitized against JS string injection');
    console.log('   ✅ AUD-47 agent-code OWNER auth, env API key & sanitization verified');

    // -----------------------------------------------------------------
    // 7. AUD-49: WhatsApp status authDir redaction + AES-256-GCM encrypted Baileys state
    // -----------------------------------------------------------------
    console.log('▶ [7/8] Testing AUD-49 WhatsApp status redaction & AES-256-GCM session migration...');
    const waStatusRes = await whatsappStatusGet(
      new Request('http://127.0.0.1:8080/api/whatsapp/status', {
        headers: { host: '127.0.0.1:8080', ...loopbackPeerHeaders },
      })
    );
    assert.strictEqual(waStatusRes.status, 200);
    const waStatusJson = (await waStatusRes.json()) as Record<string, unknown>;
    assert.strictEqual('authDir' in waStatusJson, false, '/api/whatsapp/status must NEVER expose filesystem authDir');

    // Test seamless legacy plaintext creds.json auto-migration to AES-256-GCM
    const waAuthDir = path.join(tmpDir, 'whatsapp_auth');
    fs.mkdirSync(waAuthDir, { recursive: true });
    const legacyCredsPath = path.join(waAuthDir, 'creds.json');
    fs.writeFileSync(
      legacyCredsPath,
      JSON.stringify({ me: { id: '9647701234567@s.whatsapp.net', name: 'Labryo Test' }, registered: true, noiseKey: 'SECRET_NOISE_KEY_ABC' }),
      'utf8'
    );
    const baileysMod = await loadNodeModule('@whiskeysockets/baileys');
    const encState = await encryptedMultiFileAuthState(waAuthDir, baileysMod);
    assert.strictEqual(encState.state.creds.me.id, '9647701234567@s.whatsapp.net', 'Legacy creds must load without disconnecting');
    const migratedDiskRaw = fs.readFileSync(legacyCredsPath, 'utf8');
    assert.ok(migratedDiskRaw.includes('labryo-wa-gcm-v1'), 'Legacy plaintext creds.json must auto-migrate to AES-256-GCM');
    assert.ok(!migratedDiskRaw.includes('SECRET_NOISE_KEY_ABC'), 'Plaintext Baileys secrets must not remain on disk');
    assert.strictEqual(whatsappWebEngine.hasSavedCredentials(), true, 'hasSavedCredentials must decrypt encrypted creds.json');
    console.log('   ✅ AUD-49 WhatsApp authDir redaction & AES-256-GCM auto-migration verified');

    // -----------------------------------------------------------------
    // 8. AUD-50 & AUD-07: Magic-Byte upload validator & pre-commit secret guard
    // -----------------------------------------------------------------
    console.log('▶ [8/8] Testing AUD-50 Magic-Byte image upload validation & AUD-07 pre-commit guard...');
    const svgRes = await settingsPost(
      new Request('http://127.0.0.1:8080/api/settings', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json', ...loopbackPeerHeaders },
        body: JSON.stringify({ logoUrl: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+' }),
      })
    );
    assert.strictEqual(svgRes.status, 400, 'SVG upload to /api/settings must be rejected with HTTP 400');

    const remoteUrlRes = await settingsPost(
      new Request('http://127.0.0.1:8080/api/settings', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json', ...loopbackPeerHeaders },
        body: JSON.stringify({ customLetterheadUrl: 'https://evil.example/ssrf.png' }),
      })
    );
    assert.strictEqual(remoteUrlRes.status, 400, 'Remote http(s) image URL must be rejected with HTTP 400');

    const spoofMagicRes = await settingsPost(
      new Request('http://127.0.0.1:8080/api/settings', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json', ...loopbackPeerHeaders },
        body: JSON.stringify({ logoUrl: 'data:image/png;base64,PGh0bWw+PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0PjwvaHRtbD4=' }),
      })
    );
    assert.strictEqual(spoofMagicRes.status, 400, 'Fake PNG with HTML magic bytes must be rejected with HTTP 400');

    // > 5MB letterhead must be rejected
    const oversizedPayload = 'data:image/png;base64,' + Buffer.alloc(5 * 1024 * 1024 + 1024, 0x41).toString('base64');
    const oversizedRes = await settingsPost(
      new Request('http://127.0.0.1:8080/api/settings', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json', ...loopbackPeerHeaders },
        body: JSON.stringify({ customLetterheadUrl: oversizedPayload }),
      })
    );
    assert.strictEqual(oversizedRes.status, 400, 'Oversized >5MB letterhead must be rejected with HTTP 400');

    // Valid PNG magic bytes must succeed
    assert.strictEqual(validateUploadedImageDataUrl(VALID_1X1_PNG_DATA_URL).ok, true);
    const validImgRes = await settingsPost(
      new Request('http://127.0.0.1:8080/api/settings', {
        method: 'POST',
        headers: { host: '127.0.0.1:8080', 'content-type': 'application/json', ...loopbackPeerHeaders },
        body: JSON.stringify({ logoUrl: VALID_1X1_PNG_DATA_URL }),
      })
    );
    assert.strictEqual(validImgRes.status, 200, 'Valid Magic-Byte PNG upload must succeed (200)');

    assert.ok(
      fs.existsSync(path.join(ROOT, 'tools', 'check-secrets-precommit.mjs')),
      'AUD-07 pre-commit secret guard must exist'
    );
    console.log('   ✅ AUD-50 Magic-Byte upload validation & AUD-07 pre-commit guard verified');

    console.log('\n✅ ALL 8/8 BATCH 2 PERIMETER SECURITY HARDENING CHECKS PASSED!');
  } finally {
    whatsappWebEngine.shutdown();
    if (proxyInstance) {
      await proxyInstance.stop().catch(() => {});
    }
    if (upstreamEcho) {
      await new Promise<void>((resolve) => upstreamEcho!.close(() => resolve()));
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
  console.error('❌ BATCH 2 PERIMETER SECURITY TEST FAILED:', err);
  process.exit(1);
});
