/**
 * Labryo Trusted Socket Reverse Proxy (AUD-01)
 * --------------------------------------------
 * Listens on the public LAN interface (`0.0.0.0:<WEB_PORT>`) and forwards all
 * HTTP / SSE / streaming requests to the Next.js standalone backend bound
 * strictly on loopback (`127.0.0.1:<INTERNAL_PORT>`).
 *
 * Security invariants:
 * 1. Forcibly strips ALL client-supplied forwarding & peer-identity headers so
 *    no LAN client can spoof `127.0.0.1` via `X-Forwarded-For`, `X-Real-IP`,
 *    `Host`, or forged `x-labryo-peer-*` headers.
 * 2. Extracts the kernel-verified TCP peer address (`req.socket.remoteAddress`)
 *    and signs `${peerIp}|${epochSec}` with a per-boot 256-bit ephemeral HMAC key
 *    shared exclusively with the local Next.js child process.
 * 3. Streams SSE (`text/event-stream`) with immediate header flushing and zero
 *    buffering, and streams large request/response bodies (e.g. `.labbak` restore)
 *    with O(1) memory.
 */

const http = require('http');
const net = require('net');
const crypto = require('crypto');

const STRIPPED_HEADERS = new Set([
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-port',
  'x-forwarded-proto',
  'x-real-ip',
  'forwarded',
  'cf-connecting-ip',
  'true-client-ip',
  'x-labryo-peer-ip',
  'x-labryo-peer-ts',
  'x-labryo-peer-sig',
]);

function normalizePeerIp(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (s.startsWith('::ffff:')) {
    return s.slice(7);
  }
  return s;
}

function signPeerIdentity(peerIp, epochSec, hmacKey) {
  return crypto
    .createHmac('sha256', String(hmacKey))
    .update(`${peerIp}|${epochSec}`)
    .digest('hex');
}

function buildSanitizedUpstreamHeaders(incomingHeaders, peerIp, hmacKey, nowSec) {
  const out = {};
  if (incomingHeaders && typeof incomingHeaders === 'object') {
    for (const [rawKey, value] of Object.entries(incomingHeaders)) {
      const lower = rawKey.toLowerCase();
      if (STRIPPED_HEADERS.has(lower)) continue;
      if (value !== undefined) {
        out[rawKey] = value;
      }
    }
  }
  const ts = String(nowSec !== undefined ? nowSec : Math.floor(Date.now() / 1000));
  const normalizedIp = normalizePeerIp(peerIp) || 'unknown';
  out['x-labryo-peer-ip'] = normalizedIp;
  out['x-labryo-peer-ts'] = ts;
  out['x-labryo-peer-sig'] = signPeerIdentity(normalizedIp, ts, hmacKey);
  return out;
}

const SAFE_CLIENT_HOST_RE = /^(?:[a-zA-Z0-9._-]+|\[[0-9a-fA-F:]+\])(?::(\d{1,5}))?$/;
const INTERNAL_LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * Rewrites upstream 3xx `Location` headers that accidentally leak Next.js's
 * internal loopback port (`http://localhost:<targetPort>/...`) back to the
 * client-facing `Host` header (or an origin-relative path) so LAN browsers
 * and Thin Clients never get redirected to an unreachable localhost port.
 */
function rewriteInternalRedirectLocation(locationHeader, clientHost, targetPort) {
  if (typeof locationHeader !== 'string' || !locationHeader.trim()) {
    return locationHeader;
  }
  const internalPortStr = String(Number(targetPort) || '');
  if (!internalPortStr) return locationHeader;

  let parsed;
  try {
    parsed = new URL(locationHeader);
  } catch {
    return locationHeader;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return locationHeader;
  }

  const hostLower = (parsed.hostname || '').toLowerCase();
  if (!INTERNAL_LOOPBACK_HOSTS.has(hostLower) || parsed.port !== internalPortStr) {
    return locationHeader;
  }

  const relativeTarget = `${parsed.pathname || '/'}${parsed.search || ''}${parsed.hash || ''}`;
  const cleanClientHost = typeof clientHost === 'string' ? clientHost.trim() : '';
  const match = cleanClientHost ? SAFE_CLIENT_HOST_RE.exec(cleanClientHost) : null;
  if (match) {
    const portNum = match[1] ? Number(match[1]) : null;
    if (portNum === null || (Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535)) {
      return `${parsed.protocol}//${cleanClientHost}${relativeTarget}`;
    }
  }
  return relativeTarget;
}

function isHtmlNavigationRequest(clientReq) {
  if (!clientReq || typeof clientReq !== 'object') return false;
  const method = String(clientReq.method || 'GET').toUpperCase();
  if (method !== 'GET') return false;
  const rawUrl = String(clientReq.url || '/');
  const pathname = rawUrl.split('?')[0] || '/';
  if (
    pathname.startsWith('/api/') ||
    pathname === '/api' ||
    pathname === '/ready' ||
    pathname === '/health' ||
    pathname.startsWith('/_next/')
  ) {
    return false;
  }
  const headers = clientReq.headers || {};
  const accept = String(headers.accept || '').toLowerCase();
  const secFetchMode = String(headers['sec-fetch-mode'] || '').toLowerCase();
  if (secFetchMode && secFetchMode !== 'navigate') {
    return false;
  }
  return accept.includes('text/html');
}

function buildBackendStartingHtml(isRefused = true) {
  const title = isRefused ? 'جاري تشغيل محرك نظام لابريو...' : 'جاري إعادة الاتصال بخادم لابريو...';
  const subtitle = isRefused
    ? 'يقوم النظام حالياً بتهيئة الخادم المحلي وقاعدة البيانات. سيتم فتح الواجهة تلقائياً خلال ثوانٍ.'
    : 'حدث انقطاع مؤقت في الاتصال بالمحرك المحلي. جاري إعادة المحاولة تلقائياً...';
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl" data-labryo-proxy-starting="1">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Labryo (لابريو) - جاري التجهيز</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: "Segoe UI", Tahoma, Arial, sans-serif;
      background: #0f172a;
      color: #f8fafc;
      direction: rtl;
    }
    .card {
      width: min(460px, 92vw);
      background: #1e293b;
      border: 1px solid #334155;
      border-radius: 16px;
      padding: 32px 28px;
      text-align: center;
      box-shadow: 0 20px 45px rgba(0, 0, 0, 0.35);
    }
    .spinner {
      width: 44px;
      height: 44px;
      margin: 0 auto 18px;
      border: 4px solid rgba(56, 189, 248, 0.2);
      border-top-color: #38bdf8;
      border-radius: 50%;
      animation: spin 0.9s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
    h1 { margin: 0 0 10px; font-size: 20px; font-weight: 700; color: #f8fafc; }
    p { margin: 0 0 20px; font-size: 14px; line-height: 1.7; color: #cbd5e1; }
    button {
      background: #0284c7;
      color: #ffffff;
      border: none;
      border-radius: 10px;
      padding: 10px 20px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: #0369a1; }
  </style>
</head>
<body>
  <div class="card">
    <div class="spinner" aria-hidden="true"></div>
    <h1>${title}</h1>
    <p>${subtitle}</p>
    <button type="button" onclick="window.location.reload()">إعادة المحاولة الآن</button>
  </div>
  <script>
    (function () {
      var reloaded = false;
      function probe() {
        if (reloaded) return;
        fetch('/ready', { cache: 'no-store' })
          .then(function (res) {
            if (res && res.ok) {
              reloaded = true;
              window.location.reload();
            } else {
              setTimeout(probe, 800);
            }
          })
          .catch(function () {
            setTimeout(probe, 800);
          });
      }
      setTimeout(probe, 700);
    })();
  </script>
</body>
</html>`;
}

/**
 * Allocates an ephemeral free TCP port strictly on `127.0.0.1`.
 */
function allocateInternalLoopbackPort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const addr = probe.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      probe.close((closeErr) => {
        if (closeErr) return reject(closeErr);
        if (!port) return reject(new Error('Failed to allocate internal loopback port'));
        resolve(port);
      });
    });
  });
}

class TrustedSocketProxy {
  constructor(options = {}) {
    this.listenHost = options.listenHost || '0.0.0.0';
    this.listenPort = Number(options.listenPort) || 8080;
    this.targetHost = options.targetHost || '127.0.0.1';
    this.targetPort = Number(options.targetPort) || 0;
    this.hmacKey = String(options.hmacKey || '').trim();
    this.logger = options.logger || console;
    this.server = null;
    this.activeSockets = new Set();
    this.isRunning = false;
  }

  start() {
    if (this.isRunning && this.server) {
      return Promise.resolve({
        host: this.listenHost,
        port: this.listenPort,
        targetPort: this.targetPort,
      });
    }
    if (!this.hmacKey || this.hmacKey.length < 32) {
      return Promise.reject(new Error('TrustedSocketProxy requires a >=32-char hmacKey'));
    }
    if (!this.targetPort || this.targetPort <= 0) {
      return Promise.reject(new Error('TrustedSocketProxy requires a valid targetPort'));
    }

    return new Promise((resolve, reject) => {
      const server = http.createServer((clientReq, clientRes) => {
        this._handleHttpRequest(clientReq, clientRes);
      });

      // Keep long-lived SSE streams alive without premature Node server timeouts
      server.keepAliveTimeout = 65000;
      server.headersTimeout = 70000;
      server.requestTimeout = 0;

      server.on('connection', (socket) => {
        this.activeSockets.add(socket);
        socket.on('close', () => {
          this.activeSockets.delete(socket);
        });
      });

      server.on('upgrade', (clientReq, clientSocket, head) => {
        this._handleUpgrade(clientReq, clientSocket, head);
      });

      const onInitialError = (err) => {
        this.server = null;
        this.isRunning = false;
        reject(err);
      };

      server.once('error', onInitialError);

      server.listen(this.listenPort, this.listenHost, () => {
        server.removeListener('error', onInitialError);
        server.on('error', (err) => {
          this.logger.warn('[TrustedProxy] Server runtime error:', err?.message || err);
        });
        const addr = server.address();
        if (addr && typeof addr === 'object' && addr.port) {
          this.listenPort = addr.port;
        }
        this.server = server;
        this.isRunning = true;
        this.logger.log(
          `[TrustedProxy] Active on ${this.listenHost}:${this.listenPort} -> ${this.targetHost}:${this.targetPort}`
        );
        resolve({
          host: this.listenHost,
          port: this.listenPort,
          targetPort: this.targetPort,
        });
      });
    });
  }

  _handleHttpRequest(clientReq, clientRes) {
    const peerIp = normalizePeerIp(clientReq.socket?.remoteAddress);
    const upstreamHeaders = buildSanitizedUpstreamHeaders(
      clientReq.headers,
      peerIp,
      this.hmacKey
    );

    const isEventStreamReq =
      String(clientReq.headers.accept || '').includes('text/event-stream') ||
      String(clientReq.url || '').startsWith('/api/network/events');

    if (isEventStreamReq) {
      try {
        clientReq.setTimeout(0);
        clientRes.setTimeout(0);
        clientReq.socket?.setNoDelay?.(true);
      } catch {}
    }

    const upstreamReq = http.request(
      {
        hostname: this.targetHost,
        port: this.targetPort,
        path: clientReq.url || '/',
        method: clientReq.method || 'GET',
        headers: upstreamHeaders,
      },
      (upstreamRes) => {
        const resContentType = String(upstreamRes.headers['content-type'] || '').toLowerCase();
        const isSseResponse = resContentType.includes('text/event-stream');
        const statusCode = upstreamRes.statusCode || 200;
        const responseHeaders = { ...upstreamRes.headers };
        if (
          statusCode >= 300 &&
          statusCode < 400 &&
          typeof responseHeaders.location === 'string'
        ) {
          responseHeaders.location = rewriteInternalRedirectLocation(
            responseHeaders.location,
            clientReq.headers?.host,
            this.targetPort
          );
        }

        try {
          if (isSseResponse) {
            clientRes.socket?.setNoDelay?.(true);
            clientRes.writeHead(statusCode, {
              ...responseHeaders,
              'x-accel-buffering': 'no',
            });
            if (typeof clientRes.flushHeaders === 'function') {
              clientRes.flushHeaders();
            }
          } else {
            clientRes.writeHead(statusCode, responseHeaders);
          }
        } catch {
          upstreamRes.resume();
          return;
        }

        upstreamRes.pipe(clientRes);
      }
    );

    upstreamReq.on('error', (err) => {
      if (!clientRes.headersSent) {
        try {
          const isRefused = err && (err.code === 'ECONNREFUSED' || err.code === 'ECONNRESET');
          const statusCode = isRefused ? 503 : 502;
          if (isHtmlNavigationRequest(clientReq)) {
            clientRes.writeHead(statusCode, {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store, no-cache, must-revalidate',
              'Retry-After': '1',
            });
            clientRes.end(buildBackendStartingHtml(isRefused));
          } else {
            clientRes.writeHead(statusCode, {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-store',
              'Retry-After': '1',
            });
            clientRes.end(
              JSON.stringify({
                ok: false,
                error: isRefused ? 'BACKEND_STARTING' : 'PROXY_UPSTREAM_ERROR',
              })
            );
          }
        } catch {}
      } else {
        try {
          clientRes.end();
        } catch {}
      }
    });

    clientReq.on('aborted', () => {
      try {
        upstreamReq.destroy();
      } catch {}
    });

    clientRes.on('close', () => {
      if (!clientRes.writableEnded) {
        try {
          upstreamReq.destroy();
        } catch {}
      }
    });

    clientReq.pipe(upstreamReq);
  }

  _handleUpgrade(clientReq, clientSocket, head) {
    const peerIp = normalizePeerIp(clientReq.socket?.remoteAddress);
    const isLoopback = peerIp === '127.0.0.1' || peerIp === '::1';
    // Only permit raw upgrade passthrough (e.g. dev HMR) from genuine loopback
    if (!isLoopback) {
      try {
        clientSocket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        clientSocket.destroy();
      } catch {}
      return;
    }

    const upstreamSocket = net.connect(this.targetPort, this.targetHost, () => {
      const headers = buildSanitizedUpstreamHeaders(clientReq.headers, peerIp, this.hmacKey);
      let rawReq = `${clientReq.method || 'GET'} ${clientReq.url || '/'} HTTP/1.1\r\n`;
      for (const [k, v] of Object.entries(headers)) {
        if (Array.isArray(v)) {
          for (const item of v) rawReq += `${k}: ${item}\r\n`;
        } else {
          rawReq += `${k}: ${v}\r\n`;
        }
      }
      rawReq += '\r\n';
      upstreamSocket.write(rawReq);
      if (head && head.length > 0) {
        upstreamSocket.write(head);
      }
      upstreamSocket.pipe(clientSocket);
      clientSocket.pipe(upstreamSocket);
    });

    upstreamSocket.on('error', () => {
      try { clientSocket.destroy(); } catch {}
    });
    clientSocket.on('error', () => {
      try { upstreamSocket.destroy(); } catch {}
    });
  }

  stop(timeoutMs = 1500) {
    const srv = this.server;
    this.server = null;
    this.isRunning = false;

    for (const sock of this.activeSockets) {
      try {
        sock.destroy();
      } catch {}
    }
    this.activeSockets.clear();

    if (!srv) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (!done) {
          done = true;
          resolve();
        }
      };
      const timer = setTimeout(finish, timeoutMs);
      timer.unref?.();
      try {
        srv.close(() => {
          clearTimeout(timer);
          finish();
        });
      } catch {
        clearTimeout(timer);
        finish();
      }
    });
  }
}

module.exports = {
  TrustedSocketProxy,
  STRIPPED_HEADERS,
  normalizePeerIp,
  signPeerIdentity,
  buildSanitizedUpstreamHeaders,
  rewriteInternalRedirectLocation,
  isHtmlNavigationRequest,
  buildBackendStartingHtml,
  allocateInternalLoopbackPort,
};
