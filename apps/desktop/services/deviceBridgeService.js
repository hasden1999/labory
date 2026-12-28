/**
 * LIS Device Bridge Service (Desktop Daemon)
 * -------------------------------------------
 * High-performance, non-blocking background TCP bridge for Medical Analyzers.
 * Implements strict ASTM E1381 / E1394 and HL7 v2 MLLP protocol state machines.
 *
 * Supports TWO simultaneous operating modes:
 * 1. TCP Server Mode (0.0.0.0:5000): Listens for analyzers that initiate connections to LIS.
 * 2. TCP Client Mode (Outbound -> Analyzer IP:5100): Connects as a client to analyzers that
 *    operate as a TCP Server (such as Mindray BC-30 / BC-30s / BC-20s on fixed port 5100),
 *    with automatic reconnection, TCP Keep-Alive, immediate MLLP ACK^R01, and LIS ingestion.
 */

const net = require('net');
const http = require('http');
const fs = require('fs');
const path = require('path');

// ASCII Control Codes
const ENQ = 0x05;
const ACK = 0x06;
const NAK = 0x15;
const EOT = 0x04;
const STX = 0x02;
const ETX = 0x03;
const ETB = 0x17;
const CR  = 0x0d;
const LF  = 0x0a;
const VT  = 0x0b;
const FS  = 0x1c;

// DoS protection, adaptive polling & local disk spool limits
const MAX_CONCURRENT_SOCKETS = 32;
const MAX_SOCKETS_PER_ANALYZER = 4;
const SOCKET_IDLE_TIMEOUT_MS = 60000;
const MAX_SESSION_FRAMES = 2000;
const MAX_SESSION_BYTES = 5 * 1024 * 1024;
const ACTIVE_CLIENT_POLL_MS = 4000;
const IDLE_CLIENT_POLL_MS = 60000;
const SPOOL_RETRY_INTERVAL_MS = 15000;
const MAX_SPOOL_ENTRIES = 1000;
const DISK_FALLBACK_MIN_INTERVAL_MS = 5 * 60 * 1000;

class DeviceBridgeService {
  constructor() {
    this.server = null;
    this.activeSockets = new Set();
    this.clientConnections = new Map(); // deviceId -> { socket, host, port, connecting, apiKey, name }
    this.initialSyncTimer = null;
    this.syncTimer = null;
    this.spoolTimer = null;
    this.webPort = 8080;
    this.tcpPort = 5000;
    this.host = process.env.DEVICE_BRIDGE_HOST || (process.env.DEVICE_BRIDGE_ALLOW_LAN === '1' ? '0.0.0.0' : '127.0.0.1');
    this.isRunning = false;
    this.tcpListening = false;
    this._stopped = true;
    this._retryTimer = null;
    this._retryAttempt = 0;
    this.deviceApiKey = null;
    this.cachedWebDevices = [];
    this.maxConcurrentSockets = MAX_CONCURRENT_SOCKETS;
    this.socketIdleTimeoutMs = SOCKET_IDLE_TIMEOUT_MS;
    this.maxSessionFrames = MAX_SESSION_FRAMES;
    this.maxSessionBytes = MAX_SESSION_BYTES;
    this.activeSyncIntervalMs = ACTIVE_CLIENT_POLL_MS;
    this.idleSyncIntervalMs = IDLE_CLIENT_POLL_MS;
    this.spoolRetryIntervalMs = SPOOL_RETRY_INTERVAL_MS;
    this.maxSpoolEntries = MAX_SPOOL_ENTRIES;
    this.dataDir = null;
    this.hasConfiguredTcpClients = false;
    this.hasConfiguredLanTcpServers = false;
    this._flushingSpool = false;
    this._lastDiskReadAt = 0;
    this._rebindInProgress = false;
    this.onUnauthorizedInbound = null;
  }

  normalizeRemoteIp(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return '';
    if (s.startsWith('::ffff:')) {
      return s.slice(7);
    }
    return s;
  }

  isLoopbackIp(ip) {
    const norm = this.normalizeRemoteIp(ip);
    return norm === '127.0.0.1' || norm === '::1' || norm === 'localhost';
  }

  hasActiveLanTcpServerDevice(devices) {
    if (!Array.isArray(devices)) return false;
    return devices.some((d) => {
      if (!d || d.active === false || d.isActive === false || d.status === 'DISABLED') return false;
      if (d.connectionType !== 'TCP_IP') return false;
      const ip = this.normalizeRemoteIp(d.ipAddress || d.host || '');
      return Boolean(ip && ip !== '0.0.0.0' && !this.isLoopbackIp(ip));
    });
  }

  isRegisteredAnalyzerIp(remoteIp) {
    const norm = this.normalizeRemoteIp(remoteIp);
    if (!norm || this.isLoopbackIp(norm)) return false;
    if (!Array.isArray(this.cachedWebDevices) || this.cachedWebDevices.length === 0) return false;
    return this.cachedWebDevices.some((d) => {
      if (!d || d.active === false || d.isActive === false || d.status === 'DISABLED') return false;
      const cfgIp = this.normalizeRemoteIp(d.ipAddress || d.host || '');
      return Boolean(cfgIp && cfgIp === norm);
    });
  }

  hasPendingSessionData(session) {
    return Boolean(
      session &&
        ((session.buffer && session.buffer.length > 0) ||
          (Array.isArray(session.frames) && session.frames.length > 0) ||
          session.continuationBuffer !== null)
    );
  }

  notifyUnauthorizedInboundAttempt(remoteIp, protocol) {
    try {
      if (typeof this.onUnauthorizedInbound === 'function') {
        this.onUnauthorizedInbound({ remoteIp, protocol, timestamp: Date.now() });
      }
    } catch {}
  }

  getDataDir() {
    if (this.dataDir) return path.resolve(this.dataDir);
    if (process.env.LABRYO_DATA_DIR) return path.resolve(process.env.LABRYO_DATA_DIR);
    return path.resolve(__dirname, '../../web/data');
  }

  getSpoolFilePath() {
    return path.join(this.getDataDir(), 'device_bridge_spool.ndjson');
  }

  resolveListenHost(options = {}) {
    const allowLanEnv = process.env.DEVICE_BRIDGE_ALLOW_LAN;
    if (allowLanEnv === '0' || options.allowLan === false) {
      return '127.0.0.1';
    }
    if (options.host) {
      return options.host;
    }
    if (process.env.DEVICE_BRIDGE_HOST) {
      return process.env.DEVICE_BRIDGE_HOST;
    }
    if (allowLanEnv === '1' || options.allowLan === true) {
      return '0.0.0.0';
    }
    return this.host || '127.0.0.1';
  }

  readStoreDevicesFromDisk(force = false) {
    const now = Date.now();
    if (!force && this._lastDiskReadAt && now - this._lastDiskReadAt < DISK_FALLBACK_MIN_INTERVAL_MS) {
      return Array.isArray(this.cachedWebDevices) ? this.cachedWebDevices : [];
    }
    this._lastDiskReadAt = now;
    try {
      const candidates = [
        process.env.LABRYO_DATA_DIR ? path.resolve(process.env.LABRYO_DATA_DIR, 'lab_store.json') : null,
        this.dataDir ? path.resolve(this.dataDir, 'lab_store.json') : null,
        path.resolve(__dirname, '../../web/data/lab_store.json'),
        path.resolve(process.cwd(), 'apps/web/data/lab_store.json'),
        path.resolve(process.cwd(), 'data/lab_store.json'),
      ].filter(Boolean);
      for (const p of candidates) {
        if (fs.existsSync(p)) {
          const store = JSON.parse(fs.readFileSync(p, 'utf8'));
          if (Array.isArray(store.devices)) {
            return store.devices;
          }
        }
      }
    } catch (e) {}
    return [];
  }

  getDeviceApiKey(preferredKey) {
    if (preferredKey) return preferredKey;
    if (this.deviceApiKey) return this.deviceApiKey;
    if (process.env.DEVICE_API_KEY) return process.env.DEVICE_API_KEY;
    const devices = this.readStoreDevicesFromDisk();
    if (devices.length > 0) {
      const bc30 = devices.find((d) => d.id === 'dev-mindray-bc30' || (d.model && d.model.includes('BC-30')));
      const chosen = bc30 || devices[0];
      if (chosen?.apiKey) {
        this.deviceApiKey = chosen.apiKey;
        return this.deviceApiKey;
      }
    }
    return 'dev-mindray-bc30';
  }

  /**
   * Builds an HL7 v2.3.1 / v2.5 compliant MLLP ACK^R01 / ACK^R22 / AE NACK frame.
   */
  buildHl7Ack(hl7Message, ackCode = 'AA') {
    const firstSegment = (hl7Message || '').split(/\r\n|\r|\n/)[0] || '';
    const fields = firstSegment.split('|');
    const sendingApp = fields[2] || 'BC-30s';
    const sendingFac = fields[3] || 'Mindray';
    const msgTypeField = String(fields[8] || '').trim().toUpperCase();
    const ackMsgType = msgTypeField.startsWith('OUL^R22') ? 'ACK^R22' : 'ACK^R01';
    const msgControlId = fields[9] || '1';
    const procId = fields[10] || 'P';
    const versionId = fields[11] || '2.3.1';
    const charSet = fields[17] || 'UNICODE';
    const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const errCode = ackCode === 'AA' ? '0' : '207';

    return (
      `\x0bMSH|^~\\&|LIS|LAB|${sendingApp}|${sendingFac}|${ts}||${ackMsgType}|${msgControlId}|${procId}|${versionId}||||||${charSet}\r` +
      `MSA|${ackCode}|${msgControlId}||||${errCode}\r\x1c\r`
    );
  }

  /**
   * ASTM E1381 Checksum calculation:
   * Sum of bytes from character following STX up to and including ETX/ETB, modulo 256.
   * Formatted as 2-digit uppercase hex string.
   */
  calculateChecksum(buffer) {
    let sum = 0;
    for (let i = 0; i < buffer.length; i++) {
      sum = (sum + buffer[i]) & 0xff;
    }
    return sum.toString(16).toUpperCase().padStart(2, '0');
  }

  isTcpListening() {
    return Boolean(this.tcpListening && this.server && this.server.listening);
  }

  _scheduleTcpListenRetry() {
    if (this._stopped || this._retryTimer || this.tcpListening) return;
    const backoff = [3000, 10000, 30000, 60000];
    const delayMs = backoff[Math.min(this._retryAttempt, backoff.length - 1)];
    this._retryAttempt += 1;
    this._retryTimer = setTimeout(() => {
      this._retryTimer = null;
      if (this._stopped || this.tcpListening) return;
      this._bindTcpServer().catch(() => {});
    }, delayMs);
    if (typeof this._retryTimer.unref === 'function') {
      this._retryTimer.unref();
    }
  }

  _bindTcpServer() {
    return new Promise((resolve) => {
      if (this._stopped) return resolve(false);
      if (this.server) {
        try {
          this.server.close();
        } catch {}
        this.server = null;
      }

      const srv = this._createTcpServer();
      this.server = srv;

      srv.once('error', (err) => {
        if (err && err.code === 'EADDRINUSE') {
          console.warn(
            `⚠️ [Device Bridge] Port ${this.tcpPort} in use; scheduling TCP bind retry with backoff (outbound TCP Client mode remains active).`
          );
        } else {
          console.error('❌ [Device Bridge] TCP Server error (scheduling backoff retry):', err?.message || err);
        }
        // AUD-104: Never report TCP listener as running/listening on bind failure
        this.tcpListening = false;
        this.isRunning = false;
        if (this.server === srv) {
          this.server = null;
        }
        try {
          srv.close();
        } catch {}
        this._scheduleTcpListenRetry();
        resolve(false);
      });

      srv.listen(this.tcpPort, this.host, () => {
        this.tcpListening = true;
        this.isRunning = true;
        this._retryAttempt = 0;
        const addr = srv.address && srv.address();
        if (addr && typeof addr === 'object' && addr.port) {
          this.tcpPort = addr.port;
        }
        console.log(`📡 [Device Bridge] Medical Analyzer Listener ACTIVE on ${this.host}:${this.tcpPort} (ASTM E1381/HL7)`);
        resolve(true);
      });
    });
  }

  /**
   * Start TCP Analyzer Listener + Outbound TCP Client Manager
   */
  start(options = {}) {
    if (this.isTcpListening()) {
      console.log('[Device Bridge] Service already running on port', this.tcpPort);
      return Promise.resolve();
    }

    this.webPort = options.webPort || Number(process.env.WEB_PORT) || 8080;
    this.tcpPort = options.port !== undefined ? options.port : Number(process.env.DEVICE_TCP_PORT) || 5000;
    this.host = this.resolveListenHost(options);
    if (options.apiKey) this.deviceApiKey = options.apiKey;
    if (options.dataDir) this.dataDir = options.dataDir;
    if (options.maxConcurrentSockets) this.maxConcurrentSockets = Number(options.maxConcurrentSockets);
    if (options.socketIdleTimeoutMs) this.socketIdleTimeoutMs = Number(options.socketIdleTimeoutMs);
    if (options.maxSessionFrames) this.maxSessionFrames = Number(options.maxSessionFrames);
    if (options.maxSessionBytes) this.maxSessionBytes = Number(options.maxSessionBytes);

    this._stopped = false;
    this._retryAttempt = 0;
    if (this._retryTimer) {
      clearTimeout(this._retryTimer);
      this._retryTimer = null;
    }

    // Start adaptive sync for TCP_CLIENT devices (4s when active, 60s when idle)
    this.startClientSyncLoop();

    // Resume local disk spool replay if any failed packets survived a restart
    if (this.readSpoolEntries().length > 0) {
      this.startSpoolReplayLoop();
    }

    return this._bindTcpServer().then(() => undefined);
  }

  _createTcpServer() {
    const srv = net.createServer((socket) => {
      const remoteIp = this.normalizeRemoteIp(socket.remoteAddress);
      const clientInfo = `${socket.remoteAddress}:${socket.remotePort}`;

      if (this.activeSockets.size >= this.maxConcurrentSockets) {
        console.warn(
          `🚫 [Device Bridge] Max concurrent sockets (${this.maxConcurrentSockets}) reached — rejecting ${clientInfo}`
        );
        try { socket.destroy(); } catch (e) {}
        return;
      }

      // AUD-04: Early IP allowlist gate when cached devices are already loaded
      if (remoteIp && !this.isLoopbackIp(remoteIp) && Array.isArray(this.cachedWebDevices) && this.cachedWebDevices.length > 0) {
        if (!this.isRegisteredAnalyzerIp(remoteIp)) {
          console.warn(`🚫 [Device Bridge] Dropped unauthorized TCP connection from unregistered IP ${clientInfo}`);
          this.notifyUnauthorizedInboundAttempt(remoteIp, 'TCP_CONNECT');
          try { socket.destroy(); } catch (e) {}
          return;
        }
      }

      // Prevent stale socket buildup from the same analyzer IP after power cycles/reboots
      if (remoteIp && !this.isLoopbackIp(remoteIp)) {
        const sameIpSockets = Array.from(this.activeSockets).filter((s) => s.__labryoRemoteIp === remoteIp);
        if (sameIpSockets.length >= MAX_SOCKETS_PER_ANALYZER) {
          const evictCandidate =
            sameIpSockets.find((s) => !this.hasPendingSessionData(s.__labryoSession)) || sameIpSockets[0];
          if (evictCandidate) {
            this.activeSockets.delete(evictCandidate);
            try { evictCandidate.destroy(); } catch (e) {}
          }
        }
      }

      console.log(`🔌 [Device Bridge] Analyzer connected from ${clientInfo}`);
      const session = this.createSession(clientInfo, null, null, true);
      socket.__labryoRemoteIp = remoteIp;
      socket.__labryoSession = session;
      this.activeSockets.add(socket);

      socket.setKeepAlive(true, 15000);
      socket.setNoDelay(true);
      socket.setTimeout(this.socketIdleTimeoutMs);

      socket.on('timeout', () => {
        // Registered LAN analyzers (e.g. GENEX, Dymind DH33/DH36, Mindray BC-5000) maintain a
        // persistent idle TCP session between patients so their LIS icon & Comm. button remain active.
        // Keep cleanly idle registered analyzer sockets open via OS TCP Keep-Alive, while still
        // closing unverified sockets or stalled partial-frame sessions.
        if (this.isRegisteredAnalyzerIp(remoteIp) && !this.hasPendingSessionData(session)) {
          return;
        }
        console.warn(
          `⏱️ [Device Bridge] Closing idle analyzer socket after ${this.socketIdleTimeoutMs}ms: ${clientInfo}`
        );
        this.activeSockets.delete(socket);
        try { socket.destroy(); } catch (e) {}
      });

      socket.on('data', (chunk) => {
        session.processingPromise = session.processingPromise
          .then(async () => {
            if (session.buffer.length + chunk.length > 2 * 1024 * 1024) {
              console.warn(`⚠️ [Device Bridge] Buffer overflow from ${clientInfo}, closing socket.`);
              this.resetSessionState(session);
              session.buffer = Buffer.alloc(0);
              this.activeSockets.delete(socket);
              try { socket.destroy(); } catch (e) {}
              return;
            }
            session.buffer = Buffer.concat([session.buffer, chunk]);
            await this.processSessionBuffer(socket, session);
          })
          .catch((err) => {
            console.error(`❌ [Device Bridge] Chunk processing error:`, err?.message || err);
          });
      });

      socket.on('close', () => {
        console.log(`🔌 [Device Bridge] Analyzer disconnected: ${clientInfo}`);
        this.activeSockets.delete(socket);
      });

      socket.on('error', (err) => {
        console.error(`⚠️ [Device Bridge] Socket error from ${clientInfo}:`, err.message);
        this.activeSockets.delete(socket);
        socket.destroy();
      });
    });

    srv.maxConnections = this.maxConcurrentSockets;
    return srv;
  }

  createSession(clientInfo, deviceId = null, deviceApiKey = null, isInbound = false) {
    return {
      buffer: Buffer.alloc(0),
      frames: [],
      continuationBuffer: null,
      totalFrameCount: 0,
      totalBytes: 0,
      hasChecksumError: false,
      errorReason: null,
      inboxWriteFailed: false,
      pendingInbox: null,
      clientInfo,
      deviceId,
      deviceApiKey,
      isInbound,
      processingPromise: Promise.resolve(),
    };
  }

  resetSessionState(session) {
    session.frames = [];
    session.continuationBuffer = null;
    session.totalFrameCount = 0;
    session.totalBytes = 0;
    session.hasChecksumError = false;
    session.errorReason = null;
    session.inboxWriteFailed = false;
    session.pendingInbox = null;
  }

  /**
   * Adaptive polling for configured TCP_CLIENT devices:
   * - 4s when >= 1 TCP_CLIENT device is configured (fast reconnect for Mindray BC-30s)
   * - 60s when 0 TCP_CLIENT devices are configured (zero idle CPU waste on Win7)
   */
  startClientSyncLoop() {
    if (this.initialSyncTimer) clearTimeout(this.initialSyncTimer);
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.initialSyncTimer = setTimeout(() => {
      this.initialSyncTimer = null;
      this.runClientSyncCycle();
    }, 200);
    if (typeof this.initialSyncTimer?.unref === 'function') {
      this.initialSyncTimer.unref();
    }
  }

  async runClientSyncCycle() {
    if (this._stopped) return;
    await this.syncClientDevices();
    if (this._stopped) return;
    const nextDelay = this.getNextClientPollDelayMs();
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => {
      this.syncTimer = null;
      this.runClientSyncCycle();
    }, nextDelay);
    if (typeof this.syncTimer?.unref === 'function') {
      this.syncTimer.unref();
    }
  }

  getNextClientPollDelayMs() {
    return this.hasConfiguredTcpClients ? this.activeSyncIntervalMs : this.idleSyncIntervalMs;
  }

  fetchDevicesFromWeb() {
    return new Promise((resolve) => {
      const headers = {};
      if (process.env.LABRYO_DEVICE_SECRET) {
        headers['x-labryo-bridge-secret'] = process.env.LABRYO_DEVICE_SECRET;
      }
      const req = http.get(
        {
          hostname: '127.0.0.1',
          port: this.webPort,
          path: '/api/devices?bridge=1',
          timeout: 3000,
          headers,
        },
        (res) => {
          let body = '';
          res.on('data', (d) => { body += d; });
          res.on('end', () => {
            if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
              try {
                const parsed = JSON.parse(body);
                if (Array.isArray(parsed)) {
                  this.cachedWebDevices = parsed;
                  return resolve(parsed);
                }
                if (parsed && Array.isArray(parsed.devices)) {
                  this.cachedWebDevices = parsed.devices;
                  return resolve(parsed.devices);
                }
              } catch (e) {}
            }
            if (this.cachedWebDevices.length > 0) {
              return resolve(this.cachedWebDevices);
            }
            const diskDevices = this.readStoreDevicesFromDisk(false);
            if (diskDevices.length > 0) {
              this.cachedWebDevices = diskDevices;
            }
            resolve(diskDevices);
          });
        }
      );
      req.on('error', () => {
        if (this.cachedWebDevices.length > 0) {
          return resolve(this.cachedWebDevices);
        }
        resolve(this.readStoreDevicesFromDisk(false));
      });
      req.on('timeout', () => {
        req.destroy();
        if (this.cachedWebDevices.length > 0) {
          return resolve(this.cachedWebDevices);
        }
        resolve(this.readStoreDevicesFromDisk(false));
      });
    });
  }

  async syncClientDevices() {
    try {
      if (process.env.LAB_LAN_CLIENT_MODE === '1') {
        this.hasConfiguredTcpClients = false;
        for (const conn of this.clientConnections.values()) {
          try { conn.socket.destroy(); } catch (e) {}
        }
        this.clientConnections.clear();
        return 0;
      }

      const devices = await this.fetchDevicesFromWeb();
      if (!Array.isArray(devices)) {
        this.hasConfiguredTcpClients = this.clientConnections.size > 0;
        return 0;
      }

      const desiredMap = new Map();
      const seenEndpoints = new Set();
      for (const dev of devices) {
        if (!dev || dev.active === false || dev.isActive === false || dev.status === 'DISABLED') continue;
        const ip = (dev.ipAddress || '').trim();
        const port = Number(dev.port) || 5100;
        const isClientMode =
          dev.connectionType === 'TCP_CLIENT' ||
          (ip && (port === 5100 || (dev.model && String(dev.model).toUpperCase().includes('BC-30'))));

        if (isClientMode && ip && ip !== '0.0.0.0') {
          const endpointKey = `${ip.toLowerCase()}:${port}`;
          if (seenEndpoints.has(endpointKey)) continue;
          seenEndpoints.add(endpointKey);

          desiredMap.set(dev.id, {
            id: dev.id,
            name: dev.name || 'Mindray BC-30s',
            host: ip,
            port,
            apiKey: dev.apiKey || dev.id,
          });
        }
      }

      this.hasConfiguredTcpClients = desiredMap.size > 0;
      const hasLanTcpIp = this.hasActiveLanTcpServerDevice(devices);
      this.hasConfiguredLanTcpServers = hasLanTcpIp;

      // AUD-04: Dynamically bind 0.0.0.0 only when >= 1 active LAN TCP_IP analyzer is registered
      // (unless explicitly forced via DEVICE_BRIDGE_ALLOW_LAN=0 or DEVICE_BRIDGE_HOST)
      if (
        this.server &&
        !this._rebindInProgress &&
        process.env.DEVICE_BRIDGE_ALLOW_LAN !== '0' &&
        !process.env.DEVICE_BRIDGE_HOST
      ) {
        const desiredHost =
          hasLanTcpIp || process.env.DEVICE_BRIDGE_ALLOW_LAN === '1' ? '0.0.0.0' : '127.0.0.1';
        if (desiredHost !== this.host) {
          this.rebindTcpServer(desiredHost).catch(() => {});
        }
      }

      // Close removed or reconfigured client connections
      for (const [devId, conn] of this.clientConnections.entries()) {
        const target = desiredMap.get(devId);
        if (!target || target.host !== conn.host || target.port !== conn.port) {
          try { conn.socket.destroy(); } catch (e) {}
          this.clientConnections.delete(devId);
        }
      }

      // Open new client connections where needed
      for (const [devId, target] of desiredMap.entries()) {
        if (!this.clientConnections.has(devId)) {
          this.connectToAnalyzerServer(target);
        }
      }

      return desiredMap.size;
    } catch (e) {
      return 0;
    }
  }

  connectToAnalyzerServer(target) {
    const socket = new net.Socket();
    const state = {
      socket,
      host: target.host,
      port: target.port,
      connecting: true,
      apiKey: target.apiKey,
      name: target.name,
    };
    this.clientConnections.set(target.id, state);

    const session = this.createSession(
      `${target.host}:${target.port} (${target.name})`,
      target.id,
      target.apiKey,
      false
    );

    // AUD-108: Enforce connect & stalled-frame timeout on outbound TCP analyzer connections to prevent
    // hung half-open leaks, while preserving cleanly idle persistent links via OS TCP Keep-Alive.
    socket.setTimeout(Math.max(15000, this.socketIdleTimeoutMs));
    socket.on('timeout', () => {
      if (!state.connecting && !this.hasPendingSessionData(session)) {
        return;
      }
      const current = this.clientConnections.get(target.id);
      if (current && current.socket === socket) {
        this.clientConnections.delete(target.id);
      }
      try {
        socket.destroy();
      } catch (e) {}
    });

    socket.connect(target.port, target.host, () => {
      state.connecting = false;
      socket.setKeepAlive(true, 15000);
      socket.setNoDelay(true);
      console.log(`✅ [Device Bridge] Connected as TCP Client to ${target.name} at ${target.host}:${target.port}`);
    });

    socket.on('data', (chunk) => {
      session.processingPromise = session.processingPromise
        .then(async () => {
          if (session.buffer.length + chunk.length > 2 * 1024 * 1024) {
            this.resetSessionState(session);
            session.buffer = Buffer.alloc(0);
            return;
          }
          session.buffer = Buffer.concat([session.buffer, chunk]);
          await this.processSessionBuffer(socket, session);
        })
        .catch((err) => {
          console.error(`❌ [Device Bridge] TCP Client chunk error (${target.host}:${target.port}):`, err?.message || err);
        });
    });

    socket.on('close', () => {
      const current = this.clientConnections.get(target.id);
      if (current && current.socket === socket) {
        this.clientConnections.delete(target.id);
      }
    });

    socket.on('error', () => {
      // Quietly clean up so the sync loop retries when the analyzer is powered on
      const current = this.clientConnections.get(target.id);
      if (current && current.socket === socket) {
        this.clientConnections.delete(target.id);
      }
      try { socket.destroy(); } catch (e) {}
    });
  }

  /**
   * AUD-04: Dynamically switches inbound TCP listener between 127.0.0.1 and 0.0.0.0
   * when active LAN TCP_IP analyzers are added/removed in LabDevice.
   */
  rebindTcpServer(nextHost) {
    if (!this.isRunning || this._rebindInProgress || nextHost === this.host) {
      return Promise.resolve();
    }
    this._rebindInProgress = true;
    const oldServer = this.server;
    const targetPort = this.tcpPort;
    return new Promise((resolve) => {
      const finish = () => {
        this._rebindInProgress = false;
        resolve();
      };
      const startNew = () => {
        if (!this.isRunning) return finish();
        this.host = nextHost;
        const srv = this._createTcpServer();
        srv.once('error', (err) => {
          console.warn(`⚠️ [Device Bridge] Rebind to ${nextHost}:${targetPort} notice:`, err?.message || err);
          finish();
        });
        srv.listen(targetPort, nextHost, () => {
          this.server = srv;
          console.log(`📡 [Device Bridge] Listener rebound to ${nextHost}:${targetPort}`);
          finish();
        });
      };
      if (oldServer) {
        this.server = null;
        try {
          oldServer.close(() => startNew());
        } catch {
          startNew();
        }
      } else {
        startNew();
      }
    });
  }

  /**
   * Resolves the matching registered LabDevice for an inbound TCP Server connection (Port 5000).
   * AUD-04 Security Invariant:
   * - For any non-loopback LAN connection, an EXACT match between the kernel TCP socket
   *   `remoteAddress` and an active registered LabDevice's `ipAddress`/`host` is MANDATORY.
   * - Unregistered LAN IPs are ALWAYS rejected (returns null) — never guesses or falls back
   *   to the first TCP_IP device or sender-header matching alone.
   * - Loopback connections (127.0.0.1 / ::1) may match by explicit loopback IP or sender hint
   *   to support the local simulator / local serial bridge.
   */
  async resolveInboundDevice(rawPayload, protocol, socket) {
    let devices = Array.isArray(this.cachedWebDevices) ? this.cachedWebDevices : [];
    if (devices.length === 0) {
      devices = await this.fetchDevicesFromWeb();
    }
    const activeDevices = (devices || []).filter(
      (d) => d && d.active !== false && d.isActive !== false && d.status !== 'DISABLED'
    );
    if (activeDevices.length === 0) return null;

    const remoteIp = this.normalizeRemoteIp(socket?.remoteAddress);
    if (!remoteIp) return null;

    const matchByHint = (candidates) => {
      const lines = String(rawPayload || '').split(/\r\n|\r|\n/);
      let senderHint = '';
      for (const line of lines) {
        const t = line.trim();
        if (!t) continue;
        if (t.startsWith('MSH|')) {
          const parts = t.split('|');
          senderHint = `${parts[2] || ''} ${parts[3] || ''}`.trim();
          break;
        }
        if (/^\d*H\|/i.test(t)) {
          const parts = t.split('|');
          senderHint = `${parts[4] || ''}`.trim();
          break;
        }
      }

      const upperHint = senderHint.toUpperCase();
      const signatureGroups = [
        { test: /ACCULAB|ABA200|ABA300|ABA400|CIA3000|CLIA120|AHA5700|FAC200/, devMatch: /ACCULAB|120T|300T|CLIA|AHA5700/i },
        { test: /DYMIND|DH33|DH36|DH56|DH76|DF50/, devMatch: /DYMIND|DH33|DH36|DH56|DH76|DF50/i },
        { test: /BC-?5000|BC-?5150|BC-?5180/, devMatch: /BC-?5000|BC-?5150|BC-?5180/i },
        { test: /BC-?30|BC-?20/, devMatch: /BC-?30|BC-?20/i },
        { test: /SWELAB|BOULE|\bLUMI\b/, devMatch: /SWELAB|BOULE|\bLUMI\b/i },
        { test: /SYSMEX/, devMatch: /SYSMEX/i },
        { test: /COBAS|ROCHE/, devMatch: /COBAS|ROCHE/i },
        { test: /MAGLUMI\s*X3|SNIBE\s*X3/, devMatch: /MAGLUMI\s*X3|SNIBE\s*X3|\bX3\b/i },
        { test: /MAGLUMI|SNIBE/, devMatch: /MAGLUMI|SNIBE/i },
      ];
      for (const sig of signatureGroups) {
        if (sig.test.test(upperHint)) {
          const matched = candidates.find((d) =>
            sig.devMatch.test(`${d.brand || ''} ${d.model || ''} ${d.name || ''}`)
          );
          if (matched) return matched;
        }
      }
      return null;
    };

    // Strict IP Allowlist for all non-loopback LAN analyzers
    if (!this.isLoopbackIp(remoteIp)) {
      const ipMatches = activeDevices.filter((d) => {
        const configuredIp = this.normalizeRemoteIp(d.ipAddress || d.host || '');
        return configuredIp && configuredIp === remoteIp;
      });
      if (ipMatches.length === 0) {
        console.warn(
          `🚫 [Device Bridge] Rejected inbound ${protocol || 'TCP'} frame from unregistered IP ${remoteIp}`
        );
        this.notifyUnauthorizedInboundAttempt(remoteIp, protocol);
        return null;
      }
      return (
        matchByHint(ipMatches) ||
        ipMatches.find((d) => d.connectionType === 'TCP_IP' && d.protocol === protocol) ||
        ipMatches.find((d) => d.connectionType === 'TCP_IP') ||
        ipMatches[0]
      );
    }

    // Loopback (127.0.0.1 / ::1): allow explicit loopback device or sender-hint match for local simulator
    const loopbackMatches = activeDevices.filter((d) => {
      const configuredIp = this.normalizeRemoteIp(d.ipAddress || d.host || '');
      return configuredIp && this.isLoopbackIp(configuredIp);
    });
    if (loopbackMatches.length > 0) {
      return matchByHint(loopbackMatches) || loopbackMatches[0];
    }

    return matchByHint(activeDevices);
  }

  /**
   * Appends a verified ASTM E1381 frame into the session, reassembling ETB (0x17)
   * continuation chunks directly without inserting line breaks or stray frame digits.
   */
  appendAstmFrame(session, frameContent, isIntermediateEtb) {
    const chunkBytes = Buffer.byteLength(frameContent, 'utf8');
    session.totalFrameCount = (session.totalFrameCount || 0) + 1;
    session.totalBytes = (session.totalBytes || 0) + chunkBytes;

    if (session.totalFrameCount > this.maxSessionFrames || session.totalBytes > this.maxSessionBytes) {
      return { completedFrame: null, capExceeded: true };
    }

    if (isIntermediateEtb) {
      if (session.continuationBuffer === null || session.continuationBuffer === undefined) {
        session.continuationBuffer = frameContent;
      } else {
        session.continuationBuffer += frameContent.replace(/^\d/, '');
      }
      return { completedFrame: null, capExceeded: false };
    }

    const completedFrame =
      session.continuationBuffer !== null && session.continuationBuffer !== undefined
        ? session.continuationBuffer + frameContent.replace(/^\d/, '')
        : frameContent;
    session.continuationBuffer = null;
    session.frames.push(completedFrame);
    return { completedFrame, capExceeded: false };
  }

  buildSessionAstmMessage(session) {
    if (session.continuationBuffer !== null && session.continuationBuffer !== undefined && session.continuationBuffer.length > 0) {
      session.frames.push(session.continuationBuffer);
      session.continuationBuffer = null;
    }
    return session.frames.join('\r\n');
  }

  isTransientForwardFailure(res) {
    if (!res) return true;
    if (res.ok) return false;
    return res.statusCode === 0 || res.statusCode === 408 || res.statusCode === 429 || res.statusCode >= 500;
  }

  readSpoolEntries() {
    const spoolPath = this.getSpoolFilePath();
    try {
      if (!fs.existsSync(spoolPath)) return [];
      const content = fs.readFileSync(spoolPath, 'utf8');
      if (!content || !content.trim()) return [];
      const entries = [];
      for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed);
          if (parsed && typeof parsed.rawPayload === 'string' && parsed.rawPayload.length > 0) {
            entries.push(parsed);
          }
        } catch {}
      }
      return entries;
    } catch {
      return [];
    }
  }

  writeSpoolEntries(entries) {
    const spoolPath = this.getSpoolFilePath();
    try {
      if (!entries || entries.length === 0) {
        if (fs.existsSync(spoolPath)) {
          fs.unlinkSync(spoolPath);
        }
        return true;
      }
      const dir = path.dirname(spoolPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const bounded = entries.slice(-this.maxSpoolEntries);
      const payload = bounded.map((e) => JSON.stringify(e)).join('\n') + '\n';
      const tmpPath = `${spoolPath}.${process.pid}.${Date.now()}.tmp`;
      const fd = fs.openSync(tmpPath, 'w');
      try {
        fs.writeFileSync(fd, payload, 'utf8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmpPath, spoolPath);
      return true;
    } catch (err) {
      console.error('❌ [Device Bridge] Failed writing local spool file:', err?.message || err);
      return false;
    }
  }

  enqueueSpool(entry) {
    if (!entry || !entry.rawPayload) return false;
    const existing = this.readSpoolEntries();
    const record = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      rawPayload: entry.rawPayload,
      protocol: entry.protocol || 'ASTM_1394',
      apiKey: entry.apiKey || null,
      deviceId: entry.deviceId || null,
      mode: entry.mode || 'default',
      inboxLogId: entry.inboxLogId || null,
      enqueuedAt: new Date().toISOString(),
      attempts: 0,
    };
    existing.push(record);
    const ok = this.writeSpoolEntries(existing.slice(-this.maxSpoolEntries));
    if (ok) {
      console.warn(
        `💾 [Device Bridge] Spooled failed ${record.protocol} packet (mode=${record.mode}) to disk for 15s replay (${Math.min(existing.length, this.maxSpoolEntries)} queued).`
      );
      this.startSpoolReplayLoop();
    }
    return ok;
  }

  startSpoolReplayLoop() {
    if (this.spoolTimer) return;
    this.spoolTimer = setInterval(() => {
      this.flushSpoolQueue().catch((err) => {
        console.warn('[Device Bridge] Spool replay error:', err?.message || err);
      });
    }, this.spoolRetryIntervalMs);
    if (typeof this.spoolTimer?.unref === 'function') {
      this.spoolTimer.unref();
    }
  }

  stopSpoolReplayLoop() {
    if (this.spoolTimer) {
      clearInterval(this.spoolTimer);
      this.spoolTimer = null;
    }
  }

  async flushSpoolQueue() {
    if (this._flushingSpool) return { replayed: 0, remaining: this.readSpoolEntries().length };
    this._flushingSpool = true;
    try {
      const entries = this.readSpoolEntries();
      if (entries.length === 0) {
        this.stopSpoolReplayLoop();
        return { replayed: 0, remaining: 0 };
      }

      const remaining = [];
      let replayed = 0;

      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const res = await this.forwardToLis(entry.rawPayload, entry.protocol, entry.apiKey, {
          mode: entry.mode === 'apply' && entry.inboxLogId ? 'apply' : 'default',
          inboxLogId: entry.inboxLogId || undefined,
          deviceId: entry.deviceId || undefined,
        });

        if (res.ok) {
          replayed++;
          continue;
        }

        // Permanent client/validation rejections (400/422) are already logged or invalid; drop to prevent poison loops
        if (res.statusCode === 400 || res.statusCode === 422) {
          console.warn(
            `⚠️ [Device Bridge] Dropping non-retryable spooled packet (HTTP ${res.statusCode}): ${res.data?.message || ''}`
          );
          continue;
        }

        const nextAttempts = Number(entry.attempts || 0) + 1;
        if (nextAttempts < 120) {
          remaining.push({ ...entry, attempts: nextAttempts });
        } else {
          console.error(`❌ [Device Bridge] Spooled packet exceeded 120 replay attempts and was evicted.`);
        }

        // If LIS engine is unreachable right now, keep the rest of the queue for the next 15s cycle
        if (res.statusCode === 0) {
          for (let j = i + 1; j < entries.length; j++) {
            remaining.push(entries[j]);
          }
          break;
        }
      }

      this.writeSpoolEntries(remaining);
      if (remaining.length === 0) {
        this.stopSpoolReplayLoop();
      }
      if (replayed > 0) {
        console.log(`✅ [Device Bridge] Replayed ${replayed} spooled packet(s) to LIS (${remaining.length} remaining).`);
      }
      return { replayed, remaining: remaining.length };
    } finally {
      this._flushingSpool = false;
    }
  }

  /**
   * ASTM E1381 / E1394 and HL7 MLLP Parser State Machine (Inbox-Before-ACK + Dedup + Local Disk Spool)
   */
  async processSessionBuffer(socket, session) {
    let progress = true;

    while (progress && session.buffer.length > 0) {
      progress = false;

      // 1. Handshake: ENQ (0x05) -> ACK (0x06)
      if (session.buffer[0] === ENQ) {
        console.log(`🔬 [Device Bridge] <ENQ> received -> Responding <ACK>`);
        this.resetSessionState(session);
        socket.write(Buffer.from([ACK]));
        session.buffer = session.buffer.subarray(1);
        progress = true;
        continue;
      }

      // 2. Termination: EOT (0x04)
      if (session.buffer[0] === EOT) {
        console.log(`🏁 [Device Bridge] <EOT> received`);
        session.buffer = session.buffer.subarray(1);

        if (session.hasChecksumError || session.inboxWriteFailed) {
          console.warn(
            `🚫 [Device Bridge] Transmission REJECTED: ${session.inboxWriteFailed ? 'Inbox persistence failure (spooled if transient)' : `corrupted frame (${session.errorReason})`}.`
          );
        } else if (session.pendingInbox && session.pendingInbox.duplicate) {
          console.log(`🔁 [Device Bridge] Duplicate ASTM transmission ignored within 15-min window.`);
        } else if (session.frames.length > 0 || (session.continuationBuffer && session.continuationBuffer.length > 0)) {
          const fullMessage = this.buildSessionAstmMessage(session);
          let pending = session.pendingInbox;

          if (!pending) {
            const matchedDev = session.deviceApiKey
              ? null
              : await this.resolveInboundDevice(fullMessage, 'ASTM_1394', socket);
            const targetApiKey = matchedDev?.apiKey || session.deviceApiKey;
            const targetDeviceId = matchedDev?.id || session.deviceId;
            const inboxRes = await this.forwardToLis(fullMessage, 'ASTM_1394', targetApiKey, {
              mode: 'inbox',
              deviceId: targetDeviceId,
            });
            if (inboxRes.ok && inboxRes.data) {
              pending = {
                inboxLogId: inboxRes.data.inboxLogId,
                duplicate: Boolean(inboxRes.data.duplicate),
                fullMessage,
                deviceId: targetDeviceId,
                deviceApiKey: targetApiKey,
              };
            } else if (this.isTransientForwardFailure(inboxRes)) {
              this.enqueueSpool({
                rawPayload: fullMessage,
                protocol: 'ASTM_1394',
                apiKey: targetApiKey,
                deviceId: targetDeviceId,
                mode: 'default',
              });
            }
          }

          if (pending && !pending.duplicate) {
            console.log(`✅ [Device Bridge] Transmission complete (${session.frames.length} frames). Applying to LIS...`);
            const applyApiKey = pending.deviceApiKey || session.deviceApiKey;
            const applyDeviceId = pending.deviceId || session.deviceId;
            const applyRes = await this.forwardToLis(pending.fullMessage, 'ASTM_1394', applyApiKey, {
              mode: 'apply',
              inboxLogId: pending.inboxLogId,
              deviceId: applyDeviceId,
            });
            if (this.isTransientForwardFailure(applyRes)) {
              this.enqueueSpool({
                rawPayload: pending.fullMessage,
                protocol: 'ASTM_1394',
                apiKey: applyApiKey,
                deviceId: applyDeviceId,
                mode: 'apply',
                inboxLogId: pending.inboxLogId,
              });
            }
          }
        }

        this.resetSessionState(session);
        progress = true;
        continue;
      }

      // 3. ASTM Frame: STX ... ETX/ETB + Checksum
      const stxIdx = session.buffer.indexOf(STX);
      if (stxIdx !== -1) {
        if (stxIdx > 0) {
          session.buffer = session.buffer.subarray(stxIdx);
        }

        let endCharIdx = -1;
        for (let i = 1; i < session.buffer.length; i++) {
          if (session.buffer[i] === ETX || session.buffer[i] === ETB) {
            endCharIdx = i;
            break;
          }
        }

        if (endCharIdx !== -1) {
          if (session.buffer.length >= endCharIdx + 3) {
            const endByte = session.buffer[endCharIdx];
            const isIntermediateEtb = endByte === ETB;
            const receivedChecksum = session.buffer
              .toString('ascii', endCharIdx + 1, endCharIdx + 3)
              .trim()
              .toUpperCase();

            const bytesToVerify = session.buffer.subarray(1, endCharIdx + 1);
            const expectedChecksum = this.calculateChecksum(bytesToVerify);

            if (receivedChecksum === expectedChecksum) {
              const frameContent = session.buffer.toString('utf8', 1, endCharIdx);
              const { completedFrame, capExceeded } = this.appendAstmFrame(
                session,
                frameContent,
                isIntermediateEtb
              );

              if (capExceeded) {
                session.hasChecksumError = true;
                session.errorReason = `Session cap exceeded (max ${this.maxSessionFrames} frames / ${this.maxSessionBytes} bytes)`;
                console.warn(`🚫 [Device Bridge] ${session.errorReason} from ${session.clientInfo} -> Sending <NAK>`);
                try { socket.write(Buffer.from([NAK])); } catch {}
                this.resetSessionState(session);
                session.buffer = Buffer.alloc(0);
                if (session.isInbound) {
                  this.activeSockets.delete(socket);
                  try { socket.destroy(); } catch {}
                }
                return;
              }

              const isTerminator =
                !isIntermediateEtb &&
                Boolean(completedFrame) &&
                completedFrame
                  .split(/\r\n|\r|\n/)
                  .some((line) => /^\d*L\|/i.test(line.trim()));

              if (isTerminator && !session.hasChecksumError) {
                const fullMessage = this.buildSessionAstmMessage(session);
                const matchedDev = session.deviceApiKey
                  ? null
                  : await this.resolveInboundDevice(fullMessage, 'ASTM_1394', socket);
                if (session.isInbound && !session.deviceApiKey && !matchedDev) {
                  session.hasChecksumError = true;
                  session.errorReason = 'Unauthorized inbound analyzer IP';
                  console.warn(`🚫 [Device Bridge] Dropping unauthorized ASTM frame from ${session.clientInfo} -> Sending <NAK>`);
                  try { socket.write(Buffer.from([NAK])); } catch {}
                  this.resetSessionState(session);
                  session.buffer = Buffer.alloc(0);
                  this.activeSockets.delete(socket);
                  try { socket.destroy(); } catch {}
                  return;
                }
                const targetApiKey = matchedDev?.apiKey || session.deviceApiKey;
                const targetDeviceId = matchedDev?.id || session.deviceId;
                const inboxRes = await this.forwardToLis(fullMessage, 'ASTM_1394', targetApiKey, {
                  mode: 'inbox',
                  deviceId: targetDeviceId,
                });
                if (!inboxRes.ok || inboxRes.statusCode >= 500 || !inboxRes.data?.success) {
                  session.inboxWriteFailed = true;
                  if (this.isTransientForwardFailure(inboxRes)) {
                    this.enqueueSpool({
                      rawPayload: fullMessage,
                      protocol: 'ASTM_1394',
                      apiKey: targetApiKey,
                      deviceId: targetDeviceId,
                      mode: 'default',
                    });
                  }
                  console.error(`❌ [Device Bridge] Inbox-Before-ACK failed -> Sending <NAK>`);
                  socket.write(Buffer.from([NAK]));
                } else {
                  session.pendingInbox = {
                    inboxLogId: inboxRes.data.inboxLogId,
                    duplicate: Boolean(inboxRes.data.duplicate),
                    fullMessage,
                    deviceId: targetDeviceId,
                    deviceApiKey: targetApiKey,
                  };
                  socket.write(Buffer.from([ACK]));
                }
              } else {
                socket.write(Buffer.from([ACK]));
              }
            } else {
              session.hasChecksumError = true;
              session.errorReason = `Checksum mismatch: expected '${expectedChecksum}', got '${receivedChecksum}'`;
              console.warn(`❌ [Device Bridge] Checksum mismatch -> Sending <NAK>`);
              socket.write(Buffer.from([NAK]));
            }

            let advanceIdx = endCharIdx + 3;
            if (advanceIdx < session.buffer.length && session.buffer[advanceIdx] === CR) advanceIdx++;
            if (advanceIdx < session.buffer.length && session.buffer[advanceIdx] === LF) advanceIdx++;

            session.buffer = session.buffer.subarray(advanceIdx);
            progress = true;
            continue;
          }
        }
      }

      // 4. HL7 MLLP: VT (0x0B) ... FS (0x1C) [CR (0x0D)] -> Strict Inbox-Before-ACK + Local Spool
      const vtIdx = session.buffer.indexOf(VT);
      if (vtIdx !== -1) {
        const fsIdx = session.buffer.indexOf(FS, vtIdx + 1);
        if (fsIdx !== -1) {
          const hl7ByteLen = fsIdx - (vtIdx + 1);
          if (hl7ByteLen > this.maxSessionBytes) {
            console.warn(`🚫 [Device Bridge] Oversized HL7 message (${hl7ByteLen} bytes) from ${session.clientInfo}, dropping.`);
            session.buffer = Buffer.alloc(0);
            if (session.isInbound) {
              this.activeSockets.delete(socket);
              try { socket.destroy(); } catch {}
            }
            return;
          }
          const hl7Message = session.buffer.toString('utf8', vtIdx + 1, fsIdx);
          let advanceIdx = fsIdx + 1;
          while (
            advanceIdx < session.buffer.length &&
            (session.buffer[advanceIdx] === CR || session.buffer[advanceIdx] === LF)
          ) {
            advanceIdx++;
          }
          session.buffer = session.buffer.subarray(advanceIdx);
          console.log(`🏥 [Device Bridge] HL7 MLLP Message received (${hl7Message.length} chars) from ${session.clientInfo}`);

          const matchedDev = session.deviceApiKey
            ? null
            : await this.resolveInboundDevice(hl7Message, 'HL7_V2', socket);
          if (session.isInbound && !session.deviceApiKey && !matchedDev) {
            console.warn(`🚫 [Device Bridge] Dropping unauthorized HL7 message from ${session.clientInfo} -> Sending MSA|AE`);
            try { socket.write(this.buildHl7Ack(hl7Message, 'AE')); } catch {}
            session.buffer = Buffer.alloc(0);
            this.activeSockets.delete(socket);
            try { socket.destroy(); } catch {}
            return;
          }
          const targetApiKey = matchedDev?.apiKey || session.deviceApiKey;
          const targetDeviceId = matchedDev?.id || session.deviceId;

          const inboxRes = await this.forwardToLis(hl7Message, 'HL7_V2', targetApiKey, {
            mode: 'inbox',
            deviceId: targetDeviceId,
          });

          if (!inboxRes.ok || inboxRes.statusCode >= 500 || !inboxRes.data?.success) {
            if (this.isTransientForwardFailure(inboxRes)) {
              this.enqueueSpool({
                rawPayload: hl7Message,
                protocol: 'HL7_V2',
                apiKey: targetApiKey,
                deviceId: targetDeviceId,
                mode: 'default',
              });
            }
            console.error(`❌ [Device Bridge] HL7 Inbox-Before-ACK failed -> Sending MSA|AE`);
            try {
              socket.write(this.buildHl7Ack(hl7Message, 'AE'));
            } catch {}
          } else if (inboxRes.data?.duplicate) {
            try {
              socket.write(this.buildHl7Ack(hl7Message, 'AA'));
            } catch {}
            console.log(`🔁 [Device Bridge] Duplicate HL7 message ACKed and ignored (15-min window)`);
          } else {
            try {
              socket.write(this.buildHl7Ack(hl7Message, 'AA'));
            } catch (ackErr) {
              console.error(`⚠️ [Device Bridge] Failed to write HL7 ACK:`, ackErr.message);
            }

            const applyRes = await this.forwardToLis(hl7Message, 'HL7_V2', targetApiKey, {
              mode: 'apply',
              inboxLogId: inboxRes.data?.inboxLogId,
              deviceId: targetDeviceId,
            });
            if (this.isTransientForwardFailure(applyRes)) {
              this.enqueueSpool({
                rawPayload: hl7Message,
                protocol: 'HL7_V2',
                apiKey: targetApiKey,
                deviceId: targetDeviceId,
                mode: 'apply',
                inboxLogId: inboxRes.data?.inboxLogId,
              });
            }
          }

          progress = true;
          continue;
        }
      }

      // Skip stray control or whitespace byte if not matching protocols
      if (
        session.buffer.length > 0 &&
        session.buffer[0] !== STX &&
        session.buffer[0] !== ENQ &&
        session.buffer[0] !== EOT &&
        session.buffer[0] !== VT
      ) {
        session.buffer = session.buffer.subarray(1);
        progress = true;
      }
    }
  }

  /**
   * Internal HTTP Forwarder to LIS Ingest API
   */
  forwardToLis(rawPayload, protocol, preferredApiKey, extra = {}) {
    return new Promise((resolve) => {
      const apiKey = this.getDeviceApiKey(preferredApiKey);
      const postData = JSON.stringify({
        apiKey,
        ...(extra.deviceId ? { deviceId: extra.deviceId } : {}),
        ...(extra.mode ? { mode: extra.mode } : {}),
        ...(extra.inboxLogId ? { inboxLogId: extra.inboxLogId } : {}),
        rawPayload,
        protocol,
      });

      const options = {
        hostname: '127.0.0.1',
        port: this.webPort,
        path: '/api/devices/ingest',
        method: 'POST',
        timeout: Number(extra.timeoutMs) || 5000,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(postData),
          'x-api-key': apiKey,
          'x-labryo-bridge-secret': process.env.LABRYO_DEVICE_SECRET || '',
        },
      };

      const req = http.request(options, (res) => {
        let body = '';
        res.on('data', (d) => { body += d; });
        res.on('end', () => {
          const statusCode = res.statusCode || 0;
          let parsed = null;
          try {
            parsed = JSON.parse(body);
          } catch {}

          const ok = statusCode >= 200 && statusCode < 300;
          if (extra.mode !== 'inbox') {
            if (parsed && parsed.success) {
              if (!parsed.duplicate) {
                console.log(
                  `🎉 [Device Bridge] Successfully imported to LIS! Sample #${parsed.sampleNumber || 'N/A'}, Items: ${parsed.appliedItems || parsed.totalItems || 0}`
                );
              }
            } else if (parsed || body) {
              console.warn(`⚠️ [Device Bridge] Ingest returned notice:`, parsed?.message || body);
            }
          }
          resolve({ ok, statusCode, data: parsed || { message: body } });
        });
      });

      req.on('timeout', () => {
        req.destroy();
        console.error(`❌ [Device Bridge] Forward to LIS timed out (mode=${extra.mode || 'default'})`);
        resolve({ ok: false, statusCode: 0, data: { message: 'LIS ingest timeout' } });
      });

      req.on('error', (err) => {
        console.error(`❌ [Device Bridge] Failed to forward to LIS engine (127.0.0.1:${this.webPort}):`, err.message);
        resolve({ ok: false, statusCode: 0, data: { message: err.message } });
      });

      req.write(postData);
      req.end();
    });
  }

  /**
   * Stop Service cleanly
   */
  stop() {
    this._stopped = true;
    this.isRunning = false;
    this.tcpListening = false;
    if (this._retryTimer) {
      clearTimeout(this._retryTimer);
      this._retryTimer = null;
    }
    if (this.initialSyncTimer) {
      clearTimeout(this.initialSyncTimer);
      this.initialSyncTimer = null;
    }
    if (this.syncTimer) {
      clearTimeout(this.syncTimer);
      this.syncTimer = null;
    }
    this.stopSpoolReplayLoop();

    for (const conn of this.clientConnections.values()) {
      try { conn.socket.destroy(); } catch (e) {}
    }
    this.clientConnections.clear();

    for (const socket of this.activeSockets) {
      try { socket.destroy(); } catch (e) {}
    }
    this.activeSockets.clear();

    if (this.server) {
      try {
        this.server.close();
        console.log('🛑 [Device Bridge] TCP Server stopped.');
      } catch (e) {}
      this.server = null;
    }
  }
}

const deviceBridgeService = new DeviceBridgeService();
deviceBridgeService.DeviceBridgeService = DeviceBridgeService;
module.exports = deviceBridgeService;
