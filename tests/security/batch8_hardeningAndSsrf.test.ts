import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';

const ROOT = path.resolve(__dirname, '..', '..');

function pushSchemaToTempDb(dbPath: string): void {
  const prismaCli = require.resolve('prisma/build/index.js', { paths: [ROOT] });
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
  console.log('======================================================================');
  console.log('🛡️  BATCH 8 HARDENING SUITE: ACLs, SSRF, UDP SIGNING, HEADERS & VERIFY');
  console.log('======================================================================\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-batch8-'));
  const dbPath = path.join(tmpDir, 'lab.db');
  const prevDbUrl = process.env.DATABASE_URL;
  const prevDataDir = process.env.LABRYO_DATA_DIR;
  let shutdownDbCleanlyRef: (() => Promise<void>) | null = null;

  try {
    // Isolate SQLite & data directory BEFORE importing any apps/web/src/* module (e.g. authSession -> prisma)
    pushSchemaToTempDb(dbPath);
    process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=10000`;
    process.env.LABRYO_DATA_DIR = tmpDir;

    // ------------------------------------------------------------------
    // 1. AUD-42: Windows NTFS ACLs (icacls SIDs) & DPAPI safeStorage Helper
    // ------------------------------------------------------------------
    console.log('▶ [1/8] Testing AUD-42 Windows NTFS ACLs (icacls) & DPAPI safeStorage helper...');
    const aclHelper = require(path.join(ROOT, 'apps', 'desktop', 'services', 'windowsAclHelper.js'));

    const icaclsArgs = aclHelper.buildIcaclsArgs(path.join(tmpDir, 'secrets'), { currentUser: 'lab_operator' });
    assert.ok(Array.isArray(icaclsArgs), 'icacls args must be built when currentUser is valid');
    assert.ok(icaclsArgs.includes('/inheritance:r'), 'icacls must strip inherited ACLs');
    assert.ok(icaclsArgs.includes('/grant:r'), 'icacls must replace grants explicitly');
    assert.ok(icaclsArgs.includes('*S-1-5-18:(OI)(CI)F'), 'icacls must grant locale-neutral SYSTEM SID');
    assert.ok(icaclsArgs.includes('*S-1-5-32-544:(OI)(CI)F'), 'icacls must grant locale-neutral Administrators SID');
    assert.ok(icaclsArgs.includes('lab_operator:(OI)(CI)F'), 'icacls must grant current OS user');

    // Arabic / Unicode Windows usernames & SID resolution regression checks (prevent EPERM self-lockout)
    assert.equal(aclHelper.resolveCurrentPrincipal('البرق'), 'البرق', 'Arabic Windows username must be accepted');
    assert.equal(
      aclHelper.resolveCurrentPrincipal('DESKTOP-LAB\\البرق'),
      'DESKTOP-LAB\\البرق',
      'Domain-qualified Arabic Windows username must be accepted'
    );
    const arabicArgs = aclHelper.buildIcaclsArgs(path.join(tmpDir, 'secrets'), { currentUser: 'البرق' });
    assert.ok(Array.isArray(arabicArgs) && arabicArgs.includes('البرق:(OI)(CI)F'), 'icacls must grant Arabic currentUser when explicitly supplied');

    const sidArgs = aclHelper.buildIcaclsArgs(path.join(tmpDir, 'secrets'), {
      platform: 'win32',
      execFileSync: () => '"DESKTOP-LAB\\البرق","S-1-5-21-111111-222222-333333-1001"\r\n',
    });
    assert.ok(
      Array.isArray(sidArgs) && sidArgs.includes('*S-1-5-21-111111-222222-333333-1001:(OI)(CI)F'),
      'icacls must prefer language/encoding-independent Windows user SID when available'
    );

    // Injection & flag-smuggling guards on currentUser
    assert.equal(aclHelper.resolveCurrentPrincipal('user & calc.exe'), null, 'Shell metacharacters in username must be rejected');
    assert.equal(aclHelper.resolveCurrentPrincipal('%USERNAME%'), null, 'Unexpanded %ENV% variable must be rejected');
    assert.equal(aclHelper.resolveCurrentPrincipal('user:F'), null, 'Colon permission separator must be rejected');
    assert.equal(aclHelper.resolveCurrentPrincipal('-grant'), null, 'Leading dash flag must be rejected');
    assert.equal(aclHelper.resolveCurrentPrincipal('/grant'), null, 'Leading slash flag must be rejected');

    // Fail-safe against self-lockout: NEVER emit /inheritance:r or invoke icacls when current user principal is unresolved
    assert.equal(aclHelper.buildIcaclsArgs(path.join(tmpDir, 'secrets'), { currentUser: null }), null, 'buildIcaclsArgs must refuse to strip inheritance without current user');
    assert.equal(aclHelper.buildIcaclsArgs(path.join(tmpDir, 'secrets'), { currentUser: 'user & calc.exe' }), null, 'buildIcaclsArgs must refuse invalid currentUser');
    let invokedOnMissingPrincipal = false;
    const skippedRes = await aclHelper.applyPathAcl(path.join(tmpDir, 'secrets'), {
      platform: 'win32',
      ensureExists: true,
      currentUser: null,
      execFile: () => {
        invokedOnMissingPrincipal = true;
      },
    });
    assert.equal(invokedOnMissingPrincipal, false, 'icacls must NEVER be invoked when current user principal is unresolved');
    assert.equal(skippedRes.skipped, true);
    assert.equal(skippedRes.reason, 'unresolved_current_principal');

    // installer.nsh must NOT pass literal unexpanded %USERNAME% to icacls and must resolve SID safely
    const installerNshAclSrc = fs.readFileSync(path.join(ROOT, 'apps', 'desktop', 'installer.nsh'), 'utf8');
    assert.ok(!installerNshAclSrc.includes('%USERNAME%:(OI)(CI)F'), 'installer.nsh must not pass literal unexpanded %USERNAME% to icacls');
    assert.ok(
      installerNshAclSrc.includes('WindowsIdentity]::GetCurrent().User.Value'),
      'installer.nsh must resolve current user SID via WindowsIdentity'
    );

    // Live Windows NTFS test on an Arabic folder path: hardening via real user SID must preserve mkdir/write access (no EPERM)
    if (process.platform === 'win32') {
      const liveSid = aclHelper.resolveCurrentUserSid({ bypassCache: true });
      assert.ok(liveSid && liveSid.startsWith('*S-1-'), `Expected live Windows SID, got ${liveSid}`);
      const arabicDataDir = path.join(tmpDir, 'البرق', 'data');
      fs.mkdirSync(path.join(arabicDataDir, 'backups'), { recursive: true });
      const liveAclReport = await aclHelper.hardenSensitiveDirectories(arabicDataDir);
      assert.equal(liveAclReport.failed, 0, `Live Windows ACL hardening failed on Arabic path: ${JSON.stringify(liveAclReport)}`);
      const probeSubdir = path.join(arabicDataDir, 'backups', '.probe-ok');
      fs.mkdirSync(probeSubdir, { recursive: true });
      fs.writeFileSync(path.join(probeSubdir, 'ok.txt'), 'writable', 'utf8');
      assert.equal(fs.readFileSync(path.join(probeSubdir, 'ok.txt'), 'utf8'), 'writable');
    }

    // Test hardenSensitiveDirectories with mocked execFile so it verifies exact invocation on all platforms
    const invokedDirs: string[] = [];
    const aclReport = await aclHelper.hardenSensitiveDirectories(tmpDir, {
      platform: 'win32',
      currentUser: 'lab_operator',
      execFile: (bin: string, args: string[], _opts: any, cb: any) => {
        assert.equal(bin, 'icacls');
        invokedDirs.push(args[0]);
        cb(null, 'Successfully processed 1 files', '');
      },
    });
    assert.ok(aclReport.applied >= 2, `Expected >= 2 hardened dirs (data & secrets), got ${aclReport.applied}`);
    assert.equal(aclReport.failed, 0);
    assert.ok(invokedDirs.some((d) => d.endsWith('secrets')), 'secrets/ dir must be hardened');

    // Test DPAPI safeStorage round-trip & non-destructive migration
    const mockSafeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (s: string) => Buffer.from(`SEALED:${s}`, 'utf8'),
      decryptString: (b: Buffer) => b.toString('utf8').replace(/^SEALED:/, ''),
    };
    const secretFile = path.join(tmpDir, 'secrets', 'dpapi_test.key');
    fs.writeFileSync(secretFile, 'legacy-plaintext-secret-0123456789abcdef', 'utf8');
    const loaded1 = aclHelper.readOrMigrateDpapiSecretFile(secretFile, { safeStorage: mockSafeStorage });
    assert.equal(loaded1, 'legacy-plaintext-secret-0123456789abcdef');
    const onDiskAfter = fs.readFileSync(secretFile, 'utf8');
    assert.ok(onDiskAfter.startsWith('DPAPIv1:'), 'Plaintext secret must migrate to DPAPIv1: on disk');
    const loaded2 = aclHelper.readOrMigrateDpapiSecretFile(secretFile, { safeStorage: mockSafeStorage });
    assert.equal(loaded2, 'legacy-plaintext-secret-0123456789abcdef');
    console.log('   ✅ AUD-42 Windows NTFS ACLs & DPAPI sealing/migration verified');

    // ------------------------------------------------------------------
    // 2. AUD-44: Strict SSRF Blocking in ElectronPdfRenderer & Puppeteer + Sandbox
    // ------------------------------------------------------------------
    console.log('▶ [2/8] Testing AUD-44 SSRF URL allowlist, CSP & Puppeteer Windows sandbox...');
    const electronRendererMod = require(path.join(ROOT, 'apps', 'desktop', 'services', 'electronPdfRenderer.js'));
    const puppeteerLauncher = await import('../../apps/web/src/lib/puppeteerLauncher');

    const allowedOrigins = ['http://127.0.0.1:45123'];
    for (const checkFn of [
      (u: string) => electronRendererMod.isAllowedRenderRequestUrl(u, allowedOrigins),
      (u: string) => puppeteerLauncher.isAllowedPuppeteerPrintUrl(u, allowedOrigins),
    ]) {
      assert.equal(checkFn('about:blank'), true, 'about:blank must be allowed');
      assert.equal(checkFn('http://127.0.0.1:45123/__doc/abcdef0123456789abcdef0123456789'), true, 'Exact loopback render doc must be allowed');
      assert.equal(checkFn('data:image/png;base64,iVBORw0KGgo='), true, 'data:image/png must be allowed');
      assert.equal(checkFn('data:font/woff2;base64,d09GMg=='), true, 'data:font/woff2 must be allowed');
      // Must BLOCK all SSRF vectors
      assert.equal(checkFn('http://example.com/steal?phi=1'), false, 'External HTTP must be blocked');
      assert.equal(checkFn('https://evil.attacker.tld/exfil.png'), false, 'External HTTPS must be blocked');
      assert.equal(checkFn('file:///C:/Windows/win.ini'), false, 'file:/// local filesystem read must be blocked');
      assert.equal(checkFn('http://169.254.169.254/latest/meta-data/'), false, 'Cloud metadata IP must be blocked');
      assert.equal(checkFn('http://192.168.1.1/admin'), false, 'Arbitrary LAN IP must be blocked');
      assert.equal(checkFn('http://127.0.0.1:9999/other-service'), false, 'Unlisted loopback port must be blocked when origins pinned');
      assert.equal(checkFn('javascript:alert(1)'), false, 'javascript: URL must be blocked');
      assert.equal(checkFn('data:text/html,<script>alert(1)</script>'), false, 'data:text/html must be blocked');
    }

    assert.ok(
      String(electronRendererMod.RENDER_DOC_CSP || '').includes("script-src 'none'"),
      'ElectronPdfRenderer /__doc/:id CSP must enforce script-src none'
    );
    const localDocCsp = electronRendererMod.buildRenderDocCsp('http://127.0.0.1:8080');
    assert.ok(localDocCsp.includes("script-src 'none'"), 'Loopback doc CSP must keep script-src none');
    assert.ok(localDocCsp.includes("base-uri 'self' http://127.0.0.1:8080"), 'Loopback doc CSP must allow verified local base-uri');
    assert.equal(
      electronRendererMod.buildRenderDocCsp('http://evil.attacker.tld'),
      electronRendererMod.RENDER_DOC_CSP,
      'Non-loopback baseUrl must fall back to strict RENDER_DOC_CSP'
    );

    // Regression test for ERR_BLOCKED_BY_CLIENT (-20): running ElectronPdfRenderer on ephemeral port
    // must allow printUrl & renderImages targeting http://127.0.0.1:8080 (even with allowOrigin: null)
    // while STILL blocking unrelated loopback ports, LAN IPs, metadata IPs, external hosts, and file:///
    {
      let registeredBeforeRequest: ((details: { url: string }, cb: (res: { cancel: boolean }) => void) => void) | null = null;
      const runBeforeRequest = (targetUrl: string): boolean => {
        if (!registeredBeforeRequest) return true;
        let cancelled = false;
        registeredBeforeRequest({ url: targetUrl }, (res) => {
          cancelled = Boolean(res?.cancel);
        });
        return !cancelled;
      };
      const seenLoadCalls: Array<{ url: string; opts?: any }> = [];
      let midJobSsrfProbeResults: Record<string, boolean> = {};

      class EnforcingMockWindow {
        webContents = {
          session: {
            webRequest: {
              onBeforeRequest: (fn: any) => {
                registeredBeforeRequest = fn;
              },
            },
          },
          setWindowOpenHandler: () => {},
          setZoomFactor: () => {},
          on: () => {},
          executeJavaScript: async () => 0,
          print: (_opts: any, cb: (ok: boolean, reason?: string) => void) => {
            cb(true, '');
          },
          capturePage: async () => ({
            toPNG: () => Buffer.from([137, 80, 78, 71]),
            toJPEG: () => Buffer.from([255, 216, 255]),
          }),
        };
        on() {}
        isDestroyed() {
          return false;
        }
        setContentSize() {}
        async loadURL(targetUrl: string, opts?: any) {
          seenLoadCalls.push({ url: targetUrl, opts });
          if (!runBeforeRequest(targetUrl)) {
            throw new Error(`ERR_BLOCKED_BY_CLIENT (-20) loading '${targetUrl}'`);
          }
          // Probe SSRF vectors mid-job while active job origin is pinned
          midJobSsrfProbeResults = {
            sameOriginAsset: runBeforeRequest(new URL('/uploads/logo.png', targetUrl).toString()),
            otherLoopbackPort: runBeforeRequest('http://127.0.0.1:9999/secret'),
            externalHost: runBeforeRequest('http://example.com/steal'),
            metadataIp: runBeforeRequest('http://169.254.169.254/latest/meta-data/'),
            localFile: runBeforeRequest('file:///C:/Windows/win.ini'),
            arbitraryLan: runBeforeRequest('http://192.168.1.1/admin'),
          };
        }
        destroy() {}
      }

      const renderer = new electronRendererMod.ElectronPdfRenderer({
        BrowserWindow: EnforcingMockWindow,
        logger: { warn: () => {}, error: () => {} },
      });
      await renderer.start();
      try {
        const printUrl =
          'http://127.0.0.1:8080/api/samples/smp-test/print?force=true&paperSize=A4&testIds=t-sem-anal&skipMarkPrinted=1';
        const printRes = await renderer.printUrl(
          printUrl,
          { silent: true, printBackground: true },
          { allowOrigin: null, cookieHeader: 'labryo_session=tok123\r\nX-Evil: 1' }
        );
        assert.equal(printRes.success, true, 'Silent printUrl to 127.0.0.1:8080 must NOT fail with ERR_BLOCKED_BY_CLIENT (-20)');
        assert.equal(midJobSsrfProbeResults.sameOriginAsset, true, 'Same-origin asset on 127.0.0.1:8080 must be allowed');
        assert.equal(midJobSsrfProbeResults.otherLoopbackPort, false, 'Unlisted loopback port 9999 must stay blocked');
        assert.equal(midJobSsrfProbeResults.externalHost, false, 'External host must stay blocked');
        assert.equal(midJobSsrfProbeResults.metadataIp, false, 'Metadata IP must stay blocked');
        assert.equal(midJobSsrfProbeResults.localFile, false, 'file:/// must stay blocked');
        assert.equal(midJobSsrfProbeResults.arbitraryLan, false, 'Arbitrary LAN IP must stay blocked');
        assert.equal(
          seenLoadCalls[0]?.opts?.extraHeaders,
          'Cookie: labryo_session=tok123X-Evil: 1\n',
          'Cookie header must strip CR/LF before passing to loadURL'
        );

        // After job completes, 127.0.0.1:8080 must NOT remain pinned
        assert.equal(
          runBeforeRequest('http://127.0.0.1:8080/api/samples/smp-test/print'),
          false,
          'Job-scoped loopback origin must be cleared after job completes'
        );

        // renderImages({ url }) for local 127.0.0.1:8080 and authorized LAN origin must both succeed
        const localImgs = await renderer.renderImages({
          url: 'http://127.0.0.1:8080/api/samples/smp-test/print?mode=single&force=true',
          allowOrigin: null,
        });
        assert.equal(localImgs.length, 1, 'renderImages({ url }) on 127.0.0.1:8080 must succeed');

        const lanImgs = await renderer.renderImages({
          url: 'http://192.168.1.50:8080/api/samples/smp-test/print?mode=single&force=true',
          allowOrigin: 'http://192.168.1.50:8080',
        });
        assert.equal(lanImgs.length, 1, 'renderImages({ url }) on authorized LAN origin must succeed');
        assert.equal(midJobSsrfProbeResults.arbitraryLan, false, 'Other LAN IPs must stay blocked during LAN job');
      } finally {
        await renderer.destroy();
      }
    }

    // Verify Puppeteer request interception aborts SSRF URLs on a mock Page
    const aborted: string[] = [];
    const continued: string[] = [];
    let reqHandler: ((r: any) => void) | null = null;
    const mockPage = {
      setRequestInterception: async () => {},
      on: (ev: string, fn: any) => {
        if (ev === 'request') reqHandler = fn;
      },
    };
    const guardState = await puppeteerLauncher.attachStrictPrintSsrfGuard(mockPage, ['http://127.0.0.1:8080']);
    assert.ok(reqHandler, 'Request handler must be registered');
    const fireReq = (u: string) =>
      reqHandler!({
        url: () => u,
        continue: () => continued.push(u),
        abort: () => aborted.push(u),
      });
    fireReq('http://127.0.0.1:8080/fonts/Cairo.woff2');
    fireReq('http://example.com/beacon.gif');
    fireReq('file:///C:/Windows/win.ini');
    assert.deepEqual(continued, ['http://127.0.0.1:8080/fonts/Cairo.woff2']);
    assert.deepEqual(aborted, ['http://example.com/beacon.gif', 'file:///C:/Windows/win.ini']);
    assert.equal(guardState.blockedUrls.length, 2);

    const launcherSrc = fs.readFileSync(path.join(ROOT, 'apps', 'web', 'src', 'lib', 'puppeteerLauncher.ts'), 'utf8');
    assert.ok(
      launcherSrc.includes("process.platform !== 'win32'"),
      'puppeteerLauncher.ts must NOT pass --no-sandbox by default on Windows'
    );
    console.log('   ✅ AUD-44 ElectronPdfRenderer & Puppeteer SSRF blocking, CSP & Windows sandbox verified');

    // ------------------------------------------------------------------
    // 3. AUD-48: Signed UDP 41234 Discovery Beacon & Anti-Hijack Pinning
    // ------------------------------------------------------------------
    console.log('▶ [3/8] Testing AUD-48 signed UDP 41234 discovery & lan-client.json anti-hijack...');
    const udpAuth = require(path.join(ROOT, 'apps', 'desktop', 'services', 'udpBeaconAuth.js'));
    const hostSecret = crypto.randomBytes(32).toString('hex');
    const challenge = crypto.randomBytes(12).toString('hex');

    const validPacket = udpAuth.signUdpBeaconPayload(
      {
        serverId: 'srv-main-001',
        hostname: 'LAB-SERVER',
        port: 8080,
        ips: ['192.168.1.50'],
      },
      hostSecret,
      { challenge }
    );
    const verifiedOk = udpAuth.verifyUdpBeaconPayload(validPacket, {
      requireSigned: true,
      expectedChallenge: challenge,
      sharedSecret: hostSecret,
      expectedServerId: 'srv-main-001',
    });
    assert.equal(verifiedOk.valid, true, 'Legitimate signed UDP beacon must pass verification');

    // Spoofed unsigned packet -> rejected
    const spoofUnsigned = udpAuth.verifyUdpBeaconPayload(
      { service: 'LABRYO_LIMS', serverId: 'srv-evil', hostname: 'EVIL', port: 8080, ips: ['192.168.1.99'] },
      { requireSigned: true, expectedChallenge: challenge }
    );
    assert.equal(spoofUnsigned.valid, false, 'Unsigned spoofed UDP reply must be rejected');

    // Tampered IP in signed packet -> rejected
    const tampered = { ...validPacket, ips: ['192.168.1.250'] };
    const spoofTampered = udpAuth.verifyUdpBeaconPayload(tampered, {
      requireSigned: true,
      expectedChallenge: challenge,
      sharedSecret: hostSecret,
    });
    assert.equal(spoofTampered.valid, false, 'Tampered UDP beacon must fail HMAC check');

    // Wrong challenge (replay) -> rejected
    const replayCheck = udpAuth.verifyUdpBeaconPayload(validPacket, {
      requireSigned: true,
      expectedChallenge: 'different_challenge_1234',
    });
    assert.equal(replayCheck.valid, false, 'Replayed UDP packet with wrong challenge must be rejected');

    // Silent server hijack of lan-client.json -> refused unless allowServerSwitch=true
    const existingCfg = {
      serverUrl: 'http://192.168.1.50:8080',
      serverId: 'srv-main-001',
      serverFingerprint: validPacket.fingerprint,
    };
    const silentHijack = udpAuth.canUpdateLanClientConfig(existingCfg, {
      serverUrl: 'http://192.168.1.99:8080',
      serverId: 'srv-rogue-999',
      serverFingerprint: 'deadbeefdeadbeefdeadbeefdeadbeef',
    });
    assert.equal(silentHijack.allowed, false, 'Silent serverId/fingerprint hijack must be refused');

    const manualSwitch = udpAuth.canUpdateLanClientConfig(
      existingCfg,
      { serverUrl: 'http://192.168.1.99:8080', serverId: 'srv-new-002' },
      { allowServerSwitch: true }
    );
    assert.equal(manualSwitch.allowed, true, 'Explicit manual server switch must be allowed');
    console.log('   ✅ AUD-48 UDP HMAC signing, replay check & lan-client.json pinning verified');

    // ------------------------------------------------------------------
    // 4. AUD-88 & AUD-90: Security Headers, HTTPS Cookie Secure Flag & Firewall remoteip
    // ------------------------------------------------------------------
    console.log('▶ [4/8] Testing AUD-88 security headers/Secure cookie & AUD-90 firewall remoteip...');
    const { middleware } = await import('../../apps/web/src/middleware');
    const authSession = await import('../../apps/web/src/lib/authSession');

    const mwRes = await middleware(new NextRequest('http://127.0.0.1:8080/health'));
    assert.equal(mwRes.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(mwRes.headers.get('X-Frame-Options'), 'SAMEORIGIN');
    assert.equal(mwRes.headers.get('Referrer-Policy'), 'no-referrer');
    assert.equal(mwRes.headers.get('Permissions-Policy'), 'camera=(), microphone=(), geolocation=()');

    const httpsResp = NextResponse.json({ ok: true });
    authSession.attachSessionCookie(
      httpsResp,
      'ls1.dummy.token',
      new Request('https://lab.local/api/auth/login', { headers: { 'x-forwarded-proto': 'https' } })
    );
    const setCookieHeader = httpsResp.headers.get('set-cookie') || '';
    assert.ok(setCookieHeader.toLowerCase().includes('httponly'), 'Session cookie must include HttpOnly');
    assert.ok(setCookieHeader.toLowerCase().includes('secure'), 'Session cookie must include Secure on HTTPS');

    // AUD-90: Every `netsh advfirewall firewall add rule` in installers & shortcut route must specify `remoteip=`
    for (const relPath of [
      'apps/desktop/installer.nsh',
      'apps/desktop/installer-legacy.nsh',
      'apps/web/src/app/api/network/shortcut/route.ts',
    ]) {
      const content = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
      const addLines = content.split(/\r?\n/).filter((l) => l.includes('advfirewall firewall add rule'));
      assert.ok(addLines.length > 0, `Expected firewall add rules in ${relPath}`);
      for (const line of addLines) {
        assert.ok(
          line.includes('remoteip='),
          `AUD-90 violation in ${relPath}: firewall add rule missing remoteip= constraint -> ${line.trim()}`
        );
      }
    }
    console.log('   ✅ AUD-88 headers/HTTPS Secure cookie & AUD-90 firewall remoteip constraints verified');

    // ------------------------------------------------------------------
    // 5–7. SQLite-backed checks: AUD-91 (Outbox TTL), AUD-127 (/api/verify HMAC & redaction), AUD-96, AUD-129
    // ------------------------------------------------------------------
    const prismaMod = await import('../../apps/web/src/lib/prisma');
    shutdownDbCleanlyRef = prismaMod.shutdownDbCleanly;
    await prismaMod.initDbWAL();

    const repos = await import('../../apps/web/src/lib/repos');
    const outboxWorker = await import('../../apps/web/src/lib/outboxWorker');
    const verifyRoute = await import('../../apps/web/src/app/api/verify/[id]/route');
    const verifyTokenMod = await import('../../apps/web/src/lib/verifyToken');
    const barcodeQr = await import('../../apps/web/src/lib/barcodeQr');
    const client = await repos.ensureDbReady();

    // 5. AUD-91: Outbox FAILED/DEAD_LETTER 7-day TTL & 48h orphan pruning
    console.log('▶ [5/8] Testing AUD-91 outbox_media 7-day FAILED/DEAD_LETTER TTL & 48h orphan TTL...');
    // Drain & pause background worker started by initDbWAL() so its opportunistic prune does not race this test
    outboxWorker.stopOutboxWorker();
    await outboxWorker.processOutboxOnce();
    assert.equal(outboxWorker.OUTBOX_MEDIA_ORPHAN_MAX_AGE_DAYS, 2, 'Orphan max age must be 2 days (48h)');
    assert.equal(outboxWorker.OUTBOX_FAILED_MEDIA_TTL_DAYS, 7, 'Failed/Dead-Letter media TTL must be 7 days');

    const mediaDir = path.join(tmpDir, 'outbox_media');
    fs.mkdirSync(mediaDir, { recursive: true });
    const oldDeadFile = path.join(mediaDir, 'dead_old_report.png');
    const recentFailFile = path.join(mediaDir, 'fail_recent_report.png');
    const oldOrphanFile = path.join(mediaDir, 'orphan_3days.png');
    fs.writeFileSync(oldDeadFile, Buffer.from('PNG-OLD-DEAD'));
    fs.writeFileSync(recentFailFile, Buffer.from('PNG-RECENT-FAIL'));
    fs.writeFileSync(oldOrphanFile, Buffer.from('PNG-OLD-ORPHAN'));

    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    fs.utimesSync(oldOrphanFile, threeDaysAgo, threeDaysAgo);

    await client.outboxJob.create({
      data: {
        channel: 'WHATSAPP_RESULT',
        status: 'DEAD_LETTER',
        updatedAt: tenDaysAgo,
        payloadJson: JSON.stringify({
          kind: 'WHATSAPP_RESULT',
          phone: '9647701234567',
          items: [{ mediaFilePath: 'outbox_media/dead_old_report.png', type: 'image', mimetype: 'image/png', fileName: 'dead_old_report.png' }],
        }),
      },
    });
    await client.outboxJob.create({
      data: {
        channel: 'WHATSAPP_RESULT',
        status: 'FAILED',
        updatedAt: new Date(),
        payloadJson: JSON.stringify({
          kind: 'WHATSAPP_RESULT',
          phone: '9647701234567',
          items: [{ mediaFilePath: 'outbox_media/fail_recent_report.png', type: 'image', mimetype: 'image/png', fileName: 'fail_recent_report.png' }],
        }),
      },
    });

    const pruneRes = await outboxWorker.pruneOrphanedOutboxMediaFiles();
    assert.equal(fs.existsSync(oldDeadFile), false, `DEAD_LETTER media older than 7 days must be deleted (pruneRes=${JSON.stringify(pruneRes)})`);
    assert.equal(fs.existsSync(oldOrphanFile), false, `Orphan media older than 48h must be deleted (pruneRes=${JSON.stringify(pruneRes)})`);
    assert.equal(fs.existsSync(recentFailFile), true, `Recent (< 7 days) FAILED media must be preserved for retry (pruneRes=${JSON.stringify(pruneRes)})`);
    assert.ok(pruneRes.deleted >= 2, `Expected >= 2 deleted media files, got ${JSON.stringify(pruneRes)}`);
    console.log('   ✅ AUD-91 outbox_media 7-day failed TTL & 48h orphan cleanup verified');

    // 6. AUD-127: /api/verify/[id] HMAC verification + sensitive test redaction + QR URL signing
    console.log('▶ [6/8] Testing AUD-127 /api/verify/[id] HMAC token enforcement & sensitive test redaction...');
    await client.testCatalog.createMany({
      data: [
        { id: 't-8-hiv', code: 'HIV', name: 'HIV 1&2 Screening', category: 'Serology', price: 15000, active: true },
        { id: 't-8-sfa', code: 'SFA', name: 'Seminal Fluid Analysis (SFA)', category: 'Andrology', price: 20000, active: true },
        { id: 't-8-fbs', code: 'FBS', name: 'Fasting Blood Sugar', category: 'Biochemistry', price: 5000, active: true },
      ],
    });
    const smp = await repos.createSampleSql({
      patient: { name: 'أحمد كريم علي', age: 31, gender: 'ذكر' },
      testIds: ['t-8-hiv', 't-8-sfa', 't-8-fbs'],
      sampleNumber: 123456, // 6-digit sequential number
    });

    // Sequential numeric lookup WITHOUT `?t=` must return 404 (blocks enumeration!)
    const enumNoToken = await verifyRoute.GET(
      new Request(`http://127.0.0.1:8080/api/verify/${smp.sampleNumber}`),
      { params: { id: String(smp.sampleNumber) } }
    );
    assert.equal(enumNoToken.status, 404, 'Numeric 6+ digit lookup without HMAC token must return 404');

    // Forged `?t=` token must return 404
    const forgedToken = await verifyRoute.GET(
      new Request(`http://127.0.0.1:8080/api/verify/${smp.id}?t=000000000000000000000000`),
      { params: { id: String(smp.id) } }
    );
    assert.equal(forgedToken.status, 404, 'Forged HMAC token must return 404');

    // Valid HMAC token in QR URL succeeds AND redacts HIV / SFA
    const validToken = verifyTokenMod.computeSampleVerifyToken(smp.id, smp.createdAt);
    const qrPayload = barcodeQr.buildReportQrPayload({
      mode: 'VERIFY_URL',
      sample: smp,
      baseUrl: 'http://127.0.0.1:8080',
      verifyToken: validToken,
    });
    assert.ok(qrPayload.includes(`?t=${validToken}`), 'VERIFY_URL QR payload must include HMAC ?t= token');

    const validVerifyRes = await verifyRoute.GET(
      new Request(`http://127.0.0.1:8080/api/verify/${smp.sampleNumber}?t=${validToken}`),
      { params: { id: String(smp.sampleNumber) } }
    );
    assert.equal(validVerifyRes.status, 200, 'Valid HMAC token must succeed');
    const verifyJson = await validVerifyRes.json();
    assert.equal(verifyJson.verified, true);
    assert.equal(verifyJson.signatureVerified, true);
    assert.equal(verifyJson.testsCount, 3);
    const returnedNames = (verifyJson.tests || []).map((t: any) => t.test?.name);
    assert.ok(!returnedNames.some((n: string) => /hiv|seminal|sfa/i.test(n)), `Sensitive test names must be redacted, got ${JSON.stringify(returnedNames)}`);
    assert.ok(returnedNames.includes('Confidential Clinical Test'), 'Sensitive tests must appear as Confidential Clinical Test');
    assert.ok(returnedNames.includes('Fasting Blood Sugar'), 'Routine test name remains visible');
    console.log('   ✅ AUD-127 /api/verify HMAC enforcement & sensitive test redaction verified');

    // 7. AUD-96 & AUD-129: dbMode/prisma parity & packages/core/src/db/prisma.ts Prisma 5 safety
    console.log('▶ [7/8] Testing AUD-96 dbMode/prisma parity & AUD-129 packages/core/src/db/prisma.ts...');
    const dbModeMod = await import('../../apps/web/src/lib/repos/dbMode');
    const prevLanFlag = process.env.LAB_LAN_CLIENT_MODE;
    try {
      process.env.LAB_LAN_CLIENT_MODE = '1';
      assert.equal(dbModeMod.isLegacyOrLanMode(), true);
      assert.equal(dbModeMod.isSqlitePrimaryEnabled(), false, 'AUD-96: isSqlitePrimaryEnabled must be false in LAN_CLIENT mode');
    } finally {
      if (prevLanFlag === undefined) delete process.env.LAB_LAN_CLIENT_MODE;
      else process.env.LAB_LAN_CLIENT_MODE = prevLanFlag;
    }

    const corePrismaSrc = fs.readFileSync(path.join(ROOT, 'packages', 'core', 'src', 'db', 'prisma.ts'), 'utf8');
    assert.ok(!corePrismaSrc.includes('$executeRawUnsafe(\'PRAGMA'), 'AUD-129: packages/core prisma.ts must not use $executeRawUnsafe for PRAGMAs');
    assert.ok(corePrismaSrc.includes('PRAGMA synchronous = FULL;'), 'AUD-129: packages/core prisma.ts must use synchronous = FULL');
    assert.ok(corePrismaSrc.includes('PRAGMA foreign_keys = ON;'), 'AUD-129: packages/core prisma.ts must enable foreign_keys = ON');
    assert.ok(corePrismaSrc.includes('PRAGMA busy_timeout = 10000;'), 'AUD-129: packages/core prisma.ts must set busy_timeout = 10000');
    console.log('   ✅ AUD-96 & AUD-129 verified');

    // 8. Network status serverFingerprint exposure check
    console.log('▶ [8/8] Testing /api/network/status serverFingerprint & main.js ACL/UDP wiring...');
    const netMgr = await import('../../apps/web/src/lib/networkDeviceManager');
    const srvStatus = netMgr.getServerStatus();
    assert.ok(/^[0-9a-f]{32}$/.test(srvStatus.serverFingerprint || ''), 'getServerStatus must expose 32-hex serverFingerprint');
    const mainJsSrc = fs.readFileSync(path.join(ROOT, 'apps', 'desktop', 'main.js'), 'utf8');
    assert.ok(mainJsSrc.includes("require('./services/windowsAclHelper')"), 'main.js must wire windowsAclHelper');
    assert.ok(mainJsSrc.includes("require('./services/udpBeaconAuth')"), 'main.js must wire udpBeaconAuth');
    assert.ok(mainJsSrc.includes('hardenSensitiveDirectories'), 'main.js must invoke hardenSensitiveDirectories on boot');
    console.log('   ✅ serverFingerprint & main.js ACL/UDP wiring verified');

    // 9. AUD-09, AUD-51, AUD-52, AUD-128: Dependency upgrades, next.config.js images.unoptimized & clean lockfile
    console.log('▶ [9/9] Testing AUD-09/51/52/128 (Next 15+, Electron 34+, images.unoptimized, clean lockfile)...');
    const nextCfg = require(path.join(ROOT, 'apps', 'web', 'next.config.js'));
    assert.equal(nextCfg?.images?.unoptimized, true, 'AUD-128: next.config.js must set images.unoptimized = true');
    assert.equal(typeof nextCfg?.headers, 'function', 'AUD-88: next.config.js must export defense-in-depth headers()');
    const cfgHeaders = await nextCfg.headers();
    const hdrKeys = (cfgHeaders?.[0]?.headers || []).map((h: any) => h.key);
    assert.ok(hdrKeys.includes('X-Content-Type-Options') && hdrKeys.includes('X-Frame-Options') && hdrKeys.includes('Referrer-Policy') && hdrKeys.includes('Permissions-Policy'), 'AUD-88: next.config.js headers() must include all 4 security headers');
    const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    const webPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'web', 'package.json'), 'utf8'));
    const desktopPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'desktop', 'package.json'), 'utf8'));
    const lanClientCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'desktop', 'electron-builder-lan-client.json'), 'utf8'));
    const win7Cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'desktop', 'electron-builder-win7-x64.json'), 'utf8'));
    const parseMajor = (v: string) => Number(String(v || '').replace(/^[^\d]*/, '').split('.')[0]);
    assert.ok(parseMajor(rootPkg.dependencies.next) >= 15, `AUD-09: root next must be >= 15 (got ${rootPkg.dependencies.next})`);
    assert.ok(parseMajor(webPkg.dependencies.next) >= 15, `AUD-09: web next must be >= 15 (got ${webPkg.dependencies.next})`);
    assert.ok(String(rootPkg.overrides?.postcss || '').includes('8.5.'), 'AUD-09: root overrides.postcss must pin patched 8.5.x');
    assert.ok(parseMajor(desktopPkg.devDependencies.electron) >= 34, `AUD-51: modern Electron must be >= 34 (got ${desktopPkg.devDependencies.electron})`);
    assert.ok(parseMajor(desktopPkg.build.electronVersion) >= 34, `AUD-51: desktop build.electronVersion must be >= 34`);
    assert.equal(desktopPkg.build.asar, true, 'AUD-51: desktop build.asar must be explicitly enabled');
    assert.ok(parseMajor(lanClientCfg.electronVersion) >= 34, `AUD-51: LAN client electronVersion must be >= 34`);
    assert.equal(lanClientCfg.asar, true, 'AUD-51: LAN client asar must be explicitly enabled');
    assert.equal(win7Cfg.electronVersion, '22.3.27', 'Win7 x64 channel must remain on Electron 22.3.27');
    const lockRaw = fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8');
    assert.equal((lockRaw.match(/"apps\/server/g) || []).length, 0, 'AUD-52: package-lock.json must contain 0 dead apps/server entries');
    console.log('   ✅ AUD-09, AUD-51, AUD-52 & AUD-128 verified');

    console.log('\n======================================================================');
    console.log('✅ ALL 9 BATCH 8 SECURITY, SSRF, ACL, UDP & DEPENDENCY TESTS PASSED!');
    console.log('======================================================================');
  } finally {
    if (shutdownDbCleanlyRef) {
      await shutdownDbCleanlyRef().catch(() => {});
    }
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
    if (prevDataDir === undefined) delete process.env.LABRYO_DATA_DIR;
    else process.env.LABRYO_DATA_DIR = prevDataDir;
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ Batch 8 hardening test suite FAILED:', err);
  process.exit(1);
});
