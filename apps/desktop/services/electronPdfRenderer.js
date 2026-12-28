'use strict';

const http = require('http');
const crypto = require('crypto');
const os = require('os');

const DEFAULT_TIMEOUT_MS = 25000;
const DEFAULT_IDLE_DESTROY_MS = 5 * 60 * 1000; // Reclaim hidden Chromium renderer RAM after 5m idle
const HIGH_MEM_IDLE_DESTROY_MS = 30 * 60 * 1000; // Keep renderer warm longer on >= 6 GB RAM hosts
const DEFAULT_MAX_BODY_BYTES = 25 * 1024 * 1024; // 25 MB for reports with embedded logos/letterheads
const SAFE_LOOPBACK_HOST_RE = /^(127\.0\.0\.1|localhost)$/i;

function timingSafeTokenMatch(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isAllowedLoopbackUrl(rawUrl, extraAllowedOrigin = null) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (SAFE_LOOPBACK_HOST_RE.test(parsed.hostname)) {
      return true;
    }
    if (extraAllowedOrigin && parsed.origin === extraAllowedOrigin) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function normalizeSafeLoopbackBaseUrl(rawBaseUrl) {
  if (typeof rawBaseUrl !== 'string' || !rawBaseUrl.trim()) return null;
  try {
    const parsed = new URL(rawBaseUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!SAFE_LOOPBACK_HOST_RE.test(parsed.hostname)) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function extractSafeHttpOrigin(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

async function waitForWindowContentReady(win, maxWaitMs = 2000) {
  if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) return;
  const wc = win.webContents;
  if (!wc || typeof wc.executeJavaScript !== 'function') return;
  try {
    await wc.executeJavaScript(`
      new Promise(function(resolve) {
        var settled = false;
        var finish = function() {
          if (settled) return;
          settled = true;
          setTimeout(resolve, 40);
        };
        setTimeout(finish, ${Math.max(200, Math.min(Number(maxWaitMs) || 2000, 5000))});
        var fontsPromise = (typeof document !== 'undefined' && document.fonts && document.fonts.ready)
          ? document.fonts.ready.catch(function() {})
          : Promise.resolve();
        var imgs = (typeof document !== 'undefined' && document.images)
          ? Array.prototype.slice.call(document.images)
          : [];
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
  } catch {
    // Ignore script evaluation errors on minimal/mocked windows
  }
}

function readJsonBody(req, maxBodyBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (statusCode, message) => {
      if (settled) return;
      settled = true;
      const err = new Error(message);
      err.statusCode = statusCode;
      reject(err);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBodyBytes) {
        fail(413, 'Render payload exceeds maximum allowed size');
        try {
          req.destroy();
        } catch {}
        return;
      }
      chunks.push(chunk);
    });

    req.on('error', (err) => {
      fail(400, err?.message || 'Request read error');
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('Invalid JSON payload');
        err.statusCode = 400;
        reject(err);
      }
    });
  });
}

function sendJson(res, statusCode, payload) {
  if (res.headersSent || res.writableEnded) return;
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/**
 * Pooled hidden Electron BrowserWindow renderer + authenticated loopback HTTP micro-server.
 * Eliminates launching a second headless Chrome/Edge browser via Puppeteer inside desktop builds.
 */
const RENDER_DOC_CSP =
  "default-src 'self'; script-src 'none'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function buildRenderDocCsp(extraLoopbackOrigin = null) {
  const safeBase = normalizeSafeLoopbackBaseUrl(extraLoopbackOrigin);
  if (!safeBase) {
    return RENDER_DOC_CSP;
  }
  return `default-src 'self' ${safeBase}; script-src 'none'; img-src 'self' ${safeBase} data: blob:; style-src 'self' ${safeBase} 'unsafe-inline'; font-src 'self' ${safeBase} data:; object-src 'none'; base-uri 'self' ${safeBase}; form-action 'none'; frame-ancestors 'none'`;
}

/**
 * Strict SSRF URL allowlist for hidden PDF/image render windows (AUD-44).
 * Permits ONLY:
 *   - `about:blank`
 *   - `data:image/(png|jpeg|jpg|webp|gif|svg+xml)` and `data:font/...` / `data:application/font-...`
 *   - `blob:http://127.0.0.1:<port>/...` or `blob:http://localhost:<port>/...`
 *   - `http://127.0.0.1:<port>/*` or `http://localhost:<port>/*` matching allowed loopback origins
 * Blocks ALL external hosts, LAN IPs, metadata IPs (169.254.169.254), `file:///`, `ftp://`, `javascript:`, etc.
 */
function isAllowedRenderRequestUrl(rawUrl, allowedOrigins = []) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed === 'about:blank') return true;

  if (/^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml)(?:;charset=[^;,]+)?(?:;base64)?,/i.test(trimmed)) {
    return true;
  }
  if (/^data:(?:font\/(?:woff2?|ttf|otf)|application\/(?:font-woff2?|x-font-ttf|octet-stream))(?:;charset=[^;,]+)?;base64,/i.test(trimmed)) {
    return true;
  }

  if (trimmed.startsWith('blob:')) {
    const inner = trimmed.slice('blob:'.length);
    try {
      const parsedInner = new URL(inner);
      if (parsedInner.protocol !== 'http:') return false;
      if (parsedInner.hostname !== '127.0.0.1' && parsedInner.hostname !== 'localhost') return false;
      return allowedOrigins.length === 0 || allowedOrigins.includes(parsedInner.origin);
    } catch {
      return false;
    }
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:') return false;
    if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') return false;
    if (allowedOrigins.length > 0 && !allowedOrigins.includes(parsed.origin)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function resolveDisplayScaleFactor() {
  try {
    const electron = require('electron');
    if (electron && electron.screen && typeof electron.screen.getPrimaryDisplay === 'function') {
      const disp = electron.screen.getPrimaryDisplay();
      const sf = Number(disp?.scaleFactor);
      if (Number.isFinite(sf) && sf >= 0.5 && sf <= 4) {
        return sf;
      }
    }
  } catch {}
  return 1;
}

function supportsUsePrinterDefaultPageSize() {
  try {
    const raw = String(process?.versions?.electron || '').trim();
    if (!raw) return false;
    const major = parseInt(raw.split('.')[0], 10);
    return Number.isFinite(major) && major >= 41;
  } catch {
    return false;
  }
}

const VALID_DEVICE_TOKEN_RE = /^lab_[0-9a-f]{48}$/;

function sanitizeDeviceToken(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  return VALID_DEVICE_TOKEN_RE.test(trimmed) ? trimmed : '';
}

function buildAuthExtraHeaders(cookieHeader, deviceToken) {
  const safeToken = sanitizeDeviceToken(deviceToken);
  let safeCookie =
    typeof cookieHeader === 'string' ? cookieHeader.replace(/[\r\n]+/g, '').trim() : '';

  if (safeToken && !/(?:^|;\s*)labryo_device_token=/.test(safeCookie)) {
    safeCookie = safeCookie
      ? `${safeCookie}; labryo_device_token=${safeToken}`
      : `labryo_device_token=${safeToken}`;
  }

  const lines = [];
  if (safeCookie) lines.push(`Cookie: ${safeCookie}`);
  if (safeToken) lines.push(`x-device-token: ${safeToken}`);
  return lines.length > 0 ? `${lines.join('\n')}\n` : '';
}

async function inspectThermalReceiptDom(win) {
  const wc = win && win.webContents;
  if (!wc || typeof wc.executeJavaScript !== 'function') {
    return { ok: true, heightPx: null };
  }
  try {
    const raw = await wc.executeJavaScript(`
      (function() {
        var root = document.getElementById('labryo-thermal-receipt-root');
        var bodyText = (document.body && document.body.innerText ? document.body.innerText : '').trim();
        var href = typeof window.location === 'object' && window.location ? String(window.location.href || '') : '';
        if (!root) {
          return { ok: false, hasRoot: false, textPreview: bodyText.slice(0, 260), href: href };
        }
        var rect = typeof root.getBoundingClientRect === 'function' ? root.getBoundingClientRect() : null;
        var rootH = Math.max(rect && Number(rect.height) ? Number(rect.height) : 0, Number(root.scrollHeight) || 0);
        var rootText = (root.innerText || root.textContent || '').trim();
        return {
          ok: rootH > 0 && rootText.length > 0,
          hasRoot: true,
          heightPx: rootH,
          textLen: rootText.length,
          textPreview: rootText.slice(0, 120),
          href: href
        };
      })()
    `);
    // Backward compatibility with minimal unit test mocks that return numeric pixel height directly
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      return { ok: true, heightPx: raw };
    }
    if (!raw || typeof raw !== 'object') {
      return { ok: true, heightPx: null };
    }
    if (raw.ok === true) {
      const h = Number(raw.heightPx);
      return { ok: true, heightPx: Number.isFinite(h) && h > 0 ? h : null };
    }

    let extractedMsg = '';
    const preview = typeof raw.textPreview === 'string' ? raw.textPreview.trim() : '';
    if (preview.startsWith('{') && preview.includes('"')) {
      try {
        const parsed = JSON.parse(preview);
        extractedMsg = String(parsed?.message || parsed?.error || '').trim();
      } catch {}
    }
    const hrefStr = typeof raw.href === 'string' ? raw.href : '';
    if (!extractedMsg && hrefStr.includes('/connect')) {
      extractedMsg = 'هذا الجهاز غير مقترن بالسيرفر الرئيسي أو انتهت جلسة الاقتران — أعد فتح صفحة الربط (/connect).';
    }
    if (!extractedMsg) {
      extractedMsg =
        raw.hasRoot === false
          ? 'تعذر تحميل محتوى الفاتورة الحرارية من الخادم (تحقق من الاتصال وصلاحية الجهاز).'
          : 'محتوى الفاتورة الحرارية فارغ ولم يُرسل للطابعة لمنع طباعة ورقة بيضاء.';
    }
    return { ok: false, heightPx: null, error: extractedMsg };
  } catch {
    return { ok: true, heightPx: null };
  }
}

async function measureThermalReceiptPageSize(win, autoMeasureConfig, preMeasuredPx = null) {
  if (!autoMeasureConfig || typeof autoMeasureConfig !== 'object') return null;
  const widthMm = Math.max(48, Math.min(88, Number(autoMeasureConfig.widthMm) || 80));
  const minHeightMm = Math.max(20, Number(autoMeasureConfig.minHeightMm) || 45);
  const maxHeightMm = Math.max(minHeightMm, Number(autoMeasureConfig.maxHeightMm) || 2000);

  let measuredPx =
    typeof preMeasuredPx === 'number' && Number.isFinite(preMeasuredPx) && preMeasuredPx > 0
      ? preMeasuredPx
      : null;
  const wc = win && win.webContents;
  if (measuredPx === null && wc && typeof wc.executeJavaScript === 'function') {
    try {
      const raw = await wc.executeJavaScript(`
        (function() {
          var root = document.getElementById('labryo-thermal-receipt-root');
          if (root) {
            var rect = typeof root.getBoundingClientRect === 'function' ? root.getBoundingClientRect() : null;
            var rootH = Math.max(rect && Number(rect.height) ? Number(rect.height) : 0, Number(root.scrollHeight) || 0);
            if (rootH > 0) return rootH;
          }
          var docH = document.documentElement ? Number(document.documentElement.scrollHeight) || 0 : 0;
          return docH;
        })()
      `);
      if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
        measuredPx = raw;
      }
    } catch {}
  }

  const heightMm =
    measuredPx !== null
      ? Math.max(minHeightMm, Math.min(maxHeightMm, (measuredPx / 96) * 25.4))
      : Math.max(minHeightMm, Math.min(maxHeightMm, 180));

  return {
    width: Math.round(widthMm * 1000),
    height: Math.round(heightMm * 1000),
  };
}

class ElectronPdfRenderer {
  constructor(options = {}) {
    this._BrowserWindowCtor = options.BrowserWindow || null;
    this.token =
      typeof options.token === 'string' && options.token.length >= 16
        ? options.token
        : crypto.randomBytes(32).toString('hex');
    this.defaultTimeoutMs = Number(options.defaultTimeoutMs) > 0 ? Number(options.defaultTimeoutMs) : DEFAULT_TIMEOUT_MS;
    this.maxBodyBytes = Number(options.maxBodyBytes) > 0 ? Number(options.maxBodyBytes) : DEFAULT_MAX_BODY_BYTES;
    const totalMem = typeof os.totalmem === 'function' ? os.totalmem() : 0;
    this.idleDestroyMs =
      options.idleDestroyMs !== undefined
        ? Math.max(0, Number(options.idleDestroyMs) || 0)
        : totalMem >= 6 * 1024 * 1024 * 1024
          ? HIGH_MEM_IDLE_DESTROY_MS
          : DEFAULT_IDLE_DESTROY_MS;
    this.logger = options.logger || console;

    this.server = null;
    this.port = 0;
    this.baseUrl = null;
    this.startPromise = null;
    this.hiddenWindow = null;
    this.idleTimer = null;
    this.destroyed = false;

    this.pendingDocs = new Map();
    this.taskQueue = [];
    this.activeTask = false;
    this.completedJobs = 0;
    this.crashRecoveries = 0;
    this._activeJobAllowOrigin = null;
    this._activeJobLoopbackOrigin = null;
  }

  _resolveBrowserWindowCtor() {
    if (this._BrowserWindowCtor) return this._BrowserWindowCtor;
    const electron = require('electron');
    this._BrowserWindowCtor = electron.BrowserWindow;
    return this._BrowserWindowCtor;
  }

  isRunning() {
    return Boolean(this.server && this.server.listening && this.port > 0 && !this.destroyed);
  }

  getConnectionInfo() {
    return {
      url: this.baseUrl,
      token: this.token,
      port: this.port,
      running: this.isRunning(),
    };
  }

  getStats() {
    return {
      running: this.isRunning(),
      port: this.port,
      hasWindow: Boolean(this.hiddenWindow && !this._isWindowDestroyed(this.hiddenWindow)),
      inFlight: this.activeTask ? 1 : 0,
      queuedCount: this.taskQueue.length,
      completedJobs: this.completedJobs,
      crashRecoveries: this.crashRecoveries,
      destroyed: this.destroyed,
    };
  }

  _isWindowDestroyed(win) {
    if (!win) return true;
    try {
      if (typeof win.isDestroyed === 'function' && win.isDestroyed()) return true;
      if (win.webContents && typeof win.webContents.isDestroyed === 'function' && win.webContents.isDestroyed()) {
        return true;
      }
      return false;
    } catch {
      return true;
    }
  }

  _clearIdleTimer() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  _scheduleIdleDestroy() {
    this._clearIdleTimer();
    if (this.destroyed || this.activeTask || this.taskQueue.length > 0) return;
    if (!this.idleDestroyMs || this.idleDestroyMs <= 0) return;
    if (!this.hiddenWindow || this._isWindowDestroyed(this.hiddenWindow)) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.destroyed || this.activeTask || this.taskQueue.length > 0) return;
      if (this.hiddenWindow && !this._isWindowDestroyed(this.hiddenWindow)) {
        this._resetWindow(false);
      }
    }, this.idleDestroyMs);
    if (typeof this.idleTimer.unref === 'function') {
      this.idleTimer.unref();
    }
  }

  _resetWindow(isCrashRecovery = false) {
    this._clearIdleTimer();
    const oldWin = this.hiddenWindow;
    this.hiddenWindow = null;
    if (isCrashRecovery) {
      this.crashRecoveries += 1;
    }
    if (oldWin && !this._isWindowDestroyed(oldWin)) {
      try {
        if (typeof oldWin.destroy === 'function') {
          oldWin.destroy();
        } else if (typeof oldWin.close === 'function') {
          oldWin.close();
        }
      } catch {}
    }
  }

  ensureWindow() {
    if (this.destroyed) {
      throw new Error('ElectronPdfRenderer has been destroyed');
    }
    if (this.hiddenWindow && !this._isWindowDestroyed(this.hiddenWindow)) {
      return this.hiddenWindow;
    }

    const BrowserWindowCtor = this._resolveBrowserWindowCtor();
    if (!BrowserWindowCtor) {
      throw new Error('Electron BrowserWindow is unavailable');
    }

    const win = new BrowserWindowCtor({
      show: false,
      width: 840,
      height: 1122,
      useContentSize: true,
      enableLargerThanScreen: true,
      frame: false,
      hasShadow: false,
      backgroundColor: '#ffffff',
      webPreferences: {
        partition: 'temp:labryo-pdf-render',
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        spellcheck: false,
      },
    });

    if (win.webContents) {
      if (typeof win.webContents.setWindowOpenHandler === 'function') {
        try {
          win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        } catch {}
      }
      // AUD-44: Strict SSRF & navigation firewall on hidden render window session
      const allowedOriginsResolver = () => {
        const list = [];
        const baseOrigin = extractSafeHttpOrigin(this.baseUrl);
        if (baseOrigin) {
          list.push(baseOrigin);
        }
        if (this._activeJobLoopbackOrigin && !list.includes(this._activeJobLoopbackOrigin)) {
          list.push(this._activeJobLoopbackOrigin);
        }
        if (this._activeJobAllowOrigin && !list.includes(this._activeJobAllowOrigin)) {
          list.push(this._activeJobAllowOrigin);
        }
        return list;
      };
      const checkUrlAllowed = (targetUrl) => {
        const origins = allowedOriginsResolver();
        if (isAllowedRenderRequestUrl(targetUrl, origins)) return true;
        if (this._activeJobAllowOrigin && typeof targetUrl === 'string') {
          try {
            const parsed = new URL(targetUrl);
            if (
              (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
              parsed.origin === this._activeJobAllowOrigin
            ) {
              return true;
            }
          } catch {}
        }
        return false;
      };

      try {
        const wcSession = win.webContents.session;
        if (wcSession && wcSession.webRequest && typeof wcSession.webRequest.onBeforeRequest === 'function') {
          wcSession.webRequest.onBeforeRequest((details, callback) => {
            const urlStr = String(details?.url || '');
            if (checkUrlAllowed(urlStr)) {
              callback({ cancel: false });
              return;
            }
            this.logger?.warn?.(`[ElectronPdfRenderer] Blocked disallowed SSRF request: ${urlStr.slice(0, 160)}`);
            callback({ cancel: true });
          });
        }
      } catch {}

      if (typeof win.webContents.on === 'function') {
        win.webContents.on('will-navigate', (event, targetUrl) => {
          if (!checkUrlAllowed(String(targetUrl || ''))) {
            this.logger?.warn?.(`[ElectronPdfRenderer] Blocked disallowed navigation: ${String(targetUrl || '').slice(0, 160)}`);
            if (event && typeof event.preventDefault === 'function') event.preventDefault();
          }
        });
        win.webContents.on('will-redirect', (event, targetUrl) => {
          if (!checkUrlAllowed(String(targetUrl || ''))) {
            this.logger?.warn?.(`[ElectronPdfRenderer] Blocked disallowed redirect: ${String(targetUrl || '').slice(0, 160)}`);
            if (event && typeof event.preventDefault === 'function') event.preventDefault();
          }
        });
        win.webContents.on('render-process-gone', (_event, details) => {
          this.logger?.warn?.(
            `[ElectronPdfRenderer] Hidden render window crashed (reason=${details?.reason || 'unknown'}); will auto-recover on next job.`
          );
          if (this.hiddenWindow === win) {
            this._resetWindow(true);
          }
        });
      }
    }

    if (typeof win.on === 'function') {
      win.on('closed', () => {
        if (this.hiddenWindow === win) {
          this.hiddenWindow = null;
        }
      });
      win.on('unresponsive', () => {
        this.logger?.warn?.('[ElectronPdfRenderer] Hidden render window became unresponsive; resetting pool window.');
        if (this.hiddenWindow === win) {
          this._resetWindow(true);
        }
      });
    }

    this.hiddenWindow = win;
    return win;
  }

  async preWarm() {
    if (this.destroyed) return false;
    try {
      await this.enqueue(async (win) => {
        if (typeof win.loadURL === 'function') {
          await win.loadURL('about:blank');
        }
        return true;
      }, { timeoutMs: 8000 });
      return true;
    } catch (err) {
      this.logger?.warn?.('[ElectronPdfRenderer] Pre-warm notice:', err?.message || err);
      return false;
    }
  }

  enqueue(taskFn, options = {}) {
    if (this.destroyed) {
      return Promise.reject(new Error('ElectronPdfRenderer has been destroyed'));
    }
    const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : this.defaultTimeoutMs;
    return new Promise((resolve, reject) => {
      this.taskQueue.push({ taskFn, timeoutMs, resolve, reject });
      this._drainQueue();
    });
  }

  async _drainQueue() {
    if (this.activeTask || this.destroyed) return;
    const item = this.taskQueue.shift();
    if (!item) return;

    this.activeTask = true;
    this._clearIdleTimer();
    let timer = null;
    let timedOut = false;

    try {
      const win = this.ensureWindow();
      const jobPromise = Promise.resolve().then(() => item.taskFn(win));

      const result = await new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new Error(`Electron PDF/Image render timed out after ${item.timeoutMs}ms`));
        }, item.timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();

        jobPromise.then(
          (val) => {
            if (!timedOut) resolve(val);
          },
          (err) => {
            if (!timedOut) reject(err);
          }
        );
      });

      this.completedJobs += 1;
      item.resolve(result);
    } catch (err) {
      // Auto-recover hidden window on timeout, crash, or destroyed webContents so next job succeeds cleanly
      const msg = String(err?.message || err || '');
      const shouldReset =
        timedOut ||
        this._isWindowDestroyed(this.hiddenWindow) ||
        /destroy|crashed|gone|disposed|timed out/i.test(msg);
      if (shouldReset) {
        this._resetWindow(true);
      }
      item.reject(err);
    } finally {
      if (timer) clearTimeout(timer);
      this._activeJobAllowOrigin = null;
      this._activeJobLoopbackOrigin = null;
      this.activeTask = false;
      if (!this.destroyed && this.taskQueue.length > 0) {
        setImmediate(() => this._drainQueue());
      } else {
        this._scheduleIdleDestroy();
      }
    }
  }

  async _loadTargetIntoWindow(win, { html, url, baseUrl, allowOrigin, cookieHeader, deviceToken }) {
    let docId = null;
    try {
      const normalizedAllowOrigin = extractSafeHttpOrigin(allowOrigin);
      if (typeof html === 'string' && html.length > 0) {
        let finalHtml = html;
        const safeBase = normalizeSafeLoopbackBaseUrl(baseUrl);
        this._activeJobLoopbackOrigin = safeBase || null;
        this._activeJobAllowOrigin = normalizedAllowOrigin;
        if (safeBase && !finalHtml.includes('<base ')) {
          if (finalHtml.includes('<head>')) {
            finalHtml = finalHtml.replace('<head>', `<head>\n  <base href="${safeBase}/">`);
          } else {
            finalHtml = `<base href="${safeBase}/">${finalHtml}`;
          }
        }

        if (this.isRunning() && this.baseUrl) {
          docId = crypto.randomBytes(16).toString('hex');
          this.pendingDocs.set(docId, { html: finalHtml, baseOrigin: safeBase || null });
          await win.loadURL(`${this.baseUrl}/__doc/${docId}`);
        } else {
          await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(finalHtml));
        }
      } else if (typeof url === 'string' && url.length > 0) {
        if (!isAllowedLoopbackUrl(url, normalizedAllowOrigin || null)) {
          const err = new Error('Disallowed render URL (only loopback or configured LAN origin permitted)');
          err.statusCode = 400;
          throw err;
        }
        // Pin ONLY the validated target origin for this job so onBeforeRequest permits
        // local app requests (e.g. 127.0.0.1:8080) and authorized LAN origins without weakening SSRF protection.
        const targetOrigin = extractSafeHttpOrigin(url);
        const safeLoopbackTarget = normalizeSafeLoopbackBaseUrl(url);
        this._activeJobLoopbackOrigin = safeLoopbackTarget || null;
        this._activeJobAllowOrigin =
          normalizedAllowOrigin && targetOrigin === normalizedAllowOrigin ? normalizedAllowOrigin : null;

        const extraHeaders = buildAuthExtraHeaders(cookieHeader, deviceToken);
        if (extraHeaders) {
          await win.loadURL(url, { extraHeaders });
        } else {
          await win.loadURL(url);
        }
      } else {
        const err = new Error('Either html or url is required for rendering');
        err.statusCode = 400;
        throw err;
      }

      await waitForWindowContentReady(win, 2200);
    } finally {
      if (docId) {
        this.pendingDocs.delete(docId);
      }
    }
  }

  async renderPdf(options = {}) {
    const paperSize = String(options.paperSize || 'A4').toUpperCase() === 'A5' ? 'A5' : 'A4';
    const landscape = Boolean(options.landscape);
    const printBackground = options.printBackground !== false;
    const preferCSSPageSize = options.preferCSSPageSize !== false;

    return await this.enqueue(async (win) => {
      await this._loadTargetIntoWindow(win, {
        html: options.html,
        url: options.url,
        baseUrl: options.baseUrl,
        allowOrigin: options.allowOrigin,
        cookieHeader: options.cookieHeader,
      });

      if (this._isWindowDestroyed(win)) {
        throw new Error('Hidden render window destroyed before printToPDF');
      }

      const pdfData = await win.webContents.printToPDF({
        pageSize: paperSize,
        landscape,
        printBackground,
        preferCSSPageSize,
        margins: { top: 0, bottom: 0, left: 0, right: 0 },
      });

      return Buffer.from(pdfData);
    }, { timeoutMs: options.timeoutMs });
  }

  async renderImages(options = {}) {
    const width = Math.max(320, Math.min(Number(options.width) || 840, 2400));
    const initialHeight = Math.max(400, Math.min(Number(options.height) || 1122, 2400));
    const deviceScaleFactor = Math.max(1, Math.min(Number(options.deviceScaleFactor) || 2, 3));
    const isPng = String(options.format || 'png').toLowerCase() === 'png';
    const mime = isPng ? 'image/png' : 'image/jpeg';
    const quality = Math.max(50, Math.min(Number(options.quality) || 92, 100));
    const requestedPageIndex =
      typeof options.pageIndex === 'number' && Number.isInteger(options.pageIndex) ? options.pageIndex : undefined;

    return await this.enqueue(async (win) => {
      const canZoomHiDpi = Boolean(
        win.webContents &&
        typeof win.webContents.setZoomFactor === 'function' &&
        typeof win.setContentSize === 'function' &&
        typeof win.getContentSize === 'function'
      );
      const displayScale = canZoomHiDpi ? resolveDisplayScaleFactor() : 1;
      let effectiveZoom = canZoomHiDpi
        ? Math.max(1, Math.min(deviceScaleFactor / displayScale, 2))
        : 1;

      if (typeof win.setContentSize === 'function') {
        try {
          win.setContentSize(
            Math.ceil(width * effectiveZoom),
            Math.ceil(initialHeight * effectiveZoom)
          );
        } catch {}
      }
      if (win.webContents && typeof win.webContents.setZoomFactor === 'function') {
        try {
          win.webContents.setZoomFactor(effectiveZoom);
        } catch {
          effectiveZoom = 1;
          try {
            win.webContents.setZoomFactor(1);
          } catch {}
        }
      }

      await this._loadTargetIntoWindow(win, {
        html: options.html,
        url: options.url,
        baseUrl: options.baseUrl,
        allowOrigin: options.allowOrigin,
        cookieHeader: options.cookieHeader,
      });

      if (this._isWindowDestroyed(win)) {
        throw new Error('Hidden render window destroyed before capturePage');
      }

      const wc = win.webContents;
      // Re-apply zoom after navigation (Chromium per-origin zoom map resets on first load of a new origin)
      // and wait until Blink's layout viewport (`window.innerWidth`) matches target CSS `width`.
      if (effectiveZoom > 1) {
        try {
          wc.setZoomFactor(effectiveZoom);
          if (typeof wc.executeJavaScript === 'function') {
            await wc
              .executeJavaScript(`
                new Promise(function(resolve) {
                  var deadline = Date.now() + 600;
                  function check() {
                    if (Math.abs(window.innerWidth - ${width}) <= 4 || Date.now() >= deadline) {
                      requestAnimationFrame(function() { requestAnimationFrame(resolve); });
                      return;
                    }
                    setTimeout(check, 20);
                  }
                  check();
                })
              `)
              .catch(() => {});
          }
        } catch {
          effectiveZoom = 1;
          try {
            wc.setZoomFactor(1);
            win.setContentSize(width, initialHeight);
          } catch {}
        }
      }

      const cardCount =
        typeof wc.executeJavaScript === 'function'
          ? await wc.executeJavaScript('document.querySelectorAll(".report-card").length').catch(() => 0)
          : 0;

      const encodeNativeImage = (nativeImg) => {
        const rawBuf = isPng ? nativeImg.toPNG() : nativeImg.toJPEG(quality);
        const buf = Buffer.from(rawBuf);
        const base64 = buf.toString('base64');
        return {
          buffer: buf,
          base64,
          dataUrl: `data:${mime};base64,${base64}`,
          mime,
        };
      };

      const normalizeCardRect = (rawRect) => {
        if (rawRect && typeof rawRect === 'object') {
          const rx = Math.max(0, Math.floor(Number(rawRect.x) || 0));
          const ry = Math.max(0, Math.floor(Number(rawRect.y) || 0));
          const rw = Math.max(1, Math.min(Math.ceil(Number(rawRect.width) || width), width));
          const rh = Math.max(1, Math.min(Math.ceil(Number(rawRect.height) || initialHeight), 4000));
          const rBottom = Math.max(ry + rh, Math.ceil(Number(rawRect.bottom) || ry + rh));
          return { x: rx, y: ry, width: rw, height: rh, bottom: rBottom };
        }
        const numericH = Math.max(Math.min(Number(rawRect) || initialHeight, 3200), 200);
        return { x: 0, y: 0, width, height: numericH, bottom: numericH };
      };

      const captureRect = async (rect) => {
        let reqW = Math.ceil(width * effectiveZoom);
        let reqH = Math.max(200, Math.min(Math.ceil(rect.bottom * effectiveZoom), 6400));

        if (typeof win.setContentSize === 'function') {
          try {
            win.setContentSize(reqW, reqH);
          } catch {}
        }

        let actualW = reqW;
        let actualH = reqH;
        if (typeof win.getContentSize === 'function') {
          try {
            const sz = win.getContentSize();
            if (Array.isArray(sz) && sz.length >= 2) {
              actualW = Number(sz[0]) || reqW;
              actualH = Number(sz[1]) || reqH;
            }
          } catch {}
        }

        // If the OS window manager clamped the enlarged window below target dimensions, fall back safely to 1x
        if (effectiveZoom > 1 && (actualW < reqW - 2 || actualH < reqH - 2)) {
          effectiveZoom = 1;
          reqW = width;
          reqH = Math.max(200, Math.min(Math.ceil(rect.bottom), 3200));
          try {
            wc.setZoomFactor(1);
            win.setContentSize(reqW, reqH);
            const sz = win.getContentSize();
            if (Array.isArray(sz) && sz.length >= 2) {
              actualW = Number(sz[0]) || reqW;
              actualH = Number(sz[1]) || reqH;
            }
          } catch {}
        }

        if (typeof wc.executeJavaScript === 'function') {
          await wc
            .executeJavaScript(
              'new Promise(function(r){ requestAnimationFrame(function(){ requestAnimationFrame(r); }); })'
            )
            .catch(() => {});
        }
        await new Promise((r) => setTimeout(r, 50));

        const capX = Math.max(0, Math.floor(rect.x * effectiveZoom));
        const capY = Math.max(0, Math.floor(rect.y * effectiveZoom));
        const capRight = Math.ceil((rect.x + rect.width) * effectiveZoom);
        const capBottom = Math.ceil((rect.y + rect.height) * effectiveZoom);
        const capW = Math.max(1, Math.min(capRight - capX, actualW - capX));
        const capH = Math.max(1, Math.min(capBottom - capY, actualH - capY));

        const img = await wc.capturePage({ x: capX, y: capY, width: capW, height: capH });
        return encodeNativeImage(img);
      };

      const pages = [];
      try {
        if (cardCount > 0) {
          const indices =
            requestedPageIndex !== undefined && requestedPageIndex >= 0 && requestedPageIndex < cardCount
              ? [requestedPageIndex]
              : Array.from({ length: cardCount }, (_, idx) => idx);

          for (const i of indices) {
            const rawRect =
              typeof wc.executeJavaScript === 'function'
                ? await wc
                    .executeJavaScript(`
                      (function() {
                        if (!document.getElementById('__labryo_img_capture_css')) {
                          var st = document.createElement('style');
                          st.id = '__labryo_img_capture_css';
                          st.textContent = 'html,body{overflow:hidden!important;scrollbar-width:none!important;}*::-webkit-scrollbar{display:none!important;width:0!important;height:0!important;}';
                          (document.head || document.documentElement).appendChild(st);
                        }
                        var cards = document.querySelectorAll('.report-card');
                        for (var k = 0; k < cards.length; k++) {
                          if (!cards[k].hasAttribute('data-labryo-orig-display')) {
                            cards[k].setAttribute('data-labryo-orig-display', cards[k].style.display || '');
                          }
                          if (k === ${i}) {
                            cards[k].style.display = cards[k].getAttribute('data-labryo-orig-display') || '';
                            cards[k].style.margin = '0 auto';
                          } else {
                            cards[k].style.display = 'none';
                          }
                        }
                        var container = document.querySelector('.pages-container');
                        if (container) {
                          container.style.padding = '0';
                          container.style.margin = '0';
                          container.style.background = '#ffffff';
                        }
                        if (document.body) {
                          document.body.style.background = '#ffffff';
                        }
                        window.scrollTo(0, 0);
                        var target = cards[${i}];
                        if (!target) return null;
                        var r = target.getBoundingClientRect();
                        var left = Math.max(0, Math.floor(r.left + window.scrollX));
                        var top = Math.max(0, Math.floor(r.top + window.scrollY));
                        var right = Math.ceil(r.right + window.scrollX);
                        var bottom = Math.ceil(r.bottom + window.scrollY);
                        return {
                          x: left,
                          y: top,
                          width: Math.max(1, right - left),
                          height: Math.max(1, bottom - top),
                          bottom: Math.max(1, bottom)
                        };
                      })()
                    `)
                    .catch(() => initialHeight)
                : initialHeight;

            const rect = normalizeCardRect(rawRect);
            const encoded = await captureRect(rect);
            pages.push({
              ...encoded,
              pageIndex: i,
              totalPages: cardCount,
            });
          }
        } else {
          const scrollH =
            typeof wc.executeJavaScript === 'function'
              ? await wc
                  .executeJavaScript(`
                    (function() {
                      if (!document.getElementById('__labryo_img_capture_css')) {
                        var st = document.createElement('style');
                        st.id = '__labryo_img_capture_css';
                        st.textContent = 'html,body{overflow:hidden!important;scrollbar-width:none!important;}*::-webkit-scrollbar{display:none!important;width:0!important;height:0!important;}';
                        (document.head || document.documentElement).appendChild(st);
                      }
                      window.scrollTo(0, 0);
                      return Math.max(document.body ? document.body.scrollHeight : 0, document.documentElement ? document.documentElement.scrollHeight : 0, 1100);
                    })()
                  `)
                  .catch(() => initialHeight)
              : initialHeight;
          const targetH = Math.max(Math.min((Number(scrollH) || initialHeight) + 20, 3200), 400);
          const encoded = await captureRect({ x: 0, y: 0, width, height: targetH, bottom: targetH });
          pages.push({
            ...encoded,
            pageIndex: 0,
            totalPages: 1,
          });
        }
      } finally {
        if (!this._isWindowDestroyed(win)) {
          if (win.webContents && typeof win.webContents.setZoomFactor === 'function') {
            try {
              win.webContents.setZoomFactor(1);
            } catch {}
          }
          if (typeof win.setContentSize === 'function') {
            try {
              win.setContentSize(840, 1122);
            } catch {}
          }
        }
      }

      return pages;
    }, { timeoutMs: options.timeoutMs });
  }

  async printUrl(url, electronPrintOpts, options = {}) {
    return await this.enqueue(async (win) => {
      const autoMeasureThermalHeight =
        options.autoMeasureThermalHeight && typeof options.autoMeasureThermalHeight === 'object'
          ? options.autoMeasureThermalHeight
          : null;
      let vp = options.viewportSize;
      if (!vp && autoMeasureThermalHeight) {
        const wMm = Math.max(48, Math.min(88, Number(autoMeasureThermalHeight.widthMm) || 80));
        vp = { width: Math.round((wMm / 25.4) * 96), height: 600 };
      }
      const hasCustomViewport = Boolean(
        vp &&
        Number.isFinite(Number(vp.width)) &&
        Number.isFinite(Number(vp.height)) &&
        Number(vp.width) >= 100 &&
        Number(vp.height) >= 60 &&
        typeof win.setContentSize === 'function'
      );

      if (hasCustomViewport) {
        try {
          win.setContentSize(
            Math.max(120, Math.min(Math.round(Number(vp.width)), 1600)),
            Math.max(80, Math.min(Math.round(Number(vp.height)), 1600))
          );
        } catch {}
      }
      if (win.webContents && typeof win.webContents.setZoomFactor === 'function') {
        try {
          win.webContents.setZoomFactor(1);
        } catch {}
      }

      try {
        await this._loadTargetIntoWindow(win, {
          url,
          allowOrigin: options.allowOrigin,
          cookieHeader: options.cookieHeader,
          deviceToken: options.deviceToken,
        });
        if (win.webContents && typeof win.webContents.setZoomFactor === 'function') {
          try {
            win.webContents.setZoomFactor(1);
          } catch {}
        }

        if (this._isWindowDestroyed(win)) {
          return { success: false, error: 'Print window destroyed unexpectedly' };
        }

        const runSinglePrint = (optsToPrint) =>
          new Promise((resolve) => {
            try {
              win.webContents.print(optsToPrint, (success, failureReason) => {
                resolve({ success: Boolean(success), failureReason: failureReason || '' });
              });
            } catch (printErr) {
              resolve({
                success: false,
                failureReason: printErr?.message || 'print_invocation_threw',
              });
            }
          });

        if (autoMeasureThermalHeight) {
          const domCheck = await inspectThermalReceiptDom(win);
          if (!domCheck.ok) {
            this.logger?.warn?.(
              `[ElectronPdfRenderer] Aborted blank/error thermal print: ${domCheck.error || 'missing receipt root'}`
            );
            return {
              success: false,
              failureReason: 'thermal_content_invalid',
              error: domCheck.error || 'تعذر تحميل محتوى الفاتورة الحرارية من الخادم.',
            };
          }

          const measuredPageSize = await measureThermalReceiptPageSize(
            win,
            autoMeasureThermalHeight,
            domCheck.heightPx
          );

          const rawRepeat =
            options.thermalCopies !== undefined
              ? Number(options.thermalCopies)
              : electronPrintOpts?.copies !== undefined
                ? Number(electronPrintOpts.copies)
                : 1;
          const repeatCopies = Number.isFinite(rawRepeat)
            ? Math.max(1, Math.min(3, Math.trunc(rawRepeat)))
            : 1;

          const baseThermalOpts = { ...(electronPrintOpts || {}) };
          delete baseThermalOpts.copies;
          delete baseThermalOpts.pageSize;
          delete baseThermalOpts.usePrinterDefaultPageSize;

          const preferDriverDefault = Boolean(
            electronPrintOpts &&
              electronPrintOpts.usePrinterDefaultPageSize === true &&
              supportsUsePrinterDefaultPageSize()
          );

          const candidateQueue = [];
          if (preferDriverDefault) {
            candidateQueue.push({
              strategy: 'printer-default-page-size',
              opts: { ...baseThermalOpts, usePrinterDefaultPageSize: true },
            });
            if (measuredPageSize) {
              candidateQueue.push({
                strategy: 'measured-micron-page-size',
                opts: { ...baseThermalOpts, pageSize: measuredPageSize },
              });
            }
          } else {
            if (measuredPageSize) {
              candidateQueue.push({
                strategy: 'measured-micron-page-size',
                opts: { ...baseThermalOpts, pageSize: measuredPageSize },
              });
            }
            if (supportsUsePrinterDefaultPageSize()) {
              candidateQueue.push({
                strategy: 'printer-default-page-size',
                opts: { ...baseThermalOpts, usePrinterDefaultPageSize: true },
              });
            }
          }
          candidateQueue.push({
            strategy: 'minimal-driver-fallback',
            opts: {
              silent: baseThermalOpts.silent !== false,
              printBackground: true,
              deviceName: baseThermalOpts.deviceName || '',
              margins: { marginType: 'custom', top: 0, bottom: 0, left: 0, right: 0 },
            },
          });

          let winningOpts = null;
          let lastResult = { success: false, failureReason: 'thermal_print_failed' };

          for (const candidate of candidateQueue) {
            const attemptRes = await runSinglePrint(candidate.opts);
            lastResult = attemptRes;
            if (attemptRes.success) {
              winningOpts = candidate.opts;
              break;
            }
            const reasonLower = String(attemptRes.failureReason || '').toLowerCase();
            this.logger?.warn?.(
              `[ElectronPdfRenderer] Thermal print strategy "${candidate.strategy}" failed (${attemptRes.failureReason || 'unknown'})`
            );
            if (reasonLower.includes('cancel') || reasonLower.includes('invalid devicename')) {
              break;
            }
          }

          if (!winningOpts) {
            return lastResult;
          }

          for (let copyIdx = 2; copyIdx <= repeatCopies; copyIdx += 1) {
            if (this._isWindowDestroyed(win)) break;
            const copyRes = await runSinglePrint(winningOpts);
            if (!copyRes.success) {
              this.logger?.warn?.(
                `[ElectronPdfRenderer] Thermal copy ${copyIdx}/${repeatCopies} failed (${copyRes.failureReason || 'unknown'})`
              );
              return copyRes;
            }
          }

          return lastResult;
        }

        return await runSinglePrint(electronPrintOpts);
      } finally {
        this._activeJobAllowOrigin = null;
        this._activeJobLoopbackOrigin = null;
        if ((hasCustomViewport || Boolean(autoMeasureThermalHeight)) && !this._isWindowDestroyed(win)) {
          if (typeof win.setContentSize === 'function') {
            try {
              win.setContentSize(840, 1122);
            } catch {}
          }
        }
      }
    }, { timeoutMs: options.timeoutMs || 30000 });
  }

  async _handleHttpRequest(req, res) {
    try {
      const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = parsedUrl.pathname;

      // Internal transient document endpoint (single-use 128-bit random capability ID for BrowserWindow.loadURL)
      if (req.method === 'GET' && pathname.startsWith('/__doc/')) {
        const docId = pathname.slice('/__doc/'.length);
        if (/^[0-9a-f]{32}$/.test(docId) && this.pendingDocs.has(docId)) {
          const docEntry = this.pendingDocs.get(docId);
          this.pendingDocs.delete(docId);
          const html = typeof docEntry === 'string' ? docEntry : String(docEntry?.html || '');
          const baseOrigin = typeof docEntry === 'object' && docEntry ? docEntry.baseOrigin : null;
          const buf = Buffer.from(html, 'utf8');
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Length': buf.length,
            'Cache-Control': 'no-store',
            'Content-Security-Policy': buildRenderDocCsp(baseOrigin),
            'X-Content-Type-Options': 'nosniff',
          });
          res.end(buf);
          return;
        }
        sendJson(res, 404, { success: false, error: 'Document not found' });
        return;
      }

      // Authenticate ALL control/render endpoints with per-launch random token header
      const rawTokenHeader = req.headers['x-labryo-render-token'];
      const providedToken = Array.isArray(rawTokenHeader) ? rawTokenHeader[0] : rawTokenHeader;
      if (!timingSafeTokenMatch(providedToken, this.token)) {
        sendJson(res, 401, { success: false, error: 'Unauthorized' });
        return;
      }

      if (req.method === 'GET' && pathname === '/health') {
        sendJson(res, 200, { ok: true, stats: this.getStats() });
        return;
      }

      if (req.method !== 'POST') {
        sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
        return;
      }

      if (pathname === '/render-pdf') {
        const body = await readJsonBody(req, this.maxBodyBytes);
        const pdfBuffer = await this.renderPdf({
          html: body.html,
          url: body.url,
          baseUrl: body.baseUrl,
          paperSize: body.paperSize,
          landscape: body.landscape,
          printBackground: body.printBackground,
          preferCSSPageSize: body.preferCSSPageSize,
          timeoutMs: body.timeoutMs,
        });
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Length': pdfBuffer.length,
          'Cache-Control': 'no-store',
        });
        res.end(pdfBuffer);
        return;
      }

      if (pathname === '/render-image') {
        const body = await readJsonBody(req, this.maxBodyBytes);
        const pages = await this.renderImages({
          html: body.html,
          url: body.url,
          baseUrl: body.baseUrl,
          format: body.format,
          quality: body.quality,
          pageIndex: body.pageIndex,
          width: body.width,
          height: body.height,
          deviceScaleFactor: body.deviceScaleFactor,
          timeoutMs: body.timeoutMs,
        });
        sendJson(res, 200, {
          success: true,
          format: String(body.format || 'png').toLowerCase() === 'png' ? 'png' : 'jpeg',
          totalPages: pages[0]?.totalPages || pages.length,
          pages: pages.map((p) => ({
            pageIndex: p.pageIndex,
            totalPages: p.totalPages,
            mime: p.mime,
            base64: p.base64,
            dataUrl: p.dataUrl,
          })),
        });
        return;
      }

      sendJson(res, 404, { success: false, error: 'Not Found' });
    } catch (err) {
      const statusCode = Number(err?.statusCode) >= 400 && Number(err?.statusCode) < 600 ? Number(err.statusCode) : 500;
      sendJson(res, statusCode, {
        success: false,
        error: err?.message || 'Render error',
      });
    }
  }

  start() {
    if (this.destroyed) {
      return Promise.reject(new Error('ElectronPdfRenderer has been destroyed'));
    }
    if (this.isRunning()) {
      return Promise.resolve(this.getConnectionInfo());
    }
    if (this.startPromise) {
      return this.startPromise;
    }

    this.startPromise = new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        this._handleHttpRequest(req, res);
      });

      server.once('error', (err) => {
        this.startPromise = null;
        reject(err);
      });

      // Strictly bind loopback 127.0.0.1 on an OS-assigned ephemeral port (0)
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (!addr || typeof addr !== 'object' || !addr.port) {
          this.startPromise = null;
          try {
            server.close();
          } catch {}
          reject(new Error('Failed to bind ephemeral loopback render port'));
          return;
        }
        this.server = server;
        this.port = addr.port;
        this.baseUrl = `http://127.0.0.1:${addr.port}`;
        this.startPromise = null;
        resolve(this.getConnectionInfo());
      });
    });

    return this.startPromise;
  }

  async destroy() {
    this.destroyed = true;
    this.pendingDocs.clear();

    // Reject any pending queued jobs immediately
    while (this.taskQueue.length > 0) {
      const queued = this.taskQueue.shift();
      try {
        queued.reject(new Error('ElectronPdfRenderer destroyed'));
      } catch {}
    }

    this._resetWindow(false);

    const srv = this.server;
    this.server = null;
    this.port = 0;
    this.baseUrl = null;
    if (srv) {
      await new Promise((resolve) => {
        try {
          if (typeof srv.closeAllConnections === 'function') {
            srv.closeAllConnections();
          }
          srv.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }
  }
}

module.exports = {
  ElectronPdfRenderer,
  measureThermalReceiptPageSize,
  inspectThermalReceiptDom,
  supportsUsePrinterDefaultPageSize,
  buildAuthExtraHeaders,
  timingSafeTokenMatch,
  isAllowedLoopbackUrl,
  normalizeSafeLoopbackBaseUrl,
  isAllowedRenderRequestUrl,
  RENDER_DOC_CSP,
  buildRenderDocCsp,
};
