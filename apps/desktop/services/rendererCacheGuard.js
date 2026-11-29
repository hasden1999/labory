const fs = require('fs');
const path = require('path');

/**
 * Renderer Cache Hygiene & Static Asset Self-Healing Guard for Labryo Desktop (Electron 22 & 30).
 *
 * Protects laboratories against blank/unstyled/non-interactive UI caused by:
 *   1. Stale Chromium HTTP Cache, V8 Code Cache, or Service Worker entries surviving an app upgrade
 *      (where cached HTML references old `/_next/static/*.css|js` hashes that now return 404).
 *   2. Corrupted Cache / Service Worker state after sudden power cuts.
 *   3. LAN server upgrades where a thin client still holds older cached assets.
 *
 * SAFETY INVARIANT:
 *   This module NEVER touches `<userData>/data`, SQLite databases, backups, `localStorage`,
 *   `cookies`, or `indexedDB`. It clears ONLY ephemeral Chromium caches (`http cache`, `code cache`,
 *   `serviceworkers`, `cachestorage`).
 */

const CACHE_STAMP_FILENAME = 'renderer-cache-stamp.json';
const SAFE_STORAGE_TYPES = Object.freeze(['serviceworkers', 'cachestorage']);
const CRITICAL_NEXT_STATIC_RE = /^\/_next\/static\/.+\.(?:css|js)$/i;
const DEFAULT_MIN_HEAL_INTERVAL_MS = 8000;
const DEFAULT_HEAL_WINDOW_MS = 120000;
const DEFAULT_MAX_HEALS_PER_WINDOW = 2;

function normalizeOrigin(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Returns true strictly when `rawUrl` is a critical Next.js CSS or JS bundle
 * (`/_next/static/*.css` or `/_next/static/*.js`) served from the active app origin.
 */
function isCriticalNextStaticAssetUrl(rawUrl, allowedOriginOrUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const expectedOrigin = normalizeOrigin(allowedOriginOrUrl);
  if (!expectedOrigin) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.origin.toLowerCase() !== expectedOrigin) return false;
    return CRITICAL_NEXT_STATIC_RE.test(parsed.pathname || '');
  } catch {
    return false;
  }
}

/**
 * Evaluates whether a webRequest completion/error event represents a critical
 * Next.js static CSS/JS failure that warrants an automatic cache clear + hard reload.
 */
function shouldTriggerStaticAssetHeal({ url, statusCode, error, allowedOrigin }) {
  if (!isCriticalNextStaticAssetUrl(url, allowedOrigin)) {
    return false;
  }
  if (typeof error === 'string' && error.length > 0) {
    // Ignore normal aborted navigations (e.g. fast route transitions or window close)
    if (error === 'net::ERR_ABORTED') return false;
    return true;
  }
  const code = Number(statusCode);
  if (Number.isFinite(code) && (code === 404 || code === 410 || code >= 500)) {
    return true;
  }
  return false;
}

/**
 * Clears ONLY ephemeral Chromium caches (HTTP cache, V8 code cache, Service Workers, CacheStorage).
 * Preserves localStorage, cookies, IndexedDB, and all lab files under `<userData>/data`.
 */
async function clearRendererCaches(targetSession, options = {}) {
  const logger = typeof options.logger === 'function' ? options.logger : () => {};
  const result = {
    cleared: false,
    cacheCleared: false,
    codeCacheCleared: false,
    storageCleared: false,
  };

  if (!targetSession || typeof targetSession !== 'object') {
    return result;
  }

  if (typeof targetSession.clearCache === 'function') {
    try {
      await targetSession.clearCache();
      result.cacheCleared = true;
    } catch (err) {
      logger(`[Desktop CacheGuard] clearCache warning: ${err?.message || err}`);
    }
  }

  if (typeof targetSession.clearCodeCaches === 'function') {
    try {
      await targetSession.clearCodeCaches({});
      result.codeCacheCleared = true;
    } catch (err) {
      logger(`[Desktop CacheGuard] clearCodeCaches warning: ${err?.message || err}`);
    }
  }

  if (typeof targetSession.clearStorageData === 'function') {
    try {
      await targetSession.clearStorageData({ storages: [...SAFE_STORAGE_TYPES] });
      result.storageCleared = true;
    } catch (err) {
      logger(`[Desktop CacheGuard] clearStorageData warning: ${err?.message || err}`);
    }
  }

  result.cleared = result.cacheCleared || result.codeCacheCleared || result.storageCleared;
  return result;
}

function readCacheVersionStamp(stampPath) {
  if (!stampPath) return null;
  try {
    if (!fs.existsSync(stampPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(stampPath, 'utf-8'));
    if (parsed && typeof parsed.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {}
  return null;
}

function writeCacheVersionStamp(stampPath, payload) {
  if (!stampPath) return false;
  try {
    const dir = path.dirname(stampPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const serialized = JSON.stringify(payload, null, 2);
    const tmpPath = `${stampPath}.tmp.${process.pid}`;
    try {
      fs.writeFileSync(tmpPath, serialized, 'utf-8');
      fs.renameSync(tmpPath, stampPath);
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {}
      fs.writeFileSync(stampPath, serialized, 'utf-8');
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Checks whether the installed app version changed since the last run.
 * When a version change (or first version-stamped launch) is detected, automatically clears
 * ephemeral Chromium caches before the main window loads so stale chunk hashes never break the UI.
 */
async function ensureVersionCacheHygiene({ userDataDir, appVersion, session, logger }) {
  const log = typeof logger === 'function' ? logger : () => {};
  const currentVersion = String(appVersion || '').trim();
  if (!userDataDir || !currentVersion) {
    return { purged: false, reason: 'missing_params', previousVersion: null, currentVersion };
  }

  const stampPath = path.join(userDataDir, CACHE_STAMP_FILENAME);
  const previousVersion = readCacheVersionStamp(stampPath);

  if (previousVersion === currentVersion) {
    return { purged: false, reason: 'version_unchanged', previousVersion, currentVersion };
  }

  const clearResult = await clearRendererCaches(session, { logger: log });
  writeCacheVersionStamp(stampPath, {
    version: currentVersion,
    previousVersion: previousVersion || null,
    clearedAt: new Date().toISOString(),
  });

  log(
    `[Desktop CacheGuard] Version stamp updated (${previousVersion || 'none'} -> ${currentVersion}); ` +
      `cleared Chromium caches (http=${clearResult.cacheCleared}, code=${clearResult.codeCacheCleared}, sw=${clearResult.storageCleared}).`
  );

  return {
    purged: true,
    reason: previousVersion ? 'version_changed' : 'initial_stamp',
    previousVersion,
    currentVersion,
    clearResult,
  };
}

/**
 * Attaches loop-guarded automatic recovery to a Chromium session's webRequest hooks.
 * If any critical `/_next/static/*.css` or `*.js` bundle from the app's own origin fails
 * (e.g. HTTP 404/5xx or cache/SW network error), clears ephemeral caches and hard-reloads
 * the main window once (with strict rate limiting to prevent infinite reload loops).
 */
function attachStaticAssetSelfHeal({
  session,
  getWindow,
  getAllowedOrigin,
  isShuttingDown,
  logger,
  nowFn = () => Date.now(),
  minIntervalMs = DEFAULT_MIN_HEAL_INTERVAL_MS,
  windowMs = DEFAULT_HEAL_WINDOW_MS,
  maxHealsPerWindow = DEFAULT_MAX_HEALS_PER_WINDOW,
}) {
  const log = typeof logger === 'function' ? logger : () => {};
  if (!session || !session.webRequest || typeof session.webRequest.onCompleted !== 'function') {
    return {
      attached: false,
      detach: () => {},
      getStats: () => ({ totalHeals: 0, inFlight: false, recentHealTimestamps: [] }),
    };
  }

  let inFlight = false;
  let lastHealAt = 0;
  let totalHeals = 0;
  const recentHealTimestamps = [];

  const handleFailure = (details, kind) => {
    try {
      if (typeof isShuttingDown === 'function' && isShuttingDown()) return;
      const win = typeof getWindow === 'function' ? getWindow() : null;
      if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) return;
      const wc = win.webContents;
      if (!wc || (typeof wc.isDestroyed === 'function' && wc.isDestroyed())) return;

      // Only act on requests originating from the main UI window (never hidden print windows)
      if (
        typeof details?.webContentsId === 'number' &&
        typeof wc.id === 'number' &&
        details.webContentsId !== wc.id
      ) {
        return;
      }

      const allowedOrigin = typeof getAllowedOrigin === 'function' ? getAllowedOrigin() : '';
      const shouldHeal = shouldTriggerStaticAssetHeal({
        url: details?.url,
        statusCode: kind === 'completed' ? details?.statusCode : undefined,
        error: kind === 'error' ? details?.error : undefined,
        allowedOrigin,
      });
      if (!shouldHeal) return;

      const now = nowFn();
      // Drop timestamps outside sliding window
      while (recentHealTimestamps.length > 0 && now - recentHealTimestamps[0] > windowMs) {
        recentHealTimestamps.shift();
      }

      if (inFlight) return;
      if (lastHealAt > 0 && now - lastHealAt < minIntervalMs) return;
      if (recentHealTimestamps.length >= maxHealsPerWindow) {
        log(
          `[Desktop CacheGuard] Self-heal loop guard reached (${maxHealsPerWindow} attempts within ${Math.round(
            windowMs / 1000
          )}s) for ${details?.url}; skipping automatic reload.`
        );
        return;
      }

      inFlight = true;
      lastHealAt = now;
      totalHeals += 1;
      recentHealTimestamps.push(now);

      const reasonDesc =
        kind === 'error' ? `error=${details?.error}` : `HTTP ${details?.statusCode}`;
      log(
        `[Desktop CacheGuard] Critical static asset failed (${reasonDesc}) at ${details?.url} — ` +
          `purging Chromium caches and reloading (attempt ${recentHealTimestamps.length}/${maxHealsPerWindow}).`
      );

      Promise.resolve(clearRendererCaches(session, { logger: log }))
        .catch(() => {})
        .finally(() => {
          inFlight = false;
          try {
            if (typeof isShuttingDown === 'function' && isShuttingDown()) return;
            const liveWin = typeof getWindow === 'function' ? getWindow() : null;
            if (!liveWin || (typeof liveWin.isDestroyed === 'function' && liveWin.isDestroyed())) return;
            const liveWc = liveWin.webContents;
            if (!liveWc || (typeof liveWc.isDestroyed === 'function' && liveWc.isDestroyed())) return;
            if (typeof liveWc.reloadIgnoringCache === 'function') {
              liveWc.reloadIgnoringCache();
            } else if (typeof liveWin.reload === 'function') {
              liveWin.reload();
            }
          } catch (err) {
            log(`[Desktop CacheGuard] Hard reload failed: ${err?.message || err}`);
          }
        });
    } catch {}
  };

  const filter = { urls: ['http://*/_next/static/*', 'https://*/_next/static/*'] };
  session.webRequest.onCompleted(filter, (details) => handleFailure(details, 'completed'));
  if (typeof session.webRequest.onErrorOccurred === 'function') {
    session.webRequest.onErrorOccurred(filter, (details) => handleFailure(details, 'error'));
  }

  return {
    attached: true,
    detach: () => {
      try {
        session.webRequest.onCompleted(null);
      } catch {}
      try {
        if (typeof session.webRequest.onErrorOccurred === 'function') {
          session.webRequest.onErrorOccurred(null);
        }
      } catch {}
    },
    getStats: () => ({
      totalHeals,
      inFlight,
      recentHealTimestamps: [...recentHealTimestamps],
    }),
  };
}

module.exports = {
  CACHE_STAMP_FILENAME,
  SAFE_STORAGE_TYPES,
  DEFAULT_MIN_HEAL_INTERVAL_MS,
  DEFAULT_HEAL_WINDOW_MS,
  DEFAULT_MAX_HEALS_PER_WINDOW,
  normalizeOrigin,
  isCriticalNextStaticAssetUrl,
  shouldTriggerStaticAssetHeal,
  clearRendererCaches,
  readCacheVersionStamp,
  writeCacheVersionStamp,
  ensureVersionCacheHygiene,
  attachStaticAssetSelfHeal,
};
