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

class DeviceBridgeService {
  constructor() {
    this.server = null;
    this.activeSockets = new Set();
    this.clientConnections = new Map(); // deviceId -> { socket, host, port, connecting, apiKey, name }
    this.syncTimer = null;
    this.webPort = 8080;
    this.tcpPort = 5000;
    this.host = process.env.DEVICE_BRIDGE_HOST || (process.env.DEVICE_BRIDGE_ALLOW_LAN === '1' ? '0.0.0.0' : '127.0.0.1');
    this.isRunning = false;
    this.deviceApiKey = null;
    this.cachedWebDevices = [];
  }

  readStoreDevicesFromDisk() {
    try {
      const candidates = [
        path.resolve(process.env.LABRYO_DATA_DIR || '', 'lab_store.json'),
        path.resolve(__dirname, '../../web/data/lab_store.json'),
        path.resolve(process.cwd(), 'apps/web/data/lab_store.json'),
        path.resolve(process.cwd(), 'data/lab_store.json'),
      ];
      for (const p of candidates) {
        if (p && fs.existsSync(p)) {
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
   * Builds a Mindray & HL7 v2.3.1 compliant MLLP ACK^R01 / AE NACK frame.
   */
  buildHl7Ack(hl7Message, ackCode = 'AA') {
    const firstSegment = (hl7Message || '').split(/\r\n|\r|\n/)[0] || '';
    const fields = firstSegment.split('|');
    const sendingApp = fields[2] || 'BC-30s';
    const sendingFac = fields[3] || 'Mindray';
    const msgControlId = fields[9] || '1';
    const procId = fields[10] || 'P';
    const versionId = fields[11] || '2.3.1';
    const charSet = fields[17] || 'UNICODE';
    const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const errCode = ackCode === 'AA' ? '0' : '207';

    return (
      `\x0bMSH|^~\\&|LIS|LAB|${sendingApp}|${sendingFac}|${ts}||ACK^R01|${msgControlId}|${procId}|${versionId}||||||${charSet}\r` +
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

  /**
   * Start TCP Analyzer Listener + Outbound TCP Client Manager
   */
  start(options = {}) {
    if (this.isRunning) {
      console.log('[Device Bridge] Service already running on port', this.tcpPort);
      return Promise.resolve();
    }

    this.webPort = options.webPort || Number(process.env.WEB_PORT) || 8080;
    this.tcpPort = options.port || Number(process.env.DEVICE_TCP_PORT) || 5000;
    this.host = options.host || '0.0.0.0';
    if (options.apiKey) this.deviceApiKey = options.apiKey;

    // Start periodic sync for TCP_CLIENT devices (e.g. Mindray BC-30s on 192.168.1.101:5100)
    this.startClientSyncLoop();

    return new Promise((resolve) => {
      this.server = net.createServer((socket) => {
        const clientInfo = `${socket.remoteAddress}:${socket.remotePort}`;
        console.log(`🔌 [Device Bridge] Analyzer connected from ${clientInfo}`);
        this.activeSockets.add(socket);

        socket.setKeepAlive(true, 15000);
        socket.setNoDelay(true);

        const session = {
          buffer: Buffer.alloc(0),
          frames: [],
          hasChecksumError: false,
          errorReason: null,
          inboxWriteFailed: false,
          pendingInbox: null,
          clientInfo,
          deviceId: null,
          deviceApiKey: null,
          processingPromise: Promise.resolve(),
        };

        socket.on('data', (chunk) => {
          session.processingPromise = session.processingPromise
            .then(async () => {
              if (session.buffer.length + chunk.length > 2 * 1024 * 1024) {
                console.warn(`⚠️ [Device Bridge] Buffer overflow from ${clientInfo}, resetting.`);
                session.buffer = Buffer.alloc(0);
                session.frames = [];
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

      this.server.on('error', (err) => {
        if (err.code === 'EADDRINUSE') {
          console.warn(`⚠️ [Device Bridge] Port ${this.tcpPort} in use. Outbound TCP Client mode remains active.`);
        } else {
          console.error('❌ [Device Bridge] TCP Server error:', err.message);
        }
        this.isRunning = true;
        resolve();
      });

      this.server.listen(this.tcpPort, this.host, () => {
        this.isRunning = true;
        console.log(`📡 [Device Bridge] Medical Analyzer Listener ACTIVE on ${this.host}:${this.tcpPort} (ASTM E1381/HL7)`);
        resolve();
      });
    });
  }

  /**
   * Polls configured devices and maintains outbound TCP Client connections
   * for analyzers operating as TCP Servers (e.g., Mindray BC-30s on port 5100).
   */
  startClientSyncLoop() {
    if (this.initialSyncTimer) clearTimeout(this.initialSyncTimer);
    if (this.syncTimer) clearInterval(this.syncTimer);
    this.initialSyncTimer = setTimeout(() => this.syncClientDevices(), 200);
    this.syncTimer = setInterval(() => this.syncClientDevices(), 4000);
  }

  fetchDevicesFromWeb() {
    return new Promise((resolve) => {
      const req = http.get(
        {
          hostname: '127.0.0.1',
          port: this.webPort,
          path: '/api/devices?bridge=1',
          timeout: 3000,
        },
        (res) => {
          let body = '';
          res.on('data', (d) => { body += d; });
          res.on('end', () => {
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
            const diskDevices = this.readStoreDevicesFromDisk();
            if (diskDevices.length > 0 && this.cachedWebDevices.length === 0) {
              this.cachedWebDevices = diskDevices;
            }
            resolve(diskDevices);
          });
        }
      );
      req.on('error', () => resolve(this.readStoreDevicesFromDisk()));
      req.on('timeout', () => {
        req.destroy();
        resolve(this.readStoreDevicesFromDisk());
      });
    });
  }

  async syncClientDevices() {
    try {
      if (process.env.LAB_LAN_CLIENT_MODE === '1') {
        for (const conn of this.clientConnections.values()) {
          try { conn.socket.destroy(); } catch (e) {}
        }
        this.clientConnections.clear();
        return;
      }

      const devices = await this.fetchDevicesFromWeb();
      if (!Array.isArray(devices)) return;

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
    } catch (e) {}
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

    const session = {
      buffer: Buffer.alloc(0),
      frames: [],
      hasChecksumError: false,
      errorReason: null,
      inboxWriteFailed: false,
      pendingInbox: null,
      clientInfo: `${target.host}:${target.port} (${target.name})`,
      deviceId: target.id,
      deviceApiKey: target.apiKey,
      processingPromise: Promise.resolve(),
    };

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
            session.buffer = Buffer.alloc(0);
            session.frames = [];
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
   * Resolves the matching registered LabDevice for an inbound TCP Server connection (Port 5000)
   * by remote IP, HL7/ASTM sender header (e.g., Dymind DH33/DH36, Mindray, Swelab), or protocol.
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

    const remoteIp = String(socket?.remoteAddress || '')
      .replace(/^::ffff:/i, '')
      .trim();

    if (remoteIp && remoteIp !== '127.0.0.1' && remoteIp !== '::1') {
      const ipMatch =
        activeDevices.find((d) => d.connectionType === 'TCP_IP' && String(d.ipAddress || '').trim() === remoteIp) ||
        activeDevices.find((d) => String(d.ipAddress || '').trim() === remoteIp);
      if (ipMatch) return ipMatch;
    }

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
      { test: /DYMIND|DH33|DH36|DH56|DH76|DF50/, devMatch: /DYMIND|DH33|DH36|DH56|DH76|DF50/i },
      { test: /BC-?5000|BC-?5150|BC-?5180/, devMatch: /BC-?5000|BC-?5150|BC-?5180/i },
      { test: /BC-?30|BC-?20/, devMatch: /BC-?30|BC-?20/i },
      { test: /SWELAB|BOULE|LUMI/, devMatch: /SWELAB|BOULE|LUMI/i },
      { test: /SYSMEX/, devMatch: /SYSMEX/i },
      { test: /COBAS|ROCHE/, devMatch: /COBAS|ROCHE/i },
      { test: /MAGLUMI|SNIBE/, devMatch: /MAGLUMI|SNIBE/i },
    ];
    for (const sig of signatureGroups) {
      if (sig.test.test(upperHint)) {
        const matched = activeDevices.find((d) =>
          sig.devMatch.test(`${d.brand || ''} ${d.model || ''} ${d.name || ''}`)
        );
        if (matched) return matched;
      }
    }

    return (
      activeDevices.find((d) => d.connectionType === 'TCP_IP' && d.protocol === protocol) ||
      activeDevices.find((d) => d.connectionType === 'TCP_IP') ||
      null
    );
  }

  /**
   * ASTM E1381 / E1394 and HL7 MLLP Parser State Machine (Inbox-Before-ACK + Dedup)
   */
  async processSessionBuffer(socket, session) {
    let progress = true;

    while (progress && session.buffer.length > 0) {
      progress = false;

      // 1. Handshake: ENQ (0x05) -> ACK (0x06)
      if (session.buffer[0] === ENQ) {
        console.log(`🔬 [Device Bridge] <ENQ> received -> Responding <ACK>`);
        session.frames = [];
        session.hasChecksumError = false;
        session.errorReason = null;
        session.inboxWriteFailed = false;
        session.pendingInbox = null;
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
            `🚫 [Device Bridge] Transmission REJECTED: ${session.inboxWriteFailed ? 'Inbox persistence failure' : `corrupted frame (${session.errorReason})`}.`
          );
        } else if (session.pendingInbox && session.pendingInbox.duplicate) {
          console.log(`🔁 [Device Bridge] Duplicate ASTM transmission ignored within 15-min window.`);
        } else if (session.frames.length > 0) {
          const fullMessage = session.frames.join('\r\n');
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
            }
          }

          if (pending && !pending.duplicate) {
            console.log(`✅ [Device Bridge] Transmission complete (${session.frames.length} frames). Applying to LIS...`);
            await this.forwardToLis(pending.fullMessage, 'ASTM_1394', pending.deviceApiKey || session.deviceApiKey, {
              mode: 'apply',
              inboxLogId: pending.inboxLogId,
              deviceId: pending.deviceId || session.deviceId,
            });
          }
        }

        session.frames = [];
        session.hasChecksumError = false;
        session.errorReason = null;
        session.inboxWriteFailed = false;
        session.pendingInbox = null;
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
            const receivedChecksum = session.buffer
              .toString('ascii', endCharIdx + 1, endCharIdx + 3)
              .trim()
              .toUpperCase();

            const bytesToVerify = session.buffer.subarray(1, endCharIdx + 1);
            const expectedChecksum = this.calculateChecksum(bytesToVerify);

            if (receivedChecksum === expectedChecksum) {
              const frameContent = session.buffer.toString('utf8', 1, endCharIdx);
              session.frames.push(frameContent);

              const isTerminator = frameContent
                .split(/\r\n|\r|\n/)
                .some((line) => /^\d*L\|/i.test(line.trim()));

              if (isTerminator && !session.hasChecksumError) {
                const fullMessage = session.frames.join('\r\n');
                const matchedDev = session.deviceApiKey
                  ? null
                  : await this.resolveInboundDevice(fullMessage, 'ASTM_1394', socket);
                const targetApiKey = matchedDev?.apiKey || session.deviceApiKey;
                const targetDeviceId = matchedDev?.id || session.deviceId;
                const inboxRes = await this.forwardToLis(fullMessage, 'ASTM_1394', targetApiKey, {
                  mode: 'inbox',
                  deviceId: targetDeviceId,
                });
                if (!inboxRes.ok || inboxRes.statusCode >= 500 || !inboxRes.data?.success) {
                  session.inboxWriteFailed = true;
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

      // 4. HL7 MLLP: VT (0x0B) ... FS (0x1C) [CR (0x0D)] -> Strict Inbox-Before-ACK
      const vtIdx = session.buffer.indexOf(VT);
      if (vtIdx !== -1) {
        const fsIdx = session.buffer.indexOf(FS, vtIdx + 1);
        if (fsIdx !== -1) {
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
          const targetApiKey = matchedDev?.apiKey || session.deviceApiKey;
          const targetDeviceId = matchedDev?.id || session.deviceId;

          const inboxRes = await this.forwardToLis(hl7Message, 'HL7_V2', targetApiKey, {
            mode: 'inbox',
            deviceId: targetDeviceId,
          });

          if (!inboxRes.ok || inboxRes.statusCode >= 500 || !inboxRes.data?.success) {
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

            await this.forwardToLis(hl7Message, 'HL7_V2', targetApiKey, {
              mode: 'apply',
              inboxLogId: inboxRes.data?.inboxLogId,
              deviceId: targetDeviceId,
            });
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
    if (this.initialSyncTimer) {
      clearTimeout(this.initialSyncTimer);
      this.initialSyncTimer = null;
    }
    if (this.syncTimer) {
      clearInterval(this.syncTimer);
      this.syncTimer = null;
    }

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
    this.isRunning = false;
  }
}

const deviceBridgeService = new DeviceBridgeService();
module.exports = deviceBridgeService;
