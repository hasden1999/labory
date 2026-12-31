class StartupTracer {
  constructor() {
    this.startNs = process.hrtime.bigint();
    this.checkpoints = [];
  }

  mark(label) {
    const nowNs = process.hrtime.bigint();
    const elapsedMs = Number(nowNs - this.startNs) / 1e6;
    const formatted = `+${elapsedMs.toFixed(1)}ms`;
    this.checkpoints.push({ label, elapsedMs: parseFloat(elapsedMs.toFixed(1)) });
    console.log(`⏱️ [STARTUP] ${formatted.padStart(9)} -> ${label}`);
  }

  summary() {
    console.log('\n================ STARTUP PERFORMANCE AUDIT ================');
    console.table(this.checkpoints);
    console.log('===========================================================\n');
  }
}

const tracer = new StartupTracer();
tracer.mark('Process Entry (T0)');

// Ensure Node 18+ platform check is always bypassed on Windows 7 / 8 / 8.1
process.env.NODE_SKIP_PLATFORM_CHECK = '1';

const { app, BrowserWindow, ipcMain, shell, dialog, Tray, Menu, nativeImage, Notification, powerMonitor, screen, session, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn, execSync, execFileSync } = require('child_process');
const http = require('http');
const https = require('https');
const net = require('net');
const os = require('os');
const dgram = require('dgram');
const { getSafeHostname } = require('./services/win7NodeCompat');
const { writeFileAtomicDurable } = require('./services/desktopFsGuard');
const { RotatingFileStream } = require('./services/rotatingLogStream');
const windowsAutostart = require('./services/windowsAutostartService');
const lanClientSetupService = require('./services/lanClientSetupService');
const windowsFirewall = require('./services/windowsFirewallService');
const windowsAclHelper = require('./services/windowsAclHelper');
const udpBeaconAuth = require('./services/udpBeaconAuth');

// Early Thin Client isolation BEFORE touching userData or requestSingleInstanceLock():
// Host server canonical userData (%APPDATA%\@lab-manager\desktop) is NEVER altered.
// Only dedicated Thin Client launches (--lan-client / lan-client-mode.json) ensure an isolated userData directory.
const earlyThinClientMarker = lanClientSetupService.detectThinClientBuildMarker({
  resourcesPath: process.resourcesPath,
  appDir: __dirname,
  argv: process.argv,
  env: process.env,
});
if (earlyThinClientMarker.isThinClientBuild) {
  try {
    const currentUd = app.getPath('userData');
    if (currentUd && /@lab-manager[\\/]+desktop$/i.test(currentUd)) {
      app.setPath('userData', path.join(app.getPath('appData'), 'Labryo LIMS Client'));
    }
  } catch {}
}

// Hardware Acceleration & Safe Rendering Mode for Windows 7 / 8 / 8.1 & 32-bit GPUs
const isLegacyWindows =
  process.platform === 'win32' &&
  (os.release().startsWith('6.1') || os.release().startsWith('6.2') || os.release().startsWith('6.3'));
const is32BitArch = process.arch === 'ia32';
const isHiddenBoot = process.argv.includes('--hidden');
const GPU_SAFE_FLAG_SCHEMA_VERSION = 2;
let hasPersistedGpuSafeFlag = false;
let gpuCrashCountInSession = 0;
let clearedStaleGpuSafeFlagInfo = null;
try {
  const gpuFlagPath = path.join(app.getPath('userData'), 'gpu-safe-mode.flag');
  if (fs.existsSync(gpuFlagPath)) {
    let flagMatchesCurrentRuntime = false;
    try {
      const rawFlag = fs.readFileSync(gpuFlagPath, 'utf8');
      const parsedFlag = JSON.parse(rawFlag);
      const currentAppVer = typeof app.getVersion === 'function' ? String(app.getVersion() || '') : '';
      const currentElectronVer = String(process.versions.electron || '');
      if (
        parsedFlag &&
        parsedFlag.flagSchema === GPU_SAFE_FLAG_SCHEMA_VERSION &&
        parsedFlag.appVersion === currentAppVer &&
        parsedFlag.electronVersion === currentElectronVer
      ) {
        flagMatchesCurrentRuntime = true;
      }
    } catch {}

    if (flagMatchesCurrentRuntime) {
      hasPersistedGpuSafeFlag = true;
    } else {
      // Automatically clear stale gpu-safe-mode.flag inherited from older app/Electron versions
      // (e.g. legacy 0xC0000005 crashes caused by removed --ignore-gpu-blocklist) so hardware
      // acceleration is restored seamlessly on upgrade. Real GPU driver crashes will re-create it.
      try {
        fs.unlinkSync(gpuFlagPath);
        clearedStaleGpuSafeFlagInfo = `Cleared stale gpu-safe-mode.flag on runtime v${app.getVersion()} (Electron ${process.versions.electron || 'unknown'}) to restore GPU acceleration.`;
      } catch {}
    }
  }
} catch {}
const isSafeMode =
  process.argv.includes('--safe-mode') ||
  process.env.LABRYO_SAFE_MODE === '1' ||
  hasPersistedGpuSafeFlag ||
  isLegacyWindows ||
  is32BitArch;

if (isSafeMode) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('disable-gpu-compositing');
  app.commandLine.appendSwitch('no-sandbox');
  // NOTE: Never append 'disable-software-rasterizer'. When GPU is disabled, Chromium requires SwiftShader for CPU rasterization.
}
// Respect Chromium's GPU blocklist on Electron 45+ (both Host and Thin Client) so blocklisted
// Windows GPU drivers seamlessly fall back instead of triggering 0xC0000005 GPU process crashes.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

// Enforce single application instance
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let splashWindow = null;
let backendProcess = null;
let tray = null;
let isQuitting = false;
let isShuttingDown = false;
let isPreWarmed = false;
let isStartingUp = false;
let activeServerStartPromise = null;
let recoveryInterval = null;
let WEB_PORT = 8080;
const FALLBACK_PORTS = [8080, 8085, 8088, 8090, 8180, 3080, 3880];

let desktopRuntimeConfig = null;
let isLanClientMode = false;
let isThinClientBuild = false;
let lanServerUrl = null;
let lanServerOrigin = null;
let lanSetupInitialServers = [];
let lanSetupLastError = '';
let isLanSetupManualMode = false;
const LAN_DISCOVERY_PORT = 41234;
let lanDiscoveryServer = null;
let lastDiscoveryRunAt = 0;
let lanHostId = null;
let shutdownPromise = null;
let backendShutdownCompleted = false;
let isUpdateInstallQuit = false;
let isRestoreInProgress = false;
let lastUserDataGuardResult = null;
let hasShown32BitNotice = false;
let _recoveryService = null;
let _diagnosticsService = null;
let activeEngineLogStream = null;
let lanDiscoveryRetryTimer = null;
let lanDiscoveryRetryAttempt = 0;
let hasShownTrayMinimizeToast = false;
let trayMenuUpdater = null;
let renderCrashTimestamps = [];
let watchdogRestartTimestamps = [];
let watchdogHalted = false;
let activeTrustedProxyHmacKey = '';
const spawnedBackendPids = new Set();
let activeBackendInternalPort = null;
let lastBackendSpawnedAt = 0;
const BACKEND_STARTUP_GRACE_MS = 28000;
const WATCHDOG_BACKOFF_SCHEDULE_MS = [10000, 20000, 35000, 60000];
const WATCHDOG_MAX_RESTARTS_PER_WINDOW = 5;
const WATCHDOG_WINDOW_MS = 10 * 60 * 1000;
const MAX_RENDER_CRASHES_IN_WINDOW = 3;
const RENDER_CRASH_WINDOW_MS = 5 * 60 * 1000;
const MAIN_WINDOW_BG_LIGHT = '#f8fafc';
const MAIN_WINDOW_BG_DARK = '#0b1120';
const REVEAL_SAFETY_FALLBACK_MS = 8000;
let pendingMainWindowUiReadyCallback = null;

function resolveMainWindowBackgroundColor(userDataDir = null) {
  try {
    const dir = userDataDir || app.getPath('userData');
    if (dir) {
      const themePath = path.join(dir, 'ui-theme.json');
      if (fs.existsSync(themePath)) {
        const parsed = JSON.parse(fs.readFileSync(themePath, 'utf8'));
        if (parsed && parsed.theme === 'dark') {
          return MAIN_WINDOW_BG_DARK;
        }
      }
    }
  } catch {}
  // Default to Clean Clinical Light theme so window paint never flashes dark/black on boot
  return MAIN_WINDOW_BG_LIGHT;
}

function saveMainWindowThemePreference(theme, userDataDir = null) {
  const normalized = theme === 'dark' ? 'dark' : theme === 'light' ? 'light' : null;
  if (!normalized) return false;
  const bg = normalized === 'dark' ? MAIN_WINDOW_BG_DARK : MAIN_WINDOW_BG_LIGHT;
  try {
    if (mainWindow && !mainWindow.isDestroyed() && typeof mainWindow.setBackgroundColor === 'function') {
      mainWindow.setBackgroundColor(bg);
    }
  } catch {}
  try {
    const dir = userDataDir || app.getPath('userData');
    if (!dir) return false;
    const themePath = path.join(dir, 'ui-theme.json');
    const tmpPath = `${themePath}.tmp.${process.pid}`;
    const serialized = JSON.stringify({ theme: normalized, updatedAt: new Date().toISOString() });
    void fs.promises
      .mkdir(dir, { recursive: true })
      .then(() => fs.promises.writeFile(tmpPath, serialized, 'utf8'))
      .then(() => fs.promises.rename(tmpPath, themePath))
      .catch(() => {
        fs.promises.unlink(tmpPath).catch(() => {});
      });
    return true;
  } catch {
    return false;
  }
}

function supportsNodeCompileCache(nodeVersion = process.versions && process.versions.node) {
  const major = Number(String(nodeVersion || '0').split('.')[0]) || 0;
  return major >= 22;
}

/**
 * Coordinates seamless Splash -> MainWindow handoff without flashing an unpainted black canvas.
 * Waits for the renderer's `window:ui-ready` signal (sent after React mount + 2x rAF) alongside
 * Electron `ready-to-show`, with safe `did-finish-load`, `did-fail-load`, and hard timeout fallbacks.
 */
function createCoordinatedWindowRevealer({
  win,
  onReveal,
  safetyTimeoutMs = REVEAL_SAFETY_FALLBACK_MS,
  finishLoadGraceMs = 450,
  readyToShowGraceMs = 150,
} = {}) {
  let revealed = false;
  let readyToShowFired = false;
  let uiReadyFired = false;
  let safetyTimer = null;
  let finishLoadTimer = null;
  let readyToShowGraceTimer = null;

  const cleanup = () => {
    if (safetyTimer) {
      clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    if (finishLoadTimer) {
      clearTimeout(finishLoadTimer);
      finishLoadTimer = null;
    }
    if (readyToShowGraceTimer) {
      clearTimeout(readyToShowGraceTimer);
      readyToShowGraceTimer = null;
    }
    if (pendingMainWindowUiReadyCallback === handleUiReady) {
      pendingMainWindowUiReadyCallback = null;
    }
  };

  const revealNow = (triggerReason) => {
    if (revealed) return;
    revealed = true;
    cleanup();
    try {
      if (typeof onReveal === 'function') {
        onReveal(triggerReason);
      }
    } catch {}
  };

  const handleUiReady = () => {
    if (revealed || uiReadyFired) return;
    uiReadyFired = true;
    if (finishLoadTimer) {
      clearTimeout(finishLoadTimer);
      finishLoadTimer = null;
    }
    if (readyToShowFired) {
      revealNow('ui-ready+ready-to-show');
      return;
    }
    readyToShowGraceTimer = setTimeout(() => {
      revealNow('ui-ready');
    }, readyToShowGraceMs);
    if (typeof readyToShowGraceTimer.unref === 'function') readyToShowGraceTimer.unref();
  };

  pendingMainWindowUiReadyCallback = handleUiReady;

  if (win && typeof win.once === 'function') {
    win.once('ready-to-show', () => {
      readyToShowFired = true;
      if (uiReadyFired) {
        revealNow('ready-to-show+ui-ready');
      }
    });
  }

  if (win && win.webContents && typeof win.webContents.once === 'function') {
    win.webContents.once('dom-ready', () => {
      tracer.mark('DOM Content Ready (T4.5)');
    });
    win.webContents.once('did-finish-load', () => {
      if (revealed) return;
      if (uiReadyFired) {
        revealNow('did-finish-load+ui-ready');
        return;
      }
      // Grace period for React hydration + 2x rAF on app pages, while ensuring non-React fallback pages reveal promptly
      finishLoadTimer = setTimeout(() => {
        revealNow('did-finish-load-fallback');
      }, finishLoadGraceMs);
      if (typeof finishLoadTimer.unref === 'function') finishLoadTimer.unref();
    });
    win.webContents.once('did-fail-load', (_event, errorCode) => {
      // Ignore ERR_ABORTED (-3) caused by intentional redirects/reloads
      if (errorCode === -3) return;
      revealNow('did-fail-load');
    });
  }

  safetyTimer = setTimeout(() => {
    revealNow('safety-timeout');
  }, safetyTimeoutMs);
  if (typeof safetyTimer.unref === 'function') safetyTimer.unref();

  return {
    triggerUiReady: handleUiReady,
    revealNow,
    cleanup,
    isRevealed: () => revealed,
  };
}

function closeActiveEngineLogStream() {
  if (activeEngineLogStream) {
    try {
      activeEngineLogStream.end();
    } catch {}
    activeEngineLogStream = null;
  }
}

function getRecoveryService() {
  if (!_recoveryService) {
    _recoveryService = require('./services/recoveryService');
  }
  return _recoveryService;
}

function getDiagnosticsService() {
  if (!_diagnosticsService) {
    _diagnosticsService = require('./services/diagnosticsService');
  }
  return _diagnosticsService;
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeLanServerUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const cleanPath = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.replace(/\/+$/, '') : '';
    return {
      url: `${parsed.origin}${cleanPath}`,
      origin: parsed.origin,
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      port: Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80),
    };
  } catch {
    return null;
  }
}

function resolveDesktopRuntimeConfig() {
  let userDataDir = '';
  try {
    userDataDir = app.getPath('userData');
  } catch {}

  const candidates = [
    process.env.LABRYO_LAN_CLIENT_CONFIG || null,
    userDataDir ? path.join(userDataDir, 'lan-client.json') : null,
    userDataDir ? path.join(userDataDir, 'data', 'lan-client.json') : null,
  ].filter(Boolean);

  let fileConfig = null;
  let configPath = candidates[0] || '';
  let configError = null;

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        configPath = candidate;
        const raw = fs.readFileSync(candidate, 'utf-8');
        fileConfig = JSON.parse(raw);
        break;
      }
    } catch (err) {
      configPath = candidate;
      configError = `تعذر قراءة ملف إعداد الشبكة (${path.basename(candidate)}): ${err?.message || err}`;
      console.warn('[Desktop] Failed parsing lan-client.json:', err?.message || err);
      break;
    }
  }

  const thinMarker = lanClientSetupService.detectThinClientBuildMarker({
    resourcesPath: process.resourcesPath,
    appDir: __dirname,
    argv: process.argv,
    env: process.env,
  });

  const envLanMode =
    process.env.LAB_LAN_CLIENT_MODE === '1' ||
    String(process.env.LAB_LAN_CLIENT_MODE || '').toLowerCase() === 'true';
  const fileMode = fileConfig && typeof fileConfig.mode === 'string' ? fileConfig.mode.trim().toUpperCase() : '';
  const fileLanMode = fileMode === 'LAN_CLIENT';

  // LAN Client Mode can be enabled automatically by a Thin Client build marker (lan-client-mode.json / --lan-client)
  // or explicitly via userData/lan-client.json or LAB_LAN_CLIENT_MODE=1.
  const wantsLanClient = fileLanMode || envLanMode || thinMarker.isThinClientBuild;
  const rawServerUrl =
    process.env.LAB_SERVER_URL ||
    process.env.LABRYO_SERVER_URL ||
    process.env.LAB_LAN_SERVER_URL ||
    (fileConfig && typeof fileConfig.serverUrl === 'string' ? fileConfig.serverUrl : '') ||
    thinMarker.defaultServerUrl ||
    '';

  const normalized = normalizeLanServerUrl(rawServerUrl);
  const serverHostname =
    fileConfig && typeof fileConfig.serverHostname === 'string'
      ? fileConfig.serverHostname.trim()
      : '';
  const serverId =
    fileConfig && typeof fileConfig.serverId === 'string'
      ? fileConfig.serverId.trim()
      : '';
  const preferredPort =
    (normalized && normalized.port) ||
    (fileConfig && Number(fileConfig.port)) ||
    thinMarker.defaultPort ||
    8080;

  const needsInitialSetup = Boolean(wantsLanClient && !normalized && !serverHostname && !serverId);
  if (wantsLanClient && needsInitialSetup && !thinMarker.isThinClientBuild && !configError) {
    configError =
      'تم تفعيل وضع عميل الشبكة (LAN_CLIENT) بدون تحديد عنوان خادم صالح (serverUrl) في lan-client.json أو LAB_SERVER_URL.';
  }

  const resolvedMode = wantsLanClient
    ? 'LAN_CLIENT'
    : is32BitArch
      ? 'LOCAL_32BIT'
      : 'LOCAL_64BIT';

  return {
    mode: resolvedMode,
    isLanClient: wantsLanClient,
    isThinClientBuild: Boolean(thinMarker.isThinClientBuild),
    thinClientMarkerPath: thinMarker.markerPath,
    needsInitialSetup,
    is32BitLocal: resolvedMode === 'LOCAL_32BIT',
    serverUrl: normalized ? normalized.url : null,
    serverOrigin: normalized ? normalized.origin : null,
    serverInfo: normalized,
    serverHostname,
    serverId,
    port: preferredPort,
    configPath: configPath || (userDataDir ? path.join(userDataDir, 'lan-client.json') : ''),
    configError,
  };
}

function appendDesktopLog(line) {
  try {
    const logDir = path.join(app.getPath('userData'), 'logs');
    if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(path.join(logDir, 'engine.log'), `[${new Date().toISOString()}] ${line}\n`, 'utf-8');
  } catch {}
}

// Guard main process against transient unhandled rejections or uncaught exceptions
process.on('unhandledRejection', (reason) => {
  try {
    const msg = reason instanceof Error ? reason.stack || reason.message : String(reason);
    console.error('[Desktop] Unhandled Promise Rejection:', msg);
    appendDesktopLog(`[Desktop] ERROR unhandledRejection: ${msg}`);
  } catch {}
});

process.on('uncaughtException', (err) => {
  try {
    const msg = err instanceof Error ? err.stack || err.message : String(err);
    console.error('[Desktop] Uncaught Exception:', msg);
    appendDesktopLog(`[Desktop] ERROR uncaughtException: ${msg}`);
  } catch {}
});

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

function parseAllowedExternalUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) return null;
  try {
    const parsed = new URL(trimmed);
    if (!ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol)) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Determines whether `mainWindow` is allowed to navigate directly to `rawUrl`.
 * Keeps the desktop window strictly locked to the local Labryo server origin
 * (or the paired LAN server / bundled LAN setup page in Thin Client mode),
 * preventing external links (e.g. GitHub 404 pages) from hijacking the app window.
 */
function isAllowedMainWindowUrl(rawUrl, opts = {}) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed === 'about:blank') return true;
  if (/^data:text\/html/i.test(trimmed)) return true;

  if (/^blob:/i.test(trimmed)) {
    return isAllowedMainWindowUrl(trimmed.slice(5), opts);
  }

  const lanMode = typeof opts.isLanClientMode === 'boolean' ? opts.isLanClientMode : isLanClientMode;
  const activeLanOrigin = opts.lanServerOrigin !== undefined ? opts.lanServerOrigin : lanServerOrigin;
  const activePort = Number(opts.webPort || WEB_PORT) || 8080;
  const setupFileUrl =
    opts.setupFileUrl !== undefined ? opts.setupFileUrl : lanMode ? getLanClientSetupFileUrl() : null;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (lanMode) {
    if (parsed.protocol === 'file:' && setupFileUrl) {
      try {
        const parsedSetup = new URL(setupFileUrl);
        if (
          parsedSetup.protocol === 'file:' &&
          decodeURIComponent(parsed.pathname).toLowerCase() ===
            decodeURIComponent(parsedSetup.pathname).toLowerCase()
        ) {
          return true;
        }
      } catch {}
    }
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && activeLanOrigin) {
      return isExactUrlOriginMatch(parsed.href, activeLanOrigin);
    }
    return false;
  }

  if (parsed.protocol !== 'http:') {
    return false;
  }
  const isLoopbackHost = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  if (!isLoopbackHost) {
    return false;
  }
  const urlPort = parsed.port ? Number(parsed.port) : 80;
  return urlPort === activePort;
}

// Canonical userData stability guard:
// Packaged upgrades MUST preserve the exact Electron `userData` directory path
// (`%APPDATA%\@lab-manager\desktop`) so `data/lab.db`, `config_lock_snapshot.json`,
// `display-zoom.json`, and `secrets/device_seal.key` are NEVER orphaned across releases.
// Never alter `app.setPath('userData', ...)` or rename `productName`/`name` without an explicit migration.
const CANONICAL_SIBLING_CANDIDATES = [
  '@lab-manager/desktop',
  'Labryo LIMS',
  'Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية',
  'labryo-lims',
  'labryo-desktop',
  'Labryo',
];

function detectExistingLiveDataArtifacts(dataDir, isIa32 = is32BitArch) {
  const detected = [];
  if (!dataDir || !fs.existsSync(dataDir)) return detected;
  const markerFiles = isIa32
    ? ['config_lock_snapshot.json', 'lab.db', 'secrets/device_seal.key']
    : ['config_lock_snapshot.json', 'lab.db-wal', 'lab_store.json', 'secrets/device_seal.key'];
  for (const rel of markerFiles) {
    const full = path.join(dataDir, rel);
    try {
      if (fs.existsSync(full) && fs.statSync(full).size > 0) {
        detected.push(rel);
      }
    } catch {}
  }
  try {
    const backupsDir = path.join(dataDir, 'backups');
    if (fs.existsSync(backupsDir)) {
      const items = fs.readdirSync(backupsDir).filter((f) => {
        const lower = f.toLowerCase();
        return lower.startsWith('pre_update_') || lower.endsWith('.labbak') || lower.endsWith('.json');
      });
      if (items.length > 0) {
        detected.push(`backups(${items.length})`);
      }
    }
  } catch {}
  return detected;
}

function verifyCanonicalUserDataGuard(options = {}) {
  try {
    const packaged = options.isPackaged !== undefined ? Boolean(options.isPackaged) : Boolean(app.isPackaged);
    if (!packaged) return null;
    const isIa32 = options.isIa32 !== undefined ? Boolean(options.isIa32) : is32BitArch;
    const canonicalUserData = options.canonicalUserData || app.getPath('userData');
    const canonicalDataDir = path.join(canonicalUserData, 'data');
    const primaryDbName = isIa32 ? 'lab_store.json' : 'lab.db';
    const canonicalDb = path.join(canonicalDataDir, primaryDbName);
    if (fs.existsSync(canonicalDb)) {
      return { canonicalUserData, canonicalDataDir, status: 'ok' };
    }

    // Non-destructive safety check: always resolve sibling folders relative to %APPDATA% (`app.getPath('appData')`),
    // NOT path.dirname(canonicalUserData) (which evaluates to %APPDATA%\@lab-manager for scoped package names!).
    let appDataParent = options.appDataDir || '';
    if (!appDataParent) {
      try {
        appDataParent = app.getPath('appData');
      } catch {
        appDataParent = path.dirname(canonicalUserData);
      }
    }
    const normalizedCanonical = path.resolve(canonicalUserData).toLowerCase();

    for (const candidateRel of CANONICAL_SIBLING_CANDIDATES) {
      const candidateDir = path.resolve(appDataParent, candidateRel);
      if (candidateDir.toLowerCase() === normalizedCanonical) continue;
      const candidateDb = path.join(candidateDir, 'data', primaryDbName);
      if (fs.existsSync(candidateDb)) {
        const msg =
          `[Desktop Guard] Canonical userData (${canonicalUserData}) has no ${primaryDbName} yet, ` +
          `while sibling folder (${candidateDir}) contains an existing ${primaryDbName}. Halting automatic seeding to protect lab data.`;
        console.warn(msg);
        appendDesktopLog(msg);
        return {
          canonicalUserData,
          canonicalDataDir,
          siblingWithDb: candidateDir,
          siblingDbPath: candidateDb,
          status: 'sibling_detected',
        };
      }
    }

    // Secondary protection: if primary DB is missing while live artifacts (config lock, backups, WAL, device key)
    // already exist in canonicalDataDir, NEVER silently seed a blank DB over them!
    const detectedArtifacts = detectExistingLiveDataArtifacts(canonicalDataDir, isIa32);
    if (detectedArtifacts.length > 0) {
      const msg =
        `[Desktop Guard] Canonical userData (${canonicalUserData}) is missing ${primaryDbName}, ` +
        `yet live artifacts were detected (${detectedArtifacts.join(', ')}). Halting automatic seeding to prevent blank-DB boot.`;
      console.warn(msg);
      appendDesktopLog(msg);
      return {
        canonicalUserData,
        canonicalDataDir,
        detectedArtifacts,
        status: 'missing_db_with_live_artifacts',
      };
    }

    return { canonicalUserData, canonicalDataDir, status: 'fresh' };
  } catch {
    return null;
  }
}

function resolveVerificationRuntime(options = {}) {
  const execPath = options.execPath || process.execPath;
  const resourcesPath = options.resourcesPath !== undefined ? options.resourcesPath : process.resourcesPath;
  const projectRoot = options.projectRoot || findProjectRoot();
  const useRunAsNode =
    options.useElectronRunAsNode !== undefined
      ? Boolean(options.useElectronRunAsNode)
      : shouldUseElectronRunAsNode();
  const existsSyncFn = options.existsSync || fs.existsSync;

  let runtimeExe = execPath;
  let useElectronRunAsNode = false;

  if (useRunAsNode) {
    runtimeExe = execPath;
    useElectronRunAsNode = true;
  } else {
    // Batch 4 (AUD-69): Win7 x64 bundles node.exe at resources/engine/node.exe; keep legacy fallback second.
    const primaryBundledNode = path.join(resourcesPath || projectRoot, 'engine', 'node.exe');
    const legacyBundledNode = path.join(resourcesPath || projectRoot, 'engine', 'node', 'node.exe');
    if (existsSyncFn(primaryBundledNode)) {
      runtimeExe = primaryBundledNode;
      useElectronRunAsNode = false;
    } else if (existsSyncFn(legacyBundledNode)) {
      runtimeExe = legacyBundledNode;
      useElectronRunAsNode = false;
    } else {
      runtimeExe = execPath;
      useElectronRunAsNode = Boolean(execPath && !/node(\.exe)?$/i.test(path.basename(execPath)));
    }
  }

  const recovery = options.recoveryService || getRecoveryService();
  const prismaClientPath =
    options.prismaClientPath !== undefined
      ? options.prismaClientPath
      : recovery.resolvePrismaClientPath({
          resourcesPath,
          rootDir: projectRoot,
        });

  return {
    runtimeExe,
    useElectronRunAsNode,
    prismaClientPath,
  };
}

function isExactUrlOriginMatch(senderUrl, targetOrigin) {
  if (
    typeof senderUrl !== 'string' ||
    !senderUrl.trim() ||
    typeof targetOrigin !== 'string' ||
    !targetOrigin.trim()
  ) {
    return false;
  }
  try {
    return new URL(senderUrl).origin === new URL(targetOrigin).origin;
  } catch {
    return false;
  }
}

async function handleUserDataGuardAnomaly(guardResult, deps = {}) {
  if (!guardResult || (guardResult.status !== 'sibling_detected' && guardResult.status !== 'missing_db_with_live_artifacts')) {
    return { proceed: true, action: 'none' };
  }

  const showMessageBoxSync = deps.showMessageBoxSync || ((opts) => dialog.showMessageBoxSync(opts));
  const openPathFn = deps.openPath || ((p) => shell.openPath(p));
  const recovery = deps.recoveryService || getRecoveryService();
  const isIa32 = deps.isIa32 !== undefined ? Boolean(deps.isIa32) : is32BitArch;
  const canonicalDataDir = guardResult.canonicalDataDir || path.join(guardResult.canonicalUserData, 'data');

  if (guardResult.status === 'sibling_detected') {
    const choice = showMessageBoxSync({
      type: 'warning',
      title: 'تنبيه حماية بيانات المختبر — تم اكتشاف قاعدة بيانات سابقة',
      message: 'توقف التشغيل التلقائي لحماية بياناتك ومنع فتح قاعدة بيانات فارغة.',
      detail:
        `مجلد البيانات الحالي لا يحتوي على قاعدة بيانات بعد:\n${canonicalDataDir}\n\n` +
        `بينما تم العثور على قاعدة بيانات قائمة في مجلد مجاور:\n${guardResult.siblingWithDb}\n\n` +
        'اختر الإجراء الآمن المناسب:',
      buttons: [
        'خروج آمن (موصى به — بدون إنشاء قاعدة فارغة)',
        'نسخ قاعدة البيانات المكتشفة بعد فحص سلامتها',
        'فتح مجلدات البيانات للفحص اليدوي',
      ],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });

    if (choice === 1) {
      try {
        fs.mkdirSync(canonicalDataDir, { recursive: true });
        if (isIa32) {
          const parsed = JSON.parse(fs.readFileSync(guardResult.siblingDbPath, 'utf8'));
          if (!parsed || !Array.isArray(parsed.patients) || !Array.isArray(parsed.samples)) {
            throw new Error('ملف lab_store.json في المجلد المجاور غير مكتمل.');
          }
          recovery.copyFileAtomicFsync(guardResult.siblingDbPath, path.join(canonicalDataDir, 'lab_store.json'));
        } else {
          const resolvedRuntime = resolveVerificationRuntime({
            execPath: deps.runtimeExe,
            useElectronRunAsNode: deps.useElectronRunAsNode,
            prismaClientPath: deps.prismaClientPath,
            recoveryService: recovery,
          });
          const verifyRes = await recovery.verifySiblingDbOnTemp({
            siblingDbPath: guardResult.siblingDbPath,
            runtimeExe: deps.runtimeExe || resolvedRuntime.runtimeExe,
            useElectronRunAsNode:
              deps.useElectronRunAsNode !== undefined
                ? deps.useElectronRunAsNode
                : resolvedRuntime.useElectronRunAsNode,
            prismaClientPath:
              deps.prismaClientPath !== undefined ? deps.prismaClientPath : resolvedRuntime.prismaClientPath,
            verifySqliteFn: deps.verifySqliteFn,
          });
          if (!verifyRes.ok) {
            throw new Error(verifyRes.error || 'فشل فحص سلامة قاعدة البيانات المكتشفة.');
          }
          try {
            recovery.copyFileAtomicFsync(verifyRes.tempDbPath, path.join(canonicalDataDir, 'lab.db'));
          } finally {
            try {
              fs.rmSync(verifyRes.tempDir, { recursive: true, force: true });
            } catch {}
          }
        }
        const siblingConfigLock = path.join(guardResult.siblingWithDb, 'data', 'config_lock_snapshot.json');
        if (fs.existsSync(siblingConfigLock) && !fs.existsSync(path.join(canonicalDataDir, 'config_lock_snapshot.json'))) {
          try {
            recovery.copyFileAtomicFsync(siblingConfigLock, path.join(canonicalDataDir, 'config_lock_snapshot.json'));
          } catch {}
        }
        appendDesktopLog(`[Desktop Guard] Safely verified and copied sibling DB from ${guardResult.siblingWithDb} into ${canonicalDataDir}.`);
        return { proceed: true, action: 'copied_sibling' };
      } catch (copyErr) {
        appendDesktopLog(`[Desktop Guard] ERROR copying sibling DB: ${copyErr?.message || copyErr}`);
        showMessageBoxSync({
          type: 'error',
          title: 'تعذر نسخ قاعدة البيانات المكتشفة',
          message: 'تم إيقاف التشغيل لحماية بياناتك بدون إنشاء قاعدة بيانات فارغة.',
          detail: String(copyErr?.message || copyErr),
          buttons: ['إغلاق'],
          defaultId: 0,
        });
        return { proceed: false, action: 'copy_failed', error: copyErr?.message || String(copyErr) };
      }
    }

    if (choice === 2) {
      try {
        if (fs.existsSync(canonicalDataDir)) openPathFn(canonicalDataDir);
        if (guardResult.siblingWithDb && fs.existsSync(guardResult.siblingWithDb)) {
          openPathFn(guardResult.siblingWithDb);
        }
      } catch {}
      return { proceed: false, action: 'opened_folders' };
    }

    return { proceed: false, action: 'safe_exit' };
  }

  // missing_db_with_live_artifacts
  const backupsDir = path.join(canonicalDataDir, 'backups');
  const snapshots = recovery.parsePreUpdateSnapshotGroups(backupsDir);
  const latestSnap = snapshots[0] || null;
  const buttons = latestSnap
    ? [
        'خروج آمن (موصى به — بدون إنشاء قاعدة فارغة)',
        `استعادة أحدث لقطة قبل التحديث (${latestSnap.snapshotId})`,
        'فتح مجلد البيانات للفحص اليدوي',
      ]
    : [
        'خروج آمن (موصى به — بدون إنشاء قاعدة فارغة)',
        'فتح مجلد البيانات للفحص اليدوي',
      ];

  const choice = showMessageBoxSync({
    type: 'warning',
    title: 'تنبيه حماية بيانات المختبر — ملف قاعدة البيانات مفقود',
    message: 'تم إيقاف التشغيل التلقائي لمنع إنشاء قاعدة بيانات فارغة فوق آثار بيانات حية.',
    detail:
      `ملف قاعدة البيانات الأساسي غير موجود داخل:\n${canonicalDataDir}\n\n` +
      `لكن توجد آثار بيانات حية: ${(guardResult.detectedArtifacts || []).join(', ')}` +
      (latestSnap ? `\n\nتتوفر لقطة ما قبل تحديث قابلة للاستعادة: ${latestSnap.snapshotId}` : ''),
    buttons,
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });

  if (latestSnap && choice === 1) {
    try {
      const resolvedRuntime = resolveVerificationRuntime({
        execPath: deps.runtimeExe,
        useElectronRunAsNode: deps.useElectronRunAsNode,
        prismaClientPath: deps.prismaClientPath,
        recoveryService: recovery,
      });
      const verifyRes = await recovery.verifyPreUpdateSnapshotOnTemp({
        backupsDir,
        snapshotId: latestSnap.snapshotId,
        isIa32,
        runtimeExe: deps.runtimeExe || resolvedRuntime.runtimeExe,
        useElectronRunAsNode:
          deps.useElectronRunAsNode !== undefined
            ? deps.useElectronRunAsNode
            : resolvedRuntime.useElectronRunAsNode,
        prismaClientPath:
          deps.prismaClientPath !== undefined ? deps.prismaClientPath : resolvedRuntime.prismaClientPath,
        verifySqliteFn: deps.verifySqliteFn,
      });
      if (!verifyRes.ok) {
        throw new Error(verifyRes.error || 'فشل فحص سلامة النسخة الاحتياطية.');
      }
      try {
        if (isIa32) {
          recovery.copyFileAtomicFsync(verifyRes.tempStorePath, path.join(canonicalDataDir, 'lab_store.json'));
        } else {
          recovery.copyFileAtomicFsync(verifyRes.tempDbPath, path.join(canonicalDataDir, 'lab.db'));
        }
      } finally {
        try {
          fs.rmSync(verifyRes.tempDir, { recursive: true, force: true });
        } catch {}
      }
      appendDesktopLog(`[Desktop Guard] Restored missing primary DB from pre-update snapshot ${latestSnap.snapshotId}.`);
      return { proceed: true, action: 'restored_latest_pre_update', snapshotId: latestSnap.snapshotId };
    } catch (restoreErr) {
      appendDesktopLog(`[Desktop Guard] ERROR restoring pre-update snapshot: ${restoreErr?.message || restoreErr}`);
      showMessageBoxSync({
        type: 'error',
        title: 'تعذر استعادة لقطة ما قبل التحديث',
        message: 'تم إيقاف التشغيل بدون إنشاء قاعدة بيانات فارغة.',
        detail: String(restoreErr?.message || restoreErr),
        buttons: ['إغلاق'],
        defaultId: 0,
      });
      return { proceed: false, action: 'restore_failed', error: restoreErr?.message || String(restoreErr) };
    }
  }

  const openFolderIdx = latestSnap ? 2 : 1;
  if (choice === openFolderIdx) {
    try {
      if (fs.existsSync(canonicalDataDir)) openPathFn(canonicalDataDir);
    } catch {}
    return { proceed: false, action: 'opened_folders' };
  }

  return { proceed: false, action: 'safe_exit' };
}

const SQLITE_HEADER_MAGIC_BUF = Buffer.from('SQLite format 3\0', 'ascii');

function detectCorruptSqliteDbHeader(dbPath) {
  if (!dbPath || !fs.existsSync(dbPath)) return null;
  try {
    const stat = fs.statSync(dbPath);
    if (stat.size === 0) return null;
    if (stat.size < 100) {
      return `ملف قاعدة البيانات مقطوع (${stat.size} بايت)`;
    }
    const header = Buffer.alloc(16);
    const fd = fs.openSync(dbPath, 'r');
    try {
      const n = fs.readSync(fd, header, 0, 16, 0);
      if (n < 16 || !header.equals(SQLITE_HEADER_MAGIC_BUF)) {
        return 'ترويسة SQLite تالفة أو غير صالحة (احتمال انقطاع كهرباء مفاجئ)';
      }
    } finally {
      fs.closeSync(fd);
    }
    return null;
  } catch (err) {
    return `تعذر قراءة ملف قاعدة البيانات: ${err?.message || err}`;
  }
}

async function handleCorruptSqliteBootRescue(dataDir, deps = {}) {
  const dbPath = path.join(dataDir, 'lab.db');
  const corruptReason = detectCorruptSqliteDbHeader(dbPath);
  if (!corruptReason) {
    return { proceed: true, action: 'healthy' };
  }

  const showMessageBoxSync = deps.showMessageBoxSync || ((opts) => dialog.showMessageBoxSync(opts));
  const openPathFn = deps.openPath || ((p) => shell.openPath(p));
  const recovery = deps.recoveryService || getRecoveryService();
  const backupsDir = path.join(dataDir, 'backups');
  const preUpdateSnaps = recovery.parsePreUpdateSnapshotGroups(backupsDir);
  const latestPreUpdate = preUpdateSnaps[0] || null;

  let latestPreSchemaFile = null;
  try {
    if (fs.existsSync(backupsDir)) {
      const preSchemas = fs
        .readdirSync(backupsDir)
        .filter((f) => f.startsWith('pre_schema_') && f.endsWith('.db'))
        .map((f) => ({ f, full: path.join(backupsDir, f), mtime: fs.statSync(path.join(backupsDir, f)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime);
      if (preSchemas[0] && !detectCorruptSqliteDbHeader(preSchemas[0].full)) {
        latestPreSchemaFile = preSchemas[0];
      }
    }
  } catch {}

  let labbakCount = 0;
  try {
    if (fs.existsSync(backupsDir)) {
      labbakCount = fs.readdirSync(backupsDir).filter((f) => f.toLowerCase().endsWith('.labbak')).length;
    }
  } catch {}

  const restoreSource = latestPreUpdate
    ? { kind: 'pre_update', label: `استعادة أحدث نسخة ما قبل التحديث (${latestPreUpdate.snapshotId})`, snapshotId: latestPreUpdate.snapshotId }
    : latestPreSchemaFile
      ? { kind: 'pre_schema', label: `استعادة نسخة ما قبل الترقية (${latestPreSchemaFile.f})`, filePath: latestPreSchemaFile.full }
      : null;

  const buttons = restoreSource
    ? ['خروج آمن', restoreSource.label, 'فتح مجلد النسخ الاحتياطية (backups)']
    : ['خروج آمن', 'فتح مجلد النسخ الاحتياطية (backups)'];

  const choice = showMessageBoxSync({
    type: 'error',
    title: 'إنقاذ قاعدة بيانات المختبر — تم اكتشاف تلف في lab.db',
    message: 'أوقف النظام الإقلاع لحماية البيانات بعد اكتشاف تلف في ملف قاعدة البيانات.',
    detail:
      `سبب الاكتشاف: ${corruptReason}\n` +
      `مسار القاعدة: ${dbPath}\n` +
      `نسخ .labbak المتاحة في مجلد backups: ${labbakCount}\n\n` +
      'لن يتم الكتابة فوق القاعدة التالفة قبل نقلها إلى مجلد backups/corrupt_*.',
    buttons,
    defaultId: restoreSource ? 1 : 0,
    cancelId: 0,
    noLink: true,
  });

  if (restoreSource && choice === 1) {
    try {
      const quarantineDir = path.join(backupsDir, `corrupt_${new Date().toISOString().replace(/[:.]/g, '-')}`);
      fs.mkdirSync(quarantineDir, { recursive: true });
      for (const fname of ['lab.db', 'lab.db-wal', 'lab.db-shm', 'lab.db-journal']) {
        const src = path.join(dataDir, fname);
        if (fs.existsSync(src)) {
          recovery.moveFileSafe(src, path.join(quarantineDir, fname));
        }
      }
      if (restoreSource.kind === 'pre_update') {
        const resolvedRuntime = resolveVerificationRuntime({ recoveryService: recovery });
        const verifyRes = await recovery.verifyPreUpdateSnapshotOnTemp({
          backupsDir,
          snapshotId: restoreSource.snapshotId,
          isIa32: false,
          runtimeExe: resolvedRuntime.runtimeExe,
          useElectronRunAsNode: resolvedRuntime.useElectronRunAsNode,
          prismaClientPath: resolvedRuntime.prismaClientPath,
        });
        if (!verifyRes.ok) throw new Error(verifyRes.error || 'فشل التحقق من سلامة النسخة.');
        try {
          recovery.copyFileAtomicFsync(verifyRes.tempDbPath, dbPath);
        } finally {
          try { fs.rmSync(verifyRes.tempDir, { recursive: true, force: true }); } catch {}
        }
      } else if (restoreSource.kind === 'pre_schema') {
        recovery.copyFileAtomicFsync(restoreSource.filePath, dbPath);
      }
      appendDesktopLog(`[Desktop Rescue] Restored corrupt lab.db from ${restoreSource.kind}.`);
      return { proceed: true, action: 'restored_corrupt_db' };
    } catch (err) {
      appendDesktopLog(`[Desktop Rescue] ERROR restoring corrupt lab.db: ${err?.message || err}`);
      return { proceed: false, action: 'rescue_failed', error: String(err?.message || err) };
    }
  }

  if ((restoreSource && choice === 2) || (!restoreSource && choice === 1)) {
    try {
      fs.mkdirSync(backupsDir, { recursive: true });
      openPathFn(backupsDir);
    } catch {}
    return { proceed: false, action: 'opened_backups' };
  }

  return { proceed: false, action: 'safe_exit' };
}

// Persistent per-install 32-byte random hex secret for LAN device tokens & local device bridge auth
function resolveDesktopDataDir() {
  if (app.isPackaged) {
    return path.join(app.getPath('userData'), 'data');
  }
  return process.env.LABRYO_DATA_DIR || path.join(findProjectRoot(), 'apps', 'web', 'data');
}

function ensureDeviceSealSecret(dataDir) {
  if (!dataDir) {
    if (process.env.LABRYO_DEVICE_SECRET && /^[0-9a-f]{64}$/i.test(process.env.LABRYO_DEVICE_SECRET.trim())) {
      return process.env.LABRYO_DEVICE_SECRET.trim();
    }
    const ephemeral = crypto.randomBytes(32).toString('hex');
    process.env.LABRYO_DEVICE_SECRET = ephemeral;
    return ephemeral;
  }

  const secretsDir = path.join(dataDir, 'secrets');
  const keyPath = path.join(secretsDir, 'device_seal.key');

  try {
    if (!fs.existsSync(secretsDir)) {
      fs.mkdirSync(secretsDir, { recursive: true, mode: 0o700 });
    }
    if (fs.existsSync(keyPath)) {
      const existing = fs.readFileSync(keyPath, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(existing)) {
        process.env.LABRYO_DEVICE_SECRET = existing;
        return existing;
      }
    }

    const generated = crypto.randomBytes(32).toString('hex');
    writeFileAtomicDurable(keyPath, generated, { encoding: 'utf8', mode: 0o600 });
    process.env.LABRYO_DEVICE_SECRET = generated;
    return generated;
  } catch (err) {
    console.warn('[Desktop Security] Failed persisting device_seal.key:', err?.message || err);
    const fallback =
      (process.env.LABRYO_DEVICE_SECRET && process.env.LABRYO_DEVICE_SECRET.trim()) ||
      crypto.randomBytes(32).toString('hex');
    process.env.LABRYO_DEVICE_SECRET = fallback;
    return fallback;
  }
}

// Purge temporary patient report PNGs/captions and legacy PHI logs from OS temp directory
function purgeLabryoTempReports(baseTempDir = os.tmpdir()) {
  let removedCount = 0;
  try {
    if (!baseTempDir || !fs.existsSync(baseTempDir)) return 0;

    // 1. Remove legacy permanent %TEMP%\labryo_reports directory if present
    const legacyReportsDir = path.join(baseTempDir, 'labryo_reports');
    if (fs.existsSync(legacyReportsDir)) {
      try {
        fs.rmSync(legacyReportsDir, { recursive: true, force: true });
        removedCount += 1;
      } catch {}
    }

    // 2. Remove temporary report images, captions, helper scripts, and legacy PHI logs
    const entries = fs.readdirSync(baseTempDir);
    const legacyPhiLogs = new Set([
      'labryo-wa-share.log',
      'labryo-whatsapp-paste.log',
      'labryo-whatsapp-paste-status.log',
      'labryo-whatsappautopaste.ps1',
      'labryo-preload.log',
    ]);
    for (const entry of entries) {
      const lower = entry.toLowerCase();
      const isTempWaArtifact = /^labryo[-_]wa[-_]/i.test(entry);
      const isLegacyPhiLog = legacyPhiLogs.has(lower);
      if (!isTempWaArtifact && !isLegacyPhiLog) continue;
      const fullPath = path.join(baseTempDir, entry);
      try {
        fs.rmSync(fullPath, { recursive: true, force: true });
        removedCount += 1;
      } catch {}
    }
  } catch (err) {
    console.warn('[Desktop Privacy] Temp report cleanup notice:', err?.message || err);
  }
  return removedCount;
}

function applyDesktopRuntimeConfig() {
  desktopRuntimeConfig = resolveDesktopRuntimeConfig();
  isLanClientMode = desktopRuntimeConfig.isLanClient;
  isThinClientBuild = Boolean(desktopRuntimeConfig.isThinClientBuild);
  lanServerUrl = desktopRuntimeConfig.serverUrl;
  lanServerOrigin = desktopRuntimeConfig.serverOrigin;

  if (isLanClientMode) {
    process.env.LAB_LAN_CLIENT_MODE = '1';
    delete process.env.LAB_32BIT_LOCAL_MODE;
    const msg = `[Desktop] ${isThinClientBuild ? 'Thin Client ' : ''}${is32BitArch ? '32-bit (ia32) ' : ''}LAN Client Mode active -> ${
      lanServerUrl || '(auto-discovery / setup wizard)'
    }. Local Next.js server & SQLite writer will NOT be spawned.`;
    console.log(msg);
    appendDesktopLog(msg);
    if (desktopRuntimeConfig.configError) {
      console.warn('[Desktop LAN Client]', desktopRuntimeConfig.configError);
      appendDesktopLog(`[Desktop LAN Client] WARN: ${desktopRuntimeConfig.configError}`);
    }
  } else if (is32BitArch) {
    process.env.LAB_32BIT_LOCAL_MODE = '1';
    delete process.env.LAB_LAN_CLIENT_MODE;
    const warnMsg =
      '[Desktop] ⚠️ 32-bit (ia32) Local Standalone Mode active (LAB_32BIT_LOCAL_MODE=1). ' +
      'Local capacity on 32-bit Windows is limited (~20,000 patients max due to 2GB virtual address space). ' +
      'For larger laboratories, configure LAN Client Mode (userData/lan-client.json) to connect to a 64-bit central server or upgrade to 64-bit Windows.';
    console.warn(warnMsg);
    appendDesktopLog(warnMsg);
  }
  return desktopRuntimeConfig;
}

function notify32BitLocalLimitOnce() {
  if (!is32BitArch || isLanClientMode || hasShown32BitNotice) return;
  hasShown32BitNotice = true;
  try {
    if (Notification && typeof Notification.isSupported === 'function' && Notification.isSupported()) {
      const note = new Notification({
        title: 'Labryo LIMS — وضع 32-bit المحلي',
        body: 'النظام يعمل محلياً بنواة 32-bit (سعة موصى بها حتى ~20,000 مريض). للمختبرات الكبيرة يُنصح بالربط كعميل شبكة (LAN Client) مع خادم 64-bit.',
        silent: true,
      });
      note.show();
    }
  } catch (err) {
    console.warn('[Desktop] Non-blocking 32-bit notification skipped:', err?.message || err);
  }
}

function getTargetBaseUrl() {
  if (isLanClientMode && lanServerUrl) {
    return lanServerUrl;
  }
  return `http://127.0.0.1:${WEB_PORT}`;
}

let _updateServiceInstance = null;
let _updateServiceInitialized = false;
let _electronPdfRenderer = null;
let _electronRenderEnv = null;
let backendStdoutReady = false;
let backendStdoutReadyResolvers = [];

const NEXT_READY_STDOUT_RE = /(?:Ready in|Listening on|started server on)/i;

function isNextServerReadyStdout(text) {
  return typeof text === 'string' && NEXT_READY_STDOUT_RE.test(text);
}

function resetBackendStdoutReadiness() {
  backendStdoutReady = false;
  backendStdoutReadyResolvers = [];
}

function notifyBackendStdoutReady() {
  if (backendStdoutReady) return;
  backendStdoutReady = true;
  const waiters = backendStdoutReadyResolvers.splice(0, backendStdoutReadyResolvers.length);
  for (const resolve of waiters) {
    try {
      resolve('stdout');
    } catch {}
  }
}

function waitForNextReadinessSignal(timeoutMs = 120) {
  if (backendStdoutReady) return Promise.resolve('stdout');
  return new Promise((resolve) => {
    let settled = false;
    const done = (source) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const idx = backendStdoutReadyResolvers.indexOf(onReady);
      if (idx !== -1) backendStdoutReadyResolvers.splice(idx, 1);
      resolve(source);
    };
    const onReady = () => done('stdout');
    backendStdoutReadyResolvers.push(onReady);
    const timer = setTimeout(() => done('timeout'), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  });
}

function getBackendPid() {
  if (
    backendProcess &&
    Number.isInteger(backendProcess.pid) &&
    backendProcess.pid > 0 &&
    backendProcess.exitCode === null &&
    backendProcess.signalCode === null
  ) {
    return backendProcess.pid;
  }
  return null;
}

function shouldUseElectronRunAsNode() {
  const isLegacyElectron = Boolean(
    process.versions && process.versions.electron && process.versions.electron.startsWith('22.')
  );
  if (is32BitArch || isLegacyElectron) return false;
  if (process.env.LABRYO_FORCE_BUNDLED_NODE === '1') return false;
  return Boolean(process.execPath && !/node(\.exe)?$/i.test(path.basename(process.execPath)));
}

function getElectronPdfRenderer() {
  if (!_electronPdfRenderer) {
    const { ElectronPdfRenderer } = require('./services/electronPdfRenderer');
    _electronPdfRenderer = new ElectronPdfRenderer({
      BrowserWindow,
      logger: console,
    });
  }
  return _electronPdfRenderer;
}

async function ensureElectronPdfRendererStarted() {
  try {
    const renderer = getElectronPdfRenderer();
    const info = await renderer.start();
    if (info && info.url && info.token) {
      _electronRenderEnv = { url: info.url, token: info.token };
    }
    return _electronRenderEnv;
  } catch (err) {
    console.warn('[Desktop] Pooled Electron PDF renderer micro-server notice:', err?.message || err);
    return null;
  }
}

function destroyElectronPdfRenderer() {
  if (_electronPdfRenderer) {
    const inst = _electronPdfRenderer;
    _electronPdfRenderer = null;
    _electronRenderEnv = null;
    try {
      Promise.resolve(inst.destroy()).catch(() => {});
    } catch {}
  }
}

function getUpdateService() {
  if (!_updateServiceInstance) {
    _updateServiceInstance = require('./services/updateService');
  }
  return _updateServiceInstance;
}

function initializeUpdateService(targetWindow = mainWindow) {
  const updateService = getUpdateService();
  if (_updateServiceInitialized) {
    if (targetWindow && !targetWindow.isDestroyed()) {
      updateService.mainWindow = targetWindow;
    }
    return updateService;
  }
  _updateServiceInitialized = true;
  updateService.setWebPortProvider(() => WEB_PORT);
  if (typeof updateService.setLanClientModeProvider === 'function') {
    updateService.setLanClientModeProvider(() => isLanClientMode);
  }
  if (typeof updateService.setBackendPidProvider === 'function') {
    updateService.setBackendPidProvider(() => getBackendPid());
  }
  updateService.setBeforeInstallHandler(() => {
    isUpdateInstallQuit = true;
    isQuitting = true;
    return killBackendProcess();
  });
  if (typeof updateService.setBackupFailureRecoveryHandler === 'function') {
    updateService.setBackupFailureRecoveryHandler(async () => {
      isUpdateInstallQuit = false;
      isQuitting = false;
      backendShutdownCompleted = false;
      shutdownPromise = null;
      if (!isLanClientMode) {
        await ensureServerStarted({ disableCompileCache: true });
        startDeviceBridgeBestEffort();
        startMainProcessRecoveryLoop();
      }
    });
  }
  updateService.init(targetWindow && !targetWindow.isDestroyed() ? targetWindow : null);
  // Best-effort post-boot cleanup of lightweight patch backup markers after healthy startup (0ms boot impact).
  if (app.isPackaged && process.resourcesPath) {
    const cleanupTimer = setTimeout(() => {
      try {
        const pendingMarker = path.join(process.resourcesPath, '_patch_pending.json');
        const prevDir = path.join(process.resourcesPath, '_patch_prev');
        if (fs.existsSync(pendingMarker)) {
          try { fs.unlinkSync(pendingMarker); } catch {}
        }
        if (fs.existsSync(prevDir)) {
          try { fs.rmSync(prevDir, { recursive: true, force: true }); } catch {}
        }
      } catch {}
    }, 8000);
    if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();
  }
  return updateService;
}

const displayScaleHelper = require('./services/displayScaleHelper');
const rendererCacheGuard = require('./services/rendererCacheGuard');
const {
  TrustedSocketProxy,
  allocateInternalLoopbackPort,
} = require('./services/trustedSocketProxy');
let _staticAssetSelfHealHandle = null;
let _trustedSocketProxy = null;
let _activeInternalPort = null;
let _activePeerHmacKey = null;

async function startTrustedSocketProxy(publicPort, targetPort, hmacKey) {
  await stopTrustedSocketProxy();
  const proxy = new TrustedSocketProxy({
    listenHost: '0.0.0.0',
    listenPort: publicPort,
    targetHost: '127.0.0.1',
    targetPort,
    hmacKey,
    logger: console,
  });
  await proxy.start();
  _trustedSocketProxy = proxy;
  _activeInternalPort = targetPort;
  _activePeerHmacKey = hmacKey;
  return proxy;
}

async function stopTrustedSocketProxy() {
  const proxy = _trustedSocketProxy;
  _trustedSocketProxy = null;
  _activeInternalPort = null;
  _activePeerHmacKey = null;
  if (proxy) {
    try {
      await proxy.stop(1500);
    } catch (e) {}
  }
}

let deviceBridgeService = null;
try {
  deviceBridgeService = require('./services/deviceBridgeService');
} catch (e) {}

function startDeviceBridgeBestEffort(options = {}) {
  const svc = options.service || deviceBridgeService;
  if (isLanClientMode || !svc || typeof svc.start !== 'function') {
    return false;
  }
  try {
    const bridgeDataDir = options.dataDir || resolveDesktopDataDir();
    if (bridgeDataDir) {
      process.env.LABRYO_DATA_DIR = bridgeDataDir;
    }
    const targetPort = Number(options.port ?? process.env.DEVICE_TCP_PORT) || 5000;
    const targetWebPort = Number(options.webPort ?? WEB_PORT) || 8080;
    // AUD-04: Default to loopback (127.0.0.1). DeviceBridgeService dynamically upgrades
    // to 0.0.0.0 only when at least one active TCP_IP LAN analyzer is registered in LabDevice.
    const explicitHost =
      options.host ||
      process.env.DEVICE_BRIDGE_HOST ||
      (process.env.DEVICE_BRIDGE_ALLOW_LAN === '1' ? '0.0.0.0' : '127.0.0.1');
    Promise.resolve(
      svc.start({
        port: targetPort,
        host: explicitHost,
        webPort: targetWebPort,
        dataDir: bridgeDataDir,
      })
    ).catch((err) => {
      console.warn('[Desktop] Device Bridge daemon notice:', err?.message || err);
    });
    return true;
  } catch (e) {
    console.warn('[Desktop] Device Bridge start warning:', e?.message || e);
    return false;
  }
}

// Resolve project root reliably across dev and packaged modes (cached)
let _cachedProjectRoot = null;
function findProjectRoot() {
  if (_cachedProjectRoot) return _cachedProjectRoot;
  const candidates = [
    process.env.LABRYO_PROJECT_ROOT,
    process.cwd(),
    path.dirname(app.getPath('exe')),
    app.getAppPath(),
    path.join(__dirname, '..', '..'),
    'D:\\lab',
    'C:\\lab',
  ];

  for (const start of candidates) {
    if (!start) continue;
    let cur = start;
    for (let i = 0; i < 8; i++) {
      if (fs.existsSync(path.join(cur, 'package.json')) && fs.existsSync(path.join(cur, 'apps', 'web'))) {
        _cachedProjectRoot = cur;
        return cur;
      }
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  _cachedProjectRoot = 'D:\\lab';
  return _cachedProjectRoot;
}

// Synchronous seed JSON database copy — ensures atomic readiness before server spawns (critical on 32-bit)
function seedJsonDatabaseSync(engineDir, userDbFile) {
  const seedCandidates = [
    path.join(engineDir, 'standalone', 'apps', 'web', 'data', 'lab_store.json'),
    path.join(engineDir, 'standalone', 'data', 'lab_store.json'),
    path.join(engineDir, 'data', 'lab_store.json'),
  ];
  for (const sc of seedCandidates) {
    try {
      if (fs.existsSync(sc)) {
        const rawSeed = fs.readFileSync(sc, 'utf-8');
        const seedData = JSON.parse(rawSeed);
        seedData.patients = [];
        seedData.samples = [];
        seedData.expenses = [];
        seedData.doctors = [];
        seedData.incomingResults = [];
        seedData.deviceRawLogs = [];
        if (!seedData.settings) seedData.settings = {};
        seedData.settings.labName = '';
        seedData.settings.doctorName = '';
        seedData.settings.phone = '';
        seedData.settings.whatsappNumber = '';
        seedData.settings.address = '';
        seedData.settings.reportHeader = '';
        seedData.settings.labLicense = '';
        seedData.settings.isConfigured = false;
        delete seedData.license;
        writeFileAtomicDurable(userDbFile, JSON.stringify(seedData, null, 2), 'utf8');
        console.log('[Desktop] Synchronously seeded clean JSON database to:', userDbFile);
        return;
      }
    } catch (e) {
      // Try next candidate
    }
  }
  console.warn('[Desktop] No seed JSON database found in any candidate path');
}

// Synchronous seed SQLite database copy (first install only)
function seedSqliteDatabaseSync(engineDir, userSqliteDb) {
  const seedCandidates = [
    path.join(engineDir, 'standalone', 'apps', 'web', 'data', 'lab.db'),
    path.join(engineDir, 'standalone', 'data', 'lab.db'),
    path.join(engineDir, 'data', 'lab.db'),
    path.join(engineDir, 'lab.db'),
  ];
  for (const sc of seedCandidates) {
    try {
      if (fs.existsSync(sc)) {
        fs.copyFileSync(sc, userSqliteDb);
        console.log('[Desktop] Copied seed SQLite database to:', userSqliteDb);
        return;
      }
    } catch (e) {
      console.warn('[Desktop] Error copying seed sqlite db:', e?.message);
    }
  }
}

// Helper to ensure standalone directory has required static and public assets (R5)
function ensureStandaloneAssets(targetAppDir, webDir) {
  try {
    const targetNextDir = path.join(targetAppDir, '.next');
    if (!fs.existsSync(targetNextDir)) {
      fs.mkdirSync(targetNextDir, { recursive: true });
    }

    const staticSrc = path.join(webDir, '.next', 'static');
    const staticDest = path.join(targetNextDir, 'static');
    if (fs.existsSync(staticSrc)) {
      let needsLink = true;
      try {
        const stat = fs.lstatSync(staticDest);
        if (stat) needsLink = false;
      } catch (e) {
        needsLink = true;
      }
      if (needsLink) {
        try {
          fs.symlinkSync(staticSrc, staticDest, 'junction');
        } catch (e) {
          try {
            fs.cpSync(staticSrc, staticDest, { recursive: true });
          } catch (cpErr) {}
        }
      }
    }

    const publicSrc = path.join(webDir, 'public');
    const publicDest = path.join(targetAppDir, 'public');
    if (fs.existsSync(publicSrc)) {
      let needsLink = true;
      try {
        const stat = fs.lstatSync(publicDest);
        if (stat) needsLink = false;
      } catch (e) {
        needsLink = true;
      }
      if (needsLink) {
        try {
          fs.symlinkSync(publicSrc, publicDest, 'junction');
        } catch (e) {
          try {
            fs.cpSync(publicSrc, publicDest, { recursive: true });
          } catch (cpErr) {}
        }
      }
    }
  } catch (err) {
    console.warn('[Desktop] Non-critical warning ensuring standalone assets:', err?.message);
  }
}

// Detect and prioritize the freshest standalone build (R5)
function findFreshestStandaloneServer(projectRoot) {
  const webDir = path.join(projectRoot, 'apps', 'web');
  const candidates = [
    {
      name: 'web_standalone_monorepo',
      script: path.join(projectRoot, 'apps', 'web', '.next', 'standalone', 'apps', 'web', 'server.js'),
      cwd: path.join(projectRoot, 'apps', 'web', '.next', 'standalone', 'apps', 'web'),
      appDir: path.join(projectRoot, 'apps', 'web', '.next', 'standalone', 'apps', 'web'),
      dataDir: path.join(projectRoot, 'apps', 'web', 'data'),
      priorityWeight: 100,
    },
    {
      name: 'web_standalone_root',
      script: path.join(projectRoot, 'apps', 'web', '.next', 'standalone', 'server.js'),
      cwd: path.join(projectRoot, 'apps', 'web', '.next', 'standalone'),
      appDir: path.join(projectRoot, 'apps', 'web', '.next', 'standalone'),
      dataDir: path.join(projectRoot, 'apps', 'web', 'data'),
      priorityWeight: 90,
    },
    {
      name: 'desktop_engine_bundled',
      script: path.join(projectRoot, 'apps', 'desktop', 'engine', 'standalone', 'apps', 'web', 'server.js'),
      cwd: path.join(projectRoot, 'apps', 'desktop', 'engine', 'standalone', 'apps', 'web'),
      appDir: path.join(projectRoot, 'apps', 'desktop', 'engine', 'standalone', 'apps', 'web'),
      dataDir: path.join(projectRoot, 'apps', 'web', 'data'),
      priorityWeight: 10,
    },
    {
      name: 'desktop_engine_root',
      script: path.join(projectRoot, 'apps', 'desktop', 'engine', 'standalone', 'server.js'),
      cwd: path.join(projectRoot, 'apps', 'desktop', 'engine', 'standalone'),
      appDir: path.join(projectRoot, 'apps', 'desktop', 'engine', 'standalone'),
      dataDir: path.join(projectRoot, 'apps', 'web', 'data'),
      priorityWeight: 5,
    },
  ];

  const valid = [];
  for (const c of candidates) {
    if (fs.existsSync(c.script)) {
      try {
        const stat = fs.statSync(c.script);
        valid.push({ ...c, mtimeMs: stat.mtimeMs });
      } catch (e) {}
    }
  }

  if (valid.length === 0) return null;

  valid.sort((a, b) => {
    const timeDiff = b.mtimeMs - a.mtimeMs;
    if (Math.abs(timeDiff) > 2000) {
      return timeDiff;
    }
    return b.priorityWeight - a.priorityWeight;
  });

  const selected = valid[0];
  ensureStandaloneAssets(selected.appDir, webDir);
  return selected;
}

function resolveWin7NodeCompatScript() {
  const candidates = [];
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'app.asar.unpacked', 'services', 'win7NodeCompat.js'));
  }
  candidates.push(path.join(__dirname, 'services', 'win7NodeCompat.js'));
  for (const candidate of candidates) {
    try {
      // External node.exe cannot `-r` a script inside an .asar archive; only accept unpacked/real files.
      if (!/\.asar[\\/]/i.test(candidate) && fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {}
  }
  return null;
}

function prepareVersionedCompileCacheDir(compileCacheDir, currentVersion) {
  try {
    const versionTag = String(currentVersion || 'unknown').trim();
    const stampFile = path.join(compileCacheDir, '.app-version');
    let prevVersion = null;
    if (fs.existsSync(stampFile)) {
      try {
        prevVersion = fs.readFileSync(stampFile, 'utf8').trim();
      } catch {}
    }
    if (fs.existsSync(compileCacheDir) && prevVersion !== versionTag) {
      try {
        fs.rmSync(compileCacheDir, { recursive: true, force: true });
      } catch {}
    }
    if (!fs.existsSync(compileCacheDir)) {
      fs.mkdirSync(compileCacheDir, { recursive: true });
    }
    if (prevVersion !== versionTag) {
      writeFileAtomicDurable(stampFile, versionTag, 'utf8');
    }
  } catch {}
}

// Find Next.js CLI binary or bundled standalone server to spawn Node directly
function getStartCommand(projectRoot, portToUse = WEB_PORT, proxyOptions = {}) {
  const useTrustedProxy = Boolean(proxyOptions && proxyOptions.trustedProxy && proxyOptions.internalPort && proxyOptions.peerHmacKey);
  const effectivePort = useTrustedProxy ? Number(proxyOptions.internalPort) : portToUse;
  const effectiveHost = useTrustedProxy ? '127.0.0.1' : '0.0.0.0';
  const trustedProxyEnv = useTrustedProxy
    ? {
        LABRYO_TRUSTED_PROXY_ACTIVE: '1',
        LABRYO_PEER_HMAC_KEY: String(proxyOptions.peerHmacKey),
        LABRYO_PUBLIC_PORT: String(portToUse),
        WEB_PORT: String(portToUse),
        LABRYO_INTERNAL_PORT: String(effectivePort),
      }
    : {
        LABRYO_PUBLIC_PORT: String(portToUse),
        WEB_PORT: String(portToUse),
      };

  // 1. Packaged standalone production mode (for installer & client PCs)
  if (app.isPackaged) {
    const engineDir = path.join(process.resourcesPath, 'engine');
    const nodeBin = path.join(engineDir, 'node.exe');

    let serverScript = path.join(engineDir, 'standalone', 'apps', 'web', 'server.js');
    let workingDir = path.join(engineDir, 'standalone', 'apps', 'web');
    if (!fs.existsSync(serverScript)) {
      serverScript = path.join(engineDir, 'standalone', 'server.js');
      workingDir = path.join(engineDir, 'standalone');
    }

    const userDataDir = path.join(app.getPath('userData'), 'data');
    if (!fs.existsSync(userDataDir)) {
      fs.mkdirSync(userDataDir, { recursive: true });
    }

    // Seed initial SQLite database (non-destructive, first install only)
    const userSqliteDb = path.join(userDataDir, 'lab.db');
    if (!fs.existsSync(userSqliteDb)) {
      seedSqliteDatabaseSync(engineDir, userSqliteDb);
    }

    // Seed initial JSON database synchronously (prevents race condition on 32-bit / first launch)
    const userDbFile = path.join(userDataDir, 'lab_store.json');
    let needsJsonSeed = !fs.existsSync(userDbFile);
    if (!needsJsonSeed) {
      try {
        if (fs.statSync(userDbFile).size < 50) needsJsonSeed = true;
      } catch (e) {
        needsJsonSeed = true;
      }
    }
    if (needsJsonSeed) {
      seedJsonDatabaseSync(engineDir, userDbFile);
    }

    const normalizedDbUrl =
      'file:' + userSqliteDb.replace(/\\/g, '/') + '?connection_limit=1&socket_timeout=15000&busy_timeout=15000';

    const compileCacheDir = path.join(userDataDir, 'compile-cache');
    prepareVersionedCompileCacheDir(compileCacheDir, app.getVersion());

    const deviceSealSecret = ensureDeviceSealSecret(userDataDir);
    const useElectronNode = shouldUseElectronRunAsNode();
    const enableCompileCache = supportsNodeCompileCache();
    const renderEnv =
      _electronRenderEnv && _electronRenderEnv.url && _electronRenderEnv.token
        ? {
            LABRYO_ELECTRON_RENDER_URL: _electronRenderEnv.url,
            LABRYO_ELECTRON_RENDER_TOKEN: _electronRenderEnv.token,
          }
        : {};

    const extraEnv = {
      LABRYO_DATA_DIR: userDataDir,
      LABRYO_DEVICE_SECRET: deviceSealSecret,
      DATABASE_URL: normalizedDbUrl,
      HOSTNAME: effectiveHost,
      PORT: String(effectivePort),
      NODE_ENV: 'production',
      LABRYO_APP_VERSION: app.getVersion(),
      NODE_SKIP_PLATFORM_CHECK: '1',
      ...trustedProxyEnv,
      ...renderEnv,
      ...(enableCompileCache ? { NODE_COMPILE_CACHE: compileCacheDir } : {}),
      ...(useElectronNode ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
      ...(is32BitArch && !isLanClientMode ? { LAB_32BIT_LOCAL_MODE: '1' } : {}),
    };

    // Cap V8 memory on 32-bit/legacy architectures to prevent VirtualAlloc OOM crashes on 2GB RAM PCs
    if (process.arch === 'ia32' || (process.versions.electron && process.versions.electron.startsWith('22.'))) {
      extraEnv.NODE_OPTIONS = '--max-old-space-size=768';
      delete extraEnv.NODE_COMPILE_CACHE;
      delete extraEnv.ELECTRON_RUN_AS_NODE;
    }

    const win7CompatScript = resolveWin7NodeCompatScript();
    const serverArgs = win7CompatScript ? ['-r', win7CompatScript, serverScript] : [serverScript];

    return {
      cmd: useElectronNode ? process.execPath : fs.existsSync(nodeBin) ? nodeBin : 'node',
      args: serverArgs,
      cwd: workingDir,
      shell: false,
      extraEnv,
    };
  }

  // 2. Development / local monorepo mode
  const isDevMode = process.env.LABRYO_DEV === '1' || process.argv.includes('--dev');
  const devDataDir = process.env.LABRYO_DATA_DIR || path.join(projectRoot, 'apps', 'web', 'data');
  if (isDevMode) {
    console.log('[Desktop] Live Development Mode enabled (Next.js Fast Refresh HMR active)');
    const isWin = process.platform === 'win32';
    const deviceSealSecret = ensureDeviceSealSecret(devDataDir);
    return {
      cmd: isWin ? 'npm.cmd' : 'npm',
      args: ['run', 'dev:web'],
      cwd: projectRoot,
      extraEnv: {
        LABRYO_DEVICE_SECRET: deviceSealSecret,
        PORT: String(portToUse),
        NODE_ENV: 'development',
        LABRYO_APP_VERSION: app.getVersion(),
        NODE_SKIP_PLATFORM_CHECK: '1',
        ...(is32BitArch && !isLanClientMode ? { LAB_32BIT_LOCAL_MODE: '1' } : {}),
      },
    };
  }

  let nodeCmd = 'node';
  const nodeCandidates = [
    path.join(projectRoot, 'apps', 'desktop', 'engine', 'node.exe'),
    'C:\\Program Files\\nodejs\\node.exe',
    'C:\\Program Files (x86)\\nodejs\\node.exe',
  ];
  for (const nc of nodeCandidates) {
    if (fs.existsSync(nc)) {
      nodeCmd = nc;
      break;
    }
  }

  const standalone = findFreshestStandaloneServer(projectRoot);
  if (standalone) {
    const compileCacheDir = path.join(standalone.dataDir, 'compile-cache');
    prepareVersionedCompileCacheDir(compileCacheDir, app.getVersion());

    const deviceSealSecret = ensureDeviceSealSecret(standalone.dataDir);

    const win7CompatScript = resolveWin7NodeCompatScript();
    return {
      cmd: nodeCmd,
      args: win7CompatScript ? ['-r', win7CompatScript, standalone.script] : [standalone.script],
      cwd: standalone.cwd,
      extraEnv: {
        LABRYO_DATA_DIR: standalone.dataDir,
        LABRYO_DEVICE_SECRET: deviceSealSecret,
        HOSTNAME: effectiveHost,
        PORT: String(effectivePort),
        NODE_ENV: 'production',
        NODE_COMPILE_CACHE: compileCacheDir,
        LABRYO_APP_VERSION: app.getVersion(),
        NODE_SKIP_PLATFORM_CHECK: '1',
        ...trustedProxyEnv,
        ...(is32BitArch && !isLanClientMode ? { LAB_32BIT_LOCAL_MODE: '1' } : {}),
      },
    };
  }

  const nextBinCandidates = [
    path.join(projectRoot, 'node_modules', 'next', 'dist', 'bin', 'next'),
    path.join(projectRoot, 'apps', 'web', 'node_modules', 'next', 'dist', 'bin', 'next'),
  ];

  const fallbackDeviceSealSecret = ensureDeviceSealSecret(devDataDir);

  for (const bin of nextBinCandidates) {
    if (fs.existsSync(bin)) {
      return {
        cmd: nodeCmd,
        args: [bin, 'start', '-H', effectiveHost, '-p', String(effectivePort)],
        cwd: path.join(projectRoot, 'apps', 'web'),
        extraEnv: {
          LABRYO_DEVICE_SECRET: fallbackDeviceSealSecret,
          LABRYO_APP_VERSION: app.getVersion(),
          NODE_SKIP_PLATFORM_CHECK: '1',
          ...trustedProxyEnv,
          ...(is32BitArch && !isLanClientMode ? { LAB_32BIT_LOCAL_MODE: '1' } : {}),
        },
      };
    }
  }

  const isWin = process.platform === 'win32';
  return {
    cmd: isWin ? 'npm.cmd' : 'npm',
    args: ['run', 'start:web'],
    cwd: projectRoot,
    extraEnv: {
      LABRYO_DEVICE_SECRET: fallbackDeviceSealSecret,
      LABRYO_APP_VERSION: app.getVersion(),
      PORT: String(effectivePort),
      HOSTNAME: effectiveHost,
      NODE_SKIP_PLATFORM_CHECK: '1',
      ...trustedProxyEnv,
      ...(is32BitArch && !isLanClientMode ? { LAB_32BIT_LOCAL_MODE: '1' } : {}),
    },
  };
}

// Reliable TCP port check (allows up to 350ms on heavy CPU cold-boot on old PCs)
function checkTcpPort(port, host = '127.0.0.1', timeoutMs = 350) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    socket.setTimeout(timeoutMs);

    socket.on('connect', () => {
      if (!settled) {
        settled = true;
        socket.destroy();
        resolve(true);
      }
    });

    socket.on('timeout', () => {
      if (!settled) {
        settled = true;
        socket.destroy();
        resolve(false);
      }
    });

    socket.on('error', () => {
      if (!settled) {
        settled = true;
        socket.destroy();
        resolve(false);
      }
    });

    socket.connect(port, host);
  });
}

const MAX_ACTIVE_DB_MIGRATION_MS = 15 * 60 * 1000; // 15-minute ceiling for multi-GB schema/index upgrades
const MAX_MIGRATION_HEARTBEAT_STALE_MS = 180 * 1000; // 3-minute max gap between single DDL/index steps

function isLiveMigrationHeartbeatPayload(parsed) {
  if (!parsed || parsed.status !== 'MIGRATING') return false;
  const now = Date.now();
  const startedAt = Number(parsed.migrationStartedAt || lastBackendSpawnedAt || now);
  const updatedAt = Number(parsed.migrationUpdatedAt || startedAt);
  if (!Number.isFinite(startedAt) || now - startedAt > MAX_ACTIVE_DB_MIGRATION_MS) {
    return false;
  }
  if (!Number.isFinite(updatedAt) || now - updatedAt > MAX_MIGRATION_HEARTBEAT_STALE_MS) {
    return false;
  }
  return true;
}

// Fast HTTP Health & Readiness Check once port is open — verifies genuine Labryo response (and SQLite when checkDb=true)
function checkHttpHealth(port, timeoutMs = 2500, checkDb = false, options = {}) {
  const allowActiveMigration = Boolean(options && options.allowActiveMigration);
  return new Promise((resolve) => {
    let resolved = false;
    const finish = (result) => {
      if (!resolved) {
        resolved = true;
        resolve(result);
      }
    };

    const querySuffix = checkDb ? '?db=1' : '';
    const req = http.get(`http://127.0.0.1:${port}/ready${querySuffix}`, (res) => {
      if ((res.statusCode >= 200 && res.statusCode < 300) || (allowActiveMigration && res.statusCode === 503)) {
        let rawData = '';
        res.on('data', (chunk) => {
          rawData += chunk;
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(rawData);
            if (res.statusCode >= 200 && res.statusCode < 300 && parsed && (parsed.ready === true || parsed.status === 'READY')) {
              return finish(true);
            }
            if (allowActiveMigration && res.statusCode === 503 && isLiveMigrationHeartbeatPayload(parsed)) {
              console.log(
                `[Desktop Watchdog] Active SQLite migration in progress (${parsed.migrationStep || 'migrating'}) — extending watchdog grace.`
              );
              return finish(true);
            }
          } catch (e) {}
          finish(false);
        });
      } else {
        res.resume();
        finish(false);
      }
    });

    req.on('error', () => {
      const fb = http.get(`http://127.0.0.1:${port}/health${querySuffix}`, (res2) => {
        if (res2.statusCode >= 200 && res2.statusCode < 300) {
          let raw2 = '';
          res2.on('data', (c) => {
            raw2 += c;
          });
          res2.on('end', () => {
            try {
              const p2 = JSON.parse(raw2);
              if (p2 && p2.status === 'OK') return finish(true);
            } catch (e) {}
            finish(false);
          });
        } else {
          res2.resume();
          finish(false);
        }
      });
      fb.on('error', () => finish(false));
      fb.setTimeout(timeoutMs, () => {
        try {
          fb.abort();
        } catch (e) {}
        finish(false);
      });
    });

    req.setTimeout(timeoutMs, () => {
      try {
        req.abort();
      } catch (e) {}
      finish(false);
    });
  });
}

// Check if web server is responsive with robust 2-stage validation + fallback
async function isServerReady(port = WEB_PORT, checkDb = false, options = {}) {
  const portOpen = await checkTcpPort(port, '127.0.0.1', 350);
  if (!portOpen) {
    return false;
  }
  return await checkHttpHealth(port, checkDb ? 9000 : 3500, checkDb, options);
}

function parseListeningPidsFromNetstat(netstatOutput, port) {
  const pids = new Set();
  const lines = String(netstatOutput || '').split(/\r?\n/);
  const portSuffix = `:${port}`;
  for (const line of lines) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 5) continue;
    const proto = String(parts[0] || '').toUpperCase();
    if (!proto.startsWith('TCP')) continue;
    const localAddr = parts[1] || '';
    const foreignAddr = parts[2] || '';
    const state = String(parts[3] || '').toUpperCase();
    const pid = parts[parts.length - 1];
    // AUD-104: Match ONLY listening sockets (foreign 0.0.0.0:0 or [::]:0 works across all OS languages)
    const isListening =
      state === 'LISTENING' ||
      foreignAddr === '0.0.0.0:0' ||
      foreignAddr === '[::]:0' ||
      foreignAddr === '*:*';
    if (isListening && localAddr.endsWith(portSuffix) && /^\d+$/.test(pid)) {
      if (pid !== '0' && pid !== String(process.pid)) {
        pids.add(pid);
      }
    }
  }
  return Array.from(pids);
}

function isSafeLabryoProcessImage(imageName) {
  const norm = String(imageName || '').trim().toLowerCase();
  return (
    norm === 'node.exe' ||
    norm === 'electron.exe' ||
    norm.startsWith('labryo') ||
    norm.includes('لابريو') ||
    norm.includes('مختبر')
  );
}

function getWindowsProcessImageName(pid) {
  try {
    const out = execFileSync('tasklist.exe', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
      timeout: 2000,
    });
    const firstLine = String(out || '').trim().split(/\r?\n/)[0] || '';
    const m = firstLine.match(/^"([^"]+)"/);
    return m ? m[1] : '';
  } catch {
    return '';
  }
}

// Universal native port liberation (AUD-104: restricted strictly to LISTENING Labryo/Node/Electron processes)
function freePortIfOccupied(port) {
  if (process.platform !== 'win32') return;
  try {
    const stdout = execSync('netstat -ano -p tcp', {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
      timeout: 3000,
    });
    const pids = parseListeningPidsFromNetstat(stdout, port);
    for (const pid of pids) {
      const imageName = getWindowsProcessImageName(pid);
      if (!isSafeLabryoProcessImage(imageName)) {
        console.warn(
          `[Desktop] Port ${port} is held by non-Labryo process "${imageName || 'unknown'}" (PID ${pid}); refusing to terminate.`
        );
        continue;
      }
      try {
        console.log(`[Desktop] Liberating port ${port} by terminating ${imageName} (PID ${pid})`);
        execFileSync('taskkill.exe', ['/F', '/PID', String(pid)], {
          stdio: 'ignore',
          windowsHide: true,
          timeout: 2000,
        });
      } catch (e) {}
    }
  } catch (e) {}
}

// Sub-millisecond local TCP bind probe (avoids ~1,050ms Windows Winsock connect-timeout stall on free ports)
function tryBindPort(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const srv = net.createServer();
    let settled = false;
    const finish = (available) => {
      if (settled) return;
      settled = true;
      resolve(available);
    };
    srv.unref();
    srv.once('error', (err) => {
      if (err && err.code === 'EADDRNOTAVAIL') {
        finish(true);
      } else {
        finish(false);
      }
    });
    srv.once('listening', () => {
      srv.close(() => finish(true));
    });
    try {
      srv.listen({ port, host, exclusive: true });
    } catch {
      finish(false);
    }
  });
}

// Verify both loopback (127.0.0.1) and wildcard (0.0.0.0) are free in <2ms on Windows
async function isPortFreeFast(port) {
  const loopbackFree = await tryBindPort(port, '127.0.0.1');
  if (!loopbackFree) return false;
  const wildcardFree = await tryBindPort(port, '0.0.0.0');
  return wildcardFree;
}

// Find an available port if 8080 is locked by an unkillable third-party service (e.g. XAMPP/Oracle/System)
async function resolveAvailablePort(preferredPort = 8080, fallbackPorts = FALLBACK_PORTS) {
  // 0. Fast path (<2ms): if preferredPort is completely free on loopback & wildcard, spawn immediately!
  if (await isPortFreeFast(preferredPort)) {
    return { port: preferredPort, alreadyRunning: false };
  }

  // 1. Port is occupied: check if our Labryo server is already running and healthy on preferredPort
  if (await checkHttpHealth(preferredPort, 1000)) {
    return { port: preferredPort, alreadyRunning: true };
  }

  // 2. Occupied by a stale/external process: attempt safe port liberation once
  freePortIfOccupied(preferredPort);
  await new Promise((r) => setTimeout(r, 200));

  // 3. Fast re-check after liberation
  if (await isPortFreeFast(preferredPort)) {
    return { port: preferredPort, alreadyRunning: false };
  }
  if (await checkHttpHealth(preferredPort, 1000)) {
    return { port: preferredPort, alreadyRunning: true };
  }

  // 4. Preferred port is still occupied by an unkillable external app -> pick first free fallback port
  for (const candidate of fallbackPorts) {
    if (candidate === preferredPort) continue;
    if (await isPortFreeFast(candidate)) {
      console.log(`[Desktop] Port ${preferredPort} busy by external app; falling back to free port ${candidate}`);
      return { port: candidate, alreadyRunning: false };
    }
    if (await checkHttpHealth(candidate, 800)) {
      return { port: candidate, alreadyRunning: true };
    }
  }

  return { port: preferredPort, alreadyRunning: false };
}

function isPidAlive(pid) {
  if (!pid || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code !== 'ESRCH');
  }
}

function requestBackendGracefulShutdown(port, timeoutMs = 4000) {
  return new Promise((resolve) => {
    if (!port) return resolve({ ok: false, reason: 'no_port' });
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(abortTimer);
      resolve(result);
    };

    const payload = JSON.stringify({ source: 'electron', exit: true });
    const bridgeSecret = String(process.env.LABRYO_DEVICE_SECRET || '').trim();
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/internal/shutdown',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'x-labryo-exit': '1',
          ...(bridgeSecret ? { 'x-labryo-bridge-secret': bridgeSecret } : {}),
          Connection: 'close',
        },
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          finish({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            statusCode: res.statusCode,
            body,
          });
        });
      }
    );

    const abortTimer = setTimeout(() => {
      try {
        req.destroy(new Error('shutdown_timeout'));
      } catch {}
      finish({ ok: false, reason: 'timeout' });
    }, timeoutMs);

    req.on('error', (err) => {
      finish({ ok: false, reason: err?.code || err?.message || 'request_error' });
    });

    req.write(payload);
    req.end();
  });
}

function waitForBackendProcessExit(proc, timeoutMs = 1500) {
  return new Promise((resolve) => {
    if (!proc || proc.exitCode !== null || proc.signalCode !== null || !isPidAlive(proc.pid)) {
      return resolve(true);
    }
    let settled = false;
    let pollTimer = null;
    const done = (exited) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (pollTimer) clearInterval(pollTimer);
      try {
        proc.removeListener('exit', onExit);
      } catch {}
      resolve(exited);
    };
    const onExit = () => done(true);
    proc.once('exit', onExit);
    pollTimer = setInterval(() => {
      if (proc.exitCode !== null || proc.signalCode !== null || !isPidAlive(proc.pid)) {
        done(true);
      }
    }, 40);
    const timer = setTimeout(() => {
      done(proc.exitCode !== null || proc.signalCode !== null || !isPidAlive(proc.pid));
    }, timeoutMs);
  });
}

// Guaranteed forceful termination helper: kills process tree via taskkill and ALWAYS falls back to
// direct Win32/POSIX `process.kill(pid, 'SIGKILL')` so no zombie `server.js` survives a taskkill timeout.
function forceTerminatePidGuaranteed(targetPid) {
  if (!targetPid || !Number.isInteger(targetPid) || targetPid <= 0) return;
  if (!isPidAlive(targetPid)) {
    spawnedBackendPids.delete(targetPid);
    return;
  }
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill.exe', ['/PID', String(targetPid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 4000,
      });
    } catch {}
  }
  if (isPidAlive(targetPid)) {
    try {
      process.kill(targetPid, 'SIGKILL');
    } catch {}
  }
  if (!isPidAlive(targetPid)) {
    spawnedBackendPids.delete(targetPid);
  }
}

// Gracefully shut down backend (flush store + WAL TRUNCATE + release lab.db.lock) and fallback to taskkill only if still alive
async function killBackendProcess(options = {}) {
  try {
    if (deviceBridgeService) deviceBridgeService.stop();
  } catch (e) {}

  const isForRestart = options.forRestart === true;
  if (isForRestart) {
    isShuttingDown = false;
    shutdownPromise = null;
    backendShutdownCompleted = false;
  } else {
    if (shutdownPromise) return shutdownPromise;
    if (isShuttingDown) return;
    isShuttingDown = true;
  }

  const runShutdown = async () => {
    if (isLanClientMode) {
      backendProcess = null;
      if (!isForRestart) backendShutdownCompleted = true;
      return;
    }

    const proc = backendProcess;
    const pid = proc && proc.pid ? proc.pid : null;
    const prevInternalPort = activeBackendInternalPort;
    const hasLiveProc = Boolean(proc && pid && proc.exitCode === null && proc.signalCode === null && isPidAlive(pid));
    const portBusy = await checkTcpPort(WEB_PORT, '127.0.0.1', 120);

    if (hasLiveProc || portBusy) {
      const shutdownRes = await requestBackendGracefulShutdown(WEB_PORT, 4000);
      if (shutdownRes.ok) {
        console.log('[Desktop] Graceful HTTP shutdown acknowledged by local backend.');
      } else {
        console.warn('[Desktop] Graceful HTTP shutdown notice:', shutdownRes.reason || shutdownRes.statusCode);
      }

      if (proc) {
        await waitForBackendProcessExit(proc, shutdownRes.ok ? 1500 : 250);
      } else if (shutdownRes.ok) {
        for (let i = 0; i < 12; i++) {
          if (!(await checkTcpPort(WEB_PORT, '127.0.0.1', 60))) break;
          await new Promise((r) => setTimeout(r, 80));
        }
      }
    }

    if (proc && pid) {
      const stillAlive = proc.exitCode === null && proc.signalCode === null && isPidAlive(pid);
      if (stillAlive) {
        console.warn(`[Desktop] Backend PID ${pid} did not exit cleanly in time; falling back to taskkill /T /F.`);
        try {
          if (process.platform === 'win32') {
            execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore', windowsHide: true, timeout: 5000 });
          } else {
            try {
              process.kill(pid, 'SIGKILL');
            } catch (e) {}
          }
        } catch (e) {}
        // Guaranteed zero-zombie fallback on Windows too when cmd/taskkill times out under heavy RAM pressure
        if (isPidAlive(pid)) {
          try {
            process.kill(pid, 'SIGKILL');
          } catch (e) {}
          forceTerminatePidGuaranteed(pid);
        }
      } else {
        console.log(`[Desktop] Backend PID ${pid} exited cleanly without forceful taskkill.`);
      }
      if (!isPidAlive(pid)) {
        spawnedBackendPids.delete(pid);
      }
      backendProcess = null;
    }

    // Reap any previously tracked backend PIDs that could otherwise survive as zombie server.js processes
    for (const stalePid of Array.from(spawnedBackendPids)) {
      if (stalePid === pid) continue;
      forceTerminatePidGuaranteed(stalePid);
    }

    await stopTrustedSocketProxy();
    closeActiveEngineLogStream();

    if (process.platform === 'win32') {
      try {
        if (await checkTcpPort(WEB_PORT, '127.0.0.1', 80)) {
          freePortIfOccupied(WEB_PORT);
        }
        if (prevInternalPort && (await checkTcpPort(prevInternalPort, '127.0.0.1', 80))) {
          freePortIfOccupied(prevInternalPort);
        }
      } catch (e) {}
    }
    activeBackendInternalPort = null;

    if (!isForRestart) {
      backendShutdownCompleted = true;
    }
  };

  const promise = runShutdown().finally(() => {
    if (!isForRestart) {
      backendShutdownCompleted = true;
    }
  });

  if (!isForRestart) {
    shutdownPromise = promise;
  }

  return promise;
}

// Start local production server if not already running
async function ensureServerStarted(options = {}) {
  try {
    if (isLanClientMode) {
      console.log('[Desktop] LAN Client Mode active — skipping local Next.js server spawn.');
      return true;
    }
    if (
      !options.forceFallbackPort &&
      backendProcess &&
      backendProcess.exitCode === null &&
      _trustedSocketProxy &&
      _trustedSocketProxy.isRunning
    ) {
      console.log('[Desktop] Backend process and TrustedSocketProxy are already active on port', WEB_PORT);
      return true;
    }
    const isDevMode = process.env.LABRYO_DEV === '1' || process.argv.includes('--dev');
    if (isDevMode) {
      const ready = await isServerReady(WEB_PORT);
      if (ready) return true;
      const portOpen = await checkTcpPort(WEB_PORT, '127.0.0.1', 150);
      if (portOpen) {
        for (let i = 0; i < 40; i++) {
          await new Promise((r) => setTimeout(r, 500));
          if (await checkHttpHealth(WEB_PORT, 2000)) return true;
        }
      }
    }

    const resolved = await resolveAvailablePort(
      options.forceFallbackPort ? FALLBACK_PORTS.find((p) => p !== WEB_PORT) || 8085 : WEB_PORT
    );
    WEB_PORT = resolved.port;
    if (resolved.alreadyRunning) {
      console.log('[Desktop] Web server is already running on port', WEB_PORT);
      return true;
    }

    console.log('[Desktop] Starting background web server on port', WEB_PORT);
    // Start lightweight loopback HTTP micro-server (<1ms, hidden window stays lazy until preWarm/first PDF)
    await ensureElectronPdfRendererStarted();

    const projectRoot = findProjectRoot();
    let proxyOptions = {};
    if (!isDevMode) {
      const internalPort = await allocateInternalLoopbackPort();
      const peerHmacKey = crypto.randomBytes(32).toString('hex');
      activeTrustedProxyHmacKey = peerHmacKey;
      await startTrustedSocketProxy(WEB_PORT, internalPort, peerHmacKey);
      proxyOptions = { trustedProxy: true, internalPort, peerHmacKey };
    }

    const startConfig = getStartCommand(projectRoot, WEB_PORT, proxyOptions);
    console.log('[Desktop] Spawning server:', startConfig.cmd, startConfig.args.join(' '));

    const env = {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(proxyOptions.internalPort || WEB_PORT),
      LABRYO_PUBLIC_PORT: String(WEB_PORT),
      WEB_PORT: String(WEB_PORT),
      NODE_SKIP_PLATFORM_CHECK: '1',
      ...(_electronRenderEnv && _electronRenderEnv.url && _electronRenderEnv.token
        ? {
            LABRYO_ELECTRON_RENDER_URL: _electronRenderEnv.url,
            LABRYO_ELECTRON_RENDER_TOKEN: _electronRenderEnv.token,
          }
        : {}),
      ...(is32BitArch && !isLanClientMode ? { LAB_32BIT_LOCAL_MODE: '1' } : {}),
      ...(startConfig.extraEnv || {}),
    };

    if (options.disableCompileCache) {
      delete env.NODE_COMPILE_CACHE;
    }

    // AUD-65: Close any previous handle first and open live RotatingFileStream (5 MB x 3 files)
    closeActiveEngineLogStream();
    let engineLogStream = null;
    let engineLogFile = null;
    try {
      const logDir = path.join(app.getPath('userData'), 'logs');
      if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
      engineLogFile = path.join(logDir, 'engine.log');
      engineLogStream = new RotatingFileStream(engineLogFile, {
        maxBytes: 5 * 1024 * 1024,
        maxFiles: 3,
      });
      activeEngineLogStream = engineLogStream;
      engineLogStream.write(
        `\n=== [${new Date().toISOString()}] Server Spawned (Port ${WEB_PORT}): ${startConfig.cmd} ${startConfig.args.join(' ')} ===\n`
      );
    } catch (e) {
      engineLogStream = null;
      activeEngineLogStream = null;
    }

    // Guarantee zero zombie server.js processes before spawning a replacement backend
    if (backendProcess && backendProcess.pid && isPidAlive(backendProcess.pid)) {
      forceTerminatePidGuaranteed(backendProcess.pid);
    }
    for (const stalePid of Array.from(spawnedBackendPids)) {
      forceTerminatePidGuaranteed(stalePid);
    }

    resetBackendStdoutReadiness();
    activeBackendInternalPort = proxyOptions.internalPort || null;
    lastBackendSpawnedAt = Date.now();
    backendProcess = spawn(startConfig.cmd, startConfig.args, {
      cwd: startConfig.cwd,
      shell:
        typeof startConfig.shell === 'boolean'
          ? startConfig.shell
          : startConfig.cmd.endsWith('.cmd') || startConfig.cmd.endsWith('.bat'),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: false,
      env,
    });
    const spawnedPid = backendProcess && backendProcess.pid ? backendProcess.pid : null;
    if (spawnedPid) {
      spawnedBackendPids.add(spawnedPid);
    }

    if (backendProcess.stdout) {
      backendProcess.stdout.on('data', (chunk) => {
        try {
          const text = chunk.toString('utf8');
          if (!backendStdoutReady && isNextServerReadyStdout(text)) {
            notifyBackendStdoutReady();
          }
          if (engineLogStream) {
            engineLogStream.write(chunk);
          }
        } catch (e) {}
      });
    }
    if (backendProcess.stderr && engineLogStream) {
      backendProcess.stderr.on('data', (chunk) => {
        try {
          const str = chunk.toString();
          if (str.includes('Bad MAC')) {
            // Suppress continuous Bad MAC session spam to protect disk space
            return;
          }
          engineLogStream.write(chunk);
        } catch (e) {}
      });
    }

    backendProcess.on('error', (err) => {
      const msg = `[Desktop] Failed to spawn web server: ${err?.message || err}\n`;
      console.error(msg);
      if (engineLogStream && engineLogStream.isOpen()) {
        engineLogStream.write(msg);
      } else if (engineLogFile) {
        try {
          fs.appendFileSync(engineLogFile, msg);
        } catch (e) {}
      }
    });

    backendProcess.on('exit', (code, signal) => {
      if (spawnedPid) {
        spawnedBackendPids.delete(spawnedPid);
      }
      const msg = `[Desktop] Web server process exited with code ${code}, signal ${signal}\n`;
      console.warn(msg);
      if (engineLogStream) {
        try {
          engineLogStream.end(msg);
        } catch (e) {}
        if (activeEngineLogStream === engineLogStream) {
          activeEngineLogStream = null;
        }
      } else if (engineLogFile) {
        try {
          fs.appendFileSync(engineLogFile, msg);
        } catch (e) {}
      }
    });

    return false;
  } catch (err) {
    console.error('[Desktop] Critical error in ensureServerStarted:', err);
    return false;
  }
}

// Update splash status text dynamically
function updateSplashStatus(text) {
  for (const win of [splashWindow, mainWindow]) {
    if (win && !win.isDestroyed()) {
      const script = `
        var el = document.getElementById('status-text') || document.getElementById('auto-text');
        if (el) { el.innerText = ${JSON.stringify(text)}; }
      `;
      win.webContents.executeJavaScript(script).catch(() => {});
    }
  }
}

// Embedded instant splash screen HTML (renders in 30ms)
function getSplashHtml() {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <title>Labryo LIMS</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #090d16;
      color: #f8fafc;
      font-family: 'Segoe UI', Tahoma, -apple-system, BlinkMacSystemFont, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      height: 100vh;
      overflow: hidden;
      user-select: none;
      -webkit-app-region: drag;
    }
    .card {
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      padding: 30px;
      border: 1px solid rgba(6, 182, 212, 0.25);
      background: radial-gradient(circle at center top, rgba(15, 23, 42, 0.95), #090d16);
      box-shadow: inset 0 0 30px rgba(6, 182, 212, 0.05);
    }
    .icon-box {
      width: 68px;
      height: 68px;
      margin-bottom: 18px;
      background: rgba(6, 182, 212, 0.12);
      border-radius: 18px;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 1px solid rgba(6, 182, 212, 0.4);
      box-shadow: 0 0 20px rgba(6, 182, 212, 0.25);
      animation: pulse-glow 2.5s infinite ease-in-out;
    }
    @keyframes pulse-glow {
      0%, 100% { box-shadow: 0 0 15px rgba(6, 182, 212, 0.2); transform: scale(1); }
      50% { box-shadow: 0 0 25px rgba(6, 182, 212, 0.45); transform: scale(1.03); }
    }
    .title {
      font-size: 21px;
      font-weight: 800;
      color: #f8fafc;
      letter-spacing: 0.3px;
      margin-bottom: 5px;
    }
    .subtitle {
      font-size: 13px;
      color: #94a3b8;
      margin-bottom: 24px;
    }
    .progress-track {
      width: 280px;
      height: 5px;
      background: #1e293b;
      border-radius: 6px;
      overflow: hidden;
      position: relative;
      margin-bottom: 15px;
    }
    .progress-bar {
      position: absolute;
      top: 0;
      left: 0;
      bottom: 0;
      width: 40%;
      background: linear-gradient(90deg, #06b6d4, #10b981);
      border-radius: 6px;
      animation: indeterminate 1.4s infinite ease-in-out;
    }
    @keyframes indeterminate {
      0% { left: -40%; width: 40%; }
      50% { left: 30%; width: 50%; }
      100% { left: 100%; width: 40%; }
    }
    .status {
      font-size: 12.5px;
      color: #38bdf8;
      font-weight: 600;
      transition: all 0.2s ease;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon-box">
      <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#06b6d4" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
        <path d="m9 12 2 2 4-4"/>
      </svg>
    </div>
    <div class="title">نظام لابريو الطبي (Labryo LIMS)</div>
    <div class="subtitle">نظام إدارة المختبرات الطبية والتشخيص الذكي المتقدم</div>
    <div class="progress-track">
      <div class="progress-bar"></div>
    </div>
    <div class="status" id="status-text">جاري إقلاع محرك النظام المحلي...</div>
  </div>
</body>
</html>`;
}

// Embedded calm auto-connecting screen HTML (used only if an ultra-slow HDD takes > 120s)
function getErrorHtml() {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <title>Labryo LIMS - جاري استكمال التشغيل</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #090d16;
      color: #f8fafc;
      font-family: 'Segoe UI', Tahoma, -apple-system, BlinkMacSystemFont, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      height: 100vh;
      margin: 0;
      overflow: hidden;
      user-select: none;
    }
    .box {
      text-align: center;
      max-width: 480px;
      padding: 36px 30px;
      background: rgba(15, 23, 42, 0.92);
      border-radius: 20px;
      border: 1px solid rgba(6, 182, 212, 0.35);
      box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.7);
    }
    .icon-box {
      width: 72px;
      height: 72px;
      margin: 0 auto 20px;
      background: rgba(6, 182, 212, 0.12);
      border-radius: 18px;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 1px solid rgba(6, 182, 212, 0.35);
    }
    h2 {
      font-size: 20px;
      font-weight: 800;
      color: #f8fafc;
      margin-bottom: 10px;
    }
    p {
      font-size: 13.5px;
      color: #94a3b8;
      line-height: 1.7;
      margin-bottom: 22px;
    }
    .progress-track {
      width: 100%;
      height: 6px;
      background: #1e293b;
      border-radius: 6px;
      overflow: hidden;
      position: relative;
      margin-bottom: 20px;
    }
    .progress-bar {
      position: absolute;
      top: 0;
      left: 0;
      bottom: 0;
      width: 45%;
      background: linear-gradient(90deg, #06b6d4, #10b981);
      border-radius: 6px;
      animation: indeterminate 1.4s infinite ease-in-out;
    }
    @keyframes indeterminate {
      0% { left: -45%; width: 45%; }
      50% { left: 30%; width: 50%; }
      100% { left: 100%; width: 45%; }
    }
    .btn-group {
      display: flex;
      gap: 12px;
      justify-content: center;
    }
    button {
      background: #06b6d4;
      color: #090d16;
      font-weight: 700;
      border: none;
      padding: 12px 30px;
      border-radius: 10px;
      cursor: pointer;
      font-size: 14px;
      transition: all 0.2s ease;
    }
    button:hover {
      background: #22d3ee;
      transform: translateY(-1px);
    }
    .auto-retry-notice {
      margin-top: 18px;
      font-size: 12.5px;
      color: #38bdf8;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
    }
    .dot-pulse {
      width: 8px;
      height: 8px;
      background-color: #38bdf8;
      border-radius: 50%;
      animation: pulse 1.2s infinite ease-in-out;
    }
    @keyframes pulse {
      0%, 100% { opacity: 0.3; transform: scale(0.8); }
      50% { opacity: 1; transform: scale(1.2); }
    }
  </style>
</head>
<body>
  <div class="box">
    <div class="icon-box">
      <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#06b6d4" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
        <path d="m9 12 2 2 4-4"/>
      </svg>
    </div>
    <h2>جاري استكمال تشغيل محرك النظام</h2>
    <p>يتم الآن تهيئة قاعدة البيانات وملفات المختبر لهذا الجهاز. سيفتح النظام تلقائياً فور جاهزيته دون الحاجة لإغلاق النافذة.</p>
    <div class="progress-track">
      <div class="progress-bar"></div>
    </div>
    <div class="btn-group">
      <button id="retry-btn" onclick="doManualRetry()">تنشيط الاتصال الآن</button>
    </div>
    <div class="auto-retry-notice">
      <span class="dot-pulse"></span>
      <span id="auto-text">جاري الفحص والاتصال التلقائي بالمحرك المحلي...</span>
    </div>
  </div>

  <script>
    function doManualRetry() {
      const btn = document.getElementById('retry-btn');
      const txt = document.getElementById('auto-text');
      if (btn) {
        btn.innerText = 'جاري تنشيط المحرك وفتح الواجهة...';
        btn.disabled = true;
      }
      if (txt) {
        txt.innerText = 'جاري إعادة تنشيط المحرك المحلي... يرجى الانتظار لحظات';
      }
      if (window.electronDesktop && typeof window.electronDesktop.retryServer === 'function') {
        window.electronDesktop.retryServer();
      } else {
        window.location.href = 'http://127.0.0.1:${WEB_PORT}/__electron_retry__';
      }
      setTimeout(() => {
        if (btn) {
          btn.innerText = 'تنشيط الاتصال الآن';
          btn.disabled = false;
        }
      }, 4000);
    }

    let autoTimer = setInterval(async () => {
      try {
        let res = await fetch('http://127.0.0.1:${WEB_PORT}/ready', { cache: 'no-store' }).catch(() => null);
        if (!res || !res.ok) {
          res = await fetch('http://127.0.0.1:${WEB_PORT}/health', { cache: 'no-store' }).catch(() => null);
        }
        if (res && res.ok) {
          clearInterval(autoTimer);
          window.location.href = 'http://127.0.0.1:${WEB_PORT}';
        }
      } catch (e) {}
    }, 1000);
  </script>
</body>
</html>`;
}

// LAN Client health check (supports HTTP and HTTPS central servers)
function checkLanHttpHealth(baseUrl, timeoutMs = 2500) {
  return new Promise((resolve) => {
    if (!baseUrl) return resolve(false);
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };

    const probePath = (targetUrl, onFail) => {
      try {
        const parsed = new URL(targetUrl);
        const mod = parsed.protocol === 'https:' ? https : http;
        const req = mod.get(
          {
            hostname: parsed.hostname,
            port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
            path: `${parsed.pathname}${parsed.search}`,
            headers: { 'Cache-Control': 'no-store' },
          },
          (res) => {
            if (res.statusCode >= 200 && res.statusCode < 300) {
              let raw = '';
              res.on('data', (c) => {
                raw += c;
              });
              res.on('end', () => {
                try {
                  const data = JSON.parse(raw);
                  if (data && (data.ready === true || data.status === 'READY' || data.status === 'OK')) {
                    return finish(true);
                  }
                } catch {}
                onFail();
              });
            } else {
              res.resume();
              onFail();
            }
          }
        );
        req.on('error', onFail);
        req.setTimeout(timeoutMs, () => {
          try {
            req.destroy();
          } catch {}
          onFail();
        });
      } catch {
        onFail();
      }
    };

    probePath(`${baseUrl}/ready`, () => {
      probePath(`${baseUrl}/health`, () => finish(false));
    });
  });
}

async function isLanServerReady(baseUrl) {
  const info = normalizeLanServerUrl(baseUrl);
  if (!info) return false;
  const tcpOk = await checkTcpPort(info.port, info.hostname, 600);
  if (!tcpOk) return false;
  return await checkLanHttpHealth(info.url, 2500);
}

function computeDirectedBroadcastIp(ip, netmask) {
  try {
    const ipParts = String(ip || '').split('.').map(Number);
    const maskParts = String(netmask || '').split('.').map(Number);
    if (ipParts.length !== 4 || maskParts.length !== 4) return null;
    if (ipParts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    if (maskParts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const out = ipParts.map((octet, idx) => (octet | (~maskParts[idx] & 0xff)) & 0xff);
    return out.join('.');
  } catch {
    return null;
  }
}

function getLocalLanNetworkInfo() {
  const ips = [];
  const broadcasts = new Set(['255.255.255.255', '127.0.0.1']);
  const prefixes = [];
  const seenPrefixes = new Set();
  try {
    const interfaces = os.networkInterfaces();
    for (const ifaceList of Object.values(interfaces)) {
      for (const iface of ifaceList || []) {
        if (iface && iface.family === 'IPv4' && !iface.internal && iface.address) {
          ips.push(iface.address);
          const parts = iface.address.split('.');
          if (parts.length === 4) {
            const prefix = `${parts[0]}.${parts[1]}.${parts[2]}`;
            if (!seenPrefixes.has(prefix)) {
              seenPrefixes.add(prefix);
              prefixes.push(prefix);
            }
            broadcasts.add(`${prefix}.255`);
            const directed = computeDirectedBroadcastIp(iface.address, iface.netmask);
            if (directed) broadcasts.add(directed);
          }
        }
      }
    }
  } catch {}
  ips.sort((a, b) => lanClientSetupService.rankLanIpCandidate(b) - lanClientSetupService.rankLanIpCandidate(a));
  prefixes.sort(
    (a, b) => lanClientSetupService.rankLanIpCandidate(`${b}.1`) - lanClientSetupService.rankLanIpCandidate(`${a}.1`)
  );
  return { ips, broadcasts: Array.from(broadcasts), prefixes };
}

function resolveOrCreateHostId() {
  if (lanHostId) return lanHostId;
  try {
    const idPath = path.join(app.getPath('userData'), 'lan-host-id.txt');
    if (fs.existsSync(idPath)) {
      const val = fs.readFileSync(idPath, 'utf-8').trim();
      if (val) {
        lanHostId = val;
        return val;
      }
    }
    const generated = `host_${getSafeHostname()}_${Date.now().toString(36)}`;
    writeFileAtomicDurable(idPath, generated, 'utf8');
    lanHostId = generated;
    return generated;
  } catch {
    lanHostId = `host_${getSafeHostname()}`;
    return lanHostId;
  }
}

function scheduleLanDiscoveryRetry() {
  if (isLanClientMode || isQuitting || isShuttingDown || lanDiscoveryServer || lanDiscoveryRetryTimer) return;
  const backoff = [3000, 10000, 30000, 60000];
  const delayMs = backoff[Math.min(lanDiscoveryRetryAttempt, backoff.length - 1)];
  lanDiscoveryRetryAttempt += 1;
  lanDiscoveryRetryTimer = setTimeout(() => {
    lanDiscoveryRetryTimer = null;
    if (!isQuitting && !isShuttingDown && !lanDiscoveryServer) {
      startLanDiscoveryResponder();
    }
  }, delayMs);
  if (typeof lanDiscoveryRetryTimer.unref === 'function') {
    lanDiscoveryRetryTimer.unref();
  }
}

let cachedUdpBeaconSecret = null;
function getHostUdpBeaconSecret() {
  if (cachedUdpBeaconSecret) return cachedUdpBeaconSecret;
  const dataDir = resolveDesktopDataDir();
  cachedUdpBeaconSecret = udpBeaconAuth.resolveOrCreateUdpBeaconSecret(dataDir, {
    aclHelper: windowsAclHelper,
    safeStorage,
    writeFileAtomic: writeFileAtomicDurable,
  });
  return cachedUdpBeaconSecret;
}

function startLanDiscoveryResponder() {
  if (isLanClientMode || lanDiscoveryServer || isQuitting || isShuttingDown) return;
  try {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('error', (err) => {
      console.warn('[Desktop LAN Discovery] Responder socket error (will retry with backoff):', err?.message || err);
      try {
        sock.close();
      } catch {}
      if (lanDiscoveryServer === sock) {
        lanDiscoveryServer = null;
      }
      scheduleLanDiscoveryRetry();
    });
    sock.on('message', (msg, rinfo) => {
      try {
        const text = msg.toString('utf-8').trim();
        if (!text.startsWith('LABRYO_DISCOVER')) return;
        const challengeMatch = /^LABRYO_DISCOVER_V2:([A-Za-z0-9_-]{8,64})$/.exec(text);
        const challenge = challengeMatch ? challengeMatch[1] : '';
        const { ips } = getLocalLanNetworkInfo();
        const signed = udpBeaconAuth.signUdpBeaconPayload(
          {
            serverId: resolveOrCreateHostId(),
            hostname: getSafeHostname(),
            port: WEB_PORT,
            ips,
          },
          getHostUdpBeaconSecret(),
          { challenge }
        );
        const buf = Buffer.from(JSON.stringify(signed), 'utf-8');
        sock.send(buf, 0, buf.length, rinfo.port, rinfo.address);
      } catch {}
    });
    sock.bind(LAN_DISCOVERY_PORT, () => {
      lanDiscoveryRetryAttempt = 0;
      try {
        sock.setBroadcast(true);
      } catch {}
      console.log(`[Desktop LAN Discovery] Signed UDP beacon active on port ${LAN_DISCOVERY_PORT}`);
    });
    lanDiscoveryServer = sock;
  } catch (err) {
    console.warn('[Desktop LAN Discovery] Could not start UDP beacon (scheduling retry):', err?.message || err);
    scheduleLanDiscoveryRetry();
  }
}

function stopLanDiscoveryResponder() {
  if (lanDiscoveryRetryTimer) {
    clearTimeout(lanDiscoveryRetryTimer);
    lanDiscoveryRetryTimer = null;
  }
  lanDiscoveryRetryAttempt = 0;
  if (lanDiscoveryServer) {
    try {
      lanDiscoveryServer.close();
    } catch {}
    lanDiscoveryServer = null;
  }
}

function persistLanClientConfig(patch, options = {}) {
  try {
    const targetPath =
      (desktopRuntimeConfig && desktopRuntimeConfig.configPath) ||
      path.join(app.getPath('userData'), 'lan-client.json');
    let existing = {};
    try {
      if (fs.existsSync(targetPath)) {
        existing = JSON.parse(fs.readFileSync(targetPath, 'utf-8')) || {};
      }
    } catch {}
    // AUD-48: Refuse silent hijacking of pinned serverId / serverFingerprint without explicit user switch
    const guard = udpBeaconAuth.canUpdateLanClientConfig(existing, patch, {
      allowServerSwitch: Boolean(options.allowServerSwitch),
    });
    if (!guard.allowed) {
      console.warn(`[Desktop LAN Client] ${guard.detail || guard.reason}`);
      return false;
    }
    const merged = {
      ...existing,
      mode: 'LAN_CLIENT',
      ...patch,
      lastConnectedAt: new Date().toISOString(),
    };
    writeFileAtomicDurable(targetPath, JSON.stringify(merged, null, 2), 'utf8');
    if (desktopRuntimeConfig) {
      desktopRuntimeConfig.configPath = targetPath;
      if (merged.serverUrl) {
        const norm = normalizeLanServerUrl(merged.serverUrl);
        if (norm) {
          desktopRuntimeConfig.serverUrl = norm.url;
          desktopRuntimeConfig.serverOrigin = norm.origin;
          desktopRuntimeConfig.serverInfo = norm;
          desktopRuntimeConfig.configError = null;
        }
      }
      if (merged.serverHostname) desktopRuntimeConfig.serverHostname = merged.serverHostname;
      if (merged.serverId) desktopRuntimeConfig.serverId = merged.serverId;
      if (merged.serverFingerprint) desktopRuntimeConfig.serverFingerprint = merged.serverFingerprint;
      if (merged.port) desktopRuntimeConfig.port = merged.port;
    }
    return true;
  } catch (err) {
    console.warn('[Desktop LAN Client] Failed persisting updated lan-client.json:', err?.message || err);
    return false;
  }
}

function probeLabryoStatusUrl(candidateUrl, timeoutMs = 800) {
  return new Promise((resolve) => {
    const norm = normalizeLanServerUrl(candidateUrl);
    if (!norm) return resolve(null);
    let settled = false;
    const finish = (val) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    try {
      const mod = norm.protocol === 'https:' ? https : http;
      const req = mod.get(
        {
          hostname: norm.hostname,
          port: norm.port,
          path: '/api/network/status',
          headers: { 'Cache-Control': 'no-store' },
        },
        (res) => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            let raw = '';
            res.on('data', (c) => {
              raw += c;
            });
            res.on('end', () => {
              try {
                const data = JSON.parse(raw);
                if (data && data.success && (data.lanUrl || data.port)) {
                  return finish({ url: norm.url, origin: norm.origin, port: norm.port, status: data });
                }
              } catch {}
              finish(null);
            });
          } else {
            res.resume();
            finish(null);
          }
        }
      );
      req.on('error', () => finish(null));
      req.setTimeout(timeoutMs, () => {
        try {
          req.destroy();
        } catch {}
        finish(null);
      });
    } catch {
      finish(null);
    }
  });
}

function discoverViaUdpBroadcast(timeoutMs = 900) {
  return new Promise((resolve) => {
    const responses = [];
    let sock = null;
    let done = false;
    const challenge = crypto.randomBytes(12).toString('hex');
    const finish = () => {
      if (done) return;
      done = true;
      try {
        if (sock) sock.close();
      } catch {}
      resolve(responses);
    };
    try {
      sock = dgram.createSocket('udp4');
      sock.on('error', finish);
      sock.on('message', (msg, rinfo) => {
        try {
          const parsed = JSON.parse(msg.toString('utf-8'));
          // AUD-48: Verify signed UDP discovery reply (reject spoofed/unsigned/stale/wrong-challenge packets)
          const check = udpBeaconAuth.verifyUdpBeaconPayload(parsed, {
            requireSigned: true,
            expectedChallenge: challenge,
          });
          if (check.valid) {
            responses.push({ ...parsed, fromIp: rinfo.address, signed: true });
          } else {
            console.warn(
              `[Desktop LAN Discovery] Rejected invalid/spoofed UDP beacon from ${rinfo.address}: ${check.reason}`
            );
          }
        } catch {}
      });
      sock.bind(0, () => {
        try {
          sock.setBroadcast(true);
        } catch {}
        const probe = Buffer.from(`LABRYO_DISCOVER_V2:${challenge}`, 'utf-8');
        const { broadcasts } = getLocalLanNetworkInfo();
        for (const target of broadcasts) {
          try {
            sock.send(probe, 0, probe.length, LAN_DISCOVERY_PORT, target);
          } catch {}
        }
      });
      setTimeout(finish, timeoutMs);
    } catch {
      finish();
    }
  });
}

async function discoverLanServerUrl(runtimeCfg, options = {}) {
  const cfg = runtimeCfg || desktopRuntimeConfig || {};
  const port = Number(cfg.port) || 8080;
  const expectedHostname = (cfg.serverHostname || '').trim().toLowerCase();
  const expectedServerId = (cfg.serverId || '').trim();

  const candidateUrls = [];
  if (cfg.serverUrl) candidateUrls.push(cfg.serverUrl);
  if (expectedHostname) {
    candidateUrls.push(`http://${expectedHostname}:${port}`);
    if (!expectedHostname.endsWith('.local')) {
      candidateUrls.push(`http://${expectedHostname}.local:${port}`);
    }
  }
  candidateUrls.push(`http://labryo.local:${port}`);

  // 1. Fast check of direct/hostname candidates
  for (const cand of Array.from(new Set(candidateUrls))) {
    if (await isLanServerReady(cand)) {
      const probed = await probeLabryoStatusUrl(cand, 900);
      if (probed) {
        persistLanClientConfig({
          serverUrl: probed.url,
          serverHostname: probed.status?.hostname || cfg.serverHostname || '',
          serverId: probed.status?.serverId || cfg.serverId || '',
          port: probed.port,
        });
        lanServerUrl = probed.url;
        lanServerOrigin = probed.origin;
        return probed.url;
      }
    }
  }

  // 2. UDP LAN Broadcast Discovery (survives router DHCP IP reassignments)
  const udpServers = await discoverViaUdpBroadcast(950);
  if (udpServers.length > 0) {
    udpServers.sort((a, b) => {
      const score = (item) => {
        if (expectedServerId && item.serverId === expectedServerId) return 3;
        if (expectedHostname && String(item.hostname || '').toLowerCase() === expectedHostname) return 2;
        return 1;
      };
      return score(b) - score(a);
    });
    for (const srv of udpServers) {
      const srvPort = Number(srv.port) || port;
      const ips = [srv.fromIp, ...(Array.isArray(srv.ips) ? srv.ips : [])].filter(Boolean);
      for (const ip of Array.from(new Set(ips))) {
        const candUrl = `http://${ip}:${srvPort}`;
        if (await isLanServerReady(candUrl)) {
          const probed = await probeLabryoStatusUrl(candUrl, 900);
          const resolvedHostname = (probed?.status?.hostname || srv.hostname || cfg.serverHostname || '').trim();
          const resolvedId = (probed?.status?.serverId || cfg.serverId || '').trim();
          persistLanClientConfig({
            serverUrl: candUrl,
            serverHostname: resolvedHostname,
            serverId: resolvedId,
            port: srvPort,
          });
          lanServerUrl = candUrl;
          lanServerOrigin = candUrl;
          console.log(`[Desktop LAN Discovery] Reconnected automatically via UDP -> ${candUrl} (${resolvedHostname})`);
          return candUrl;
        }
      }
    }
  }

  // 3. Bounded /24 subnet sweep fallback (if router/firewall drops UDP broadcast)
  if (!options.skipSubnetSweep) {
    const { prefixes, ips: ownIps } = getLocalLanNetworkInfo();
    const ownSet = new Set(ownIps);
    const hosts = [];
    for (const prefix of prefixes.slice(0, 2)) {
      for (let i = 1; i <= 254; i++) {
        const ip = `${prefix}.${i}`;
        if (!ownSet.has(ip)) hosts.push(ip);
      }
    }

    const batchSize = 48;
    const matches = [];
    for (let i = 0; i < hosts.length; i += batchSize) {
      const batch = hosts.slice(i, i + batchSize);
      const batchResults = await Promise.all(
        batch.map(async (ip) => {
          const open = await checkTcpPort(port, ip, 320);
          if (!open) return null;
          const candUrl = `http://${ip}:${port}`;
          const probed = await probeLabryoStatusUrl(candUrl, 700);
          return probed ? { candUrl, probed } : null;
        })
      );
      for (const hit of batchResults) {
        if (hit) matches.push(hit);
      }
      if (matches.length > 0) break;
    }

    if (matches.length > 0) {
      const exact = matches.find(
        (m) =>
          (expectedServerId && m.probed.status?.serverId === expectedServerId) ||
          (expectedHostname && String(m.probed.status?.hostname || '').toLowerCase() === expectedHostname)
      );
      const chosen = exact || matches[0];
      persistLanClientConfig({
        serverUrl: chosen.candUrl,
        serverHostname: chosen.probed.status?.hostname || cfg.serverHostname || '',
        serverId: chosen.probed.status?.serverId || cfg.serverId || '',
        port: chosen.probed.port,
      });
      lanServerUrl = chosen.candUrl;
      lanServerOrigin = chosen.candUrl;
      console.log(`[Desktop LAN Discovery] Reconnected automatically via subnet scan -> ${chosen.candUrl}`);
      return chosen.candUrl;
    }
  }

  return null;
}

async function syncHostIdentityToConfig(baseUrl) {
  try {
    const probed = await probeLabryoStatusUrl(baseUrl, 1200);
    if (probed && probed.status) {
      persistLanClientConfig({
        serverUrl: probed.url,
        serverHostname: probed.status.hostname || desktopRuntimeConfig?.serverHostname || '',
        serverId: probed.status.serverId || desktopRuntimeConfig?.serverId || '',
        port: probed.port,
      });
    }
  } catch {}
}

function getLanClientSetupFileUrl() {
  return lanClientSetupService.getSetupFileUrl({
    resourcesPath: process.resourcesPath,
  });
}

function isMainWindowShowingLanSetup() {
  try {
    if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.webContents || mainWindow.webContents.isDestroyed()) {
      return false;
    }
    const setupUrl = getLanClientSetupFileUrl();
    const curUrl = String(mainWindow.webContents.getURL() || '');
    if (!curUrl) return false;
    if (curUrl.startsWith('data:')) return true;
    if (!setupUrl) return false;
    return lanClientSetupService.isAllowedLanClientSetupSender({
      isLanClientMode: true,
      senderUrl: curUrl,
      setupFileUrl: setupUrl,
      lanServerOrigin: null,
    });
  } catch {
    return false;
  }
}

async function scanLanServersList(options = {}) {
  const servers = await lanClientSetupService.scanLanServers({
    discoverViaUdpBroadcast,
    probeLabryoStatusUrl,
    checkTcpPort,
    getLocalLanNetworkInfo,
    currentConfig: desktopRuntimeConfig || {},
    includeSubnetSweep: Boolean(options.includeSubnetSweep),
    defaultPort: desktopRuntimeConfig?.port || 8080,
  });
  lanSetupInitialServers = servers;
  return servers;
}

function openLanClientSetupWindow(options = {}) {
  const {
    errorDetail = '',
    initialServers = null,
    manual = false,
    startRecovery = false,
  } = options;

  if (Array.isArray(initialServers)) {
    lanSetupInitialServers = initialServers;
  }
  lanSetupLastError = typeof errorDetail === 'string' ? errorDetail : '';
  isLanSetupManualMode = Boolean(manual);

  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.destroy();
    splashWindow = null;
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  }

  const setupFileUrl = getLanClientSetupFileUrl();
  if (setupFileUrl) {
    mainWindow.loadURL(setupFileUrl);
  } else {
    mainWindow.loadURL(
      'data:text/html;charset=utf-8,' +
        encodeURIComponent(getLanErrorHtml(lanServerUrl, lanSetupLastError || desktopRuntimeConfig?.configError))
    );
  }

  if (!mainWindow.isVisible()) {
    mainWindow.show();
    mainWindow.maximize();
  }
  mainWindow.focus();

  if (startRecovery && !isLanSetupManualMode) {
    startMainProcessRecoveryLoop();
  }
}

async function connectToLanServer(rawInput) {
  const defaultPort = desktopRuntimeConfig?.port || 8080;
  const normalized = lanClientSetupService.normalizeUserServerInput(rawInput, defaultPort);
  if (!normalized) {
    return {
      success: false,
      error: 'صيغة عنوان الخادم غير صالحة. أدخل عنوان IP مثل 192.168.1.100 أو http://192.168.1.100:8080',
    };
  }

  const ready = await isLanServerReady(normalized.url);
  if (!ready) {
    return {
      success: false,
      error: `تعذر الوصول إلى الخادم على (${normalized.url}). تأكد من تشغيل برنامج Labryo على الحاسبة الرئيسية وفتح جدار الحماية.`,
    };
  }

  const probed = await probeLabryoStatusUrl(normalized.url, 1500);
  const resolvedHostname = String(probed?.status?.hostname || normalized.hostname || '').trim();
  const resolvedServerId = String(probed?.status?.serverId || '').trim();
  const resolvedFingerprint = String(probed?.status?.serverFingerprint || '').trim();
  const labName = String(probed?.status?.labIdentity?.labName || '').trim();

  persistLanClientConfig(
    {
      serverUrl: normalized.url,
      serverHostname: resolvedHostname,
      serverId: resolvedServerId,
      ...(resolvedFingerprint ? { serverFingerprint: resolvedFingerprint } : {}),
      port: normalized.port,
    },
    { allowServerSwitch: true }
  );

  lanServerUrl = normalized.url;
  lanServerOrigin = normalized.origin;
  lanSetupLastError = '';
  isLanSetupManualMode = false;

  if (recoveryInterval) {
    clearInterval(recoveryInterval);
    recoveryInterval = null;
  }
  if (typeof trayMenuUpdater === 'function') {
    try {
      trayMenuUpdater();
    } catch {}
  }

  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  }
  mainWindow.loadURL(lanServerUrl);
  if (!mainWindow.isVisible()) {
    mainWindow.show();
    mainWindow.maximize();
  }
  mainWindow.focus();

  appendDesktopLog(`[Desktop LAN Client] Connected to server ${lanServerUrl} (${labName || resolvedHostname || 'LAN'})`);
  return {
    success: true,
    serverUrl: lanServerUrl,
    hostname: resolvedHostname,
    labName,
  };
}

// Embedded LAN Client connectivity error & auto-recovery HTML
function getLanErrorHtml(targetUrl, errorDetail) {
  const safeUrl = escapeHtml(targetUrl || 'غير محدد');
  const safeConfigPath = escapeHtml(
    desktopRuntimeConfig?.configPath || 'userData/lan-client.json'
  );
  const safeDetail = escapeHtml(
    errorDetail ||
      (targetUrl
        ? 'تعذر الوصول إلى الخادم المركزي عبر الشبكة المحلية. تأكد من تشغيل الجهاز الرئيسي واتصال الشبكة.'
        : 'وضع عميل الشبكة (LAN Client) مفعّل ولكن لم يتم ضبط عنوان الخادم (serverUrl).')
  );

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <title>Labryo LIMS - تعذر الاتصال بالخادم المركزي</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #090d16;
      color: #f8fafc;
      font-family: 'Segoe UI', Tahoma, -apple-system, BlinkMacSystemFont, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      height: 100vh;
      margin: 0;
      overflow: hidden;
      user-select: none;
    }
    .box {
      text-align: center;
      max-width: 540px;
      padding: 34px 30px;
      background: rgba(15, 23, 42, 0.94);
      border-radius: 20px;
      border: 1px solid rgba(245, 158, 11, 0.4);
      box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.7);
    }
    .icon-box {
      width: 72px;
      height: 72px;
      margin: 0 auto 18px;
      background: rgba(245, 158, 11, 0.12);
      border-radius: 18px;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 1px solid rgba(245, 158, 11, 0.4);
    }
    h2 { font-size: 20px; font-weight: 800; color: #f8fafc; margin-bottom: 10px; }
    p { font-size: 13.5px; color: #cbd5e1; line-height: 1.7; margin-bottom: 14px; }
    .meta {
      background: rgba(2, 6, 23, 0.7);
      border: 1px solid rgba(148, 163, 184, 0.2);
      border-radius: 10px;
      padding: 10px 14px;
      margin-bottom: 20px;
      font-size: 12.5px;
      color: #38bdf8;
      direction: ltr;
      word-break: break-all;
    }
    .btn-group { display: flex; gap: 12px; justify-content: center; }
    button {
      background: #06b6d4;
      color: #090d16;
      font-weight: 700;
      border: none;
      padding: 12px 28px;
      border-radius: 10px;
      cursor: pointer;
      font-size: 14px;
      transition: all 0.2s ease;
    }
    button:hover { background: #22d3ee; transform: translateY(-1px); }
    button:disabled { opacity: 0.65; cursor: wait; }
    .auto-retry-notice {
      margin-top: 18px;
      font-size: 12.5px;
      color: #38bdf8;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
    }
    .dot-pulse {
      width: 8px;
      height: 8px;
      background-color: #38bdf8;
      border-radius: 50%;
      animation: pulse 1.2s infinite ease-in-out;
    }
    @keyframes pulse {
      0%, 100% { opacity: 0.3; transform: scale(0.8); }
      50% { opacity: 1; transform: scale(1.2); }
    }
  </style>
</head>
<body>
  <div class="box">
    <div class="icon-box">
      <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M5 12.55a11 11 0 0 1 14.08 0"/>
        <path d="M1.42 9a16 16 0 0 1 21.16 0"/>
        <path d="M8.53 16.11a6 6 0 0 1 6.95 0"/>
        <line x1="12" y1="20" x2="12.01" y2="20"/>
      </svg>
    </div>
    <h2>تعذر الاتصال بالخادم المركزي للمختبر</h2>
    <p>${safeDetail}</p>
    <div class="meta">Server: ${safeUrl}<br/>Config: ${safeConfigPath}</div>
    <div class="btn-group">
      <button id="retry-btn" onclick="doLanRetry()">إعادة المحاولة الآن</button>
    </div>
    <div class="auto-retry-notice">
      <span class="dot-pulse"></span>
      <span id="auto-text">جاري المراقبة وإعادة الاتصال التلقائي بالخادم المركزي...</span>
    </div>
  </div>
  <script>
    function doLanRetry() {
      var btn = document.getElementById('retry-btn');
      var txt = document.getElementById('auto-text');
      if (btn) { btn.innerText = 'جاري فحص الاتصال...'; btn.disabled = true; }
      if (txt) { txt.innerText = 'جاري التحقق من توفر الخادم المركزي...'; }
      if (window.electronDesktop && typeof window.electronDesktop.retryServer === 'function') {
        window.electronDesktop.retryServer();
      } else {
        window.location.href = 'http://127.0.0.1/__electron_retry__';
      }
      setTimeout(function() {
        if (btn) { btn.innerText = 'إعادة المحاولة الآن'; btn.disabled = false; }
      }, 3000);
    }
  </script>
</body>
</html>`;
}

function recordAndCheckRestartBudget() {
  const now = Date.now();
  watchdogRestartTimestamps = watchdogRestartTimestamps.filter((t) => now - t < WATCHDOG_WINDOW_MS);
  if (watchdogRestartTimestamps.length >= WATCHDOG_MAX_RESTARTS_PER_WINDOW) {
    return { allowed: false, attemptCount: watchdogRestartTimestamps.length, nextBackoffMs: 60000 };
  }
  watchdogRestartTimestamps.push(now);
  const idx = Math.min(watchdogRestartTimestamps.length - 1, WATCHDOG_BACKOFF_SCHEDULE_MS.length - 1);
  return {
    allowed: true,
    attemptCount: watchdogRestartTimestamps.length,
    nextBackoffMs: WATCHDOG_BACKOFF_SCHEDULE_MS[idx],
  };
}

function showWatchdogHaltDialog() {
  if (watchdogHalted || isQuitting || isShuttingDown) return;
  watchdogHalted = true;
  appendDesktopLog('[Desktop Watchdog] HALTED: Reached 5 restart attempts within 10 minutes; prompting operator.');
  try {
    const parentWin = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    dialog
      .showMessageBox(parentWin, {
        type: 'error',
        title: 'توقف محرك لابريو عن الاستجابة',
        message: 'تعذّر إعادة تشغيل خادم المختبر بعد 5 محاولات متتالية خلال 10 دقائق.',
        detail:
          'تم إيقاف إعادة التشغيل التلقائي لمنع استنزاف موارد الجهاز.\nيمكنك الضغط على «إعادة المحاولة الآن» لتجربة التشغيل مجدداً أو «فتح مجلد السجلات» لفحص ملف engine.log.',
        buttons: ['إعادة المحاولة الآن', 'فتح مجلد السجلات', 'إغلاق التنبيه'],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      })
      .then(async (res) => {
        if (res.response === 0) {
          watchdogRestartTimestamps = [];
          watchdogHalted = false;
          await killBackendProcess({ forRestart: true });
          await ensureServerStarted({ disableCompileCache: true });
          startMainProcessRecoveryLoop();
        } else if (res.response === 1) {
          try {
            const logDir = path.join(app.getPath('userData'), 'logs');
            if (fs.existsSync(logDir)) shell.openPath(logDir);
          } catch {}
        }
      })
      .catch(() => {});
  } catch {}
}

function recoverMainWindowSafely(targetUrl) {
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.destroy();
    splashWindow = null;
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  }
  let currentUrl = '';
  try {
    currentUrl = mainWindow.webContents ? String(mainWindow.webContents.getURL() || '') : '';
  } catch {}
  const isErrorOrBlank =
    !currentUrl ||
    currentUrl === 'about:blank' ||
    currentUrl.startsWith('data:') ||
    (isLanClientMode && !isLanSetupManualMode && isMainWindowShowingLanSetup());
  if (isErrorOrBlank) {
    isLanSetupManualMode = false;
    lanSetupLastError = '';
    mainWindow.loadURL(targetUrl);
  } else {
    // AUD-64: Do NOT force-reload a live page (protects unsaved clinical form inputs);
    // however, if the window landed on a 503 BACKEND_STARTING proxy screen, reload it automatically.
    try {
      mainWindow.webContents
        .executeJavaScript(
          `(function(){
            var isProxyStarting = document.documentElement && document.documentElement.dataset && document.documentElement.dataset.labryoProxyStarting === '1';
            var isRawBackendStartingJson = (document.contentType === 'application/json' || !document.querySelector('#__next')) && document.body && String(document.body.innerText || '').indexOf('BACKEND_STARTING') !== -1;
            if (isProxyStarting || isRawBackendStartingJson) {
              window.location.reload();
              return 'reloaded';
            }
            window.dispatchEvent(new CustomEvent('labryo:server-recovered'));
            return 'nudged';
          })();`
        )
        .catch(() => {});
    } catch {}
  }
  if (!isHiddenBoot && !mainWindow.isVisible()) {
    mainWindow.show();
    mainWindow.maximize();
  }
  if (mainWindow.isVisible()) {
    mainWindow.focus();
  }
}

// Main-process background recovery loop (AUD-64: exponential backoff + 5/10min cap + non-destructive UI recovery)
function startMainProcessRecoveryLoop() {
  if (recoveryInterval || watchdogHalted) return;
  let ticks = 0;
  let nextRespawnAt = Date.now() + Math.max(WATCHDOG_BACKOFF_SCHEDULE_MS[0], 15000);
  let recoveryBusy = false;
  const intervalMs = isLanClientMode ? 2000 : 1000;
  recoveryInterval = setInterval(async () => {
    if (isQuitting) {
      clearInterval(recoveryInterval);
      recoveryInterval = null;
      return;
    }
    if (isRestoreInProgress || recoveryBusy) {
      return;
    }
    recoveryBusy = true;
    ticks++;
    try {
      if (isLanClientMode) {
        if (isLanSetupManualMode) {
          return;
        }
        // Re-check config in case user updated userData/lan-client.json while offline
        const latestCfg = resolveDesktopRuntimeConfig();
        if (latestCfg.serverUrl) {
          desktopRuntimeConfig = latestCfg;
          lanServerUrl = latestCfg.serverUrl;
          lanServerOrigin = latestCfg.serverOrigin;
        }
        let lanOk = lanServerUrl ? await isLanServerReady(lanServerUrl) : false;
        if (!lanOk && (ticks % 3 === 1 || Date.now() - lastDiscoveryRunAt > 6000)) {
          lastDiscoveryRunAt = Date.now();
          const discoveredUrl = await discoverLanServerUrl(desktopRuntimeConfig);
          if (discoveredUrl) {
            lanServerUrl = discoveredUrl;
            lanServerOrigin = discoveredUrl;
            lanOk = true;
          }
        }
        if (lanOk && lanServerUrl) {
          clearInterval(recoveryInterval);
          recoveryInterval = null;
          recoverMainWindowSafely(lanServerUrl);
        }
        return;
      }

      const ready = await isServerReady(WEB_PORT);
      if (ready) {
        clearInterval(recoveryInterval);
        recoveryInterval = null;
        watchdogHalted = false;
        recoverMainWindowSafely(`http://127.0.0.1:${WEB_PORT}`);
        return;
      }

      const now = Date.now();
      if (now < nextRespawnAt) {
        return;
      }

      if (!backendProcess || backendProcess.exitCode !== null) {
        const budget = recordAndCheckRestartBudget();
        if (!budget.allowed) {
          clearInterval(recoveryInterval);
          recoveryInterval = null;
          showWatchdogHaltDialog();
          return;
        }
        nextRespawnAt = now + budget.nextBackoffMs;
        console.warn(
          `[Desktop Recovery] Backend process not running (attempt ${budget.attemptCount}/${WATCHDOG_MAX_RESTARTS_PER_WINDOW}, next backoff ${budget.nextBackoffMs}ms); respawning...`
        );
        await ensureServerStarted({
          forceFallbackPort: budget.attemptCount >= 3,
          disableCompileCache: budget.attemptCount >= 2,
        });
      } else {
        const backendAgeMs = lastBackendSpawnedAt > 0 ? now - lastBackendSpawnedAt : Infinity;
        if (backendProcess.pid && isPidAlive(backendProcess.pid) && backendAgeMs < BACKEND_STARTUP_GRACE_MS) {
          // Give freshly spawned Next.js standalone server full startup grace period before declaring it hung
          nextRespawnAt = lastBackendSpawnedAt + BACKEND_STARTUP_GRACE_MS;
          return;
        }
        const budget = recordAndCheckRestartBudget();
        if (!budget.allowed) {
          clearInterval(recoveryInterval);
          recoveryInterval = null;
          showWatchdogHaltDialog();
          return;
        }
        nextRespawnAt = now + budget.nextBackoffMs;
        console.warn(
          `[Desktop Watchdog] Backend alive but unresponsive (attempt ${budget.attemptCount}/${WATCHDOG_MAX_RESTARTS_PER_WINDOW}, next backoff ${budget.nextBackoffMs}ms); restarting...`
        );
        appendDesktopLog(
          `[Desktop Watchdog] WARN: Hung live backend detected in recovery loop (attempt ${budget.attemptCount}), restarting...`
        );
        await killBackendProcess({ forRestart: true });
        await ensureServerStarted({ disableCompileCache: true });
      }
    } catch (e) {
    } finally {
      recoveryBusy = false;
    }
  }, intervalMs);
}

// Main sequence to poll server and seamlessly transition from splash to main window
async function startAndLoadApp(serverStartPromise = null) {
  if (isStartingUp) {
    console.log('[Desktop] startAndLoadApp already in progress — skipping duplicate startup trigger.');
    if (!isHiddenBoot && splashWindow && !splashWindow.isDestroyed()) {
      try {
        if (!splashWindow.isVisible()) splashWindow.show();
        splashWindow.focus();
      } catch {}
    }
    return;
  }
  isStartingUp = true;
  try {
  tracer.mark('Server Startup Sequence Triggered (T2)');

  if (isLanClientMode) {
    updateSplashStatus('جاري الاتصال بالخادم المركزي عبر الشبكة المحلية...');
    let ready = false;
    let scannedServers = [];
    if (lanServerUrl) {
      const startPollTime = Date.now();
      const maxLanAttempts = 8; // Fast ~2.4s check of last known IP before automatic LAN discovery
      for (let attempt = 0; attempt < maxLanAttempts; attempt++) {
        ready = await isLanServerReady(lanServerUrl);
        if (ready) {
          tracer.mark(`LAN Server Ready on attempt #${attempt} (${Date.now() - startPollTime}ms) (T3)`);
          break;
        }
        await new Promise((r) => setTimeout(r, 300));
      }
    }

    if (!ready) {
      updateSplashStatus('جاري البحث التلقائي عن خادم المختبر في الشبكة (UDP 41234)...');
      scannedServers = await scanLanServersList({ includeSubnetSweep: false });
      const chosenServer = lanClientSetupService.pickAutoConnectServer(scannedServers, desktopRuntimeConfig);
      if (chosenServer && chosenServer.url) {
        persistLanClientConfig({
          serverUrl: chosenServer.url,
          serverHostname: chosenServer.hostname || desktopRuntimeConfig?.serverHostname || '',
          serverId: chosenServer.serverId || desktopRuntimeConfig?.serverId || '',
          port: chosenServer.port || desktopRuntimeConfig?.port || 8080,
        });
        lanServerUrl = chosenServer.url;
        lanServerOrigin = chosenServer.origin || chosenServer.url;
        ready = true;
      } else if (scannedServers.length === 0) {
        const discovered = await discoverLanServerUrl(desktopRuntimeConfig, { skipSubnetSweep: false });
        if (discovered) {
          lanServerUrl = discovered;
          lanServerOrigin = discovered;
          ready = true;
        }
      }
    }

    if (ready && lanServerUrl) {
      syncHostIdentityToConfig(lanServerUrl).catch(() => {});
      if (recoveryInterval) {
        clearInterval(recoveryInterval);
        recoveryInterval = null;
      }
      lanSetupLastError = '';
      isLanSetupManualMode = false;
      if (typeof trayMenuUpdater === 'function') {
        try {
          trayMenuUpdater();
        } catch {}
      }
      updateSplashStatus('تم الاتصال بالخادم المركزي — جاري فتح النظام...');

      if (!mainWindow || mainWindow.isDestroyed()) {
        createMainWindow();
      }

      // Lazy-load updateService only for full desktop builds (never overwrite Thin Client with full server build)
      if (!isThinClientBuild) {
        initializeUpdateService(mainWindow);
      }

      tracer.mark('Navigating Main Window to LAN Server URL (T4)');
      createCoordinatedWindowRevealer({
        win: mainWindow,
        onReveal: (reason) => {
          isPreWarmed = true;
          tracer.mark(`Revealing Main Window (LAN Client TTI - T5 [${reason}])`);
          tracer.summary();
          if (mainWindow && !mainWindow.isDestroyed()) {
            try {
              if (typeof mainWindow.__applyAdaptiveZoom === 'function') {
                mainWindow.__applyAdaptiveZoom('before-reveal');
              }
            } catch {}
            mainWindow.maximize();
            mainWindow.show();
            mainWindow.focus();
          }
          const splashRef = splashWindow;
          splashWindow = null;
          if (splashRef && !splashRef.isDestroyed()) {
            const closeTimer = setTimeout(() => {
              try {
                if (!splashRef.isDestroyed()) splashRef.destroy();
              } catch {}
            }, 60);
            if (typeof closeTimer.unref === 'function') closeTimer.unref();
          }
        },
      });
      mainWindow.loadURL(lanServerUrl);
    } else {
      const setupHint =
        scannedServers.length > 1
          ? `تم العثور على ${scannedServers.length} خوادم في الشبكة — اختر خادم مختبرك للاتصال به:`
          : desktopRuntimeConfig?.configError ||
            (lanServerUrl
              ? `تعذر الاتصال بالخادم (${lanServerUrl}). تأكد من تشغيل الحاسبة الرئيسية أو اختر الخادم من الشبكة:`
              : 'مرحباً بك في عميل لابريو للشبكة المحلية! اختر خادم المختبر من القائمة أو أدخل عنوان IP الحاسبة الرئيسية:');
      openLanClientSetupWindow({
        errorDetail: setupHint,
        initialServers: scannedServers,
        manual: scannedServers.length > 1,
        startRecovery: scannedServers.length === 0,
      });
    }
    return;
  }

  updateSplashStatus('جاري إقلاع محرك النظام المحلي...');
  try {
    const pendingStart = serverStartPromise || activeServerStartPromise;
    if (pendingStart) {
      await pendingStart;
    } else {
      await ensureServerStarted();
    }
  } catch (err) {
    console.error('[Desktop] Error awaiting server start promise:', err);
  }

  // Pre-create the hidden BrowserWindow concurrently while Next.js boots so Chromium renderer init
  // (~400-900ms) overlaps completely with server startup instead of running sequentially afterwards.
  if (!mainWindow || mainWindow.isDestroyed()) {
    try {
      createMainWindow();
      tracer.mark('Main Window Pre-Created Hidden (Overlapped with Backend Boot)');
    } catch (preCreateErr) {
      console.warn('[Desktop] Hidden mainWindow pre-create deferred:', preCreateErr?.message || preCreateErr);
    }
  }

  let ready = false;
  let attempts = 0;
  const pollIntervalMs = 120;
  const maxAttempts = 1000; // 120-second patient startup budget for older HDDs & antivirus scans
  const startPollTime = Date.now();
  let statusStage = 0;
  let stdoutReadyHandled = false;

  while (attempts < maxAttempts) {
    if (backendStdoutReady && !stdoutReadyHandled) {
      stdoutReadyHandled = true;
      tracer.mark(`Server Stdout Ready Signal Received (${Date.now() - startPollTime}ms)`);
      ready = await checkHttpHealth(WEB_PORT, 2500);
      if (ready) {
        tracer.mark(`Server Ready Verified via Stdout Signal (${Date.now() - startPollTime}ms) (T3)`);
        break;
      }
    }

    ready = await isServerReady(WEB_PORT);
    if (ready) {
      tracer.mark(`Server Ready Detected on attempt #${attempts} (${Date.now() - startPollTime}ms) (T3)`);
      break;
    }

    // Immediate self-healing: if backend process crashed or exited prematurely, respawn right away
    if (attempts > 15 && attempts % 25 === 0 && (!backendProcess || backendProcess.exitCode !== null)) {
      console.warn(`[Desktop] Backend process exited prematurely on attempt #${attempts}, self-healing respawn...`);
      stdoutReadyHandled = false;
      await ensureServerStarted({
        forceFallbackPort: attempts >= 50,
        disableCompileCache: true,
      });
    }

    const realElapsed = Date.now() - startPollTime;
    if (statusStage === 0) {
      updateSplashStatus('جاري إقلاع محرك النظام المحلي...');
      statusStage = 1;
    } else if (statusStage === 1 && realElapsed >= 3000) {
      updateSplashStatus('جاري فحص وتأمين قاعدة البيانات...');
      statusStage = 2;
    } else if (statusStage === 2 && realElapsed >= 8000) {
      updateSplashStatus('جاري تحميل واجهات التحاليل والكتالوج...');
      statusStage = 3;
    } else if (statusStage === 3 && realElapsed >= 16000) {
      updateSplashStatus('جاري استكمال إعدادات النظام وتجهيز الواجهة...');
      statusStage = 4;
    } else if (statusStage === 4 && realElapsed >= 28000) {
      updateSplashStatus('جاري تهيئة خدمات النظام للأجهزة... يرجى الانتظار لحظات');
      statusStage = 5;
    } else if (statusStage === 5 && realElapsed >= 45000) {
      updateSplashStatus('جاري إتمام الفحص الأولي لملفات التشغيل...');
      statusStage = 6;
    }

    // Wake immediately when Next.js prints "Ready in" / "Listening on" on stdout; otherwise fall back to pollIntervalMs
    if (!stdoutReadyHandled) {
      await waitForNextReadinessSignal(pollIntervalMs);
    } else {
      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }
    attempts++;
  }

  const appUrl = `http://127.0.0.1:${WEB_PORT}`;

  if (ready) {
    if (recoveryInterval) {
      clearInterval(recoveryInterval);
      recoveryInterval = null;
    }
    updateSplashStatus('اكتمل التجهيز — جاري فتح واجهة النظام...');

    if (!mainWindow || mainWindow.isDestroyed()) {
      createMainWindow();
    }

    // Lazy-load updateService & register updater IPC handlers BEFORE renderer loads
    initializeUpdateService(mainWindow);

    // Kick off non-blocking /api/tests warm-up concurrently with renderer boot so catalog payload cache is hot on first paint
    try {
      http
        .get(`http://127.0.0.1:${WEB_PORT}/api/tests`, (res) => {
          res.resume();
        })
        .on('error', () => {});
    } catch {}

    tracer.mark('Navigating Main Window to App URL (T4)');
    createCoordinatedWindowRevealer({
      win: mainWindow,
      onReveal: (reason) => {
        isPreWarmed = true;
        tracer.mark(`Revealing Main Window (TTI - T5 [${reason}])`);
        tracer.summary();
        if (mainWindow && !mainWindow.isDestroyed() && !isHiddenBoot) {
          try {
            if (typeof mainWindow.__applyAdaptiveZoom === 'function') {
              mainWindow.__applyAdaptiveZoom('before-reveal');
            }
          } catch {}
          mainWindow.maximize();
          mainWindow.show();
          mainWindow.focus();
        }
        const splashRef = splashWindow;
        splashWindow = null;
        if (splashRef && !splashRef.isDestroyed()) {
          if (isHiddenBoot) {
            try {
              splashRef.destroy();
            } catch {}
          } else {
            // Brief 60ms bridge lets Windows DWM composite the painted mainWindow beneath alwaysOnTop splash
            const closeTimer = setTimeout(() => {
              try {
                if (!splashRef.isDestroyed()) splashRef.destroy();
              } catch {}
            }, 60);
            if (typeof closeTimer.unref === 'function') closeTimer.unref();
          }
        }

        // Non-blocking Win7-safe notice when running locally on 32-bit (ia32)
        if (is32BitArch && !isLanClientMode) {
          setTimeout(notify32BitLocalLimitOnce, 1200);
        }

        // Pre-warm hot catalog + primary API routes so V8 compiles route chunks & fills payload caches
        setTimeout(() => {
          try {
            const hotEndpoints = [
              '/api/doctors?lite=1',
              '/api/samples?page=1&limit=1&includeDeltaCheck=false',
              '/api/financials/summary',
              '/api/devices',
            ];
            hotEndpoints.forEach((endpoint, i) => {
              setTimeout(() => {
                if (isQuitting || isShuttingDown) return;
                http
                  .get(`http://127.0.0.1:${WEB_PORT}${endpoint}`, (res) => {
                    res.resume();
                  })
                  .on('error', () => {});
              }, i * 250);
            });
          } catch (e) {}
        }, 400);

        // Pre-warm pooled hidden PDF/Image Electron window ONLY on machines with > 4.5 GB RAM;
        // on 4 GB RAM lab PCs keep it lazy until first print (auto-reclaimed after 5m idle) to prevent swapping.
        const totalMemBytes = typeof os.totalmem === 'function' ? os.totalmem() : 0;
        if (totalMemBytes > 4.5 * 1024 * 1024 * 1024) {
          setTimeout(() => {
            try {
              if (!isQuitting && !isShuttingDown && _electronPdfRenderer) {
                _electronPdfRenderer.preWarm().catch(() => {});
              }
            } catch (e) {}
          }, 12000);
        }

        // Start Medical Device Bridge Daemon on 0.0.0.0:5000 (ASTM E1381/HL7)
        if (deviceBridgeService) {
          setTimeout(() => {
            startDeviceBridgeBestEffort();
          }, 1500);
        }
      },
    });
    mainWindow.loadURL(appUrl);
  } else {
    // Even after 120s, keep main-process auto-recovery polling active so it enters automatically
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.destroy();
      splashWindow = null;
    }
    if (!mainWindow || mainWindow.isDestroyed()) {
      createMainWindow();
    }
    mainWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(getErrorHtml()));
    mainWindow.show();
    mainWindow.maximize();
    startMainProcessRecoveryLoop();
  }
  } finally {
    isStartingUp = false;
  }
}

// Show or restore main window instantly
function showMainWindow() {
  if (isStartingUp && !isPreWarmed) {
    if (!splashWindow || splashWindow.isDestroyed()) {
      createSplashWindow();
    }
    if (splashWindow && !splashWindow.isDestroyed()) {
      if (!splashWindow.isVisible()) splashWindow.show();
      splashWindow.focus();
    }
    return;
  }

  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.destroy();
    splashWindow = null;
  }

  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    startAndLoadApp();
    return;
  }

  if (!isPreWarmed && !mainWindow.webContents.getURL()) {
    createSplashWindow();
    startAndLoadApp();
    return;
  }

  // Self-heal if the hidden/background window ever drifted onto an external page (e.g. GitHub 404)
  try {
    const currentUrl = String(mainWindow.webContents.getURL() || '');
    if (currentUrl && !isAllowedMainWindowUrl(currentUrl)) {
      const recoveryUrl = isLanClientMode && !lanServerUrl ? getLanClientSetupFileUrl() : getTargetBaseUrl();
      console.warn(
        `[Desktop Security] Main window drifted to disallowed URL (${currentUrl.slice(0, 120)}); restoring ${recoveryUrl}`
      );
      appendDesktopLog(`[Desktop Security] Restoring main window from external URL to ${recoveryUrl}`);
      if (recoveryUrl) {
        mainWindow.loadURL(recoveryUrl).catch(() => {});
      }
    }
  } catch {}

  if (!mainWindow.isVisible()) {
    mainWindow.show();
    mainWindow.maximize();
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.focus();
}

// Safe icon resolution functions for production packaging & system tray (ASAR-safe on Windows)
function getTrayIcon() {
  const unpackedAssets = process.resourcesPath
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'assets')
    : '';
  const candidates = [
    ...(unpackedAssets
      ? [
          path.join(unpackedAssets, 'app.ico'),
          path.join(unpackedAssets, 'icon.png'),
          path.join(unpackedAssets, 'tray-icon.png'),
        ]
      : []),
    path.join(process.resourcesPath || '', 'assets', 'app.ico'),
    path.join(process.resourcesPath || '', 'assets', 'icon.png'),
    path.join(process.resourcesPath || '', 'assets', 'tray-icon.png'),
    path.join(__dirname, 'assets', 'app.ico'),
    path.join(__dirname, 'assets', 'icon.png'),
    path.join(__dirname, 'assets', 'tray-icon.png'),
    path.join(findProjectRoot(), 'apps', 'desktop', 'assets', 'app.ico'),
    path.join(findProjectRoot(), 'apps', 'desktop', 'assets', 'icon.png'),
    path.join(findProjectRoot(), 'apps', 'desktop', 'assets', 'tray-icon.png'),
  ];
  for (const p of candidates) {
    if (!p || !fs.existsSync(p)) continue;
    // On Windows, native .ico outside app.asar gives Shell_NotifyIcon the sharpest, crash-free HICON
    if (process.platform === 'win32' && p.toLowerCase().endsWith('.ico') && !p.toLowerCase().includes('app.asar' + path.sep)) {
      const icoImg = nativeImage.createFromPath(p);
      if (!icoImg.isEmpty()) return icoImg;
      return p;
    }
    try {
      const img = nativeImage.createFromBuffer(fs.readFileSync(p));
      if (!img.isEmpty()) {
        return img.resize({ width: 16, height: 16 });
      }
    } catch {}
    const fallback = nativeImage.createFromPath(p);
    if (!fallback.isEmpty()) {
      return fallback.resize({ width: 16, height: 16 });
    }
  }
  return nativeImage.createEmpty();
}

function getWindowIcon() {
  const unpackedAssets = process.resourcesPath
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'assets')
    : '';
  const candidates = [
    ...(unpackedAssets
      ? [path.join(unpackedAssets, 'app.ico'), path.join(unpackedAssets, 'icon.png')]
      : []),
    path.join(process.resourcesPath || '', 'assets', 'app.ico'),
    path.join(process.resourcesPath || '', 'assets', 'icon.png'),
    path.join(__dirname, 'assets', 'app.ico'),
    path.join(__dirname, 'assets', 'icon.png'),
    path.join(findProjectRoot(), 'apps', 'desktop', 'assets', 'app.ico'),
    path.join(findProjectRoot(), 'apps', 'desktop', 'assets', 'icon.png'),
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return undefined;
}

// Windows silent auto-launch configuration (skips Registry write on boot when setting already matches)
function configureAutoLaunch(enable = true) {
  try {
    const desired = Boolean(enable);
    if (typeof app.getLoginItemSettings === 'function') {
      let current = null;
      try {
        current = app.getLoginItemSettings({
          path: process.execPath,
          args: ['--hidden'],
        });
      } catch {
        current = app.getLoginItemSettings();
      }
      if (current && Boolean(current.openAtLogin) === desired) {
        return false;
      }
    }
    app.setLoginItemSettings({
      openAtLogin: desired,
      openAsHidden: true,
      path: process.execPath,
      args: ['--hidden'],
    });
    return true;
  } catch (err) {
    console.error('[Desktop] Failed to configure auto-launch:', err);
    return false;
  }
}

function getDesktopAutoLaunchStatus() {
  const userDataDir = (() => {
    try {
      return app.getPath('userData');
    } catch {
      return '';
    }
  })();
  const defaultEnabled = Boolean(!isLanClientMode && app.isPackaged);
  const pref = windowsAutostart.loadAutostartPreference(userDataDir, defaultEnabled);
  let loginItemEnabled = false;
  try {
    const loginArgs = isLanClientMode ? [] : ['--hidden'];
    const s = app.getLoginItemSettings({ path: process.execPath, args: loginArgs });
    loginItemEnabled = Boolean(s && s.openAtLogin);
  } catch {
    try {
      loginItemEnabled = Boolean(app.getLoginItemSettings().openAtLogin);
    } catch {}
  }
  const taskInstalled =
    !isLanClientMode && process.platform === 'win32' && app.isPackaged
      ? windowsAutostart.isWindowsStartupTaskInstalled()
      : false;
  return {
    enabled: Boolean(pref.enabled),
    configuredByUser: Boolean(pref.configuredByUser),
    mode: taskInstalled ? 'TASK_SCHEDULER' : loginItemEnabled ? 'LOGIN_ITEM' : pref.mode || 'DISABLED',
    taskInstalled,
    loginItemEnabled,
    isPackaged: Boolean(app.isPackaged),
    isLanClientMode: Boolean(isLanClientMode),
  };
}

function setDesktopAutoLaunch(enable, options = {}) {
  const desired = Boolean(enable);
  const userDataDir = (() => {
    try {
      return app.getPath('userData');
    } catch {
      return '';
    }
  })();

  windowsAutostart.cleanupLegacyStartupUrlShortcut();

  let mode = desired ? 'LOGIN_ITEM' : 'DISABLED';
  if (isLanClientMode) {
    // Thin Client uses per-user visible Login Item and NEVER modifies the host server's Task Scheduler job
    if (app.isPackaged || options.allowUnpackagedRegistry) {
      try {
        app.setLoginItemSettings({
          openAtLogin: desired,
          path: process.execPath,
          args: [],
        });
      } catch {}
    }
  } else if (app.isPackaged && process.platform === 'win32') {
    if (desired) {
      const taskRes = windowsAutostart.installWindowsStartupTask({
        exePath: process.execPath,
        delaySeconds: 30,
      });
      if (taskRes.ok) {
        mode = taskRes.mode;
      }
      configureAutoLaunch(true);
    } else {
      windowsAutostart.removeWindowsStartupTask();
      configureAutoLaunch(false);
      mode = 'DISABLED';
    }
  } else if (options.allowUnpackagedRegistry) {
    configureAutoLaunch(desired);
  }

  windowsAutostart.saveAutostartPreference(userDataDir, {
    enabled: desired,
    mode,
    configuredByUser: options.configuredByUser !== false,
  });

  if (typeof trayMenuUpdater === 'function') {
    try {
      trayMenuUpdater();
    } catch {}
  }

  return getDesktopAutoLaunchStatus();
}

function applyPersistedAutoLaunchOnBoot() {
  // Defer Task Scheduler reconciliation asynchronously after cold boot so `schtasks.exe`
  // never blocks Electron's main thread or delays splash/server startup (0ms critical-path cost).
  const runDeferred = async () => {
    if (isQuitting || isShuttingDown) return;
    try {
      windowsAutostart.cleanupLegacyStartupUrlShortcut();
      if (!app.isPackaged) {
        return;
      }
      const userDataDir = (() => {
        try {
          return app.getPath('userData');
        } catch {
          return '';
        }
      })();
      const defaultEnabled = Boolean(!isLanClientMode && app.isPackaged);
      const pref = windowsAutostart.loadAutostartPreference(userDataDir, defaultEnabled);

      if (isLanClientMode) {
        try {
          app.setLoginItemSettings({
            openAtLogin: Boolean(pref.enabled),
            path: process.execPath,
            args: [],
          });
        } catch {}
        return;
      }

      if (pref.enabled) {
        const taskInstalled =
          process.platform === 'win32'
            ? await windowsAutostart.isWindowsStartupTaskInstalledAsync()
            : false;
        if (!taskInstalled && !isQuitting && !isShuttingDown) {
          await windowsAutostart.installWindowsStartupTaskAsync({
            exePath: process.execPath,
            delaySeconds: 30,
          });
        }
        configureAutoLaunch(true);
      } else {
        configureAutoLaunch(false);
      }
    } catch (err) {
      console.warn('[Desktop] Persisted auto-launch check notice:', err?.message || err);
    }
  };

  const timer = setTimeout(() => {
    void runDeferred();
  }, 2500);
  if (typeof timer.unref === 'function') timer.unref();
}

function confirmAndTriggerFullQuit() {
  if (isQuitting || isUpdateInstallQuit) {
    triggerGracefulQuit();
    return;
  }
  const doQuit = () => {
    isQuitting = true;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide();
    }
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.destroy();
      splashWindow = null;
    }
    triggerGracefulQuit();
  };

  if (isLanClientMode) {
    doQuit();
    return;
  }

  try {
    const parentWin = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() ? mainWindow : undefined;
    dialog
      .showMessageBox(parentWin, {
        type: 'warning',
        title: 'تأكيد إغلاق خادم لابريو بالكامل',
        message: 'هل تريد إيقاف خادم المختبر والخروج نهائياً؟',
        detail:
          'سيؤدي الإغلاق الكامل إلى فصل الحواسيب الفرعية على الشبكة المحلية (LAN) وإيقاف استقبال نتائج أجهزة التحليل الطبية حتى يتم تشغيل البرنامج مجدداً.\n\nللإبقاء على الخادم شغّالاً في الخلفية اختر «إبقاء في الخلفية».',
        buttons: ['إبقاء في الخلفية', 'إيقاف الخادم والخروج الكامل'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      .then((res) => {
        if (res.response === 1) {
          doQuit();
        }
      })
      .catch(() => {});
  } catch {
    doQuit();
  }
}

// Initialize system tray with Arabic controls (AUD-22: always active so closing window minimizes cleanly to tray)
function createTray() {
  if (tray) return;

  try {
    const icon = getTrayIcon();
    tray = new Tray(icon);
    tray.setToolTip('Labryo LIMS - نظام إدارة المختبرات الطبية (يعمل في الخلفية)');

    const updateContextMenu = () => {
      let autoLaunch = false;
      try {
        autoLaunch = getDesktopAutoLaunchStatus().enabled;
      } catch (e) {}

      const menuTemplate = [
        {
          label: isLanClientMode
            ? `نظام لابريو (عميل الشبكة: ${lanServerUrl || 'غير متصل'})`
            : `نظام لابريو الطبي (الخادم نشط على المنفذ ${WEB_PORT})`,
          enabled: false,
        },
        { type: 'separator' },
        {
          label: '⚡ فتح واجهة النظام (إظهار فوري)',
          click: () => showMainWindow(),
        },
        ...(isLanClientMode
          ? [
              {
                label: '🌐 البحث / تغيير خادم المختبر...',
                click: () => {
                  openLanClientSetupWindow({
                    errorDetail: '',
                    manual: true,
                    startRecovery: false,
                  });
                },
              },
            ]
          : []),
        { type: 'separator' },
        {
          label: isLanClientMode
            ? '🚀 تشغيل عميل لابريو تلقائياً مع بدء الويندوز'
            : '🚀 التشغيل التلقائي مع بدء الويندوز (بعد انقطاع الكهرباء)',
          type: 'checkbox',
          checked: autoLaunch,
          click: (menuItem) => {
            setDesktopAutoLaunch(menuItem.checked, { configuredByUser: true });
          },
        },
        {
          label: isLanClientMode ? '🔄 إعادة الاتصال بالخادم المركزي' : '🔄 إعادة تشغيل محرك النظام',
          click: async () => {
            if (isLanClientMode) {
              isLanSetupManualMode = false;
              if (lanServerUrl && mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.loadURL(lanServerUrl);
              } else {
                startMainProcessRecoveryLoop();
              }
              return;
            }
            watchdogRestartTimestamps = [];
            watchdogHalted = false;
            await killBackendProcess({ forRestart: true });
            await ensureServerStarted();
            startMainProcessRecoveryLoop();
          },
        },
        ...(!isThinClientBuild
          ? [
              {
                label: '☁️ التحقق من وجود تحديثات...',
                click: () => {
                  initializeUpdateService(mainWindow).checkForUpdates(true);
                },
              },
            ]
          : []),
        { type: 'separator' },
        {
          label: isLanClientMode ? '❌ إغلاق عميل لابريو (Exit)' : '❌ إيقاف الخادم والخروج الكامل (Exit)',
          click: () => {
            confirmAndTriggerFullQuit();
          },
        },
      ];

      const contextMenu = Menu.buildFromTemplate(menuTemplate);

      tray.setContextMenu(contextMenu);
    };

    trayMenuUpdater = updateContextMenu;
    updateContextMenu();

    tray.on('click', () => {
      showMainWindow();
    });

    tray.on('double-click', () => {
      showMainWindow();
    });
  } catch (err) {
    console.error('[Desktop] Failed to create system tray:', err);
  }
}

// Create native frameless instant splash screen window
function createSplashWindow() {
  if (splashWindow && !splashWindow.isDestroyed()) return;

  const winIcon = getWindowIcon();

  splashWindow = new BrowserWindow({
    width: 480,
    height: 310,
    resizable: false,
    frame: false,
    center: true,
    show: true,
    alwaysOnTop: true,
    backgroundColor: '#090d16',
    icon: winIcon,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  splashWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(getSplashHtml()));

  splashWindow.on('closed', () => {
    splashWindow = null;
  });
}

function resolvePrintPageSize(rawUrl, explicitPaperSize) {
  if (
    explicitPaperSize &&
    typeof explicitPaperSize === 'object' &&
    Number.isFinite(Number(explicitPaperSize.width)) &&
    Number.isFinite(Number(explicitPaperSize.height))
  ) {
    const wMm = Number(explicitPaperSize.width);
    const hMm = Number(explicitPaperSize.height);
    if (wMm >= 20 && wMm <= 120 && hMm >= 12 && hMm <= 120) {
      return { width: Math.round(wMm * 1000), height: Math.round(hMm * 1000) };
    }
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.pathname.includes('/barcode')) {
      const w = Number(parsed.searchParams.get('widthMm'));
      const h = Number(parsed.searchParams.get('heightMm'));
      if (Number.isFinite(w) && w >= 20 && w <= 120 && Number.isFinite(h) && h >= 12 && h <= 120) {
        return { width: Math.round(w * 1000), height: Math.round(h * 1000) };
      }
      return { width: 50000, height: 25000 };
    }
    const candidate = String(explicitPaperSize || parsed.searchParams.get('paperSize') || '').toUpperCase().trim();
    if (candidate === 'A5' || candidate === 'A4') {
      return candidate;
    }
    if (parsed.pathname.includes('/receipt')) {
      return 'A5';
    }
  } catch {}
  const fallback = String(explicitPaperSize || '').toUpperCase().trim();
  if (fallback === 'A5' || fallback === 'A4') return fallback;
  return undefined;
}

function buildElectronPrintOptions(rawUrl, printOptions) {
  const opts = printOptions || {};
  const cleanUrl = new URL(rawUrl);
  cleanUrl.searchParams.delete('autoprint');
  const silent = opts.silent !== undefined ? Boolean(opts.silent) : true;

  // Isolated Thermal POS Receipt branch (80mm / 58mm dynamic roll height).
  // Triggered ONLY for /pos-receipt, /api/pos-receipt/test-print, or opts.isThermalReceipt === true.
  // Existing A4/A5 clinical reports, Social Security receipts (/receipt), and Barcode labels (/barcode) are untouched.
  const isThermalReceipt = Boolean(
    opts.isThermalReceipt === true ||
    cleanUrl.pathname.includes('/pos-receipt') ||
    cleanUrl.pathname.includes('/api/pos-receipt/test-print')
  );

  if (isThermalReceipt) {
    const rawWidthCandidate =
      opts.thermalWidthMm !== undefined &&
      opts.thermalWidthMm !== null &&
      String(opts.thermalWidthMm).trim() !== ''
        ? opts.thermalWidthMm
        : cleanUrl.searchParams.get('width');

    let widthMm = 80;
    if (typeof rawWidthCandidate === 'number' && Number.isFinite(rawWidthCandidate) && rawWidthCandidate > 0) {
      widthMm = Math.max(48, Math.min(88, Math.round(rawWidthCandidate)));
    } else if (typeof rawWidthCandidate === 'string' && rawWidthCandidate.trim() !== '') {
      const cleanedWidth = rawWidthCandidate.trim().toLowerCase();
      if (cleanedWidth === '58mm' || cleanedWidth === '58') {
        widthMm = 58;
      } else if (cleanedWidth === '80mm' || cleanedWidth === '80') {
        widthMm = 80;
      } else {
        const parsedWidth = Number(cleanedWidth.replace(/mm$/i, '').trim());
        if (Number.isFinite(parsedWidth) && parsedWidth > 0) {
          widthMm = Math.max(48, Math.min(88, Math.round(parsedWidth)));
        }
      }
    }

    const rawCopies =
      opts.copies !== undefined && opts.copies !== null && opts.copies !== ''
        ? Number(opts.copies)
        : 1;
    const copies = Number.isFinite(rawCopies)
      ? Math.max(1, Math.min(3, Math.trunc(rawCopies)))
      : 1;

    const electronMajor = parseInt(String(process?.versions?.electron || '').split('.')[0], 10);
    const canUseDriverDefaultPageSize = Number.isFinite(electronMajor) && electronMajor >= 41;

    const electronPrintOpts = {
      silent,
      printBackground: true,
      deviceName: opts.deviceName || '',
      margins: { marginType: 'custom', top: 0, bottom: 0, left: 0, right: 0 },
      landscape: false,
      ...(canUseDriverDefaultPageSize ? { usePrinterDefaultPageSize: true } : {}),
    };

    const viewportSize = {
      width: Math.round((widthMm / 25.4) * 96),
      height: 600,
    };

    return {
      cleanUrl: cleanUrl.toString(),
      silent,
      isBarcodePrint: false,
      isThermalReceipt: true,
      thermalCopies: copies,
      electronPrintOpts,
      viewportSize,
      autoMeasureThermalHeight: {
        widthMm,
        minHeightMm: 45,
        maxHeightMm: 2000,
      },
    };
  }

  const resolvedPageSize = resolvePrintPageSize(
    cleanUrl.toString(),
    opts.pageSizeMm || opts.paperSize
  );
  const isBarcodePrint = Boolean(
    cleanUrl.pathname.includes('/barcode') ||
    (opts.pageSizeMm && typeof opts.pageSizeMm === 'object')
  );

  const electronPrintOpts = {
    silent,
    printBackground: true,
    deviceName: opts.deviceName || '',
    margins: { marginType: 'none' },
  };

  let effectiveBarcodePageSize =
    isBarcodePrint &&
    resolvedPageSize &&
    typeof resolvedPageSize === 'object' &&
    Number.isFinite(resolvedPageSize.width) &&
    Number.isFinite(resolvedPageSize.height)
      ? { width: resolvedPageSize.width, height: resolvedPageSize.height }
      : null;

  if (isBarcodePrint) {
    const rawDriverMode = String(
      opts.barcodeDriverMode || cleanUrl.searchParams.get('driverMode') || 'AUTO_EXACT'
    )
      .trim()
      .toUpperCase();
    const barcodeDriverMode =
      rawDriverMode === 'FORCE_LANDSCAPE' || rawDriverMode === 'USE_DRIVER_DEFAULTS'
        ? rawDriverMode
        : 'AUTO_EXACT';

    const rawRotation = Number(
      opts.barcodeRotationDeg !== undefined
        ? opts.barcodeRotationDeg
        : cleanUrl.searchParams.get('rotation')
    );
    const barcodeRotationDeg =
      rawRotation === 90 || rawRotation === 180 || rawRotation === 270 ? rawRotation : 0;

    if (
      effectiveBarcodePageSize &&
      (barcodeRotationDeg === 90 || barcodeRotationDeg === 270) &&
      effectiveBarcodePageSize.width > effectiveBarcodePageSize.height
    ) {
      effectiveBarcodePageSize = {
        width: effectiveBarcodePageSize.height,
        height: effectiveBarcodePageSize.width,
      };
    }

    if (barcodeDriverMode === 'USE_DRIVER_DEFAULTS') {
      electronPrintOpts.margins = { marginType: 'custom', top: 0, bottom: 0, left: 0, right: 0 };
      const electronMajor = parseInt(String(process?.versions?.electron || '').split('.')[0], 10);
      if (Number.isFinite(electronMajor) && electronMajor >= 41) {
        electronPrintOpts.usePrinterDefaultPageSize = true;
      }
    } else if (barcodeDriverMode === 'FORCE_LANDSCAPE') {
      electronPrintOpts.scaleFactor = 100;
      electronPrintOpts.landscape = true;
      if (effectiveBarcodePageSize) {
        electronPrintOpts.pageSize = {
          width: Math.min(effectiveBarcodePageSize.width, effectiveBarcodePageSize.height),
          height: Math.max(effectiveBarcodePageSize.width, effectiveBarcodePageSize.height),
        };
      }
    } else {
      electronPrintOpts.scaleFactor = 100;
      electronPrintOpts.landscape = false;
      if (effectiveBarcodePageSize) {
        electronPrintOpts.pageSize = effectiveBarcodePageSize;
      }
    }
  } else if (resolvedPageSize) {
    electronPrintOpts.pageSize = resolvedPageSize;
  }

  let viewportSize = null;
  if (effectiveBarcodePageSize) {
    const pxPerMm = 96 / 25.4;
    viewportSize = {
      width: Math.max(
        120,
        Math.min(Math.ceil((effectiveBarcodePageSize.width / 1000) * pxPerMm), 1600)
      ),
      height: Math.max(
        80,
        Math.min(Math.ceil((effectiveBarcodePageSize.height / 1000) * pxPerMm), 1600)
      ),
    };
  }

  return {
    cleanUrl: cleanUrl.toString(),
    silent,
    isBarcodePrint,
    electronPrintOpts,
    viewportSize,
  };
}

async function waitForPrintContentReady(win) {
  if (!win || win.isDestroyed()) return;
  try {
    await win.webContents.executeJavaScript(`
      new Promise(function(resolve) {
        var settled = false;
        var finish = function() {
          if (settled) return;
          settled = true;
          setTimeout(resolve, 90);
        };
        setTimeout(finish, 1800);
        var fontsPromise = (document.fonts && document.fonts.ready)
          ? document.fonts.ready.catch(function() {})
          : Promise.resolve();
        var imgs = Array.prototype.slice.call(document.images || []);
        var imgPromises = imgs.map(function(img) {
          if (img.complete) return Promise.resolve();
          return new Promise(function(res) {
            img.addEventListener('load', res, { once: true });
            img.addEventListener('error', res, { once: true });
          });
        });
        Promise.all([fontsPromise].concat(imgPromises)).then(finish).catch(finish);
      })
    `);
  } catch {}
}

function restoreMainWindowFocus() {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      if (mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.focus();
      }
    }
  } catch (err) {
    console.warn('[Desktop] restoreMainWindowFocus notice:', err?.message || err);
  }
}

function resolveRendererAllowOrigin(rawUrl) {
  if (isLanClientMode && lanServerOrigin) {
    return lanServerOrigin;
  }
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    ) {
      return parsed.origin;
    }
  } catch {}
  return getTargetBaseUrl();
}

async function resolveSessionCookieHeader(targetUrl, sourceSession = null) {
  try {
    const sess =
      sourceSession ||
      (mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents?.session : null);
    if (!sess || !sess.cookies || typeof sess.cookies.get !== 'function') return '';
    const cookies = await sess.cookies.get({ url: targetUrl });
    if (!Array.isArray(cookies) || cookies.length === 0) return '';
    return cookies
      .filter((c) => c && typeof c.name === 'string' && c.name && typeof c.value === 'string')
      .map((c) => `${c.name.replace(/[\r\n;=]/g, '')}=${c.value.replace(/[\r\n;]/g, '')}`)
      .filter((pair) => pair.indexOf('=') > 0)
      .join('; ');
  } catch {
    return '';
  }
}

async function executeSilentPrint(rawUrl, printOptions, sourceSession = null) {
  const {
    cleanUrl,
    silent,
    thermalCopies,
    electronPrintOpts,
    viewportSize,
    autoMeasureThermalHeight,
  } = buildElectronPrintOptions(rawUrl, printOptions);
  const rawDeviceToken =
    printOptions && typeof printOptions.deviceToken === 'string' ? printOptions.deviceToken.trim() : '';
  const safeDeviceToken = /^lab_[0-9a-f]{48}$/.test(rawDeviceToken) ? rawDeviceToken : '';

  // Reuse pooled hidden BrowserWindow for fast silent printing (avoids spawning/destroying a Chromium renderer per print)
  if (silent) {
    try {
      const renderer = getElectronPdfRenderer();
      const cookieHeader = await resolveSessionCookieHeader(cleanUrl, sourceSession);
      const printResult = await renderer.printUrl(cleanUrl, electronPrintOpts, {
        allowOrigin: resolveRendererAllowOrigin(cleanUrl),
        viewportSize,
        cookieHeader,
        ...(safeDeviceToken ? { deviceToken: safeDeviceToken } : {}),
        ...(thermalCopies ? { thermalCopies } : {}),
        ...(autoMeasureThermalHeight ? { autoMeasureThermalHeight } : {}),
      });
      if (!printResult || !printResult.success) {
        const errText = printResult?.error || printResult?.failureReason || 'unknown';
        console.warn('[Desktop Print] Silent print failed:', cleanUrl, errText);
        appendDesktopLog(`[Desktop Print] Silent print failed (${errText}): ${cleanUrl}`);
      }
      return printResult;
    } catch (err) {
      const msg = err?.message || 'Print failed';
      console.warn('[Desktop Print] Silent print exception:', msg);
      appendDesktopLog(`[Desktop Print] Silent print exception: ${msg}`);
      return { success: false, error: msg };
    } finally {
      restoreMainWindowFocus();
    }
  }

  // Interactive print dialog (silent === false) uses an ephemeral window so user dialog wait never blocks background renders
  const printWin = new BrowserWindow({
    show: false,
    ...(viewportSize ? { width: viewportSize.width, height: viewportSize.height, useContentSize: true } : {}),
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
  });

  let closed = false;
  const closeSafely = () => {
    if (closed) return;
    closed = true;
    try {
      if (!printWin.isDestroyed()) printWin.close();
    } catch {}
    restoreMainWindowFocus();
  };

  try {
    const cookieHeader = await resolveSessionCookieHeader(cleanUrl, sourceSession);
    const {
      measureThermalReceiptPageSize,
      inspectThermalReceiptDom,
      buildAuthExtraHeaders,
      supportsUsePrinterDefaultPageSize,
    } = require('./services/electronPdfRenderer');
    const extraHeaders = buildAuthExtraHeaders(cookieHeader, safeDeviceToken);
    if (extraHeaders) {
      await printWin.loadURL(cleanUrl, { extraHeaders });
    } else {
      await printWin.loadURL(cleanUrl);
    }
    if (autoMeasureThermalHeight && printWin.webContents && typeof printWin.webContents.setZoomFactor === 'function') {
      try {
        printWin.webContents.setZoomFactor(1);
      } catch {}
    }
    await waitForPrintContentReady(printWin);

    if (printWin.isDestroyed()) {
      return { success: false, error: 'Print window closed unexpectedly' };
    }

    let effectivePrintOpts = electronPrintOpts;
    if (autoMeasureThermalHeight) {
      const domCheck = await inspectThermalReceiptDom(printWin);
      if (!domCheck.ok) {
        closeSafely();
        return {
          success: false,
          failureReason: 'thermal_content_invalid',
          error: domCheck.error || 'تعذر تحميل محتوى الفاتورة الحرارية من الخادم.',
        };
      }
      if (!supportsUsePrinterDefaultPageSize()) {
        const measuredPageSize = await measureThermalReceiptPageSize(
          printWin,
          autoMeasureThermalHeight,
          domCheck.heightPx
        );
        if (measuredPageSize) {
          effectivePrintOpts = {
            ...electronPrintOpts,
            pageSize: measuredPageSize,
          };
          delete effectivePrintOpts.usePrinterDefaultPageSize;
        }
      }
    }

    // AUD-108: Enforce safety timeout & closed guard so interactive print dialogs never leak hidden BrowserWindows
    const INTERACTIVE_PRINT_TIMEOUT_MS = 120000;
    return await new Promise((resolve) => {
      let settled = false;
      let timeoutHandle = null;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        if (timeoutHandle) clearTimeout(timeoutHandle);
        closeSafely();
        resolve(result);
      };

      timeoutHandle = setTimeout(() => {
        finish({ success: false, failureReason: 'print_dialog_timeout' });
      }, INTERACTIVE_PRINT_TIMEOUT_MS);
      if (typeof timeoutHandle.unref === 'function') timeoutHandle.unref();

      printWin.once('closed', () => {
        finish({ success: false, failureReason: 'print_window_closed' });
      });

      try {
        printWin.webContents.print(effectivePrintOpts, (success, failureReason) => {
          finish({ success: Boolean(success), failureReason: failureReason || '' });
        });
      } catch (printErr) {
        finish({ success: false, error: printErr?.message || 'Print invocation failed' });
      }
    });
  } catch (err) {
    closeSafely();
    return { success: false, error: err?.message || 'Print failed' };
  } finally {
    closeSafely();
  }
}

// Create silent main window (initially hidden until content is ready)
function createMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) return;

  const winIcon = getWindowIcon();

  let primaryWorkArea = { width: 1360, height: 860 };
  try {
    const primaryDisplay = screen.getPrimaryDisplay();
    if (primaryDisplay && primaryDisplay.workAreaSize) {
      primaryWorkArea = primaryDisplay.workAreaSize;
    }
  } catch {}

  const safeBounds = displayScaleHelper.computeSafeWindowBounds(primaryWorkArea.width, primaryWorkArea.height);
  let zoomPrefPath = '';
  try {
    zoomPrefPath = path.join(app.getPath('userData'), 'display-zoom.json');
  } catch {}
  let zoomPreference = displayScaleHelper.loadZoomPreference(zoomPrefPath);
  let adaptiveZoomTimer = null;

  mainWindow = new BrowserWindow({
    width: safeBounds.width,
    height: safeBounds.height,
    minWidth: safeBounds.minWidth,
    minHeight: safeBounds.minHeight,
    title: isLanClientMode
      ? 'Labryo LIMS — عميل الشبكة المحلي (Thin Client)'
      : 'Labryo (لابريو) - نظام إدارة المختبرات الطبية والتشخيص الذكي',
    backgroundColor: resolveMainWindowBackgroundColor(),
    autoHideMenuBar: true,
    show: false,
    icon: winIcon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: true,
      spellcheck: false,
    },
  });

  const applyAdaptiveMainWindowZoom = (reason) => {
    try {
      if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.webContents || mainWindow.webContents.isDestroyed()) {
        return;
      }

      let availWidth = 0;
      let availHeight = 0;

      if (mainWindow.isVisible() && !mainWindow.isMinimized()) {
        const contentSize = mainWindow.getContentSize();
        if (Array.isArray(contentSize) && contentSize[0] > 200 && contentSize[1] > 200) {
          availWidth = contentSize[0];
          availHeight = contentSize[1];
        }
      }

      if (availWidth <= 0 || availHeight <= 0) {
        let display = null;
        try {
          display = screen.getDisplayMatching(mainWindow.getBounds());
        } catch {
          display = screen.getPrimaryDisplay();
        }
        const wa = (display && display.workAreaSize) || primaryWorkArea;
        availWidth = wa.width;
        // Account for standard Windows title bar height (~32px) before window is maximized/visible
        availHeight = Math.max(300, wa.height - 32);
      }

      const targetZoom = displayScaleHelper.resolveEffectiveZoom({
        availWidth,
        availHeight,
        userZoomOverride: zoomPreference.mode === 'manual' ? zoomPreference.zoomFactor : null,
      });

      const currentZoom = mainWindow.webContents.getZoomFactor();
      if (!Number.isFinite(currentZoom) || Math.abs(currentZoom - targetZoom) >= 0.005) {
        mainWindow.webContents.setZoomFactor(targetZoom);
        appendDesktopLog(
          `[Desktop] Adaptive zoom applied (${reason}): area=${availWidth}x${availHeight} mode=${zoomPreference.mode} zoom=${targetZoom}`
        );
      }
    } catch (err) {
      console.warn('[Desktop] Adaptive zoom skipped:', err?.message || err);
    }
  };

  const scheduleAdaptiveZoom = (reason, delayMs = 75) => {
    if (adaptiveZoomTimer) clearTimeout(adaptiveZoomTimer);
    adaptiveZoomTimer = setTimeout(() => {
      adaptiveZoomTimer = null;
      applyAdaptiveMainWindowZoom(reason);
    }, delayMs);
  };
  mainWindow.__applyAdaptiveZoom = applyAdaptiveMainWindowZoom;

  // Enforce adaptive zoom across navigations, loads, resizes, and display DPI changes
  mainWindow.webContents.on('dom-ready', () => applyAdaptiveMainWindowZoom('dom-ready'));
  mainWindow.webContents.on('did-finish-load', () => applyAdaptiveMainWindowZoom('did-finish-load'));
  mainWindow.webContents.on('did-navigate', (_event, navigatedUrl) => {
    applyAdaptiveMainWindowZoom('did-navigate');
    if (
      navigatedUrl &&
      !isAllowedMainWindowUrl(navigatedUrl) &&
      !isQuitting &&
      !isShuttingDown &&
      mainWindow &&
      !mainWindow.isDestroyed()
    ) {
      const recoveryUrl = isLanClientMode && !lanServerUrl ? getLanClientSetupFileUrl() : getTargetBaseUrl();
      console.warn(
        `[Desktop Security] Main window navigated outside app origin (${String(navigatedUrl).slice(0, 120)}); restoring ${recoveryUrl}`
      );
      appendDesktopLog(`[Desktop Security] Restoring main window after external did-navigate to ${recoveryUrl}`);
      if (recoveryUrl) {
        mainWindow.loadURL(recoveryUrl).catch(() => {});
      }
    }
  });
  mainWindow.on('ready-to-show', () => applyAdaptiveMainWindowZoom('ready-to-show'));
  mainWindow.on('maximize', () => scheduleAdaptiveZoom('maximize', 40));
  mainWindow.on('unmaximize', () => scheduleAdaptiveZoom('unmaximize', 40));
  mainWindow.on('enter-full-screen', () => scheduleAdaptiveZoom('enter-fullscreen', 40));
  mainWindow.on('leave-full-screen', () => scheduleAdaptiveZoom('leave-fullscreen', 40));
  mainWindow.on('resize', () => scheduleAdaptiveZoom('resize', 80));
  mainWindow.on('moved', () => scheduleAdaptiveZoom('moved', 100));

  const handleDisplayMetricsChanged = () => scheduleAdaptiveZoom('display-metrics-changed', 100);
  try {
    screen.on('display-metrics-changed', handleDisplayMetricsChanged);
  } catch {}

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      const isHttpProtocol = parsed.protocol === 'http:' || parsed.protocol === 'https:';
      const isAllowedOrigin =
        isHttpProtocol &&
        (parsed.hostname === '127.0.0.1' ||
          parsed.hostname === 'localhost' ||
          (isLanClientMode && lanServerOrigin && parsed.origin === lanServerOrigin));
      const isPosReceiptPath =
        parsed.pathname.includes('/pos-receipt') ||
        parsed.pathname.includes('/api/pos-receipt/test-print');
      if (isAllowedOrigin && isPosReceiptPath) {
        const wantsAutoprint =
          parsed.searchParams.get('autoprint') === '1' ||
          parsed.searchParams.get('autoprint') === 'true';
        if (wantsAutoprint) {
          executeSilentPrint(url, { silent: true, isThermalReceipt: true }).catch(() => {});
          return { action: 'deny' };
        }
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 460,
            height: 760,
            autoHideMenuBar: true,
            backgroundColor: '#e2e8f0',
            webPreferences: {
              sandbox: true,
              contextIsolation: true,
              nodeIntegration: false,
            },
          },
        };
      }
      if (isAllowedOrigin && (parsed.pathname.includes('/print') || parsed.pathname.includes('/receipt') || parsed.pathname.includes('/barcode'))) {
        executeSilentPrint(url, { silent: true }).catch(() => {});
        return { action: 'deny' };
      }
    } catch (e) {}

    const safeExternalUrl = parseAllowedExternalUrl(url);
    if (safeExternalUrl) {
      shell.openExternal(safeExternalUrl);
    } else {
      console.warn('[Desktop Security] Blocked disallowed window.open URL:', String(url || '').slice(0, 120));
    }
    return { action: 'deny' };
  });

  const handleDisallowedMainNavigation = (event, url, sourceEvent) => {
    if (isAllowedMainWindowUrl(url)) {
      return false;
    }
    event.preventDefault();
    const safeExternalUrl = parseAllowedExternalUrl(url);
    if (safeExternalUrl) {
      appendDesktopLog(
        `[Desktop Navigation] Opening external URL in system browser (${sourceEvent}): ${safeExternalUrl.slice(0, 160)}`
      );
      Promise.resolve(shell.openExternal(safeExternalUrl)).catch(() => {});
    } else {
      console.warn(`[Desktop Security] Blocked disallowed ${sourceEvent} URL:`, String(url || '').slice(0, 120));
      appendDesktopLog(`[Desktop Security] Blocked disallowed ${sourceEvent} URL: ${String(url || '').slice(0, 120)}`);
    }
    return true;
  };

  // Intercept fallback retry navigation from data: URL if preload wasn't used,
  // and strictly prevent external navigations from hijacking the main application window.
  mainWindow.webContents.on('will-navigate', async (event, url) => {
    if (url && url.includes('__electron_retry__')) {
      event.preventDefault();
      if (isLanClientMode) {
        desktopRuntimeConfig = resolveDesktopRuntimeConfig();
        lanServerUrl = desktopRuntimeConfig.serverUrl;
        lanServerOrigin = desktopRuntimeConfig.serverOrigin;
        let readyNow = lanServerUrl ? await isLanServerReady(lanServerUrl) : false;
        if (!readyNow) {
          const discovered = await discoverLanServerUrl(desktopRuntimeConfig);
          if (discovered) {
            lanServerUrl = discovered;
            lanServerOrigin = discovered;
            readyNow = true;
          }
        }
        if (readyNow && lanServerUrl) {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.loadURL(lanServerUrl);
          }
          return;
        }
        startMainProcessRecoveryLoop();
        return;
      }
      if (!backendProcess || backendProcess.exitCode !== null) {
        await ensureServerStarted({ disableCompileCache: true });
      }
      startMainProcessRecoveryLoop();
      return;
    }

    handleDisallowedMainNavigation(event, url, 'will-navigate');
  });

  // Also intercept HTTP 302/307 redirects to external hosts (e.g. /api/network/shortcut?format=thin_client -> GitHub)
  // so the system browser handles external downloads while the Labryo window stays on the app.
  mainWindow.webContents.on('will-redirect', (event, url, _isInPlace, isMainFrame) => {
    if (isMainFrame === false) return;
    handleDisallowedMainNavigation(event, url, 'will-redirect');
  });

  // Self-heal if page navigation ever fails due to transient startup delay or LAN disconnect
  mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return; // Ignore aborted loads
    if (isLanClientMode) {
      if (validatedURL && !validatedURL.startsWith('data:') && !validatedURL.startsWith('file:')) {
        console.warn(`[Desktop LAN Client] Main frame failed to load ${validatedURL} (${errorCode}: ${errorDescription}), activating LAN recovery...`);
        openLanClientSetupWindow({
          errorDetail: `انقطع الاتصال بالخادم (${lanServerUrl || validatedURL}): ${errorDescription || 'تعذر الوصول عبر الشبكة'}. جاري محاولة إعادة الاتصال تلقائياً أو يمكنك اختيار خادم آخر:`,
          manual: false,
          startRecovery: true,
        });
      }
      return;
    }
    if (validatedURL && validatedURL.startsWith('http://127.0.0.1')) {
      console.warn(`[Desktop] Main frame failed to load (${errorCode}), activating auto-recovery...`);
      mainWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(getErrorHtml()));
      startMainProcessRecoveryLoop();
    }
  });

  // Self-heal if main frame received a 503 BACKEND_STARTING / proxy-starting response (which does not emit did-fail-load)
  mainWindow.webContents.on('did-finish-load', () => {
    if (isLanClientMode || isQuitting || isShuttingDown || !mainWindow || mainWindow.isDestroyed()) return;
    try {
      const currentUrl = String(mainWindow.webContents.getURL() || '');
      if (!currentUrl.startsWith('http://127.0.0.1')) return;
      mainWindow.webContents
        .executeJavaScript(
          `(function(){
            var isProxyStarting = document.documentElement && document.documentElement.dataset && document.documentElement.dataset.labryoProxyStarting === '1';
            var isRawBackendStartingJson = (document.contentType === 'application/json' || !document.querySelector('#__next')) && document.body && String(document.body.innerText || '').indexOf('BACKEND_STARTING') !== -1;
            return Boolean(isProxyStarting || isRawBackendStartingJson);
          })();`
        )
        .then((isStuckOnBackendStarting) => {
          if (isStuckOnBackendStarting) {
            console.warn('[Desktop] Main frame loaded BACKEND_STARTING screen; activating main-process recovery loop...');
            startMainProcessRecoveryLoop();
          }
        })
        .catch(() => {});
    } catch {}
  });

  // Live Dev Mode & Display Zoom Keyboard Shortcuts (F5/Ctrl+R hard refresh, Ctrl+Shift+R full cache purge + refresh, F12 DevTools, Ctrl +/-/0 Zoom)
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown') {
      if (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r')) {
        event.preventDefault();
        if (input.shift) {
          const targetSession = mainWindow?.webContents?.session || (session && session.defaultSession) || null;
          Promise.resolve(rendererCacheGuard.clearRendererCaches(targetSession, { logger: appendDesktopLog }))
            .catch(() => {})
            .finally(() => {
              if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
                mainWindow.webContents.reloadIgnoringCache();
              }
            });
        } else {
          mainWindow.webContents.reloadIgnoringCache();
        }
      } else if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
        if (!app.isPackaged || process.env.LABRYO_ALLOW_DEVTOOLS === '1') {
          mainWindow.webContents.toggleDevTools();
        } else {
          event.preventDefault();
        }
      } else if (input.control && !input.alt) {
        const k = input.key;
        const c = input.code;
        if (k === '+' || k === '=' || c === 'Equal' || c === 'NumpadAdd') {
          event.preventDefault();
          const nextZoom = displayScaleHelper.stepManualZoom(mainWindow.webContents.getZoomFactor(), 1);
          zoomPreference = { mode: 'manual', zoomFactor: nextZoom };
          displayScaleHelper.saveZoomPreference(zoomPrefPath, zoomPreference);
          mainWindow.webContents.setZoomFactor(nextZoom);
        } else if (k === '-' || k === '_' || c === 'Minus' || c === 'NumpadSubtract') {
          event.preventDefault();
          const nextZoom = displayScaleHelper.stepManualZoom(mainWindow.webContents.getZoomFactor(), -1);
          zoomPreference = { mode: 'manual', zoomFactor: nextZoom };
          displayScaleHelper.saveZoomPreference(zoomPrefPath, zoomPreference);
          mainWindow.webContents.setZoomFactor(nextZoom);
        } else if (k === '0' || c === 'Digit0' || c === 'Numpad0') {
          event.preventDefault();
          zoomPreference = { mode: 'auto', zoomFactor: null };
          displayScaleHelper.saveZoomPreference(zoomPrefPath, zoomPreference);
          applyAdaptiveMainWindowZoom('manual-reset-auto');
        }
      }
    }
  });

  // Ensure Chromium webContents always regains keyboard focus when window is focused or restored
  mainWindow.on('focus', () => {
    try {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.focus();
      }
    } catch {}
  });

  mainWindow.on('restore', () => {
    restoreMainWindowFocus();
  });

  mainWindow.on('unresponsive', () => {
    console.warn('[Desktop] MainWindow renderer became unresponsive');
    appendDesktopLog('[Desktop] WARN: MainWindow renderer became unresponsive');
    try {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.invalidate();
      }
    } catch {}
  });

  mainWindow.on('responsive', () => {
    console.log('[Desktop] MainWindow renderer recovered responsiveness');
    appendDesktopLog('[Desktop] MainWindow renderer recovered responsiveness');
    restoreMainWindowFocus();
  });

  mainWindow.webContents.on('render-process-gone', async (_event, details) => {
    const reason = details?.reason || 'unknown';
    const exitCode = details?.exitCode;
    console.error(`[Desktop] Renderer process gone (reason=${reason}, exitCode=${exitCode})`);
    appendDesktopLog(`[Desktop] ERROR: render-process-gone reason=${reason} exitCode=${exitCode}`);
    if (isQuitting || isShuttingDown || reason === 'clean-exit') {
      return;
    }

    // AUD-106: Cap renderer crash reloads (max 3 within 5 min) before persisting GPU safe mode flag
    const now = Date.now();
    renderCrashTimestamps = renderCrashTimestamps.filter((t) => now - t < RENDER_CRASH_WINDOW_MS);
    renderCrashTimestamps.push(now);
    if (renderCrashTimestamps.length >= MAX_RENDER_CRASHES_IN_WINDOW) {
      appendDesktopLog(
        `[Desktop] ERROR: Reached ${MAX_RENDER_CRASHES_IN_WINDOW} renderer crashes within 5 minutes; enabling GPU safe mode.`
      );
      try {
        writeFileAtomicDurable(
          path.join(app.getPath('userData'), 'gpu-safe-mode.flag'),
          JSON.stringify({
            flagSchema: GPU_SAFE_FLAG_SCHEMA_VERSION,
            appVersion: typeof app.getVersion === 'function' ? String(app.getVersion() || '') : '',
            electronVersion: String(process.versions.electron || ''),
            enabledAt: new Date().toISOString(),
            reason,
            exitCode,
            source: 'render-process-gone',
          }),
          'utf8'
        );
      } catch {}
      try {
        const res = await dialog.showMessageBox(mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined, {
          type: 'error',
          title: 'تعطّل واجهة العرض المتكرر (الوضع الآمن للرسوميات)',
          message: 'تكرّر انهيار واجهة العرض 3 مرات متتالية بسبب تعريف كرت الشاشة (GPU).',
          detail:
            'تم تفعيل «الوضع الآمن بدون تسريع العتاد» تلقائياً لحماية الاستقرار.\nسيتم إعادة تشغيل الواجهة الآن مع استمرار عمل خادم المختبر وقاعدة البيانات بأمان.',
          buttons: ['إعادة التشغيل بالوضع الآمن الآن', 'إبقاء الخادم في الخلفية'],
          defaultId: 0,
          cancelId: 1,
          noLink: true,
        });
        if (res.response === 0) {
          isQuitting = true;
          const relaunchArgs = process.argv.slice(1).filter((a) => a !== '--safe-mode');
          relaunchArgs.push('--safe-mode');
          app.relaunch({ args: relaunchArgs });
          triggerGracefulQuit();
        } else if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.hide();
        }
      } catch {}
      return;
    }

    try {
      if (!isLanClientMode && (!backendProcess || backendProcess.exitCode !== null)) {
        await ensureServerStarted({ disableCompileCache: true });
      }
      const targetUrl = getTargetBaseUrl();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.loadURL(targetUrl).catch(() => {
          startMainProcessRecoveryLoop();
        });
        restoreMainWindowFocus();
      }
    } catch (err) {
      console.error('[Desktop] Failed recovering after render-process-gone:', err?.message || err);
      startMainProcessRecoveryLoop();
    }
  });

  // Pressing X always performs a clean full shutdown (closes server, services, and tray)
  mainWindow.on('close', () => {
    isQuitting = true;
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.hide();
      }
      if (splashWindow && !splashWindow.isDestroyed()) {
        splashWindow.destroy();
        splashWindow = null;
      }
      if (tray && typeof tray.isDestroyed === 'function' && !tray.isDestroyed()) {
        tray.destroy();
        tray = null;
      }
    } catch (err) {}

    triggerGracefulQuit();
  });

  mainWindow.on('closed', () => {
    if (adaptiveZoomTimer) {
      clearTimeout(adaptiveZoomTimer);
      adaptiveZoomTimer = null;
    }
    try {
      screen.removeListener('display-metrics-changed', handleDisplayMetricsChanged);
    } catch {}
    mainWindow = null;
  });
}

// IPC Handlers
ipcMain.on('server:retry-now', async () => {
  if (isLanClientMode) {
    desktopRuntimeConfig = resolveDesktopRuntimeConfig();
    lanServerUrl = desktopRuntimeConfig.serverUrl;
    lanServerOrigin = desktopRuntimeConfig.serverOrigin;
    let readyNow = lanServerUrl ? await isLanServerReady(lanServerUrl) : false;
    if (!readyNow) {
      const discovered = await discoverLanServerUrl(desktopRuntimeConfig);
      if (discovered) {
        lanServerUrl = discovered;
        lanServerOrigin = discovered;
        readyNow = true;
      }
    }
    if (readyNow && lanServerUrl) {
      if (recoveryInterval) {
        clearInterval(recoveryInterval);
        recoveryInterval = null;
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.loadURL(lanServerUrl);
      }
      return;
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      openLanClientSetupWindow({
        errorDetail: desktopRuntimeConfig?.configError || 'تعذر الاتصال بالخادم المركزي حالياً. يمكنك البحث تلقائياً أو إدخال العنوان يدوياً:',
        manual: false,
        startRecovery: true,
      });
    }
    return;
  }

  const ready = await isServerReady(WEB_PORT);
  if (ready) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.loadURL(`http://127.0.0.1:${WEB_PORT}`);
    }
    return;
  }
  if (!backendProcess || backendProcess.exitCode !== null) {
    await ensureServerStarted({ disableCompileCache: true });
  }
  startMainProcessRecoveryLoop();
});

ipcMain.on('window-minimize', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.on('window-maximize', () => {
  if (mainWindow) {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  }
});

ipcMain.on('window-close', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.hide();
    mainWindow.close();
  }
});

ipcMain.on('app-exit', () => {
  confirmAndTriggerFullQuit();
});

ipcMain.on('window:ui-ready', (event) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    return;
  }
  if (typeof pendingMainWindowUiReadyCallback === 'function') {
    const cb = pendingMainWindowUiReadyCallback;
    pendingMainWindowUiReadyCallback = null;
    try {
      cb();
    } catch {}
  }
});

ipcMain.on('window:theme-changed', (event, theme) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    return;
  }
  saveMainWindowThemePreference(theme);
});

ipcMain.handle('autostart:get-status', (event) => {
  const recovery = getRecoveryService();
  const senderUrl = getIpcSenderUrl(event);
  if (!recovery.isAllowedLoopbackSenderUrl(senderUrl, WEB_PORT)) {
    return { success: false, code: 'FORBIDDEN_ORIGIN', error: 'إعداد التشغيل التلقائي متاح على الجهاز الرئيسي فقط.' };
  }
  return { success: true, ...getDesktopAutoLaunchStatus() };
});

ipcMain.handle('autostart:set-enabled', (event, payload = {}) => {
  const recovery = getRecoveryService();
  const senderUrl = getIpcSenderUrl(event);
  if (!recovery.isAllowedLoopbackSenderUrl(senderUrl, WEB_PORT)) {
    return { success: false, code: 'FORBIDDEN_ORIGIN', error: 'تعديل التشغيل التلقائي متاح على الجهاز الرئيسي فقط.' };
  }
  const enabled = Boolean(payload && payload.enabled);
  const status = setDesktopAutoLaunch(enabled, { configuredByUser: true });
  return {
    success: true,
    ...status,
    message: status.enabled
      ? 'تم تفعيل التشغيل التلقائي لخادم المختبر مع بدء الويندوز ✓'
      : 'تم إيقاف التشغيل التلقائي مع بدء الويندوز',
  };
});

ipcMain.handle('firewall:get-status', async (event) => {
  const recovery = getRecoveryService();
  const senderUrl = getIpcSenderUrl(event);
  if (isLanClientMode || !recovery.isAllowedLoopbackSenderUrl(senderUrl, WEB_PORT)) {
    return { success: false, code: 'FORBIDDEN_ORIGIN', error: 'متاح على الخادم الرئيسي فقط.' };
  }
  try {
    const diag = await windowsFirewall.getHostFirewallDiagnostics({ activePort: WEB_PORT });
    return { success: true, ...diag };
  } catch (err) {
    return { success: false, error: err?.message || 'تعذر قراءة حالة الشبكة المحلية.' };
  }
});

ipcMain.handle('firewall:repair-now', async (event) => {
  const recovery = getRecoveryService();
  const senderUrl = getIpcSenderUrl(event);
  if (isLanClientMode || !recovery.isAllowedLoopbackSenderUrl(senderUrl, WEB_PORT)) {
    return { success: false, code: 'FORBIDDEN_ORIGIN', error: 'متاح على الخادم الرئيسي فقط.' };
  }
  try {
    const res = await windowsFirewall.ensureHostFirewallSelfHealed({
      exePath: process.execPath,
      activePort: WEB_PORT,
      userDataDir: app.getPath('userData'),
      appVersion: app.getVersion(),
      allowInteractiveElevation: true,
      forceElevation: true,
      logger: appendDesktopLog,
    });
    const diag = await windowsFirewall.getHostFirewallDiagnostics({ activePort: WEB_PORT });
    return {
      success: Boolean(res.ok),
      action: res.action,
      ...diag,
      message: res.ok
        ? 'تم تحديث وتفعيل قواعد ربط الشبكة المحلية متعددة الراوترات بنجاح ✓'
        : 'تعذر تطبيق القواعد تلقائياً (تأكد من قبول نافذة صلاحية المسؤول).',
    };
  } catch (err) {
    return { success: false, error: err?.message || 'تعذر تحديث إعدادات الاتصال المحلي.' };
  }
});

function assertLanClientIpcAllowed(event) {
  const senderUrl = getIpcSenderUrl(event);
  return lanClientSetupService.isAllowedLanClientSetupSender({
    isLanClientMode,
    senderUrl,
    setupFileUrl: getLanClientSetupFileUrl(),
    lanServerOrigin,
  });
}

ipcMain.handle('lan-client:get-state', (event) => {
  if (!assertLanClientIpcAllowed(event)) {
    return {
      success: false,
      code: 'FORBIDDEN_ORIGIN',
      isLanClientMode: false,
      error: 'غير مصرح بالوصول إلى إعدادات عميل الشبكة من هذا المصدر.',
    };
  }
  const autoStatus = getDesktopAutoLaunchStatus();
  return {
    success: true,
    isLanClientMode: Boolean(isLanClientMode),
    isThinClientBuild: Boolean(isThinClientBuild),
    appVersion: app.getVersion(),
    serverUrl: lanServerUrl || desktopRuntimeConfig?.serverUrl || '',
    serverHostname: desktopRuntimeConfig?.serverHostname || '',
    configPath: desktopRuntimeConfig?.configPath || '',
    lastError: lanSetupLastError || desktopRuntimeConfig?.configError || '',
    initialServers: Array.isArray(lanSetupInitialServers) ? lanSetupInitialServers : [],
    autostartEnabled: Boolean(autoStatus.enabled),
  };
});

ipcMain.handle('lan-client:scan-servers', async (event, options = {}) => {
  if (!assertLanClientIpcAllowed(event)) {
    return { success: false, code: 'FORBIDDEN_ORIGIN', servers: [], error: 'مصدر غير مصرح.' };
  }
  try {
    const servers = await scanLanServersList({
      includeSubnetSweep: Boolean(options && options.includeSubnetSweep),
    });
    return { success: true, servers };
  } catch (err) {
    return { success: false, servers: [], error: err?.message || 'تعذر فحص الشبكة المحلية.' };
  }
});

ipcMain.handle('lan-client:connect-server', async (event, payload = {}) => {
  if (!assertLanClientIpcAllowed(event)) {
    return { success: false, code: 'FORBIDDEN_ORIGIN', error: 'مصدر غير مصرح.' };
  }
  const rawUrl = typeof payload === 'string' ? payload : payload?.serverUrl;
  return await connectToLanServer(rawUrl);
});

ipcMain.handle('lan-client:open-setup', (event) => {
  if (!assertLanClientIpcAllowed(event)) {
    return { success: false, code: 'FORBIDDEN_ORIGIN', error: 'مصدر غير مصرح.' };
  }
  openLanClientSetupWindow({
    errorDetail: '',
    manual: true,
    startRecovery: false,
  });
  return { success: true };
});

ipcMain.handle('lan-client:set-autostart', (event, payload = {}) => {
  if (!assertLanClientIpcAllowed(event)) {
    return { success: false, code: 'FORBIDDEN_ORIGIN', error: 'مصدر غير مصرح.' };
  }
  const enabled = Boolean(payload && payload.enabled);
  const status = setDesktopAutoLaunch(enabled, { configuredByUser: true });
  return {
    success: true,
    enabled: Boolean(status.enabled),
    mode: status.mode,
  };
});

ipcMain.on('open-external', (event, url) => {
  const safeExternalUrl = parseAllowedExternalUrl(url);
  if (safeExternalUrl) {
    shell.openExternal(safeExternalUrl);
  } else {
    console.warn('[Desktop Security] Blocked disallowed external protocol navigation:', String(url || '').slice(0, 120));
  }
});

ipcMain.handle('get-app-version', () => app.getVersion());

function getIpcSenderUrl(event) {
  try {
    if (event?.senderFrame && typeof event.senderFrame.url === 'string' && event.senderFrame.url) {
      return event.senderFrame.url;
    }
    if (event?.sender && typeof event.sender.getURL === 'function') {
      return event.sender.getURL() || '';
    }
  } catch {}
  return '';
}

function stopWindowsLabServicesBestEffort() {
  if (process.platform !== 'win32' || process.env.LABRYO_SKIP_WIN_SERVICES === '1') return;
  for (const svcName of ['LabryoLIMS', 'LabryoService']) {
    try {
      execSync(`net stop ${svcName}`, { stdio: 'ignore', windowsHide: true, timeout: 2500 });
    } catch {}
  }
}

ipcMain.handle('backup:list-pre-update', async (event) => {
  const recovery = getRecoveryService();
  if (isLanClientMode) {
    return {
      success: false,
      hostOnly: true,
      isHost: false,
      isLanClientMode: true,
      isIa32: is32BitArch,
      snapshots: [],
      error: 'استعادة نسخ ما قبل التحديث متاحة حصراً على الحاسوب الرئيسي (Host).',
    };
  }
  const senderUrl = getIpcSenderUrl(event);
  if (!recovery.isAllowedLoopbackSenderUrl(senderUrl, WEB_PORT)) {
    console.warn('[Desktop Security] backup:list-pre-update blocked non-loopback sender:', senderUrl);
    return {
      success: false,
      code: 'FORBIDDEN_ORIGIN',
      snapshots: [],
      error: 'عملية محظورة من خارج العنوان المحلي (loopback).',
    };
  }
  try {
    const dataDir = resolveDesktopDataDir();
    const backupsDir = path.join(dataDir, 'backups');
    const snapshots = recovery.parsePreUpdateSnapshotGroups(backupsDir);
    return {
      success: true,
      isHost: true,
      isLanClientMode: false,
      isIa32: is32BitArch,
      snapshots,
    };
  } catch (err) {
    return {
      success: false,
      snapshots: [],
      error: err?.message || 'تعذر قراءة قائمة نسخ ما قبل التحديث.',
    };
  }
});

ipcMain.handle('backup:restore-pre-update', async (event, payload = {}) => {
  const recovery = getRecoveryService();
  if (isLanClientMode) {
    return {
      success: false,
      code: 'RESTORE_HOST_ONLY',
      error: 'استعادة نسخ ما قبل التحديث متاحة حصراً على الحاسوب الرئيسي (Host) ومعطّلة على أجهزة الشبكة.',
    };
  }
  const senderUrl = getIpcSenderUrl(event);
  if (!recovery.isAllowedLoopbackSenderUrl(senderUrl, WEB_PORT)) {
    console.warn('[Desktop Security] backup:restore-pre-update blocked non-loopback sender:', senderUrl);
    return {
      success: false,
      code: 'RESTORE_FORBIDDEN_ORIGIN',
      error: 'عملية الاستعادة مسموحة فقط من الواجهة المحلية (127.0.0.1).',
    };
  }

  const snapshotId = typeof payload?.snapshotId === 'string' ? payload.snapshotId.trim() : '';
  const dataDir = resolveDesktopDataDir();
  const userDataDir = app.getPath('userData');
  const resolvedRuntime = resolveVerificationRuntime({ recoveryService: recovery });

  return await recovery.executeAtomicPreUpdateRestore({
    dataDir,
    userDataDir,
    snapshotId,
    isLanClientMode,
    isIa32: is32BitArch,
    runtimeExe: resolvedRuntime.runtimeExe,
    useElectronRunAsNode: resolvedRuntime.useElectronRunAsNode,
    prismaClientPath: resolvedRuntime.prismaClientPath,
    confirmFn: async ({ snapshotId: snapId, group, verifyRes }) => {
      const counts = verifyRes?.counts || {};
      const verLine = group?.fromVersion
        ? `الإصدار المحفوظ: v${group.fromVersion}${group.targetVersion ? ` (قبل الترقية إلى v${group.targetVersion})` : ''}`
        : `معرّف اللقطة: ${snapId}`;
      const res = await dialog.showMessageBox(mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined, {
        type: 'warning',
        title: 'تأكيد نهائي — استعادة لقطة ما قبل التحديث',
        message: 'اجتازت النسخة الاحتياطية فحص السلامة بنجاح. هل تريد إيقاف المحرك واستعادتها الآن؟',
        detail:
          `${verLine}\n` +
          `المرضى: ${counts.patients ?? '-'} | العينات: ${counts.samples ?? '-'} | التحاليل: ${counts.tests ?? '-'}\n\n` +
          'سيتم أخذ نسخة أمان تلقائية للوضع الحالي قبل الاستبدال، وفي حال فشل التشغيل سيتم التراجع تلقائياً.',
        buttons: ['إلغاء (موصى به)', 'نعم، استعد النسخة الآن'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      return res.response === 1;
    },
    setRestoreInProgress: (flag) => {
      isRestoreInProgress = Boolean(flag);
      consecutiveWatchdogFailures = 0;
    },
    stopServicesFn: async () => {
      try {
        if (deviceBridgeService) deviceBridgeService.stop();
      } catch {}
      try {
        stopLanDiscoveryResponder();
      } catch {}
      stopWindowsLabServicesBestEffort();
      await killBackendProcess({ forRestart: true });
    },
    waitForQuiescenceFn: async (dir, timeoutMs) => {
      const upd = getUpdateService();
      if (upd && typeof upd.waitForDatabaseQuiescence === 'function') {
        return await upd.waitForDatabaseQuiescence(dir, timeoutMs);
      }
      return true;
    },
    startServicesFn: async () => {
      await ensureServerStarted({ disableCompileCache: true });
      if (!isLanClientMode) {
        startLanDiscoveryResponder();
        startDeviceBridgeBestEffort();
      }
    },
    waitForReadyFn: async (timeoutMs = 30000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await isServerReady(WEB_PORT, true)) {
          return true;
        }
        await new Promise((r) => setTimeout(r, 400));
      }
      return false;
    },
    reloadUiFn: () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.loadURL(`http://127.0.0.1:${WEB_PORT}`);
      }
    },
    onProgress: (progressPayload) => {
      try {
        if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
          mainWindow.webContents.send('recovery:restore-progress', progressPayload);
        }
      } catch {}
    },
  });
});

ipcMain.handle('diagnostics:export-bundle', async (event) => {
  const recovery = getRecoveryService();
  const diagnostics = getDiagnosticsService();
  const senderUrl = getIpcSenderUrl(event);
  const allowedLoopback = recovery.isAllowedLoopbackSenderUrl(senderUrl, WEB_PORT);
  const allowedLan = Boolean(
    isLanClientMode && lanServerOrigin && isExactUrlOriginMatch(senderUrl, lanServerOrigin)
  );
  if (!allowedLoopback && !allowedLan) {
    console.warn('[Desktop Security] diagnostics:export-bundle blocked sender:', senderUrl);
    return {
      success: false,
      code: 'FORBIDDEN_ORIGIN',
      error: 'تصدير حزمة التشخيص غير مسموح من هذا المصدر.',
    };
  }

  try {
    const userDataDir = app.getPath('userData');
    const dataDir = resolveDesktopDataDir();
    const upd = _updateServiceInstance;
    const channel = upd && typeof upd.getChannel === 'function' ? upd.getChannel() : is32BitArch ? 'legacy' : 'stable';

    const bundle = await diagnostics.buildZeroPhiDiagnosticBundle({
      appInfo: {
        version: app.getVersion(),
        channel,
        runtimeMode: desktopRuntimeConfig?.mode || (isLanClientMode ? 'LAN_CLIENT' : is32BitArch ? 'LOCAL_32BIT' : 'LOCAL_64BIT'),
        isPackaged: app.isPackaged,
        isLanClientMode,
      },
      userDataDir,
      dataDir,
      guardResult: lastUserDataGuardResult,
      webPort: WEB_PORT,
      deviceSecret: isLanClientMode ? '' : process.env.LABRYO_DEVICE_SECRET || '',
      extraSecrets: [
        process.env.LABRYO_AUTH_SECRET,
        process.env.LABRYO_ELECTRON_RENDER_TOKEN,
        process.env.BACKUP_ENCRYPTION_KEY,
        process.env.LABRYO_PEER_HMAC_KEY,
        _electronRenderEnv && _electronRenderEnv.token,
        activeTrustedProxyHmacKey,
      ].filter(Boolean),
    });

    let defaultDir = userDataDir;
    try {
      defaultDir = app.getPath('downloads') || app.getPath('desktop') || userDataDir;
    } catch {}

    const saveRes = await dialog.showSaveDialog(mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined, {
      title: 'حفظ حزمة التشخيص الآمنة (بدون بيانات مرضى)',
      defaultPath: path.join(defaultDir, bundle.defaultFileName),
      filters: [{ name: 'ZIP Archive', extensions: ['zip'] }],
    });

    if (saveRes.canceled || !saveRes.filePath) {
      return { success: false, cancelled: true };
    }

    const tmpOut = `${saveRes.filePath}.tmp-${process.pid}-${Date.now()}`;
    try {
      fs.writeFileSync(tmpOut, bundle.zipBuffer);
      fs.renameSync(tmpOut, saveRes.filePath);
    } catch (writeErr) {
      try {
        if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
      } catch {}
      throw writeErr;
    }

    return {
      success: true,
      filePath: saveRes.filePath,
      fileName: path.basename(saveRes.filePath),
      sizeBytes: bundle.zipBuffer.length,
      entryNames: bundle.entryNames,
    };
  } catch (err) {
    return {
      success: false,
      error: err?.message || 'تعذر إنشاء حزمة التشخيص الآمنة.',
    };
  }
});

ipcMain.handle('get-printers', async () => {
  if (!mainWindow || mainWindow.isDestroyed()) return { printers: [] };
  try {
    const wc = mainWindow.webContents;
    const rawList = typeof wc.getPrintersAsync === 'function'
      ? await wc.getPrintersAsync()
      : (typeof wc.getPrinters === 'function' ? wc.getPrinters() : []);
    const printers = (Array.isArray(rawList) ? rawList : []).map((p) => ({
      name: String(p.name || ''),
      displayName: String(p.displayName || p.name || ''),
      description: String(p.description || ''),
      status: Number(p.status ?? 0),
      isDefault: Boolean(p.isDefault),
    }));
    return { printers };
  } catch (err) {
    return { printers: [], error: err?.message || 'Failed to query printers' };
  }
});

let _cashDrawerController = null;
function getCashDrawerController() {
  if (!_cashDrawerController) {
    const { createCashDrawerController } = require('./services/cashDrawerService');
    _cashDrawerController = createCashDrawerController({
      isPackaged: Boolean(app && app.isPackaged),
      resourcesPath: process.resourcesPath || '',
      baseDir: path.join(__dirname, 'services'),
      logger: console,
    });
  }
  return _cashDrawerController;
}

ipcMain.handle('pos:open-cash-drawer', async (event, payload = {}) => {
  if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.webContents || mainWindow.webContents.isDestroyed()) {
    return { success: false, error: 'No main window' };
  }

  const recovery = getRecoveryService();
  const senderUrl = getIpcSenderUrl(event);
  const allowedLoopback = recovery.isAllowedLoopbackSenderUrl(senderUrl, WEB_PORT);
  const allowedLan = Boolean(
    isLanClientMode && lanServerOrigin && isExactUrlOriginMatch(senderUrl, lanServerOrigin)
  );
  if (!allowedLoopback && !allowedLan) {
    console.warn('[Desktop Security] pos:open-cash-drawer blocked sender:', senderUrl);
    return {
      success: false,
      error: 'فتح درج النقد غير مسموح من هذا المصدر.',
    };
  }

  try {
    const wc = mainWindow.webContents;
    const rawList =
      typeof wc.getPrintersAsync === 'function'
        ? await wc.getPrintersAsync()
        : typeof wc.getPrinters === 'function'
          ? wc.getPrinters()
          : [];
    const installedPrinters = (Array.isArray(rawList) ? rawList : []).map((p) => ({
      name: String(p.name || ''),
      displayName: String(p.displayName || p.name || ''),
      isDefault: Boolean(p.isDefault),
    }));

    const safePayload = payload && typeof payload === 'object' ? payload : {};
    const controller = getCashDrawerController();
    return await controller.openCashDrawer({
      deviceName: typeof safePayload.deviceName === 'string' ? safePayload.deviceName : '',
      pin: typeof safePayload.pin === 'string' ? safePayload.pin : 'pin2',
      installedPrinters,
    });
  } catch (err) {
    return {
      success: false,
      error: err?.message || 'تعذر فتح درج النقد.',
    };
  }
});

let _printerDiagnosticsController = null;
function getPrinterDiagnosticsController() {
  if (!_printerDiagnosticsController) {
    const { createPrinterDiagnosticsController } = require('./services/printerDiagnosticsService');
    _printerDiagnosticsController = createPrinterDiagnosticsController({
      isPackaged: Boolean(app && app.isPackaged),
      resourcesPath: process.resourcesPath || '',
      baseDir: path.join(__dirname, 'services'),
      logger: console,
    });
  }
  return _printerDiagnosticsController;
}

async function resolveVerifiedPrintersForIpc(event, blockedErrorAr) {
  if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.webContents || mainWindow.webContents.isDestroyed()) {
    return { ok: false, error: 'No main window' };
  }
  const recovery = getRecoveryService();
  const senderUrl = getIpcSenderUrl(event);
  const allowedLoopback = recovery.isAllowedLoopbackSenderUrl(senderUrl, WEB_PORT);
  const allowedLan = Boolean(
    isLanClientMode && lanServerOrigin && isExactUrlOriginMatch(senderUrl, lanServerOrigin)
  );
  if (!allowedLoopback && !allowedLan) {
    console.warn('[Desktop Security] Printer diagnostics IPC blocked sender:', senderUrl);
    return { ok: false, error: blockedErrorAr };
  }
  const wc = mainWindow.webContents;
  const rawList =
    typeof wc.getPrintersAsync === 'function'
      ? await wc.getPrintersAsync()
      : typeof wc.getPrinters === 'function'
        ? wc.getPrinters()
        : [];
  const installedPrinters = (Array.isArray(rawList) ? rawList : []).map((p) => ({
    name: String(p.name || ''),
    displayName: String(p.displayName || p.name || ''),
    isDefault: Boolean(p.isDefault),
  }));
  return { ok: true, installedPrinters };
}

ipcMain.handle('printer:inspect', async (event, payload = {}) => {
  try {
    const gate = await resolveVerifiedPrintersForIpc(event, 'فحص إعدادات الطابعة غير مسموح من هذا المصدر.');
    if (!gate.ok) return { success: false, error: gate.error };
    const safePayload = payload && typeof payload === 'object' ? payload : {};
    return await getPrinterDiagnosticsController().inspectPrinter({
      deviceName: typeof safePayload.deviceName === 'string' ? safePayload.deviceName : '',
      installedPrinters: gate.installedPrinters,
    });
  } catch (err) {
    return { success: false, error: err?.message || 'تعذر فحص إعدادات الطابعة.' };
  }
});

ipcMain.handle('printer:open-settings', async (event, payload = {}) => {
  try {
    const gate = await resolveVerifiedPrintersForIpc(event, 'فتح إعدادات الطابعة غير مسموح من هذا المصدر.');
    if (!gate.ok) return { success: false, error: gate.error };
    const safePayload = payload && typeof payload === 'object' ? payload : {};
    return getPrinterDiagnosticsController().openPrinterSettings({
      deviceName: typeof safePayload.deviceName === 'string' ? safePayload.deviceName : '',
      mode: typeof safePayload.mode === 'string' ? safePayload.mode : 'preferences',
      installedPrinters: gate.installedPrinters,
    });
  } catch (err) {
    return { success: false, error: err?.message || 'تعذر فتح نافذة إعدادات الطابعة.' };
  }
});

ipcMain.handle('print-document', async (event, { url, printOptions }) => {
  if (!mainWindow) return { success: false, error: 'No main window' };

  try {
    const parsed = new URL(url);
    const isLoopback =
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
      (Number(parsed.port) === WEB_PORT || FALLBACK_PORTS.includes(Number(parsed.port))) &&
      parsed.protocol === 'http:';
    const isAllowedLanPrint = Boolean(isLanClientMode && lanServerOrigin && parsed.origin === lanServerOrigin);
    if (!isLoopback && !isAllowedLanPrint) {
      console.warn('[Desktop Security] print-document blocked non-local URL:', url);
      return {
        success: false,
        error: isLanClientMode
          ? `Print URL must match configured LAN server ${lanServerOrigin || getTargetBaseUrl()}`
          : `Print URL must be local 127.0.0.1:${WEB_PORT}`,
      };
    }
  } catch {
    return { success: false, error: 'Invalid print URL' };
  }

  return await executeSilentPrint(url, printOptions, event?.sender?.session || null);
});

ipcMain.handle('report:generate-image', async (_event, { sampleId, section }) => {
  const rawSampleId = String(sampleId ?? '').trim();
  if (!rawSampleId) {
    return { success: false, error: 'Missing sampleId' };
  }
  const safeSampleId = encodeURIComponent(rawSampleId);
  try {
    const qs = section ? `section=${encodeURIComponent(String(section))}&mode=single&force=true` : 'mode=single&force=true';
    const reportUrl = `${getTargetBaseUrl()}/api/samples/${safeSampleId}/print?${qs}`;
    const renderer = getElectronPdfRenderer();
    const cookieHeader = await resolveSessionCookieHeader(reportUrl, _event?.sender?.session || null);
    const pages = await renderer.renderImages({
      url: reportUrl,
      format: 'jpeg',
      quality: 92,
      width: 840,
      height: 1122,
      allowOrigin: resolveRendererAllowOrigin(reportUrl),
      cookieHeader,
    });
    const dataUrls = pages.map((p) => p.dataUrl).filter(Boolean);
    return { success: true, dataUrl: dataUrls[0] || '', dataUrls };
  } catch (err) {
    console.error('[Desktop] Failed generating report image natively:', err);
    return { success: false, error: err?.message || String(err) };
  } finally {
    restoreMainWindowFocus();
  }
});

async function writeNativeImageToClipboardCompat(img) {
  const electronMod = require('electron');
  const clipboard = electronMod.clipboard;
  if (!clipboard) {
    throw new Error('Clipboard module unavailable');
  }
  // Legacy Electron (<= 44, including Win7 Electron 22.x)
  if (typeof clipboard.writeImage === 'function') {
    clipboard.writeImage(img);
    return;
  }
  // Modern Electron 45+ W3C async Clipboard API
  const ClipboardItemCtor = electronMod.ClipboardItem || globalThis.ClipboardItem;
  if (typeof clipboard.write === 'function' && typeof ClipboardItemCtor === 'function') {
    const pngBuffer = img.toPNG();
    const blob = new Blob([pngBuffer], { type: 'image/png' });
    await clipboard.write([new ClipboardItemCtor({ 'image/png': blob })]);
    return;
  }
  throw new Error('Unsupported Electron clipboard image API');
}

ipcMain.handle('clipboard:read-text', async () => {
  const { clipboard } = require('electron');
  return await clipboard.readText();
});

ipcMain.handle('clipboard:write-image', async (_event, payload) => {
  try {
    const { nativeImage } = require('electron');
    const base64Data = typeof payload === 'string' ? payload : payload?.base64Data;
    if (!base64Data) return { success: false, error: 'Missing image data' };
    const clean = base64Data.replace(/^data:image\/\w+;base64,/, '');
    const img = nativeImage.createFromBuffer(Buffer.from(clean, 'base64'));
    if (img.isEmpty()) return { success: false, error: 'Invalid image data' };
    await writeNativeImageToClipboardCompat(img);
    return { success: true };
  } catch (err) {
    return { success: false, error: err?.message };
  }
});

function resolveWhatsAppAutoPasteScript() {
  const candidates = [];
  if (app.isPackaged) {
    // electron-builder unpacks services/** via "asarUnpack" so external processes (PowerShell) can read the script.
    candidates.push(path.join(process.resourcesPath, 'app.asar.unpacked', 'services', 'whatsappAutoPaste.ps1'));
    candidates.push(path.join(process.resourcesPath, 'services', 'whatsappAutoPaste.ps1'));
    candidates.push(
      path.join(process.resourcesPath, 'engine', 'standalone', 'apps', 'desktop', 'services', 'whatsappAutoPaste.ps1')
    );
  }
  candidates.push(path.join(__dirname, 'services', 'whatsappAutoPaste.ps1'));
  const found = candidates.find((candidate) => fs.existsSync(candidate)) || null;
  if (!found) return null;
  if (found.includes('app.asar')) {
    try {
      const tempScript = path.join(require('os').tmpdir(), 'labryo-whatsappAutoPaste.ps1');
      fs.writeFileSync(tempScript, fs.readFileSync(found));
      return tempScript;
    } catch (e) {}
  }
  return found;
}

ipcMain.handle('whatsapp:share-direct', async (_event, { phone, imageBase64, imagesBase64, caption }) => {
  const waDebugEnabled = process.env.LABRYO_WA_DEBUG === '1';
  const trace = (statusCode) => {
    if (!waDebugEnabled) return;
    try {
      appendDesktopLog(`[WhatsApp Direct] ${statusCode}`);
    } catch {}
  };
  const tempPaths = [];
  let captionFile = null;
  let opened = false;
  try {
    const allImages =
      Array.isArray(imagesBase64) && imagesBase64.length > 0
        ? imagesBase64.filter(Boolean)
        : imageBase64
          ? [imageBase64]
          : [];

    trace(`share-direct invoked imageCount=${allImages.length}`);
    const { nativeImage } = require('electron');
    const ts = Date.now();
    const randSuffix = crypto.randomBytes(4).toString('hex');

    for (let idx = 0; idx < allImages.length; idx++) {
      const rawB64 = allImages[idx];
      const clean = String(rawB64).replace(/^data:image\/\w+;base64,/, '');
      const buf = Buffer.from(clean, 'base64');
      const img = nativeImage.createFromBuffer(buf);
      if (img.isEmpty()) continue;

      if (idx === 0) {
        try {
          await writeNativeImageToClipboardCompat(img);
          trace('clipboard-image-ready');
        } catch (clipErr) {
          trace(`clipboard-image-warn=${clipErr?.message || 'failed'}`);
        }
      }

      try {
        const tempImg = path.join(os.tmpdir(), `labryo_wa_${ts}_${randSuffix}_${idx + 1}.png`);
        fs.writeFileSync(tempImg, img.toPNG(), { mode: 0o600 });
        tempPaths.push(tempImg);
      } catch {
        trace('temp-image-write-error');
      }
    }

    let cleanPhone = (phone || '').replace(/[^0-9]/g, '');
    if (cleanPhone.startsWith('07') && cleanPhone.length === 11) cleanPhone = '964' + cleanPhone.slice(1);
    else if (cleanPhone.startsWith('7') && cleanPhone.length === 10) cleanPhone = '964' + cleanPhone;
    if (!cleanPhone) return { success: false, error: 'رقم الهاتف غير صالح' };

    const encodedText = caption ? encodeURIComponent(caption) : '';
    const phoneOnlyUrl = 'whatsapp://send?phone=' + cleanPhone;
    // When report images are attached, launch phone-only URI so whatsappAutoPaste.ps1 pastes the
    // Arabic caption directly into WhatsApp WebView2's Media Preview "Add a caption" field alongside
    // the images (avoids orphaned chat-box text & Windows 1000-char ShellExecute URI limits).
    const targetUrl =
      tempPaths.length > 0
        ? phoneOnlyUrl
        : encodedText && encodedText.length <= 900
          ? `${phoneOnlyUrl}&text=${encodedText}`
          : phoneOnlyUrl;

    const tryExplorerLaunch = (urlToOpen) =>
      new Promise((resolve) => {
        try {
          const { execFile } = require('child_process');
          execFile('explorer.exe', [urlToOpen], { windowsHide: true, timeout: 8000 }, (err) => {
            resolve(!err);
          });
        } catch {
          resolve(false);
        }
      });

    try {
      await shell.openExternal(targetUrl);
      opened = true;
      trace('protocol-open-ok');
    } catch {
      trace('protocol-open-first-failed');
      if (targetUrl !== phoneOnlyUrl) {
        try {
          await shell.openExternal(phoneOnlyUrl);
          opened = true;
          trace('protocol-open-phone-only-ok');
        } catch {}
      }
      if (!opened && process.platform === 'win32') {
        opened = await tryExplorerLaunch(phoneOnlyUrl);
        if (opened) trace('protocol-open-explorer-ok');
      }
    }
    if (!opened) return { success: false, error: 'تطبيق واتساب لسطح المكتب غير مثبت أو لا يستجيب لفتح المحادثة.' };

    if (allImages.length > 0 && tempPaths.length === 0) {
      trace('decode-images-empty');
      return { success: false, error: 'تعذر تجهيز صور التقرير الطبي للإرسال. أعد المحاولة.' };
    }

    if (tempPaths.length > 0) {
      const autoPasteScript = resolveWhatsAppAutoPasteScript();
      if (!autoPasteScript) {
        trace('automator-missing');
        return {
          success: false,
          error: 'تم فتح واتساب ونسخ صورة التقرير في الحافظة — اضغط Ctrl+V للصق والإرسال.',
        };
      }

      captionFile = path.join(os.tmpdir(), `labryo_wa_caption_${ts}_${randSuffix}.txt`);
      if (caption) fs.writeFileSync(captionFile, caption, { encoding: 'utf8', mode: 0o600 });

      const pasteArgs = [
        '-STA',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        autoPasteScript,
        '-Phone',
        cleanPhone,
        '-SkipProtocolLaunch',
        '-ImagePath',
        tempPaths[0],
        '-ImagePaths',
        tempPaths.join('|'),
      ];
      if (caption) pasteArgs.push('-CaptionFile', captionFile);

      const pasteResult = await new Promise((resolve) => {
        const { execFile } = require('child_process');
        execFile(
          'powershell.exe',
          pasteArgs,
          { windowsHide: true, timeout: 60000 },
          (err) => {
            if (err) {
              trace(`auto-paste-failed code=${err.code || '?'}`);
              resolve({
                success: false,
                opened: true,
                error: 'تم فتح واتساب ونسخ صور التقرير في الحافظة — اضغط Ctrl+V داخل محادثة المريض ثم إرسال.',
              });
            } else {
              trace('auto-paste-ok');
              resolve({ success: true });
            }
          }
        );
      });

      if (!pasteResult.success) {
        return { success: false, mode: 'desktop', opened: Boolean(pasteResult.opened), error: pasteResult.error };
      }
    }

    return { success: true, mode: 'desktop' };
  } catch (err) {
    trace('share-direct-exception');
    return { success: false, error: err && err.message };
  } finally {
    // Immediately remove temp caption file (never needed after paste script completes)
    if (captionFile) {
      try {
        if (fs.existsSync(captionFile)) fs.unlinkSync(captionFile);
      } catch {}
    }
    // Schedule deferred temp PNG cleanup after clipboard grace window (also purged immediately on quit)
    const filesToPurge = tempPaths.slice();
    const cleanupTimer = setTimeout(() => {
      for (const filePath of filesToPurge) {
        try {
          if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } catch {}
      }
      purgeLabryoTempReports();
    }, 60000);
    if (typeof cleanupTimer.unref === 'function') {
      cleanupTimer.unref();
    }
    // Never steal focus away from WhatsApp Desktop after opening/pasting report images;
    // only restore focus to Labryo LIMS if WhatsApp failed to open.
    if (!opened) {
      restoreMainWindowFocus();
    }
  }
});

let gracefulQuitPromise = null;

function triggerGracefulQuit() {
  isQuitting = true;
  if (recoveryInterval) {
    clearInterval(recoveryInterval);
    recoveryInterval = null;
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.hide();
    } catch (e) {}
  }
  if (splashWindow && !splashWindow.isDestroyed()) {
    try {
      splashWindow.destroy();
      splashWindow = null;
    } catch (e) {}
  }
  if (tray && typeof tray.isDestroyed === 'function' && !tray.isDestroyed()) {
    try {
      tray.destroy();
      tray = null;
    } catch (e) {}
  }
  if (gracefulQuitPromise) {
    return gracefulQuitPromise;
  }
  gracefulQuitPromise = Promise.resolve()
    .then(() => killBackendProcess())
    .catch((err) => {
      console.error('[Desktop] Graceful shutdown error:', err && err.message ? err.message : err);
    })
    .finally(() => {
      backendShutdownCompleted = true;
      app.quit();
    });
  return gracefulQuitPromise;
}

let lastPowerRecoveryAt = 0;
let whatsappWakeTimer = null;
async function handlePowerOrUnlockRecovery(triggerName) {
  if (isQuitting || isShuttingDown) return;
  const now = Date.now();
  if (now - lastPowerRecoveryAt < 1000) return;
  lastPowerRecoveryAt = now;

  console.log(`[Desktop] System event (${triggerName}) — verifying backend health & renderer focus`);
  appendDesktopLog(`[Desktop] System event (${triggerName}) — verifying backend health & renderer focus`);

  try {
    if (isLanClientMode) {
      if (lanServerUrl) {
        const lanOk = await isLanServerReady(lanServerUrl);
        if (!lanOk) {
          const discovered = await discoverLanServerUrl(desktopRuntimeConfig).catch(() => null);
          if (discovered && discovered !== lanServerUrl) {
            lanServerUrl = discovered;
            lanServerOrigin = discovered;
            syncHostIdentityToConfig(discovered).catch(() => {});
          }
        }
      }
    } else {
      let ready = await isServerReady(WEB_PORT, true, { allowActiveMigration: true });
      if (!ready && !isQuitting && !isShuttingDown) {
        // Double-check after a short pause on wake/unlock to distinguish transient OS resume jitter from a hung process
        await new Promise((r) => setTimeout(r, 1200));
        ready = await isServerReady(WEB_PORT, true, { allowActiveMigration: true });
      }
      if (!ready && !isQuitting && !isShuttingDown) {
        console.warn(`[Desktop] Backend unresponsive after ${triggerName}, restarting...`);
        appendDesktopLog(`[Desktop] WARN: Backend unresponsive after ${triggerName}, restarting...`);
        if (backendProcess && backendProcess.exitCode === null) {
          await killBackendProcess({ forRestart: true });
        }
        await ensureServerStarted({ disableCompileCache: true });
        if (!isLanClientMode) {
          startDeviceBridgeBestEffort();
        }
        startMainProcessRecoveryLoop();
      }
      if (ready && !isQuitting && !isShuttingDown) {
        if (whatsappWakeTimer) {
          clearTimeout(whatsappWakeTimer);
          whatsappWakeTimer = null;
        }
        whatsappWakeTimer = setTimeout(() => {
          whatsappWakeTimer = null;
          if (isQuitting || isShuttingDown || isLanClientMode || !WEB_PORT) return;
          try {
            const payload = JSON.stringify({ reason: triggerName });
            const bridgeSecret = String(process.env.LABRYO_DEVICE_SECRET || '').trim();
            const req = http.request(
              {
                hostname: '127.0.0.1',
                port: WEB_PORT,
                path: '/api/whatsapp/wake',
                method: 'POST',
                timeout: 6000,
                headers: {
                  'Content-Type': 'application/json',
                  'Content-Length': Buffer.byteLength(payload),
                  ...(bridgeSecret ? { 'x-labryo-bridge-secret': bridgeSecret } : {}),
                  Connection: 'close',
                },
              },
              (res) => {
                try {
                  res.resume();
                } catch {}
              }
            );
            req.on('timeout', () => {
              try {
                req.destroy();
              } catch {}
            });
            req.on('error', () => {});
            req.write(payload);
            req.end();
          } catch {}
        }, 2500);
        if (whatsappWakeTimer && typeof whatsappWakeTimer.unref === 'function') {
          whatsappWakeTimer.unref();
        }
      }
    }
  } catch (err) {
    console.warn(`[Desktop] Power recovery backend check warning (${triggerName}):`, err?.message || err);
  }

  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      const wc = mainWindow.webContents;
      if (wc && !wc.isDestroyed()) {
        // Gentle repaint + SSE reconnect nudge without reloading the page (preserves unsaved form inputs)
        wc.invalidate();
        if (mainWindow.isVisible() && !mainWindow.isMinimized()) {
          wc.focus();
        }
        wc.executeJavaScript("window.dispatchEvent(new CustomEvent('labryo:power-resume'));").catch(() => {});
      }
    }
  } catch {}
}

let watchdogInterval = null;
let watchdogBusy = false;
let consecutiveWatchdogFailures = 0;

function startBackgroundHealthWatchdog() {
  if (isLanClientMode || watchdogInterval) return;
  const WATCHDOG_INTERVAL_MS = 20000;
  const MAX_CONSECUTIVE_FAILURES = 4;
  let nextRestartAllowedAt = 0;

  watchdogInterval = setInterval(async () => {
    if (watchdogBusy || watchdogHalted) {
      return;
    }
    watchdogBusy = true;
    try {
      if (isQuitting || isShuttingDown || isRestoreInProgress || recoveryInterval || activeServerStartPromise) {
        return;
      }
      if (lastBackendSpawnedAt > 0 && Date.now() - lastBackendSpawnedAt < BACKEND_STARTUP_GRACE_MS) {
        return;
      }

      // AUD-106 & AUD-70: Monitor ElectronPdfRenderer and DeviceBridgeService health alongside Next.js backend
      if (_electronPdfRenderer && typeof _electronPdfRenderer.isRunning === 'function' && !_electronPdfRenderer.isRunning()) {
        console.warn('[Desktop Watchdog] ElectronPdfRenderer stopped unexpectedly; restarting pooled renderer...');
        appendDesktopLog('[Desktop Watchdog] WARN: Restarting stopped ElectronPdfRenderer.');
        try {
          destroyElectronPdfRenderer();
          await ensureElectronPdfRendererStarted();
        } catch (pdfErr) {
          appendDesktopLog(`[Desktop Watchdog] WARN: ElectronPdfRenderer restart failed: ${pdfErr?.message || pdfErr}`);
        }
      }

      if (
        deviceBridgeService &&
        typeof deviceBridgeService.isTcpListening === 'function' &&
        !deviceBridgeService.isTcpListening() &&
        !deviceBridgeService._retryTimer
      ) {
        console.warn('[Desktop Watchdog] DeviceBridgeService listener inactive; re-initializing...');
        appendDesktopLog('[Desktop Watchdog] WARN: Re-initializing inactive DeviceBridgeService.');
        try {
          startDeviceBridgeBestEffort();
        } catch {}
      }

      const healthy = await isServerReady(WEB_PORT, true, { allowActiveMigration: true });
      if (healthy) {
        consecutiveWatchdogFailures = 0;
        return;
      }

      consecutiveWatchdogFailures += 1;
      console.warn(
        `[Desktop Watchdog] Backend health check failed (${consecutiveWatchdogFailures}/${MAX_CONSECUTIVE_FAILURES})`
      );
      appendDesktopLog(
        `[Desktop Watchdog] WARN: Health check failed (${consecutiveWatchdogFailures}/${MAX_CONSECUTIVE_FAILURES})`
      );

      if (consecutiveWatchdogFailures >= MAX_CONSECUTIVE_FAILURES && !isQuitting && !isShuttingDown && !isRestoreInProgress) {
        if (Date.now() < nextRestartAllowedAt) {
          return;
        }
        consecutiveWatchdogFailures = 0;
        const budget = recordAndCheckRestartBudget();
        if (!budget.allowed) {
          showWatchdogHaltDialog();
          return;
        }
        nextRestartAllowedAt = Date.now() + budget.nextBackoffMs;
        console.warn(
          `[Desktop Watchdog] Backend failed 3 consecutive checks (attempt ${budget.attemptCount}/${WATCHDOG_MAX_RESTARTS_PER_WINDOW}, next backoff ${budget.nextBackoffMs}ms); restarting...`
        );
        appendDesktopLog(
          `[Desktop Watchdog] ERROR: Restarting hung/dead backend (attempt ${budget.attemptCount}/${WATCHDOG_MAX_RESTARTS_PER_WINDOW}).`
        );
        if (backendProcess && backendProcess.exitCode === null) {
          await killBackendProcess({ forRestart: true });
        }
        await ensureServerStarted({ disableCompileCache: true });
        if (!isLanClientMode) {
          startDeviceBridgeBestEffort();
        }
        startMainProcessRecoveryLoop();
      }
    } catch (e) {
      console.warn('[Desktop Watchdog] Health check warning:', e?.message || e);
      appendDesktopLog(`[Desktop Watchdog] WARN: ${e?.message || e}`);
    } finally {
      watchdogBusy = false;
    }
  }, WATCHDOG_INTERVAL_MS);

  if (typeof watchdogInterval.unref === 'function') {
    watchdogInterval.unref();
  }
}

// App Lifecycle
app.whenReady().then(async () => {
  tracer.mark('Electron Ready (T1)');
  if (clearedStaleGpuSafeFlagInfo) {
    console.log(`[Desktop GPU] ${clearedStaleGpuSafeFlagInfo}`);
    appendDesktopLog(`[Desktop GPU] ${clearedStaleGpuSafeFlagInfo}`);
  }
  applyDesktopRuntimeConfig();

  // Defer temp PHI cleanup slightly off the critical startup path (still runs synchronously on exit)
  const startupTempPurgeTimer = setTimeout(() => {
    if (!isQuitting && !isShuttingDown) {
      purgeLabryoTempReports();
    }
  }, 2500);
  if (typeof startupTempPurgeTimer.unref === 'function') startupTempPurgeTimer.unref();

  // Ensure writable LABRYO_DATA_DIR & persistent per-install LABRYO_DEVICE_SECRET are initialized in main process (shared with deviceBridgeService & backend)
  let deferredAclDataDir = null;
  try {
    if (!isLanClientMode) {
      lastUserDataGuardResult = verifyCanonicalUserDataGuard();
      if (
        lastUserDataGuardResult &&
        (lastUserDataGuardResult.status === 'sibling_detected' ||
          lastUserDataGuardResult.status === 'missing_db_with_live_artifacts')
      ) {
        const outcome = await handleUserDataGuardAnomaly(lastUserDataGuardResult);
        if (!outcome || !outcome.proceed) {
          isQuitting = true;
          backendShutdownCompleted = true;
          app.quit();
          return;
        }
      }
    }
    const initialDataDir = resolveDesktopDataDir();
    if (initialDataDir) {
      process.env.LABRYO_DATA_DIR = initialDataDir;
      if (!isLanClientMode && !is32BitArch) {
        const rescueOutcome = await handleCorruptSqliteBootRescue(initialDataDir);
        if (!rescueOutcome || !rescueOutcome.proceed) {
          isQuitting = true;
          backendShutdownCompleted = true;
          app.quit();
          return;
        }
      }
    }
    if (!isLanClientMode) {
      ensureDeviceSealSecret(initialDataDir);
      if (initialDataDir) {
        deferredAclDataDir = initialDataDir;
      }
    }
  } catch {}

  // Show lightweight splash window IMMEDIATELY on interactive launches before tray/cache/ACL work
  if (!isHiddenBoot) {
    createSplashWindow();
    tracer.mark('Splash Window Created');
  } else {
    tracer.mark('Hidden Boot Mode — Running Silently in System Tray');
  }

  // In LAN Client Mode (e.g. ia32 thin client), never spawn local Next.js server or DB writer
  const serverStartPromise = isLanClientMode ? Promise.resolve(true) : ensureServerStarted();
  const trackedStartPromise = Promise.resolve(serverStartPromise).finally(() => {
    if (activeServerStartPromise === trackedStartPromise) {
      activeServerStartPromise = null;
    }
  });
  activeServerStartPromise = trackedStartPromise;

  // AUD-42: Enforce restrictive Windows NTFS ACLs (icacls) on sensitive PHI & secrets directories
  // Deferred 4s off critical boot path so icacls processes never compete with Next.js cold startup I/O
  if (deferredAclDataDir) {
    const aclTimer = setTimeout(() => {
      if (isQuitting || isShuttingDown) return;
      void windowsAclHelper
        .hardenSensitiveDirectories(deferredAclDataDir)
        .then((aclRes) => {
          if (aclRes && aclRes.failed > 0) {
            console.warn(`[Desktop ACL] Hardened ${aclRes.applied} dir(s), ${aclRes.failed} failed`);
          }
        })
        .catch(() => {});
    }, 4000);
    if (typeof aclTimer.unref === 'function') aclTimer.unref();
  }

  if (powerMonitor && typeof powerMonitor.on === 'function') {
    powerMonitor.on('resume', () => {
      handlePowerOrUnlockRecovery('powerMonitor:resume');
    });
    powerMonitor.on('unlock-screen', () => {
      handlePowerOrUnlockRecovery('powerMonitor:unlock-screen');
    });
  }

  app.on('child-process-gone', (_event, details) => {
    const procType = details?.type || 'unknown';
    const reason = details?.reason || 'unknown';
    const exitCode = details?.exitCode;
    console.warn(`[Desktop] Child process gone (type=${procType}, reason=${reason}, exitCode=${exitCode})`);
    appendDesktopLog(`[Desktop] WARN: child-process-gone type=${procType} reason=${reason} exitCode=${exitCode}`);
    if (procType === 'GPU' && !isQuitting && !isShuttingDown) {
      gpuCrashCountInSession += 1;
      if (gpuCrashCountInSession >= 3) {
        try {
          writeFileAtomicDurable(
            path.join(app.getPath('userData'), 'gpu-safe-mode.flag'),
            JSON.stringify({
              flagSchema: GPU_SAFE_FLAG_SCHEMA_VERSION,
              appVersion: typeof app.getVersion === 'function' ? String(app.getVersion() || '') : '',
              electronVersion: String(process.versions.electron || ''),
              enabledAt: new Date().toISOString(),
              reason,
              exitCode,
              source: 'gpu-child-gone',
            }),
            'utf8'
          );
        } catch {}
      }
      try {
        if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
          mainWindow.webContents.invalidate();
          if (mainWindow.isFocused()) {
            mainWindow.webContents.focus();
          }
        }
      } catch {}
    }
  });

  if (!isLanClientMode) {
    startLanDiscoveryResponder();
  }

  // AUD-21 & AUD-22: Activate System Tray & respect persisted Windows auto-launch (non-blocking deferred check)
  createTray();
  applyPersistedAutoLaunchOnBoot();

  // Run version-stamped Chromium cache hygiene & attach /_next/static self-heal in parallel with backend startup,
  // ensuring stale HTTP/Code/SW caches are purged BEFORE mainWindow sends its first request (preserves data/, localStorage & cookies).
  const defaultSession = session && session.defaultSession ? session.defaultSession : null;
  if (defaultSession) {
    try {
      await rendererCacheGuard.ensureVersionCacheHygiene({
        userDataDir: app.getPath('userData'),
        appVersion: app.getVersion(),
        session: defaultSession,
        logger: appendDesktopLog,
      });
    } catch (err) {
      appendDesktopLog(`[Desktop CacheGuard] Startup version cache hygiene skipped: ${err?.message || err}`);
    }

    if (!_staticAssetSelfHealHandle) {
      _staticAssetSelfHealHandle = rendererCacheGuard.attachStaticAssetSelfHeal({
        session: defaultSession,
        getWindow: () => mainWindow,
        getAllowedOrigin: () => getTargetBaseUrl(),
        isShuttingDown: () => isQuitting || isShuttingDown,
        logger: appendDesktopLog,
      });
    }
  }

  startAndLoadApp(trackedStartPromise).then(() => {
    startBackgroundHealthWatchdog();
    if (!isThinClientBuild) {
      initializeUpdateService(mainWindow);
    }
    if (!isLanClientMode && app.isPackaged) {
      windowsFirewall
        .ensureHostFirewallSelfHealed({
          exePath: process.execPath,
          activePort: WEB_PORT,
          userDataDir: app.getPath('userData'),
          appVersion: app.getVersion(),
          allowInteractiveElevation: !isHiddenBoot,
          forceElevation: false,
          logger: appendDesktopLog,
        })
        .catch(() => {});
    }
  });

  app.on('activate', () => {
    showMainWindow();
  });
});

app.on('second-instance', () => {
  showMainWindow();
});

app.on('before-quit', (event) => {
  purgeLabryoTempReports();
  destroyElectronPdfRenderer();
  if (watchdogInterval) {
    clearInterval(watchdogInterval);
    watchdogInterval = null;
  }
  if (recoveryInterval) {
    clearInterval(recoveryInterval);
    recoveryInterval = null;
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.hide();
    } catch (e) {}
  }
  if (splashWindow && !splashWindow.isDestroyed()) {
    try {
      splashWindow.destroy();
      splashWindow = null;
    } catch (e) {}
  }
  isQuitting = true;
  if (!backendShutdownCompleted && !isUpdateInstallQuit) {
    event.preventDefault();
    triggerGracefulQuit();
    return;
  }
  if (!isUpdateInstallQuit) {
    killBackendProcess();
  }
});

app.on('will-quit', () => {
  purgeLabryoTempReports();
  destroyElectronPdfRenderer();
  stopLanDiscoveryResponder();
  void stopTrustedSocketProxy();
  if (watchdogInterval) {
    clearInterval(watchdogInterval);
    watchdogInterval = null;
  }
  if (recoveryInterval) {
    clearInterval(recoveryInterval);
    recoveryInterval = null;
  }
  if (deviceBridgeService) {
    try {
      deviceBridgeService.stop();
    } catch (e) {}
  }
});

app.on('window-all-closed', () => {
  isQuitting = true;
  if (process.platform === 'darwin') {
    killBackendProcess();
    return;
  }
  if (!backendShutdownCompleted && !isUpdateInstallQuit) {
    triggerGracefulQuit();
    return;
  }
  app.quit();
});

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    verifyCanonicalUserDataGuard,
    handleUserDataGuardAnomaly,
    detectCorruptSqliteDbHeader,
    handleCorruptSqliteBootRescue,
    prepareVersionedCompileCacheDir,
    detectExistingLiveDataArtifacts,
    resolveVerificationRuntime,
    isExactUrlOriginMatch,
    startDeviceBridgeBestEffort,
    resolveDesktopDataDir,
    ensureDeviceSealSecret,
    tryBindPort,
    isPortFreeFast,
    resolveAvailablePort,
    parseListeningPidsFromNetstat,
    isSafeLabryoProcessImage,
    parseAllowedExternalUrl,
    isAllowedMainWindowUrl,
    purgeLabryoTempReports,
    getStartCommand,
    getBackendPid,
    configureAutoLaunch,
    getDesktopAutoLaunchStatus,
    setDesktopAutoLaunch,
    isNextServerReadyStdout,
    shouldUseElectronRunAsNode,
    getElectronPdfRenderer,
    ensureElectronPdfRendererStarted,
    destroyElectronPdfRenderer,
    waitForNextReadinessSignal,
    notifyBackendStdoutReady,
    resetBackendStdoutReadiness,
    resolvePrintPageSize,
    buildElectronPrintOptions,
    resolveDesktopRuntimeConfig,
    getLanClientSetupFileUrl,
    resolveMainWindowBackgroundColor,
    saveMainWindowThemePreference,
    supportsNodeCompileCache,
    createCoordinatedWindowRevealer,
    REVEAL_SAFETY_FALLBACK_MS,
  };
}
