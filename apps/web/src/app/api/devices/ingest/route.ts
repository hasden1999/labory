import crypto from 'crypto';
import { NextResponse } from 'next/server';
import {
  ensureDbReady,
  findDeviceSql,
  isSqlitePrimaryEnabled,
  listDevicesSql,
  processDeviceIngestSql,
} from '../../../../lib/repos';
import { parseDeviceMessages } from '../../../../lib/deviceEngine';
import { withSqliteRetry } from '../../../../lib/prisma';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';

const DEDUP_WINDOW_MS = 15 * 60 * 1000;
const TIMESTAMP_TOKEN_RE = /^\d{8,14}(?:[+-]\d{4})?$/;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1', 'localhost']);
const STRICT_PROXY_HEADERS = [
  'x-real-ip',
  'forwarded',
  'cf-connecting-ip',
  'true-client-ip',
] as const;

function safeSecretEquals(expected: string, actual: string): boolean {
  if (!expected || !actual) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function extractHostname(rawHost: string | null): string | null {
  const trimmed = (rawHost || '').trim();
  if (!trimmed) return null;
  if (trimmed === '::1') return '::1';
  try {
    return new URL(`http://${trimmed}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function extractOriginHostname(rawUrl: string | null): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Strict loopback check for local desktop bridge / local simulator calls.
 * Rejects any spoofed proxy / forwarding headers or non-loopback origin/host/socket.
 */
function isTrustedLoopbackIngestRequest(request: Request): boolean {
  const headers = request.headers;
  for (const h of STRICT_PROXY_HEADERS) {
    const val = headers.get(h);
    if (val && val.trim().length > 0) return false;
  }

  const rawHost = headers.get('host');
  const hostName = extractHostname(rawHost);
  if (rawHost !== null && (!hostName || !LOOPBACK_HOSTS.has(hostName))) {
    return false;
  }

  const xff = (headers.get('x-forwarded-for') || '').trim();
  const xfh = (headers.get('x-forwarded-host') || '').trim();
  if (xff) {
    const ips = xff
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (ips.length === 0 || ips.some((ip) => !LOOPBACK_IPS.has(ip))) {
      return false;
    }
  }
  if (xfh) {
    const xfhHost = extractHostname(xfh);
    if (!xfhHost || !LOOPBACK_HOSTS.has(xfhHost)) return false;
    if (rawHost && xfh.toLowerCase() !== rawHost.trim().toLowerCase()) return false;
  }

  try {
    const urlHost = new URL(request.url).hostname.toLowerCase();
    const isUrlLoopback = LOOPBACK_HOSTS.has(urlHost);
    const isZeroWithLoopbackHost = urlHost === '0.0.0.0' && Boolean(hostName && LOOPBACK_HOSTS.has(hostName));
    if (!isUrlLoopback && !isZeroWithLoopbackHost) {
      return false;
    }
  } catch {
    return false;
  }

  const origin = headers.get('origin');
  if (origin !== null) {
    const originHost = extractOriginHostname(origin);
    if (!originHost || !LOOPBACK_HOSTS.has(originHost)) return false;
  }

  const referer = headers.get('referer');
  if (referer !== null) {
    const refererHost = extractOriginHostname(referer);
    if (!refererHost || !LOOPBACK_HOSTS.has(refererHost)) return false;
  }

  const socketIp = String((request as any).ip || (request as any).socket?.remoteAddress || '')
    .trim()
    .toLowerCase();
  if (socketIp && !LOOPBACK_IPS.has(socketIp)) {
    return false;
  }

  return true;
}

function inferProtocolFromPayload(raw: string, explicit?: string): string {
  if (explicit && explicit.trim()) return explicit.trim();
  if (raw.includes('MSH|') || raw.includes('\x0bMSH|')) return 'HL7_V2';
  return 'ASTM_1394';
}

function normalizePayloadForDedup(raw: string): string {
  const cleaned = raw
    .replace(/\r?[\x03\x17][0-9A-Fa-f]{2}\r?\n?/g, '\n')
    .replace(/[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const outLines: string[] = [];
  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;

    // Strip ASTM frame sequence numbers (e.g. "1H|...", "2P|...") only on single-letter ASTM record lines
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

    // HL7 volatile timestamps: MSH-7, OBR-7, OBX-14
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

function computeDeterministicDedupHash(deviceId: string, rawPayload: string): string {
  const normalized = normalizePayloadForDedup(rawPayload);
  return crypto
    .createHash('sha256')
    .update(`${deviceId}:${normalized}`)
    .digest('hex');
}

function extractSampleNumberHint(rawPayload: string, logMessage?: string | null): number | null {
  if (logMessage) {
    const msgMatch = logMessage.match(/#(\d+)/);
    if (msgMatch) return Number(msgMatch[1]);
  }
  const normalized = normalizePayloadForDedup(rawPayload);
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

async function isDuplicateTransmission(
  deviceId: string,
  dedupHash: string,
  rawPayload: string
): Promise<boolean> {
  const client = await ensureDbReady();
  const cutoff = new Date(Date.now() - DEDUP_WINDOW_MS);

  const existing = await withSqliteRetry(
    () =>
      client.deviceRawLog.findFirst({
        where: {
          deviceId,
          dedupHash,
          createdAt: { gte: cutoff },
          status: { in: ['PENDING', 'APPLIED', 'UNMATCHED'] },
        },
        orderBy: { createdAt: 'desc' },
      }),
    'device-dedup-lookup'
  );

  if (!existing) return false;

  // Test fixtures (e.g. setupTestDevice.ts) reset IncomingResult rows while leaving DeviceRawLog intact.
  // Verify that the prior APPLIED run still has corresponding IncomingResult rows before classifying as duplicate.
  if (existing.status === 'APPLIED' && (existing.parsedCount ?? 0) > 0) {
    const sampleNumberHint = extractSampleNumberHint(rawPayload, existing.message);
    const activeIncomingCount = await withSqliteRetry(
      () =>
        client.incomingResult.count({
          where: {
            deviceId,
            ...(sampleNumberHint && Number.isFinite(sampleNumberHint)
              ? { sampleNumber: sampleNumberHint }
              : {}),
            receivedAt: { gte: new Date(existing.createdAt.getTime() - 2000) },
          },
        }),
      'device-dedup-incoming-check'
    );
    if (activeIncomingCount === 0) {
      return false;
    }
  }

  return true;
}

async function recordDuplicateRawLog(
  deviceId: string,
  protocol: string,
  rawPayload: string,
  dedupHash: string
): Promise<string> {
  const client = await ensureDbReady();
  const row = await withSqliteRetry(
    () =>
      client.deviceRawLog.create({
        data: {
          deviceId,
          direction: 'INBOUND',
          protocol,
          message: 'تم تجاهل حزمة مكررة خلال نافذة 15 دقيقة (DUPLICATE)',
          rawPayload,
          parsedCount: 0,
          dedupHash,
          status: 'DUPLICATE',
          processedAt: new Date(),
        },
      }),
    'device-dedup-log'
  );
  return row.id;
}

async function reconcileInboxLogAfterApply(params: {
  inboxLogId: string;
  deviceId: string;
  dedupHash: string;
  applyStartedAt: Date;
  result: any;
}): Promise<void> {
  const client = await ensureDbReady();
  const now = new Date();
  const finalStatus = params.result?.success ? 'APPLIED' : 'UNMATCHED';
  const sampleTag = params.result?.sampleNumber ? ` لعينة #${params.result.sampleNumber}` : '';
  const totalItems = Number(params.result?.totalItems ?? params.result?.parsedCount ?? 0);

  await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        // Delete redundant log row emitted by processDeviceIngestSql during this apply call
        await tx.deviceRawLog.deleteMany({
          where: {
            deviceId: params.deviceId,
            id: { not: params.inboxLogId },
            createdAt: { gte: params.applyStartedAt },
            status: { in: ['APPLIED', 'UNMATCHED'] },
          },
        });

        await tx.deviceRawLog.update({
          where: { id: params.inboxLogId },
          data: {
            status: finalStatus,
            dedupHash: params.dedupHash,
            parsedCount: Number.isFinite(totalItems) ? totalItems : 0,
            message:
              params.result?.message ||
              (finalStatus === 'APPLIED'
                ? `تمت معالجة وتطبيق حزمة (${totalItems}) فحص${sampleTag}`
                : `حزمة غير مطابقة لعينة مسجلة (${totalItems})`),
            processedAt: now,
          },
        });
      }),
    'device-inbox-reconcile'
  );
}

export async function POST(request: Request) {
  let inboxLogId: string | null = null;
  let matchedDeviceId: string | null = null;
  let deterministicHash = '';

  try {
    const apiKeyHeader = request.headers.get('x-api-key') || '';
    const body = await request.json().catch(() => ({}));
    let payload = body.rawPayload || body.rawMessage || body.message || '';

    // If payload is empty but structured results array was sent (e.g. from UI Test Connection)
    if ((!payload || !payload.trim()) && Array.isArray(body.results) && body.results.length > 0) {
      const nowTimeStr = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      const msgId = `TEST${Date.now().toString().slice(-6)}`;
      const barcode = body.sampleBarcode || body.sampleNumber || '2031';
      const msh = `MSH|^~\\&|MINDRAY_BC30|MINDRAY|LIS_HOST|LABRYO|${nowTimeStr}||ORU^R01|${msgId}|P|2.3.1||||||UNICODE`;
      const pid = `PID|1||${barcode}||${body.patientName || 'عينة تجريبية'}^^|||U`;
      const obr = `OBR|1|${barcode}|${barcode}|CBC^Complete Blood Count^BC30|||${nowTimeStr}||||||||||||||||F`;
      const obx = body.results.map((r: any, idx: number) => {
        const code = r.testCode || r.analyzerCode || 'WBC';
        return `OBX|${idx + 1}|NM|${code}^${code}^LN|1|${r.value || '7.4'}|${r.unit || ''}||${r.flag || 'N'}|||F`;
      });
      payload = [msh, pid, obr, ...obx].join('\r');
    }

    if (!payload || !payload.trim()) {
      return NextResponse.json({ message: 'حزمة البيانات الخام فارغة' }, { status: 400 });
    }

    const providedApiKey = String(body.apiKey || apiKeyHeader || '').trim();
    const providedDeviceId = String(body.deviceId || body.deviceIdOrKey || '').trim();
    const providedBridgeSecret = String(request.headers.get('x-labryo-bridge-secret') || '').trim();
    const configuredBridgeSecret = String(process.env.LABRYO_DEVICE_SECRET || '').trim();
    const isLoopback = isTrustedLoopbackIngestRequest(request);

    // Explicitly reject spoofed/incorrect bridge secret headers
    if (providedBridgeSecret && configuredBridgeSecret && !safeSecretEquals(configuredBridgeSecret, providedBridgeSecret)) {
      return NextResponse.json({ message: 'رمز مصادقة جسر الأجهزة غير صالح' }, { status: 401 });
    }

    const hasValidBridgeSecret = Boolean(
      isLoopback &&
        configuredBridgeSecret &&
        providedBridgeSecret &&
        safeSecretEquals(configuredBridgeSecret, providedBridgeSecret)
    );

    // Path (a): Authenticate via real device.apiKey (timing-safe match — NOT predictable device.id)
    const deviceFromApiKey = providedApiKey ? await findDeviceSql(providedApiKey) : null;
    const hasValidApiKey = Boolean(
      deviceFromApiKey &&
        deviceFromApiKey.apiKey &&
        safeSecretEquals(String(deviceFromApiKey.apiKey), providedApiKey)
    );

    let matchedDevice: any = null;
    let isAuthorized = false;

    if (hasValidApiKey) {
      matchedDevice = deviceFromApiKey;
      isAuthorized = true;
    } else if (isLoopback) {
      // Path (b): Trusted local desktop bridge (with matching LABRYO_DEVICE_SECRET when configured)
      // OR explicitly matched registered local device on genuine loopback with no wrong API key.
      const deviceFromId = providedDeviceId ? await findDeviceSql(providedDeviceId) : null;

      if (hasValidBridgeSecret) {
        matchedDevice = deviceFromId || deviceFromApiKey || null;
        if (!matchedDevice && !providedDeviceId && !providedApiKey) {
          if (payload.includes('MINDRAY')) {
            matchedDevice = await findDeviceSql('dev-mindray-bc30');
          } else if (/DYMIND|DH33|DH36/i.test(payload)) {
            const devices = await listDevicesSql().catch(() => []);
            matchedDevice =
              devices.find((d: any) =>
                /DYMIND|DH33|DH36/i.test(`${d?.brand || ''} ${d?.model || ''} ${d?.name || ''}`)
              ) || null;
          }
        }
        isAuthorized = Boolean(matchedDevice);
      } else {
        // Without a valid bridge secret, require an explicitly registered local device AND no wrong apiKey
        const candidateLocalDevice =
          deviceFromId ||
          (deviceFromApiKey && deviceFromApiKey.id === providedApiKey ? deviceFromApiKey : null);
        const apiKeyConflicts = Boolean(
          providedApiKey &&
            candidateLocalDevice &&
            providedApiKey !== candidateLocalDevice.id &&
            !safeSecretEquals(String(candidateLocalDevice.apiKey || ''), providedApiKey)
        );
        if (candidateLocalDevice && !apiKeyConflicts) {
          matchedDevice = candidateLocalDevice;
          isAuthorized = true;
        }
      }
    }

    if (!isAuthorized || !matchedDevice) {
      return NextResponse.json(
        { message: 'غير مصرح به: مفتاح الربط (API Key) الصالح أو مصادقة الجسر المحلي مطلوبة' },
        { status: 401 }
      );
    }

    const mode: 'inbox' | 'apply' | 'default' =
      body.mode === 'inbox' ? 'inbox' : body.mode === 'apply' ? 'apply' : 'default';
    const resolvedProtocol = inferProtocolFromPayload(payload, body.protocol || matchedDevice?.protocol);

    if (isSqlitePrimaryEnabled() && matchedDevice) {
      matchedDeviceId = matchedDevice.id;
      deterministicHash = computeDeterministicDedupHash(matchedDevice.id, payload);

      if (mode === 'inbox' || mode === 'default') {
        const isDuplicate = await isDuplicateTransmission(matchedDevice.id, deterministicHash, payload);
        if (isDuplicate) {
          const dupLogId = await recordDuplicateRawLog(
            matchedDevice.id,
            resolvedProtocol,
            payload,
            deterministicHash
          );
          return NextResponse.json({
            success: true,
            duplicate: true,
            status: 'DUPLICATE',
            inboxLogId: dupLogId,
            dedupHash: deterministicHash,
            deviceId: matchedDevice.id,
            deviceName: matchedDevice.name,
            sampleMatched: false,
            totalItems: 0,
            appliedItems: 0,
            appliedCount: 0,
            message: 'تم تجاهل حزمة مكررة خلال نافذة 15 دقيقة',
          });
        }

        // Inbox-Before-ACK: persist raw payload BEFORE returning ACK (201) or applying results
        try {
          const client = await ensureDbReady();
          const createdInbox = await withSqliteRetry(
            () =>
              client.deviceRawLog.create({
                data: {
                  deviceId: matchedDevice.id,
                  direction: 'INBOUND',
                  protocol: resolvedProtocol,
                  message: 'حزمة مستلمة في صندوق الوارد (PENDING)',
                  rawPayload: payload,
                  parsedCount: 0,
                  dedupHash: deterministicHash,
                  status: 'PENDING',
                },
              }),
            'device-inbox-create'
          );
          inboxLogId = createdInbox.id;
        } catch (inboxErr: any) {
          return NextResponse.json(
            {
              success: false,
              status: 'INBOX_ERROR',
              message: inboxErr?.message || 'فشل حفظ الحزمة في صندوق الوارد قبل الإقرار',
            },
            { status: 503 }
          );
        }

        if (mode === 'inbox') {
          return NextResponse.json(
            {
              success: true,
              duplicate: false,
              status: 'PENDING',
              inboxLogId,
              dedupHash: deterministicHash,
              deviceId: matchedDevice.id,
              deviceName: matchedDevice.name,
            },
            { status: 201 }
          );
        }
      } else if (mode === 'apply' && body.inboxLogId) {
        inboxLogId = String(body.inboxLogId);
      }
    }

    const applyStartedAt = new Date();
    const parsedMessages = parseDeviceMessages(resolvedProtocol, payload);
    let result: any;

    if (parsedMessages.length <= 1) {
      result = await withAuditActor(request, () =>
        processDeviceIngestSql({
          deviceId: matchedDevice.id,
          protocol: resolvedProtocol,
          rawPayload: payload,
          parsedMessage: parsedMessages[0],
        })
      );
    } else {
      // Multi-patient batch: ingest each patient/order block independently to prevent cross-patient mixups
      const batchResults = await withAuditActor(request, async () => {
        const out: any[] = [];
        for (const parsedMsg of parsedMessages) {
          const singleRes = await processDeviceIngestSql({
            deviceId: matchedDevice.id,
            protocol: resolvedProtocol,
            rawPayload: parsedMsg.rawMessage || payload,
            parsedMessage: parsedMsg,
          });
          out.push(singleRes);
        }
        return out;
      });

      const matchedSampleNumbers = batchResults
        .filter((r) => r.sampleMatched && r.sampleNumber != null)
        .map((r) => Number(r.sampleNumber))
        .filter((n) => Number.isFinite(n));
      const anySuccess = batchResults.some((r) => r.success);
      const totalItems = batchResults.reduce((acc, r) => acc + Number(r.totalItems || 0), 0);
      const appliedItems = batchResults.reduce((acc, r) => acc + Number(r.appliedItems || 0), 0);
      const skippedVerifiedItems = batchResults.reduce(
        (acc, r) => acc + Number(r.skippedVerifiedItems || 0),
        0
      );

      result = anySuccess
        ? {
            success: true,
            deviceId: matchedDevice.id,
            deviceName: matchedDevice.name,
            sampleMatched: true,
            sampleNumber: matchedSampleNumbers[0],
            sampleNumbers: matchedSampleNumbers,
            batchCount: batchResults.length,
            results: batchResults,
            totalItems,
            appliedItems,
            skippedVerifiedItems,
            conflictCount: skippedVerifiedItems,
          }
        : {
            success: false,
            status: 'UNMATCHED_SAMPLE',
            deviceId: matchedDevice.id,
            deviceName: matchedDevice.name,
            sampleMatched: false,
            batchCount: batchResults.length,
            results: batchResults,
            totalItems,
            appliedItems: 0,
            skippedVerifiedItems: 0,
            conflictCount: 0,
            error: 'تعذر مطابقة أي رقم عينة من الحزمة متعددة المرضى مع العينات المسجلة',
          };
    }

    if (inboxLogId && matchedDeviceId && isSqlitePrimaryEnabled()) {
      await reconcileInboxLogAfterApply({
        inboxLogId,
        deviceId: matchedDeviceId,
        dedupHash: deterministicHash,
        applyStartedAt,
        result,
      }).catch((reconcileErr) => {
        console.warn('[Ingest] Failed to reconcile inbox log status:', reconcileErr?.message);
      });
    }

    if (!result.success && result.status === 'UNAUTHORIZED') {
      return NextResponse.json({ message: result.message || result.error }, { status: 401 });
    }

    if (!result.success && result.status === 'UNMATCHED_SAMPLE') {
      return NextResponse.json(result, { status: 422 });
    }

    if (result.success && isSqlitePrimaryEnabled()) {
      const broadcastSamples: number[] = Array.isArray(result.sampleNumbers) && result.sampleNumbers.length > 0
        ? result.sampleNumbers
        : result.sampleNumber
        ? [Number(result.sampleNumber)]
        : [];
      for (const sampleNum of broadcastSamples) {
        if (Number.isFinite(sampleNum)) {
          broadcastEvent('RESULT', 'UPDATE', String(sampleNum));
          broadcastEvent('SAMPLE', 'UPDATE', String(sampleNum));
        }
      }
    }

    return NextResponse.json({
      ...result,
      inboxLogId: inboxLogId ?? undefined,
      dedupHash: deterministicHash || undefined,
    });
  } catch (err: any) {
    if (inboxLogId && isSqlitePrimaryEnabled()) {
      try {
        const client = await ensureDbReady();
        await withSqliteRetry(
          () =>
            client.deviceRawLog.update({
              where: { id: inboxLogId! },
              data: {
                status: 'ERROR',
                error: err?.message || 'Unknown ingest error',
                processedAt: new Date(),
              },
            }),
          'device-inbox-error'
        );
      } catch {
        // Best-effort inbox failure marking
      }
    }
    return NextResponse.json(
      { message: err?.message || 'فشل معالجة واستقبال حزمة الجهاز' },
      { status: err?.message?.includes('API Key') ? 401 : 500 }
    );
  }
}
