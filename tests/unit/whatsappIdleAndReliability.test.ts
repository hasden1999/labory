/**
 * WhatsApp Idle-Drop, Zombie Socket, Poisoned mediaConn, Slow-Recovery Break-Out,
 * Connection-Aware Durable Outbox, Wake Auth Matrix, LAN Workstation Dispatch,
 * ElectronPdfRenderer High-Memory Idle Timeout & UI/Desktop Contract Verification Suite.
 *
 * Strictly isolated against a temporary SQLite DB and LABRYO_DATA_DIR in `os.tmpdir()`.
 * Never reads or modifies production `apps/web/prisma/lab.db` or `apps/web/data/`.
 *
 * Run with: npx tsx tests/unit/whatsappIdleAndReliability.test.ts
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import type { NetworkEvent } from '../../apps/web/src/lib/networkDeviceManager';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '..', '..');

function pushSchemaToTempDb(dbPath: string): void {
  const prismaCli = require.resolve('prisma/build/index.js');
  const schemaPath = path.join(ROOT, 'apps', 'web', 'prisma', 'schema.prisma');
  const dbUrl = prepareSqliteFixture(dbPath);
  execFileSync(
    process.execPath,
    [prismaCli, 'db', 'push', '--schema', schemaPath, '--skip-generate', '--accept-data-loss'],
    {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: dbUrl },
      stdio: 'pipe',
      windowsHide: true,
    }
  );
}

function makeFakeJpeg(sizeBytes = 4096): Buffer {
  const header = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const body = crypto.randomBytes(Math.max(16, sizeBytes - header.length - 2));
  const footer = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([header, body, footer]);
}

async function runTests() {
  console.log('========================================================================');
  console.log('🛡️  WHATSAPP IDLE, REAL-TRANSPORT & RELIABILITY VERIFICATION SUITE');
  console.log('========================================================================\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-wa-reliability-'));
  const tmpDbPath = path.join(tmpDir, 'lab.db');
  const tmpDbUrl = `file:${tmpDbPath.replace(/\\/g, '/')}`;

  const prevEnv = {
    LABRYO_DATA_DIR: process.env.LABRYO_DATA_DIR,
    DATABASE_URL: process.env.DATABASE_URL,
    LAB_LAN_CLIENT_MODE: process.env.LAB_LAN_CLIENT_MODE,
    LAB_DISABLE_DB_LOCK: process.env.LAB_DISABLE_DB_LOCK,
    NEXT_PHASE: process.env.NEXT_PHASE,
    LABRYO_DEVICE_SECRET: process.env.LABRYO_DEVICE_SECRET,
    LABRYO_TRUSTED_PROXY_ACTIVE: process.env.LABRYO_TRUSTED_PROXY_ACTIVE,
    LABRYO_PEER_HMAC_KEY: process.env.LABRYO_PEER_HMAC_KEY,
  };

  process.env.LABRYO_DATA_DIR = tmpDir;
  process.env.DATABASE_URL = tmpDbUrl;
  delete process.env.LAB_LAN_CLIENT_MODE;
  delete process.env.LAB_DISABLE_DB_LOCK;
  delete process.env.NEXT_PHASE;

  pushSchemaToTempDb(tmpDbPath);

  const wsMod = require('ws');
  const WebSocketCtor = wsMod.WebSocket || wsMod;
  const WebSocketServerCtor = wsMod.WebSocketServer;
  const { ElectronPdfRenderer } = require(
    path.join(ROOT, 'apps', 'desktop', 'services', 'electronPdfRenderer.js')
  );

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const {
    whatsappWebEngine,
    encryptedMultiFileAuthState,
    getWhatsAppAuthDir,
    isSocketTransportOpen,
    WHATSAPP_IDLE_PING_THRESHOLD_MS,
    WHATSAPP_MAX_FAST_RECONNECT_ATTEMPTS,
    WHATSAPP_MAX_CONFLICT_RETRIES,
  } = await import('../../apps/web/src/lib/whatsappWebEngine');
  const {
    configureOutboxWorker,
    enqueueOutboxJob,
    processOutboxOnce,
    registerOutboxDispatcher,
    resetOutboxWorkerDefaults,
    resolveSafeOutboxMediaPath,
    stopOutboxWorker,
  } = await import('../../apps/web/src/lib/outboxWorker');
  const {
    approvePairingRequest,
    createPairingRequest,
    isDeviceTokenActive,
    registerSSEClient,
  } = await import('../../apps/web/src/lib/networkDeviceManager');
  const { updateSettingsSql } = await import('../../apps/web/src/lib/repos/settingsLicenseRepo');
  const { resolveApiRbacPolicy } = await import('../../apps/web/src/lib/rbacPolicy');
  const { requireRole } = await import('../../apps/web/src/lib/authSession');
  const { signTrustedPeerHeadersSync } = await import('../../apps/web/src/lib/trustedPeerIpNode');
  const { POST: whatsappWakePost } = await import('../../apps/web/src/app/api/whatsapp/wake/route');
  const { POST: whatsappSendResultPost } = await import(
    '../../apps/web/src/app/api/whatsapp/send-result/route'
  );
  const {
    shareReportToWhatsApp,
    autoSendReportViaWhatsAppWeb,
    isLoopbackHostBrowser,
    buildWhatsAppAuthHeaders,
  } = await import('../../apps/web/src/lib/shareReportToWhatsApp');

  const engineAny = whatsappWebEngine as any;
  const origInitSocket = engineAny.initSocket.bind(whatsappWebEngine);
  const origWakeIfNeeded = engineAny.wakeIfNeeded.bind(whatsappWebEngine);
  const origEnsureActiveSocket = engineAny.ensureActiveSocket.bind(whatsappWebEngine);

  const clearEngineSentCacheTimer = () => {
    if (engineAny.sentCacheSaveTimer) {
      clearTimeout(engineAny.sentCacheSaveTimer);
      engineAny.sentCacheSaveTimer = null;
    }
  };

  const resetEngineClean = () => {
    engineAny.initSocket = origInitSocket;
    engineAny.wakeIfNeeded = origWakeIfNeeded;
    engineAny.ensureActiveSocket = origEnsureActiveSocket;
    whatsappWebEngine.shutdown();
    clearEngineSentCacheTimer();
    engineAny.hasCheckedSession = true;
    engineAny.reconnectAttempts = 0;
    engineAny.conflictAttempts = 0;
    engineAny.qrDataUrl = null;
    engineAny.connectedUser = null;
    engineAny.lastError = null;
    engineAny.lastInitError = null;
    engineAny.isInitializing = false;
    engineAny.initPromise = null;
    engineAny.preferLidForAccount = false;
    engineAny.resolvedTargetCache.clear();
    engineAny.userDevicesCache.flushAll();
  };

  const saveEncryptedTestCredentials = async () => {
    const authDir = getWhatsAppAuthDir();
    const credsPath = path.join(authDir, 'creds.json');
    if (fs.existsSync(credsPath)) {
      fs.unlinkSync(credsPath);
    }
    const { saveCreds } = await encryptedMultiFileAuthState(authDir, {
      initAuthCreds: () => ({
        me: {
          id: '9647800000001:54@s.whatsapp.net',
          lid: '172427932593787:54@lid',
        },
        registered: true,
      }),
    });
    await saveCreds();
    assert.equal(
      whatsappWebEngine.hasSavedCredentials(),
      true,
      'Encrypted credentials saved via encryptedMultiFileAuthState must be recognized'
    );
  };

  const removeSavedCredentials = () => {
    const authDir = getWhatsAppAuthDir();
    const credsPath = path.join(authDir, 'creds.json');
    if (fs.existsSync(credsPath)) {
      fs.unlinkSync(credsPath);
    }
  };

  const makeHealthyMockSocket = (messageId: string, onSend?: () => Promise<any>) => ({
    ws: { isOpen: true },
    authState: {
      creds: {
        me: {
          id: '9647800000001:54@s.whatsapp.net',
          lid: '172427932593787:54@lid',
        },
      },
    },
    query: async () => ({ tag: 'iq', attrs: { type: 'result' } }),
    refreshMediaConn: async () => ({ auth: 'fresh-media-conn' }),
    onWhatsApp: async (jid: string) => [{ exists: true, jid }],
    sendMessage:
      onSend ||
      (async () => ({
        key: { id: messageId },
        message: {},
      })),
    end: () => {},
    ev: { removeAllListeners: () => {} },
  });

  const TOTAL_SCENARIOS = 10;
  let passed = 0;
  let suiteCompleted = false;
  const pass = (label: string) => {
    passed += 1;
    console.log(`  [PASS ${passed}/${TOTAL_SCENARIOS}] ${label}`);
  };

  const prematureExitGuard = () => {
    if (!suiteCompleted) {
      console.error(`\n❌ Test suite drained event loop prematurely after ${passed}/${TOTAL_SCENARIOS} checks!`);
      process.exitCode = 1;
    }
  };
  process.once('beforeExit', prematureExitGuard);

  let unregisterSse: (() => void) | null = null;

  try {
    await initDbWAL();
    await new Promise((r) => setTimeout(r, 50));
    stopOutboxWorker();
    resetEngineClean();

    // =========================================================================
    // 1. Real Local `ws` WebSocket Server Transport Liveness Check
    // =========================================================================
    {
      const wss = new WebSocketServerCtor({ host: '127.0.0.1', port: 0 });
      let serverSocket: any = null;
      let client: any = null;

      try {
        await new Promise<void>((resolve, reject) => {
          wss.once('listening', () => resolve());
          wss.once('error', reject);
        });

        const addr = wss.address();
        assert.ok(addr && typeof addr === 'object' && addr.port > 0, 'Local ws server must bind ephemeral port');

        const serverConnPromise = new Promise<any>((resolve) => {
          wss.once('connection', (ws: any) => resolve(ws));
        });

        client = new WebSocketCtor(`ws://127.0.0.1:${addr.port}`);
        const clientOpenPromise = new Promise<void>((resolve, reject) => {
          client.once('open', () => resolve());
          client.once('error', reject);
        });

        const [acceptedServerSocket] = await Promise.all([serverConnPromise, clientOpenPromise]);
        serverSocket = acceptedServerSocket;

        const baileysLikeSock = {
          ws: {
            get isOpen() {
              return client.readyState === WebSocketCtor.OPEN;
            },
            socket: client,
          },
          sendMessage: async () => ({}),
          end: () => {
            try {
              client.terminate();
            } catch {}
          },
          ev: { removeAllListeners: () => {} },
        };

        engineAny.sock = baileysLikeSock;
        engineAny.status = 'CONNECTED';
        engineAny.lastActivityAt = Date.now();
        engineAny.conflictAttempts = 0;

        assert.equal(isSocketTransportOpen(baileysLikeSock), true, 'Open real ws socket must report transport open');
        const openStatus = whatsappWebEngine.getStatus();
        assert.equal(openStatus.connected, true, 'getStatus().connected must be true while real ws socket is open');
        assert.equal(openStatus.status, 'CONNECTED');

        // Abruptly terminate server-side TCP socket (simulates silent NAT/router drop)
        const closeObserved = new Promise<void>((resolve) => {
          client.once('close', () => resolve());
        });
        serverSocket.terminate();
        await closeObserved;

        assert.equal(
          isSocketTransportOpen(baileysLikeSock),
          false,
          'Terminated real ws socket must immediately report transport closed'
        );
        const closedStatus = whatsappWebEngine.getStatus();
        assert.equal(
          closedStatus.connected,
          false,
          'getStatus().connected must immediately become false after server terminate (ZERO false CONNECTED)'
        );
        assert.notEqual(closedStatus.status, 'CONNECTED');
      } finally {
        try {
          if (client && client.readyState !== WebSocketCtor.CLOSED) {
            client.terminate();
          }
        } catch {}
        try {
          if (serverSocket && serverSocket.readyState !== WebSocketCtor.CLOSED) {
            serverSocket.terminate();
          }
        } catch {}
        await new Promise<void>((resolve) => wss.close(() => resolve()));
        resetEngineClean();
      }

      pass('Real local ws WebSocketServer detects live vs terminated transport with zero false CONNECTED');
    }

    // =========================================================================
    // 2. Real Idle Zombie Socket (> 45s idle) + Pre-Send Ping Timeout Recovery
    // =========================================================================
    {
      await saveEncryptedTestCredentials();

      let endCalled = false;
      let pingQueryCalled = false;
      let reconnectCount = 0;

      const zombieSock = {
        ws: { isOpen: true },
        authState: {
          creds: {
            me: {
              id: '9647800000001:54@s.whatsapp.net',
              lid: '172427932593787:54@lid',
            },
          },
        },
        query: () => {
          pingQueryCalled = true;
          return new Promise(() => {}); // hangs indefinitely on WA ping
        },
        end: () => {
          endCalled = true;
        },
        ev: { removeAllListeners: () => {} },
        onWhatsApp: async (jid: string) => [{ exists: true, jid }],
        sendMessage: async () => {
          throw new Error('Zombie socket sendMessage must never be invoked');
        },
      };

      engineAny.sock = zombieSock;
      engineAny.status = 'CONNECTED';
      engineAny.lastActivityAt = Date.now() - (WHATSAPP_IDLE_PING_THRESHOLD_MS + 15_000);
      engineAny.reconnectAttempts = 0;
      engineAny.conflictAttempts = 0;

      engineAny.initSocket = async (forceRestart = false) => {
        if (forceRestart) {
          reconnectCount += 1;
          engineAny.sock = makeHealthyMockSocket('msg-zombie-recovered');
          engineAny.status = 'CONNECTED';
          engineAny.lastActivityAt = Date.now();
          engineAny.reconnectAttempts = 0;
          engineAny.conflictAttempts = 0;
        }
        return whatsappWebEngine.getStatus();
      };

      const fakeJpeg = makeFakeJpeg(4096);
      const startedAt = Date.now();
      // probeSocketLiveness intentionally calls .unref() on its 2500ms ping timer so server shutdown
      // is never blocked; hold the event loop open strictly for this call so the unref'd timeout fires
      // in a standalone test process with no listening HTTP server.
      const eventLoopHold = setInterval(() => {}, 250);
      let res: Awaited<ReturnType<typeof whatsappWebEngine.sendMedia>>;
      try {
        res = await whatsappWebEngine.sendMedia({
          phone: '07801112233',
          type: 'image',
          mediaBuffer: fakeJpeg,
          maxAttempts: 1,
          waitForSocketMs: 5000,
        });
      } finally {
        clearInterval(eventLoopHold);
      }
      const elapsedMs = Date.now() - startedAt;

      assert.equal(pingQueryCalled, true, 'Idle socket (>45s) must trigger WA ping query before send');
      assert.ok(
        elapsedMs < 6000,
        `Idle zombie recovery must complete well within < 6000ms via 2500ms ping timeout (took ${elapsedMs}ms)`
      );
      assert.equal(endCalled, true, 'Dead zombie socket must have end() invoked during cleanup');
      assert.equal(reconnectCount, 1, 'Zombie recovery must invoke initSocket(true) exactly once');
      assert.equal(res.success, true);
      assert.equal(res.messageId, 'msg-zombie-recovered');

      resetEngineClean();
      pass(`Idle zombie socket (>45s) detected in ${elapsedMs}ms, cleaned up, and recovered in 1 reconnect`);
    }

    // =========================================================================
    // 3. Real Poisoned mediaConn (408 Timed Out & 428 Connection Closed) Single-Reconnect Recovery
    // =========================================================================
    {
      await saveEncryptedTestCredentials();
      const fakeJpeg = makeFakeJpeg(4096);

      // Case 3A: 408 Timed Out (Baileys permanently rejected mediaConn promise)
      {
        let reconnectCount = 0;
        const err408 = Object.assign(new Error('Timed Out'), { output: { statusCode: 408 } });
        const poisoned408Sock = {
          ws: { isOpen: true },
          authState: {
            creds: {
              me: { id: '9647800000001:54@s.whatsapp.net', lid: '172427932593787:54@lid' },
            },
          },
          refreshMediaConn: async () => {
            throw err408;
          },
          onWhatsApp: async (jid: string) => [{ exists: true, jid }],
          sendMessage: async () => {
            throw err408;
          },
          end: () => {},
          ev: { removeAllListeners: () => {} },
        };

        engineAny.sock = poisoned408Sock;
        engineAny.status = 'CONNECTED';
        engineAny.lastActivityAt = Date.now();
        engineAny.initSocket = async (forceRestart = false) => {
          assert.equal(forceRestart, true, '408 recovery must call initSocket(true)');
          reconnectCount += 1;
          engineAny.sock = makeHealthyMockSocket('msg-mediaconn-recovered');
          engineAny.status = 'CONNECTED';
          engineAny.lastActivityAt = Date.now();
          return whatsappWebEngine.getStatus();
        };

        const res408 = await whatsappWebEngine.sendMedia({
          phone: '07801112233',
          type: 'image',
          mediaBuffer: fakeJpeg,
          maxAttempts: 1,
          waitForSocketMs: 5000,
        });
        assert.equal(res408.success, true);
        assert.equal(res408.messageId, 'msg-mediaconn-recovered');
        assert.equal(reconnectCount, 1);
      }

      // Case 3B: 428 Connection Closed
      {
        resetEngineClean();
        let reconnectCount = 0;
        const err428 = Object.assign(new Error('Connection Closed'), { output: { statusCode: 428 } });
        const poisoned428Sock = {
          ws: { isOpen: true },
          authState: {
            creds: {
              me: { id: '9647800000001:54@s.whatsapp.net', lid: '172427932593787:54@lid' },
            },
          },
          refreshMediaConn: async () => {
            throw err428;
          },
          onWhatsApp: async (jid: string) => [{ exists: true, jid }],
          sendMessage: async () => {
            throw err428;
          },
          end: () => {},
          ev: { removeAllListeners: () => {} },
        };

        engineAny.sock = poisoned428Sock;
        engineAny.status = 'CONNECTED';
        engineAny.lastActivityAt = Date.now();
        engineAny.initSocket = async (forceRestart = false) => {
          assert.equal(forceRestart, true, '428 recovery must call initSocket(true)');
          reconnectCount += 1;
          engineAny.sock = makeHealthyMockSocket('msg-428-recovered');
          engineAny.status = 'CONNECTED';
          engineAny.lastActivityAt = Date.now();
          return whatsappWebEngine.getStatus();
        };

        const res428 = await whatsappWebEngine.sendMedia({
          phone: '07801112233',
          type: 'image',
          mediaBuffer: fakeJpeg,
          maxAttempts: 1,
          waitForSocketMs: 5000,
        });
        assert.equal(res428.success, true);
        assert.equal(res428.messageId, 'msg-428-recovered');
        assert.equal(reconnectCount, 1);
      }

      // Case 3C: Explicit poisoned refreshMediaConn check when sendMessage throws an opaque error
      {
        resetEngineClean();
        let reconnectCount = 0;
        let refreshProbed = false;
        const poisonedOpaqueSock = {
          ws: { isOpen: true },
          authState: {
            creds: {
              me: { id: '9647800000001:54@s.whatsapp.net', lid: '172427932593787:54@lid' },
            },
          },
          refreshMediaConn: async () => {
            refreshProbed = true;
            throw Object.assign(new Error('Timed Out'), { output: { statusCode: 408 } });
          },
          onWhatsApp: async (jid: string) => [{ exists: true, jid }],
          sendMessage: async () => {
            throw new Error('Opaque upload failure');
          },
          end: () => {},
          ev: { removeAllListeners: () => {} },
        };

        engineAny.sock = poisonedOpaqueSock;
        engineAny.status = 'CONNECTED';
        engineAny.lastActivityAt = Date.now();
        engineAny.initSocket = async (forceRestart = false) => {
          assert.equal(forceRestart, true);
          reconnectCount += 1;
          engineAny.sock = makeHealthyMockSocket('msg-poisoned-probe-recovered');
          engineAny.status = 'CONNECTED';
          engineAny.lastActivityAt = Date.now();
          return whatsappWebEngine.getStatus();
        };

        const resOpaque = await whatsappWebEngine.sendMedia({
          phone: '07801112233',
          type: 'image',
          mediaBuffer: fakeJpeg,
          maxAttempts: 1,
          waitForSocketMs: 5000,
        });
        assert.equal(refreshProbed, true, 'isMediaConnPoisoned must probe refreshMediaConn(false)');
        assert.equal(resOpaque.success, true);
        assert.equal(resOpaque.messageId, 'msg-poisoned-probe-recovered');
        assert.equal(reconnectCount, 1);
      }

      resetEngineClean();
      pass('Poisoned mediaConn (408 Timed Out, 428 Connection Closed & refreshMediaConn probe) recovered in 1 reconnect');
    }

    // =========================================================================
    // 4. Real 5-Minute Slow Recovery Break-Out (wakeIfNeeded + ensureActiveSocket)
    // =========================================================================
    {
      await saveEncryptedTestCredentials();

      // 4A: wakeIfNeeded breaks out of slow recovery
      const initCalls: Array<{ forceRestart: boolean }> = [];
      engineAny.status = 'DISCONNECTED';
      engineAny.sock = null;
      engineAny.reconnectAttempts = WHATSAPP_MAX_FAST_RECONNECT_ATTEMPTS;
      engineAny.conflictAttempts = 0;
      engineAny.slowRecoveryTimer = setTimeout(() => {}, 300_000);
      engineAny.slowRecoveryTimer.unref?.();

      engineAny.initSocket = async (forceRestart = false) => {
        initCalls.push({ forceRestart });
        engineAny.sock = makeHealthyMockSocket('msg-wake-ok');
        engineAny.status = 'CONNECTED';
        engineAny.lastActivityAt = Date.now();
        return whatsappWebEngine.getStatus();
      };

      const wakeStatus = await whatsappWebEngine.wakeIfNeeded('powerMonitor:resume');
      assert.equal(initCalls.length, 1, 'wakeIfNeeded must call initSocket once');
      assert.equal(initCalls[0].forceRestart, true, 'wakeIfNeeded must call initSocket(true)');
      assert.equal(engineAny.reconnectAttempts, 0, 'wakeIfNeeded must reset reconnectAttempts to 0');
      assert.equal(engineAny.slowRecoveryTimer, null, 'wakeIfNeeded must clear slowRecoveryTimer');
      assert.equal(wakeStatus.connected, true, 'wakeIfNeeded must return connected: true after recovery');

      // 4B: ensureActiveSocket breaks out of slow recovery during sendMedia
      initCalls.length = 0;
      engineAny.status = 'DISCONNECTED';
      engineAny.sock = null;
      engineAny.reconnectAttempts = WHATSAPP_MAX_FAST_RECONNECT_ATTEMPTS;
      engineAny.conflictAttempts = 0;
      engineAny.slowRecoveryTimer = setTimeout(() => {}, 300_000);
      engineAny.slowRecoveryTimer.unref?.();

      const sendAfterSlow = await whatsappWebEngine.sendMedia({
        phone: '07801112233',
        type: 'image',
        mediaBuffer: makeFakeJpeg(2048),
        maxAttempts: 1,
        waitForSocketMs: 5000,
      });
      assert.equal(initCalls.length, 1, 'ensureActiveSocket must call initSocket(true) to break out of slow recovery');
      assert.equal(initCalls[0].forceRestart, true);
      assert.equal(engineAny.reconnectAttempts, 0);
      assert.equal(engineAny.slowRecoveryTimer, null);
      assert.equal(sendAfterSlow.success, true);
      assert.equal(sendAfterSlow.messageId, 'msg-wake-ok');

      // 4C: No saved credentials -> wakeIfNeeded MUST NOT call initSocket (never triggers QR pairing)
      initCalls.length = 0;
      removeSavedCredentials();
      engineAny.status = 'DISCONNECTED';
      engineAny.sock = null;
      engineAny.reconnectAttempts = 0;
      engineAny.conflictAttempts = 0;

      const noCredsStatus = await whatsappWebEngine.wakeIfNeeded('no-creds-check');
      assert.equal(initCalls.length, 0, 'wakeIfNeeded must NOT call initSocket when no saved credentials exist');
      assert.equal(noCredsStatus.connected, false);
      assert.equal(noCredsStatus.hasSavedSession, false);

      // 4D: Conflict limit exceeded -> wakeIfNeeded respects conflict block and does NOT loop-reconnect
      await saveEncryptedTestCredentials();
      initCalls.length = 0;
      engineAny.status = 'DISCONNECTED';
      engineAny.sock = null;
      engineAny.conflictAttempts = WHATSAPP_MAX_CONFLICT_RETRIES + 1;

      const conflictStatus = await whatsappWebEngine.wakeIfNeeded('conflict-check');
      assert.equal(initCalls.length, 0, 'wakeIfNeeded must NOT reconnect when conflictAttempts exceeds limit');
      assert.equal(conflictStatus.connected, false);
      assert.equal(conflictStatus.conflictBlocked, true);

      resetEngineClean();
      pass('5-minute slow recovery break-out verified for wakeIfNeeded & ensureActiveSocket, plus no-creds & conflict guards');
    }

    // =========================================================================
    // 5. Real Durable Connection-Aware Outbox (SQLite WAL) Across 8 Offline Poll Ticks
    //    + Auto-Flush on Reconnect + Zero-PHI SSE + Permanent Error Dead-Letter
    // =========================================================================
    {
      await saveEncryptedTestCredentials();
      registerOutboxDispatcher(null); // Test REAL whatsappWebEngine integration path!
      configureOutboxWorker({
        maxAttempts: 3,
        backoffBaseMs: 5,
        maxBackoffMs: 25,
        pollIntervalMs: 60_000,
      });

      const sseEvents: NetworkEvent[] = [];
      unregisterSse = registerSSEClient('test-wa-reliability-sse', (ev) => {
        sseEvents.push(ev);
      });

      // Keep engine disconnected with saved creds; record wakeIfNeeded calls while staying offline
      engineAny.sock = null;
      engineAny.status = 'DISCONNECTED';
      engineAny.conflictAttempts = 0;
      engineAny.reconnectAttempts = 0;
      let offlineWakeCalls = 0;
      engineAny.wakeIfNeeded = async () => {
        offlineWakeCalls += 1;
        return whatsappWebEngine.getStatus();
      };

      const secretPatientName = 'مريم عبدالله السري';
      const secretPatientPhone = '9647719988776';
      const jpegBytes = makeFakeJpeg(8192);

      const enqueued = await enqueueOutboxJob({
        channel: 'WHATSAPP_RESULT',
        sampleId: 'smp-offline-501',
        payload: {
          kind: 'WHATSAPP_RESULT',
          phone: secretPatientPhone,
          sampleId: 'smp-offline-501',
          sampleNumber: 501,
          patientName: secretPatientName,
          items: [
            {
              type: 'image',
              mediaBase64: `data:image/jpeg;base64,${jpegBytes.toString('base64')}`,
              fileName: 'report_501.jpg',
              mimetype: 'image/jpeg',
              caption: 'تقرير التحاليل الطبية - عينة #501',
            },
          ],
          markDeliveredOnSuccess: false,
        },
      });

      const parsedPayload = JSON.parse(enqueued.job.payloadJson);
      const diskPath = resolveSafeOutboxMediaPath(parsedPayload.items[0].mediaFilePath);
      assert.ok(diskPath && fs.existsSync(diskPath), 'Externalized JPEG must exist on disk after enqueue');

      // Simulate 8 consecutive offline poll cycles across extended outage
      for (let tick = 1; tick <= 8; tick++) {
        await prisma.outboxJob.update({
          where: { id: enqueued.job.id },
          data: { nextRetryAt: new Date(Date.now() - 1000) },
        });
        const tickSummary = await processOutboxOnce();
        assert.equal(tickSummary.requeued, 1, `Offline tick #${tick} must defer/requeue job`);
        assert.equal(tickSummary.deadLettered, 0, `Offline tick #${tick} must NEVER dead-letter job`);
        assert.equal(tickSummary.sent, 0);
      }

      const afterOffline = await prisma.outboxJob.findUnique({ where: { id: enqueued.job.id } });
      assert.equal(afterOffline?.status, 'PENDING', 'Job must remain PENDING after 8 offline poll cycles');
      assert.equal(afterOffline?.attempts, 0, 'Offline cycles must NOT burn retry attempts');
      assert.equal(fs.existsSync(diskPath), true, 'Externalized JPEG must remain intact while offline');
      assert.ok(offlineWakeCalls >= 8, `Poll worker must invoke wakeIfNeeded while offline (got ${offlineWakeCalls})`);

      // Bring mocked healthy socket online and flush
      engineAny.wakeIfNeeded = origWakeIfNeeded;
      engineAny.sock = makeHealthyMockSocket('msg-reconnected-flush');
      engineAny.status = 'CONNECTED';
      engineAny.lastActivityAt = Date.now();

      sseEvents.length = 0;
      await prisma.outboxJob.update({
        where: { id: enqueued.job.id },
        data: { nextRetryAt: new Date(Date.now() - 1000) },
      });

      const flushSummary = await processOutboxOnce();
      assert.equal(flushSummary.sent, 1, 'Reconnect flush must send queued job');

      const afterFlush = await prisma.outboxJob.findUnique({ where: { id: enqueued.job.id } });
      assert.equal(afterFlush?.status, 'SENT', 'DB row must transition to SENT after reconnect flush');
      assert.equal(fs.existsSync(diskPath), false, 'Externalized JPEG must be deleted after SENT');

      const sentSseEvent = sseEvents.find(
        (ev) =>
          ev.type === 'SYSTEM' &&
          ev.recordId === 'whatsapp_outbox' &&
          ev.data?.jobId === enqueued.job.id &&
          ev.data?.status === 'SENT'
      );
      assert.ok(sentSseEvent, 'SSE whatsapp_outbox event with status SENT must be emitted');
      const serializedSse = JSON.stringify(sentSseEvent);
      assert.ok(!serializedSse.includes('مريم'), 'SSE payload must NOT leak patient first name (Zero-PHI)');
      assert.ok(!serializedSse.includes('عبدالله'), 'SSE payload must NOT leak patient surname (Zero-PHI)');
      assert.ok(!serializedSse.includes(secretPatientPhone), 'SSE payload must NOT leak phone number (Zero-PHI)');
      assert.ok(!serializedSse.includes('7719988776'), 'SSE payload must NOT leak local phone digits (Zero-PHI)');

      // Permanent error while connected -> IMMEDIATELY DEAD_LETTER
      engineAny.sock = makeHealthyMockSocket('unused-perm-err', async () => {
        throw new Error('رقم الهاتف غير مسجل في واتساب — يرجى التحقق من الرقم أو استخدام «تعديل الرقم وإرسال».');
      });
      engineAny.status = 'CONNECTED';
      engineAny.lastActivityAt = Date.now();
      engineAny.resolvedTargetCache.clear();

      const permEnqueued = await enqueueOutboxJob({
        channel: 'WHATSAPP_RESULT',
        sampleId: 'smp-perm-502',
        payload: {
          kind: 'WHATSAPP_RESULT',
          phone: '9647709991122',
          sampleId: 'smp-perm-502',
          sampleNumber: 502,
          patientName: 'فحص رقم غير مسجل',
          items: [
            {
              type: 'image',
              mediaBase64: `data:image/jpeg;base64,${makeFakeJpeg(2048).toString('base64')}`,
              fileName: 'report_502.jpg',
              mimetype: 'image/jpeg',
            },
          ],
          markDeliveredOnSuccess: false,
        },
      });
      await prisma.outboxJob.update({
        where: { id: permEnqueued.job.id },
        data: { nextRetryAt: new Date(Date.now() - 1000) },
      });

      const permSummary = await processOutboxOnce();
      assert.equal(permSummary.deadLettered, 1, 'Permanent unregistered WhatsApp error must immediately DEAD_LETTER');
      const permRow = await prisma.outboxJob.findUnique({ where: { id: permEnqueued.job.id } });
      assert.equal(permRow?.status, 'DEAD_LETTER');
      assert.equal(permRow?.attempts, 1);

      unregisterSse();
      unregisterSse = null;
      resetEngineClean();
      pass('Connection-aware outbox survived 8 offline poll ticks (0 attempts burned), auto-flushed on reconnect with Zero-PHI SSE, and dead-lettered permanent error immediately');
    }

    // =========================================================================
    // 6. Real POST /api/whatsapp/wake Auth & Security Matrix
    // =========================================================================
    {
      const wakePolicy = resolveApiRbacPolicy('/api/whatsapp/wake', 'POST');
      assert.ok(wakePolicy !== null, 'resolveApiRbacPolicy("/api/whatsapp/wake", "POST") must be registered');
      assert.equal(wakePolicy.kind, 'PROTECTED');

      const testHmacKey = crypto.randomBytes(32).toString('hex');
      process.env.LABRYO_TRUSTED_PROXY_ACTIVE = '1';
      process.env.LABRYO_PEER_HMAC_KEY = testHmacKey;
      process.env.LABRYO_DEVICE_SECRET = 'a'.repeat(64);

      const loopbackPeerHeaders = signTrustedPeerHeadersSync('127.0.0.1', testHmacKey)!;
      const lanPeerHeaders = signTrustedPeerHeadersSync('192.168.1.55', testHmacKey)!;

      // Prepare connected mock socket so wakeIfNeeded returns cleanly without contacting real WA servers
      await saveEncryptedTestCredentials();
      engineAny.sock = makeHealthyMockSocket('msg-wake-route-noop');
      engineAny.status = 'CONNECTED';
      engineAny.lastActivityAt = Date.now();

      try {
        await updateSettingsSql({ authMode: 'MULTI_USER' } as any);

        // Unauthenticated POST without bridge secret -> 401
        const unauthRes = await whatsappWakePost(
          new Request('http://127.0.0.1:8080/api/whatsapp/wake', {
            method: 'POST',
            headers: {
              host: '127.0.0.1:8080',
              'content-type': 'application/json',
              ...loopbackPeerHeaders,
            },
            body: JSON.stringify({ reason: 'test-unauth' }),
          })
        );
        assert.equal(unauthRes.status, 401, 'MULTI_USER POST /api/whatsapp/wake without secret must return 401');

        // Wrong bridge secret -> 401
        const wrongSecretRes = await whatsappWakePost(
          new Request('http://127.0.0.1:8080/api/whatsapp/wake', {
            method: 'POST',
            headers: {
              host: '127.0.0.1:8080',
              'content-type': 'application/json',
              'x-labryo-bridge-secret': 'b'.repeat(64),
              ...loopbackPeerHeaders,
            },
            body: JSON.stringify({ reason: 'test-wrong-secret' }),
          })
        );
        assert.equal(wrongSecretRes.status, 401, 'POST /api/whatsapp/wake with wrong bridge secret must return 401');

        // Correct bridge secret from non-loopback LAN peer -> 401 (loopback-only enforcement)
        const lanWithSecretRes = await whatsappWakePost(
          new Request('http://192.168.1.10:8080/api/whatsapp/wake', {
            method: 'POST',
            headers: {
              host: '192.168.1.10:8080',
              'content-type': 'application/json',
              'x-labryo-bridge-secret': 'a'.repeat(64),
              ...lanPeerHeaders,
            },
            body: JSON.stringify({ reason: 'test-lan-bridge-spoof' }),
          })
        );
        assert.equal(lanWithSecretRes.status, 401, 'Bridge secret must NOT authorize non-loopback LAN peers');

        // Verified loopback + correct bridge secret -> 200, ok: true, authDir redacted
        const validBridgeRes = await whatsappWakePost(
          new Request('http://127.0.0.1:8080/api/whatsapp/wake', {
            method: 'POST',
            headers: {
              host: '127.0.0.1:8080',
              'content-type': 'application/json',
              'x-labryo-bridge-secret': 'a'.repeat(64),
              ...loopbackPeerHeaders,
            },
            body: JSON.stringify({ reason: 'powerMonitor:resume' }),
          })
        );
        assert.equal(validBridgeRes.status, 200, 'Verified loopback + valid bridge secret must return 200');
        const validJson = await validBridgeRes.json();
        assert.equal(validJson.ok, true);
        assert.equal('authDir' in validJson, false, 'Wake response must NEVER leak local authDir');
      } finally {
        await updateSettingsSql({ authMode: 'SINGLE_USER' } as any);
        resetEngineClean();
      }

      pass('POST /api/whatsapp/wake enforces RBAC policy, MULTI_USER 401, loopback bridge secret, and redacts authDir');
    }

    // =========================================================================
    // 7. Real POST /api/whatsapp/send-result LAN Workstation Authorization (LAN_DEVICE_SINGLE_USER)
    // =========================================================================
    {
      await updateSettingsSql({
        authMode: 'SINGLE_USER',
        whatsappAutoSendEnabled: false,
      } as any);

      const testHmacKey = crypto.randomBytes(32).toString('hex');
      process.env.LABRYO_TRUSTED_PROXY_ACTIVE = '1';
      process.env.LABRYO_PEER_HMAC_KEY = testHmacKey;
      process.env.LABRYO_DEVICE_SECRET = 'c'.repeat(64);

      // Seed real catalog test, patient, and completed sample in isolated SQLite DB
      const testCatalog = await prisma.testCatalog.create({
        data: {
          code: 'FBS',
          name: 'Fasting Blood Sugar',
          category: 'Clinical Chemistry',
          price: 5000,
          unit: 'mg/dL',
          refRangeLow: 70,
          refRangeHigh: 110,
          refRangeText: '70 - 110',
        },
      });
      const patient = await prisma.patient.create({
        data: {
          name: 'كريم حسين العراقي',
          phone: '07701234567',
          age: 34,
          gender: 'ذكر',
        },
      });
      const sample = await prisma.sample.create({
        data: {
          sampleNumber: 7701,
          patientId: patient.id,
          status: 'READY',
          priceTotal: 5000,
          paidAmount: 5000,
          remainingAmount: 0,
          tests: {
            create: [
              {
                testId: testCatalog.id,
                resultValue: '94',
                status: 'COMPLETED',
                priceAtTime: 5000,
                unit: 'mg/dL',
                refRangeLow: 70,
                refRangeHigh: 110,
                refRangeText: '70 - 110',
              },
            ],
          },
        },
      });

      // Pair & approve a real LAN OPERATOR workstation (192.168.1.55) and a VIEWER device (192.168.1.56)
      const pairReq = createPairingRequest('محطة الاستقبال LAN', 'windows', '192.168.1.55');
      const pairedDevice = approvePairingRequest(pairReq.requestId, 'OPERATOR');
      assert.ok(pairedDevice, 'LAN workstation pairing approval must succeed');
      assert.equal(isDeviceTokenActive(pairedDevice.token).active, true);

      const viewerPairReq = createPairingRequest('شاشة انتظار VIEWER', 'android', '192.168.1.56');
      const pairedViewerDevice = approvePairingRequest(viewerPairReq.requestId, 'VIEWER');
      assert.ok(pairedViewerDevice, 'LAN VIEWER pairing approval must succeed');

      const lanPeerHeaders = signTrustedPeerHeadersSync('192.168.1.55', testHmacKey)!;
      const viewerPeerHeaders = signTrustedPeerHeadersSync('192.168.1.56', testHmacKey)!;
      const loopbackPeerHeaders = signTrustedPeerHeadersSync('127.0.0.1', testHmacKey)!;

      // Verify requireRole classifies OPERATOR LAN workstation as LAN_DEVICE_SINGLE_USER and rejects VIEWER
      const roleCheck = await requireRole(
        new Request('http://192.168.1.10:8080/api/whatsapp/send-result', {
          method: 'POST',
          headers: {
            host: '192.168.1.10:8080',
            'x-device-token': pairedDevice.token,
            ...lanPeerHeaders,
          },
        }),
        ['OWNER', 'PATHOLOGIST', 'TECHNICIAN', 'RECEPTION']
      );
      assert.equal(roleCheck.ok, true);
      if (roleCheck.ok) {
        assert.equal(roleCheck.via, 'LAN_DEVICE_SINGLE_USER');
      }

      // Connect healthy mock WhatsApp Web engine (no custom outbox dispatcher)
      await saveEncryptedTestCredentials();
      registerOutboxDispatcher(null);
      engineAny.sock = makeHealthyMockSocket('msg-lan-workstation-delivered');
      engineAny.status = 'CONNECTED';
      engineAny.lastActivityAt = Date.now();

      const jpegDataUri = `data:image/jpeg;base64,${makeFakeJpeg(4096).toString('base64')}`;

      // (a) Paired OPERATOR LAN workstation with pure auto-send when whatsappAutoSendEnabled=false -> MUST return 403
      const lanPureAutoDisabledRes = await whatsappSendResultPost(
        new Request('http://192.168.1.10:8080/api/whatsapp/send-result', {
          method: 'POST',
          headers: {
            host: '192.168.1.10:8080',
            'content-type': 'application/json',
            'x-device-token': pairedDevice.token,
            ...lanPeerHeaders,
          },
          body: JSON.stringify({
            sampleId: sample.id,
            phone: '07701234567',
            autoSend: true,
            directSend: false,
            forceSend: false,
            imagesBase64: [jpegDataUri],
          }),
        })
      );
      assert.equal(
        lanPureAutoDisabledRes.status,
        403,
        `Paired LAN pure auto-send when whatsappAutoSendEnabled=false must return 403 (got ${lanPureAutoDisabledRes.status})`
      );

      // (b) Host loopback with pure auto-send when whatsappAutoSendEnabled=false -> MUST return 403
      const hostPureAutoDisabledRes = await whatsappSendResultPost(
        new Request('http://127.0.0.1:8080/api/whatsapp/send-result', {
          method: 'POST',
          headers: {
            host: '127.0.0.1:8080',
            'content-type': 'application/json',
            ...loopbackPeerHeaders,
          },
          body: JSON.stringify({
            sampleId: sample.id,
            phone: '07701234567',
            autoSend: true,
            directSend: false,
            forceSend: false,
            imagesBase64: [jpegDataUri],
          }),
        })
      );
      assert.equal(
        hostPureAutoDisabledRes.status,
        403,
        `Host loopback pure auto-send when whatsappAutoSendEnabled=false must return 403 (got ${hostPureAutoDisabledRes.status})`
      );

      // (c) Paired VIEWER LAN device with manual directSend + forceSend -> MUST return 403
      const viewerManualRes = await whatsappSendResultPost(
        new Request('http://192.168.1.10:8080/api/whatsapp/send-result', {
          method: 'POST',
          headers: {
            host: '192.168.1.10:8080',
            'content-type': 'application/json',
            'x-device-token': pairedViewerDevice.token,
            ...viewerPeerHeaders,
          },
          body: JSON.stringify({
            sampleId: sample.id,
            phone: '07701234567',
            autoSend: false,
            directSend: true,
            forceSend: true,
            imagesBase64: [jpegDataUri],
          }),
        })
      );
      assert.equal(
        viewerManualRes.status,
        403,
        `Paired VIEWER LAN device with manual directSend+forceSend must return 403 (got ${viewerManualRes.status})`
      );

      // (d) Option 1: Paired OPERATOR LAN workstation with manual directSend + forceSend when whatsappAutoSendEnabled=false
      // -> MUST return HTTP 200, delivered: true and mark sample DELIVERED
      const lanManualRes = await whatsappSendResultPost(
        new Request('http://192.168.1.10:8080/api/whatsapp/send-result', {
          method: 'POST',
          headers: {
            host: '192.168.1.10:8080',
            'content-type': 'application/json',
            'x-device-token': pairedDevice.token,
            ...lanPeerHeaders,
          },
          body: JSON.stringify({
            sampleId: sample.id,
            phone: '07701234567',
            autoSend: false,
            directSend: true,
            forceSend: true,
            imagesBase64: [jpegDataUri],
          }),
        })
      );
      assert.equal(
        lanManualRes.status,
        200,
        `Paired OPERATOR LAN manual directSend when whatsappAutoSendEnabled=false must return HTTP 200 (got ${lanManualRes.status})`
      );
      const lanManualJson = await lanManualRes.json();
      assert.equal(lanManualJson.success, true);
      assert.equal(lanManualJson.delivered, true);
      assert.equal(lanManualJson.messageId, 'msg-lan-workstation-delivered');

      const deliveredSample = await prisma.sample.findUnique({ where: { id: sample.id } });
      assert.equal(deliveredSample?.status, 'DELIVERED', 'Sample must be marked DELIVERED after successful LAN manual send');

      // (e) Host loopback manual directSend + forceSend when whatsappAutoSendEnabled=false -> MUST return HTTP 200, delivered: true
      const hostManualRes = await whatsappSendResultPost(
        new Request('http://127.0.0.1:8080/api/whatsapp/send-result', {
          method: 'POST',
          headers: {
            host: '127.0.0.1:8080',
            'content-type': 'application/json',
            ...loopbackPeerHeaders,
          },
          body: JSON.stringify({
            sampleId: sample.id,
            phone: '07701234567',
            autoSend: false,
            directSend: true,
            forceSend: true,
            imagesBase64: [jpegDataUri],
          }),
        })
      );
      assert.equal(
        hostManualRes.status,
        200,
        `Loopback main host manual WhatsApp send must return HTTP 200 (got ${hostManualRes.status})`
      );
      const hostManualJson = await hostManualRes.json();
      assert.equal(hostManualJson.success, true);
      assert.equal(hostManualJson.delivered, true);
      assert.equal(hostManualJson.messageId, 'msg-lan-workstation-delivered');

      // (f) Paired OPERATOR LAN workstation when whatsappAutoSendEnabled=true with pure auto-send -> MUST return HTTP 200, delivered: true
      await updateSettingsSql({ whatsappAutoSendEnabled: true } as any);
      const lanEnabledAutoRes = await whatsappSendResultPost(
        new Request('http://192.168.1.10:8080/api/whatsapp/send-result', {
          method: 'POST',
          headers: {
            host: '192.168.1.10:8080',
            'content-type': 'application/json',
            'x-device-token': pairedDevice.token,
            ...lanPeerHeaders,
          },
          body: JSON.stringify({
            sampleId: sample.id,
            phone: '07701234567',
            autoSend: true,
            directSend: false,
            forceSend: false,
            idempotencyKey: 'lan-auto-send-enabled-fresh',
            imagesBase64: [jpegDataUri],
          }),
        })
      );
      assert.equal(
        lanEnabledAutoRes.status,
        200,
        `Paired OPERATOR LAN workstation auto-send with whatsappAutoSendEnabled=true must return HTTP 200 (got ${lanEnabledAutoRes.status})`
      );
      const lanEnabledAutoJson = await lanEnabledAutoRes.json();
      assert.equal(lanEnabledAutoJson.success, true);
      assert.equal(lanEnabledAutoJson.delivered, true);
      assert.equal(lanEnabledAutoJson.deduplicated, false);

      // (g) Paired OPERATOR LAN workstation manual send when Baileys has saved session and is temporarily
      // DISCONNECTED/RECONNECTING -> wakes Baileys ('manual_send') and returns HTTP 202, queued: true in Outbox
      await updateSettingsSql({ whatsappAutoSendEnabled: false } as any);
      engineAny.sock = null;
      engineAny.status = 'RECONNECTING';
      engineAny.conflictAttempts = 0;

      const wakeReasons: string[] = [];
      const initForceFlags: boolean[] = [];
      engineAny.initSocket = async (forceRestart = false) => {
        initForceFlags.push(Boolean(forceRestart));
        return whatsappWebEngine.getStatus();
      };
      engineAny.wakeIfNeeded = async (reason?: string) => {
        wakeReasons.push(String(reason || ''));
        return origWakeIfNeeded(reason);
      };
      engineAny.ensureActiveSocket = (_maxWaitMs?: number, opts?: any) =>
        origEnsureActiveSocket(50, opts);

      const lanQueuedRes = await whatsappSendResultPost(
        new Request('http://192.168.1.10:8080/api/whatsapp/send-result', {
          method: 'POST',
          headers: {
            host: '192.168.1.10:8080',
            'content-type': 'application/json',
            'x-device-token': pairedDevice.token,
            ...lanPeerHeaders,
          },
          body: JSON.stringify({
            sampleId: sample.id,
            phone: '07701234567',
            autoSend: false,
            directSend: true,
            forceSend: true,
            imagesBase64: [jpegDataUri],
          }),
        })
      );
      assert.equal(
        lanQueuedRes.status,
        202,
        `Paired OPERATOR LAN manual send while Baileys is RECONNECTING must return HTTP 202 queued (got ${lanQueuedRes.status})`
      );
      const lanQueuedJson = await lanQueuedRes.json();
      assert.equal(lanQueuedJson.success, true);
      assert.equal(lanQueuedJson.delivered, false);
      assert.equal(lanQueuedJson.queued, true);
      assert.equal(lanQueuedJson.status, 'PENDING');
      assert.ok(typeof lanQueuedJson.jobId === 'string' && lanQueuedJson.jobId.length > 0, 'Queued response must include jobId');
      assert.ok(
        wakeReasons.includes('manual_send'),
        `Manual direct send while disconnected/reconnecting must invoke wakeIfNeeded('manual_send') (got: ${JSON.stringify(wakeReasons)})`
      );
      assert.ok(
        initForceFlags.includes(true),
        'wakeIfNeeded must break out of slow recovery cooldown via initSocket(true)'
      );
      const queuedDbJob = await prisma.outboxJob.findUnique({ where: { id: lanQueuedJson.jobId } });
      assert.ok(queuedDbJob, 'Queued OutboxJob must be persisted in SQLite');
      assert.equal(queuedDbJob?.status, 'PENDING', 'Persisted OutboxJob must be PENDING');

      await updateSettingsSql({ whatsappAutoSendEnabled: false } as any);
      stopOutboxWorker();
      resetEngineClean();
      pass('POST /api/whatsapp/send-result enforces all Option 1 LAN/Host/VIEWER/Auto-Send/Manual-Send/Outbox-Wake invariants (a-g)');
    }

    // =========================================================================
    // 8. Real ElectronPdfRenderer High-Memory Idle Timeout + Explicit Override
    // =========================================================================
    {
      const explicitRenderer = new ElectronPdfRenderer({ idleDestroyMs: 1234 });
      assert.equal(explicitRenderer.idleDestroyMs, 1234, 'Explicit idleDestroyMs override must be honored');

      const defaultRenderer = new ElectronPdfRenderer();
      const expectedDefaultIdleMs =
        os.totalmem() >= 6 * 1024 ** 3 ? 30 * 60 * 1000 : 5 * 60 * 1000;
      assert.equal(
        defaultRenderer.idleDestroyMs,
        expectedDefaultIdleMs,
        `Default idleDestroyMs must match host RAM policy (expected ${expectedDefaultIdleMs}, got ${defaultRenderer.idleDestroyMs})`
      );

      await explicitRenderer.destroy();
      await defaultRenderer.destroy();

      pass(`ElectronPdfRenderer idle timeout verified (explicit=1234ms, default=${expectedDefaultIdleMs}ms for ${(os.totalmem() / 1024 ** 3).toFixed(1)} GB RAM)`);
    }

    // =========================================================================
    // 9. Contract Verification of Race-Free UnifiedActionBar, Honest shareReportToWhatsApp,
    //    Live ReceptionSidebar, NetworkSyncProvider, WhatsAppSettingsView & main.js
    // =========================================================================
    {
      const unifiedActionBarSrc = fs.readFileSync(
        path.join(ROOT, 'apps', 'web', 'src', 'widgets', 'unified-workspace', 'ui', 'UnifiedActionBar.tsx'),
        'utf8'
      );
      const shareReportSrc = fs.readFileSync(
        path.join(ROOT, 'apps', 'web', 'src', 'lib', 'shareReportToWhatsApp.ts'),
        'utf8'
      );
      const sidebarSrc = fs.readFileSync(
        path.join(ROOT, 'apps', 'web', 'src', 'widgets', 'unified-workspace', 'ui', 'ReceptionSidebar.tsx'),
        'utf8'
      );
      const networkSyncSrc = fs.readFileSync(
        path.join(ROOT, 'apps', 'web', 'src', 'components', 'NetworkSyncProvider.tsx'),
        'utf8'
      );
      const waSettingsSrc = fs.readFileSync(
        path.join(ROOT, 'apps', 'web', 'src', 'components', 'whatsapp', 'WhatsAppSettingsView.tsx'),
        'utf8'
      );
      const mainJsSrc = fs.readFileSync(path.join(ROOT, 'apps', 'desktop', 'main.js'), 'utf8');

      // 9A: UnifiedActionBar.tsx handleWhatsApp race-free guards
      const waFnStart = unifiedActionBarSrc.indexOf('const handleWhatsApp = useCallback');
      const waFnEnd = unifiedActionBarSrc.indexOf('// New Patient (F1)', waFnStart);
      assert.ok(waFnStart > 0 && waFnEnd > waFnStart, 'handleWhatsApp must exist in UnifiedActionBar.tsx');
      const handleWhatsAppSlice = unifiedActionBarSrc.slice(waFnStart, waFnEnd);

      assert.ok(
        handleWhatsAppSlice.includes('if (isSendingWhatsAppRef.current) return;'),
        'handleWhatsApp must guard against concurrent re-entry with isSendingWhatsAppRef.current'
      );
      assert.ok(
        handleWhatsAppSlice.includes('isSendingWhatsAppRef.current = true;') &&
          handleWhatsAppSlice.includes('isSendingWhatsAppRef.current = false;'),
        'handleWhatsApp must toggle and reset isSendingWhatsAppRef.current cleanly'
      );
      assert.ok(
        handleWhatsAppSlice.includes('clearTimeout(autoSaveTimerRef.current)'),
        'handleWhatsApp must clear pending autoSaveTimerRef.current before saving'
      );
      assert.ok(
        handleWhatsAppSlice.includes('await inFlightSaveRef.current'),
        'handleWhatsApp must await inFlightSaveRef.current to prevent duplicate sample race'
      );
      assert.ok(
        handleWhatsAppSlice.includes('latestRef.current.savedSample'),
        'handleWhatsApp must read latestRef.current.savedSample after awaiting in-flight save'
      );
      assert.ok(
        handleWhatsAppSlice.includes("shareResult.deliveryState === 'queued'") &&
          handleWhatsAppSlice.includes("shareResult.deliveryState === 'opened_manual'") &&
          handleWhatsAppSlice.includes('toast.warning('),
        'handleWhatsApp must call toast.warning on queued / opened_manual delivery states'
      );

      // 9B: shareReportToWhatsApp.ts honest delivery states & skipStatusPrecheck
      assert.ok(
        shareReportSrc.includes('skipStatusPrecheck: true'),
        'shareReportToWhatsApp must pass skipStatusPrecheck: true to avoid duplicate status roundtrip'
      );
      assert.ok(
        shareReportSrc.includes("deliveryState?: 'delivered' | 'queued' | 'opened_manual' | 'failed'"),
        'ShareReportResult must declare deliveryState union'
      );
      for (const stateVal of ["'delivered'", "'queued'", "'opened_manual'", "'failed'"]) {
        assert.ok(
          shareReportSrc.includes(`deliveryState: ${stateVal}`),
          `shareReportToWhatsApp must return deliveryState: ${stateVal}`
        );
      }
      const openedIdx = shareReportSrc.indexOf('if (res?.opened)');
      assert.ok(openedIdx > 0, 'shareReportToWhatsApp must explicitly handle res?.opened');
      const openedBlock = shareReportSrc.slice(openedIdx, openedIdx + 420);
      assert.ok(
        openedBlock.includes("deliveryState: 'opened_manual'"),
        'Unverified res?.opened branch must return deliveryState: opened_manual'
      );
      assert.ok(
        !openedBlock.includes('notifySampleDeliveredBestEffort'),
        'Unverified res?.opened branch must NOT mark sample DELIVERED'
      );

      // 9C: main.js handlePowerOrUnlockRecovery -> /api/whatsapp/wake with x-labryo-bridge-secret
      const recoveryFnStart = mainJsSrc.indexOf('async function handlePowerOrUnlockRecovery');
      const recoveryFnEnd = mainJsSrc.indexOf('window.dispatchEvent(new CustomEvent(\'labryo:power-resume\'))', recoveryFnStart);
      assert.ok(recoveryFnStart > 0 && recoveryFnEnd > recoveryFnStart, 'handlePowerOrUnlockRecovery must exist in main.js');
      const recoverySlice = mainJsSrc.slice(recoveryFnStart, recoveryFnEnd + 100);
      assert.ok(
        recoverySlice.includes("path: '/api/whatsapp/wake'") && recoverySlice.includes("method: 'POST'"),
        'handlePowerOrUnlockRecovery must POST to /api/whatsapp/wake'
      );
      assert.ok(
        recoverySlice.includes('x-labryo-bridge-secret'),
        'handlePowerOrUnlockRecovery must attach x-labryo-bridge-secret header'
      );

      // 9D: NetworkSyncProvider.tsx dispatches SSE whatsapp_status/whatsapp_outbox & wakes on resume/online
      assert.ok(
        networkSyncSrc.includes("new CustomEvent('labryo:whatsapp-status'") &&
          networkSyncSrc.includes("new CustomEvent('labryo:whatsapp-outbox'"),
        'NetworkSyncProvider must bridge SSE whatsapp_status and whatsapp_outbox to window CustomEvents'
      );
      assert.ok(
        networkSyncSrc.includes("fetch('/api/whatsapp/wake'"),
        'NetworkSyncProvider must trigger debounced POST /api/whatsapp/wake on online/power-resume'
      );

      // 9E: ReceptionSidebar.tsx & WhatsAppSettingsView.tsx handle RECONNECTING & labryo:whatsapp-status
      assert.ok(
        sidebarSrc.includes("'RECONNECTING'") && sidebarSrc.includes("addEventListener('labryo:whatsapp-status'"),
        'ReceptionSidebar must handle RECONNECTING state and subscribe to labryo:whatsapp-status'
      );
      assert.ok(
        waSettingsSrc.includes("'RECONNECTING'") &&
          waSettingsSrc.includes("addEventListener('labryo:whatsapp-status'"),
        'WhatsAppSettingsView must handle RECONNECTING state and subscribe to labryo:whatsapp-status'
      );

      // 9F: WhatsAppFormsModal.tsx Option 1 contract
      const waFormsModalSrc = fs.readFileSync(
        path.join(ROOT, 'apps', 'web', 'src', 'components', 'WhatsAppFormsModal.tsx'),
        'utf8'
      );
      assert.ok(
        waFormsModalSrc.includes('autoSend: false') &&
          waFormsModalSrc.includes('directSend: true') &&
          waFormsModalSrc.includes('forceSend: true'),
        'WhatsAppFormsModal handleDispatchViaServer must dispatch with autoSend: false, directSend: true, forceSend: true'
      );
      assert.ok(
        waFormsModalSrc.includes('res?.queued') && waFormsModalSrc.includes('isLoopbackHostBrowser()'),
        'WhatsAppFormsModal must handle queued Outbox state and guard non-loopback LAN devices from local whatsapp:// fallback'
      );

      pass('Contract checks verified for UnifiedActionBar, shareReportToWhatsApp, WhatsAppFormsModal, ReceptionSidebar, NetworkSyncProvider, WhatsAppSettingsView & main.js');
    }

    // =========================================================================
    // 10. Real Unit Tests for shareReportToWhatsApp.ts (LAN Browser, LAN Thin Client,
    //     Auth Headers, Saved-Session Error No-Fallback, 403 VIEWER, Unlinked LAN & Loopback Fallback)
    // =========================================================================
    {
      const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
      const origLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
      const origFetchDesc = Object.getOwnPropertyDescriptor(globalThis, 'fetch');

      type RecordedFetch = {
        url: string;
        method: string;
        credentials?: RequestCredentials;
        headers: Record<string, string>;
        body: any;
      };

      const normalizeHeaders = (hdrs: HeadersInit | undefined): Record<string, string> => {
        const out: Record<string, string> = {};
        if (!hdrs) return out;
        if (hdrs instanceof Headers) {
          hdrs.forEach((v, k) => {
            out[k.toLowerCase()] = v;
          });
        } else if (Array.isArray(hdrs)) {
          for (const [k, v] of hdrs) out[String(k).toLowerCase()] = String(v);
        } else {
          for (const [k, v] of Object.entries(hdrs)) {
            if (v !== undefined) out[k.toLowerCase()] = String(v);
          }
        }
        return out;
      };

      const makeJsonResponse = (status: number, data: any): Response =>
        new Response(JSON.stringify(data), {
          status,
          headers: { 'content-type': 'application/json' },
        });

      const setupBrowserMock = (opts: {
        hostname: string;
        deviceToken?: string;
        workstationId?: string;
        electronDesktop?: {
          generateReportImage?: (args: any) => Promise<any>;
          shareToWhatsApp?: (args: any) => Promise<any>;
        };
        fetchHandler: (url: string, init: RequestInit | undefined, rec: RecordedFetch) => Promise<Response>;
      }) => {
        const fetchCalls: RecordedFetch[] = [];
        const navCalls: string[] = [];
        const winOpenCalls: string[] = [];
        let currentHref = `http://${opts.hostname}:8080/`;

        const store = new Map<string, string>();
        if (opts.deviceToken) store.set('labryo_device_token', opts.deviceToken);
        if (opts.workstationId) store.set('labryo_workstation_id', opts.workstationId);

        const mockLocalStorage = {
          getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
          setItem: (k: string, v: string) => store.set(k, String(v)),
          removeItem: (k: string) => store.delete(k),
        };

        const mockWindow: any = {
          location: {
            hostname: opts.hostname,
            get href() {
              return currentHref;
            },
            set href(val: string) {
              currentHref = String(val);
              navCalls.push(currentHref);
            },
          },
          open: (url: string) => {
            winOpenCalls.push(String(url));
            return null;
          },
          localStorage: mockLocalStorage,
          ...(opts.electronDesktop ? { electronDesktop: opts.electronDesktop } : {}),
        };

        Object.defineProperty(globalThis, 'window', {
          value: mockWindow,
          configurable: true,
          writable: true,
        });
        Object.defineProperty(globalThis, 'localStorage', {
          value: mockLocalStorage,
          configurable: true,
          writable: true,
        });
        Object.defineProperty(globalThis, 'fetch', {
          value: async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
            let parsedBody: any = undefined;
            if (typeof init?.body === 'string') {
              try {
                parsedBody = JSON.parse(init.body);
              } catch {
                parsedBody = init.body;
              }
            }
            const rec: RecordedFetch = {
              url,
              method: String(init?.method || 'GET').toUpperCase(),
              credentials: init?.credentials,
              headers: normalizeHeaders(init?.headers),
              body: parsedBody,
            };
            fetchCalls.push(rec);
            return opts.fetchHandler(url, init, rec);
          },
          configurable: true,
          writable: true,
        });

        return { fetchCalls, navCalls, winOpenCalls };
      };

      try {
        // 10A: LAN browser (192.168.1.10) with linked QR session -> sends x-device-token + credentials:'same-origin',
        //      POST /api/whatsapp/send-result with directSend:true, forceSend:true, autoSend:false,
        //      NEVER calls /api/whatsapp/share-desktop or whatsapp://
        {
          const { fetchCalls, navCalls, winOpenCalls } = setupBrowserMock({
            hostname: '192.168.1.10',
            deviceToken: 'lan-device-tok-10a',
            workstationId: 'ws-lan-browser-01',
            fetchHandler: async (url) => {
              if (url === '/api/whatsapp/status') {
                return makeJsonResponse(200, { connected: true, hasSavedSession: true, conflictBlocked: false });
              }
              if (url === '/api/whatsapp/send-result') {
                return makeJsonResponse(200, {
                  success: true,
                  delivered: true,
                  message: 'تم الإرسال عبر الخادم الرئيسي بنجاح ✓',
                });
              }
              throw new Error(`Unexpected fetch URL in 10A: ${url}`);
            },
          });

          assert.equal(isLoopbackHostBrowser(), false, '192.168.1.10 must NOT be classified as loopback');
          assert.deepEqual(buildWhatsAppAuthHeaders({ 'X-Test': '1' }), {
            'x-device-token': 'lan-device-tok-10a',
            'x-workstation-id': 'ws-lan-browser-01',
            'X-Test': '1',
          });

          const res = await shareReportToWhatsApp({
            sampleId: 'smp-lan-browser',
            phone: '07701234567',
            caption: 'نتيجة الفحص',
          });

          assert.equal(res.ok, true);
          assert.equal(res.mode, 'whatsapp_web');
          assert.equal(res.deliveryState, 'delivered');

          const statusCall = fetchCalls.find((c) => c.url === '/api/whatsapp/status');
          const sendCall = fetchCalls.find((c) => c.url === '/api/whatsapp/send-result');
          assert.ok(statusCall, 'Must fetch /api/whatsapp/status');
          assert.equal(statusCall.credentials, 'same-origin');
          assert.equal(statusCall.headers['x-device-token'], 'lan-device-tok-10a');
          assert.equal(statusCall.headers['x-workstation-id'], 'ws-lan-browser-01');

          assert.ok(sendCall, 'Must POST /api/whatsapp/send-result');
          assert.equal(sendCall.method, 'POST');
          assert.equal(sendCall.credentials, 'same-origin');
          assert.equal(sendCall.headers['x-device-token'], 'lan-device-tok-10a');
          assert.equal(sendCall.body?.autoSend, false);
          assert.equal(sendCall.body?.directSend, true);
          assert.equal(sendCall.body?.forceSend, true);
          assert.equal(sendCall.body?.sampleId, 'smp-lan-browser');
          assert.equal(sendCall.body?.phone, '9647701234567');

          assert.equal(
            fetchCalls.some((c) => c.url.includes('/api/whatsapp/share-desktop')),
            false,
            'LAN browser must NEVER call /api/whatsapp/share-desktop'
          );
          assert.equal(navCalls.length, 0, 'LAN browser with linked QR must NEVER navigate to whatsapp://');
          assert.equal(winOpenCalls.length, 0, 'LAN browser with linked QR must NEVER call window.open(whatsapp://)');

          // Verify automatic-on-save payload contract (forceSend: false) sends autoSend:true, directSend:false, forceSend:false
          const autoRes = await autoSendReportViaWhatsAppWeb({
            sampleId: 'smp-lan-auto',
            phone: '07701234567',
            forceSend: false,
          });
          assert.equal(autoRes.ok, true);
          const autoSendCall = fetchCalls.filter((c) => c.url === '/api/whatsapp/send-result').pop();
          assert.equal(autoSendCall?.body?.autoSend, true);
          assert.equal(autoSendCall?.body?.directSend, false);
          assert.equal(autoSendCall?.body?.forceSend, false);
        }

        // 10B: LAN Thin Client (192.168.1.10 WITH window.electronDesktop) + linked QR session
        //      -> skips bridge.generateReportImage & bridge.shareToWhatsApp, dispatches via central server
        {
          let genImageCalls = 0;
          let shareDesktopBridgeCalls = 0;
          const { fetchCalls, navCalls, winOpenCalls } = setupBrowserMock({
            hostname: '192.168.1.10',
            deviceToken: 'thin-client-tok-10b',
            electronDesktop: {
              generateReportImage: async () => {
                genImageCalls += 1;
                return { success: true, dataUrls: ['data:image/jpeg;base64,AAAA'] };
              },
              shareToWhatsApp: async () => {
                shareDesktopBridgeCalls += 1;
                return { success: true };
              },
            },
            fetchHandler: async (url) => {
              if (url === '/api/whatsapp/status') {
                return makeJsonResponse(200, { connected: true, hasSavedSession: true, conflictBlocked: false });
              }
              if (url === '/api/whatsapp/send-result') {
                return makeJsonResponse(200, { success: true, delivered: true, message: 'تم الإرسال بنجاح ✓' });
              }
              throw new Error(`Unexpected fetch URL in 10B: ${url}`);
            },
          });

          const res = await shareReportToWhatsApp({
            sampleId: 'smp-thin-client',
            phone: '07701234567',
          });

          assert.equal(res.ok, true);
          assert.equal(res.mode, 'whatsapp_web');
          assert.equal(res.deliveryState, 'delivered');
          assert.equal(genImageCalls, 0, 'LAN Thin Client must skip bridge.generateReportImage and let central server render');
          assert.equal(shareDesktopBridgeCalls, 0, 'LAN Thin Client must skip bridge.shareToWhatsApp when QR is linked');
          const sendCall = fetchCalls.find((c) => c.url === '/api/whatsapp/send-result');
          assert.ok(sendCall, 'LAN Thin Client must dispatch via central POST /api/whatsapp/send-result');
          assert.equal(sendCall.headers['x-device-token'], 'thin-client-tok-10b');
          assert.equal('imagesBase64' in (sendCall.body || {}), false, 'LAN Thin Client must not upload local captured imagesBase64');
          assert.equal(navCalls.length, 0);
          assert.equal(winOpenCalls.length, 0);
        }

        // 10C: LAN device when QR session is linked (hasSavedSession: true, connected: false) and server returns error
        //      -> surfaces error directly WITHOUT falling back to bridge.shareToWhatsApp, share-desktop, or whatsapp://
        {
          let shareDesktopBridgeCalls = 0;
          const { fetchCalls, navCalls, winOpenCalls } = setupBrowserMock({
            hostname: '192.168.1.10',
            deviceToken: 'lan-tok-10c',
            electronDesktop: {
              generateReportImage: async () => ({ success: true, dataUrls: ['data:image/jpeg;base64,AAAA'] }),
              shareToWhatsApp: async () => {
                shareDesktopBridgeCalls += 1;
                return { success: true };
              },
            },
            fetchHandler: async (url) => {
              if (url === '/api/whatsapp/status') {
                return makeJsonResponse(200, { connected: false, hasSavedSession: true, conflictBlocked: false });
              }
              if (url === '/api/whatsapp/send-result') {
                return makeJsonResponse(500, {
                  success: false,
                  delivered: false,
                  message: 'تعذر الإرسال حالياً من خادم المختبر — يرجى المحاولة لاحقاً.',
                });
              }
              throw new Error(`Unexpected fetch URL in 10C: ${url}`);
            },
          });

          const res = await shareReportToWhatsApp({
            sampleId: 'smp-lan-err',
            phone: '07701234567',
          });

          assert.equal(res.ok, false);
          assert.equal(res.mode, 'whatsapp_web');
          assert.equal(res.deliveryState, 'failed');
          assert.ok(res.message.includes('تعذر الإرسال حالياً من خادم المختبر'), `Must surface server error verbatim, got: ${res.message}`);
          assert.equal(shareDesktopBridgeCalls, 0, 'Must NOT fall back to bridge.shareToWhatsApp when QR session is linked');
          assert.equal(fetchCalls.some((c) => c.url.includes('/api/whatsapp/share-desktop')), false);
          assert.equal(navCalls.length, 0, 'Must NOT fall back to whatsapp:// when QR session is linked');
          assert.equal(winOpenCalls.length, 0);
        }

        // 10D: LAN device when /api/whatsapp/status returns 403 (e.g., VIEWER)
        //      -> returns clear Arabic error WITHOUT calling send-result or opening whatsapp://
        {
          let shareDesktopBridgeCalls = 0;
          const { fetchCalls, navCalls, winOpenCalls } = setupBrowserMock({
            hostname: '192.168.1.10',
            deviceToken: 'viewer-tok-10d',
            electronDesktop: {
              shareToWhatsApp: async () => {
                shareDesktopBridgeCalls += 1;
                return { success: true };
              },
            },
            fetchHandler: async (url) => {
              if (url === '/api/whatsapp/status') {
                return makeJsonResponse(403, { error: 'FORBIDDEN_DEVICE_ROLE' });
              }
              throw new Error(`Unexpected fetch URL in 10D: ${url}`);
            },
          });

          const res = await shareReportToWhatsApp({
            sampleId: 'smp-lan-viewer',
            phone: '07701234567',
          });

          assert.equal(res.ok, false);
          assert.equal(res.mode, 'whatsapp_web');
          assert.equal(res.deliveryState, 'failed');
          assert.ok(res.message.includes('صلاحية'), `403 status must return clear Arabic permission error, got: ${res.message}`);
          assert.equal(fetchCalls.length, 1, 'Must stop immediately after 403 from /api/whatsapp/status');
          assert.equal(shareDesktopBridgeCalls, 0);
          assert.equal(navCalls.length, 0, '403 VIEWER must NEVER open whatsapp://');
          assert.equal(winOpenCalls.length, 0);
        }

        // 10E: LAN device when QR is unlinked (!connected && !hasSavedSession)
        //      -> returns clear Arabic message to link QR on main PC WITHOUT calling share-desktop, bridge, or whatsapp://
        {
          let shareDesktopBridgeCalls = 0;
          const { fetchCalls, navCalls, winOpenCalls } = setupBrowserMock({
            hostname: '192.168.1.10',
            deviceToken: 'lan-tok-10e',
            electronDesktop: {
              shareToWhatsApp: async () => {
                shareDesktopBridgeCalls += 1;
                return { success: true };
              },
            },
            fetchHandler: async (url) => {
              if (url === '/api/whatsapp/status') {
                return makeJsonResponse(200, { connected: false, hasSavedSession: false, conflictBlocked: false });
              }
              throw new Error(`Unexpected fetch URL in 10E: ${url}`);
            },
          });

          const res = await shareReportToWhatsApp({
            sampleId: 'smp-lan-unlinked',
            phone: '07701234567',
          });

          assert.equal(res.ok, false);
          assert.equal(res.mode, 'whatsapp_web');
          assert.equal(res.deliveryState, 'failed');
          assert.ok(
            res.message.includes('QR') && res.message.includes('الحاسبة الرئيسية'),
            `Unlinked LAN device must get clear Arabic QR-link guidance, got: ${res.message}`
          );
          assert.equal(fetchCalls.some((c) => c.url.includes('/api/whatsapp/share-desktop')), false);
          assert.equal(shareDesktopBridgeCalls, 0);
          assert.equal(navCalls.length, 0, 'Unlinked LAN device must NEVER open whatsapp://');
          assert.equal(winOpenCalls.length, 0);
        }

        // 10F: Host loopback (127.0.0.1) when QR is unlinked -> preserves existing desktop fallback (bridge.shareToWhatsApp)
        {
          let genImageCalls = 0;
          let shareDesktopBridgeCalls = 0;
          const { fetchCalls, navCalls, winOpenCalls } = setupBrowserMock({
            hostname: '127.0.0.1',
            electronDesktop: {
              generateReportImage: async () => {
                genImageCalls += 1;
                return { success: true, dataUrls: ['data:image/jpeg;base64,HOSTIMG1'] };
              },
              shareToWhatsApp: async (payload: any) => {
                shareDesktopBridgeCalls += 1;
                assert.equal(payload.phone, '9647701234567');
                assert.deepEqual(payload.imagesBase64, ['data:image/jpeg;base64,HOSTIMG1']);
                return { success: true };
              },
            },
            fetchHandler: async (url) => {
              if (url === '/api/whatsapp/status') {
                return makeJsonResponse(200, { connected: false, hasSavedSession: false, conflictBlocked: false });
              }
              if (url.includes('/mark-delivered')) {
                return makeJsonResponse(200, { ok: true });
              }
              throw new Error(`Unexpected fetch URL in 10F: ${url}`);
            },
          });

          assert.equal(isLoopbackHostBrowser(), true, '127.0.0.1 must be classified as loopback');

          const res = await shareReportToWhatsApp({
            sampleId: 'smp-host-fallback',
            phone: '07701234567',
            caption: 'نتيجة',
          });

          assert.equal(res.ok, true);
          assert.equal(res.mode, 'desktop');
          assert.equal(res.deliveryState, 'delivered');
          assert.equal(genImageCalls, 1, 'Host loopback desktop fallback must call bridge.generateReportImage');
          assert.equal(shareDesktopBridgeCalls, 1, 'Host loopback desktop fallback must call bridge.shareToWhatsApp');
          assert.equal(navCalls.length, 0);
          assert.equal(winOpenCalls.length, 0);
          const deliveredCall = fetchCalls.find((c) => c.url.includes('/mark-delivered'));
          assert.ok(deliveredCall, 'Host loopback desktop share must notify mark-delivered');
          assert.equal(deliveredCall.credentials, 'same-origin');
        }
      } finally {
        if (origWindowDesc) Object.defineProperty(globalThis, 'window', origWindowDesc);
        else delete (globalThis as any).window;
        if (origLocalStorageDesc) Object.defineProperty(globalThis, 'localStorage', origLocalStorageDesc);
        else delete (globalThis as any).localStorage;
        if (origFetchDesc) Object.defineProperty(globalThis, 'fetch', origFetchDesc);
        else delete (globalThis as any).fetch;
      }

      pass('shareReportToWhatsApp unit suite verified (auth headers, LAN browser, LAN Thin Client, linked error no-fallback, 403 VIEWER, unlinked LAN, host loopback fallback)');
    }

    assert.equal(passed, TOTAL_SCENARIOS, `Expected all ${TOTAL_SCENARIOS} scenarios to pass, got ${passed}`);
    suiteCompleted = true;
    process.removeListener('beforeExit', prematureExitGuard);
    console.log(`\n✅ whatsappIdleAndReliability.test.ts: All ${passed}/${TOTAL_SCENARIOS} checks passed!`);
  } finally {
    process.removeListener('beforeExit', prematureExitGuard);
    if (unregisterSse) {
      try {
        unregisterSse();
      } catch {}
    }
    stopOutboxWorker();
    resetOutboxWorkerDefaults();
    resetEngineClean();
    await shutdownDbCleanly().catch(() => {});

    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }

    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('\n❌ whatsappIdleAndReliability.test.ts failed:', err);
  process.exit(1);
});
