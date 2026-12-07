import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { getFreePort, LiveHarness, LiveSegmentDef } from '../harness';

const require = createRequire(import.meta.url);

export const segment11DesktopProxyAndReleaseGuard: LiveSegmentDef = {
  id: '11',
  slug: 'desktop-release',
  titleAr: 'بروكسي سطح المكتب الموثوق (TrustedSocketProxy)، شاشة BACKEND_STARTING، وحارس تطابق الإصدار (5 ملفات)',
  titleEn: 'Desktop TrustedSocketProxy, BACKEND_STARTING Auto-Recovery & 5-File Release Version Parity Guard',
  async run(ctx: LiveHarness): Promise<void> {
    const {
      TrustedSocketProxy,
    } = require(path.join(ctx.rootDir, 'apps', 'desktop', 'services', 'trustedSocketProxy.js'));
    const {
      readWorkspaceVersions,
      assertReleaseGitAndVersionGuard,
    } = require(path.join(ctx.rootDir, 'tools', 'build-standalone-installer.js'));

    await ctx.check('Mandatory 5-file workspace version parity matches target release version & valid SemVer', async () => {
      const versions = readWorkspaceVersions(ctx.rootDir);
      assert.equal(Object.keys(versions).length, 5, 'Workspace must track all 5 version files');
      const unique = new Set(Object.values(versions));
      assert.equal(unique.size, 1, `Version mismatch across 5 files: ${JSON.stringify(versions)}`);
      const guard = assertReleaseGitAndVersionGuard({
        rootDir: ctx.rootDir,
        isPublishMode: false,
        expectedVersion: ctx.expectedVersion,
      });
      assert.equal(guard.ok, true);
      assert.equal(guard.version, ctx.expectedVersion);
    });

    await ctx.check('TrustedSocketProxy serves Arabic RTL auto-polling waiting HTML on 503 for browsers and JSON for /api/* & /ready', async () => {
      const deadBackendPort = await getFreePort('127.0.0.1');
      const proxyPort = await getFreePort('127.0.0.1');
      const hmacKey = crypto.randomBytes(32).toString('hex');

      const proxy = new TrustedSocketProxy({
        listenHost: '127.0.0.1',
        listenPort: proxyPort,
        targetHost: '127.0.0.1',
        targetPort: deadBackendPort,
        hmacKey,
      });
      await proxy.start();
      try {
        // 1. Browser navigation with Accept: text/html + Sec-Fetch-Mode: navigate -> Arabic RTL auto-reload page
        const htmlRes = await new Promise<{ status: number; body: string }>((resolve, reject) => {
          const req = http.request(
            {
              host: '127.0.0.1',
              port: proxyPort,
              path: '/',
              method: 'GET',
              headers: {
                Accept: 'text/html,application/xhtml+xml',
                'Sec-Fetch-Mode': 'navigate',
              },
            },
            (res) => {
              let data = '';
              res.on('data', (chunk) => (data += chunk));
              res.on('end', () => resolve({ status: res.statusCode || 0, body: data }));
            }
          );
          req.on('error', reject);
          req.end();
        });
        assert.equal(htmlRes.status, 503);
        const html = htmlRes.body;
        assert.ok(html.includes('data-labryo-proxy-starting="1"'), 'Waiting page marker missing');
        assert.ok(html.includes('dir="rtl"'), 'Waiting page must be RTL Arabic');
        assert.ok(html.includes('/ready'), 'Waiting page must auto-poll /ready');

        // 2. API /ready call -> clean JSON BACKEND_STARTING
        const apiRes = await fetch(`http://127.0.0.1:${proxyPort}/ready`, {
          headers: { Accept: 'application/json' },
        });
        assert.equal(apiRes.status, 503);
        const json = await apiRes.json();
        assert.equal(json.ok, false);
        assert.equal(json.error, 'BACKEND_STARTING');
      } finally {
        await proxy.stop();
      }
    });

    await ctx.check('TrustedSocketProxy strips spoofed X-Forwarded-For/X-Real-IP, signs real peerIp with HMAC-SHA256 & proxies live Next.js server', async () => {
      // First test header sanitization against a live echo upstream
      const echoPort = await getFreePort('127.0.0.1');
      let capturedHeaders: http.IncomingHttpHeaders = {};
      const echoSrv = http.createServer((req, res) => {
        capturedHeaders = req.headers;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
      await new Promise<void>((resolve) => echoSrv.listen(echoPort, '127.0.0.1', () => resolve()));

      const hmacKey = crypto.randomBytes(32).toString('hex');
      const echoProxyPort = await getFreePort('127.0.0.1');
      const echoProxy = new TrustedSocketProxy({
        listenHost: '127.0.0.1',
        listenPort: echoProxyPort,
        targetHost: '127.0.0.1',
        targetPort: echoPort,
        hmacKey,
      });
      await echoProxy.start();
      try {
        const r = await fetch(`http://127.0.0.1:${echoProxyPort}/probe`, {
          headers: {
            'x-forwarded-for': '8.8.8.8',
            'x-real-ip': '1.2.3.4',
            'x-labryo-peer-ip': '10.0.0.99',
            'x-labryo-peer-sig': 'forged_sig',
          },
        });
        assert.equal(r.status, 200);
        assert.equal(capturedHeaders['x-forwarded-for'], undefined, 'x-forwarded-for must be stripped');
        assert.equal(capturedHeaders['x-real-ip'], undefined, 'x-real-ip must be stripped');
        assert.equal(capturedHeaders['x-labryo-peer-ip'], '127.0.0.1', 'Real TCP peer IP must replace forged header');
        assert.ok(
          typeof capturedHeaders['x-labryo-peer-sig'] === 'string' &&
            capturedHeaders['x-labryo-peer-sig'] !== 'forged_sig' &&
            /^[0-9a-f]{64}$/.test(capturedHeaders['x-labryo-peer-sig']),
          'Proxy must inject valid 64-hex HMAC-SHA256 peer signature'
        );
      } finally {
        await echoProxy.stop();
        await new Promise<void>((resolve) => echoSrv.close(() => resolve()));
      }

      // Now proxy in front of the REAL live Next.js server & verify version headers + /ready end-to-end
      const liveUrl = new URL(ctx.baseUrl);
      const liveProxyPort = await getFreePort('127.0.0.1');
      const liveProxy = new TrustedSocketProxy({
        listenHost: '127.0.0.1',
        listenPort: liveProxyPort,
        targetHost: liveUrl.hostname,
        targetPort: Number(liveUrl.port) || 80,
        hmacKey: crypto.randomBytes(32).toString('hex'),
      });
      await liveProxy.start();
      try {
        const proxiedReady = await fetch(`http://127.0.0.1:${liveProxyPort}/ready`);
        assert.equal(proxiedReady.status, 200, `Proxied /ready failed: ${proxiedReady.status}`);

        const proxiedBranding = await fetch(`http://127.0.0.1:${liveProxyPort}/api/public/branding`);
        assert.equal(proxiedBranding.status, 200);
        assert.equal(proxiedBranding.headers.get('x-labryo-version'), ctx.expectedVersion);
        assert.equal(proxiedBranding.headers.get('x-labryo-schema-version'), ctx.expectedSchemaVersion);
      } finally {
        await liveProxy.stop();
      }
    });
  },
};
