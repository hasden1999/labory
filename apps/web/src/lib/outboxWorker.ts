import crypto from 'crypto';
import {
  ensureDbReady,
  isBuildPhase,
  isSqlitePrimaryEnabled,
  updateSampleSql,
} from './repos';
import { withSqliteRetry } from './prisma';
import { whatsappWebEngine, SendMediaResult } from './whatsappWebEngine';
import { broadcastEvent } from './networkDeviceManager';

export type OutboxChannel = 'WHATSAPP_RESULT' | 'WHATSAPP_MEDIA';
export type OutboxStatus = 'PENDING' | 'PROCESSING' | 'SENT' | 'DEAD_LETTER';

export interface OutboxMediaItem {
  type: 'image' | 'document';
  mediaBase64: string;
  caption?: string;
  fileName?: string;
  mimetype?: string;
}

export interface WhatsAppOutboxPayload {
  kind: OutboxChannel;
  phone: string;
  sampleId?: string;
  sampleNumber?: number | string;
  patientName?: string;
  items: OutboxMediaItem[];
  sentCount?: number;
  markDeliveredOnSuccess?: boolean;
}

export interface OutboxJobRecord {
  id: string;
  channel: string;
  payloadJson: string;
  status: string;
  attempts: number;
  nextRetryAt: Date;
  lastError: string | null;
  sampleId: string | null;
  idempotencyKey: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OutboxWorkerConfig {
  maxAttempts: number;
  backoffBaseMs: number;
  maxBackoffMs: number;
  pollIntervalMs: number;
  staleProcessingMs: number;
  batchSize: number;
}

export type OutboxMediaDispatcher = (params: {
  phone: string;
  type: 'image' | 'document';
  mediaBuffer: Buffer | string;
  caption?: string;
  fileName?: string;
  mimetype?: string;
  maxAttempts?: number;
  waitForSocketMs?: number;
}) => Promise<SendMediaResult>;

const DEFAULT_CONFIG: OutboxWorkerConfig = {
  maxAttempts: 5,
  backoffBaseMs: 2000,
  maxBackoffMs: 15 * 60 * 1000,
  pollIntervalMs: 15000,
  staleProcessingMs: 2 * 60 * 1000,
  batchSize: 10,
};

interface OutboxGlobalState {
  config: OutboxWorkerConfig;
  timer: NodeJS.Timeout | null;
  flushPromise: Promise<OutboxProcessSummary> | null;
  customDispatcher: OutboxMediaDispatcher | null;
  started: boolean;
}

const g = globalThis as unknown as {
  __labryoOutboxWorkerState?: OutboxGlobalState;
};

function getState(): OutboxGlobalState {
  if (!g.__labryoOutboxWorkerState) {
    g.__labryoOutboxWorkerState = {
      config: { ...DEFAULT_CONFIG },
      timer: null,
      flushPromise: null,
      customDispatcher: null,
      started: false,
    };
  }
  return g.__labryoOutboxWorkerState;
}

export interface OutboxProcessSummary {
  recoveredStale: number;
  processed: number;
  sent: number;
  requeued: number;
  deadLettered: number;
}

export function configureOutboxWorker(overrides: Partial<OutboxWorkerConfig>): void {
  const st = getState();
  st.config = { ...st.config, ...overrides };
}

export function resetOutboxWorkerDefaults(): void {
  const st = getState();
  st.config = { ...DEFAULT_CONFIG };
  st.customDispatcher = null;
}

export function registerOutboxDispatcher(dispatcher: OutboxMediaDispatcher | null): void {
  getState().customDispatcher = dispatcher;
}

export function computeOutboxIdempotencyKey(params: {
  channel: OutboxChannel;
  phone: string;
  sampleId?: string;
  items: OutboxMediaItem[];
}): string {
  const hash = crypto.createHash('sha256');
  hash.update(`${params.channel}:${params.phone}:${params.sampleId || ''}`);
  for (const item of params.items) {
    hash.update(`:${item.type}:${item.fileName || ''}:${item.caption || ''}:`);
    hash.update(crypto.createHash('sha256').update(item.mediaBase64 || '').digest('hex'));
  }
  return hash.digest('hex');
}

function isPermanentDispatchError(err: any): boolean {
  const msg = String(err?.message || '');
  if (!msg) return false;
  return (
    err?.permanent === true ||
    msg.includes('رقم هاتف المريض غير صالح') ||
    msg.includes('بيانات ملف النتيجة غير صالحة') ||
    msg.includes('نوع الوسائط غير مدعوم') ||
    msg.includes('يتجاوز الحد المسموح')
  );
}

function normalizeBufferToBase64(input: Buffer | string): string {
  if (typeof input === 'string') return input;
  return input.toString('base64');
}

export function toOutboxMediaBase64(mediaBuffer: Buffer | string): string {
  return normalizeBufferToBase64(mediaBuffer);
}

export async function enqueueOutboxJob(params: {
  channel: OutboxChannel;
  payload: WhatsAppOutboxPayload;
  sampleId?: string;
  idempotencyKey?: string;
}): Promise<{ job: OutboxJobRecord; deduplicated: boolean }> {
  const client = await ensureDbReady();
  const key =
    params.idempotencyKey?.trim() ||
    computeOutboxIdempotencyKey({
      channel: params.channel,
      phone: params.payload.phone,
      sampleId: params.sampleId ?? params.payload.sampleId,
      items: params.payload.items,
    });

  if (key) {
    const existing = await withSqliteRetry(
      () => client.outboxJob.findUnique({ where: { idempotencyKey: key } }),
      'outbox-idempotency-find'
    );
    if (existing) {
      return { job: existing, deduplicated: true };
    }
  }

  const payloadJson = JSON.stringify(params.payload);

  try {
    const created = await withSqliteRetry(
      () =>
        client.outboxJob.create({
          data: {
            channel: params.channel,
            payloadJson,
            status: 'PENDING',
            attempts: 0,
            nextRetryAt: new Date(),
            sampleId: params.sampleId ?? params.payload.sampleId ?? null,
            idempotencyKey: key || null,
          },
        }),
      'outbox-enqueue'
    );
    return { job: created, deduplicated: false };
  } catch (err: any) {
    // Handle concurrent duplicate insert race on unique idempotencyKey
    if (key && (err?.code === 'P2002' || String(err?.message || '').includes('UNIQUE constraint'))) {
      const existing = await withSqliteRetry(
        () => client.outboxJob.findUnique({ where: { idempotencyKey: key } }),
        'outbox-idempotency-race-find'
      );
      if (existing) {
        return { job: existing, deduplicated: true };
      }
    }
    throw err;
  }
}

async function dispatchSingleOutboxRecord(
  job: OutboxJobRecord,
  options?: { isFastPath?: boolean; waitForSocketMs?: number }
): Promise<{
  status: OutboxStatus;
  delivered: boolean;
  messageId?: string;
  nextRetryAt?: Date;
  lastError?: string | null;
  imagesSentCount?: number;
}> {
  const st = getState();
  const client = await ensureDbReady();
  const now = new Date();

  const claimed = await withSqliteRetry(
    () =>
      client.outboxJob.updateMany({
        where: { id: job.id, status: 'PENDING' },
        data: { status: 'PROCESSING', updatedAt: now },
      }),
    'outbox-claim'
  );

  if (claimed.count === 0) {
    const latest = await withSqliteRetry(
      () => client.outboxJob.findUnique({ where: { id: job.id } }),
      'outbox-reload-unclaimed'
    );
    return {
      status: (latest?.status as OutboxStatus) || (job.status as OutboxStatus),
      delivered: latest?.status === 'SENT',
      nextRetryAt: latest?.nextRetryAt,
      lastError: latest?.lastError,
    };
  }

  let parsedPayload: WhatsAppOutboxPayload;
  try {
    parsedPayload = JSON.parse(job.payloadJson) as WhatsAppOutboxPayload;
  } catch (parseErr: any) {
    const errMsg = `Malformed OutboxJob payloadJson: ${parseErr?.message || parseErr}`;
    await withSqliteRetry(
      () =>
        client.outboxJob.update({
          where: { id: job.id },
          data: {
            status: 'DEAD_LETTER',
            attempts: job.attempts + 1,
            lastError: errMsg,
            updatedAt: new Date(),
          },
        }),
      'outbox-malformed-dead-letter'
    );
    return { status: 'DEAD_LETTER', delivered: false, lastError: errMsg };
  }

  const items = Array.isArray(parsedPayload.items) ? parsedPayload.items : [];
  if (items.length === 0) {
    const errMsg = 'OutboxJob contains zero media items';
    await withSqliteRetry(
      () =>
        client.outboxJob.update({
          where: { id: job.id },
          data: {
            status: 'DEAD_LETTER',
            attempts: job.attempts + 1,
            lastError: errMsg,
            updatedAt: new Date(),
          },
        }),
      'outbox-empty-dead-letter'
    );
    return { status: 'DEAD_LETTER', delivered: false, lastError: errMsg };
  }

  const dispatcher: OutboxMediaDispatcher =
    st.customDispatcher || ((p) => whatsappWebEngine.sendMedia(p));
  const waitMs =
    typeof options?.waitForSocketMs === 'number'
      ? options.waitForSocketMs
      : st.customDispatcher
      ? 0
      : whatsappWebEngine.getStatus().connected
      ? 2000
      : 0;

  let sentCount = Math.max(0, Number(parsedPayload.sentCount || 0));
  let lastMessageId: string | undefined;

  try {
    for (let i = sentCount; i < items.length; i++) {
      const item = items[i];
      const res = await dispatcher({
        phone: parsedPayload.phone,
        type: item.type,
        mediaBuffer: item.mediaBase64,
        caption: item.caption,
        fileName: item.fileName,
        mimetype: item.mimetype,
        maxAttempts: 1,
        waitForSocketMs: waitMs,
      });

      if (!res || !res.success) {
        throw new Error(res?.error || 'WhatsApp dispatch returned unsuccessful status');
      }

      lastMessageId = res.messageId || lastMessageId;
      sentCount = i + 1;

      if (i < items.length - 1) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }

    const finalPayloadJson =
      sentCount !== (parsedPayload.sentCount || 0)
        ? JSON.stringify({ ...parsedPayload, sentCount })
        : job.payloadJson;

    await withSqliteRetry(
      () =>
        client.outboxJob.update({
          where: { id: job.id },
          data: {
            status: 'SENT',
            attempts: job.attempts + 1,
            lastError: null,
            payloadJson: finalPayloadJson,
            updatedAt: new Date(),
          },
        }),
      'outbox-mark-sent'
    );

    if (
      !options?.isFastPath &&
      parsedPayload.kind === 'WHATSAPP_RESULT' &&
      parsedPayload.markDeliveredOnSuccess !== false &&
      parsedPayload.sampleId
    ) {
      try {
        await updateSampleSql(parsedPayload.sampleId, { status: 'DELIVERED' });
        broadcastEvent('SAMPLE', 'UPDATE', parsedPayload.sampleId, { status: 'DELIVERED' });
      } catch (sampleErr: any) {
        console.warn('[OutboxWorker] Failed to mark sample DELIVERED after background send:', sampleErr?.message);
      }
    }

    return {
      status: 'SENT',
      delivered: true,
      messageId: lastMessageId,
      lastError: null,
      imagesSentCount: items.length,
    };
  } catch (err: any) {
    const errMsg = String(err?.message || err || 'Unknown outbox dispatch error');
    const nextAttempts = job.attempts + 1;
    const permanent = isPermanentDispatchError(err);
    const exhausted = nextAttempts >= st.config.maxAttempts;
    const shouldDeadLetter = permanent || exhausted;

    const updatedPayloadJson =
      sentCount !== (parsedPayload.sentCount || 0)
        ? JSON.stringify({ ...parsedPayload, sentCount })
        : job.payloadJson;

    if (shouldDeadLetter) {
      await withSqliteRetry(
        () =>
          client.outboxJob.update({
            where: { id: job.id },
            data: {
              status: 'DEAD_LETTER',
              attempts: nextAttempts,
              lastError: errMsg,
              payloadJson: updatedPayloadJson,
              updatedAt: new Date(),
            },
          }),
        'outbox-mark-dead-letter'
      );
      return {
        status: 'DEAD_LETTER',
        delivered: false,
        lastError: errMsg,
      };
    }

    const backoffDelayMs = Math.min(
      st.config.maxBackoffMs,
      st.config.backoffBaseMs * Math.pow(2, Math.max(0, nextAttempts - 1))
    );
    const nextRetryAt = new Date(Date.now() + backoffDelayMs);

    await withSqliteRetry(
      () =>
        client.outboxJob.update({
          where: { id: job.id },
          data: {
            status: 'PENDING',
            attempts: nextAttempts,
            nextRetryAt,
            lastError: errMsg,
            payloadJson: updatedPayloadJson,
            updatedAt: new Date(),
          },
        }),
      'outbox-reschedule'
    );

    return {
      status: 'PENDING',
      delivered: false,
      nextRetryAt,
      lastError: errMsg,
    };
  }
}

export async function enqueueAndTryDispatchOutbox(params: {
  channel: OutboxChannel;
  payload: WhatsAppOutboxPayload;
  sampleId?: string;
  idempotencyKey?: string;
  waitForSocketMs?: number;
}): Promise<{
  jobId: string;
  deduplicated: boolean;
  status: OutboxStatus;
  delivered: boolean;
  queued: boolean;
  messageId?: string;
  nextRetryAt?: Date;
  lastError?: string | null;
  imagesSentCount?: number;
}> {
  ensureOutboxWorkerStarted();

  const { job, deduplicated } = await enqueueOutboxJob(params);

  if (deduplicated) {
    if (job.status === 'SENT') {
      let sentImagesCount: number | undefined;
      try {
        const parsed = JSON.parse(job.payloadJson) as WhatsAppOutboxPayload;
        if (Array.isArray(parsed.items)) sentImagesCount = parsed.items.length;
      } catch {}
      return {
        jobId: job.id,
        deduplicated: true,
        status: 'SENT',
        delivered: true,
        queued: false,
        imagesSentCount: sentImagesCount,
      };
    }
    if (job.status === 'DEAD_LETTER') {
      return {
        jobId: job.id,
        deduplicated: true,
        status: 'DEAD_LETTER',
        delivered: false,
        queued: false,
        lastError: job.lastError,
      };
    }
    if (job.status === 'PROCESSING' || job.status === 'PENDING') {
      return {
        jobId: job.id,
        deduplicated: true,
        status: job.status as OutboxStatus,
        delivered: false,
        queued: true,
        nextRetryAt: job.nextRetryAt,
        lastError: job.lastError,
      };
    }
  }

  // Only attempt synchronous fast-path if job is due now (newly created or PENDING & due)
  const outcome = await dispatchSingleOutboxRecord(job, {
    isFastPath: true,
    waitForSocketMs: params.waitForSocketMs,
  });

  return {
    jobId: job.id,
    deduplicated,
    status: outcome.status,
    delivered: outcome.delivered,
    queued: outcome.status === 'PENDING' || outcome.status === 'PROCESSING',
    messageId: outcome.messageId,
    nextRetryAt: outcome.nextRetryAt,
    lastError: outcome.lastError,
    imagesSentCount: outcome.imagesSentCount,
  };
}

export async function recoverStaleProcessingJobs(): Promise<number> {
  if (!isSqlitePrimaryEnabled()) return 0;
  const st = getState();
  const client = await ensureDbReady();
  const staleCutoff = new Date(Date.now() - st.config.staleProcessingMs);

  const staleJobs = await withSqliteRetry(
    () =>
      client.outboxJob.findMany({
        where: {
          status: 'PROCESSING',
          updatedAt: { lte: staleCutoff },
        },
        take: 50,
      }),
    'outbox-find-stale'
  );

  let recovered = 0;
  const now = new Date();
  for (const job of staleJobs) {
    const nextStatus: OutboxStatus =
      job.attempts >= st.config.maxAttempts ? 'DEAD_LETTER' : 'PENDING';
    const updated = await withSqliteRetry(
      () =>
        client.outboxJob.updateMany({
          where: { id: job.id, status: 'PROCESSING', updatedAt: { lte: staleCutoff } },
          data: {
            status: nextStatus,
            nextRetryAt: now,
            lastError:
              nextStatus === 'DEAD_LETTER'
                ? job.lastError || 'Exceeded max retry attempts after stale PROCESSING recovery'
                : job.lastError || 'Recovered stale PROCESSING job after process restart',
            updatedAt: now,
          },
        }),
      'outbox-recover-stale-one'
    );
    recovered += updated.count;
  }

  return recovered;
}

export async function processOutboxOnce(): Promise<OutboxProcessSummary> {
  const st = getState();
  if (st.flushPromise) {
    return st.flushPromise;
  }

  const run = async (): Promise<OutboxProcessSummary> => {
    const summary: OutboxProcessSummary = {
      recoveredStale: 0,
      processed: 0,
      sent: 0,
      requeued: 0,
      deadLettered: 0,
    };

    if (!isSqlitePrimaryEnabled()) {
      return summary;
    }

    summary.recoveredStale = await recoverStaleProcessingJobs();

    const client = await ensureDbReady();
    const now = new Date();
    const dueJobs = await withSqliteRetry(
      () =>
        client.outboxJob.findMany({
          where: {
            status: 'PENDING',
            nextRetryAt: { lte: now },
          },
          orderBy: [{ nextRetryAt: 'asc' }, { createdAt: 'asc' }],
          take: st.config.batchSize,
        }),
      'outbox-fetch-due'
    );

    for (const job of dueJobs) {
      const outcome = await dispatchSingleOutboxRecord(job, { isFastPath: false });
      summary.processed += 1;
      if (outcome.status === 'SENT') summary.sent += 1;
      else if (outcome.status === 'DEAD_LETTER') summary.deadLettered += 1;
      else if (outcome.status === 'PENDING') summary.requeued += 1;
    }

    return summary;
  };

  st.flushPromise = run().finally(() => {
    if (getState().flushPromise === st.flushPromise) {
      getState().flushPromise = null;
    }
  });

  return st.flushPromise;
}

export function notifyOutboxWorker(): void {
  if (typeof process === 'undefined' || isBuildPhase() || process.env.LAB_LAN_CLIENT_MODE === '1') {
    return;
  }
  ensureOutboxWorkerStarted();
  void processOutboxOnce().catch((err) => {
    console.warn('[OutboxWorker] Flush notification error:', err?.message);
  });
}

export function startOutboxWorker(): void {
  const st = getState();
  if (
    st.started ||
    typeof process === 'undefined' ||
    isBuildPhase() ||
    process.env.VERCEL ||
    process.env.LAB_LAN_CLIENT_MODE === '1'
  ) {
    return;
  }

  st.started = true;

  // Recover any stale PROCESSING jobs cleanly upon startup
  void processOutboxOnce().catch((err) => {
    console.warn('[OutboxWorker] Startup recovery notice:', err?.message);
  });

  if (!st.timer) {
    st.timer = setInterval(() => {
      void processOutboxOnce().catch((err) => {
        console.warn('[OutboxWorker] Poll tick notice:', err?.message);
      });
    }, st.config.pollIntervalMs);

    if (typeof st.timer.unref === 'function') {
      st.timer.unref();
    }
  }
}

export function ensureOutboxWorkerStarted(): void {
  if (!getState().started) {
    startOutboxWorker();
  }
}

export function stopOutboxWorker(): void {
  const st = getState();
  if (st.timer) {
    clearInterval(st.timer);
    st.timer = null;
  }
  st.started = false;
}

export async function getOutboxStats(): Promise<{
  pending: number;
  processing: number;
  sent: number;
  deadLetter: number;
}> {
  if (!isSqlitePrimaryEnabled()) {
    return { pending: 0, processing: 0, sent: 0, deadLetter: 0 };
  }
  const client = await ensureDbReady();
  const [pending, processing, sent, deadLetter] = await Promise.all([
    client.outboxJob.count({ where: { status: 'PENDING' } }),
    client.outboxJob.count({ where: { status: 'PROCESSING' } }),
    client.outboxJob.count({ where: { status: 'SENT' } }),
    client.outboxJob.count({ where: { status: 'DEAD_LETTER' } }),
  ]);
  return { pending, processing, sent, deadLetter };
}
