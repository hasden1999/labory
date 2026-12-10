import crypto from 'node:crypto';
import { ensureDbReady, parseJsonSafe } from './repos/dbMode';
import { withSqliteRetry } from './sqliteLock';

export const LAN_CHAT_KV_KEY = 'lan:chat:messages:v1';
export const LAN_CHAT_MAX_MESSAGES = 300;
export const LAN_CHAT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days rolling window

export interface LanChatMessage {
  id: string;
  senderWorkstationId: string;
  senderDeviceId: string;
  senderName: string;
  senderRole?: string;
  targetDeviceId: string; // 'ALL' or specific paired device id / 'host_server'
  targetName?: string;
  text: string;
  sampleId?: string;
  sampleNumber?: number | string;
  urgent?: boolean;
  createdAt: number;
}

export function sanitizeChatText(raw: unknown, maxLen = 500): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, maxLen);
}

export function sanitizeShortLabel(raw: unknown, maxLen = 64): string {
  return String(raw ?? '')
    .replace(/[\r\n\t\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function pruneLanChatMessages(
  messages: LanChatMessage[],
  nowMs = Date.now(),
  maxCount = LAN_CHAT_MAX_MESSAGES,
  retentionMs = LAN_CHAT_RETENTION_MS
): LanChatMessage[] {
  const cutoff = nowMs - retentionMs;
  const filtered = (Array.isArray(messages) ? messages : [])
    .filter((m) => m && typeof m.id === 'string' && typeof m.text === 'string' && m.createdAt >= cutoff)
    .sort((a, b) => a.createdAt - b.createdAt);
  if (filtered.length <= maxCount) return filtered;
  return filtered.slice(filtered.length - maxCount);
}

export async function listLanChatMessagesSql(options?: {
  viewerDeviceId?: string;
  includeAllPrivate?: boolean;
  since?: number;
  limit?: number;
}): Promise<LanChatMessage[]> {
  const client = await ensureDbReady();
  const row = await client.systemKV.findUnique({ where: { key: LAN_CHAT_KV_KEY } });
  const parsed = parseJsonSafe<LanChatMessage[]>(row?.valueJson, []);
  const pruned = pruneLanChatMessages(parsed);

  const viewerId = options?.viewerDeviceId || '';
  const since = typeof options?.since === 'number' && options.since > 0 ? options.since : 0;
  const limit = Math.max(1, Math.min(300, Math.trunc(options?.limit || 120)));

  const visible = pruned.filter((msg) => {
    if (since > 0 && msg.createdAt <= since) return false;
    if (!msg.targetDeviceId || msg.targetDeviceId === 'ALL') return true;
    if (options?.includeAllPrivate) return true;
    if (!viewerId) return false;
    return msg.targetDeviceId === viewerId || msg.senderDeviceId === viewerId;
  });

  if (visible.length <= limit) return visible;
  return visible.slice(visible.length - limit);
}

export async function appendLanChatMessageSql(input: {
  senderWorkstationId: string;
  senderDeviceId: string;
  senderName: string;
  senderRole?: string;
  targetDeviceId?: string;
  targetName?: string;
  text: string;
  sampleId?: string;
  sampleNumber?: number | string;
  urgent?: boolean;
}): Promise<LanChatMessage> {
  const cleanText = sanitizeChatText(input.text, 500);
  if (!cleanText) {
    throw new Error('لا يمكن إرسال رسالة فارغة');
  }

  const now = Date.now();
  const message: LanChatMessage = {
    id: `msg_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
    senderWorkstationId: sanitizeShortLabel(input.senderWorkstationId, 48) || 'default',
    senderDeviceId: sanitizeShortLabel(input.senderDeviceId, 48) || 'host_server',
    senderName: sanitizeShortLabel(input.senderName, 64) || 'حاسبة المختبر',
    ...(input.senderRole ? { senderRole: sanitizeShortLabel(input.senderRole, 24) } : {}),
    targetDeviceId: sanitizeShortLabel(input.targetDeviceId, 48) || 'ALL',
    ...(input.targetName ? { targetName: sanitizeShortLabel(input.targetName, 64) } : {}),
    text: cleanText,
    ...(input.sampleId ? { sampleId: sanitizeShortLabel(input.sampleId, 64) } : {}),
    ...(input.sampleNumber !== undefined && input.sampleNumber !== null && String(input.sampleNumber).trim() !== ''
      ? { sampleNumber: input.sampleNumber }
      : {}),
    ...(input.urgent ? { urgent: true } : {}),
    createdAt: now,
  };

  const client = await ensureDbReady();
  await withSqliteRetry(async () => {
    const existingRow = await client.systemKV.findUnique({ where: { key: LAN_CHAT_KV_KEY } });
    const existing = parseJsonSafe<LanChatMessage[]>(existingRow?.valueJson, []);
    const next = pruneLanChatMessages([...existing, message], now);
    await client.systemKV.upsert({
      where: { key: LAN_CHAT_KV_KEY },
      create: { key: LAN_CHAT_KV_KEY, valueJson: JSON.stringify(next) },
      update: { valueJson: JSON.stringify(next) },
    });
  }, 'lan-chat-append');

  return message;
}
