/**
 * TCP Device Server & Client Manager for Medical Analyzers (ASTM E1381/E1394 & HL7 MLLP)
 * --------------------------------------------------------------------------------------
 * Handles automated interfacing with lab devices over TCP:
 * 1. TCP Server Mode (Default Port: 5000): Listens for inbound connections from analyzers.
 * 2. TCP Client Mode (Outbound -> Analyzer IP:5100): Connects as a TCP Client to analyzers
 *    operating as TCP Servers (e.g. Mindray BC-30 / BC-30s / BC-20s on fixed port 5100).
 *
 * Implements strict ASTM E1381 low-level framing & checksum validation and HL7 v2.3.1 MLLP:
 * - Handshake: ENQ (0x05) -> ACK (0x06)
 * - Frames: <STX>[frame_bytes]<ETX|ETB>[checksum_hex]<CR><LF>
 * - Checksum: sum([frame_bytes]) % 256 compared with received checksum.
 *   - Match   -> ACK (0x06)
 *   - Mismatch -> NAK (0x15), marks session invalid, REJECTS database save!
 * - Termination: EOT (0x04) -> If clean, parses ASTM 1394 & saves results in DB.
 * - HL7 MLLP: <VT> (0x0B) ... <FS> (0x1C) [<CR> (0x0D)] -> Immediate ACK^R01 + DB ingest.
 */

import crypto from 'crypto';
import net from 'net';
import { prisma } from '../prisma';
import { processDeviceIngest } from './deviceEngine';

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

const DEDUP_WINDOW_MS = 15 * 60 * 1000;
const TIMESTAMP_TOKEN_RE = /^\d{8,14}(?:[+-]\d{4})?$/;

interface PendingInboxState {
  inboxLogId: string;
  deviceId: string;
  deviceApiKey: string;
  dedupHash: string;
  duplicate: boolean;
  fullMessage: string;
}

interface ClientSession {
  buffer: Buffer;
  frames: string[];
  hasChecksumError: boolean;
  errorReason?: string;
  clientInfo: string;
  deviceId?: string;
  deviceApiKey?: string;
  inboxWriteFailed?: boolean;
  pendingInbox?: PendingInboxState;
  processingPromise: Promise<void>;
}

let tcpServerInstance: net.Server | null = null;
const activeSockets = new Set<net.Socket>();
const outboundClients = new Map<string, { socket: net.Socket; host: string; port: number }>();
let clientSyncInterval: NodeJS.Timeout | null = null;

async function withSqliteBusyRetry<T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err: any) {
      const msg = String(err?.message || '');
      const isBusy =
        msg.includes('SQLITE_BUSY') ||
        msg.includes('database is locked') ||
        err?.code === 'P1008';
      if (!isBusy || attempt >= maxRetries) {
        throw err;
      }
      const delayMs = 20 * Math.pow(2, attempt);
      attempt += 1;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

/**
 * Strips volatile timestamps (HL7 MSH-7/OBR-7/OBX-14, ASTM H/R timestamps) and ASTM frame sequence/checksums
 * so duplicate analyzer retransmissions across minute boundaries normalize identically.
 */
export function normalizeAnalyzerPayload(raw: string): string {
  const cleaned = raw
    .replace(/\r?[\x03\x17][0-9A-Fa-f]{2}\r?\n?/g, '\n')
    .replace(/[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const outLines: string[] = [];
  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;

    const astmMatch = line.match(/^(\d*)([HPORCLMQ])\|(.*)$/i);
    if (astmMatch) {
      const rec = astmMatch[2].toUpperCase();
      const parts = [rec, ...astmMatch[3].split('|')];
      if (rec === 'H') {
        if (parts.length > 13) parts[13] = '';
        for (let i = 10; i < parts.length; i++) {
          if (TIMESTAMP_TOKEN_RE.test(parts[i].trim())) parts[i] = '';
        }
      } else if (rec === 'R') {
        if (parts.length > 11) parts[11] = '';
        if (parts.length > 12) parts[12] = '';
        for (let i = 11; i < parts.length; i++) {
          if (TIMESTAMP_TOKEN_RE.test(parts[i].trim())) parts[i] = '';
        }
      }
      outLines.push(parts.join('|'));
      continue;
    }

    const upperPrefix = line.slice(0, 4).toUpperCase();
    if (upperPrefix === 'MSH|' || upperPrefix === 'OBR|' || upperPrefix === 'OBX|') {
      const parts = line.split('|');
      if (upperPrefix === 'MSH|' && parts.length > 6) parts[6] = '';
      if (upperPrefix === 'OBR|' && parts.length > 7) parts[7] = '';
      if (upperPrefix === 'OBX|' && parts.length > 14) parts[14] = '';
      outLines.push(parts.join('|'));
      continue;
    }

    outLines.push(line);
  }

  return outLines.join('\n');
}

export function computeDeterministicDedupHash(deviceId: string, rawPayload: string): string {
  const normalized = normalizeAnalyzerPayload(rawPayload);
  return crypto
    .createHash('sha256')
    .update(`${deviceId}:${normalized}`)
    .digest('hex');
}

function extractSampleHint(rawPayload: string, logMessage?: string | null): number | null {
  if (logMessage) {
    const m = logMessage.match(/#(\d+)/);
    if (m) return Number(m[1]);
  }
  const normalized = normalizeAnalyzerPayload(rawPayload);
  for (const line of normalized.split('\n')) {
    if (line.startsWith('O|')) {
      const parts = line.split('|');
      const m = (parts[2] || parts[3] || '').match(/\d+/);
      if (m) return Number(m[0]);
    }
    if (line.startsWith('OBR|')) {
      const parts = line.split('|');
      const m = (parts[2] || parts[3] || '').match(/\d+/);
      if (m) return Number(m[0]);
    }
    if (line.startsWith('PID|')) {
      const parts = line.split('|');
      const m = (parts[3] || '').match(/\d+/);
      if (m) return Number(m[0]);
    }
  }
  return null;
}

/**
 * Calculates ASTM E1381 2-digit Hex Checksum
 * Sum of byte values from immediately after STX up to and including ETX/ETB modulo 256.
 */
export function calculateAstmChecksum(data: Buffer | Uint8Array): string {
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    sum = (sum + data[i]) & 0xff;
  }
  return sum.toString(16).toUpperCase().padStart(2, '0');
}

/**
 * Builds a Mindray & HL7 v2.3.1 compliant MLLP ACK^R01 / AE NACK message.
 */
export function buildHl7Ack(hl7Message: string, ackCode: 'AA' | 'AE' | 'AR' = 'AA'): string {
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
 * Finds active ASTM/TCP device in DB or creates a default one.
 */
export async function getOrRegisterAstmDevice() {
  let device = await prisma.labDevice.findFirst({
    where: {
      isActive: true,
      OR: [
        { connectionType: 'TCP_IP' },
        { connectionType: 'TCP_CLIENT' },
        { protocol: 'ASTM_1394' },
        { protocol: 'HL7_V2' },
      ],
    },
    include: {
      mappings: {
        include: { testCatalog: true },
      },
    },
  });

  if (!device) {
    device = await prisma.labDevice.findFirst({
      include: {
        mappings: {
          include: { testCatalog: true },
        },
      },
    });
  }

  if (!device) {
    device = await prisma.labDevice.create({
      data: {
        name: 'جهاز تحليل الدم الآلي (Mindray BC-30s)',
        brand: 'Mindray',
        model: 'BC-30s / BC-5000',
        category: 'CBC',
        connectionType: 'TCP_CLIENT',
        protocol: 'HL7_V2',
        ipAddress: '192.168.1.101',
        port: 5100,
        autoMatchSample: true,
        status: 'ONLINE',
      },
      include: {
        mappings: {
          include: { testCatalog: true },
        },
      },
    });
  }

  return device;
}

/**
 * Periodically checks DB for TCP_CLIENT analyzers (e.g. Mindray BC-30s on 192.168.1.101:5100)
 * and maintains persistent outbound TCP connections.
 */
async function syncOutboundTcpClients() {
  try {
    if (process.env.LAB_LAN_CLIENT_MODE === '1') {
      for (const conn of outboundClients.values()) {
        try { conn.socket.destroy(); } catch {}
      }
      outboundClients.clear();
      return;
    }

    const devices = await prisma.labDevice.findMany({
      where: { isActive: true },
    });

    const desired = new Map<string, { id: string; name: string; host: string; port: number; apiKey: string }>();
    const seenEndpoints = new Set<string>();
    for (const dev of devices) {
      if (!dev || !dev.isActive || dev.status === 'DISABLED') continue;
      const ip = (dev.ipAddress || '').trim();
      const port = Number(dev.port) || 5100;
      const isClient =
        dev.connectionType === 'TCP_CLIENT' ||
        (ip && (port === 5100 || (dev.model && dev.model.toUpperCase().includes('BC-30'))));

      if (isClient && ip && ip !== '0.0.0.0') {
        const endpointKey = `${ip.toLowerCase()}:${port}`;
        if (seenEndpoints.has(endpointKey)) continue;
        seenEndpoints.add(endpointKey);

        desired.set(dev.id, {
          id: dev.id,
          name: dev.name,
          host: ip,
          port,
          apiKey: dev.apiKey,
        });
      }
    }

    for (const [devId, existing] of outboundClients.entries()) {
      const target = desired.get(devId);
      if (!target || target.host !== existing.host || target.port !== existing.port) {
        try { existing.socket.destroy(); } catch {}
        outboundClients.delete(devId);
      }
    }

    for (const [devId, target] of desired.entries()) {
      if (!outboundClients.has(devId)) {
        const socket = new net.Socket();
        outboundClients.set(devId, { socket, host: target.host, port: target.port });

        const session: ClientSession = {
          buffer: Buffer.alloc(0),
          frames: [],
          hasChecksumError: false,
          clientInfo: `${target.host}:${target.port} (${target.name})`,
          deviceId: target.id,
          deviceApiKey: target.apiKey,
          processingPromise: Promise.resolve(),
        };

        socket.connect(target.port, target.host, () => {
          socket.setKeepAlive(true, 15000);
          socket.setNoDelay(true);
          console.log(`✅ [HL7 TCP Client] Connected to analyzer ${target.name} at ${target.host}:${target.port}`);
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
              await processSessionBuffer(socket, session);
            })
            .catch((err: any) => {
              console.error(`❌ [HL7 TCP Client] Error processing chunk from ${session.clientInfo}:`, err?.message);
            });
        });

        socket.on('close', () => {
          const cur = outboundClients.get(devId);
          if (cur && cur.socket === socket) outboundClients.delete(devId);
        });

        socket.on('error', () => {
          const cur = outboundClients.get(devId);
          if (cur && cur.socket === socket) outboundClients.delete(devId);
          try { socket.destroy(); } catch {}
        });
      }
    }
  } catch {}
}

/**
 * Start TCP Device Server on specified port (default: 5000 or process.env.DEVICE_TCP_PORT)
 */
export function startTcpDeviceServer(port?: number): Promise<net.Server> {
  return new Promise((resolve, reject) => {
    if (tcpServerInstance) {
      return resolve(tcpServerInstance);
    }

    const TCP_PORT = port || Number(process.env.DEVICE_TCP_PORT) || 5000;

    if (!clientSyncInterval) {
      setTimeout(() => { syncOutboundTcpClients(); }, 2000);
      clientSyncInterval = setInterval(() => { syncOutboundTcpClients(); }, 5000);
    }

    const server = net.createServer((socket) => {
      const clientInfo = `${socket.remoteAddress}:${socket.remotePort}`;
      console.log(`🔌 [ASTM TCP] Medical device connected from ${clientInfo}`);
      activeSockets.add(socket);

      socket.setKeepAlive(true, 15000);
      socket.setNoDelay(true);

      const session: ClientSession = {
        buffer: Buffer.alloc(0),
        frames: [],
        hasChecksumError: false,
        clientInfo,
        processingPromise: Promise.resolve(),
      };

      socket.on('data', (chunk) => {
        session.processingPromise = session.processingPromise
          .then(async () => {
            if (session.buffer.length + chunk.length > 1024 * 1024) {
              console.warn(`⚠️ [ASTM TCP] Runaway buffer detected (>1MB) from ${clientInfo}. Flushing.`);
              session.buffer = Buffer.alloc(0);
              session.frames = [];
              return;
            }
            session.buffer = Buffer.concat([session.buffer, chunk]);
            await processSessionBuffer(socket, session);
          })
          .catch((err: any) => {
            console.error(`❌ [ASTM TCP] Error processing chunk from ${clientInfo}:`, err?.message);
          });
      });

      socket.on('close', () => {
        console.log(`🔌 [ASTM TCP] Device disconnected: ${clientInfo}`);
        activeSockets.delete(socket);
      });

      socket.on('error', (err) => {
        console.error(`⚠️ [ASTM TCP] Socket error on ${clientInfo}:`, err.message);
        activeSockets.delete(socket);
        socket.destroy();
      });
    });

    server.on('error', (err) => {
      console.error('❌ [ASTM TCP] Server error:', err);
      reject(err);
    });

    server.listen(TCP_PORT, '0.0.0.0', () => {
      console.log(`📡 [ASTM TCP] Medical Analyzer Listener active on 0.0.0.0:${TCP_PORT}`);
      tcpServerInstance = server;
      resolve(server);
    });
  });
}

async function resolveSessionDevice(
  session: ClientSession,
  protocol: 'ASTM_1394' | 'HL7_V2',
  rawPayload: string
) {
  if (session.deviceId) {
    const byId = await prisma.labDevice.findUnique({ where: { id: session.deviceId } });
    if (byId) return byId;
  }
  if (session.deviceApiKey) {
    const byKey = await prisma.labDevice.findUnique({ where: { apiKey: session.deviceApiKey } });
    if (byKey) {
      session.deviceId = byKey.id;
      return byKey;
    }
  }

  const candidates = await prisma.labDevice.findMany({
    where: {
      isActive: true,
      protocol,
    },
    orderBy: { createdAt: 'asc' },
  });

  if (candidates.length > 0) {
    const upperPayload = rawPayload.toUpperCase();
    const senderMatch = candidates.find(
      (d) =>
        (d.model && upperPayload.includes(d.model.toUpperCase())) ||
        (d.brand && upperPayload.includes(d.brand.toUpperCase())) ||
        (d.name && upperPayload.includes(d.name.toUpperCase()))
    );
    const tcpIpMatch = candidates.find((d) => d.connectionType === 'TCP_IP');
    const chosen = senderMatch || tcpIpMatch || candidates[0];
    return chosen;
  }

  const fallback = await getOrRegisterAstmDevice();
  return fallback;
}

async function persistInboxBeforeAck(params: {
  session: ClientSession;
  rawPayload: string;
  protocol: 'ASTM_1394' | 'HL7_V2';
}): Promise<{ ok: boolean; pending?: PendingInboxState; error?: string }> {
  try {
    const device = await resolveSessionDevice(params.session, params.protocol, params.rawPayload);
    const dedupHash = computeDeterministicDedupHash(device.id, params.rawPayload);
    const cutoff = new Date(Date.now() - DEDUP_WINDOW_MS);

    const existing = await withSqliteBusyRetry(() =>
      prisma.deviceRawLog.findFirst({
        where: {
          deviceId: device.id,
          dedupHash,
          createdAt: { gte: cutoff },
          status: { in: ['PENDING', 'APPLIED', 'UNMATCHED'] },
        },
        orderBy: { createdAt: 'desc' },
      })
    );

    let isDuplicate = Boolean(existing);
    if (existing && existing.status === 'APPLIED' && (existing.parsedCount ?? 0) > 0) {
      const sampleHint = extractSampleHint(params.rawPayload, existing.message);
      const activeIncomingCount = await withSqliteBusyRetry(() =>
        prisma.incomingResult.count({
          where: {
            deviceId: device.id,
            ...(sampleHint && Number.isFinite(sampleHint) ? { sampleNumber: sampleHint } : {}),
            receivedAt: { gte: new Date(existing.createdAt.getTime() - 2000) },
          },
        })
      );
      if (activeIncomingCount === 0) {
        isDuplicate = false;
      }
    }

    if (isDuplicate) {
      const dupLog = await withSqliteBusyRetry(() =>
        prisma.deviceRawLog.create({
          data: {
            deviceId: device.id,
            direction: 'INCOMING',
            protocol: params.protocol,
            message: 'تم تجاهل حزمة مكررة خلال نافذة 15 دقيقة (DUPLICATE)',
            rawPayload: params.rawPayload,
            parsedCount: 0,
            dedupHash,
            status: 'DUPLICATE',
            processedAt: new Date(),
          },
        })
      );
      return {
        ok: true,
        pending: {
          inboxLogId: dupLog.id,
          deviceId: device.id,
          deviceApiKey: device.apiKey,
          dedupHash,
          duplicate: true,
          fullMessage: params.rawPayload,
        },
      };
    }

    const inboxRow = await withSqliteBusyRetry(() =>
      prisma.deviceRawLog.create({
        data: {
          deviceId: device.id,
          direction: 'INCOMING',
          protocol: params.protocol,
          message: `حزمة ${params.protocol} محفوظة في صندوق الوارد (PENDING)`,
          rawPayload: params.rawPayload,
          parsedCount: 0,
          dedupHash,
          status: 'PENDING',
        },
      })
    );

    return {
      ok: true,
      pending: {
        inboxLogId: inboxRow.id,
        deviceId: device.id,
        deviceApiKey: device.apiKey,
        dedupHash,
        duplicate: false,
        fullMessage: params.rawPayload,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Failed to persist DeviceRawLog Inbox',
    };
  }
}

async function finalizeInboxLog(params: {
  inboxLogId: string;
  deviceId: string;
  applyStartedAt: Date;
  sampleNumber?: number;
  totalItems: number;
  appliedItems: number;
  protocol: string;
}) {
  const finalStatus = params.totalItems > 0 ? 'APPLIED' : 'UNMATCHED';
  const sampleTag = params.sampleNumber ? ` لعينة #${params.sampleNumber}` : '';
  await withSqliteBusyRetry(() =>
    prisma.$transaction(async (tx) => {
      await tx.deviceRawLog.deleteMany({
        where: {
          deviceId: params.deviceId,
          id: { not: params.inboxLogId },
          createdAt: { gte: params.applyStartedAt },
          dedupHash: null,
        },
      });
      await tx.deviceRawLog.update({
        where: { id: params.inboxLogId },
        data: {
          status: finalStatus,
          parsedCount: params.totalItems,
          message:
            finalStatus === 'APPLIED'
              ? `استقبال حزمة ${params.protocol} تحوي (${params.totalItems}) فحص${sampleTag} (تم التطبيق: ${params.appliedItems})`
              : `استقبال حزمة ${params.protocol} بدون بنود مطابقة${sampleTag}`,
          processedAt: new Date(),
        },
      });
    })
  );
}

async function markInboxLogError(inboxLogId: string, errorMessage: string) {
  try {
    await withSqliteBusyRetry(() =>
      prisma.deviceRawLog.update({
        where: { id: inboxLogId },
        data: {
          status: 'ERROR',
          error: errorMessage,
          processedAt: new Date(),
        },
      })
    );
  } catch {}
}

/**
 * Process buffered bytes according to ASTM E1381 / E1394 & HL7 protocol state machine.
 */
async function processSessionBuffer(socket: net.Socket, session: ClientSession) {
  let progress = true;

  while (progress && session.buffer.length > 0) {
    progress = false;

    // 1. Check for ENQ (0x05) -> Handshake initiation
    if (session.buffer[0] === ENQ) {
      console.log(`🔬 [ASTM TCP] <ENQ> received from ${session.clientInfo} -> Sending <ACK> (0x06)`);
      session.frames = [];
      session.hasChecksumError = false;
      session.errorReason = undefined;
      session.inboxWriteFailed = false;
      session.pendingInbox = undefined;
      socket.write(Buffer.from([ACK]));
      session.buffer = session.buffer.subarray(1);
      progress = true;
      continue;
    }

    // 2. Check for EOT (0x04) -> End of Transmission
    if (session.buffer[0] === EOT) {
      console.log(`🏁 [ASTM TCP] <EOT> received from ${session.clientInfo}`);
      session.buffer = session.buffer.subarray(1);

      if (session.hasChecksumError || session.inboxWriteFailed) {
        console.warn(
          `🚫 [ASTM TCP] REJECTED: ${session.inboxWriteFailed ? 'Inbox persistence failure' : `checksum errors (${session.errorReason})`}. ` +
          `Refusing to save ${session.frames.length} frames to database.`
        );
      } else if (session.pendingInbox?.duplicate) {
        console.log(`🔁 [ASTM TCP] Duplicate transmission ignored within 15-min window (hash=${session.pendingInbox.dedupHash.slice(0, 12)})`);
      } else if (session.frames.length > 0) {
        console.log(`✅ [ASTM TCP] Transmission SUCCESS (${session.frames.length} frames). Applying to DB...`);
        const fullMessage = session.frames.join('\r\n');
        let pending = session.pendingInbox;

        if (!pending) {
          const inboxRes = await persistInboxBeforeAck({
            session,
            rawPayload: fullMessage,
            protocol: 'ASTM_1394',
          });
          if (!inboxRes.ok || !inboxRes.pending) {
            console.error(`❌ [ASTM TCP] Inbox write failed at <EOT>: ${inboxRes.error}`);
          } else {
            pending = inboxRes.pending;
          }
        }

        if (pending && !pending.duplicate) {
          try {
            const applyStartedAt = new Date();
            const ingestResult = await processDeviceIngest({
              apiKey: pending.deviceApiKey,
              rawFrame: fullMessage,
              protocol: 'ASTM_1394',
            });
            await finalizeInboxLog({
              inboxLogId: pending.inboxLogId,
              deviceId: pending.deviceId,
              applyStartedAt,
              sampleNumber: ingestResult.sampleNumber,
              totalItems: ingestResult.totalItems ?? 0,
              appliedItems: ingestResult.appliedItems ?? 0,
              protocol: 'ASTM_1394',
            });
            console.log(`🎉 [ASTM TCP] Ingest completed:`, {
              sampleNumber: ingestResult.sampleNumber,
              totalItems: ingestResult.totalItems,
              matchedItems: ingestResult.matchedItems,
              appliedItems: ingestResult.appliedItems,
            });
          } catch (dbErr: any) {
            console.error(`❌ [ASTM TCP] Ingestion processing failed:`, dbErr.message);
            await markInboxLogError(pending.inboxLogId, dbErr.message || 'ASTM ingest error');
          }
        }
      }

      // Reset session state
      session.frames = [];
      session.hasChecksumError = false;
      session.errorReason = undefined;
      session.inboxWriteFailed = false;
      session.pendingInbox = undefined;
      progress = true;
      continue;
    }

    // 3. Check for ASTM Frame starting with STX (0x02)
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
          const expectedChecksum = calculateAstmChecksum(bytesToVerify);

          if (receivedChecksum === expectedChecksum) {
            const frameContent = session.buffer.toString('utf8', 1, endCharIdx);
            session.frames.push(frameContent);

            const isTerminator = frameContent
              .split(/\r\n|\r|\n/)
              .some((line) => /^\d*L\|/i.test(line.trim()));

            if (isTerminator && !session.hasChecksumError) {
              const fullMessage = session.frames.join('\r\n');
              const inboxRes = await persistInboxBeforeAck({
                session,
                rawPayload: fullMessage,
                protocol: 'ASTM_1394',
              });
              if (!inboxRes.ok || !inboxRes.pending) {
                session.inboxWriteFailed = true;
                console.error(`❌ [ASTM TCP] Inbox-Before-ACK failed -> Sending <NAK> (0x15): ${inboxRes.error}`);
                socket.write(Buffer.from([NAK]));
              } else {
                session.pendingInbox = inboxRes.pending;
                console.log(
                  `📦 [ASTM TCP] Terminator validated & Inbox persisted (${inboxRes.pending.duplicate ? 'DUPLICATE' : 'PENDING'}) -> Sending <ACK> (0x06)`
                );
                socket.write(Buffer.from([ACK]));
              }
            } else {
              console.log(`📦 [ASTM TCP] Frame validated [CS: ${receivedChecksum}] -> Sending <ACK> (0x06)`);
              socket.write(Buffer.from([ACK]));
            }
          } else {
            session.hasChecksumError = true;
            session.errorReason = `Checksum mismatch: expected '${expectedChecksum}', received '${receivedChecksum}'`;
            console.warn(`❌ [ASTM TCP] Checksum error: expected '${expectedChecksum}', got '${receivedChecksum}' -> Sending <NAK> (0x15)`);
            socket.write(Buffer.from([NAK]));
          }

          let advanceIdx = endCharIdx + 3;
          if (advanceIdx < session.buffer.length && session.buffer[advanceIdx] === CR) {
            advanceIdx++;
          }
          if (advanceIdx < session.buffer.length && session.buffer[advanceIdx] === LF) {
            advanceIdx++;
          }

          session.buffer = session.buffer.subarray(advanceIdx);
          progress = true;
          continue;
        }
      }
    }

    // 4. Check for HL7 MLLP (0x0B ... 0x1C [0x0D]) -> Strict Inbox-Before-ACK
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
        console.log(`🏥 [HL7 TCP] MLLP Message received (${hl7Message.length} chars) from ${session.clientInfo}`);

        const inboxRes = await persistInboxBeforeAck({
          session,
          rawPayload: hl7Message,
          protocol: 'HL7_V2',
        });

        if (!inboxRes.ok || !inboxRes.pending) {
          console.error(`❌ [HL7 TCP] Inbox-Before-ACK failed -> Sending MSA|AE:`, inboxRes.error);
          try {
            socket.write(buildHl7Ack(hl7Message, 'AE'));
          } catch {}
        } else if (inboxRes.pending.duplicate) {
          try {
            socket.write(buildHl7Ack(hl7Message, 'AA'));
          } catch {}
          console.log(`🔁 [HL7 TCP] Duplicate message ACKed and ignored (15-min window)`);
        } else {
          try {
            socket.write(buildHl7Ack(hl7Message, 'AA'));
          } catch (ackErr: any) {
            console.error(`⚠️ [HL7 TCP] Failed to write ACK:`, ackErr.message);
          }

          try {
            const applyStartedAt = new Date();
            const ingestResult = await processDeviceIngest({
              apiKey: inboxRes.pending.deviceApiKey,
              rawFrame: hl7Message,
              protocol: 'HL7_V2',
            });
            await finalizeInboxLog({
              inboxLogId: inboxRes.pending.inboxLogId,
              deviceId: inboxRes.pending.deviceId,
              applyStartedAt,
              sampleNumber: ingestResult.sampleNumber,
              totalItems: ingestResult.totalItems ?? 0,
              appliedItems: ingestResult.appliedItems ?? 0,
              protocol: 'HL7_V2',
            });
            console.log(`✅ [HL7 TCP] Inbox-Before-ACK transmitted & applied, sample:`, ingestResult.sampleNumber);
          } catch (err: any) {
            console.error(`❌ [HL7 TCP] Processing error:`, err.message);
            await markInboxLogError(inboxRes.pending.inboxLogId, err.message || 'HL7 ingest error');
          }
        }

        progress = true;
        continue;
      }
    }

    // If first byte is unexpected control character or whitespace, skip it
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
 * Stop TCP Device Server
 */
export function stopTcpDeviceServer(): Promise<void> {
  return new Promise((resolve) => {
    if (clientSyncInterval) {
      clearInterval(clientSyncInterval);
      clientSyncInterval = null;
    }

    for (const conn of outboundClients.values()) {
      try { conn.socket.destroy(); } catch {}
    }
    outboundClients.clear();

    for (const socket of activeSockets) {
      socket.destroy();
    }
    activeSockets.clear();

    if (tcpServerInstance) {
      tcpServerInstance.close(() => {
        console.log('🛑 [ASTM TCP] Server stopped.');
        tcpServerInstance = null;
        resolve();
      });
    } else {
      resolve();
    }
  });
}
