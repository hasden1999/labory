import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(__dirname, '..', '..');

function readPngDimensions(filePath: string): { isPng: boolean; width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  const pngSig = '89504e470d0a1a0a';
  const isPng = buf.slice(0, 8).toString('hex') === pngSig;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { isPng, width, height };
}

async function run() {
  // 1. Genuine PNG icons & manifest.json checks
  const logoInfo = readPngDimensions(path.join(root, 'apps/web/public/logo.png'));
  assert.strictEqual(logoInfo.isPng, true, 'logo.png must be a real PNG');
  assert.strictEqual(logoInfo.width, 512);
  assert.strictEqual(logoInfo.height, 512);

  const icon192 = readPngDimensions(path.join(root, 'apps/web/public/icon-192.png'));
  assert.strictEqual(icon192.isPng, true, 'icon-192.png must be a real PNG');
  assert.strictEqual(icon192.width, 192);
  assert.strictEqual(icon192.height, 192);

  const icon512 = readPngDimensions(path.join(root, 'apps/web/public/icon-512.png'));
  assert.strictEqual(icon512.isPng, true, 'icon-512.png must be a real PNG');
  assert.strictEqual(icon512.width, 512);
  assert.strictEqual(icon512.height, 512);

  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'apps/web/public/manifest.json'), 'utf8'));
  assert.strictEqual(manifest.start_url, '/');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);
  assert.ok(manifest.icons.some((i: any) => i.src === '/icon-192.png' && i.sizes === '192x192' && i.type === 'image/png'));
  assert.ok(manifest.icons.some((i: any) => i.src === '/icon-512.png' && i.sizes === '512x512' && i.type === 'image/png'));

  // 2. Middleware & networkDeviceManager secret alignment + public icon paths (NO hardcoded fallback secret)
  const middlewareSrc = fs.readFileSync(path.join(root, 'apps/web/src/middleware.ts'), 'utf8');
  const mgrSrc = fs.readFileSync(path.join(root, 'apps/web/src/lib/networkDeviceManager.ts'), 'utf8');
  assert.ok(middlewareSrc.includes("pathname === '/icon-192.png'"));
  assert.ok(middlewareSrc.includes("pathname === '/icon-512.png'"));
  assert.ok(
    !middlewareSrc.includes('labryo_device_seal'),
    'Edge middleware must never contain hardcoded labryo_device_seal fallback secret'
  );
  assert.ok(
    !mgrSrc.includes('labryo_device_seal'),
    'networkDeviceManager must never contain hardcoded labryo_device_seal fallback secret'
  );
  assert.ok(
    middlewareSrc.includes('process.env.LABRYO_DEVICE_SECRET || process.env.JWT_SECRET'),
    'Edge device token verification must resolve LABRYO_DEVICE_SECRET || JWT_SECRET, not BACKUP_ADMIN_SECRET'
  );

  // 3. Connect page avoids stale Next.js <Link href="/"> prefetch loop and verifies loopback via /api/network/pair
  const connectSrc = fs.readFileSync(path.join(root, 'apps/web/src/app/connect/page.tsx'), 'utf8');
  assert.ok(!connectSrc.includes('href="/"'), '/connect must use window.location.assign("/") via handleEnterLab');
  assert.ok(connectSrc.includes("window.location.assign('/')"));
  assert.ok(
    connectSrc.includes('isVerifiedLoopback') && connectSrc.includes("vData?.isLoopback"),
    '/connect must verify loopback status via server /api/network/pair instead of blindly trusting window.location.hostname'
  );

  // 3b. Middleware /connect redirect & TrustedSocketProxy internal-port Location rewrite
  assert.ok(
    middlewareSrc.includes('buildPublicRedirectUrl'),
    'middleware must construct /connect redirect URL from client-facing Host header (never internal proxy loopback port)'
  );
  const {
    TrustedSocketProxy,
    rewriteInternalRedirectLocation,
    allocateInternalLoopbackPort,
  } = require(path.join(root, 'apps/desktop/services/trustedSocketProxy.js'));
  assert.strictEqual(
    rewriteInternalRedirectLocation('http://localhost:59778/connect', '192.168.0.104:8080', 59778),
    'http://192.168.0.104:8080/connect',
    'TrustedSocketProxy must rewrite internal localhost:<targetPort> redirects to client-facing Host'
  );
  assert.strictEqual(
    rewriteInternalRedirectLocation('http://127.0.0.1:59778/connect?from=lan', 'DESKTOP-LAB:8080', 59778),
    'http://DESKTOP-LAB:8080/connect?from=lan',
    'TrustedSocketProxy must rewrite internal 127.0.0.1:<targetPort> redirects to hostname Host'
  );
  assert.strictEqual(
    rewriteInternalRedirectLocation('http://localhost:59778/connect', 'evil.com/path', 59778),
    '/connect',
    'TrustedSocketProxy must fall back to origin-relative path if client Host header is invalid'
  );
  assert.strictEqual(
    rewriteInternalRedirectLocation('https://github.com/hasden1999/lab-releases/releases/download/v2.5.5/a.exe', '192.168.0.104:8080', 59778),
    'https://github.com/hasden1999/lab-releases/releases/download/v2.5.5/a.exe',
    'TrustedSocketProxy must preserve legitimate external 302 redirects untouched'
  );

  // Live proxy round-trip verifying upstream 307 to internal localhost:<port>/connect is rewritten cleanly
  {
    const httpMod = await import('node:http');
    const upPort = await allocateInternalLoopbackPort();
    const pubPort = await allocateInternalLoopbackPort();
    const upSrv = httpMod.createServer((_req, res) => {
      res.writeHead(307, { Location: `http://localhost:${upPort}/connect` });
      res.end();
    });
    await new Promise<void>((resolve) => upSrv.listen(upPort, '127.0.0.1', () => resolve()));
    const testProxy = new TrustedSocketProxy({
      listenHost: '127.0.0.1',
      listenPort: pubPort,
      targetHost: '127.0.0.1',
      targetPort: upPort,
      hmacKey: crypto.randomBytes(32).toString('hex'),
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });
    await testProxy.start();
    try {
      const proxyRedirectLoc = await new Promise<string>((resolve, reject) => {
        const req = httpMod.request(
          {
            hostname: '127.0.0.1',
            port: pubPort,
            path: '/',
            method: 'GET',
            headers: { Host: '192.168.0.104:8080' },
          },
          (res) => {
            res.resume();
            resolve(String(res.headers.location || ''));
          }
        );
        req.on('error', reject);
        req.end();
      });
      assert.strictEqual(
        proxyRedirectLoc,
        'http://192.168.0.104:8080/connect',
        'Live TrustedSocketProxy must rewrite leaked internal redirect to client Host'
      );
    } finally {
      await testProxy.stop();
      await new Promise<void>((resolve) => upSrv.close(() => resolve()));
    }
  }

  // 4. Runtime device token signing uses per-install device_seal.key / LABRYO_DEVICE_SECRET & self-heals mismatched tokens
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-net-test-'));
  const prevDataDir = process.env.LABRYO_DATA_DIR;
  const prevBackupSecret = process.env.BACKUP_ADMIN_SECRET;
  const prevJwtSecret = process.env.JWT_SECRET;
  const prevDeviceSecret = process.env.LABRYO_DEVICE_SECRET;
  try {
    process.env.LABRYO_DATA_DIR = tmpDataDir;
    delete process.env.JWT_SECRET;
    delete process.env.LABRYO_DEVICE_SECRET;
    process.env.BACKUP_ADMIN_SECRET = 'mutated_runtime_backup_secret_only_in_node';

    delete (globalThis as any).__labryoNetworkState;
    const mgr = await import(`../../apps/web/src/lib/networkDeviceManager.ts?t=${Date.now()}`);
    const token = mgr.createSignedDeviceToken();
    assert.ok(/^lab_[0-9a-f]{48}$/.test(token), 'token must match Edge regex');

    // Verify a persistent per-install 32-byte random hex key was created at <DATA_DIR>/secrets/device_seal.key
    const sealKeyPath = path.join(tmpDataDir, 'secrets', 'device_seal.key');
    assert.ok(fs.existsSync(sealKeyPath), 'Per-install device_seal.key must be persisted under <DATA_DIR>/secrets/');
    const persistedSecret = fs.readFileSync(sealKeyPath, 'utf8').trim();
    assert.ok(/^[0-9a-f]{64}$/.test(persistedSecret), 'device_seal.key must be a 32-byte (64 hex char) random secret');

    // Verify HMAC matches persisted per-install secret, NOT hardcoded 'labryo_device_seal' or BACKUP_ADMIN_SECRET
    const nonce = token.slice(4, 36);
    const sig = token.slice(36);
    const expectedPersistedSig = crypto
      .createHmac('sha256', persistedSecret)
      .update(`device:${nonce}`)
      .digest('hex')
      .slice(0, 16);
    const forgedLegacySig = crypto
      .createHmac('sha256', 'labryo_device_seal')
      .update(`device:${nonce}`)
      .digest('hex')
      .slice(0, 16);
    assert.strictEqual(sig, expectedPersistedSig, 'Device token signature must use persistent per-install secret');
    assert.notStrictEqual(sig, forgedLegacySig, 'Device token signature must NEVER use hardcoded labryo_device_seal');

    // Now simulate desktop injection of LABRYO_DEVICE_SECRET (shared with Edge middleware) and verify self-healing
    process.env.LABRYO_DEVICE_SECRET = persistedSecret;
    const badNonce = '0123456789abcdef0123456789abcdef';
    const badSig = 'ffffffffffffffff';
    const legacyToken = `lab_${badNonce}${badSig}`;
    fs.writeFileSync(
      path.join(tmpDataDir, 'network_devices.json'),
      JSON.stringify([
        {
          id: 'dev_legacy_1',
          name: 'Legacy Phone',
          platform: 'android',
          ip: '192.168.1.50',
          token: legacyToken,
          role: 'OPERATOR',
          createdAt: Date.now(),
          lastSeenAt: Date.now(),
          isBlocked: false,
        },
      ]),
      'utf8'
    );

    // Reset singleton state to reload from tmpDataDir
    delete (globalThis as any).__labryoNetworkState;
    const mgrReloaded = await import(`../../apps/web/src/lib/networkDeviceManager.ts?t=${Date.now() + 1}`);
    const verified = mgrReloaded.verifyDeviceToken(legacyToken, '192.168.1.50');
    assert.strictEqual(verified.valid, true, 'Existing paired device should remain valid');
    assert.ok(verified.device?.token && verified.device.token !== legacyToken, 'Mismatched token should be re-signed');

    const newNonce = verified.device!.token.slice(4, 36);
    const newSig = verified.device!.token.slice(36);
    const newExpectedSig = crypto
      .createHmac('sha256', persistedSecret)
      .update(`device:${newNonce}`)
      .digest('hex')
      .slice(0, 16);
    assert.strictEqual(newSig, newExpectedSig, 'Re-signed token must match LABRYO_DEVICE_SECRET shared with Edge middleware');

    // 5. Official favicon.ico exists (for standalone Windows App-Mode desktop icon offline over LAN)
    const favBuf = fs.readFileSync(path.join(root, 'apps/web/public/favicon.ico'));
    assert.strictEqual(favBuf.slice(0, 4).toString('hex'), '00000100', 'favicon.ico must be a genuine Windows ICO file');

    // 6. Dynamic PORT resolution in getServerStatus() (no hardcoded 8080 when fallback port is active)
    const prevPort = process.env.PORT;
    try {
      process.env.PORT = '8085';
      const dynStatus = mgrReloaded.getServerStatus();
      assert.strictEqual(dynStatus.port, 8085, 'getServerStatus must read active PORT dynamically');
      assert.ok(dynStatus.lanUrl.endsWith(':8085'), 'lanUrl must reflect active PORT');
      assert.ok(dynStatus.hostUrl.endsWith(':8085'), 'hostUrl must reflect active PORT');
      assert.ok(dynStatus.mdnsUrl.endsWith(':8085'), 'mdnsUrl must reflect active PORT');
    } finally {
      if (prevPort === undefined) delete process.env.PORT;
      else process.env.PORT = prevPort;
    }

    // 7. Multi-NIC gateway ranking: Lab Wi-Fi router (with gateway) beats direct medical analyzer Ethernet cable (no gateway)
    const sampleRouteOutput = [
      'IPv4 Route Table',
      'Active Routes:',
      'Network Destination        Netmask          Gateway       Interface  Metric',
      '          0.0.0.0          0.0.0.0      192.168.0.1    192.168.0.105     35',
    ].join('\r\n');
    const gwIps = mgrReloaded.parseWindowsDefaultRouteInterfaceIps(sampleRouteOutput);
    assert.deepStrictEqual(gwIps, ['192.168.0.105'], 'Must parse Windows default route interface IP');

    const mockInterfaces = {
      Ethernet: [{ address: '192.168.1.10', netmask: '255.255.255.0', family: 'IPv4', internal: false }],
      'Wi-Fi': [{ address: '192.168.0.105', netmask: '255.255.255.0', family: 'IPv4', internal: false }],
      'vEthernet (WSL)': [{ address: '172.24.16.1', netmask: '255.255.240.0', family: 'IPv4', internal: false }],
      'Ethernet 2': [{ address: '169.254.12.34', netmask: '255.255.0.0', family: 'IPv4', internal: false }],
    };
    const rankedAuto = mgrReloaded.rankNetworkInterfaces(mockInterfaces, new Set(gwIps), null);
    assert.strictEqual(rankedAuto.length, 2, 'Virtual and link-local 169.254 interfaces must be excluded');
    assert.strictEqual(rankedAuto[0].address, '192.168.0.105', 'Router Wi-Fi interface with default gateway must rank first');
    assert.strictEqual(rankedAuto[0].hasDefaultGateway, true);
    assert.strictEqual(rankedAuto[1].address, '192.168.1.10', 'Direct analyzer Ethernet card must remain available as secondary');
    assert.strictEqual(rankedAuto[1].hasDefaultGateway, false);

    // Preferred LAN IP persistence & override
    mgrReloaded.setPreferredLanIp('192.168.1.10');
    assert.strictEqual(mgrReloaded.getPreferredLanIp(), '192.168.1.10');
    const rankedOverride = mgrReloaded.rankNetworkInterfaces(mockInterfaces, new Set(gwIps), mgrReloaded.getPreferredLanIp());
    assert.strictEqual(rankedOverride[0].address, '192.168.1.10', 'Explicit user preferred IP must override auto ranking');
    mgrReloaded.setPreferredLanIp(null);
    assert.strictEqual(mgrReloaded.getPreferredLanIp(), null, 'Clearing preferred IP must restore automatic selection');

    // 8. Installer LocalSubnet rules (Private + Public localsubnet) & Shortcut App-Mode / Firewall Fix route invariants
    for (const nshName of ['installer.nsh', 'installer-legacy.nsh']) {
      const nsh = fs.readFileSync(path.join(root, 'apps/desktop', nshName), 'utf8');
      assert.ok(
        nsh.includes('localport=8080,8085,8088,8090,8180,3080,3880 profile=private,public remoteip=localsubnet'),
        `${nshName} must include localsubnet firewall rule covering 8080 and all fallback ports`
      );
      assert.ok(
        nsh.includes('localport=5000 profile=private,public remoteip=localsubnet'),
        `${nshName} must include localsubnet firewall rule for medical analyzers (5000)`
      );
      assert.ok(
        nsh.includes('localport=41234 profile=private,public remoteip=localsubnet'),
        `${nshName} must include localsubnet firewall rule for LAN UDP discovery (41234)`
      );
    }

    const shortcutSrc = fs.readFileSync(path.join(root, 'apps/web/src/app/api/network/shortcut/route.ts'), 'utf8');
    const builderSrc = fs.readFileSync(path.join(root, 'apps/web/src/app/api/network/shortcut/clientLauncherBuilder.ts'), 'utf8');
    assert.ok(shortcutSrc.includes("format === 'app'") && shortcutSrc.includes('--app='), 'shortcut route must support standalone --app mode');
    assert.ok(shortcutSrc.includes('buildClientInstallerExe') && shortcutSrc.includes('Install_Labryo_LIMS.exe'), 'shortcut route must serve native Install_Labryo_LIMS.exe on Windows');
    assert.ok(shortcutSrc.includes("format === 'firewall_fix'") && shortcutSrc.includes('remoteip=localsubnet'), 'shortcut route must support safe localsubnet firewall repair tool');
    assert.ok(shortcutSrc.includes('/favicon.ico'), 'standalone app installer must download official favicon.ico from local server');
    assert.ok(
      shortcutSrc.includes('SetShortcutAumid') && shortcutSrc.includes('StampWindowAumid') && shortcutSrc.includes("GetFolderPath('Programs')"),
      'cmd fallback installer must stamp Labryo AppUserModelID on Desktop + Start Menu shortcuts and app window'
    );
    assert.ok(!/-Command \^\r?\n\s+"/.test(shortcutSrc), 'installer must not use caret continuations inside quoted PowerShell (cmd cannot parse them)');
    assert.ok(
      builderSrc.includes('PidAppUserModelId') &&
        builderSrc.includes('PidRelaunchCommand') &&
        builderSrc.includes('PidRelaunchIcon') &&
        builderSrc.includes('PidRelaunchDisplayName') &&
        builderSrc.includes('/win32icon:'),
      'native client EXE builder must embed icon and stamp all 4 AppUserModel properties so taskbar pinning never reverts to Edge'
    );

    // 9. End-to-end Windows native client EXE compilation & isolated sandbox install test
    if (process.platform === 'win32') {
      const http = await import('node:http');
      const { execFile, execFileSync } = await import('node:child_process');
      const { promisify } = await import('node:util');
      const execFileAsync = promisify(execFile);
      const { buildClientInstallerExe } = await import('../../apps/web/src/app/api/network/shortcut/clientLauncherBuilder.ts');

      const rawSandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-client-exe-test-'));
      const sandbox = fs.realpathSync.native ? fs.realpathSync.native(rawSandbox) : rawSandbox;
      const fakeClientDir = path.join(sandbox, 'client');
      const fakeDesktopDir = path.join(sandbox, 'desktop');
      const fakeProgramsDir = path.join(sandbox, 'programs');
      fs.mkdirSync(fakeClientDir, { recursive: true });
      fs.mkdirSync(fakeDesktopDir, { recursive: true });
      fs.mkdirSync(fakeProgramsDir, { recursive: true });

      const srv = http.createServer((req, res) => {
        if (req.url === '/ready') {
          res.writeHead(200);
          res.end('ok');
          return;
        }
        if (req.url === '/favicon.ico') {
          res.writeHead(200, { 'Content-Type': 'image/x-icon' });
          res.end(favBuf);
          return;
        }
        res.writeHead(404);
        res.end();
      });

      await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
      try {
        const addr = srv.address();
        assert.ok(addr && typeof addr === 'object', 'ephemeral test server must bind a port');
        const liveFallback = `http://127.0.0.1:${addr.port}`;
        const deadPrimary = `http://nonexistent-lab-host-xyz:${addr.port}`;

        const exeBuf = buildClientInstallerExe(deadPrimary, liveFallback);
        assert.ok(exeBuf && exeBuf.length > 45000, 'Install_Labryo_LIMS.exe must compile with embedded official icon (>45 KB)');
        assert.strictEqual(exeBuf.slice(0, 2).toString('ascii'), 'MZ', 'Install_Labryo_LIMS.exe must be a valid Windows PE binary');

        const exeBufCached = buildClientInstallerExe(deadPrimary, liveFallback);
        assert.strictEqual(exeBufCached, exeBuf, 'Identical URLs must hit in-memory EXE build cache');

        const installerPath = path.join(sandbox, 'Install_Labryo_LIMS.exe');
        fs.writeFileSync(installerPath, exeBuf);

        const tStart = Date.now();
        await execFileAsync(installerPath, ['--silent', '--no-launch'], {
          env: {
            ...process.env,
            LABRYO_CLIENT_DIR: fakeClientDir,
            LABRYO_DESKTOP_DIR: fakeDesktopDir,
            LABRYO_PROGRAMS_DIR: fakeProgramsDir,
          },
          timeout: 15_000,
          windowsHide: true,
        });
        const elapsedMs = Date.now() - tStart;
        assert.ok(elapsedMs < 6000, `Parallel server probe + install should finish quickly even with unreachable primary host (took ${elapsedMs}ms)`);

        const installedExe = path.join(fakeClientDir, 'LabryoLIMS.exe');
        const installedIco = path.join(fakeClientDir, 'labryo.ico');
        const desktopLnk = path.join(fakeDesktopDir, 'Labryo LIMS.lnk');
        const programsLnk = path.join(fakeProgramsDir, 'Labryo LIMS.lnk');
        const serverConf = path.join(fakeClientDir, 'server.conf');

        assert.ok(fs.existsSync(installedExe), 'Installed LabryoLIMS.exe must exist');
        assert.ok(fs.existsSync(installedIco), 'Downloaded labryo.ico must exist');
        assert.strictEqual(fs.readFileSync(installedIco).length, favBuf.length, 'Downloaded labryo.ico must match server favicon.ico');
        assert.ok(fs.existsSync(desktopLnk), 'Desktop Labryo LIMS.lnk must be created');
        assert.ok(fs.existsSync(programsLnk), 'Start Menu Labryo LIMS.lnk must be created');
        assert.ok(fs.readFileSync(serverConf, 'utf8').startsWith(liveFallback), 'server.conf must prioritize the reachable LAN server URL');

        // Inspect both .lnk shortcuts via Windows Shell to guarantee TargetPath=LabryoLIMS.exe (NOT msedge.exe) & all 4 AppUserModel props
        const inspectScript = `
          $ws = New-Object -ComObject WScript.Shell
          $sh = New-Object -ComObject Shell.Application
          foreach ($dir in @($env:T_DESK, $env:T_PROG)) {
            $lnk = Join-Path $dir 'Labryo LIMS.lnk'
            $sc = $ws.CreateShortcut($lnk)
            $it = $sh.NameSpace($dir).ParseName('Labryo LIMS.lnk')
            Write-Output ("TARGET=" + $sc.TargetPath)
            Write-Output ("ICON=" + $sc.IconLocation)
            Write-Output ("AUMID=" + $it.ExtendedProperty('System.AppUserModel.ID'))
            Write-Output ("RCMD=" + $it.ExtendedProperty('System.AppUserModel.RelaunchCommand'))
            Write-Output ("RNAME=" + $it.ExtendedProperty('System.AppUserModel.RelaunchDisplayNameResource'))
            Write-Output ("RICON=" + $it.ExtendedProperty('System.AppUserModel.RelaunchIconResource'))
          }
        `;
        const out = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', inspectScript], {
          env: { ...process.env, T_DESK: fakeDesktopDir, T_PROG: fakeProgramsDir },
          encoding: 'utf8',
          timeout: 15_000,
          windowsHide: true,
        });
        assert.strictEqual((out.match(/AUMID=Labryo\.LIMS\.Client/g) || []).length, 2, 'Both Desktop and Start Menu shortcuts must have AUMID=Labryo.LIMS.Client');
        assert.strictEqual((out.match(/RNAME=Labryo LIMS/g) || []).length, 2, 'Both shortcuts must stamp RelaunchDisplayNameResource=Labryo LIMS');
        assert.ok(!/msedge\.exe/i.test(out), 'Shortcuts must target LabryoLIMS.exe, never msedge.exe directly');
        assert.ok(out.includes(`TARGET=${installedExe}`), 'Shortcut TargetPath must point to installed LabryoLIMS.exe');
        assert.ok(out.includes(`ICON=${installedIco},0`), 'Shortcut IconLocation must point to installed labryo.ico,0');
        assert.ok(out.includes(`RICON=${installedIco},0`), 'Shortcut RelaunchIconResource must point to installed labryo.ico,0');
      } finally {
        srv.close();
        fs.rmSync(sandbox, { recursive: true, force: true });
      }
    }

    // 10. Verified loopback recovery in /api/network/pair when a stale/revoked labryo_device_token exists
    //     (never traps the main PC on /connect, while staying strictly fail-closed against LAN/spoofed peers)
    {
      const prevProxyActive = process.env.LABRYO_TRUSTED_PROXY_ACTIVE;
      const prevPeerKey = process.env.LABRYO_PEER_HMAC_KEY;
      const testHmacKey = crypto.randomBytes(32).toString('hex');
      process.env.LABRYO_TRUSTED_PROXY_ACTIVE = '1';
      process.env.LABRYO_PEER_HMAC_KEY = testHmacKey;

      try {
        const { NextRequest } = await import('next/server');
        const { signTrustedPeerHeadersSync } = await import('../../apps/web/src/lib/trustedPeerIpNode');
        const pairRoute = await import('../../apps/web/src/app/api/network/pair/route');

        const staleToken = `lab_${'a'.repeat(48)}`;
        const loopbackHeaders = signTrustedPeerHeadersSync('127.0.0.1', testHmacKey)!;
        const lanHeaders = signTrustedPeerHeadersSync('192.168.1.77', testHmacKey)!;

        // (a) Verified loopback host with stale token in body + HttpOnly cookie -> recovers as loopback & clears cookie
        const loopbackStaleRes = await pairRoute.POST(
          new NextRequest('http://127.0.0.1:8080/api/network/pair', {
            method: 'POST',
            headers: {
              host: '127.0.0.1:8080',
              'content-type': 'application/json',
              cookie: `labryo_device_token=${staleToken}`,
              ...loopbackHeaders,
            },
            body: JSON.stringify({ action: 'verify', token: staleToken }),
          })
        );
        assert.strictEqual(loopbackStaleRes.status, 200);
        const loopbackStaleBody = await loopbackStaleRes.json();
        assert.strictEqual(loopbackStaleBody.valid, true, 'Verified loopback host with stale token must still authorize');
        assert.strictEqual(loopbackStaleBody.isLoopback, true, 'Verified loopback host must return isLoopback=true');
        const clearedCookie = (loopbackStaleRes.headers.get('set-cookie') || '').toLowerCase();
        assert.ok(
          clearedCookie.includes('labryo_device_token=;') || clearedCookie.includes('max-age=0') || clearedCookie.includes('expires=thu, 01 jan 1970'),
          'Verified loopback recovery must delete stale labryo_device_token cookie'
        );

        // (b) LAN peer spoofing Host=127.0.0.1 with stale token -> MUST fail closed
        const spoofedLanRes = await pairRoute.POST(
          new NextRequest('http://127.0.0.1:8080/api/network/pair', {
            method: 'POST',
            headers: {
              host: '127.0.0.1:8080',
              'content-type': 'application/json',
              cookie: `labryo_device_token=${staleToken}`,
              ...lanHeaders,
            },
            body: JSON.stringify({ action: 'verify', token: staleToken }),
          })
        );
        const spoofedLanBody = await spoofedLanRes.json();
        assert.strictEqual(spoofedLanBody.valid, false, 'LAN peer spoofing Host=127.0.0.1 must NOT bypass token check');
        assert.notStrictEqual(spoofedLanBody.isLoopback, true, 'Spoofed LAN peer must never get isLoopback=true');

        // (c) Unsigned spoofed loopback with X-Forwarded-For -> MUST fail closed
        const unsignedSpoofRes = await pairRoute.POST(
          new NextRequest('http://127.0.0.1:8080/api/network/pair', {
            method: 'POST',
            headers: {
              host: '127.0.0.1:8080',
              'content-type': 'application/json',
              'x-forwarded-for': '127.0.0.1',
            },
            body: JSON.stringify({ action: 'verify', token: staleToken }),
          })
        );
        const unsignedSpoofBody = await unsignedSpoofRes.json();
        assert.strictEqual(unsignedSpoofBody.valid, false, 'Unsigned spoofed loopback must NOT bypass token check');
        assert.notStrictEqual(unsignedSpoofBody.isLoopback, true);

        // (d) Genuine LAN peer with stale cookie -> returns valid=false & deletes stale cookie
        const lanStaleRes = await pairRoute.POST(
          new NextRequest('http://192.168.1.10:8080/api/network/pair', {
            method: 'POST',
            headers: {
              host: '192.168.1.10:8080',
              'content-type': 'application/json',
              cookie: `labryo_device_token=${staleToken}`,
              ...lanHeaders,
            },
            body: JSON.stringify({ action: 'verify' }),
          })
        );
        const lanStaleBody = await lanStaleRes.json();
        assert.strictEqual(lanStaleBody.valid, false, 'LAN peer with stale cookie must remain unauthorized');
        const lanClearedCookie = (lanStaleRes.headers.get('set-cookie') || '').toLowerCase();
        assert.ok(
          lanClearedCookie.includes('labryo_device_token=;') || lanClearedCookie.includes('max-age=0') || lanClearedCookie.includes('expires=thu, 01 jan 1970'),
          'Invalid LAN cookie should be cleared on verify failure'
        );

        // (e) /connect clears stale localStorage token & pending request keys on verified loopback
        assert.ok(
          connectSrc.includes("localStorage.removeItem('labryo_device_token')") &&
            connectSrc.includes("localStorage.removeItem('labryo_pending_request_id')"),
          '/connect must clean stale localStorage pairing keys when loopback is verified'
        );
      } finally {
        if (prevProxyActive === undefined) delete process.env.LABRYO_TRUSTED_PROXY_ACTIVE;
        else process.env.LABRYO_TRUSTED_PROXY_ACTIVE = prevProxyActive;
        if (prevPeerKey === undefined) delete process.env.LABRYO_PEER_HMAC_KEY;
        else process.env.LABRYO_PEER_HMAC_KEY = prevPeerKey;
      }
    }
  } finally {
    if (prevDataDir === undefined) delete process.env.LABRYO_DATA_DIR;
    else process.env.LABRYO_DATA_DIR = prevDataDir;
    if (prevBackupSecret === undefined) delete process.env.BACKUP_ADMIN_SECRET;
    else process.env.BACKUP_ADMIN_SECRET = prevBackupSecret;
    if (prevJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevJwtSecret;
    if (prevDeviceSecret === undefined) delete process.env.LABRYO_DEVICE_SECRET;
    else process.env.LABRYO_DEVICE_SECRET = prevDeviceSecret;
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  }

  console.log('[PASS] All LAN connect, device token alignment, and PWA icon checks passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
