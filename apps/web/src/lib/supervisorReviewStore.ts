import { ensureDbReady, parseJsonSafe } from './repos/dbMode';
import { withSqliteRetry } from './sqliteLock';

export const SUPERVISOR_REVIEWS_KV_KEY = 'sample:supervisor_reviews:v1';
export const SUPERVISOR_REVIEWS_MAX_ENTRIES = 400;

export type SupervisorReviewStatus = 'REQUESTED' | 'SHARED_WHATSAPP' | 'REVIEWED';

export interface SupervisorReviewRecord {
  sampleId: string;
  sampleNumber?: number;
  status: SupervisorReviewStatus;
  requestedBy?: string;
  requestedAt: number;
  technicianNote?: string;
  supervisorName?: string;
  supervisorPhone?: string;
  sharedViaWhatsappAt?: number;
  reviewedBy?: string;
  reviewedAt?: number;
  supervisorNote?: string;
  updatedAt: number;
}

function sanitizeNote(raw: unknown, maxLen = 300): string | undefined {
  const s = String(raw ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, maxLen);
  return s || undefined;
}

function sanitizeLabel(raw: unknown, maxLen = 80): string | undefined {
  const s = String(raw ?? '')
    .replace(/[\r\n\t\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return s || undefined;
}

export function pruneSupervisorReviewsMap(
  rawMap: Record<string, SupervisorReviewRecord>,
  maxEntries = SUPERVISOR_REVIEWS_MAX_ENTRIES
): Record<string, SupervisorReviewRecord> {
  const entries = Object.entries(rawMap || {}).filter(
    ([id, rec]) => Boolean(id && rec && typeof rec === 'object' && rec.sampleId)
  );
  if (entries.length <= maxEntries) {
    return Object.fromEntries(entries);
  }
  entries.sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0));
  return Object.fromEntries(entries.slice(0, maxEntries));
}

async function readReviewsMap(): Promise<Record<string, SupervisorReviewRecord>> {
  const client = await ensureDbReady();
  const row = await client.systemKV.findUnique({ where: { key: SUPERVISOR_REVIEWS_KV_KEY } });
  const parsed = parseJsonSafe<Record<string, SupervisorReviewRecord>>(row?.valueJson, {});
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
}

export async function getSampleReviewSql(sampleId: string): Promise<SupervisorReviewRecord | null> {
  const map = await readReviewsMap();
  return map[sampleId] || null;
}

export async function listSampleReviewsSql(options?: {
  status?: SupervisorReviewStatus | 'ALL';
  limit?: number;
}): Promise<SupervisorReviewRecord[]> {
  const map = await readReviewsMap();
  const all = Object.values(map).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const filtered =
    options?.status && options.status !== 'ALL'
      ? all.filter((r) => r.status === options.status)
      : all;
  const limit = Math.max(1, Math.min(200, Math.trunc(options?.limit || 80)));
  return filtered.slice(0, limit);
}

export async function upsertSampleReviewSql(input: {
  sampleId: string;
  sampleNumber?: number;
  action: 'REQUEST' | 'SHARED_WHATSAPP' | 'MARK_REVIEWED' | 'CLEAR';
  actorName?: string;
  technicianNote?: string;
  supervisorName?: string;
  supervisorPhone?: string;
  supervisorNote?: string;
}): Promise<SupervisorReviewRecord | null> {
  const client = await ensureDbReady();
  const now = Date.now();

  return await withSqliteRetry(async () => {
    const row = await client.systemKV.findUnique({ where: { key: SUPERVISOR_REVIEWS_KV_KEY } });
    const parsed = parseJsonSafe<Record<string, SupervisorReviewRecord>>(row?.valueJson, {});
    const map: Record<string, SupervisorReviewRecord> =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? { ...parsed } : {};

    if (input.action === 'CLEAR') {
      delete map[input.sampleId];
      await client.systemKV.upsert({
        where: { key: SUPERVISOR_REVIEWS_KV_KEY },
        create: { key: SUPERVISOR_REVIEWS_KV_KEY, valueJson: JSON.stringify(map) },
        update: { valueJson: JSON.stringify(map) },
      });
      return null;
    }

    const prev = map[input.sampleId];
    const nextStatus: SupervisorReviewStatus =
      input.action === 'MARK_REVIEWED'
        ? 'REVIEWED'
        : input.action === 'SHARED_WHATSAPP'
          ? prev?.status === 'REVIEWED'
            ? 'REVIEWED'
            : 'SHARED_WHATSAPP'
          : 'REQUESTED';

    const techNote = sanitizeNote(input.technicianNote);
    const supNote = sanitizeNote(input.supervisorNote);
    const supName = sanitizeLabel(input.supervisorName);
    const supPhone = sanitizeLabel(input.supervisorPhone, 32);
    const actor = sanitizeLabel(input.actorName);

    const record: SupervisorReviewRecord = {
      sampleId: input.sampleId,
      sampleNumber: input.sampleNumber ?? prev?.sampleNumber,
      status: nextStatus,
      requestedBy: prev?.requestedBy || (input.action !== 'MARK_REVIEWED' ? actor : undefined),
      requestedAt: prev?.requestedAt || now,
      technicianNote: techNote !== undefined ? techNote : prev?.technicianNote,
      supervisorName: supName !== undefined ? supName : prev?.supervisorName,
      supervisorPhone: supPhone !== undefined ? supPhone : prev?.supervisorPhone,
      sharedViaWhatsappAt:
        input.action === 'SHARED_WHATSAPP' ? now : prev?.sharedViaWhatsappAt,
      reviewedBy:
        input.action === 'MARK_REVIEWED'
          ? actor || supName || 'المشرف'
          : input.action === 'REQUEST'
            ? undefined
            : prev?.reviewedBy,
      reviewedAt:
        input.action === 'MARK_REVIEWED'
          ? now
          : input.action === 'REQUEST'
            ? undefined
            : prev?.reviewedAt,
      supervisorNote:
        supNote !== undefined
          ? supNote
          : input.action === 'REQUEST'
            ? undefined
            : prev?.supervisorNote,
      updatedAt: now,
    };

    map[input.sampleId] = record;
    const pruned = pruneSupervisorReviewsMap(map);
    await client.systemKV.upsert({
      where: { key: SUPERVISOR_REVIEWS_KV_KEY },
      create: { key: SUPERVISOR_REVIEWS_KV_KEY, valueJson: JSON.stringify(pruned) },
      update: { valueJson: JSON.stringify(pruned) },
    });
    return record;
  }, 'supervisor-review-upsert');
}
