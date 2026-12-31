import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  ensureDbReady,
  isBuildPhase,
  isSqlitePrimaryEnabled,
  recordAuditLogSql,
  updateSampleSql,
} from './repos';
import { formatReferringDoctorLabel } from './orderHelpers';
import { withSqliteRetry } from './prisma';
import { whatsappWebEngine, SendMediaResult } from './whatsappWebEngine';
import { broadcastEvent } from './networkDeviceManager';
import { writeFileAtomicDurable } from './atomicFile';

export type OutboxChannel = 'WHATSAPP_RESULT' | 'WHATSAPP_MEDIA';
export type OutboxStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'SENT'
  | 'FAILED'
  | 'DEAD_LETTER'
  | 'CANCELLED';

export interface OutboxMediaItem {
  type: 'image' | 'document';
  /** Base64 media input from callers (externalized to disk before persisting to SQLite) */
  mediaBase64: string;
  /** Optional pre-externalized safe relative path under <DATA_DIR> */
  mediaFilePath?: string;
  /** Canonical MIME type */
  mimeType?: string;
  /** Backward-compatible lowercase alias accepted from callers */
  mimetype?: string;
  caption?: string;
  fileName?: string;
}

export interface PersistedOutboxMediaItem {
  type: 'image' | 'document';
  /** Safe relative path under <DATA_DIR> (e.g. `outbox_media/<safeId>.<ext>`) */
  mediaFilePath?: string;
  /** Canonical MIME type stored in payloadJson */
  mimeType?: string;
  /** Backward-compatible lowercase alias from legacy rows */
  mimetype?: string;
  caption?: string;
  fileName?: string;
  /** Legacy inline Base64 rows created before Phase 3 externalization */
  mediaBase64?: string;
}

export type OutboxMediaInputItem = OutboxMediaItem | PersistedOutboxMediaItem;

export interface WhatsAppOutboxPayload {
  kind: OutboxChannel;
  phone: string;
  sampleId?: string;
  sampleNumber?: number | string;
  patientName?: string;
  recipientRole?: 'PATIENT' | 'DOCTOR';
  doctorName?: string;
  items: OutboxMediaInputItem[];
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

export interface OutboxJobSummary {
  id: string;
  channel: string;
  status: OutboxStatus;
  phone: string;
  patientName: string | null;
  recipientRole?: 'PATIENT' | 'DOCTOR';
  doctorName?: string | null;
  sampleId: string | null;
  sampleNumber: number | string | null;
  hasMedia: boolean;
  mediaCount: number;
  mediaFileNames: string[];
  captionPreview: string | null;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  nextRetryAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface OutboxJobCounts {
  pending: number;
  processing: number;
  sent: number;
  failed: number;
  deadLetter: number;
  cancelled: number;
  total: number;
}

export interface ListOutboxJobsOptions {
  status?: string;
  limit?: number;
  offset?: number;
}

export interface ListOutboxJobsResult {
  jobs: OutboxJobSummary[];
  counts: OutboxJobCounts;
  total: number;
  allTotal: number;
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

export const OUTBOX_MEDIA_SUBDIR = 'outbox_media';
// AUD-91: Bounded PHI retention for unreferenced media (48h) and failed/dead-letter media (7 days)
export const OUTBOX_MEDIA_ORPHAN_MAX_AGE_DAYS = 2;
export const OUTBOX_FAILED_MEDIA_TTL_DAYS = 7;
export const OUTBOX_CONNECTION_RETRY_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const ORPHAN_PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000;

const SAFE_MEDIA_FILENAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,160}$/;

const MIME_TO_EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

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
  pendingFlushRequested: boolean;
  customDispatcher: OutboxMediaDispatcher | null;
  started: boolean;
  lastOrphanPruneAt: number;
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
      pendingFlushRequested: false,
      customDispatcher: null,
      started: false,
      lastOrphanPruneAt: 0,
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
  st.lastOrphanPruneAt = 0;
}

export function registerOutboxDispatcher(dispatcher: OutboxMediaDispatcher | null): void {
  getState().customDispatcher = dispatcher;
}

// ---------------------------------------------------------------------------
// Data Directory, Externalized Media Storage & Path Traversal Guards
// ---------------------------------------------------------------------------

export function resolveOutboxDataDir(): string {
  if (process.env.LABRYO_DATA_DIR && process.env.LABRYO_DATA_DIR.trim()) {
    return path.resolve(process.env.LABRYO_DATA_DIR.trim());
  }
  if (process.env.VERCEL) {
    return path.join('/tmp', 'labryo_data');
  }
  return path.resolve(
    process.cwd().includes('apps')
      ? process.cwd()
      : path.join(process.cwd(), 'apps', 'web'),
    'data'
  );
}

export function resolveOutboxMediaDir(): string {
  return path.join(resolveOutboxDataDir(), OUTBOX_MEDIA_SUBDIR);
}

/**
 * Strictly validates and resolves a mediaFilePath so it can ONLY point to a
 * direct regular file inside `<DATA_DIR>/outbox_media/`.
 * Rejects `..`, null bytes, nested subdirectories, drive/UNC escapes, and symlinks.
 */
export function resolveSafeOutboxMediaPath(mediaFilePath: string | null | undefined): string | null {
  if (typeof mediaFilePath !== 'string') return null;
  const raw = mediaFilePath.trim();
  if (!raw || raw.includes('\0') || raw.includes('..')) {
    return null;
  }

  const mediaDir = path.resolve(resolveOutboxMediaDir());
  const mediaDirPrefix = mediaDir.endsWith(path.sep) ? mediaDir : `${mediaDir}${path.sep}`;

  let candidate: string;
  if (path.isAbsolute(raw)) {
    candidate = path.resolve(raw);
  } else {
    const normalizedRel = raw.replace(/\\/g, '/').replace(/^\.\/+/, '');
    const stripped = normalizedRel.startsWith(`${OUTBOX_MEDIA_SUBDIR}/`)
      ? normalizedRel.slice(OUTBOX_MEDIA_SUBDIR.length + 1)
      : normalizedRel;
    if (!stripped || stripped.includes('/') || stripped.includes('\\')) {
      return null;
    }
    candidate = path.resolve(mediaDir, stripped);
  }

  // Must be a direct child of mediaDir (no nested directories, no escapes)
  const resolvedParent = path.dirname(candidate);
  const sameDir =
    process.platform === 'win32'
      ? resolvedParent.toLowerCase() === mediaDir.toLowerCase()
      : resolvedParent === mediaDir;
  if (!sameDir) {
    return null;
  }

  const startsInside =
    process.platform === 'win32'
      ? candidate.toLowerCase().startsWith(mediaDirPrefix.toLowerCase())
      : candidate.startsWith(mediaDirPrefix);
  if (!startsInside) {
    return null;
  }

  const baseName = path.basename(candidate);
  if (!SAFE_MEDIA_FILENAME_RE.test(baseName)) {
    return null;
  }

  // Guard against symlink escape when file already exists on disk
  try {
    const stat = fs.lstatSync(candidate);
    if (stat.isSymbolicLink() || stat.isDirectory()) {
      return null;
    }
  } catch (err: any) {
    if (err?.code !== 'ENOENT') {
      return null;
    }
  }

  return candidate;
}

function detectMimeFromBuffer(buf: Buffer, fallbackType: 'image' | 'document'): string {
  if (buf.length >= 4) {
    if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) {
      return 'application/pdf';
    }
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return 'image/jpeg';
    }
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return 'image/png';
    }
    if (
      buf.length >= 12 &&
      buf.toString('ascii', 0, 4) === 'RIFF' &&
      buf.toString('ascii', 8, 12) === 'WEBP'
    ) {
      return 'image/webp';
    }
  }
  return fallbackType === 'document' ? 'application/pdf' : 'image/jpeg';
}

function decodeBase64MediaInput(
  raw: string | Buffer,
  explicitMime?: string,
  fallbackType: 'image' | 'document' = 'image'
): { buffer: Buffer; mimeType: string; ext: string } {
  let detectedMime = (explicitMime || '').trim().toLowerCase();
  let buffer: Buffer;

  if (Buffer.isBuffer(raw)) {
    buffer = raw;
  } else {
    const trimmed = String(raw || '').trim();
    if (!trimmed) {
      throw new Error('بيانات ملف النتيجة غير صالحة.');
    }
    const dataUriMatch = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,/i.exec(trimmed);
    if (dataUriMatch) {
      if (!detectedMime) {
        detectedMime = dataUriMatch[1].toLowerCase();
      }
      buffer = Buffer.from(trimmed.slice(dataUriMatch[0].length), 'base64');
    } else if (trimmed.startsWith('data:') && trimmed.includes(',')) {
      buffer = Buffer.from(trimmed.slice(trimmed.indexOf(',') + 1), 'base64');
    } else {
      buffer = Buffer.from(trimmed, 'base64');
    }
  }

  if (!buffer || buffer.length === 0) {
    throw new Error('بيانات ملف النتيجة غير صالحة.');
  }

  if (!detectedMime) {
    detectedMime = detectMimeFromBuffer(buffer, fallbackType);
  }
  const ext =
    MIME_TO_EXT[detectedMime] || (fallbackType === 'document' ? 'pdf' : 'bin');

  return { buffer, mimeType: detectedMime, ext };
}

function writeOutboxMediaAtomically(
  buffer: Buffer,
  ext: string
): { mediaFilePath: string; absolutePath: string } {
  const mediaDir = resolveOutboxMediaDir();
  fs.mkdirSync(mediaDir, { recursive: true });

  const safeExt = /^[a-z0-9]{1,8}$/i.test(ext) ? ext.toLowerCase() : 'bin';
  const safeId = `obx_${Date.now().toString(36)}_${crypto.randomBytes(8).toString('hex')}`;
  const fileName = `${safeId}.${safeExt}`;
  const relPath = `${OUTBOX_MEDIA_SUBDIR}/${fileName}`;
  const targetPath = resolveSafeOutboxMediaPath(relPath);
  if (!targetPath) {
    throw new Error('تعذر إنشاء مسار آمن لحفظ وسائط الصادر.');
  }

  writeFileAtomicDurable(targetPath, buffer);

  return { mediaFilePath: relPath, absolutePath: targetPath };
}

function deleteOutboxMediaFileSafe(mediaFilePath: string | null | undefined): boolean {
  if (!mediaFilePath) return false;
  try {
    const safeAbs = resolveSafeOutboxMediaPath(mediaFilePath);
    if (!safeAbs) return false;
    if (fs.existsSync(safeAbs)) {
      fs.unlinkSync(safeAbs);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function deletePayloadMediaFilesSafe(payload: WhatsAppOutboxPayload | null | undefined): number {
  if (!payload || !Array.isArray(payload.items)) return 0;
  let removed = 0;
  for (const item of payload.items) {
    if (item?.mediaFilePath && deleteOutboxMediaFileSafe(item.mediaFilePath)) {
      removed += 1;
    }
  }
  return removed;
}

function externalizePayloadMedia(payload: WhatsAppOutboxPayload): {
  externalizedPayload: WhatsAppOutboxPayload;
  createdFiles: string[];
} {
  const createdFiles: string[] = [];
  const items = Array.isArray(payload.items) ? payload.items : [];
  const externalizedItems: PersistedOutboxMediaItem[] = [];

  try {
    for (const item of items) {
      const explicitMime = item.mimeType || item.mimetype;
      if (item.mediaBase64 && item.mediaBase64.length > 0) {
        const { buffer, mimeType, ext } = decodeBase64MediaInput(
          item.mediaBase64,
          explicitMime,
          item.type
        );
        const stored = writeOutboxMediaAtomically(buffer, ext);
        createdFiles.push(stored.mediaFilePath);
        externalizedItems.push({
          type: item.type,
          mediaFilePath: stored.mediaFilePath,
          mimeType,
          fileName: item.fileName,
          caption: item.caption,
        });
      } else if (item.mediaFilePath) {
        const safeAbs = resolveSafeOutboxMediaPath(item.mediaFilePath);
        if (!safeAbs) {
          throw new Error('مسار ملف وسائط الصادر غير صالح.');
        }
        externalizedItems.push({
          type: item.type,
          mediaFilePath: `${OUTBOX_MEDIA_SUBDIR}/${path.basename(safeAbs)}`,
          mimeType: explicitMime || (item.type === 'document' ? 'application/pdf' : 'image/jpeg'),
          fileName: item.fileName,
          caption: item.caption,
        });
      } else {
        externalizedItems.push({
          type: item.type,
          mimeType: explicitMime,
          fileName: item.fileName,
          caption: item.caption,
        });
      }
    }
  } catch (err) {
    for (const rel of createdFiles) {
      deleteOutboxMediaFileSafe(rel);
    }
    throw err;
  }

  return {
    externalizedPayload: {
      ...payload,
      items: externalizedItems,
    },
    createdFiles,
  };
}

function stripInlineBase64FromPayload(payload: WhatsAppOutboxPayload, dropMediaPaths = false): WhatsAppOutboxPayload {
  return {
    ...payload,
    items: (Array.isArray(payload.items) ? payload.items : []).map((it) => ({
      type: it.type,
      ...(dropMediaPaths ? {} : it.mediaFilePath ? { mediaFilePath: it.mediaFilePath } : {}),
      mimeType: it.mimeType || it.mimetype,
      fileName: it.fileName,
      caption: it.caption,
    })),
  };
}

/**
 * Prunes orphaned files inside `<DATA_DIR>/outbox_media/` that are NOT referenced
 * by any active (PENDING / PROCESSING / FAILED / DEAD_LETTER) OutboxJob and are
 * older than `maxAgeDays` (default: 30 days). Also cleans stale `.tmp` files (> 1 day).
 */
export async function pruneOrphanedOutboxMediaFiles(options?: {
  maxAgeDays?: number;
  nowMs?: number;
}): Promise<{ scanned: number; deleted: number; skippedActive: number }> {
  const mediaDir = resolveOutboxMediaDir();
  if (!fs.existsSync(mediaDir)) {
    return { scanned: 0, deleted: 0, skippedActive: 0 };
  }

  const nowMs =
    typeof options?.nowMs === 'number' && Number.isFinite(options.nowMs)
      ? options.nowMs
      : Date.now();
  const maxAgeDays = Math.max(
    1,
    Math.trunc(options?.maxAgeDays ?? OUTBOX_MEDIA_ORPHAN_MAX_AGE_DAYS)
  );
  const cutoffMs = nowMs - maxAgeDays * DAY_MS;
  const failedMediaCutoffMs = nowMs - OUTBOX_FAILED_MEDIA_TTL_DAYS * DAY_MS;
  const tmpCutoffMs = nowMs - DAY_MS;

  const activeFileNames = new Set<string>();
  const expiredFailedFileNames = new Set<string>();
  if (isSqlitePrimaryEnabled()) {
    try {
      const client = await ensureDbReady();
      const activeRows = await withSqliteRetry(
        () =>
          client.outboxJob.findMany({
            where: {
              status: { in: ['PENDING', 'PROCESSING', 'FAILED', 'DEAD_LETTER'] },
            },
            select: { status: true, updatedAt: true, payloadJson: true },
          }),
        'outbox-orphan-prune-active-scan'
      );
      for (const row of activeRows) {
        try {
          const parsed = JSON.parse(row.payloadJson) as WhatsAppOutboxPayload;
          const isFailedOrDead = row.status === 'FAILED' || row.status === 'DEAD_LETTER';
          const rowUpdatedMs = row.updatedAt ? new Date(row.updatedAt).getTime() : nowMs;
          const isExpiredFailed = isFailedOrDead && Number.isFinite(rowUpdatedMs) && rowUpdatedMs < failedMediaCutoffMs;
          if (Array.isArray(parsed?.items)) {
            for (const it of parsed.items) {
              if (it?.mediaFilePath) {
                const safeAbs = resolveSafeOutboxMediaPath(it.mediaFilePath);
                if (safeAbs) {
                  const base = path.basename(safeAbs).toLowerCase();
                  if (isExpiredFailed) {
                    expiredFailedFileNames.add(base);
                  } else {
                    activeFileNames.add(base);
                  }
                }
              }
            }
          }
        } catch {}
      }
    } catch (err: any) {
      console.warn('[OutboxWorker] Orphan prune active lookup skipped:', err?.message);
      return { scanned: 0, deleted: 0, skippedActive: 0 };
    }
  }

  let scanned = 0;
  let deleted = 0;
  let skippedActive = 0;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(mediaDir, { withFileTypes: true });
  } catch {
    return { scanned: 0, deleted: 0, skippedActive: 0 };
  }

  for (const entry of entries) {
    if (!entry.isFile() || entry.isSymbolicLink()) continue;
    scanned += 1;

    const fullPath = path.join(mediaDir, entry.name);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(fullPath);
      if (!stat.isFile() || stat.isSymbolicLink()) continue;
    } catch {
      continue;
    }

    if (entry.name.endsWith('.tmp')) {
      if (stat.mtimeMs < tmpCutoffMs) {
        try {
          fs.unlinkSync(fullPath);
          deleted += 1;
        } catch {}
      }
      continue;
    }

    const lowerName = entry.name.toLowerCase();
    if (activeFileNames.has(lowerName)) {
      skippedActive += 1;
      continue;
    }

    // AUD-91: Delete expired FAILED/DEAD_LETTER media (> 7 days) OR unreferenced orphans (> 48h)
    if (expiredFailedFileNames.has(lowerName) || stat.mtimeMs < cutoffMs) {
      try {
        fs.unlinkSync(fullPath);
        deleted += 1;
      } catch {}
    }
  }

  return { scanned, deleted, skippedActive };
}

// ---------------------------------------------------------------------------
// Phone Normalization & Idempotency
// ---------------------------------------------------------------------------

function convertArabicDigitsToLatin(input: string): string {
  return String(input || '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export function normalizeAndValidateOutboxPhone(rawPhone: string): string {
  const latin = convertArabicDigitsToLatin(rawPhone).trim();
  if (!latin) {
    throw new Error('رقم هاتف المريض غير صالح؛ يرجى إدخال رقم هاتف صحيح.');
  }
  // Reject letters or unexpected control chars when explicitly validating user input
  if (/[a-zA-Z\u0600-\u06FF]/.test(latin)) {
    throw new Error('رقم هاتف المريض يجب أن يحتوي على أرقام فقط.');
  }

  let digits = latin.replace(/[^0-9]/g, '');
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.startsWith('07') && digits.length === 11) {
    digits = '964' + digits.slice(1);
  } else if (digits.startsWith('7') && digits.length === 10) {
    digits = '964' + digits;
  }

  if (digits.length < 8 || digits.length > 15) {
    throw new Error('رقم هاتف المريض غير صالح؛ يجب أن يتكون من 8 إلى 15 رقماً.');
  }

  return digits;
}

export function computeOutboxIdempotencyKey(params: {
  channel: OutboxChannel;
  phone: string;
  sampleId?: string;
  recipientRole?: 'PATIENT' | 'DOCTOR';
  items: OutboxMediaInputItem[];
}): string {
  const hash = crypto.createHash('sha256');
  const roleSuffix = params.recipientRole === 'DOCTOR' ? ':DOCTOR' : '';
  hash.update(`${params.channel}:${params.phone}:${params.sampleId || ''}${roleSuffix}`);
  for (const item of params.items) {
    hash.update(`:${item.type}:${item.fileName || ''}:${item.caption || ''}:`);
    if (item.mediaBase64) {
      hash.update(crypto.createHash('sha256').update(item.mediaBase64).digest('hex'));
    } else if (item.mediaFilePath) {
      hash.update(`file:${item.mediaFilePath}`);
    }
  }
  return hash.digest('hex');
}

export function isPermanentDispatchError(err: any): boolean {
  if (err?.permanent === true) return true;
  const msg = String(err?.message || '');
  if (!msg) return false;
  return (
    msg.includes('رقم هاتف المريض غير صالح') ||
    msg.includes('غير مسجل في واتساب') ||
    msg.includes('بيانات ملف النتيجة غير صالحة') ||
    msg.includes('نوع الوسائط غير مدعوم') ||
    msg.includes('يتجاوز الحد المسموح') ||
    msg.includes('مسار ملف وسائط الصادر غير صالح') ||
    msg.includes('ملف وسائط التقرير غير موجود على القرص')
  );
}

const TRANSIENT_CONNECTION_STATUS_CODES = new Set([408, 428, 500, 502, 503, 504]);

export function isTransientConnectionError(err: any): boolean {
  if (!err) return false;
  if (isPermanentDispatchError(err)) return false;

  const numericCandidates = [
    err?.output?.statusCode,
    err?.statusCode,
    err?.status,
    err?.data,
    err?.data?.statusCode,
  ];
  for (const candidate of numericCandidates) {
    const num = Number(candidate);
    if (Number.isInteger(num) && TRANSIENT_CONNECTION_STATUS_CODES.has(num)) {
      return true;
    }
  }

  const rawText =
    typeof err === 'string'
      ? err
      : `${String(err?.message || '')} ${String(err?.code || '')}`;
  const lower = rawText.toLowerCase();
  if (!lower.trim()) return false;

  return (
    lower.includes('جلسة واتساب ويب غير متصلة') ||
    lower.includes('connection closed') ||
    lower.includes('connection was lost') ||
    lower.includes('connection terminated') ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('etimedout') ||
    lower.includes('enotfound') ||
    lower.includes('eai_again') ||
    lower.includes('econnreset') ||
    lower.includes('econnrefused') ||
    lower.includes('enetunreach') ||
    lower.includes('ehostunreach') ||
    lower.includes('socket') ||
    lower.includes('stream errored') ||
    lower.includes('media upload failed') ||
    lower.includes('temporary socket') ||
    lower.includes('websocket') ||
    lower.includes('disconnected') ||
    lower.includes('not connected')
  );
}

function normalizeBufferToBase64(input: Buffer | string): string {
  if (typeof input === 'string') return input;
  return input.toString('base64');
}

export function toOutboxMediaBase64(mediaBuffer: Buffer | string): string {
  return normalizeBufferToBase64(mediaBuffer);
}

function isRetryableExistingStatus(status: string | null | undefined): boolean {
  return status === 'DEAD_LETTER' || status === 'FAILED' || status === 'CANCELLED';
}

// ---------------------------------------------------------------------------
// Enqueue & Dispatch
// ---------------------------------------------------------------------------

export async function enqueueOutboxJob(params: {
  channel: OutboxChannel;
  payload: WhatsAppOutboxPayload;
  sampleId?: string;
  idempotencyKey?: string;
  allowResend?: boolean;
}): Promise<{ job: OutboxJobRecord; deduplicated: boolean }> {
  const client = await ensureDbReady();
  const baseKey =
    params.idempotencyKey?.trim() ||
    computeOutboxIdempotencyKey({
      channel: params.channel,
      phone: params.payload.phone,
      sampleId: params.sampleId ?? params.payload.sampleId,
      recipientRole: params.payload.recipientRole,
      items: params.payload.items,
    });
  let key = baseKey;
  const effectiveSampleId = params.sampleId ?? params.payload.sampleId ?? null;

  let existing: OutboxJobRecord | null = null;
  if (baseKey) {
    existing = await withSqliteRetry(
      () => client.outboxJob.findUnique({ where: { idempotencyKey: baseKey } }),
      'outbox-idempotency-find'
    );
    if (existing && !isRetryableExistingStatus(existing.status)) {
      if (params.allowResend && existing.status === 'SENT') {
        // Explicit operator resend: allow sending identical deterministic media (e.g. report images)
        // again as a fresh OutboxJob while still preventing duplicate concurrent clicks if an
        // identical resend is already PENDING or PROCESSING right now.
        const resendPrefix = `${baseKey}:resend:`;
        const activeJobs = await withSqliteRetry(
          () =>
            client.outboxJob.findMany({
              where: {
                status: { in: ['PENDING', 'PROCESSING'] },
                channel: params.channel,
                ...(effectiveSampleId ? { sampleId: effectiveSampleId } : {}),
              },
              orderBy: { createdAt: 'desc' },
              take: 25,
            }),
          'outbox-resend-inflight-find'
        );
        const inFlightResend = activeJobs.find(
          (row) => typeof row.idempotencyKey === 'string' && row.idempotencyKey.startsWith(resendPrefix)
        );
        if (inFlightResend) {
          return { job: inFlightResend, deduplicated: true };
        }
        key = `${resendPrefix}${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
        existing = null;
      } else {
        return { job: existing, deduplicated: true };
      }
    }
  }

  // Externalize any inline Base64 media to <DATA_DIR>/outbox_media/<safeId>.<ext>
  const { externalizedPayload, createdFiles } = externalizePayloadMedia({
    ...params.payload,
    sentCount: 0,
  });
  const payloadJson = JSON.stringify(externalizedPayload);

  // If an existing DEAD_LETTER / FAILED / CANCELLED job shares this idempotencyKey,
  // cleanly reset & re-enqueue it instead of permanently blocking resends!
  if (existing && isRetryableExistingStatus(existing.status)) {
    let previousPayload: WhatsAppOutboxPayload | null = null;
    try {
      previousPayload = JSON.parse(existing.payloadJson) as WhatsAppOutboxPayload;
    } catch {}

    try {
      const now = new Date();
      const resetJob = await withSqliteRetry(
        () =>
          client.outboxJob.update({
            where: { id: existing!.id },
            data: {
              channel: params.channel,
              payloadJson,
              status: 'PENDING',
              attempts: 0,
              nextRetryAt: now,
              lastError: null,
              sampleId: params.sampleId ?? params.payload.sampleId ?? existing!.sampleId ?? null,
              updatedAt: now,
            },
          }),
        'outbox-reenqueue-dead-letter'
      );

      // Delete old media files that are no longer referenced by the reset job
      if (previousPayload) {
        const newPaths = new Set(
          externalizedPayload.items.map((it) => it.mediaFilePath).filter(Boolean)
        );
        for (const oldItem of previousPayload.items || []) {
          if (oldItem?.mediaFilePath && !newPaths.has(oldItem.mediaFilePath)) {
            deleteOutboxMediaFileSafe(oldItem.mediaFilePath);
          }
        }
      }

      return { job: resetJob, deduplicated: false };
    } catch (err) {
      for (const rel of createdFiles) {
        deleteOutboxMediaFileSafe(rel);
      }
      throw err;
    }
  }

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
      const raceExisting = await withSqliteRetry(
        () => client.outboxJob.findUnique({ where: { idempotencyKey: key } }),
        'outbox-idempotency-race-find'
      );
      if (raceExisting) {
        if (isRetryableExistingStatus(raceExisting.status)) {
          const now = new Date();
          const resetJob = await withSqliteRetry(
            () =>
              client.outboxJob.update({
                where: { id: raceExisting.id },
                data: {
                  channel: params.channel,
                  payloadJson,
                  status: 'PENDING',
                  attempts: 0,
                  nextRetryAt: now,
                  lastError: null,
                  sampleId:
                    params.sampleId ?? params.payload.sampleId ?? raceExisting.sampleId ?? null,
                  updatedAt: now,
                },
              }),
            'outbox-reenqueue-race'
          );
          return { job: resetJob, deduplicated: false };
        }
        for (const rel of createdFiles) {
          deleteOutboxMediaFileSafe(rel);
        }
        return { job: raceExisting, deduplicated: true };
      }
    }
    for (const rel of createdFiles) {
      deleteOutboxMediaFileSafe(rel);
    }
    throw err;
  }
}

function loadItemMediaBuffer(item: OutboxMediaInputItem): {
  mediaBuffer: Buffer | string;
  mimeType?: string;
} {
  const mimeType = item.mimeType || item.mimetype;

  if (item.mediaFilePath) {
    const safeAbs = resolveSafeOutboxMediaPath(item.mediaFilePath);
    if (!safeAbs) {
      const err: any = new Error('مسار ملف وسائط الصادر غير صالح أو محظور.');
      err.permanent = true;
      throw err;
    }
    if (fs.existsSync(safeAbs)) {
      const buf = fs.readFileSync(safeAbs);
      if (buf.length === 0) {
        const err: any = new Error('بيانات ملف النتيجة غير صالحة.');
        err.permanent = true;
        throw err;
      }
      return { mediaBuffer: buf, mimeType };
    }
    // Backward-compatible fallback if inline Base64 also exists on row
    if (item.mediaBase64 && item.mediaBase64.length > 0) {
      return { mediaBuffer: item.mediaBase64, mimeType };
    }
    const err: any = new Error('ملف وسائط التقرير غير موجود على القرص، يرجى إعادة إرسال النتيجة.');
    err.permanent = true;
    throw err;
  }

  // Legacy inline Base64 support
  if (item.mediaBase64 && item.mediaBase64.length > 0) {
    return { mediaBuffer: item.mediaBase64, mimeType };
  }

  const err: any = new Error('بيانات ملف النتيجة غير صالحة.');
  err.permanent = true;
  throw err;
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

  const createdAtMs =
    job.createdAt instanceof Date
      ? job.createdAt.getTime()
      : new Date(job.createdAt).getTime();
  const jobAgeMs = Number.isFinite(createdAtMs) ? Math.max(0, Date.now() - createdAtMs) : 0;

  let waitMs: number;
  if (typeof options?.waitForSocketMs === 'number') {
    waitMs = options.waitForSocketMs;
  } else if (st.customDispatcher) {
    waitMs = 0;
  } else if (options?.isFastPath) {
    const waSt = whatsappWebEngine.getStatus();
    waitMs = waSt.connected || (waSt.hasSavedSession && !waSt.conflictBlocked) ? 10000 : 0;
  } else {
    waitMs = whatsappWebEngine.isTransportReady() ? 3000 : 0;
  }

  // Connection-aware deferral for background polls so queued jobs never burn
  // fatal attempts and die as DEAD_LETTER while WhatsApp Web is offline/reconnecting.
  if (!options?.isFastPath && !st.customDispatcher && !whatsappWebEngine.isTransportReady()) {
    const waSt = whatsappWebEngine.getStatus();
    if (waSt.hasSavedSession && !waSt.conflictBlocked) {
      void whatsappWebEngine.wakeIfNeeded('outbox-poll').catch(() => {});
    }
    if (jobAgeMs < OUTBOX_CONNECTION_RETRY_MAX_AGE_MS) {
      const nextRetryAt = new Date(Date.now() + 15000);
      const lastError = waSt.conflictBlocked
        ? 'تعارض في جلسة واتساب ويب (440) — بانتظار حل التعارض أو المشاركة المباشرة.'
        : 'في انتظار استعادة اتصال واتساب ويب تلقائياً...';
      await withSqliteRetry(
        () =>
          client.outboxJob.update({
            where: { id: job.id },
            data: {
              status: 'PENDING',
              nextRetryAt,
              lastError,
              updatedAt: new Date(),
            },
          }),
        'outbox-defer-offline'
      );
      return {
        status: 'PENDING',
        delivered: false,
        nextRetryAt,
        lastError,
      };
    }
  }

  let sentCount = Math.max(0, Number(parsedPayload.sentCount || 0));
  let lastMessageId: string | undefined;

  try {
    for (let i = sentCount; i < items.length; i++) {
      const item = items[i];
      const loaded = loadItemMediaBuffer(item);
      const res = await dispatcher({
        phone: parsedPayload.phone,
        type: item.type,
        mediaBuffer: loaded.mediaBuffer,
        caption: item.caption,
        fileName: item.fileName,
        mimetype: loaded.mimeType,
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

    // Strip any legacy inline Base64 blobs once sent and persist final sentCount
    const cleanedSentPayload = stripInlineBase64FromPayload(
      { ...parsedPayload, sentCount },
      false
    );
    const finalPayloadJson = JSON.stringify(cleanedSentPayload);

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

    // Safely delete externalized media files once job reaches SENT
    try {
      deletePayloadMediaFilesSafe(parsedPayload);
    } catch {}

    if (!options?.isFastPath) {
      if (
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
      } else if (
        parsedPayload.kind === 'WHATSAPP_RESULT' &&
        parsedPayload.recipientRole === 'DOCTOR' &&
        parsedPayload.sampleId
      ) {
        try {
          const docLabel = formatReferringDoctorLabel(parsedPayload.doctorName);
          await recordAuditLogSql({
            action: 'DOCTOR_RESULT_SENT',
            entity: 'SAMPLE',
            entityId: parsedPayload.sampleId,
            details: `إرسال مجدول (Outbox) لتقرير العينة #${parsedPayload.sampleNumber ?? parsedPayload.sampleId} (${parsedPayload.patientName || 'المريض'}) عبر واتساب إلى الطبيب المحيل ${docLabel} (${parsedPayload.phone}) — ${items.length} مرفق بدون تغيير حالة تسليم المريض`,
          });
        } catch (auditErr: any) {
          console.warn('[OutboxWorker] Failed to record DOCTOR_RESULT_SENT audit log after background send:', auditErr?.message);
        }
      }
      try {
        broadcastEvent('SYSTEM', 'UPDATE', 'whatsapp_outbox', {
          jobId: job.id,
          status: 'SENT',
          sampleNumber: parsedPayload.sampleNumber ?? null,
        });
      } catch {}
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
    const permanent = isPermanentDispatchError(err);
    const transientConn = !st.customDispatcher && !permanent && isTransientConnectionError(err);

    const updatedPayloadJson =
      sentCount !== (parsedPayload.sentCount || 0)
        ? JSON.stringify({ ...parsedPayload, sentCount })
        : job.payloadJson;

    const currentJobAgeMs = Number.isFinite(createdAtMs)
      ? Math.max(0, Date.now() - createdAtMs)
      : 0;

    if (transientConn && currentJobAgeMs < OUTBOX_CONNECTION_RETRY_MAX_AGE_MS) {
      const jitterFactor = 0.85 + Math.random() * 0.3;
      const transientDelayMs = options?.isFastPath
        ? 5000
        : Math.min(120_000, Math.round(15_000 * jitterFactor));
      const nextRetryAt = new Date(Date.now() + transientDelayMs);

      await withSqliteRetry(
        () =>
          client.outboxJob.update({
            where: { id: job.id },
            data: {
              status: 'PENDING',
              attempts: job.attempts,
              nextRetryAt,
              lastError: errMsg,
              payloadJson: updatedPayloadJson,
              updatedAt: new Date(),
            },
          }),
        'outbox-reschedule-transient'
      );

      void whatsappWebEngine.wakeIfNeeded('outbox-transient-error').catch(() => {});

      return {
        status: 'PENDING',
        delivered: false,
        nextRetryAt,
        lastError: errMsg,
      };
    }

    const nextAttempts = job.attempts + 1;
    const exhausted = nextAttempts >= st.config.maxAttempts;
    const shouldDeadLetter = permanent || exhausted;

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
      try {
        broadcastEvent('SYSTEM', 'UPDATE', 'whatsapp_outbox', {
          jobId: job.id,
          status: 'DEAD_LETTER',
          sampleNumber: parsedPayload.sampleNumber ?? null,
          permanent,
        });
      } catch {}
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
  allowResend?: boolean;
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

  // Attempt synchronous fast-path for newly created or re-enqueued PENDING job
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

// ---------------------------------------------------------------------------
// Outbox Monitor SQL Helpers (List, Retry / Edit-Phone, Cancel)
// ---------------------------------------------------------------------------

function normalizeOutboxStatus(raw: string): OutboxStatus {
  const upper = String(raw || '').toUpperCase();
  if (
    upper === 'PENDING' ||
    upper === 'PROCESSING' ||
    upper === 'SENT' ||
    upper === 'FAILED' ||
    upper === 'DEAD_LETTER' ||
    upper === 'CANCELLED'
  ) {
    return upper;
  }
  return 'PENDING';
}

function summarizeOutboxJobRecord(
  job: OutboxJobRecord,
  maxAttempts: number,
  sampleMeta?: { sampleNumber?: number | string | null; patientName?: string | null }
): OutboxJobSummary {
  let phone = '';
  let patientName: string | null = null;
  let recipientRole: 'PATIENT' | 'DOCTOR' = 'PATIENT';
  let doctorName: string | null = null;
  let sampleNumber: number | string | null = null;
  let sampleId: string | null = job.sampleId || null;
  let hasMedia = false;
  let mediaCount = 0;
  let mediaFileNames: string[] = [];
  let captionPreview: string | null = null;

  try {
    const parsed = JSON.parse(job.payloadJson) as WhatsAppOutboxPayload;
    if (parsed && typeof parsed === 'object') {
      phone = typeof parsed.phone === 'string' ? parsed.phone : '';
      patientName =
        typeof parsed.patientName === 'string' && parsed.patientName.trim()
          ? parsed.patientName.trim()
          : null;
      if (parsed.recipientRole === 'DOCTOR') {
        recipientRole = 'DOCTOR';
      }
      doctorName =
        typeof parsed.doctorName === 'string' && parsed.doctorName.trim()
          ? parsed.doctorName.trim()
          : null;
      sampleNumber =
        parsed.sampleNumber !== undefined && parsed.sampleNumber !== null
          ? parsed.sampleNumber
          : null;
      if (!sampleId && typeof parsed.sampleId === 'string' && parsed.sampleId.trim()) {
        sampleId = parsed.sampleId.trim();
      }
      if (Array.isArray(parsed.items)) {
        mediaCount = parsed.items.length;
        hasMedia = parsed.items.some((it) =>
          Boolean(it?.mediaFilePath || (it?.mediaBase64 && it.mediaBase64.length > 0))
        );
        mediaFileNames = parsed.items
          .map((it) => (typeof it?.fileName === 'string' ? it.fileName : ''))
          .filter(Boolean)
          .slice(0, 5);
        const firstCaption = parsed.items.find((it) => typeof it?.caption === 'string' && it.caption.trim())?.caption;
        if (firstCaption) {
          captionPreview = firstCaption.trim().slice(0, 140);
        }
      }
    }
  } catch {}

  if (!patientName && sampleMeta?.patientName) {
    patientName = sampleMeta.patientName;
  }
  if ((sampleNumber === null || sampleNumber === '') && sampleMeta?.sampleNumber != null) {
    sampleNumber = sampleMeta.sampleNumber;
  }

  return {
    id: job.id,
    channel: job.channel,
    status: normalizeOutboxStatus(job.status),
    phone,
    patientName,
    recipientRole,
    doctorName,
    sampleId,
    sampleNumber,
    hasMedia,
    mediaCount,
    mediaFileNames,
    captionPreview,
    attempts: Number(job.attempts || 0),
    maxAttempts,
    lastError: job.lastError ?? null,
    nextRetryAt:
      job.nextRetryAt instanceof Date
        ? job.nextRetryAt.toISOString()
        : new Date(job.nextRetryAt).toISOString(),
    createdAt:
      job.createdAt instanceof Date
        ? job.createdAt.toISOString()
        : new Date(job.createdAt).toISOString(),
    updatedAt:
      job.updatedAt instanceof Date
        ? job.updatedAt.toISOString()
        : new Date(job.updatedAt).toISOString(),
  };
}

function buildStatusWhereFilter(status?: string): Record<string, any> | undefined {
  if (!status) return undefined;
  const trimmed = status.trim().toUpperCase();
  if (!trimmed || trimmed === 'ALL') return undefined;

  const valid = new Set(['PENDING', 'PROCESSING', 'SENT', 'FAILED', 'DEAD_LETTER', 'CANCELLED']);
  const parts = trimmed
    .split(',')
    .map((s) => s.trim())
    .filter((s) => valid.has(s));

  if (parts.length === 0) return undefined;
  if (parts.length === 1) return { status: parts[0] };
  return { status: { in: parts } };
}

export async function listOutboxJobsSql(
  opts: ListOutboxJobsOptions = {}
): Promise<ListOutboxJobsResult> {
  const emptyCounts: OutboxJobCounts = {
    pending: 0,
    processing: 0,
    sent: 0,
    failed: 0,
    deadLetter: 0,
    cancelled: 0,
    total: 0,
  };

  if (!isSqlitePrimaryEnabled()) {
    return { jobs: [], counts: emptyCounts, total: 0, allTotal: 0 };
  }

  const client = await ensureDbReady();
  const limit = Math.max(1, Math.min(200, Math.trunc(Number(opts.limit ?? 50) || 50)));
  const offset = Math.max(0, Math.trunc(Number(opts.offset ?? 0) || 0));
  const where = buildStatusWhereFilter(opts.status);

  const [rows, filteredTotal, grouped] = await Promise.all([
    withSqliteRetry(
      () =>
        client.outboxJob.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }],
          take: limit,
          skip: offset,
        }),
      'outbox-list-jobs'
    ),
    withSqliteRetry(
      () => client.outboxJob.count({ where }),
      'outbox-count-filtered'
    ),
    withSqliteRetry(
      () =>
        client.outboxJob.groupBy({
          by: ['status'],
          _count: { _all: true },
        }),
      'outbox-group-counts'
    ),
  ]);

  const counts: OutboxJobCounts = { ...emptyCounts };
  for (const grp of grouped) {
    const n = Number(grp._count?._all || 0);
    counts.total += n;
    switch (String(grp.status || '').toUpperCase()) {
      case 'PENDING':
        counts.pending += n;
        break;
      case 'PROCESSING':
        counts.processing += n;
        break;
      case 'SENT':
        counts.sent += n;
        break;
      case 'FAILED':
        counts.failed += n;
        break;
      case 'DEAD_LETTER':
        counts.deadLetter += n;
        break;
      case 'CANCELLED':
        counts.cancelled += n;
        break;
      default:
        break;
    }
  }

  const maxAttempts = getState().config.maxAttempts;

  // Optionally enrich missing patientName / sampleNumber from Sample table in a single batched query
  const missingSampleIds = new Set<string>();
  for (const row of rows) {
    if (!row.sampleId) continue;
    try {
      const parsed = JSON.parse(row.payloadJson) as WhatsAppOutboxPayload;
      if (!parsed?.patientName || parsed?.sampleNumber == null) {
        missingSampleIds.add(row.sampleId);
      }
    } catch {
      missingSampleIds.add(row.sampleId);
    }
  }

  const sampleMetaMap = new Map<string, { sampleNumber: number | null; patientName: string | null }>();
  if (missingSampleIds.size > 0) {
    try {
      const samples = await withSqliteRetry(
        () =>
          client.sample.findMany({
            where: { id: { in: Array.from(missingSampleIds) } },
            select: {
              id: true,
              sampleNumber: true,
              patient: { select: { name: true } },
            },
          }),
        'outbox-enrich-samples'
      );
      for (const s of samples) {
        sampleMetaMap.set(s.id, {
          sampleNumber: s.sampleNumber ?? null,
          patientName: s.patient?.name ?? null,
        });
      }
    } catch {}
  }

  const jobs = rows.map((row) =>
    summarizeOutboxJobRecord(
      row,
      maxAttempts,
      row.sampleId ? sampleMetaMap.get(row.sampleId) : undefined
    )
  );

  return {
    jobs,
    counts,
    total: filteredTotal,
    allTotal: counts.total,
  };
}

export async function retryOutboxJobSql(
  jobId: string,
  opts?: { phone?: string; kickWorker?: boolean }
): Promise<OutboxJobSummary | null> {
  const cleanId = String(jobId || '').trim();
  if (!cleanId) return null;

  const client = await ensureDbReady();
  const existing = await withSqliteRetry(
    () => client.outboxJob.findUnique({ where: { id: cleanId } }),
    'outbox-retry-find'
  );
  if (!existing) return null;

  if (existing.status === 'SENT') {
    throw new Error('تم إرسال هذه المهمة بنجاح مسبقاً؛ لإعادة الإرسال يرجى الإرسال من صفحة المريض.');
  }
  if (existing.status === 'PROCESSING') {
    const staleCutoff = Date.now() - getState().config.staleProcessingMs;
    const updatedMs =
      existing.updatedAt instanceof Date
        ? existing.updatedAt.getTime()
        : new Date(existing.updatedAt).getTime();
    if (updatedMs > staleCutoff) {
      throw new Error('المهمة قيد الإرسال حالياً، يرجى الانتظار بضع ثوانٍ.');
    }
  }

  let parsedPayload: WhatsAppOutboxPayload;
  try {
    parsedPayload = JSON.parse(existing.payloadJson) as WhatsAppOutboxPayload;
  } catch {
    throw new Error('تعذر قراءة بيانات مهمة الإرسال؛ البيانات تالفة.');
  }

  const phoneProvided =
    opts?.phone !== undefined && opts?.phone !== null && String(opts.phone).trim() !== '';
  let phoneChanged = false;
  if (phoneProvided) {
    const normalizedPhone = normalizeAndValidateOutboxPhone(String(opts!.phone));
    if (normalizedPhone !== parsedPayload.phone) {
      phoneChanged = true;
    }
    parsedPayload.phone = normalizedPhone;
    // When phone number changes, resend every page/image from index 0
    parsedPayload.sentCount = 0;
  } else if (existing.status === 'DEAD_LETTER' || existing.status === 'FAILED') {
    // Keep partial progress if same phone, unless sentCount >= items.length
    const totalItems = Array.isArray(parsedPayload.items) ? parsedPayload.items.length : 0;
    if ((parsedPayload.sentCount || 0) >= totalItems) {
      parsedPayload.sentCount = 0;
    }
  }

  const items = Array.isArray(parsedPayload.items) ? parsedPayload.items : [];
  if (items.length === 0) {
    throw new Error('لا توجد ملفات مرفقة لإعادة إرسالها في هذه المهمة.');
  }

  // Externalize any legacy inline Base64 blobs if still present, and confirm media exists on disk
  let finalPayload = parsedPayload;
  let newlyCreatedFiles: string[] = [];
  if (items.some((it) => Boolean(it.mediaBase64 && it.mediaBase64.length > 0))) {
    const extRes = externalizePayloadMedia(parsedPayload);
    finalPayload = extRes.externalizedPayload;
    newlyCreatedFiles = extRes.createdFiles;
  } else {
    // Verify externalized files still exist on disk before scheduling retry
    for (const item of items) {
      if (item.mediaFilePath) {
        const safeAbs = resolveSafeOutboxMediaPath(item.mediaFilePath);
        if (!safeAbs || !fs.existsSync(safeAbs)) {
          throw new Error(
            'تم حذف ملفات التقرير المؤقتة بعد إرسال سابق أو إلغاء؛ يرجى إعادة الإرسال من صفحة المريض.'
          );
        }
      } else {
        throw new Error('لا توجد وسائط صالحة لإعادة الإرسال؛ يرجى إعادة الإرسال من صفحة المريض.');
      }
    }
  }

  const now = new Date();
  let updated: OutboxJobRecord;
  try {
    updated = await withSqliteRetry(
      () =>
        client.outboxJob.update({
          where: { id: cleanId },
          data: {
            status: 'PENDING',
            attempts: 0,
            lastError: null,
            nextRetryAt: now,
            payloadJson: JSON.stringify(finalPayload),
            ...(phoneChanged ? { idempotencyKey: null } : {}),
            updatedAt: now,
          },
        }),
      'outbox-retry-update'
    );
  } catch (err) {
    for (const rel of newlyCreatedFiles) {
      deleteOutboxMediaFileSafe(rel);
    }
    throw err;
  }

  if (opts?.kickWorker !== false) {
    notifyOutboxWorker();
  }

  return summarizeOutboxJobRecord(updated, getState().config.maxAttempts);
}

export async function cancelOutboxJobSql(
  jobId: string
): Promise<(OutboxJobSummary & { deletedMediaFiles: number }) | null> {
  const cleanId = String(jobId || '').trim();
  if (!cleanId) return null;

  const client = await ensureDbReady();
  const existing = await withSqliteRetry(
    () => client.outboxJob.findUnique({ where: { id: cleanId } }),
    'outbox-cancel-find'
  );
  if (!existing) return null;

  let parsedPayload: WhatsAppOutboxPayload | null = null;
  let deletedMediaFiles = 0;
  try {
    parsedPayload = JSON.parse(existing.payloadJson) as WhatsAppOutboxPayload;
    deletedMediaFiles = deletePayloadMediaFilesSafe(parsedPayload);
  } catch {}

  const cleanedPayloadJson = parsedPayload
    ? JSON.stringify(stripInlineBase64FromPayload(parsedPayload, true))
    : existing.payloadJson;

  const now = new Date();
  const updated = await withSqliteRetry(
    () =>
      client.outboxJob.update({
        where: { id: cleanId },
        data: {
          status: 'CANCELLED',
          lastError: existing.lastError || 'تم إلغاء المهمة من صندوق الصادر',
          payloadJson: cleanedPayloadJson,
          idempotencyKey: null,
          updatedAt: now,
        },
      }),
    'outbox-cancel-update'
  );

  return {
    ...summarizeOutboxJobRecord(updated, getState().config.maxAttempts),
    deletedMediaFiles,
  };
}

// ---------------------------------------------------------------------------
// Stale Recovery, Poll Loop & Stats
// ---------------------------------------------------------------------------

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
    st.pendingFlushRequested = true;
    await st.flushPromise;
    if (!st.flushPromise && st.pendingFlushRequested) {
      return processOutboxOnce();
    }
    if (st.flushPromise) {
      return st.flushPromise;
    }
  }

  st.pendingFlushRequested = false;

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

    // Opportunistically prune orphaned outbox_media files older than 30 days once per 24h
    const nowMs = Date.now();
    if (nowMs - st.lastOrphanPruneAt >= ORPHAN_PRUNE_INTERVAL_MS) {
      st.lastOrphanPruneAt = nowMs;
      void pruneOrphanedOutboxMediaFiles().catch((err) => {
        console.warn('[OutboxWorker] Orphan media prune notice:', err?.message);
      });
    }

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
  failed: number;
  deadLetter: number;
  cancelled: number;
}> {
  if (!isSqlitePrimaryEnabled()) {
    return { pending: 0, processing: 0, sent: 0, failed: 0, deadLetter: 0, cancelled: 0 };
  }
  const client = await ensureDbReady();
  const [pending, processing, sent, failed, deadLetter, cancelled] = await Promise.all([
    client.outboxJob.count({ where: { status: 'PENDING' } }),
    client.outboxJob.count({ where: { status: 'PROCESSING' } }),
    client.outboxJob.count({ where: { status: 'SENT' } }),
    client.outboxJob.count({ where: { status: 'FAILED' } }),
    client.outboxJob.count({ where: { status: 'DEAD_LETTER' } }),
    client.outboxJob.count({ where: { status: 'CANCELLED' } }),
  ]);
  return { pending, processing, sent, failed, deadLetter, cancelled };
}
