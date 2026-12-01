'use strict';

const http = require('http');
const crypto = require('crypto');

const DEFAULT_TIMEOUT_MS = 25000;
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
class ElectronPdfRenderer {
  constructor(options = {}) {
    this._BrowserWindowCtor = options.BrowserWindow || null;
    this.token =
      typeof options.token === 'string' && options.token.length >= 16
        ? options.token
        : crypto.randomBytes(32).toString('hex');
    this.defaultTimeoutMs = Number(options.defaultTimeoutMs) > 0 ? Number(options.defaultTimeoutMs) : DEFAULT_TIMEOUT_MS;
    this.maxBodyBytes = Number(options.maxBodyBytes) > 0 ? Number(options.maxBodyBytes) : DEFAULT_MAX_BODY_BYTES;
    this.logger = options.logger || console;

    this.server = null;
    this.port = 0;
    this.baseUrl = null;
    this.startPromise = null;
    this.hiddenWindow = null;
    this.destroyed = false;

    this.pendingDocs = new Map();
    this.taskQueue = [];
    this.activeTask = false;
    this.completedJobs = 0;
    this.crashRecoveries = 0;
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

  _resetWindow(isCrashRecovery = false) {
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
      if (typeof win.webContents.on === 'function') {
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
      this.activeTask = false;
      if (!this.destroyed && this.taskQueue.length > 0) {
        setImmediate(() => this._drainQueue());
      }
    }
  }

  async _loadTargetIntoWindow(win, { html, url, baseUrl, allowOrigin }) {
    let docId = null;
    try {
      if (typeof html === 'string' && html.length > 0) {
        let finalHtml = html;
        const safeBase = normalizeSafeLoopbackBaseUrl(baseUrl);
        if (safeBase && !finalHtml.includes('<base ')) {
          if (finalHtml.includes('<head>')) {
            finalHtml = finalHtml.replace('<head>', `<head>\n  <base href="${safeBase}/">`);
          } else {
            finalHtml = `<base href="${safeBase}/">${finalHtml}`;
          }
        }

        if (this.isRunning() && this.baseUrl) {
          docId = crypto.randomBytes(16).toString('hex');
          this.pendingDocs.set(docId, finalHtml);
          await win.loadURL(`${this.baseUrl}/__doc/${docId}`);
        } else {
          await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(finalHtml));
        }
      } else if (typeof url === 'string' && url.length > 0) {
        if (!isAllowedLoopbackUrl(url, allowOrigin || null)) {
          const err = new Error('Disallowed render URL (only loopback or configured LAN origin permitted)');
          err.statusCode = 400;
          throw err;
        }
        await win.loadURL(url);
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
    const isPng = String(options.format || 'png').toLowerCase() === 'png';
    const mime = isPng ? 'image/png' : 'image/jpeg';
    const quality = Math.max(50, Math.min(Number(options.quality) || 92, 100));
    const requestedPageIndex =
      typeof options.pageIndex === 'number' && Number.isInteger(options.pageIndex) ? options.pageIndex : undefined;

    return await this.enqueue(async (win) => {
      if (typeof win.setContentSize === 'function') {
        try {
          win.setContentSize(width, initialHeight);
        } catch {}
      }
      if (win.webContents && typeof win.webContents.setZoomFactor === 'function') {
        try {
          win.webContents.setZoomFactor(1);
        } catch {}
      }

      await this._loadTargetIntoWindow(win, {
        html: options.html,
        url: options.url,
        baseUrl: options.baseUrl,
        allowOrigin: options.allowOrigin,
      });

      if (this._isWindowDestroyed(win)) {
        throw new Error('Hidden render window destroyed before capturePage');
      }

      const wc = win.webContents;
      const cardCount =
        typeof wc.executeJavaScript === 'function'
          ? await wc.executeJavaScript('document.querySelectorAll(".report-card").length').catch(() => 0)
          : 0;

      const encodeImage = (nativeImg) => {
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

      const pages = [];
      if (cardCount > 0) {
        const indices =
          requestedPageIndex !== undefined && requestedPageIndex >= 0 && requestedPageIndex < cardCount
            ? [requestedPageIndex]
            : Array.from({ length: cardCount }, (_, idx) => idx);

        for (const i of indices) {
          const cardH =
            typeof wc.executeJavaScript === 'function'
              ? await wc
                  .executeJavaScript(`
                    (function() {
                      var cards = document.querySelectorAll('.report-card');
                      for (var k = 0; k < cards.length; k++) {
                        cards[k].style.display = (k === ${i}) ? 'flex' : 'none';
                        cards[k].style.margin = '0 auto';
                      }
                      window.scrollTo(0, 0);
                      var target = cards[${i}];
                      return target ? Math.ceil(target.getBoundingClientRect().height) : ${initialHeight};
                    })()
                  `)
                  .catch(() => initialHeight)
              : initialHeight;

          const targetH = Math.max(Math.min(Number(cardH) || initialHeight, 2200), 600);
          if (typeof win.setContentSize === 'function') {
            try {
              win.setContentSize(width, targetH);
            } catch {}
          }
          await new Promise((r) => setTimeout(r, 45));
          const img = await wc.capturePage({ x: 0, y: 0, width, height: targetH });
          const encoded = encodeImage(img);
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
                .executeJavaScript(
                  'Math.max(document.body ? document.body.scrollHeight : 0, document.documentElement ? document.documentElement.scrollHeight : 0, 1100)'
                )
                .catch(() => initialHeight)
            : initialHeight;
        const targetH = Math.max(Math.min((Number(scrollH) || initialHeight) + 20, 2200), 600);
        if (typeof win.setContentSize === 'function') {
          try {
            win.setContentSize(width, targetH);
          } catch {}
        }
        await new Promise((r) => setTimeout(r, 40));
        const img = await wc.capturePage({ x: 0, y: 0, width, height: targetH });
        const encoded = encodeImage(img);
        pages.push({
          ...encoded,
          pageIndex: 0,
          totalPages: 1,
        });
      }

      return pages;
    }, { timeoutMs: options.timeoutMs });
  }

  async printUrl(url, electronPrintOpts, options = {}) {
    return await this.enqueue(async (win) => {
      const vp = options.viewportSize;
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
        });
        if (win.webContents && typeof win.webContents.setZoomFactor === 'function') {
          try {
            win.webContents.setZoomFactor(1);
          } catch {}
        }

        if (this._isWindowDestroyed(win)) {
          return { success: false, error: 'Print window destroyed unexpectedly' };
        }

        return await new Promise((resolve) => {
          win.webContents.print(electronPrintOpts, (success, failureReason) => {
            resolve({ success: Boolean(success), failureReason: failureReason || '' });
          });
        });
      } finally {
        if (hasCustomViewport && !this._isWindowDestroyed(win)) {
          try {
            win.setContentSize(840, 1122);
          } catch {}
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
          const html = this.pendingDocs.get(docId);
          this.pendingDocs.delete(docId);
          const buf = Buffer.from(html, 'utf8');
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Length': buf.length,
            'Cache-Control': 'no-store',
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
  timingSafeTokenMatch,
  isAllowedLoopbackUrl,
  normalizeSafeLoopbackBaseUrl,
};
