import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  THIN_CLIENT_FALLBACK_STABLE_VERSION,
  getThinClientAvailability,
  getThinClientAvailabilityAsync,
  locateThinClientInstallers,
  resolvePublishedOnlineThinClientInfo,
  selectBestPublishedThinClientFromReleases,
} from '../../apps/web/src/app/api/network/shortcut/thinClientLocator';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '..', '..');
const lanClientSetup = require(path.join(ROOT, 'apps', 'desktop', 'services', 'lanClientSetupService.js'));
const windowsFirewall = require(path.join(ROOT, 'apps', 'desktop', 'services', 'windowsFirewallService.js'));
const thinClientBuilder = require(path.join(ROOT, 'tools', 'build-lan-client-installer.js'));

let passed = 0;
let failed = 0;

async function runTest(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err: any) {
    failed++;
    console.error(`  ❌ ${name}:`, err?.stack || err?.message || err);
  }
}

async function main() {
  console.log('\n🧪 Running LAN Electron Thin Client unit tests...\n');

  await runTest('1. detectThinClientBuildMarker detects marker file, CLI flags, env flag, and stays false on host', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-thin-marker-'));
    try {
      const hostRes = lanClientSetup.detectThinClientBuildMarker({
        resourcesPath: tmpDir,
        appDir: tmpDir,
        argv: ['node', 'main.js'],
        env: {},
      });
      assert.equal(hostRes.isThinClientBuild, false);

      const cliRes = lanClientSetup.detectThinClientBuildMarker({
        resourcesPath: tmpDir,
        appDir: tmpDir,
        argv: ['LabryoClient.exe', '--lan-client'],
        env: {},
      });
      assert.equal(cliRes.isThinClientBuild, true);
      assert.equal(cliRes.via, 'cli-flag');

      const envRes = lanClientSetup.detectThinClientBuildMarker({
        resourcesPath: tmpDir,
        appDir: tmpDir,
        argv: ['LabryoClient.exe'],
        env: { LABRYO_THIN_CLIENT: '1' },
      });
      assert.equal(envRes.isThinClientBuild, true);
      assert.equal(envRes.via, 'env-flag');

      const markerPath = path.join(tmpDir, 'lan-client-mode.json');
      fs.writeFileSync(
        markerPath,
        JSON.stringify({ thinClient: true, mode: 'LAN_CLIENT', defaultPort: 8085 }),
        'utf8'
      );
      const fileRes = lanClientSetup.detectThinClientBuildMarker({
        resourcesPath: tmpDir,
        appDir: tmpDir,
        argv: ['LabryoClient.exe'],
        env: {},
      });
      assert.equal(fileRes.isThinClientBuild, true);
      assert.equal(fileRes.via, 'marker-file');
      assert.equal(fileRes.defaultPort, 8085);
      assert.equal(fileRes.markerPath, markerPath);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await runTest('2. normalizeUserServerInput handles bare IP, Arabic digits, hostname, and rejects unsafe schemes', () => {
    const r1 = lanClientSetup.normalizeUserServerInput('192.168.1.50');
    assert.equal(r1?.url, 'http://192.168.1.50:8080');
    assert.equal(r1?.port, 8080);

    const r2 = lanClientSetup.normalizeUserServerInput('١٩٢.١٦٨.١.٢٢:٨٠٨٥');
    assert.equal(r2?.url, 'http://192.168.1.22:8085');
    assert.equal(r2?.port, 8085);

    const r3 = lanClientSetup.normalizeUserServerInput('http://LAB-MAIN:8080/connect');
    assert.equal(r3?.url, 'http://lab-main:8080');

    const r4 = lanClientSetup.normalizeUserServerInput('https://lab.local');
    assert.equal(r4?.url, 'https://lab.local');
    assert.equal(r4?.port, 443);

    assert.equal(lanClientSetup.normalizeUserServerInput('javascript:alert(1)'), null);
    assert.equal(lanClientSetup.normalizeUserServerInput('file:///C:/Windows/win.ini'), null);
    assert.equal(lanClientSetup.normalizeUserServerInput('data:text/html,hi'), null);
    assert.equal(lanClientSetup.normalizeUserServerInput('http://user:pass@192.168.1.10:8080'), null);
    assert.equal(lanClientSetup.normalizeUserServerInput('0.0.0.0:8080'), null);
    assert.equal(lanClientSetup.normalizeUserServerInput(''), null);
  });

  await runTest('3. isAllowedLanClientSetupSender enforces fail-closed origin verification', () => {
    const setupFileUrl = lanClientSetup.getSetupFileUrl();
    assert.ok(setupFileUrl && setupFileUrl.startsWith('file://'), 'Bundled lanClientSetup.html must resolve to file:// URL');

    // Blocked when not in LAN client mode
    assert.equal(
      lanClientSetup.isAllowedLanClientSetupSender({
        isLanClientMode: false,
        senderUrl: setupFileUrl,
        setupFileUrl,
        lanServerOrigin: 'http://192.168.1.10:8080',
      }),
      false
    );

    // Allowed for exact bundled setup HTML
    assert.equal(
      lanClientSetup.isAllowedLanClientSetupSender({
        isLanClientMode: true,
        senderUrl: setupFileUrl,
        setupFileUrl,
        lanServerOrigin: null,
      }),
      true
    );

    // Allowed for paired LAN server origin (/connect)
    assert.equal(
      lanClientSetup.isAllowedLanClientSetupSender({
        isLanClientMode: true,
        senderUrl: 'http://192.168.1.10:8080/connect',
        setupFileUrl,
        lanServerOrigin: 'http://192.168.1.10:8080',
      }),
      true
    );

    // Blocked for arbitrary external/spoofed origins or other file:// URLs
    assert.equal(
      lanClientSetup.isAllowedLanClientSetupSender({
        isLanClientMode: true,
        senderUrl: 'http://192.168.1.99:8080/connect',
        setupFileUrl,
        lanServerOrigin: 'http://192.168.1.10:8080',
      }),
      false
    );
    assert.equal(
      lanClientSetup.isAllowedLanClientSetupSender({
        isLanClientMode: true,
        senderUrl: 'file:///C:/evil.html',
        setupFileUrl,
        lanServerOrigin: 'http://192.168.1.10:8080',
      }),
      false
    );
  });

  await runTest('4. scanLanServers + pickAutoConnectServer auto-connects single server and prompts on multiple', async () => {
    const singleList = await lanClientSetup.scanLanServers({
      discoverViaUdpBroadcast: async () => [
        { service: 'LABRYO_LIMS', serverId: 'host_alpha', hostname: 'LAB-MAIN', port: 8080, fromIp: '192.168.1.20', ips: ['192.168.1.20'] },
      ],
      probeLabryoStatusUrl: async (url: string) => {
        if (url === 'http://192.168.1.20:8080') {
          return {
            url,
            origin: url,
            port: 8080,
            status: {
              success: true,
              hostname: 'LAB-MAIN',
              serverId: 'host_alpha',
              ip: '192.168.1.20',
              port: 8080,
              labIdentity: { labName: 'مختبر النور التخصصي' },
            },
          };
        }
        return null;
      },
      currentConfig: {},
    });

    assert.equal(singleList.length, 1);
    assert.equal(singleList[0].labName, 'مختبر النور التخصصي');
    const autoPicked = lanClientSetup.pickAutoConnectServer(singleList, {});
    assert.equal(autoPicked?.url, 'http://192.168.1.20:8080');

    // Two distinct servers on same LAN without prior config -> must ask operator instead of guessing
    const multiList = await lanClientSetup.scanLanServers({
      discoverViaUdpBroadcast: async () => [
        { service: 'LABRYO_LIMS', serverId: 'host_a', hostname: 'LAB-A', port: 8080, fromIp: '192.168.1.20', ips: ['192.168.1.20'] },
        { service: 'LABRYO_LIMS', serverId: 'host_b', hostname: 'LAB-B', port: 8080, fromIp: '192.168.1.21', ips: ['192.168.1.21'] },
      ],
      probeLabryoStatusUrl: async (url: string) => {
        if (url === 'http://192.168.1.20:8080') {
          return { url, origin: url, port: 8080, status: { success: true, hostname: 'LAB-A', serverId: 'host_a', ip: '192.168.1.20', port: 8080, labIdentity: { labName: 'مختبر أ' } } };
        }
        if (url === 'http://192.168.1.21:8080') {
          return { url, origin: url, port: 8080, status: { success: true, hostname: 'LAB-B', serverId: 'host_b', ip: '192.168.1.21', port: 8080, labIdentity: { labName: 'مختبر ب' } } };
        }
        return null;
      },
      currentConfig: {},
    });

    assert.equal(multiList.length, 2);
    assert.equal(lanClientSetup.pickAutoConnectServer(multiList, {}), null);

    // When previous serverId exists, auto-reconnects to matching server even if IP changed
    const matched = lanClientSetup.pickAutoConnectServer(multiList, { serverId: 'host_b' });
    assert.equal(matched?.url, 'http://192.168.1.21:8080');

    // Prefers real Wi-Fi/Router LAN IP (10.100.31.230) over WSL/Hyper-V virtual bridge IP (172.18.192.1)
    const wslVsReal = await lanClientSetup.scanLanServers({
      discoverViaUdpBroadcast: async () => [
        {
          service: 'LABRYO_LIMS',
          serverId: 'srv_real',
          hostname: 'LAB-HOST',
          port: 8080,
          fromIp: '172.18.192.1',
          ips: ['172.18.192.1', '10.100.31.230'],
        },
      ],
      probeLabryoStatusUrl: async (url: string) => ({
        url,
        origin: url,
        port: 8080,
        status: {
          success: true,
          hostname: 'LAB-HOST',
          serverId: 'srv_real',
          ip: '10.100.31.230',
          lanUrl: 'http://10.100.31.230:8080',
          port: 8080,
          labIdentity: { labName: 'مختبر الشبكة الحقيقية' },
        },
      }),
      currentConfig: {},
    });
    assert.equal(wslVsReal.length, 1);
    assert.equal(wslVsReal[0].url, 'http://10.100.31.230:8080');
  });

  await runTest('5. thinClientLocator validates MZ header, picks latest semver, and distinguishes modern vs win7', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-thin-locator-'));
    try {
      const fakePe = Buffer.alloc(2048, 0x00);
      fakePe[0] = 0x4d; // 'M'
      fakePe[1] = 0x5a; // 'Z'

      // Valid older + newer modern installers
      fs.writeFileSync(path.join(tmpDir, 'Labryo.LIMS.Client.Setup.2.5.3.exe'), fakePe);
      fs.writeFileSync(path.join(tmpDir, 'Labryo.LIMS.Client.Setup.2.5.4.exe'), fakePe);
      // Valid Win7 x64 installer
      fs.writeFileSync(path.join(tmpDir, 'Labryo.LIMS.Client.Win7-x64.Setup.2.5.4.exe'), fakePe);
      // Invalid non-PE file with .exe extension must be ignored
      fs.writeFileSync(path.join(tmpDir, 'Labryo.LIMS.Client.Setup.9.9.9.exe'), Buffer.alloc(2048, 0x41));

      const located = locateThinClientInstallers({ searchDirs: [tmpDir] });
      assert.equal(located.modern?.version, '2.5.4');
      assert.equal(located.modern?.downloadUrl, '/api/network/shortcut?format=thin_client');
      assert.equal(located.win7?.version, '2.5.4');
      assert.equal(located.win7?.downloadUrl, '/api/network/shortcut?format=thin_client&variant=win7');
      assert.equal(located['win7-ia32'], null);

      const availability = getThinClientAvailability({ searchDirs: [tmpDir] });
      assert.equal(availability.available, true);
      assert.equal(availability.onlineAvailable, true);
      assert.equal(availability.localAvailable, true);
      assert.equal(availability.modern?.fileName, 'Labryo.LIMS.Client.Setup.2.5.4.exe');
      assert.ok(
        availability.modern?.onlineDownloadUrl?.startsWith(
          'https://github.com/hasden1999/lab-releases/releases/download/'
        )
      );
      assert.equal(availability.modern?.downloadUrl, availability.modern?.onlineDownloadUrl);
      assert.equal(availability.modern?.localDownloadUrl, '/api/network/shortcut?format=thin_client');
      assert.equal(availability.win7?.localDownloadUrl, '/api/network/shortcut?format=thin_client&variant=win7');
      assert.equal('fullPath' in (availability.modern as any), false);

      // Even with empty local search dirs, online GitHub download URLs remain available
      const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-thin-empty-'));
      try {
        const remoteOnly = getThinClientAvailability({
          searchDirs: [emptyDir],
          env: { LABRYO_APP_VERSION: '2.5.4' },
        });
        assert.equal(remoteOnly.available, true);
        assert.equal(remoteOnly.onlineAvailable, true);
        assert.equal(remoteOnly.localAvailable, false);
        assert.equal(
          remoteOnly.modern?.downloadUrl,
          'https://github.com/hasden1999/lab-releases/releases/download/v2.5.4/Labryo.LIMS.Client.Setup.2.5.4.exe'
        );
        assert.equal(
          remoteOnly.win7?.downloadUrl,
          'https://github.com/hasden1999/lab-releases/releases/download/v2.5.4/Labryo.LIMS.Client.Win7-x64.Setup.2.5.4.exe'
        );
        assert.equal(remoteOnly.modern?.localDownloadUrl, null);

        // Custom base URL override
        const customOverride = getThinClientAvailability({
          searchDirs: [emptyDir],
          env: {
            LABRYO_APP_VERSION: '2.5.4',
            LABRYO_THIN_CLIENT_BASE_URL: 'https://cdn.labryo.example/downloads/',
          },
        });
        assert.equal(
          customOverride.modern?.downloadUrl,
          'https://cdn.labryo.example/downloads/Labryo.LIMS.Client.Setup.2.5.4.exe'
        );

        // Beta prerelease server version MUST NOT generate 404 GitHub URLs pointing to v2.5.5-beta.1
        const betaFallback = getThinClientAvailability({
          searchDirs: [emptyDir],
          env: { LABRYO_APP_VERSION: '2.5.5-beta.1' },
        });
        assert.equal(betaFallback.modern?.version, THIN_CLIENT_FALLBACK_STABLE_VERSION);
        assert.equal(
          betaFallback.modern?.downloadUrl,
          `https://github.com/hasden1999/lab-releases/releases/download/v${THIN_CLIENT_FALLBACK_STABLE_VERSION}/Labryo.LIMS.Client.Setup.${THIN_CLIENT_FALLBACK_STABLE_VERSION}.exe`
        );
        assert.equal(
          betaFallback.win7?.downloadUrl,
          `https://github.com/hasden1999/lab-releases/releases/download/v${THIN_CLIENT_FALLBACK_STABLE_VERSION}/Labryo.LIMS.Client.Win7-x64.Setup.${THIN_CLIENT_FALLBACK_STABLE_VERSION}.exe`
        );
        assert.ok(
          !betaFallback.modern?.downloadUrl.includes('beta'),
          'Beta server must never emit a broken prerelease Thin Client GitHub download URL'
        );

        // Decoupled newer server release (e.g. 2.5.7 with web-only changes, no Thin Client upload)
        // MUST cap offline fallback to verified THIN_CLIENT_FALLBACK_STABLE_VERSION (never 404 v2.5.7 URL)
        const newerServerFallback = getThinClientAvailability({
          searchDirs: [emptyDir],
          env: { LABRYO_APP_VERSION: '2.5.7' },
        });
        assert.equal(newerServerFallback.modern?.version, THIN_CLIENT_FALLBACK_STABLE_VERSION);
        assert.equal(
          newerServerFallback.modern?.downloadUrl,
          `https://github.com/hasden1999/lab-releases/releases/download/v${THIN_CLIENT_FALLBACK_STABLE_VERSION}/Labryo.LIMS.Client.Setup.${THIN_CLIENT_FALLBACK_STABLE_VERSION}.exe`
        );
      } finally {
        fs.rmSync(emptyDir, { recursive: true, force: true });
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await runTest('5a. Live GitHub release resolver avoids 404 tags, prefers published assets, and rejects untrusted URLs', async () => {
    const mockReleases = [
      {
        tag_name: 'v2.5.5-beta.1',
        draft: false,
        prerelease: true,
        assets: [
          {
            name: 'Labryo.LIMS.Setup.2.5.5-beta.1.exe',
            size: 131_000_000,
            browser_download_url:
              'https://github.com/hasden1999/lab-releases/releases/download/v2.5.5-beta.1/Labryo.LIMS.Setup.2.5.5-beta.1.exe',
          },
        ],
      },
      {
        tag_name: 'v2.5.4',
        draft: false,
        prerelease: false,
        assets: [
          {
            name: 'Labryo.LIMS.Client.Setup.2.5.4.exe',
            size: 114_063_000,
            browser_download_url:
              'https://github.com/hasden1999/lab-releases/releases/download/v2.5.4/Labryo.LIMS.Client.Setup.2.5.4.exe',
          },
          {
            name: 'Labryo.LIMS.Client.Win7-x64.Setup.2.5.4.exe',
            size: 70_286_000,
            browser_download_url:
              'https://github.com/hasden1999/lab-releases/releases/download/v2.5.4/Labryo.LIMS.Client.Win7-x64.Setup.2.5.4.exe',
          },
        ],
      },
    ];

    // Running on v2.5.5-beta.1 (no client assets) -> must resolve v2.5.4 actual published assets
    const pickedForBeta = selectBestPublishedThinClientFromReleases(mockReleases, '2.5.5-beta.1');
    assert.equal(pickedForBeta.modern?.version, '2.5.4');
    assert.equal(
      pickedForBeta.modern?.downloadUrl,
      'https://github.com/hasden1999/lab-releases/releases/download/v2.5.4/Labryo.LIMS.Client.Setup.2.5.4.exe'
    );
    assert.equal(pickedForBeta.modern?.sizeMb, '108.8');
    assert.equal(pickedForBeta.win7?.version, '2.5.4');
    assert.equal(pickedForBeta.win7?.sizeMb, '67.0');

    // Untrusted download host must be rejected
    const spoofed = selectBestPublishedThinClientFromReleases(
      [
        {
          tag_name: 'v2.5.5',
          draft: false,
          prerelease: false,
          assets: [
            {
              name: 'Labryo.LIMS.Client.Setup.2.5.5.exe',
              size: 100_000,
              browser_download_url: 'https://evil.example/Labryo.LIMS.Client.Setup.2.5.5.exe',
            },
          ],
        },
      ],
      '2.5.5'
    );
    assert.equal(spoofed.modern, null);

    // Offline fallback on prerelease still resolves verified stable v2.5.4 (never 404 beta URL)
    const offlineResolved = await resolvePublishedOnlineThinClientInfo({
      env: { LABRYO_APP_VERSION: '2.5.5-beta.1' },
      fetchReleases: async () => null,
      bypassCache: true,
    });
    assert.equal(offlineResolved.modern.version, THIN_CLIENT_FALLBACK_STABLE_VERSION);
    assert.equal(offlineResolved.win7.version, THIN_CLIENT_FALLBACK_STABLE_VERSION);

    // Async availability integrates live GitHub asset sizes cleanly
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-thin-async-'));
    try {
      const availAsync = await getThinClientAvailabilityAsync({
        searchDirs: [emptyDir],
        env: { LABRYO_APP_VERSION: '2.5.5-beta.1' },
        fetchReleases: async () => mockReleases,
        bypassCache: true,
      });
      assert.equal(availAsync.available, true);
      assert.equal(availAsync.modern?.version, '2.5.4');
      assert.equal(availAsync.modern?.sizeMb, '108.8');
      assert.equal(availAsync.win7?.version, '2.5.4');
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true });
    }
  });

  await runTest('5b. Host server package excludes bundled client-installers and /connect + NetworkSettingsPanel open downloads externally', () => {
    const desktopPkg = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'apps', 'desktop', 'package.json'), 'utf8')
    );
    const extraResources = Array.isArray(desktopPkg.build?.extraResources)
      ? desktopPkg.build.extraResources
      : [];
    assert.equal(
      extraResources.some((r: any) => String(r?.from || '').includes('client-installers')),
      false,
      'Main server package.json must NOT bundle client-installers (keeps main Setup ~131 MB instead of ~240 MB)'
    );

    const connectSrc = fs.readFileSync(
      path.join(ROOT, 'apps', 'web', 'src', 'app', 'connect', 'page.tsx'),
      'utf8'
    );
    assert.ok(
      connectSrc.includes('https://github.com/hasden1999/lab-releases/releases/download/v${fallbackThinClientVersion}/Labryo.LIMS.Client.Setup.'),
      '/connect must wire direct GitHub download for Windows 10/11 Thin Client using safe non-beta fallback version'
    );
    assert.ok(
      connectSrc.includes('Labryo.LIMS.Client.Win7-x64.Setup.'),
      '/connect must wire direct GitHub download for Windows 7/8 Thin Client'
    );
    assert.ok(
      connectSrc.includes('desktopBridge.openExternal') && connectSrc.includes('target="_blank"'),
      '/connect must open external GitHub download links via electronDesktop.openExternal / target="_blank" so Electron window never navigates away'
    );

    const networkPanelSrc = fs.readFileSync(
      path.join(ROOT, 'apps', 'web', 'src', 'components', 'network', 'NetworkSettingsPanel.tsx'),
      'utf8'
    );
    assert.ok(
      networkPanelSrc.includes('desktopBridge.openExternal') && networkPanelSrc.includes("a.target = '_blank'"),
      'NetworkSettingsPanel must open external Thin Client download URLs in system browser / new tab instead of hijacking the app window'
    );
    assert.ok(
      networkPanelSrc.includes('fallbackThinClientVersion'),
      'NetworkSettingsPanel must avoid emitting broken prerelease GitHub URLs before API hydration'
    );
    const winIdx = connectSrc.indexOf("if (activeTab === 'WINDOWS')");
    const pwaIdx = connectSrc.indexOf('if (installPromptEvent)');
    assert.ok(
      winIdx > 0 && pwaIdx > winIdx,
      'handleInstallAction must prioritize direct Windows installer download before PWA beforeinstallprompt'
    );

    // Verify publish_desktop_release.js decouples Thin Client uploads by default (--with-thin-client opt-in)
    const pub = require(path.join(ROOT, 'tools', 'deploy', 'publish_desktop_release.js'));
    assert.equal(typeof pub.inspectThinClientBuilds, 'function');
    assert.equal(typeof pub.detectDesktopShellChangedSinceTag, 'function');
    const defaultParsed = pub.parsePublishArgs(['--modern-only', '--publish']);
    assert.equal(defaultParsed.includeThinClient, false, 'Thin Client upload must be opt-in by default (saves ~176 MB on web-only releases)');
    assert.equal(defaultParsed.skipSmartInstaller, false, 'Smart Installer (111 KB) remains enabled by default so /releases/latest/download/ never 404s');
    const optInParsed = pub.parsePublishArgs(['--modern-only', '--with-thin-client', '--publish']);
    assert.equal(optInParsed.includeThinClient, true, '--with-thin-client must explicitly enable Thin Client build/upload');
    const preservedManifest = pub.buildDualChannelManifest({
      mode: 'modern-only',
      freshModern: {
        version: '2.5.7',
        tag: 'v2.5.7',
        filename: 'Labryo.LIMS.Setup.2.5.7.exe',
        url: 'https://github.com/hasden1999/lab-releases/releases/download/v2.5.7/Labryo.LIMS.Setup.2.5.7.exe',
        sha256: 'b'.repeat(64),
        sizeBytes: 138_000_000,
      },
      existingManifest: {
        thinClient: {
          modern: {
            version: '2.5.6',
            tag: 'v2.5.6',
            filename: 'Labryo.LIMS.Client.Setup.2.5.6.exe',
            url: 'https://github.com/hasden1999/lab-releases/releases/download/v2.5.6/Labryo.LIMS.Client.Setup.2.5.6.exe',
            sha256: 'c'.repeat(64),
            sizeBytes: 114_070_776,
          },
        },
      },
      thinClient: null,
    });
    assert.equal(
      preservedManifest.thinClient?.modern?.version,
      '2.5.6',
      'buildDualChannelManifest must preserve existing published thinClient metadata in latest.json when Thin Client is skipped'
    );
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-pub-tc-'));
    try {
      const dummyExe = path.join(tmpDir, 'Labryo.LIMS.Client.Setup.2.5.4.exe');
      const dummySha = `${dummyExe}.sha256`;
      fs.writeFileSync(dummyExe, 'MZdummy', 'utf8');
      fs.writeFileSync(dummySha, `${'a'.repeat(64)} *Labryo.LIMS.Client.Setup.2.5.4.exe\n`, 'utf8');
      const plan = pub.collectUploadPlan({
        mode: 'modern-only',
        channel: 'stable',
        manifestPath: null,
        thinClientArtifacts: [
          { exePath: dummyExe, remoteName: 'Labryo.LIMS.Client.Setup.2.5.4.exe', sha256Path: dummySha },
        ],
      });
      assert.deepEqual(
        plan.map((p: any) => p.remoteName),
        ['Labryo.LIMS.Client.Setup.2.5.4.exe', 'Labryo.LIMS.Client.Setup.2.5.4.exe.sha256']
      );
      // Beta prereleases must NOT upload thinClient production assets
      const betaPlan = pub.collectUploadPlan({
        mode: 'modern-only',
        channel: 'beta',
        manifestPath: null,
        thinClientArtifacts: [
          { exePath: dummyExe, remoteName: 'Labryo.LIMS.Client.Setup.2.5.4.exe', sha256Path: dummySha },
        ],
      });
      assert.equal(betaPlan.length, 0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await runTest('6. Thin Client builder configs & integrity gate forbid bundling server engine/DB', () => {
    const modernCfg = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'apps', 'desktop', 'electron-builder-lan-client.json'), 'utf8')
    );
    const win7Cfg = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'apps', 'desktop', 'electron-builder-lan-client-win7.json'), 'utf8')
    );

    for (const cfg of [modernCfg, win7Cfg]) {
      assert.ok(cfg.appId.includes('client'), 'Thin client must have separate appId from host server');
      assert.equal(cfg.executableName, 'LabryoClient');
      assert.equal(
        cfg.extraMetadata?.name,
        '@lab-manager/client',
        'Thin client must override package name via extraMetadata so userData & SingleInstanceLock never collide with host server'
      );
      assert.equal(cfg.extraMetadata?.productName, 'Labryo LIMS Client');
      assert.equal(cfg.nsis?.perMachine, true, 'Thin client installer must elevate (perMachine: true) so UDP 41234 firewall rules apply cleanly');
      const extras = Array.isArray(cfg.extraResources) ? cfg.extraResources : [];
      assert.equal(
        extras.some((r: any) => String(r?.from || '').includes('engine') || String(r?.to || '').includes('engine')),
        false,
        'Thin client config must NEVER bundle server engine/'
      );
      assert.equal(
        extras.some((r: any) => String(r?.to || '') === 'lan-client-mode.json'),
        true,
        'Thin client config must bundle lan-client-mode.json marker'
      );
    }

    // Verify integrity gate passes on clean unpacked structure and throws if engine/ sneaks in
    const tmpUnpacked = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-thin-verify-'));
    try {
      const resDir = path.join(tmpUnpacked, 'resources');
      const setupDir = path.join(resDir, 'app.asar.unpacked', 'services');
      fs.mkdirSync(setupDir, { recursive: true });
      fs.writeFileSync(
        path.join(resDir, 'lan-client-mode.json'),
        JSON.stringify({ thinClient: true, mode: 'LAN_CLIENT' }),
        'utf8'
      );
      fs.writeFileSync(path.join(setupDir, 'lanClientSetup.html'), '<html></html>', 'utf8');

      const ok = thinClientBuilder.verifyThinClientOutput(tmpUnpacked);
      assert.ok(ok.markerPath.endsWith('lan-client-mode.json'));

      // Inject forbidden engine directory -> gate must throw
      fs.mkdirSync(path.join(resDir, 'engine'), { recursive: true });
      assert.throws(() => thinClientBuilder.verifyThinClientOutput(tmpUnpacked), /محظور/);
    } finally {
      fs.rmSync(tmpUnpacked, { recursive: true, force: true });
    }
  });

  await runTest('7. Bundled lanClientSetup.html enforces CSP, Arabic RTL, and server discovery controls', () => {
    const htmlPath = lanClientSetup.resolveSetupHtmlPath();
    assert.ok(htmlPath && fs.existsSync(htmlPath));
    const html = fs.readFileSync(htmlPath, 'utf8');
    assert.ok(html.includes('dir="rtl"'));
    assert.ok(html.includes('Content-Security-Policy'));
    assert.ok(html.includes('window.electronDesktop.lanClient'));
    assert.ok(html.includes('btn-scan-fast'));
    assert.ok(html.includes('btn-scan-deep'));
    assert.ok(html.includes('btn-connect-manual'));
  });

  await runTest('8. Multi-router RFC1918 firewall rules, self-healing builder, and ESET/Kaspersky detector', () => {
    const rfcSubnets = '192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,localsubnet';
    assert.equal(windowsFirewall.RFC1918_REMOTE_IPS, rfcSubnets);

    for (const nshFile of ['installer.nsh', 'installer-legacy.nsh', 'installer-lan-client.nsh']) {
      const src = fs.readFileSync(path.join(ROOT, 'apps', 'desktop', nshFile), 'utf8');
      assert.ok(src.includes(rfcSubnets), `${nshFile} must include full RFC1918 multi-router subnets`);
    }

    // Verify Host installers purge Windows auto-generated Inbound Block rules & open TCP 5000 for RFC1918 analyzers
    for (const hostNsh of ['installer.nsh', 'installer-legacy.nsh']) {
      const src = fs.readFileSync(path.join(ROOT, 'apps', 'desktop', hostNsh), 'utf8');
      assert.ok(
        src.includes('delete rule name="Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية" dir=in'),
        `${hostNsh} must purge Windows-generated Block rule for Labryo executable`
      );
      assert.ok(
        src.includes('Labryo LIMS Multi-Router Analyzers (5000-RFC1918)') &&
          src.includes(`localport=5000 profile=private,public,domain remoteip=${rfcSubnets}`),
        `${hostNsh} must include RFC1918 TCP 5000 analyzer firewall rule`
      );
    }
    const modernNshSrc = fs.readFileSync(path.join(ROOT, 'apps', 'desktop', 'installer.nsh'), 'utf8');
    assert.ok(
      modernNshSrc.includes('Get-NetFirewallRule -Action Block') && modernNshSrc.includes('Remove-NetFirewallRule'),
      'installer.nsh must remove any Windows Defender Block rules matching Labryo'
    );

    const cmds = windowsFirewall.buildHostFirewallNetshArgsList({ activePort: 8085, exePath: '' });
    const joined = cmds.map((c: string[]) => c.join(' ')).join('\n');
    assert.ok(joined.includes('Labryo LIMS Multi-Router LAN (RFC1918)'));
    assert.ok(joined.includes('Labryo LIMS Multi-Router Analyzers (5000-RFC1918)'));
    assert.ok(joined.includes('delete rule name=Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية dir=in'));
    assert.ok(joined.includes('localport=5000'));
    assert.ok(joined.includes('8085'));
    assert.ok(joined.includes(rfcSubnets));

    // Verify Block-rule detector identifies enabled inbound Block rules and ignores Allow / Disabled rules
    assert.equal(
      windowsFirewall.hasActiveBlockRuleInNetshOutput(
        'Rule Name: Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية\nEnabled: Yes\nDirection: In\nProfiles: Public\nAction: Block\n'
      ),
      true
    );
    assert.equal(
      windowsFirewall.hasActiveBlockRuleInNetshOutput(
        'Rule Name: Labryo LIMS Host Program (RFC1918)\nEnabled: Yes\nDirection: In\nAction: Allow\n'
      ),
      false
    );
    assert.equal(
      windowsFirewall.hasActiveBlockRuleInNetshOutput(
        'Rule Name: Labryo LIMS\nEnabled: No\nDirection: In\nAction: Block\n'
      ),
      false
    );

    // Built-in Windows Defender must be ignored, while ESET & Kaspersky return actionable Arabic guidance
    const parsedFw = windowsFirewall.parseSecurityCenterFirewallOutput(
      JSON.stringify([
        { displayName: 'Windows Firewall' },
        { displayName: 'Microsoft Defender Firewall' },
        { displayName: 'ESET Firewall' },
        { displayName: 'Kaspersky Endpoint Security' },
      ])
    );
    assert.equal(parsedFw.length, 2);
    assert.equal(parsedFw[0].vendor, 'ESET');
    assert.ok(parsedFw[0].hintAr.includes('F5'));
    assert.equal(parsedFw[1].vendor, 'Kaspersky');
    assert.ok(parsedFw[1].hintAr.includes('Trusted'));
  });

  console.log(`\n📊 LAN Thin Client Tests: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
