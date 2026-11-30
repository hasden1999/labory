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

const { app, BrowserWindow, ipcMain, shell, dialog, Tray, Menu, nativeImage, Notification, powerMonitor, screen, session } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn, execSync } = require('child_process');
const http = require('http');
const https = require('https');
const net = require('net');
const os = require('os');
const dgram = require('dgram');

// Hardware Acceleration & Safe Rendering Mode for Windows 7 / 8 / 8.1 & 32-bit GPUs
const isLegacyWindows =
  process.platform === 'win32' &&
  (os.release().startsWith('6.1') || os.release().startsWith('6.2') || os.release().startsWith('6.3'));
const is32BitArch = process.arch === 'ia32';
const isSafeMode =
  process.argv.includes('--safe-mode') ||
  process.env.LABRYO_SAFE_MODE === '1' ||
  isLegacyWindows ||
  is32BitArch;

if (isSafeMode) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('disable-gpu-compositing');
  app.commandLine.appendSwitch('no-sandbox');
  // NOTE: Never append 'disable-software-rasterizer'. When GPU is disabled, Chromium requires SwiftShader for CPU rasterization.
} else {
  // Keep ignore-gpu-blocklist only; omit enable-zero-copy & enable-gpu-rasterization
  // which are prone to DXGI context wedging / blank screens after Windows sleep/idle.
  app.commandLine.appendSwitch('ignore-gpu-blocklist');
}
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
let lanServerUrl = null;
let lanServerOrigin = null;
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

  const envLanMode =
    process.env.LAB_LAN_CLIENT_MODE === '1' ||
    String(process.env.LAB_LAN_CLIENT_MODE || '').toLowerCase() === 'true';
  const fileMode = fileConfig && typeof fileConfig.mode === 'string' ? fileConfig.mode.trim().toUpperCase() : '';
  const fileLanMode = fileMode === 'LAN_CLIENT';

  // LAN Client Mode can be explicitly enabled on ia32 (recommended for 32-bit Win7 clients) or any machine via config/env
  const wantsLanClient = fileLanMode || envLanMode;
  const rawServerUrl =
    process.env.LAB_SERVER_URL ||
    process.env.LABRYO_SERVER_URL ||
    process.env.LAB_LAN_SERVER_URL ||
    (fileConfig && typeof fileConfig.serverUrl === 'string' ? fileConfig.serverUrl : '');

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
    8080;

  if (wantsLanClient && !normalized && !serverHostname && !serverId && !configError) {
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
    is32BitLocal: resolvedMode === 'LOCAL_32BIT',
    serverUrl: normalized ? normalized.url : null,
    serverOrigin: normalized ? normalized.origin : null,
    serverInfo: normalized,
    serverHostname,
    serverId,
    port: preferredPort,
    configPath,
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
    const bundledNode = path.join(resourcesPath || projectRoot, 'engine', 'node', 'node.exe');
    if (existsSyncFn(bundledNode)) {
      runtimeExe = bundledNode;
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
    const tmpPath = `${keyPath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmpPath, generated, { encoding: 'utf8', mode: 0o600 });
    try {
      fs.chmodSync(tmpPath, 0o600);
    } catch {}
    fs.renameSync(tmpPath, keyPath);
    try {
      fs.chmodSync(keyPath, 0o600);
    } catch {}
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

    // 2. Remove temporary report images, captions, and legacy PHI logs matching labryo_wa_* / labryo-wa-*
    const entries = fs.readdirSync(baseTempDir);
    const legacyPhiLogs = new Set(['labryo-wa-share.log', 'labryo-whatsapp-paste.log', 'labryo-preload.log']);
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
  lanServerUrl = desktopRuntimeConfig.serverUrl;
  lanServerOrigin = desktopRuntimeConfig.serverOrigin;

  if (isLanClientMode) {
    process.env.LAB_LAN_CLIENT_MODE = '1';
    delete process.env.LAB_32BIT_LOCAL_MODE;
    const msg = `[Desktop] ${is32BitArch ? '32-bit (ia32) ' : ''}LAN Client Mode active -> ${
      lanServerUrl || '(unconfigured serverUrl)'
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
  return updateService;
}

const displayScaleHelper = require('./services/displayScaleHelper');
const rendererCacheGuard = require('./services/rendererCacheGuard');
let _staticAssetSelfHealHandle = null;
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
    Promise.resolve(
      svc.start({
        port: targetPort,
        host: '0.0.0.0',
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
        fs.writeFileSync(userDbFile, JSON.stringify(seedData, null, 2), 'utf-8');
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

// Find Next.js CLI binary or bundled standalone server to spawn Node directly
function getStartCommand(projectRoot, portToUse = WEB_PORT) {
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
      'file:' + userSqliteDb.replace(/\\/g, '/') + '?connection_limit=1&socket_timeout=10000&busy_timeout=5000';

    const compileCacheDir = path.join(userDataDir, 'compile-cache');
    try {
      if (!fs.existsSync(compileCacheDir)) fs.mkdirSync(compileCacheDir, { recursive: true });
    } catch (e) {}

    const deviceSealSecret = ensureDeviceSealSecret(userDataDir);
    const useElectronNode = shouldUseElectronRunAsNode();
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
      HOSTNAME: '0.0.0.0',
      PORT: String(portToUse),
      NODE_ENV: 'production',
      LABRYO_APP_VERSION: app.getVersion(),
      NODE_SKIP_PLATFORM_CHECK: '1',
      ...renderEnv,
      ...(useElectronNode ? { ELECTRON_RUN_AS_NODE: '1' } : { NODE_COMPILE_CACHE: compileCacheDir }),
      ...(is32BitArch && !isLanClientMode ? { LAB_32BIT_LOCAL_MODE: '1' } : {}),
    };

    // Cap V8 memory on 32-bit/legacy architectures to prevent VirtualAlloc OOM crashes on 2GB RAM PCs
    if (process.arch === 'ia32' || (process.versions.electron && process.versions.electron.startsWith('22.'))) {
      extraEnv.NODE_OPTIONS = '--max-old-space-size=768';
      delete extraEnv.NODE_COMPILE_CACHE;
      delete extraEnv.ELECTRON_RUN_AS_NODE;
    }

    return {
      cmd: useElectronNode ? process.execPath : fs.existsSync(nodeBin) ? nodeBin : 'node',
      args: [serverScript],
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
    try {
      if (!fs.existsSync(compileCacheDir)) fs.mkdirSync(compileCacheDir, { recursive: true });
    } catch (e) {}

    const deviceSealSecret = ensureDeviceSealSecret(standalone.dataDir);

    return {
      cmd: nodeCmd,
      args: [standalone.script],
      cwd: standalone.cwd,
      extraEnv: {
        LABRYO_DATA_DIR: standalone.dataDir,
        LABRYO_DEVICE_SECRET: deviceSealSecret,
        HOSTNAME: '0.0.0.0',
        PORT: String(portToUse),
        NODE_ENV: 'production',
        NODE_COMPILE_CACHE: compileCacheDir,
        LABRYO_APP_VERSION: app.getVersion(),
        NODE_SKIP_PLATFORM_CHECK: '1',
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
        args: [bin, 'start', '-H', '0.0.0.0', '-p', String(portToUse)],
        cwd: path.join(projectRoot, 'apps', 'web'),
        extraEnv: {
          LABRYO_DEVICE_SECRET: fallbackDeviceSealSecret,
          LABRYO_APP_VERSION: app.getVersion(),
          NODE_SKIP_PLATFORM_CHECK: '1',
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
      PORT: String(portToUse),
      NODE_SKIP_PLATFORM_CHECK: '1',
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

// Fast HTTP Health & Readiness Check once port is open — verifies genuine Labryo response (and SQLite when checkDb=true)
function checkHttpHealth(port, timeoutMs = 2500, checkDb = false) {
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
      if (res.statusCode >= 200 && res.statusCode < 300) {
        let rawData = '';
        res.on('data', (chunk) => {
          rawData += chunk;
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(rawData);
            if (parsed && (parsed.ready === true || parsed.status === 'READY')) {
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
async function isServerReady(port = WEB_PORT, checkDb = false) {
  const portOpen = await checkTcpPort(port, '127.0.0.1', 300);
  if (!portOpen) {
    return false;
  }
  return await checkHttpHealth(port, checkDb ? 6500 : 2500, checkDb);
}

// Universal native port liberation (works on Windows 7, 8, 10, 11 via netstat + taskkill)
function freePortIfOccupied(port) {
  if (process.platform !== 'win32') return;
  try {
    const stdout = execSync('netstat -ano -p tcp', {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
      timeout: 3000,
    });
    const lines = stdout.split('\n');
    const portSuffix = `:${port}`;
    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 5) continue;
      const localAddr = parts[1] || '';
      const pid = parts[parts.length - 1];
      // Match port suffix regardless of OS language for 'LISTENING' state
      if (localAddr.endsWith(portSuffix) && /^\d+$/.test(pid)) {
        if (pid !== '0' && pid !== String(process.pid)) {
          try {
            console.log(`[Desktop] Liberating port ${port} by terminating PID ${pid}`);
            execSync(`taskkill /F /PID ${pid}`, { stdio: 'ignore', windowsHide: true, timeout: 2000 });
          } catch (e) {}
        }
      }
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
            execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore', windowsHide: true, timeout: 2500 });
          } else {
            try {
              process.kill(pid, 'SIGKILL');
            } catch (e) {}
          }
        } catch (e) {}
      } else {
        console.log(`[Desktop] Backend PID ${pid} exited cleanly without forceful taskkill.`);
      }
      backendProcess = null;
    }

    if (process.platform === 'win32') {
      try {
        if (await checkTcpPort(WEB_PORT, '127.0.0.1', 80)) {
          freePortIfOccupied(WEB_PORT);
        }
      } catch (e) {}
    }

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
    const startConfig = getStartCommand(projectRoot, WEB_PORT);
    console.log('[Desktop] Spawning server:', startConfig.cmd, startConfig.args.join(' '));

    const env = {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(WEB_PORT),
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

    let engineLogStream = null;
    let engineLogFile = null;
    try {
      const logDir = path.join(app.getPath('userData'), 'logs');
      if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
      engineLogFile = path.join(logDir, 'engine.log');

      // Safe automated log rotation (Cap at 5 MB to prevent disk exhaustion)
      if (fs.existsSync(engineLogFile)) {
        try {
          const stats = fs.statSync(engineLogFile);
          if (stats.size > 5 * 1024 * 1024) {
            const backupLog = path.join(logDir, 'engine.log.old');
            if (fs.existsSync(backupLog)) {
              try { fs.unlinkSync(backupLog); } catch (e) {}
            }
            fs.renameSync(engineLogFile, backupLog);
          }
        } catch (rotErr) {}
      }

      engineLogStream = fs.createWriteStream(engineLogFile, { flags: 'a' });
      engineLogStream.on('error', () => {});
      engineLogStream.write(
        `\n=== [${new Date().toISOString()}] Server Spawned (Port ${WEB_PORT}): ${startConfig.cmd} ${startConfig.args.join(' ')} ===\n`
      );
    } catch (e) {
      engineLogStream = null;
    }

    resetBackendStdoutReadiness();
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
      if (engineLogFile) {
        try {
          fs.appendFileSync(engineLogFile, msg);
        } catch (e) {}
      }
    });

    backendProcess.on('exit', (code, signal) => {
      const msg = `[Desktop] Web server process exited with code ${code}, signal ${signal}\n`;
      console.warn(msg);
      if (engineLogFile) {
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

function getLocalLanNetworkInfo() {
  const ips = [];
  const broadcasts = new Set(['255.255.255.255']);
  const prefixes = new Set();
  try {
    const interfaces = os.networkInterfaces();
    for (const ifaceList of Object.values(interfaces)) {
      for (const iface of ifaceList || []) {
        if (iface && iface.family === 'IPv4' && !iface.internal && iface.address) {
          ips.push(iface.address);
          const parts = iface.address.split('.');
          if (parts.length === 4) {
            const prefix = `${parts[0]}.${parts[1]}.${parts[2]}`;
            prefixes.add(prefix);
            broadcasts.add(`${prefix}.255`);
          }
        }
      }
    }
  } catch {}
  return { ips, broadcasts: Array.from(broadcasts), prefixes: Array.from(prefixes) };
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
    const generated = `host_${os.hostname()}_${Date.now().toString(36)}`;
    fs.mkdirSync(path.dirname(idPath), { recursive: true });
    fs.writeFileSync(idPath, generated, 'utf-8');
    lanHostId = generated;
    return generated;
  } catch {
    lanHostId = `host_${os.hostname()}`;
    return lanHostId;
  }
}

function startLanDiscoveryResponder() {
  if (isLanClientMode || lanDiscoveryServer) return;
  try {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('error', (err) => {
      console.warn('[Desktop LAN Discovery] Responder socket error:', err?.message || err);
    });
    sock.on('message', (msg, rinfo) => {
      try {
        const text = msg.toString('utf-8').trim();
        if (!text.startsWith('LABRYO_DISCOVER')) return;
        const { ips } = getLocalLanNetworkInfo();
        const payload = JSON.stringify({
          service: 'LABRYO_LIMS',
          serverId: resolveOrCreateHostId(),
          hostname: os.hostname(),
          port: WEB_PORT,
          ips,
        });
        const buf = Buffer.from(payload, 'utf-8');
        sock.send(buf, 0, buf.length, rinfo.port, rinfo.address);
      } catch {}
    });
    sock.bind(LAN_DISCOVERY_PORT, () => {
      try {
        sock.setBroadcast(true);
      } catch {}
      console.log(`[Desktop LAN Discovery] UDP beacon active on port ${LAN_DISCOVERY_PORT}`);
    });
    lanDiscoveryServer = sock;
  } catch (err) {
    console.warn('[Desktop LAN Discovery] Could not start UDP beacon:', err?.message || err);
  }
}

function stopLanDiscoveryResponder() {
  if (lanDiscoveryServer) {
    try {
      lanDiscoveryServer.close();
    } catch {}
    lanDiscoveryServer = null;
  }
}

function persistLanClientConfig(patch) {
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
    const merged = {
      ...existing,
      mode: 'LAN_CLIENT',
      ...patch,
      lastConnectedAt: new Date().toISOString(),
    };
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, JSON.stringify(merged, null, 2), 'utf-8');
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
      if (merged.port) desktopRuntimeConfig.port = merged.port;
    }
  } catch (err) {
    console.warn('[Desktop LAN Client] Failed persisting updated lan-client.json:', err?.message || err);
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
          if (parsed && parsed.service === 'LABRYO_LIMS') {
            responses.push({ ...parsed, fromIp: rinfo.address });
          }
        } catch {}
      });
      sock.bind(0, () => {
        try {
          sock.setBroadcast(true);
        } catch {}
        const probe = Buffer.from('LABRYO_DISCOVER_V1', 'utf-8');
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

// Main-process background recovery loop (immune to browser CORS; auto-loads app the instant server responds)
function startMainProcessRecoveryLoop() {
  if (recoveryInterval) return;
  let ticks = 0;
  const intervalMs = isLanClientMode ? 2000 : 1000;
  recoveryInterval = setInterval(async () => {
    if (isQuitting) {
      clearInterval(recoveryInterval);
      recoveryInterval = null;
      return;
    }
    if (isRestoreInProgress) {
      return;
    }
    ticks++;
    try {
      if (isLanClientMode) {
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
          if (splashWindow && !splashWindow.isDestroyed()) {
            splashWindow.destroy();
            splashWindow = null;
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
        }
        return;
      }

      const ready = await isServerReady(WEB_PORT);
      if (ready) {
        clearInterval(recoveryInterval);
        recoveryInterval = null;
        if (splashWindow && !splashWindow.isDestroyed()) {
          splashWindow.destroy();
          splashWindow = null;
        }
        if (!mainWindow || mainWindow.isDestroyed()) {
          createMainWindow();
        }
        mainWindow.loadURL(`http://127.0.0.1:${WEB_PORT}`);
        if (!mainWindow.isVisible()) {
          mainWindow.show();
          mainWindow.maximize();
        }
        mainWindow.focus();
        return;
      }

      // Every 6 seconds, if backend process exited, respawn it (with fallback port if needed)
      if (ticks % 6 === 0 && (!backendProcess || backendProcess.exitCode !== null)) {
        console.warn('[Desktop Recovery] Backend process not running, respawning...');
        await ensureServerStarted({
          forceFallbackPort: ticks >= 12,
          disableCompileCache: ticks >= 6,
        });
      } else if (ticks > 0 && ticks % 18 === 0 && backendProcess && backendProcess.exitCode === null) {
        // Watchdog for hung live process inside recovery loop (alive for 18s without passing readiness)
        console.warn('[Desktop Watchdog] Backend process is alive but unresponsive for 18s; restarting hung backend...');
        appendDesktopLog('[Desktop Watchdog] WARN: Hung live backend detected in recovery loop, restarting...');
        await killBackendProcess({ forRestart: true });
        await ensureServerStarted({ disableCompileCache: true });
      }
    } catch (e) {}
  }, intervalMs);
}

// Main sequence to poll server and seamlessly transition from splash to main window
async function startAndLoadApp(serverStartPromise = null) {
  tracer.mark('Server Startup Sequence Triggered (T2)');

  if (isLanClientMode) {
    updateSplashStatus('جاري الاتصال بالخادم المركزي عبر الشبكة المحلية...');
    let ready = false;
    if (lanServerUrl) {
      const startPollTime = Date.now();
      const maxLanAttempts = 10; // Fast ~3s check of last known IP before automatic LAN discovery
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
      updateSplashStatus('تغيّر عنوان الشبكة؟ جاري البحث التلقائي عن الخادم المركزي...');
      const discovered = await discoverLanServerUrl(desktopRuntimeConfig);
      if (discovered) {
        lanServerUrl = discovered;
        lanServerOrigin = discovered;
        ready = true;
      }
    }

    if (ready && lanServerUrl) {
      syncHostIdentityToConfig(lanServerUrl).catch(() => {});
      if (recoveryInterval) {
        clearInterval(recoveryInterval);
        recoveryInterval = null;
      }
      updateSplashStatus('تم الاتصال بالخادم المركزي — جاري فتح النظام...');

      if (!mainWindow || mainWindow.isDestroyed()) {
        createMainWindow();
      }

      // Lazy-load updateService & register updater IPC handlers BEFORE renderer loads
      initializeUpdateService(mainWindow);

      tracer.mark('Navigating Main Window to LAN Server URL (T4)');
      mainWindow.loadURL(lanServerUrl);

      let windowShown = false;
      const revealLanWindow = () => {
        if (windowShown) return;
        windowShown = true;
        isPreWarmed = true;
        tracer.mark('Revealing Main Window (LAN Client TTI - T5)');
        tracer.summary();
        if (splashWindow && !splashWindow.isDestroyed()) {
          splashWindow.destroy();
          splashWindow = null;
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.show();
          mainWindow.maximize();
          mainWindow.focus();
        }
      };

      mainWindow.once('ready-to-show', revealLanWindow);
      mainWindow.webContents.once('dom-ready', () => {
        tracer.mark('DOM Content Ready (T4.5)');
        setTimeout(revealLanWindow, 20);
      });
      setTimeout(revealLanWindow, 2000);
    } else {
      if (splashWindow && !splashWindow.isDestroyed()) {
        splashWindow.destroy();
        splashWindow = null;
      }
      if (!mainWindow || mainWindow.isDestroyed()) {
        createMainWindow();
      }
      mainWindow.loadURL(
        'data:text/html;charset=utf-8,' +
          encodeURIComponent(getLanErrorHtml(lanServerUrl, desktopRuntimeConfig?.configError))
      );
      mainWindow.show();
      mainWindow.maximize();
      startMainProcessRecoveryLoop();
    }
    return;
  }

  updateSplashStatus('جاري إقلاع محرك النظام المحلي...');
  try {
    if (serverStartPromise) {
      await serverStartPromise;
    } else {
      await ensureServerStarted();
    }
  } catch (err) {
    console.error('[Desktop] Error awaiting server start promise:', err);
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
    mainWindow.loadURL(appUrl);

    let windowShown = false;
    const revealMainWindow = () => {
      if (windowShown) return;
      windowShown = true;
      isPreWarmed = true;
      tracer.mark('Revealing Main Window (TTI - T5)');
      tracer.summary();
      if (splashWindow && !splashWindow.isDestroyed()) {
        splashWindow.destroy();
        splashWindow = null;
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.maximize();
        mainWindow.focus();
      }

      // Non-blocking Win7-safe notice when running locally on 32-bit (ia32)
      if (is32BitArch && !isLanClientMode) {
        setTimeout(notify32BitLocalLimitOnce, 1200);
      }

      // Pre-warm hot catalog + primary API routes so V8 compiles route chunks & fills payload caches
      // (especially important under ELECTRON_RUN_AS_NODE=1 where NODE_COMPILE_CACHE is unavailable)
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

      // Pre-warm pooled hidden PDF/Image Electron window after initial user interactions settle
      setTimeout(() => {
        try {
          if (!isQuitting && !isShuttingDown && _electronPdfRenderer) {
            _electronPdfRenderer.preWarm().catch(() => {});
          }
        } catch (e) {}
      }, 12000);

      // Start Medical Device Bridge Daemon on 0.0.0.0:5000 (ASTM E1381/HL7)
      if (deviceBridgeService) {
        setTimeout(() => {
          startDeviceBridgeBestEffort();
        }, 1500);
      }
    };

    mainWindow.once('ready-to-show', revealMainWindow);
    mainWindow.webContents.once('dom-ready', () => {
      tracer.mark('DOM Content Ready (T4.5)');
      setTimeout(revealMainWindow, 20);
    });

    setTimeout(revealMainWindow, 2000);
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
}

// Show or restore main window instantly
function showMainWindow() {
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

  if (!mainWindow.isVisible()) {
    mainWindow.show();
    mainWindow.maximize();
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.focus();
}

// Safe icon resolution functions for production packaging & system tray
function getTrayIcon() {
  const candidates = [
    path.join(__dirname, 'assets', 'tray-icon.png'),
    path.join(__dirname, 'assets', 'icon.png'),
    path.join(process.resourcesPath || '', 'assets', 'tray-icon.png'),
    path.join(process.resourcesPath || '', 'assets', 'icon.png'),
    path.join(findProjectRoot(), 'apps', 'desktop', 'assets', 'tray-icon.png'),
    path.join(findProjectRoot(), 'apps', 'desktop', 'assets', 'icon.png'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const img = nativeImage.createFromPath(p);
      if (!img.isEmpty()) {
        return img.resize({ width: 16, height: 16 });
      }
    }
  }
  return nativeImage.createEmpty();
}

function getWindowIcon() {
  const candidates = [
    path.join(__dirname, 'assets', 'app.ico'),
    path.join(__dirname, 'assets', 'icon.png'),
    path.join(process.resourcesPath || '', 'assets', 'app.ico'),
    path.join(process.resourcesPath || '', 'assets', 'icon.png'),
    path.join(findProjectRoot(), 'apps', 'desktop', 'assets', 'app.ico'),
    path.join(findProjectRoot(), 'apps', 'desktop', 'assets', 'icon.png'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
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

// Initialize system tray with Arabic controls
function createTray() {
  if (tray) return;

  try {
    const icon = getTrayIcon();
    tray = new Tray(icon);
    tray.setToolTip('Labryo LIMS - نظام إدارة المختبرات الطبية والتشخيص الذكي');

    const updateContextMenu = () => {
      let autoLaunch = false;
      try {
        autoLaunch = app.getLoginItemSettings().openAtLogin;
      } catch (e) {}

      const contextMenu = Menu.buildFromTemplate([
        {
          label: 'نظام لابريو الطبي (قيد العمل في الخلفية)',
          enabled: false,
        },
        { type: 'separator' },
        {
          label: '⚡ فتح واجهة النظام (إظهار فوري)',
          click: () => showMainWindow(),
        },
        { type: 'separator' },
        {
          label: '🚀 التشغيل التلقائي مع بدء الويندوز',
          type: 'checkbox',
          checked: autoLaunch,
          click: (menuItem) => {
            configureAutoLaunch(menuItem.checked);
          },
        },
        {
          label: '🔄 إعادة تشغيل محرك النظام',
          click: async () => {
            if (isLanClientMode) {
              if (lanServerUrl && mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.loadURL(lanServerUrl);
              } else {
                startMainProcessRecoveryLoop();
              }
              return;
            }
            await killBackendProcess({ forRestart: true });
            await ensureServerStarted();
            startMainProcessRecoveryLoop();
          },
        },
        {
          label: '☁️ التحقق من وجود تحديثات...',
          click: () => {
            initializeUpdateService(mainWindow).checkForUpdates(true);
          },
        },
        { type: 'separator' },
        {
          label: '❌ خروج نهائي وإيقاف الخدمات (Exit)',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.hide();
            }
            if (splashWindow && !splashWindow.isDestroyed()) {
              splashWindow.destroy();
              splashWindow = null;
            }
            triggerGracefulQuit();
          },
        },
      ]);

      tray.setContextMenu(contextMenu);
    };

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
    if (wMm >= 20 && wMm <= 120 && hMm >= 12 && hMm <= 100) {
      return { width: Math.round(wMm * 1000), height: Math.round(hMm * 1000) };
    }
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.pathname.includes('/barcode')) {
      const w = Number(parsed.searchParams.get('widthMm'));
      const h = Number(parsed.searchParams.get('heightMm'));
      if (Number.isFinite(w) && w >= 20 && w <= 120 && Number.isFinite(h) && h >= 12 && h <= 100) {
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
  const resolvedPageSize = resolvePrintPageSize(
    cleanUrl.toString(),
    opts.pageSizeMm || opts.paperSize
  );
  const silent = opts.silent !== undefined ? Boolean(opts.silent) : true;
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
  if (isBarcodePrint) {
    electronPrintOpts.scaleFactor = 100;
    electronPrintOpts.landscape = false;
  }
  if (resolvedPageSize) {
    electronPrintOpts.pageSize = resolvedPageSize;
  }

  let viewportSize = null;
  if (
    isBarcodePrint &&
    resolvedPageSize &&
    typeof resolvedPageSize === 'object' &&
    Number.isFinite(resolvedPageSize.width) &&
    Number.isFinite(resolvedPageSize.height)
  ) {
    const pxPerMm = 96 / 25.4;
    viewportSize = {
      width: Math.max(120, Math.min(Math.ceil((resolvedPageSize.width / 1000) * pxPerMm), 1600)),
      height: Math.max(80, Math.min(Math.ceil((resolvedPageSize.height / 1000) * pxPerMm), 1600)),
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

async function executeSilentPrint(rawUrl, printOptions) {
  const {
    cleanUrl,
    silent,
    electronPrintOpts,
    viewportSize,
  } = buildElectronPrintOptions(rawUrl, printOptions);

  // Reuse pooled hidden BrowserWindow for fast silent printing (avoids spawning/destroying a Chromium renderer per print)
  if (silent) {
    try {
      const renderer = getElectronPdfRenderer();
      return await renderer.printUrl(cleanUrl, electronPrintOpts, {
        allowOrigin: isLanClientMode ? lanServerOrigin : null,
        viewportSize,
      });
    } catch (err) {
      return { success: false, error: err?.message || 'Print failed' };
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
    await printWin.loadURL(cleanUrl);
    await waitForPrintContentReady(printWin);

    if (printWin.isDestroyed()) {
      return { success: false, error: 'Print window closed unexpectedly' };
    }

    return await new Promise((resolve) => {
      printWin.webContents.print(electronPrintOpts, (success, failureReason) => {
        closeSafely();
        resolve({ success: Boolean(success), failureReason: failureReason || '' });
      });
    });
  } catch (err) {
    closeSafely();
    return { success: false, error: err?.message || 'Print failed' };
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
    title: 'Labryo (لابريو) - نظام إدارة المختبرات الطبية والتشخيص الذكي',
    backgroundColor: '#090d16',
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

  // Enforce adaptive zoom across navigations, loads, resizes, and display DPI changes
  mainWindow.webContents.on('dom-ready', () => applyAdaptiveMainWindowZoom('dom-ready'));
  mainWindow.webContents.on('did-finish-load', () => applyAdaptiveMainWindowZoom('did-finish-load'));
  mainWindow.webContents.on('did-navigate', () => applyAdaptiveMainWindowZoom('did-navigate'));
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

  // Intercept fallback retry navigation from data: URL if preload wasn't used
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
    }
  });

  // Self-heal if page navigation ever fails due to transient startup delay or LAN disconnect
  mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return; // Ignore aborted loads
    if (isLanClientMode) {
      if (validatedURL && !validatedURL.startsWith('data:')) {
        console.warn(`[Desktop LAN Client] Main frame failed to load ${validatedURL} (${errorCode}: ${errorDescription}), activating LAN recovery...`);
        mainWindow.loadURL(
          'data:text/html;charset=utf-8,' +
            encodeURIComponent(getLanErrorHtml(lanServerUrl, errorDescription || desktopRuntimeConfig?.configError))
        );
        startMainProcessRecoveryLoop();
      }
      return;
    }
    if (validatedURL && validatedURL.startsWith('http://127.0.0.1')) {
      console.warn(`[Desktop] Main frame failed to load (${errorCode}), activating auto-recovery...`);
      mainWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(getErrorHtml()));
      startMainProcessRecoveryLoop();
    }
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

  // Clean instant exit: hide window in first tick (<50ms) and gracefully terminate all services
  mainWindow.on('close', () => {
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.hide();
      }
      if (splashWindow && !splashWindow.isDestroyed()) {
        splashWindow.destroy();
        splashWindow = null;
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
      mainWindow.loadURL(
        'data:text/html;charset=utf-8,' +
          encodeURIComponent(getLanErrorHtml(lanServerUrl, desktopRuntimeConfig?.configError))
      );
    }
    startMainProcessRecoveryLoop();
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
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.hide();
  }
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.destroy();
    splashWindow = null;
  }
  triggerGracefulQuit();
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

  return await executeSilentPrint(url, printOptions);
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
    const pages = await renderer.renderImages({
      url: reportUrl,
      format: 'jpeg',
      quality: 92,
      width: 840,
      height: 1122,
      allowOrigin: isLanClientMode ? lanServerOrigin : null,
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

ipcMain.handle('clipboard:read-text', () => {
  const { clipboard } = require('electron');
  return clipboard.readText();
});

ipcMain.handle('clipboard:write-image', async (_event, payload) => {
  try {
    const { clipboard, nativeImage } = require('electron');
    const base64Data = typeof payload === 'string' ? payload : payload?.base64Data;
    if (!base64Data) return { success: false, error: 'Missing image data' };
    const clean = base64Data.replace(/^data:image\/\w+;base64,/, '');
    const img = nativeImage.createFromBuffer(Buffer.from(clean, 'base64'));
    clipboard.writeImage(img);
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
  try {
    const allImages =
      Array.isArray(imagesBase64) && imagesBase64.length > 0
        ? imagesBase64.filter(Boolean)
        : imageBase64
          ? [imageBase64]
          : [];

    trace(`share-direct invoked imageCount=${allImages.length}`);
    const { clipboard, nativeImage } = require('electron');
    const ts = Date.now();
    const randSuffix = crypto.randomBytes(4).toString('hex');

    for (let idx = 0; idx < allImages.length; idx++) {
      const rawB64 = allImages[idx];
      const clean = String(rawB64).replace(/^data:image\/\w+;base64,/, '');
      const buf = Buffer.from(clean, 'base64');
      const img = nativeImage.createFromBuffer(buf);
      if (img.isEmpty()) continue;

      if (idx === 0) {
        clipboard.writeImage(img);
        trace('clipboard-image-ready');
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
    const targetUrl = 'whatsapp://send?phone=' + cleanPhone + (encodedText ? '&text=' + encodedText : '');

    let opened = false;
    try {
      await shell.openExternal(targetUrl);
      opened = true;
      trace('protocol-open-ok');
    } catch {
      trace('protocol-open-failed');
    }
    if (!opened) return { success: false, error: 'تطبيق واتساب لسطح المكتب غير مثبت أو لا يستجيب' };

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
          error: 'تعذر العثور على ملف أتمتة اللصق (whatsappAutoPaste.ps1). يرجى تحديث التطبيق.',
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
                error: 'تم فتح واتساب لكن تعذر لصق صور التقرير تلقائياً. أعد المحاولة أو أرفق الصور يدوياً.',
              });
            } else {
              trace('auto-paste-ok');
              resolve({ success: true });
            }
          }
        );
      });

      if (!pasteResult.success) {
        return { success: false, mode: 'desktop', error: pasteResult.error };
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
    restoreMainWindowFocus();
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
      let ready = await isServerReady(WEB_PORT, true);
      if (!ready && !isQuitting && !isShuttingDown) {
        // Double-check after a short pause on wake/unlock to distinguish transient OS resume jitter from a hung process
        await new Promise((r) => setTimeout(r, 1200));
        ready = await isServerReady(WEB_PORT, true);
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
  const WATCHDOG_INTERVAL_MS = 15000;
  const MAX_CONSECUTIVE_FAILURES = 3;

  watchdogInterval = setInterval(async () => {
    if (watchdogBusy) {
      return;
    }
    watchdogBusy = true;
    try {
      if (isQuitting || isShuttingDown || isRestoreInProgress || recoveryInterval || activeServerStartPromise) {
        return;
      }
      const healthy = await isServerReady(WEB_PORT, true);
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
        consecutiveWatchdogFailures = 0;
        console.warn('[Desktop Watchdog] Backend failed 3 consecutive checks; restarting hung/dead server...');
        appendDesktopLog('[Desktop Watchdog] ERROR: Restarting hung/dead backend after 3 consecutive health failures.');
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
  // Wipe any leftover temporary patient report images/captions from prior sessions
  purgeLabryoTempReports();
  applyDesktopRuntimeConfig();

  // Ensure writable LABRYO_DATA_DIR & persistent per-install LABRYO_DEVICE_SECRET are initialized in main process (shared with deviceBridgeService & backend)
  try {
    lastUserDataGuardResult = verifyCanonicalUserDataGuard();
    if (
      !isLanClientMode &&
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
    const initialDataDir = resolveDesktopDataDir();
    if (initialDataDir) {
      process.env.LABRYO_DATA_DIR = initialDataDir;
    }
    if (!isLanClientMode) {
      ensureDeviceSealSecret(initialDataDir);
    }
  } catch {}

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

  // In LAN Client Mode (e.g. ia32 thin client), never spawn local Next.js server or DB writer
  const serverStartPromise = isLanClientMode ? Promise.resolve(true) : ensureServerStarted();
  const trackedStartPromise = Promise.resolve(serverStartPromise).finally(() => {
    if (activeServerStartPromise === trackedStartPromise) {
      activeServerStartPromise = null;
    }
  });
  activeServerStartPromise = trackedStartPromise;

  if (!isLanClientMode) {
    startLanDiscoveryResponder();
  }

  // Disable automatic background launch with Windows boot
  configureAutoLaunch(false);

  // Show lightweight splash window first so Node.js backend gets 100% of CPU & Disk I/O during cold boot
  createSplashWindow();
  tracer.mark('Splash Window Created');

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
    initializeUpdateService(mainWindow);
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
    detectExistingLiveDataArtifacts,
    resolveVerificationRuntime,
    isExactUrlOriginMatch,
    startDeviceBridgeBestEffort,
    resolveDesktopDataDir,
    ensureDeviceSealSecret,
    tryBindPort,
    isPortFreeFast,
    resolveAvailablePort,
    parseAllowedExternalUrl,
    purgeLabryoTempReports,
    getStartCommand,
    getBackendPid,
    configureAutoLaunch,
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
  };
}
