'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const THIN_CLIENT_MARKER_FILENAME = 'lan-client-mode.json';
const DEFAULT_LAN_PORT = 8080;

const ARABIC_TO_LATIN_DIGITS = {
  '\u0660': '0',
  '\u0661': '1',
  '\u0662': '2',
  '\u0663': '3',
  '\u0664': '4',
  '\u0665': '5',
  '\u0666': '6',
  '\u0667': '7',
  '\u0668': '8',
  '\u0669': '9',
  '\u06f0': '0',
  '\u06f1': '1',
  '\u06f2': '2',
  '\u06f3': '3',
  '\u06f4': '4',
  '\u06f5': '5',
  '\u06f6': '6',
  '\u06f7': '7',
  '\u06f8': '8',
  '\u06f9': '9',
  '\u066b': '.',
  '\u060c': '.',
};

function toAsciiDigits(raw) {
  return String(raw || '').replace(/[\u0660-\u0669\u06f0-\u06f9\u066b\u060c]/g, (ch) => ARABIC_TO_LATIN_DIGITS[ch] || ch);
}

/**
 * Detects whether this desktop binary was built or invoked as a dedicated
 * Electron Thin Client (no bundled server/database, always LAN_CLIENT mode).
 */
function detectThinClientBuildMarker(options = {}) {
  const argv = Array.isArray(options.argv) ? options.argv : process.argv;
  const env = options.env && typeof options.env === 'object' ? options.env : process.env;
  const resourcesPath = typeof options.resourcesPath === 'string' ? options.resourcesPath : process.resourcesPath || '';
  const appDir = typeof options.appDir === 'string' ? options.appDir : path.resolve(__dirname, '..');

  const cliRequested = argv.some((arg) => arg === '--lan-client' || arg === '--thin-client');
  const envThinFlag =
    env.LABRYO_THIN_CLIENT === '1' ||
    String(env.LABRYO_THIN_CLIENT || '').toLowerCase() === 'true';

  const markerCandidates = [];
  if (typeof env.LABRYO_THIN_CLIENT_MARKER === 'string' && env.LABRYO_THIN_CLIENT_MARKER.trim()) {
    markerCandidates.push(env.LABRYO_THIN_CLIENT_MARKER.trim());
  }
  if (resourcesPath) {
    markerCandidates.push(path.join(resourcesPath, THIN_CLIENT_MARKER_FILENAME));
  }
  if (appDir) {
    markerCandidates.push(path.join(appDir, THIN_CLIENT_MARKER_FILENAME));
  }

  for (const candidate of markerCandidates) {
    try {
      if (!candidate || !fs.existsSync(candidate)) continue;
      const raw = fs.readFileSync(candidate, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && (parsed.thinClient === true || String(parsed.mode || '').toUpperCase() === 'LAN_CLIENT')) {
        return {
          isThinClientBuild: true,
          via: 'marker-file',
          markerPath: candidate,
          marker: parsed,
          defaultPort: Number(parsed.defaultPort) > 0 && Number(parsed.defaultPort) <= 65535
            ? Number(parsed.defaultPort)
            : DEFAULT_LAN_PORT,
          defaultServerUrl: typeof parsed.defaultServerUrl === 'string' ? parsed.defaultServerUrl.trim() : '',
        };
      }
    } catch {
      // Ignore malformed marker candidates
    }
  }

  if (cliRequested || envThinFlag) {
    return {
      isThinClientBuild: true,
      via: cliRequested ? 'cli-flag' : 'env-flag',
      markerPath: null,
      marker: null,
      defaultPort: DEFAULT_LAN_PORT,
      defaultServerUrl: '',
    };
  }

  return {
    isThinClientBuild: false,
    via: null,
    markerPath: null,
    marker: null,
    defaultPort: DEFAULT_LAN_PORT,
    defaultServerUrl: '',
  };
}

/**
 * Normalizes flexible operator input like:
 * - "192.168.1.100" -> "http://192.168.1.100:8080"
 * - "١٩٢.١٦٨.١.١٠٠:٨٠٨٥" -> "http://192.168.1.100:8085"
 * - "LAB-SERVER" -> "http://LAB-SERVER:8080"
 * - "http://192.168.1.100:8080/connect" -> "http://192.168.1.100:8080"
 * Rejects non-HTTP(S) protocols, credentials, and malformed hosts.
 */
function normalizeUserServerInput(rawInput, defaultPort = DEFAULT_LAN_PORT) {
  if (typeof rawInput !== 'string') return null;
  let cleaned = toAsciiDigits(rawInput).trim();
  if (!cleaned) return null;

  // Reject dangerous or invalid whitespace/control chars
  if (/[\r\n\t\s]/.test(cleaned)) {
    cleaned = cleaned.replace(/\s+/g, '');
  }
  if (!cleaned) return null;

  // Block explicit non-http(s) schemes immediately (e.g. file:, javascript:, data:, ftp:)
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(cleaned)) {
    if (!/^https?:\/\//i.test(cleaned)) {
      return null;
    }
  } else if (/^(javascript|data|file|vbscript|about|chrome|ws|wss):/i.test(cleaned)) {
    return null;
  } else {
    cleaned = `http://${cleaned}`;
  }

  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  const hostname = (parsed.hostname || '').trim();
  if (!hostname || hostname.length > 253) {
    return null;
  }
  if (hostname === '0.0.0.0' || hostname === '::') {
    return null;
  }
  // Reject invalid host characters
  if (!/^[a-zA-Z0-9._-]+$/.test(hostname) && !/^\[[0-9a-fA-F:]+\]$/.test(hostname)) {
    return null;
  }

  const hasExplicitPort = Boolean(parsed.port);
  const safeDefaultPort = Number.isInteger(Number(defaultPort)) && Number(defaultPort) >= 1 && Number(defaultPort) <= 65535
    ? Number(defaultPort)
    : DEFAULT_LAN_PORT;

  const port = hasExplicitPort
    ? Number(parsed.port)
    : parsed.protocol === 'https:'
      ? 443
      : safeDefaultPort;

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return null;
  }

  const isDefaultSchemePort =
    (parsed.protocol === 'http:' && port === 80) ||
    (parsed.protocol === 'https:' && port === 443);

  const origin = isDefaultSchemePort
    ? `${parsed.protocol}//${hostname}`
    : `${parsed.protocol}//${hostname}:${port}`;

  return {
    url: origin,
    origin,
    protocol: parsed.protocol,
    hostname,
    port,
  };
}

/**
 * Resolves the bundled setup HTML file path (supports packaged asarUnpack and dev).
 */
function resolveSetupHtmlPath(options = {}) {
  const candidates = [];
  const resourcesPath = typeof options.resourcesPath === 'string' ? options.resourcesPath : process.resourcesPath || '';
  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, 'app.asar.unpacked', 'services', 'lanClientSetup.html'));
    candidates.push(path.join(resourcesPath, 'services', 'lanClientSetup.html'));
  }
  candidates.push(path.join(__dirname, 'lanClientSetup.html'));
  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {}
  }
  return null;
}

function getSetupFileUrl(options = {}) {
  const htmlPath = resolveSetupHtmlPath(options);
  if (!htmlPath) return null;
  try {
    return pathToFileURL(htmlPath).href;
  } catch {
    return null;
  }
}

/**
 * Fail-closed sender verification for `lan-client:*` IPC handlers.
 * Allows calls ONLY when running in LAN Client mode AND originating from
 * either the bundled setup HTML file or the currently paired LAN server origin.
 */
function isAllowedLanClientSetupSender(options = {}) {
  const { isLanClientMode, senderUrl, setupFileUrl, lanServerOrigin } = options;
  if (!isLanClientMode) return false;
  if (typeof senderUrl !== 'string' || !senderUrl.trim()) return false;

  const cleanSender = senderUrl.trim();

  // 1. Exact bundled setup HTML file match (ignores query string / hash)
  if (setupFileUrl) {
    try {
      const parsedSender = new URL(cleanSender);
      const parsedSetup = new URL(setupFileUrl);
      if (
        parsedSender.protocol === 'file:' &&
        parsedSetup.protocol === 'file:' &&
        decodeURIComponent(parsedSender.pathname).toLowerCase() ===
          decodeURIComponent(parsedSetup.pathname).toLowerCase()
      ) {
        return true;
      }
    } catch {}
  }

  // 2. Paired LAN server origin match (e.g. /connect page "Change Server" button)
  if (lanServerOrigin) {
    try {
      const parsedSender = new URL(cleanSender);
      const parsedOrigin = new URL(lanServerOrigin);
      if (
        (parsedSender.protocol === 'http:' || parsedSender.protocol === 'https:') &&
        parsedSender.origin === parsedOrigin.origin
      ) {
        return true;
      }
    } catch {}
  }

  return false;
}

function isLikelyVirtualBridgeIp(ip) {
  const clean = String(ip || '').trim();
  // Hyper-V / WSL / Docker default NAT ranges (172.16.0.0/12) and APIPA (169.254.0.0/16)
  if (/^169\.254\./.test(clean)) return true;
  const m = clean.match(/^172\.(\d+)\./);
  if (m) {
    const second = Number(m[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function rankLanIpCandidate(ip) {
  const clean = String(ip || '').trim();
  if (!clean) return 0;
  if (/^192\.168\./.test(clean)) return 100;
  if (/^10\./.test(clean)) return 95;
  if (!isLikelyVirtualBridgeIp(clean) && /^\d+\.\d+\.\d+\.\d+$/.test(clean)) return 80;
  if (clean === '127.0.0.1') return 40;
  return 20; // WSL / Hyper-V / Docker virtual bridge
}

function buildServerCardFromProbe(probed, meta = {}) {
  const status = (probed && probed.status) || {};
  const labIdentity = status.labIdentity || {};
  const norm = normalizeUserServerInput(probed.url, probed.port || DEFAULT_LAN_PORT);
  const url = norm ? norm.url : probed.url;
  const origin = norm ? norm.origin : probed.origin || url;
  const probedHost = (norm && norm.hostname) || '';
  const hostname = String(status.hostname || meta.hostname || probedHost || '').trim();
  const ip = String(
    (/^\d+\.\d+\.\d+\.\d+$/.test(probedHost) ? probedHost : '') ||
    status.ip ||
    meta.ip ||
    probedHost ||
    ''
  ).trim();
  const port = Number(probed.port || status.port || (norm && norm.port) || DEFAULT_LAN_PORT);
  const serverId = String(status.serverId || meta.serverId || '').trim();
  const preferredLanUrl = typeof status.lanUrl === 'string' ? status.lanUrl.trim() : '';
  const labName = String(labIdentity.labName || '').trim() || hostname || ip || 'خادم مختبر Labryo';
  const doctorName = String(labIdentity.doctorName || '').trim();
  const version = String(status.appVersion || status.version || '').trim();

  return {
    url,
    origin,
    ip,
    port,
    hostname,
    serverId,
    preferredLanUrl,
    labName,
    doctorName,
    version,
    latencyMs: Number.isFinite(Number(meta.latencyMs)) ? Math.max(1, Math.round(Number(meta.latencyMs))) : null,
    source: meta.source || 'udp',
    isCurrent: Boolean(meta.currentOrigin && origin === meta.currentOrigin),
  };
}

/**
 * Discovers ALL reachable Labryo LIMS servers on the local LAN using:
 *   1) Saved serverUrl / hostname / labryo.local quick check
 *   2) UDP 41234 Broadcast Discovery (multi-server aware)
 *   3) Bounded /24 subnet sweep fallback (only when 0 servers found or explicitly requested)
 */
async function scanLanServers(deps = {}) {
  const {
    discoverViaUdpBroadcast,
    probeLabryoStatusUrl,
    checkTcpPort,
    getLocalLanNetworkInfo,
    currentConfig = {},
    includeSubnetSweep = false,
    defaultPort = DEFAULT_LAN_PORT,
  } = deps;

  if (typeof probeLabryoStatusUrl !== 'function') {
    throw new Error('scanLanServers requires probeLabryoStatusUrl dependency');
  }

  const port = Number(currentConfig?.port) || Number(defaultPort) || DEFAULT_LAN_PORT;
  const currentOrigin = currentConfig?.serverOrigin || null;
  const expectedServerId = String(currentConfig?.serverId || '').trim();
  const expectedHostname = String(currentConfig?.serverHostname || '').trim().toLowerCase();

  const discoveredMap = new Map();
  const registerHit = (card) => {
    if (!card || !card.origin) return;
    const key = card.serverId ? `id:${card.serverId}` : `origin:${card.origin.toLowerCase()}`;
    const existing = discoveredMap.get(key);
    if (!existing) {
      discoveredMap.set(key, card);
      return;
    }
    // Always prefer real router LAN IPs (192.168.x.x / 10.x.x.x / status.lanUrl) over virtual WSL/Hyper-V adapters (172.16-31.x.x) or hostnames
    const existingRank =
      (existing.preferredLanUrl && existing.origin === normalizeUserServerInput(existing.preferredLanUrl, port)?.origin ? 200 : 0) +
      rankLanIpCandidate(existing.ip);
    const candidateRank =
      (card.preferredLanUrl && card.origin === normalizeUserServerInput(card.preferredLanUrl, port)?.origin ? 200 : 0) +
      rankLanIpCandidate(card.ip);

    if (
      candidateRank > existingRank ||
      (candidateRank === existingRank &&
        card.latencyMs !== null &&
        (existing.latencyMs === null || card.latencyMs < existing.latencyMs))
    ) {
      discoveredMap.set(key, {
        ...existing,
        ...card,
        labName: card.labName || existing.labName,
        hostname: card.hostname || existing.hostname,
        serverId: card.serverId || existing.serverId,
      });
    }
  };

  const probeCandidate = async (candidateUrl, meta = {}, timeoutMs = 2000) => {
    const t0 = Date.now();
    try {
      const probed = await probeLabryoStatusUrl(candidateUrl, timeoutMs);
      if (!probed) return null;
      const card = buildServerCardFromProbe(probed, {
        ...meta,
        latencyMs: Date.now() - t0,
        currentOrigin,
      });
      registerHit(card);

      // If we hit a virtual adapter (e.g. WSL 172.18.x.x) or hostname, also probe the server's preferred physical LAN URL (e.g. 10.x / 192.168.x)
      const prefNorm = card.preferredLanUrl ? normalizeUserServerInput(card.preferredLanUrl, card.port) : null;
      if (prefNorm && prefNorm.origin !== card.origin && !meta._probingPreferred) {
        const tp0 = Date.now();
        const prefProbed = await probeLabryoStatusUrl(prefNorm.url, 900).catch(() => null);
        if (prefProbed) {
          const prefCard = buildServerCardFromProbe(prefProbed, {
            ...meta,
            ip: prefNorm.hostname,
            latencyMs: Date.now() - tp0,
            currentOrigin,
            _probingPreferred: true,
          });
          registerHit(prefCard);
          return prefCard;
        }
      }

      return card;
    } catch {
      return null;
    }
  };

  // Phase 1A (Ultra-Fast <600ms): Probe saved URL + UDP 41234 broadcast WITHOUT blocking on slow mDNS (.local) DNS timeouts
  const fastTasks = [];
  if (currentConfig?.serverUrl) {
    fastTasks.push(probeCandidate(currentConfig.serverUrl, { source: 'saved' }, 1500));
  }

  const udpPromise =
    typeof discoverViaUdpBroadcast === 'function'
      ? Promise.resolve(discoverViaUdpBroadcast(550)).catch(() => [])
      : Promise.resolve([]);

  fastTasks.push(
    udpPromise.then(async (udpReplies) => {
      if (!Array.isArray(udpReplies) || udpReplies.length === 0) return;
      const udpTasks = [];
      const seenUdpUrls = new Set();
      for (const srv of udpReplies) {
        const srvPort = Number(srv?.port) || port;
        const rawIps = [srv?.fromIp, ...(Array.isArray(srv?.ips) ? srv.ips : [])].filter(Boolean);
        // Sort physical LAN IPs ahead of WSL/Hyper-V virtual bridges
        rawIps.sort((a, b) => rankLanIpCandidate(b) - rankLanIpCandidate(a));
        for (const ip of rawIps) {
          const url = `http://${ip}:${srvPort}`;
          const lower = url.toLowerCase();
          if (seenUdpUrls.has(lower)) continue;
          seenUdpUrls.add(lower);
          udpTasks.push(
            probeCandidate(
              url,
              {
                source: 'udp',
                ip,
                hostname: srv?.hostname || '',
                serverId: srv?.serverId || '',
                serverFingerprint: srv?.fingerprint || '',
              },
              1800
            )
          );
        }
      }
      await Promise.all(udpTasks);
    })
  );

  await Promise.all(fastTasks);

  // Phase 1B: Only query NetBIOS / mDNS (.local) hostnames if UDP & saved URL found nothing (avoids 3s Windows DNS stall)
  if (discoveredMap.size === 0) {
    const hostnameCandidates = [];
    if (expectedHostname) {
      hostnameCandidates.push({ url: `http://${expectedHostname}:${port}`, source: 'hostname' });
      if (!expectedHostname.endsWith('.local')) {
        hostnameCandidates.push({ url: `http://${expectedHostname}.local:${port}`, source: 'mdns' });
      }
    }
    hostnameCandidates.push({ url: `http://labryo.local:${port}`, source: 'mdns' });
    await Promise.all(hostnameCandidates.map((item) => probeCandidate(item.url, { source: item.source }, 1200)));
  }

  // Phase 2: Bounded /24 subnet sweep (when nothing found yet or explicitly requested by operator)
  if (
    (discoveredMap.size === 0 || includeSubnetSweep) &&
    typeof checkTcpPort === 'function' &&
    typeof getLocalLanNetworkInfo === 'function'
  ) {
    const netInfo = getLocalLanNetworkInfo() || { prefixes: [], ips: [] };
    const ownSet = new Set(Array.isArray(netInfo.ips) ? netInfo.ips : []);
    const basePrefixes = Array.isArray(netInfo.prefixes) ? netInfo.prefixes.slice(0, 2) : [];
    const candidatePrefixes = [...basePrefixes];
    if (includeSubnetSweep) {
      for (const commonPrefix of ['192.168.1', '192.168.0', '192.168.100', '10.0.0']) {
        if (!candidatePrefixes.includes(commonPrefix)) {
          candidatePrefixes.push(commonPrefix);
        }
      }
    }
    const prefixes = candidatePrefixes.slice(0, includeSubnetSweep ? 4 : 2);
    const hosts = [];
    for (const prefix of prefixes) {
      for (let i = 1; i <= 254; i++) {
        const ip = `${prefix}.${i}`;
        if (!ownSet.has(ip)) hosts.push(ip);
      }
    }

    const batchSize = 48;
    for (let i = 0; i < hosts.length; i += batchSize) {
      const batch = hosts.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async (ip) => {
          try {
            const open = await checkTcpPort(port, ip, 260);
            if (!open) return;
            await probeCandidate(`http://${ip}:${port}`, { source: 'subnet', ip }, 750);
          } catch {}
        })
      );
      if (!includeSubnetSweep && discoveredMap.size > 0) {
        break;
      }
    }
  }

  const servers = Array.from(discoveredMap.values());
  servers.sort((a, b) => {
    const score = (item) => {
      let s = 0;
      if (expectedServerId && item.serverId && item.serverId === expectedServerId) s += 100;
      if (currentOrigin && item.origin === currentOrigin) s += 80;
      if (expectedHostname && item.hostname && item.hostname.toLowerCase() === expectedHostname) s += 60;
      if (item.source === 'udp') s += 20;
      if (item.source === 'saved') s += 15;
      return s;
    };
    const diff = score(b) - score(a);
    if (diff !== 0) return diff;
    return (a.latencyMs ?? 9999) - (b.latencyMs ?? 9999);
  });

  return servers;
}

/**
 * Decides whether the thin client should auto-connect immediately or present the
 * interactive server picker UI.
 */
function pickAutoConnectServer(servers, currentConfig = {}) {
  if (!Array.isArray(servers) || servers.length === 0) return null;

  const expectedServerId = String(currentConfig?.serverId || '').trim();
  const expectedHostname = String(currentConfig?.serverHostname || '').trim().toLowerCase();
  const currentOrigin = currentConfig?.serverOrigin || '';

  if (expectedServerId) {
    const byId = servers.find((s) => s.serverId && s.serverId === expectedServerId);
    if (byId) return byId;
  }
  if (currentOrigin) {
    const byOrigin = servers.find((s) => s.origin === currentOrigin);
    if (byOrigin) return byOrigin;
  }
  if (expectedHostname) {
    const byHost = servers.find((s) => s.hostname && s.hostname.toLowerCase() === expectedHostname);
    if (byHost) return byHost;
  }

  // Zero-click first-run magic: if there is exactly ONE Labryo server on the LAN, connect directly
  if (servers.length === 1) {
    return servers[0];
  }

  // Multiple servers on LAN and no prior match -> let operator pick explicitly
  return null;
}

module.exports = {
  THIN_CLIENT_MARKER_FILENAME,
  DEFAULT_LAN_PORT,
  toAsciiDigits,
  detectThinClientBuildMarker,
  normalizeUserServerInput,
  resolveSetupHtmlPath,
  getSetupFileUrl,
  isAllowedLanClientSetupSender,
  isLikelyVirtualBridgeIp,
  rankLanIpCandidate,
  buildServerCardFromProbe,
  scanLanServers,
  pickAutoConnectServer,
};
