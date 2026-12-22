import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { toEnglishDigits } from './formatters';

declare const __non_webpack_require__: any;

// Hidden from bundlers: native dynamic import used as a fallback for ESM-only
// packages on Node versions that do not support require(ESM) (e.g. Node 18 / Electron Node 20.11).
const nativeImport = new Function('specifier', 'return import(specifier)') as (
  specifier: string
) => Promise<any>;

function isEsmRequireError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '');
  return (
    code === 'ERR_REQUIRE_ESM' ||
    code === 'ERR_PACKAGE_PATH_NOT_EXPORTED' ||
    msg.includes('ERR_REQUIRE_ESM') ||
    msg.includes('require() of ES Module') ||
    msg.includes('Cannot use import statement outside a module')
  );
}

function ensureWebCryptoGlobal(baseReq: any): void {
  if (typeof (globalThis as any).crypto === 'undefined') {
    try {
      const nodeCrypto = baseReq('crypto');
      if (nodeCrypto?.webcrypto) {
        (globalThis as any).crypto = nodeCrypto.webcrypto;
      }
    } catch {}
  }
}

export function resolvePackageEntryFile(pkgDir: string): string | null {
  try {
    const pkgJsonPath = path.join(pkgDir, 'package.json');
    if (!fs.existsSync(pkgJsonPath)) return null;
    const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
    const exportsField = pkg?.exports;
    let relEntry: any;
    if (typeof exportsField === 'string') {
      relEntry = exportsField;
    } else if (exportsField && typeof exportsField === 'object') {
      const rootExp = exportsField['.'] ?? exportsField;
      if (typeof rootExp === 'string') {
        relEntry = rootExp;
      } else if (rootExp && typeof rootExp === 'object') {
        relEntry = rootExp.import || rootExp.default || rootExp.node || rootExp.require;
        if (relEntry && typeof relEntry === 'object') {
          relEntry = relEntry.default || relEntry.import || relEntry.node;
        }
      }
    }
    if (typeof relEntry !== 'string' && typeof pkg?.module === 'string') {
      relEntry = pkg.module;
    }
    if (typeof relEntry !== 'string' && typeof pkg?.main === 'string') {
      relEntry = pkg.main;
    }
    if (typeof relEntry !== 'string' || !relEntry.trim()) {
      relEntry = 'index.js';
    }
    const resolved = path.resolve(pkgDir, relEntry);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) return resolved;
    if (fs.existsSync(`${resolved}.js`)) return `${resolved}.js`;
    if (fs.existsSync(path.join(resolved, 'index.js'))) return path.join(resolved, 'index.js');
  } catch {}
  return null;
}

async function tryNativeImportFile(filePath: string, baseReq: any): Promise<any> {
  ensureWebCryptoGlobal(baseReq);
  return await nativeImport(pathToFileURL(filePath).href);
}

export async function loadNodeModule(modName: string): Promise<any> {
  const baseReq = typeof __non_webpack_require__ !== 'undefined' ? __non_webpack_require__ : eval('require');
  let lastError: any = null;
  try {
    return baseReq(modName);
  } catch (err) {
    lastError = err;
    if (isEsmRequireError(err)) {
      try {
        const resolvedPath = typeof baseReq.resolve === 'function' ? baseReq.resolve(modName) : '';
        if (resolvedPath) {
          return await tryNativeImportFile(resolvedPath, baseReq);
        }
      } catch (esmErr: any) {
        lastError = esmErr;
      }
      try {
        ensureWebCryptoGlobal(baseReq);
        return await nativeImport(modName);
      } catch (esmBareErr: any) {
        lastError = esmBareErr;
      }
    }

    const Module = baseReq('module');
    const searchBases = new Set<string>();

    const addBaseAndAncestors = (startPath: string | undefined, maxUp = 5) => {
      if (!startPath) return;
      let curr = path.resolve(startPath);
      for (let i = 0; i <= maxUp; i++) {
        searchBases.add(curr);
        const parent = path.dirname(curr);
        if (parent === curr) break;
        curr = parent;
      }
    };

    addBaseAndAncestors(process.cwd(), 5);
    if (typeof __dirname !== 'undefined') {
      addBaseAndAncestors(__dirname, 5);
    }
    if (process.env.PORTABLE_EXECUTABLE_DIR) {
      addBaseAndAncestors(process.env.PORTABLE_EXECUTABLE_DIR, 2);
    }
    const resourcesPath = (process as any).resourcesPath;
    if (resourcesPath) {
      addBaseAndAncestors(resourcesPath, 2);
      addBaseAndAncestors(path.join(resourcesPath, 'engine', 'standalone'), 2);
      addBaseAndAncestors(path.join(resourcesPath, 'engine-legacy', 'standalone'), 2);
    }
    if (process.execPath) {
      const execDir = path.dirname(process.execPath);
      addBaseAndAncestors(execDir, 2);
      addBaseAndAncestors(path.join(execDir, 'standalone'), 2);
      addBaseAndAncestors(path.join(execDir, 'resources', 'engine', 'standalone'), 2);
      addBaseAndAncestors(path.join(execDir, 'resources', 'engine-legacy', 'standalone'), 2);
    }

    const baseList = Array.from(searchBases);
    const candidates: string[] = [];
    for (const base of baseList) {
      candidates.push(path.join(base, 'package.json'));
      candidates.push(path.join(base, 'node_modules', modName, 'package.json'));
    }

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        try {
          const customReq = Module.createRequire(candidate);
          try {
            return customReq(modName);
          } catch (reqErr: any) {
            lastError = reqErr;
            if (isEsmRequireError(reqErr)) {
              try {
                const resolvedPath = customReq.resolve(modName);
                return await tryNativeImportFile(resolvedPath, baseReq);
              } catch (esmErr: any) {
                lastError = esmErr;
              }
            }
          }
        } catch (err: any) {
          lastError = err;
        }
      }
    }

    for (const base of baseList) {
      const directModDir = path.join(base, 'node_modules', modName);
      if (fs.existsSync(directModDir)) {
        try {
          return baseReq(directModDir);
        } catch (err: any) {
          lastError = err;
          const entryFile = resolvePackageEntryFile(directModDir);
          if (entryFile && isEsmRequireError(err)) {
            try {
              return await tryNativeImportFile(entryFile, baseReq);
            } catch (esmErr: any) {
              lastError = esmErr;
            }
          }
        }
      }
    }

    const detail = lastError?.message ? ` (${lastError.code || 'ERR'}: ${lastError.message})` : '';
    throw new Error(`تعذر تحميل وحدة محرك واتساب (${modName})${detail}`);
  }
}

function resolveWhatsAppBaseDataDir(): string {
  return process.env.LABRYO_DATA_DIR
    ? path.resolve(process.env.LABRYO_DATA_DIR)
    : path.resolve(
        process.cwd().includes('apps') ? process.cwd() : path.join(process.cwd(), 'apps', 'web'),
        'data'
      );
}

export function getWhatsAppAuthDir(): string {
  const authDir = path.join(resolveWhatsAppBaseDataDir(), 'whatsapp_auth');
  if (!fs.existsSync(authDir)) {
    fs.mkdirSync(authDir, { recursive: true });
  }
  return authDir;
}

const WA_AUTH_ENVELOPE_MAGIC = 'labryo-wa-gcm-v1';

interface EncryptedWaEnvelope {
  _enc: typeof WA_AUTH_ENVELOPE_MAGIC;
  iv: string;
  tag: string;
  ct: string;
}

export function getWhatsAppAuthKeyPath(): string {
  return path.join(resolveWhatsAppBaseDataDir(), 'secrets', 'wa_auth.key');
}

export function getOrCreateWhatsAppAuthKey(): Buffer {
  const keyPath = getWhatsAppAuthKeyPath();
  try {
    if (fs.existsSync(keyPath)) {
      const stored = fs.readFileSync(keyPath, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(stored)) {
        return Buffer.from(stored, 'hex');
      }
    }
  } catch {}

  const keyBuf = crypto.randomBytes(32);
  const keyHex = keyBuf.toString('hex');
  try {
    const dir = path.dirname(keyPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    const tmpPath = `${keyPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, keyHex, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, keyPath);
  } catch {}
  return keyBuf;
}

function encryptWaJsonString(plaintextJson: string, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintextJson, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const env: EncryptedWaEnvelope = {
    _enc: WA_AUTH_ENVELOPE_MAGIC,
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
    ct: ct.toString('hex'),
  };
  return JSON.stringify(env);
}

function decryptWaFileRaw(
  rawText: string,
  key: Buffer
): { plaintextJson: string; wasPlaintext: boolean } | null {
  if (!rawText || !rawText.trim()) return null;
  let parsedEnvelope: any;
  try {
    parsedEnvelope = JSON.parse(rawText);
  } catch {
    return null;
  }

  if (
    parsedEnvelope &&
    typeof parsedEnvelope === 'object' &&
    parsedEnvelope._enc === WA_AUTH_ENVELOPE_MAGIC &&
    typeof parsedEnvelope.iv === 'string' &&
    typeof parsedEnvelope.tag === 'string' &&
    typeof parsedEnvelope.ct === 'string'
  ) {
    try {
      const iv = Buffer.from(parsedEnvelope.iv, 'hex');
      const tag = Buffer.from(parsedEnvelope.tag, 'hex');
      const ct = Buffer.from(parsedEnvelope.ct, 'hex');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const dec = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
      return { plaintextJson: dec, wasPlaintext: false };
    } catch {
      return null;
    }
  }

  // Legacy plaintext Baileys JSON — accept seamlessly and signal caller to migrate in place
  return { plaintextJson: rawText, wasPlaintext: true };
}

function writeFileAtomicSync(targetPath: string, content: string): void {
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

const waFileQueues = new Map<string, Promise<any>>();
function withWaFileLock<T>(filePath: string, fn: () => Promise<T>): Promise<T> {
  const prev = waFileQueues.get(filePath) || Promise.resolve();
  const next = prev.then(fn, fn);
  const tracked = next.finally(() => {
    if (waFileQueues.get(filePath) === tracked) {
      waFileQueues.delete(filePath);
    }
  });
  waFileQueues.set(filePath, tracked);
  return next;
}

/**
 * AUD-49: Encrypted drop-in replacement for Baileys `useMultiFileAuthState`.
 * Encrypts all session files in `whatsapp_auth/` with AES-256-GCM using
 * `<DATA_DIR>/secrets/wa_auth.key`, and seamlessly auto-migrates existing
 * plaintext JSON files on first load without disconnecting active sessions.
 */
export async function encryptedMultiFileAuthState(folder: string, baileysMod: any) {
  const BufferJSON =
    baileysMod?.BufferJSON ||
    baileysMod?.default?.BufferJSON ||
    baileysMod?.default?.default?.BufferJSON;
  const initAuthCreds =
    baileysMod?.initAuthCreds ||
    baileysMod?.default?.initAuthCreds ||
    baileysMod?.default?.default?.initAuthCreds;
  const proto =
    baileysMod?.proto ||
    baileysMod?.default?.proto ||
    baileysMod?.default?.default?.proto;

  if (!fs.existsSync(folder)) {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  }

  const encKey = getOrCreateWhatsAppAuthKey();
  const fixFileName = (file: string) => file?.replace(/\//g, '__')?.replace(/:/g, '-');

  const writeData = async (data: any, file: string) => {
    const filePath = path.join(folder, fixFileName(file));
    return withWaFileLock(filePath, async () => {
      const jsonStr = JSON.stringify(data, BufferJSON?.replacer);
      const encrypted = encryptWaJsonString(jsonStr, encKey);
      writeFileAtomicSync(filePath, encrypted);
    });
  };

  const readData = async (file: string) => {
    const filePath = path.join(folder, fixFileName(file));
    return withWaFileLock(filePath, async () => {
      try {
        if (!fs.existsSync(filePath)) return null;
        const raw = await fs.promises.readFile(filePath, { encoding: 'utf8' });
        const dec = decryptWaFileRaw(raw, encKey);
        if (!dec) return null;
        const parsed = JSON.parse(dec.plaintextJson, BufferJSON?.reviver);
        // Auto-migrate legacy plaintext session file in place
        if (dec.wasPlaintext) {
          try {
            const encrypted = encryptWaJsonString(dec.plaintextJson, encKey);
            writeFileAtomicSync(filePath, encrypted);
          } catch {}
        }
        return parsed;
      } catch {
        return null;
      }
    });
  };

  const removeData = async (file: string) => {
    const filePath = path.join(folder, fixFileName(file));
    return withWaFileLock(filePath, async () => {
      try {
        await fs.promises.unlink(filePath);
      } catch {}
    });
  };

  // Proactively migrate any remaining legacy plaintext *.json files in whatsapp_auth/
  try {
    const existingFiles = fs.readdirSync(folder);
    for (const f of existingFiles) {
      if (!f.endsWith('.json')) continue;
      const full = path.join(folder, f);
      try {
        const raw = fs.readFileSync(full, 'utf8');
        const dec = decryptWaFileRaw(raw, encKey);
        if (dec && dec.wasPlaintext) {
          writeFileAtomicSync(full, encryptWaJsonString(dec.plaintextJson, encKey));
        }
      } catch {}
    }
  } catch {}

  const creds = (await readData('creds.json')) || (typeof initAuthCreds === 'function' ? initAuthCreds() : {});

  return {
    state: {
      creds,
      keys: {
        get: async (type: string, ids: string[]) => {
          const data: Record<string, any> = {};
          await Promise.all(
            ids.map(async (id) => {
              let value = await readData(`${type}-${id}.json`);
              if (type === 'app-state-sync-key' && value && proto?.Message?.AppStateSyncKeyData?.fromObject) {
                value = proto.Message.AppStateSyncKeyData.fromObject(value);
              }
              data[id] = value;
            })
          );
          return data;
        },
        set: async (data: Record<string, Record<string, any>>) => {
          const tasks: Promise<void>[] = [];
          for (const category in data) {
            for (const id in data[category]) {
              const value = data[category][id];
              const file = `${category}-${id}.json`;
              tasks.push(value ? writeData(value, file) : removeData(file));
            }
          }
          await Promise.all(tasks);
        },
      },
    },
    saveCreds: async () => writeData(creds, 'creds.json'),
  };
}

export type WhatsAppConnectionStatus = 'DISCONNECTED' | 'PAIRING' | 'RECONNECTING' | 'CONNECTED';

export interface WhatsAppServiceStatus {
  connected: boolean;
  status: WhatsAppConnectionStatus;
  reconnecting?: boolean;
  user?: string;
  userName?: string;
  qr?: string;
  qrDataUrl?: string;
  hasSavedSession?: boolean;
  lastError?: string;
  directShareFallbackHint?: string;
  conflictBlocked?: boolean;
  slowRecoveryScheduled?: boolean;
}

export interface SendMediaParams {
  phone: string;
  type: 'image' | 'document';
  mediaBuffer: Buffer | string;
  caption?: string;
  fileName?: string;
  mimetype?: string;
  maxAttempts?: number;
  waitForSocketMs?: number;
}

export interface SendMediaResult {
  success: boolean;
  messageId?: string;
  deliveredTo?: string;
  error?: string;
}

export function formatToWhatsAppJID(phone: string): string {
  if (!phone) return '';
  let clean = toEnglishDigits(phone).replace(/[^0-9]/g, '');
  if (!clean) return '';

  if (clean.startsWith('07') && clean.length === 11) {
    clean = '964' + clean.slice(1);
  } else if (clean.startsWith('7') && clean.length === 10) {
    clean = '964' + clean;
  } else if (clean.startsWith('00')) {
    clean = clean.slice(2);
  }

  if (!clean.endsWith('@s.whatsapp.net')) {
    clean = `${clean}@s.whatsapp.net`;
  }
  return clean;
}

export function cleanDisplayPhone(phone: string): string {
  if (!phone) return '';
  let clean = toEnglishDigits(phone).replace(/[^0-9]/g, '');
  if (clean.startsWith('07') && clean.length === 11) {
    clean = '964' + clean.slice(1);
  } else if (clean.startsWith('7') && clean.length === 10) {
    clean = '964' + clean;
  } else if (clean.startsWith('00')) {
    clean = clean.slice(2);
  }
  return clean;
}

const MAX_SENT_MESSAGE_CACHE = 500;
const SENT_MESSAGE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_RETRY_CACHE_ENTRIES = 1000;
const RETRY_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

export const WHATSAPP_MAX_CONFLICT_RETRIES = 3;
export const WHATSAPP_CONFLICT_BASE_DELAY_MS = 8000;
export const WHATSAPP_MAX_FAST_RECONNECT_ATTEMPTS = 8;
export const WHATSAPP_SLOW_RECOVERY_MS = 5 * 60 * 1000; // 5 minutes
export const WHATSAPP_IDLE_PING_THRESHOLD_MS = 45_000;
export const WHATSAPP_IDLE_PING_TIMEOUT_MS = 2_500;
export const WHATSAPP_DIRECT_SHARE_HINT =
  'المشاركة المباشرة (Direct Share) متاحة وتعمل فوراً كبديل لإرسال التقارير للمرضى.';

export function isSocketTransportOpen(sock: any): boolean {
  if (!sock) return false;
  if (sock.ws) {
    if (typeof sock.ws.isOpen === 'boolean') return sock.ws.isOpen;
    if (typeof sock.ws.readyState === 'number') return sock.ws.readyState === 1;
    if (sock.ws.socket && typeof sock.ws.socket.readyState === 'number') {
      return sock.ws.socket.readyState === 1;
    }
  }
  return typeof sock.sendMessage === 'function';
}

function isPermanentWhatsAppError(err: unknown): boolean {
  if (!err) return false;
  const anyErr = err as any;
  const numericCodes = [anyErr?.data, anyErr?.output?.statusCode, anyErr?.statusCode]
    .filter((v) => v !== undefined && v !== null && v !== '')
    .map((v) => Number(v))
    .filter((n) => Number.isFinite(n));

  if (numericCodes.includes(401) || numericCodes.includes(440)) {
    return true;
  }

  const codeStr = String(anyErr?.code || anyErr?.output?.payload?.code || '').toLowerCase();
  const msg = String(anyErr?.message || err || '').toLowerCase();
  const combined = `${codeStr} ${msg}`;

  return (
    combined.includes('غير مسجل في واتساب') ||
    combined.includes('غير صالح') ||
    combined.includes('logged out') ||
    combined.includes('connection replaced') ||
    combined.includes('conflict') ||
    /\b(401|440)\b/.test(msg)
  );
}

export function isRecoverableTransportOrMediaError(err: unknown): boolean {
  if (!err) return false;
  if (isPermanentWhatsAppError(err)) return false;

  const anyErr = err as any;
  const numericCodes = [anyErr?.data, anyErr?.output?.statusCode, anyErr?.statusCode]
    .filter((v) => v !== undefined && v !== null && v !== '')
    .map((v) => Number(v))
    .filter((n) => Number.isFinite(n));

  const RECOVERABLE_STATUS_CODES = [408, 428, 500, 502, 503, 504];
  if (numericCodes.some((n) => RECOVERABLE_STATUS_CODES.includes(n))) {
    return true;
  }

  const codeStr = String(anyErr?.code || anyErr?.output?.payload?.code || '').toLowerCase();
  const msg = String(anyErr?.message || err || '').toLowerCase();
  const combined = `${codeStr} ${msg}`;

  const RECOVERABLE_PATTERNS = [
    'connection closed',
    'connection was lost',
    'connection terminated',
    'timed out',
    'timeout',
    'stream errored',
    'media upload failed',
    'media_conn',
    'mediaconn',
    'econnreset',
    'etimedout',
    'epipe',
    'socket hang up',
    'websocket error',
    'جلسة واتساب ويب غير متصلة',
  ];
  return RECOVERABLE_PATTERNS.some((pattern) => combined.includes(pattern));
}

export function computeConflictBackoffMs(attempt: number): number {
  const safeAttempt = Math.max(1, Math.trunc(attempt));
  return Math.min(64000, WHATSAPP_CONFLICT_BASE_DELAY_MS * Math.pow(2, safeAttempt - 1));
}

export class BaileysMemoryCache {
  private store = new Map<string, { value: any; expiresAt: number }>();

  constructor(private readonly maxEntries = MAX_RETRY_CACHE_ENTRIES, private readonly ttlMs = RETRY_CACHE_TTL_MS) {}

  get<T>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value as T;
  }

  set<T>(key: string, value: T): void {
    if (this.store.size >= this.maxEntries && !this.store.has(key)) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) this.store.delete(oldestKey);
    }
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }

  del(key: string): void {
    this.store.delete(key);
  }

  flushAll(): void {
    this.store.clear();
  }
}

export const USER_DEVICES_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes (matches Baileys DEFAULT_CACHE_TTLS.USER_DEVICES)

export interface BaileysDeviceEntry {
  user: string;
  device?: number;
  isHosted?: boolean;
}

/**
 * Strips WhatsApp Business / Cloud API hosted devices (`device === 99` or `isHosted: true`)
 * and malformed entries from Baileys 6.7.x `userDevicesCache`.
 * Baileys 6.7.24 encodes hosted devices as `<user>:99@s.whatsapp.net` instead of `@hosted`,
 * causing WhatsApp servers to reject the entire `encrypt` IQ batch with `400 bad-request`.
 */
export function sanitizeBaileysDeviceList(devices: unknown): BaileysDeviceEntry[] {
  if (!Array.isArray(devices)) return [];
  const seen = new Set<string>();
  const clean: BaileysDeviceEntry[] = [];
  for (const raw of devices) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Record<string, unknown>;
    const user = typeof entry.user === 'string' ? entry.user.trim() : '';
    if (!user || !/^\d{5,20}$/.test(user)) continue;
    const rawDev = entry.device;
    const device = rawDev === undefined || rawDev === null ? undefined : Number(rawDev);
    if (device !== undefined && (!Number.isInteger(device) || device < 0 || device === 99)) {
      continue;
    }
    if (entry.isHosted === true) continue;
    const dedupeKey = `${user}:${device ?? 0}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    clean.push(device === undefined ? { user } : { user, device });
  }
  return clean;
}

export class SanitizedUserDevicesCache {
  private readonly inner: BaileysMemoryCache;

  constructor(maxEntries = MAX_RETRY_CACHE_ENTRIES, ttlMs = USER_DEVICES_CACHE_TTL_MS) {
    this.inner = new BaileysMemoryCache(maxEntries, ttlMs);
  }

  get<T>(key: string): T | undefined {
    const val = this.inner.get<any>(key);
    if (val === undefined) return undefined;
    if (Array.isArray(val)) {
      return sanitizeBaileysDeviceList(val) as unknown as T;
    }
    return val as T;
  }

  set<T>(key: string, value: T): void {
    if (Array.isArray(value)) {
      this.inner.set(key, sanitizeBaileysDeviceList(value));
      return;
    }
    this.inner.set(key, value);
  }

  del(key: string): void {
    this.inner.del(key);
  }

  flushAll(): void {
    this.inner.flushAll();
  }
}

export type RecipientRegistrationState = 'VERIFIED' | 'UNREGISTERED' | 'UNKNOWN';

export interface ResolvedRecipientTarget {
  pnJid: string;
  lidJid?: string;
  registrationState: RecipientRegistrationState;
  cachedAt: number;
}

export function normalizeStandardPnJid(rawJid: string | null | undefined): string {
  const trimmed = String(rawJid || '').trim();
  if (!trimmed) return '';
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) return '';
  const domain = trimmed.slice(atIdx + 1).toLowerCase();
  if (domain !== 's.whatsapp.net' && domain !== 'c.us') return '';
  const userPart = trimmed.slice(0, atIdx).split(':')[0].replace(/[^0-9]/g, '');
  if (!userPart || userPart.length < 7) return '';
  return `${userPart}@s.whatsapp.net`;
}

export function normalizeLidJid(rawJid: string | null | undefined): string {
  const trimmed = String(rawJid || '').trim();
  if (!trimmed) return '';
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) return '';
  const domain = trimmed.slice(atIdx + 1).toLowerCase();
  if (domain !== 'lid') return '';
  const userPart = trimmed.slice(0, atIdx).split(':')[0].replace(/[^0-9]/g, '');
  if (!userPart || userPart.length < 7) return '';
  return `${userPart}@lid`;
}

export function resolveRecipientTargetFromLookup(
  fallbackPnJid: string,
  lookup: unknown
): ResolvedRecipientTarget {
  const now = Date.now();
  if (!Array.isArray(lookup)) {
    return {
      pnJid: fallbackPnJid,
      registrationState: 'UNKNOWN',
      cachedAt: now,
    };
  }
  const match = lookup.find((r: any) => r && r.exists === true && (r.jid || r.lid));
  if (!match) {
    return {
      pnJid: fallbackPnJid,
      registrationState: 'UNREGISTERED',
      cachedAt: now,
    };
  }
  const candidatePn = normalizeStandardPnJid(match.jid);
  const candidateLid = normalizeLidJid(match.lid) || normalizeLidJid(match.jid);
  return {
    pnJid: candidatePn || fallbackPnJid,
    ...(candidateLid ? { lidJid: candidateLid } : {}),
    registrationState: 'VERIFIED',
    cachedAt: now,
  };
}

export function isBaileysProtocolRefusalError(err: unknown): boolean {
  if (!err) return false;
  const anyErr = err as any;
  const dataCode = Number(anyErr?.data ?? anyErr?.output?.statusCode ?? anyErr?.statusCode);
  if (dataCode === 400 || dataCode === 404 || dataCode === 406) return true;
  const msg = String(anyErr?.message || err || '').toLowerCase();
  return (
    msg.includes('bad-request') ||
    msg.includes('not-acceptable') ||
    msg.includes('item-not-found')
  );
}

export function canUseBaileys6LidAddressing(meLid: string | null | undefined): boolean {
  // Baileys 6.7.24 messages-send.js does `authState.creds?.me?.lid.split(':')[0]`;
  // require explicit `<digits>:<device>@lid` so `.split(':')[0]` yields pure digits.
  return typeof meLid === 'string' && /^\d{7,20}:\d+@lid$/i.test(meLid.trim());
}

const WA_ADV_DEVICE_SIG_PREFIX = Buffer.from([6, 1]);
const WA_ADV_HOSTED_DEVICE_SIG_PREFIX = Buffer.from([6, 6]);

function toRawBytes(val: unknown): Buffer | null {
  if (!val) return null;
  if (Buffer.isBuffer(val)) return val;
  if (val instanceof Uint8Array) return Buffer.from(val);
  if (typeof val === 'string' && val.trim()) {
    try {
      return Buffer.from(val, 'base64');
    } catch {
      return null;
    }
  }
  if (typeof val === 'object' && (val as any).type === 'Buffer' && Array.isArray((val as any).data)) {
    return Buffer.from((val as any).data);
  }
  return null;
}

function verifyXEdDsaStrict(
  libsignalMod: any,
  generateSignalPubKey: ((pub: Buffer) => Buffer) | undefined,
  pubKey: Buffer,
  msg: Buffer,
  sig: Buffer
): boolean | null {
  const verifyFn =
    libsignalMod?.curve?.verifySignature ||
    libsignalMod?.default?.curve?.verifySignature;
  if (typeof verifyFn !== 'function') return null;
  try {
    const signalPub =
      typeof generateSignalPubKey === 'function'
        ? generateSignalPubKey(pubKey)
        : pubKey.length === 32
          ? Buffer.concat([Buffer.from([5]), pubKey])
          : pubKey;
    const res = verifyFn(signalPub, msg, sig);
    // libsignal.curve.verifySignature returns boolean (false on mismatch) OR throws on malformed input
    return res !== false;
  } catch {
    return false;
  }
}

export interface AdvDeviceSignatureRepairResult {
  repaired: boolean;
  reason?: string;
  accountType?: number;
  deviceType?: number;
}

/**
 * Repairs a critical cryptographic bug in Baileys 6.7.24 (`Utils/validate-connection.js:131`):
 * For WhatsApp Business accounts with Meta Cloud coexistence (`ADVDeviceIdentity.accountType = 1 HOSTED`,
 * `deviceType = 0 E2EE`), Baileys 6.7.24 signs `account.deviceSignature` with prefix `[6, 6]`
 * (`WA_ADV_HOSTED_DEVICE_SIG_PREFIX`) instead of `[6, 1]` (`WA_ADV_DEVICE_SIG_PREFIX`).
 * Recipient phones verify `<device-identity>` with `[6, 1]`, fail verification, reject the `pkmsg`,
 * and display "Waiting for this message. This may take a while." permanently.
 *
 * Fixed upstream in Baileys 7.1.1 (`validate-connection.js:160`) by always signing `deviceMsg` with `[6, 1]`.
 */
export function repairAdvDeviceSignatureIfNeeded(
  targetCreds: any,
  baileysMod: any,
  libsignalMod?: any,
  identitySourceCreds?: any
): AdvDeviceSignatureRepairResult {
  try {
    const account = targetCreds?.account;
    const keySource = identitySourceCreds || targetCreds;
    if (!account) return { repaired: false, reason: 'no_account' };

    const proto =
      baileysMod?.proto ||
      baileysMod?.default?.proto ||
      baileysMod?.default?.default?.proto;
    const Curve =
      baileysMod?.Curve ||
      baileysMod?.default?.Curve ||
      baileysMod?.default?.default?.Curve;
    const generateSignalPubKey =
      baileysMod?.generateSignalPubKey ||
      baileysMod?.default?.generateSignalPubKey ||
      baileysMod?.default?.default?.generateSignalPubKey;

    if (!proto?.ADVDeviceIdentity?.decode || typeof Curve?.sign !== 'function') {
      return { repaired: false, reason: 'missing_crypto_helpers' };
    }

    const detailsBuf = toRawBytes(account.details);
    const accSigKeyBuf = toRawBytes(account.accountSignatureKey);
    const devSigBuf = toRawBytes(account.deviceSignature);
    const idPubBuf = toRawBytes(keySource?.signedIdentityKey?.public);
    const idPrivBuf = toRawBytes(keySource?.signedIdentityKey?.private);

    if (!detailsBuf || !accSigKeyBuf || !idPubBuf || !idPrivBuf) {
      return { repaired: false, reason: 'incomplete_fields' };
    }

    const deviceIdentity = proto.ADVDeviceIdentity.decode(detailsBuf);
    const hostedEnumVal =
      typeof proto?.ADVEncryptionType?.HOSTED === 'number' ? proto.ADVEncryptionType.HOSTED : 1;
    const accountType = Number(deviceIdentity?.accountType ?? 0);
    const deviceType = Number(deviceIdentity?.deviceType ?? 0);

    // Only E2EE companion devices (deviceType !== HOSTED) require the [6, 1] prefix.
    if (deviceType === hostedEnumVal) {
      return { repaired: false, reason: 'hosted_device_type', accountType, deviceType };
    }

    const msg61 = Buffer.concat([WA_ADV_DEVICE_SIG_PREFIX, detailsBuf, idPubBuf, accSigKeyBuf]);
    const msg66 = Buffer.concat([WA_ADV_HOSTED_DEVICE_SIG_PREFIX, detailsBuf, idPubBuf, accSigKeyBuf]);

    const verified61 = devSigBuf
      ? verifyXEdDsaStrict(libsignalMod, generateSignalPubKey, idPubBuf, msg61, devSigBuf)
      : false;
    const verified66 = devSigBuf
      ? verifyXEdDsaStrict(libsignalMod, generateSignalPubKey, idPubBuf, msg66, devSigBuf)
      : false;

    if (verified61 === true) {
      return { repaired: false, reason: 'already_valid_6_1', accountType, deviceType };
    }

    // Repair whenever [6, 1] fails (and either [6, 6] matched OR accountType === HOSTED)
    if (verified66 === true || accountType === hostedEnumVal || verified61 === false) {
      const fixedSig = Buffer.from(Curve.sign(idPrivBuf, msg61));
      const recheck = verifyXEdDsaStrict(libsignalMod, generateSignalPubKey, idPubBuf, msg61, fixedSig);
      if (recheck === false) {
        return { repaired: false, reason: 'resign_verify_failed', accountType, deviceType };
      }
      account.details = detailsBuf;
      account.accountSignatureKey = accSigKeyBuf;
      const accSigBuf = toRawBytes(account.accountSignature);
      if (accSigBuf) account.accountSignature = accSigBuf;
      account.deviceSignature = fixedSig;
      return {
        repaired: true,
        reason: verified66 === true ? 'replaced_buggy_6_6_with_6_1' : 'resigned_6_1_for_hosted_account',
        accountType,
        deviceType,
      };
    }

    return { repaired: false, reason: 'no_repair_needed', accountType, deviceType };
  } catch {
    return { repaired: false, reason: 'repair_error' };
  }
}

export function sanitizeUSyncDeviceQueryResult(result: any): any {
  if (!result || !Array.isArray(result.list)) return result;
  for (const item of result.list) {
    const devList = item?.devices?.deviceList;
    if (!Array.isArray(devList)) continue;
    item.devices.deviceList = devList.filter((entry: any) => {
      if (!entry || typeof entry !== 'object') return false;
      if (entry.isHosted === true) return false;
      const devId = Number(entry.id);
      if (devId === 99) return false;
      return true;
    });
  }
  return result;
}

class WhatsAppWebEngine {
  private sock: any = null;
  private activeAuthCreds: any = null;
  private preferLidForAccount: boolean = false;
  private socketGeneration: number = 0;
  private status: WhatsAppConnectionStatus = 'DISCONNECTED';
  private qrDataUrl: string | null = null;
  private connectedUser: { id: string; name?: string } | null = null;
  private isInitializing: boolean = false;
  private initPromise: Promise<WhatsAppServiceStatus> | null = null;
  private initialQrResolvers: Array<() => void> = [];
  private reconnectTimer: NodeJS.Timeout | null = null;
  private stableOpenTimer: NodeJS.Timeout | null = null;
  private slowRecoveryTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts: number = 0;
  private conflictAttempts: number = 0;
  private hasCheckedSession: boolean = false;
  private lastInitError: string | null = null;
  private lastError: string | null = null;
  private msgRetryCounterCache = new BaileysMemoryCache();
  private userDevicesCache = new SanitizedUserDevicesCache();
  private sentMessagesByComposite = new Map<string, { message: any; storedAt: number }>();
  private sentMessagesById = new Map<string, { message: any; storedAt: number }>();
  private resolvedTargetCache = new Map<string, ResolvedRecipientTarget>();
  private baileysBufferJson: any = null;
  private baileysProto: any = null;
  private sentCacheLoadedFromDisk = false;
  private sentCacheSaveTimer: NodeJS.Timeout | null = null;
  private lastActivityAt: number = 0;

  private getSentCacheFilePath(): string {
    return path.join(getWhatsAppAuthDir(), '.sent_cache.enc');
  }

  private loadPersistedSentCacheOnce(): void {
    if (this.sentCacheLoadedFromDisk) return;
    this.sentCacheLoadedFromDisk = true;
    try {
      const cachePath = this.getSentCacheFilePath();
      if (!fs.existsSync(cachePath)) return;
      const raw = fs.readFileSync(cachePath, 'utf8');
      const dec = decryptWaFileRaw(raw, getOrCreateWhatsAppAuthKey());
      if (!dec) return;
      const parsed = JSON.parse(dec.plaintextJson, this.baileysBufferJson?.reviver);
      if (!Array.isArray(parsed)) return;
      const now = Date.now();
      for (const item of parsed) {
        if (!item?.id || !item?.message || now - Number(item.storedAt || 0) > SENT_MESSAGE_TTL_MS) continue;
        const entry = { message: item.message, storedAt: Number(item.storedAt || now) };
        this.sentMessagesById.set(String(item.id), entry);
        if (item.jid) {
          this.sentMessagesByComposite.set(`${item.jid}::${item.id}`, entry);
        }
      }
    } catch {}
  }

  private schedulePersistSentCache(): void {
    if (this.sentCacheSaveTimer) return;
    this.sentCacheSaveTimer = setTimeout(() => {
      this.sentCacheSaveTimer = null;
      try {
        const now = Date.now();
        const items: Array<{ id: string; jid?: string; message: any; storedAt: number }> = [];
        this.sentMessagesById.forEach((entry, id) => {
          if (now - entry.storedAt > SENT_MESSAGE_TTL_MS) return;
          items.push({ id, message: entry.message, storedAt: entry.storedAt });
        });
        const trimmed = items.slice(-200);
        const jsonStr = JSON.stringify(trimmed, this.baileysBufferJson?.replacer);
        const enc = encryptWaJsonString(jsonStr, getOrCreateWhatsAppAuthKey());
        writeFileAtomicSync(this.getSentCacheFilePath(), enc);
      } catch {}
    }, 400);
    if (typeof this.sentCacheSaveTimer?.unref === 'function') {
      this.sentCacheSaveTimer.unref();
    }
  }

  public rememberSentMessage(key: { id?: string | null; remoteJid?: string | null } | undefined, message: any): void {
    const id = key?.id ? String(key.id).trim() : '';
    if (!id || !message) return;
    const now = Date.now();
    const entry = { message, storedAt: now };

    if (this.sentMessagesById.size >= MAX_SENT_MESSAGE_CACHE && !this.sentMessagesById.has(id)) {
      const oldest = this.sentMessagesById.keys().next().value;
      if (oldest !== undefined) this.sentMessagesById.delete(oldest);
    }
    this.sentMessagesById.set(id, entry);

    const jid = key?.remoteJid ? String(key.remoteJid).trim() : '';
    if (jid) {
      const compositeKey = `${jid}::${id}`;
      if (
        this.sentMessagesByComposite.size >= MAX_SENT_MESSAGE_CACHE &&
        !this.sentMessagesByComposite.has(compositeKey)
      ) {
        const oldest = this.sentMessagesByComposite.keys().next().value;
        if (oldest !== undefined) this.sentMessagesByComposite.delete(oldest);
      }
      this.sentMessagesByComposite.set(compositeKey, entry);
    }
    this.schedulePersistSentCache();
  }

  public getCachedMessage(key: { id?: string | null; remoteJid?: string | null } | undefined): any | undefined {
    this.loadPersistedSentCacheOnce();
    const id = key?.id ? String(key.id).trim() : '';
    if (!id) return undefined;
    const now = Date.now();
    const jid = key?.remoteJid ? String(key.remoteJid).trim() : '';

    const normalizeProtoMsg = (msg: any) => {
      if (!msg) return undefined;
      try {
        if (this.baileysProto?.Message?.fromObject) {
          return this.baileysProto.Message.fromObject(msg);
        }
      } catch {}
      return msg;
    };

    if (jid) {
      const compositeKey = `${jid}::${id}`;
      const compositeEntry = this.sentMessagesByComposite.get(compositeKey);
      if (compositeEntry) {
        if (now - compositeEntry.storedAt <= SENT_MESSAGE_TTL_MS) {
          return normalizeProtoMsg(compositeEntry.message);
        }
        this.sentMessagesByComposite.delete(compositeKey);
      }
    }

    // Fallback by message ID alone (critical when WhatsApp sends retry receipts with @lid instead of @s.whatsapp.net)
    const idEntry = this.sentMessagesById.get(id);
    if (idEntry) {
      if (now - idEntry.storedAt <= SENT_MESSAGE_TTL_MS) {
        return normalizeProtoMsg(idEntry.message);
      }
      this.sentMessagesById.delete(id);
    }
    return undefined;
  }

  public isTransportReady(): boolean {
    return Boolean(this.sock && this.status === 'CONNECTED' && isSocketTransportOpen(this.sock));
  }

  private emitStatusBroadcast(): void {
    const hasSavedSession = this.hasSavedCredentials();
    const transportOpen = this.isTransportReady();
    const effectiveStatus: WhatsAppConnectionStatus = transportOpen
      ? 'CONNECTED'
      : this.qrDataUrl
        ? 'PAIRING'
        : this.status === 'CONNECTED'
          ? (hasSavedSession && this.conflictAttempts === 0 ? 'RECONNECTING' : 'DISCONNECTED')
          : this.status;
    const payload = {
      connected: transportOpen,
      status: effectiveStatus,
      hasSavedSession,
      conflictBlocked: this.conflictAttempts > WHATSAPP_MAX_CONFLICT_RETRIES,
    };
    import('./networkDeviceManager')
      .then((mod) => {
        if (typeof mod?.broadcastEvent === 'function') {
          mod.broadcastEvent('SYSTEM', 'UPDATE', 'whatsapp_status', payload);
        }
      })
      .catch(() => {});
  }

  private async probeSocketLiveness(sock: any): Promise<boolean> {
    if (!isSocketTransportOpen(sock)) return false;
    if (this.lastActivityAt > 0 && Date.now() - this.lastActivityAt < WHATSAPP_IDLE_PING_THRESHOLD_MS) {
      return true;
    }
    if (typeof sock?.query !== 'function') {
      return true;
    }
    let timeoutHandle: NodeJS.Timeout | null = null;
    try {
      const PING_TIMEOUT = Symbol('PING_TIMEOUT');
      const queryPromise = Promise.resolve().then(() =>
        sock.query({
          tag: 'iq',
          attrs: { to: 's.whatsapp.net', type: 'get', xmlns: 'w:p' },
          content: [{ tag: 'ping', attrs: {} }],
        })
      );
      queryPromise.catch(() => {});
      const result = await Promise.race([
        queryPromise,
        new Promise<typeof PING_TIMEOUT>((resolve) => {
          timeoutHandle = setTimeout(() => resolve(PING_TIMEOUT), WHATSAPP_IDLE_PING_TIMEOUT_MS);
          if (typeof timeoutHandle?.unref === 'function') {
            timeoutHandle.unref();
          }
        }),
      ]);
      if (result === PING_TIMEOUT) {
        console.warn('[WhatsAppWebEngine] Idle socket ping failed/timed out; forcing clean reconnect...');
        return false;
      }
      this.lastActivityAt = Date.now();
      return true;
    } catch {
      console.warn('[WhatsAppWebEngine] Idle socket ping failed/timed out; forcing clean reconnect...');
      return false;
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
    }
  }

  private async resolveRecipientTarget(
    sock: any,
    phone: string,
    timeoutMs = 2500
  ): Promise<ResolvedRecipientTarget | null> {
    const fallbackJid = formatToWhatsAppJID(phone);
    if (!fallbackJid) return null;
    const cached = this.resolvedTargetCache.get(fallbackJid);
    if (cached && cached.registrationState === 'VERIFIED' && Date.now() - cached.cachedAt < 15 * 60 * 1000) {
      return cached;
    }
    let timer: NodeJS.Timeout | null = null;
    try {
      if (typeof sock?.onWhatsApp === 'function') {
        const lookupPromise = Promise.resolve().then(() => sock.onWhatsApp(fallbackJid));
        lookupPromise.catch(() => {});
        const lookup = await Promise.race([
          lookupPromise,
          new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), timeoutMs);
            if (typeof timer?.unref === 'function') timer.unref();
          }),
        ]);
        const resolved = resolveRecipientTargetFromLookup(fallbackJid, lookup);
        if (resolved.registrationState === 'VERIFIED') {
          this.resolvedTargetCache.set(fallbackJid, resolved);
        }
        return resolved;
      }
    } catch {
    } finally {
      if (timer) clearTimeout(timer);
    }
    return {
      pnJid: fallbackJid,
      registrationState: 'UNKNOWN',
      cachedAt: Date.now(),
    };
  }

  private extractJidUser(jid: string | null | undefined): string {
    const raw = String(jid || '').trim();
    if (!raw) return '';
    return raw.split('@')[0].split(':')[0].trim();
  }

  private resolveMeIds(sock: any): { meId: string; meUser: string; meLid: string } {
    const meId = String(sock?.authState?.creds?.me?.id || this.activeAuthCreds?.me?.id || sock?.user?.id || '').trim();
    const meLid = String(sock?.authState?.creds?.me?.lid || this.activeAuthCreds?.me?.lid || sock?.user?.lid || '').trim();
    return {
      meId,
      meUser: this.extractJidUser(meId),
      meLid,
    };
  }

  private async prewarmUserDevicesForJid(
    sock: any,
    user: string,
    jid: string,
    timeoutMs = 2500
  ): Promise<void> {
    if (!user || !jid || typeof sock?.getUSyncDevices !== 'function') return;
    if (this.userDevicesCache.get(user) !== undefined) return;
    let timer: NodeJS.Timeout | null = null;
    try {
      const fetchPromise = Promise.resolve().then(() => sock.getUSyncDevices([jid], false, true));
      fetchPromise.catch(() => {});
      const fetched = await Promise.race([
        fetchPromise,
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), timeoutMs);
          if (typeof timer?.unref === 'function') timer.unref();
        }),
      ]);
      if (Array.isArray(fetched)) {
        const cleanForUser = sanitizeBaileysDeviceList(fetched).filter((d) => d.user === user);
        this.userDevicesCache.set(user, cleanForUser);
      }
    } catch {
      // Leave unset on transient failure; recovery path will isolate to primary device if needed
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async prewarmMeUserDevices(sock: any, timeoutMs = 2500): Promise<void> {
    const { meId, meUser } = this.resolveMeIds(sock);
    if (!meUser || !meId) return;
    await this.prewarmUserDevicesForJid(sock, meUser, meId, timeoutMs);
  }

  /**
   * Pre-populates `this.userDevicesCache` for sender (`me`) and recipient BEFORE
   * `sock.sendMessage` invokes Baileys 6.7.24's internal `getUSyncDevices`.
   * This prevents hosted Business/Cloud devices (`device: 99`, `isHosted: true`) from
   * leaking into `relayMessage`'s first uncached call and triggering `400 bad-request`.
   */
  private async prewarmCleanUserDevices(sock: any, targetJid: string, timeoutMs = 2500): Promise<void> {
    if (typeof sock?.getUSyncDevices !== 'function') return;
    const { meId, meUser } = this.resolveMeIds(sock);
    const targetUser = this.extractJidUser(targetJid);
    const tasks: Array<Promise<void>> = [];
    if (meUser && meId && this.userDevicesCache.get(meUser) === undefined) {
      tasks.push(this.prewarmUserDevicesForJid(sock, meUser, meId, timeoutMs));
    }
    if (targetUser && targetUser !== meUser && this.userDevicesCache.get(targetUser) === undefined) {
      tasks.push(this.prewarmUserDevicesForJid(sock, targetUser, targetJid, timeoutMs));
    }
    if (tasks.length === 0) return;
    await Promise.all(tasks);
  }

  private setPrimaryOnlyDevicesInCache(sock: any, targetJid: string): void {
    const { meUser } = this.resolveMeIds(sock);
    const targetUser = this.extractJidUser(targetJid);
    if (meUser) {
      this.userDevicesCache.set(meUser, []);
    }
    if (targetUser) {
      this.userDevicesCache.set(targetUser, []);
    }
  }

  private async isMediaConnPoisoned(sock: any): Promise<boolean> {
    if (typeof sock?.refreshMediaConn !== 'function') return false;
    let timer: NodeJS.Timeout | null = null;
    try {
      const refreshPromise = Promise.resolve().then(() => sock.refreshMediaConn(false));
      refreshPromise.catch(() => {});
      await Promise.race([
        refreshPromise,
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), 4000);
          if (typeof timer?.unref === 'function') timer.unref();
        }),
      ]);
      return false;
    } catch {
      return true;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private formatProtocolFailureError(err: any, target: ResolvedRecipientTarget): Error {
    if (target.registrationState === 'UNREGISTERED') {
      return new Error(
        'رقم الهاتف غير مسجل في واتساب — يرجى التحقق من الرقم أو استخدام «تعديل الرقم وإرسال».'
      );
    }
    if (isBaileysProtocolRefusalError(err)) {
      const code = Number(err?.data ?? err?.output?.statusCode ?? err?.statusCode) || 400;
      return new Error(
        `رفض خادم واتساب طلب الإرسال مؤقتاً (${code}: ${err?.message || 'bad-request'}) رغم صحة الرقم — جرّب «إعادة إرسال» أو أعد ربط جلسة واتساب ويب بالباركود أو استخدم «مشاركة مباشرة».`
      );
    }
    return err instanceof Error ? err : new Error(String(err || 'تعذر إرسال الرسالة عبر واتساب ويب.'));
  }

  private async dispatchWithProtocolRecovery(params: {
    phone: string;
    isMedia: boolean;
    waitMs: number;
    sendFn: (sock: any, jid: string) => Promise<any>;
  }): Promise<{ res: any; deliveredTo: string }> {
    let sock = await this.ensureActiveSocket(params.waitMs);
    const [target] = await Promise.all([
      this.resolveRecipientTarget(sock, params.phone, 2500),
      this.prewarmMeUserDevices(sock, 2500),
    ]);
    if (!target || !target.pnJid) {
      throw new Error('رقم هاتف المريض غير صالح لإرسال رسائل واتساب.');
    }

    const logDiag = (stage: string, err: any, jidDomain: string) => {
      const code = err?.data ?? err?.output?.statusCode ?? err?.statusCode ?? 'none';
      const topFrame = String(err?.stack || '')
        .split(/\r?\n/)
        .slice(1, 3)
        .map((s) => s.trim())
        .join(' | ');
      console.warn(
        `[WhatsAppWebEngine] send stage=${stage} domain=${jidDomain} reg=${target.registrationState} hasLid=${Boolean(target.lidJid)} code=${code} msg=${err?.message || err}${topFrame ? ` frame=${topFrame}` : ''}`
      );
    };

    const { meLid } = this.resolveMeIds(sock);
    const canUseLid = Boolean(target.lidJid && canUseBaileys6LidAddressing(meLid));

    // Fast path for accounts already proven to require LID addressing (avoids redundant uploads & 400 roundtrips)
    if (this.preferLidForAccount && canUseLid && target.lidJid) {
      await this.prewarmCleanUserDevices(sock, target.lidJid, 2500);
      try {
        const res = await params.sendFn(sock, target.lidJid);
        this.lastActivityAt = Date.now();
        return { res, deliveredTo: target.lidJid };
      } catch (fastLidErr: any) {
        logDiag('fast_lid', fastLidErr, 'lid');
        let currentFastErr: any = fastLidErr;

        const fastNeedsTransportReconnect =
          !isPermanentWhatsAppError(fastLidErr) &&
          (isRecoverableTransportOrMediaError(fastLidErr) ||
            (params.isMedia && (await this.isMediaConnPoisoned(sock))));

        if (
          fastNeedsTransportReconnect &&
          this.hasSavedCredentials() &&
          this.conflictAttempts <= WHATSAPP_MAX_CONFLICT_RETRIES
        ) {
          console.warn(
            `[WhatsAppWebEngine] Recoverable transport/media failure on fast_lid (${fastLidErr?.message || fastLidErr}); forcing clean reconnect once...`
          );
          try {
            await this.initSocket(true);
            sock = await this.ensureActiveSocket(Math.min(Math.max(params.waitMs, 6000), 12000), {
              wakeFromSlowRecovery: true,
            });
            await this.prewarmCleanUserDevices(sock, target.lidJid, 2500);
            const res = await params.sendFn(sock, target.lidJid);
            this.lastActivityAt = Date.now();
            return { res, deliveredTo: target.lidJid };
          } catch (fastLidRecErr: any) {
            currentFastErr = fastLidRecErr;
            logDiag('fast_lid_transport_reconnect', fastLidRecErr, 'lid');
          }
        }

        if (!isBaileysProtocolRefusalError(currentFastErr)) {
          throw currentFastErr;
        }
        try {
          this.setPrimaryOnlyDevicesInCache(sock, target.lidJid);
          const res = await params.sendFn(sock, target.lidJid);
          this.lastActivityAt = Date.now();
          return { res, deliveredTo: target.lidJid };
        } catch (fastLidPrimaryErr: any) {
          logDiag('fast_lid_primary_only', fastLidPrimaryErr, 'lid');
          this.preferLidForAccount = false;
        }
      }
    }

    // Attempt 1: Standard PN JID with hosted-device-sanitized userDevicesCache
    await this.prewarmCleanUserDevices(sock, target.pnJid, 2500);
    try {
      const res = await params.sendFn(sock, target.pnJid);
      this.lastActivityAt = Date.now();
      return { res, deliveredTo: target.pnJid };
    } catch (firstErr: any) {
      logDiag('primary_pn', firstErr, 's.whatsapp.net');
      let lastErr: any = firstErr;

      // Recovery A: Recoverable transport/timeout errors OR poisoned Baileys `mediaConn` promise.
      // Force ONE clean socket reconnect using saved encrypted credentials before giving up or falling into protocol refusal paths.
      const recoverableTransport = isRecoverableTransportOrMediaError(firstErr);
      const poisonedMedia =
        !recoverableTransport &&
        !isPermanentWhatsAppError(firstErr) &&
        params.isMedia &&
        (await this.isMediaConnPoisoned(sock));

      if (
        (recoverableTransport || poisonedMedia) &&
        this.hasSavedCredentials() &&
        this.conflictAttempts <= WHATSAPP_MAX_CONFLICT_RETRIES
      ) {
        console.warn(
          `[WhatsAppWebEngine] ${poisonedMedia ? 'Detected poisoned mediaConn promise' : 'Recoverable transport/media error'} (${firstErr?.message || firstErr}); refreshing session socket once...`
        );
        try {
          await this.initSocket(true);
          sock = await this.ensureActiveSocket(Math.min(Math.max(params.waitMs, 6000), 12000), {
            wakeFromSlowRecovery: true,
          });
          await this.prewarmCleanUserDevices(sock, target.pnJid, 2500);
          const res = await params.sendFn(sock, target.pnJid);
          this.lastActivityAt = Date.now();
          return { res, deliveredTo: target.pnJid };
        } catch (transportRecErr: any) {
          lastErr = transportRecErr;
          logDiag('transport_or_media_reconnect', transportRecErr, 's.whatsapp.net');
        }
      }

      if (!isBaileysProtocolRefusalError(lastErr)) {
        throw lastErr;
      }

      // Recovery B: Isolate to primary devices only (bypasses any stale/refused/hosted companion devices
      // belonging to either sender or recipient that cause Baileys 6.7.24 assertSessions to fail the whole batch).
      try {
        this.setPrimaryOnlyDevicesInCache(sock, target.pnJid);
        const res = await params.sendFn(sock, target.pnJid);
        this.lastActivityAt = Date.now();
        return { res, deliveredTo: target.pnJid };
      } catch (primaryOnlyErr: any) {
        lastErr = primaryOnlyErr;
        logDiag('pn_primary_only', primaryOnlyErr, 's.whatsapp.net');
      }

      // Recovery C: LID addressing fallback for 2026 LID-enforced accounts/recipients where WhatsApp
      // rejects PN-addressed encrypt pre-key fetches with 400 bad-request.
      const { meLid: latestMeLid } = this.resolveMeIds(sock);
      if (target.lidJid && canUseBaileys6LidAddressing(latestMeLid)) {
        try {
          this.setPrimaryOnlyDevicesInCache(sock, target.lidJid);
          const res = await params.sendFn(sock, target.lidJid);
          this.preferLidForAccount = true;
          this.lastActivityAt = Date.now();
          return { res, deliveredTo: target.lidJid };
        } catch (lidErr: any) {
          lastErr = lidErr;
          logDiag('lid_primary_only', lidErr, 'lid');
        }
      }

      throw this.formatProtocolFailureError(lastErr, target);
    }
  }

  private cleanupSocket(sockInstance: any) {
    if (!sockInstance) return;
    try {
      sockInstance.ev?.removeAllListeners?.('connection.update');
      sockInstance.ev?.removeAllListeners?.('creds.update');
      sockInstance.ev?.removeAllListeners?.('messages.upsert');
      sockInstance.end?.(undefined);
    } catch {}
  }

  private notifyInitialQrOrOpen() {
    if (this.initialQrResolvers.length > 0) {
      const resolvers = this.initialQrResolvers.splice(0, this.initialQrResolvers.length);
      for (const resolve of resolvers) {
        try {
          resolve();
        } catch {}
      }
    }
  }

  private waitForInitialQrOrOpen(timeoutMs = 8000): Promise<void> {
    if (this.isTransportReady() || (this.status === 'PAIRING' && Boolean(this.qrDataUrl))) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      this.initialQrResolvers.push(done);
    });
  }

  public hasSavedCredentials(): boolean {
    try {
      const authDir = getWhatsAppAuthDir();
      const credsPath = path.join(authDir, 'creds.json');
      if (!fs.existsSync(credsPath)) return false;
      const raw = fs.readFileSync(credsPath, 'utf8');
      if (!raw || !raw.trim()) return false;
      const dec = decryptWaFileRaw(raw, getOrCreateWhatsAppAuthKey());
      if (!dec) return false;
      const parsed = JSON.parse(dec.plaintextJson);
      return Boolean(parsed?.me?.id || parsed?.registered === true);
    } catch {
      return false;
    }
  }

  public checkExistingSession() {
    if (this.hasCheckedSession) return;
    this.hasCheckedSession = true;
    if (
      typeof process !== 'undefined' &&
      (process.env.NEXT_PHASE === 'phase-production-build' || process.env.LAB_LAN_CLIENT_MODE === '1')
    ) {
      return;
    }
    try {
      if (this.hasSavedCredentials()) {
        console.log('[WhatsAppWebEngine] Saved session detected, auto-reconnecting in background...');
        this.initSocket(false).catch((err) => {
          console.warn('[WhatsAppWebEngine] Background session restore error:', err?.message);
        });
      }
    } catch (err) {
      console.warn('[WhatsAppWebEngine] checkExistingSession error:', err);
    }
  }

  private clearSlowRecoveryTimer() {
    if (this.slowRecoveryTimer) {
      clearTimeout(this.slowRecoveryTimer);
      this.slowRecoveryTimer = null;
    }
  }

  private isOfflineNetworkError(err: any): boolean {
    const code = String(err?.code || err?.output?.payload?.code || '').toUpperCase();
    const msg = String(err?.message || err || '').toLowerCase();
    return (
      code === 'ENOTFOUND' ||
      code === 'EAI_AGAIN' ||
      code === 'ENETUNREACH' ||
      code === 'EHOSTUNREACH' ||
      code === 'ECONNREFUSED' ||
      msg.includes('enotfound') ||
      msg.includes('eai_again') ||
      msg.includes('enetunreach') ||
      msg.includes('getaddrinfo') ||
      msg.includes('network is unreachable')
    );
  }

  private scheduleSlowRecoveryProbe() {
    this.clearSlowRecoveryTimer();
    if (!this.hasSavedCredentials() || this.conflictAttempts > WHATSAPP_MAX_CONFLICT_RETRIES) {
      return;
    }
    this.slowRecoveryTimer = setTimeout(() => {
      this.slowRecoveryTimer = null;
      if (
        this.isTransportReady() ||
        (this.sock && (this.status === 'PAIRING' || this.status === 'RECONNECTING')) ||
        this.isInitializing ||
        this.conflictAttempts > WHATSAPP_MAX_CONFLICT_RETRIES ||
        !this.hasSavedCredentials()
      ) {
        return;
      }
      console.log('[WhatsAppWebEngine] Running gentle 5-minute slow recovery probe...');
      this.initSocket(false, true).catch((err) => {
        console.warn('[WhatsAppWebEngine] Slow recovery probe failed:', err?.message || err);
        if (!this.isTransportReady() && this.hasSavedCredentials()) {
          this.scheduleSlowRecoveryProbe();
        }
      });
    }, WHATSAPP_SLOW_RECOVERY_MS);
    if (typeof this.slowRecoveryTimer?.unref === 'function') {
      this.slowRecoveryTimer.unref();
    }
  }

  public async initSocket(forceRestart = false, fromSlowProbe = false): Promise<WhatsAppServiceStatus> {
    if (forceRestart) {
      this.reconnectAttempts = 0;
      this.conflictAttempts = 0;
      this.clearSlowRecoveryTimer();
      this.lastError = null;
      this.lastInitError = null;
    } else {
      if (this.conflictAttempts > WHATSAPP_MAX_CONFLICT_RETRIES) {
        return this.getStatus();
      }
      if (!fromSlowProbe && this.reconnectAttempts >= WHATSAPP_MAX_FAST_RECONNECT_ATTEMPTS) {
        if (this.hasSavedCredentials() && !this.slowRecoveryTimer) {
          this.scheduleSlowRecoveryProbe();
        }
        return this.getStatus();
      }
      if (this.sock && this.status === 'CONNECTED') {
        if (this.isTransportReady()) {
          return this.getStatus();
        }
        // Socket exists with status === 'CONNECTED' but transport is closed — proceed to rebuild
      }
      if (this.sock && (this.status === 'PAIRING' || this.status === 'RECONNECTING')) {
        await this.waitForInitialQrOrOpen(1500);
        return this.getStatus();
      }
      if (this.isInitializing && this.initPromise) {
        return await this.initPromise;
      }
    }

    const runInit = async (): Promise<WhatsAppServiceStatus> => {
      this.isInitializing = true;
      const prevStatus = this.status;
      const initStatus: WhatsAppConnectionStatus = this.hasSavedCredentials() ? 'RECONNECTING' : 'PAIRING';
      this.status = initStatus;
      if (initStatus === 'RECONNECTING' || prevStatus === 'CONNECTED') {
        this.emitStatusBroadcast();
      }
      if (!fromSlowProbe) {
        this.lastInitError = null;
        this.lastError = null;
      }
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      if (this.stableOpenTimer) {
        clearTimeout(this.stableOpenTimer);
        this.stableOpenTimer = null;
      }
      this.clearSlowRecoveryTimer();

      if (this.sock) {
        this.cleanupSocket(this.sock);
        this.sock = null;
        this.lastActivityAt = 0;
        if (forceRestart) {
          this.qrDataUrl = null;
        }
      }

      const currentGen = ++this.socketGeneration;

      try {
        const baileysMod = await loadNodeModule('@whiskeysockets/baileys');
        const makeWASocket =
          (typeof baileysMod === 'function' ? baileysMod : null) ||
          baileysMod.default?.default ||
          baileysMod.default ||
          baileysMod.makeWASocket ||
          baileysMod;
        const useMultiFileAuthState =
          baileysMod.useMultiFileAuthState ||
          baileysMod.default?.useMultiFileAuthState ||
          baileysMod.default?.default?.useMultiFileAuthState;
        const DisconnectReason =
          baileysMod.DisconnectReason ||
          baileysMod.default?.DisconnectReason ||
          baileysMod.default?.default?.DisconnectReason;
        const makeCacheableSignalKeyStore =
          baileysMod.makeCacheableSignalKeyStore ||
          baileysMod.default?.makeCacheableSignalKeyStore ||
          baileysMod.default?.default?.makeCacheableSignalKeyStore;
        const fetchLatestBaileysVersion =
          baileysMod.fetchLatestBaileysVersion ||
          baileysMod.default?.fetchLatestBaileysVersion ||
          baileysMod.default?.default?.fetchLatestBaileysVersion;
        const Browsers =
          baileysMod.Browsers ||
          baileysMod.default?.Browsers ||
          baileysMod.default?.default?.Browsers;
        const pinoMod = await loadNodeModule('pino');
        const pino = pinoMod.default || pinoMod;
        const qrMod = await loadNodeModule('qrcode');
        const QRCode = qrMod.default || qrMod;

        const authDir = getWhatsAppAuthDir();
        this.baileysBufferJson =
          baileysMod?.BufferJSON ||
          baileysMod?.default?.BufferJSON ||
          baileysMod?.default?.default?.BufferJSON ||
          null;
        this.baileysProto =
          baileysMod?.proto ||
          baileysMod?.default?.proto ||
          baileysMod?.default?.default?.proto ||
          null;
        this.loadPersistedSentCacheOnce();
        const libsignalMod = await loadNodeModule('libsignal').catch(() => null);
        const { state, saveCreds } = await encryptedMultiFileAuthState(authDir, baileysMod);

        // Repair Baileys 6.7.24 ADV deviceSignature bug ([6,6] -> [6,1]) on existing Business Cloud accounts
        // and purge stale Signal sessions that peers could not decrypt under the buggy [6,6] signature.
        const advRepair = repairAdvDeviceSignatureIfNeeded(state.creds, baileysMod, libsignalMod);
        if (advRepair.repaired) {
          console.warn(
            `[WhatsAppWebEngine] Repaired ADV deviceSignature (${advRepair.reason}, accountType=${advRepair.accountType}, deviceType=${advRepair.deviceType}); purging stale peer Signal sessions...`
          );
          try {
            await saveCreds();
          } catch {}
          try {
            const authFiles = fs.readdirSync(authDir);
            let purgedSessions = 0;
            for (const f of authFiles) {
              if (f.startsWith('session-') && f.endsWith('.json')) {
                try {
                  fs.unlinkSync(path.join(authDir, f));
                  purgedSessions += 1;
                } catch {}
              }
            }
            console.warn(`[WhatsAppWebEngine] Cleared ${purgedSessions} stale Signal session file(s) after ADV signature repair.`);
          } catch {}
        }

        this.activeAuthCreds = state.creds;
        // Silence internal Baileys Signal decrypt counter/prekey & raw SessionEntry buffer dumps
        // so rotating engine.log (5 MB) is never flooded; operational status is logged via [WhatsAppWebEngine].
        const logger = pino({ level: 'silent' });

        // Fetch latest WA Web protocol version with a short timeout fallback so offline/slow boots never hang
        let waVersion: [number, number, number] | undefined;
        if (typeof fetchLatestBaileysVersion === 'function') {
          try {
            const fetched = await Promise.race([
              fetchLatestBaileysVersion(),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
            ]);
            if (fetched && Array.isArray(fetched.version) && fetched.version.length === 3) {
              waVersion = fetched.version as [number, number, number];
            }
          } catch {}
        }

        const cachedAuth =
          typeof makeCacheableSignalKeyStore === 'function' && state?.keys
            ? {
                creds: state.creds,
                keys: makeCacheableSignalKeyStore(state.keys, logger),
              }
            : state;

        const browserFingerprint =
          typeof Browsers?.appropriate === 'function'
            ? Browsers.appropriate('Desktop')
            : ['Labryo Clinical LIMS', 'Chrome', '1.5.12'];

        const socketConfig: any = {
          ...(waVersion ? { version: waVersion } : {}),
          auth: cachedAuth,
          printQRInTerminal: false,
          logger,
          browser: browserFingerprint,
          syncFullHistory: false,
          shouldSyncHistoryMessage: () => false,
          markOnlineOnConnect: false,
          connectTimeoutMs: 45000,
          keepAliveIntervalMs: 20000,
          defaultQueryTimeoutMs: 60000,
          retryRequestDelayMs: 500,
          msgRetryCounterCache: this.msgRetryCounterCache,
          userDevicesCache: this.userDevicesCache,
          // Critical for preventing "Waiting for this message. This may take a while" on recipient & linked phones
          getMessage: async (key: any) => {
            return this.getCachedMessage(key);
          },
        };

        this.status = this.hasSavedCredentials() ? 'RECONNECTING' : 'PAIRING';
        const sock = makeWASocket(socketConfig);
        this.sock = sock;

        // Intercept executeUSyncQuery so hosted devices (id === 99 / isHosted === true) are stripped
        // even when Baileys calls getUSyncDevices with useUserDevicesCache=false (e.g. retry receipts).
        if (typeof sock?.executeUSyncQuery === 'function') {
          const origExecuteUSyncQuery = sock.executeUSyncQuery.bind(sock);
          sock.executeUSyncQuery = async (usyncQuery: any) => {
            const res = await origExecuteUSyncQuery(usyncQuery);
            return sanitizeUSyncDeviceQueryResult(res);
          };
        }

        // Replace Baileys 6.7.24's CB:iq,,pair-success listener so new QR pairings on Business accounts
        // with Meta Cloud coexistence (accountType=1 HOSTED, deviceType=0 E2EE) ALWAYS sign pair-device-sign
        // with WA_ADV_DEVICE_SIG_PREFIX ([6,1]) instead of buggy [6,6] (prevents "Waiting for this message").
        const configureSuccessfulPairing =
          baileysMod?.configureSuccessfulPairing ||
          baileysMod?.default?.configureSuccessfulPairing ||
          baileysMod?.default?.default?.configureSuccessfulPairing;
        const encodeSignedDeviceIdentity =
          baileysMod?.encodeSignedDeviceIdentity ||
          baileysMod?.default?.encodeSignedDeviceIdentity ||
          baileysMod?.default?.default?.encodeSignedDeviceIdentity;
        const getBinaryNodeChild =
          baileysMod?.getBinaryNodeChild ||
          baileysMod?.default?.getBinaryNodeChild ||
          baileysMod?.default?.default?.getBinaryNodeChild;

        if (
          sock?.ws &&
          typeof sock.ws.removeAllListeners === 'function' &&
          typeof sock.ws.on === 'function' &&
          typeof sock.sendNode === 'function' &&
          typeof configureSuccessfulPairing === 'function' &&
          typeof encodeSignedDeviceIdentity === 'function'
        ) {
          sock.ws.removeAllListeners('CB:iq,,pair-success');
          sock.ws.on('CB:iq,,pair-success', async (stanza: any) => {
            try {
              const { reply, creds: updatedCreds } = configureSuccessfulPairing(stanza, state.creds);
              // Capture device lid if supplied by server (mirrors Baileys 7.1.1 validate-connection.js:140)
              if (typeof getBinaryNodeChild === 'function') {
                const pairSuccessNode = getBinaryNodeChild(stanza, 'pair-success');
                const deviceNode = pairSuccessNode ? getBinaryNodeChild(pairSuccessNode, 'device') : null;
                if (deviceNode?.attrs?.lid && updatedCreds?.me && !updatedCreds.me.lid) {
                  updatedCreds.me.lid = deviceNode.attrs.lid;
                }
              }
              const pairRepair = repairAdvDeviceSignatureIfNeeded(
                updatedCreds,
                baileysMod,
                libsignalMod,
                state.creds
              );
              if (pairRepair.repaired && updatedCreds?.account) {
                console.warn(
                  `[WhatsAppWebEngine] Fixed pair-device-sign ADV deviceSignature (${pairRepair.reason}) before sending pairing reply.`
                );
                const pairSignNode =
                  typeof getBinaryNodeChild === 'function'
                    ? getBinaryNodeChild(reply, 'pair-device-sign')
                    : Array.isArray(reply?.content)
                      ? reply.content.find((c: any) => c?.tag === 'pair-device-sign')
                      : null;
                const devIdNode =
                  pairSignNode && typeof getBinaryNodeChild === 'function'
                    ? getBinaryNodeChild(pairSignNode, 'device-identity')
                    : Array.isArray(pairSignNode?.content)
                      ? pairSignNode.content.find((c: any) => c?.tag === 'device-identity')
                      : null;
                if (devIdNode) {
                  devIdNode.content = encodeSignedDeviceIdentity(updatedCreds.account, false);
                }
              }
              sock.ev.emit('creds.update', updatedCreds);
              sock.ev.emit('connection.update', { isNewLogin: true, qr: undefined });
              await sock.sendNode(reply);
            } catch (pairErr: any) {
              console.warn('[WhatsAppWebEngine] Error in pair-success handler:', pairErr?.message || pairErr);
              try {
                sock.end?.(pairErr);
              } catch {}
            }
          });
        }

        sock.ev.on('creds.update', async () => {
          repairAdvDeviceSignatureIfNeeded(state.creds, baileysMod, libsignalMod);
          await saveCreds();
        });

        // Cache outgoing messages emitted by Baileys so retry receipts from the linked primary phone decrypt seamlessly
        sock.ev.on('messages.upsert', (upsert: any) => {
          if (currentGen !== this.socketGeneration) return;
          this.lastActivityAt = Date.now();
          try {
            const list = Array.isArray(upsert?.messages) ? upsert.messages : [];
            for (const msg of list) {
              if (msg?.key?.fromMe && msg?.message) {
                this.rememberSentMessage(msg.key, msg.message);
              }
            }
          } catch {}
        });

        sock.ev.on('connection.update', async (update: any) => {
          if (currentGen !== this.socketGeneration) return;
          const { connection, lastDisconnect, qr } = update;

          if (qr) {
            try {
              this.qrDataUrl = await QRCode.toDataURL(qr, {
                margin: 2,
                width: 300,
                color: {
                  dark: '#0f172a',
                  light: '#ffffff',
                },
              });
              this.status = 'PAIRING';
              this.notifyInitialQrOrOpen();
              console.log('[WhatsAppWebEngine] QR code generated and ready for scanning.');
            } catch (qrErr) {
              console.error('[WhatsAppWebEngine] Error generating QR code:', qrErr);
            }
          }

          if (connection === 'open') {
            this.status = 'CONNECTED';
            this.lastActivityAt = Date.now();
            this.qrDataUrl = null;
            this.lastError = null;
            this.lastInitError = null;
            this.clearSlowRecoveryTimer();
            if (this.stableOpenTimer) {
              clearTimeout(this.stableOpenTimer);
            }
            this.stableOpenTimer = setTimeout(() => {
              this.reconnectAttempts = 0;
              this.conflictAttempts = 0;
              this.stableOpenTimer = null;
            }, 15000);
            if (typeof this.stableOpenTimer?.unref === 'function') {
              this.stableOpenTimer.unref();
            }
            const rawId = sock.user?.id || '';
            const cleanId = rawId.split(':')[0].split('@')[0];
            this.connectedUser = {
              id: cleanId || this.connectedUser?.id || 'متصل',
              name: sock.user?.name || this.connectedUser?.name || undefined,
            };
            this.notifyInitialQrOrOpen();
            this.emitStatusBroadcast();
            console.log('✅ [WhatsAppWebEngine] Connected successfully (session active)');
            // Proactively warm sender device list in background so first send avoids extra USync wait
            this.prewarmMeUserDevices(sock, 2500).catch(() => {});
            // Lazily flush any pending WhatsApp OutboxJob entries upon reconnect
            import('./outboxWorker')
              .then((mod) => mod.notifyOutboxWorker())
              .catch(() => {});
          }

          if (connection === 'close') {
            if (this.stableOpenTimer) {
              clearTimeout(this.stableOpenTimer);
              this.stableOpenTimer = null;
            }
            const statusCode =
              lastDisconnect?.error?.output?.statusCode ||
              lastDisconnect?.error?.statusCode;
            const isLoggedOut = statusCode === DisconnectReason?.loggedOut || statusCode === 401;
            const isBadMac = String(lastDisconnect?.error?.message || '').includes('Bad MAC');
            const isConflict = statusCode === DisconnectReason?.connectionReplaced || statusCode === 440;
            console.log(`⚠️ [WhatsAppWebEngine] Connection closed. Status: ${statusCode}, LoggedOut: ${isLoggedOut}, Conflict: ${isConflict}`);

            this.cleanupSocket(sock);
            if (this.sock === sock) {
              this.sock = null;
            }
            this.lastActivityAt = 0;

            if (isLoggedOut || isBadMac) {
              console.warn('[WhatsAppWebEngine] Session corrupted or logged out, resetting session credentials.');
              this.reconnectAttempts = 0;
              this.conflictAttempts = 0;
              this.clearSlowRecoveryTimer();
              await this.logout();
            } else if (isConflict) {
              this.conflictAttempts++;
              if (this.reconnectTimer) {
                clearTimeout(this.reconnectTimer);
                this.reconnectTimer = null;
              }
              this.clearSlowRecoveryTimer();

              if (this.conflictAttempts <= WHATSAPP_MAX_CONFLICT_RETRIES && this.hasSavedCredentials()) {
                this.status = 'RECONNECTING';
                const conflictDelay = computeConflictBackoffMs(this.conflictAttempts);
                this.lastError = `تعارض مؤقت في جلسة واتساب ويب (440) — محاولة استعادة ${this.conflictAttempts}/${WHATSAPP_MAX_CONFLICT_RETRIES}. يمكنك استخدام «المشاركة المباشرة» فوراً كبديل.`;
                this.lastInitError = this.lastError;
                console.warn(
                  `[WhatsAppWebEngine] Session conflict (440), backoff retry ${this.conflictAttempts}/${WHATSAPP_MAX_CONFLICT_RETRIES} in ${conflictDelay}ms`
                );
                this.reconnectTimer = setTimeout(() => {
                  this.reconnectTimer = null;
                  if (!this.sock && this.hasSavedCredentials()) {
                    this.initSocket(false).catch(() => {});
                  }
                }, conflictDelay);
                if (typeof this.reconnectTimer?.unref === 'function') {
                  this.reconnectTimer.unref();
                }
              } else {
                this.status = 'DISCONNECTED';
                this.connectedUser = null;
                this.lastError =
                  'تعارض في جلسة واتساب ويب (440): توجد جلسة واتساب ويب أخرى نشطة على جهاز أو متصفح آخر. تم إيقاف إعادة الاتصال التلقائي؛ يمكنك استخدام «المشاركة المباشرة» فوراً كبديل، أو إغلاق الجلسة الأخرى وإعادة الربط من الإعدادات.';
                this.lastInitError = this.lastError;
                console.warn(
                  '[WhatsAppWebEngine] Conflict retry limit reached (3). Auto-reconnect halted; Direct Share fallback advised.'
                );
              }
              this.emitStatusBroadcast();
            } else if (this.hasSavedCredentials() && this.reconnectAttempts < WHATSAPP_MAX_FAST_RECONNECT_ATTEMPTS) {
              this.status = 'RECONNECTING';
              this.reconnectAttempts++;
              const isRestartRequired = statusCode === 515 || statusCode === DisconnectReason?.restartRequired;
              const base = isRestartRequired
                ? 800
                : Math.min(60000, Math.round(3000 * Math.pow(1.8, this.reconnectAttempts)));
              const delay = isRestartRequired
                ? 800
                : Math.round(base * (0.85 + Math.random() * 0.3));
              if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
              this.reconnectTimer = setTimeout(() => {
                this.reconnectTimer = null;
                this.initSocket(false).catch((e) => {
                  console.warn('[WhatsAppWebEngine] Reconnect attempt failed:', e?.message);
                });
              }, delay);
              if (typeof this.reconnectTimer?.unref === 'function') {
                this.reconnectTimer.unref();
              }
              this.emitStatusBroadcast();
            } else {
              this.status = 'DISCONNECTED';
              this.connectedUser = null;
              if (this.reconnectAttempts >= WHATSAPP_MAX_FAST_RECONNECT_ATTEMPTS) {
                this.lastError =
                  'تعذر استقرار اتصال واتساب ويب حالياً بعد عدة محاولات. سيتم فحص الاستعادة تلقائياً كل 5 دقائق، ويمكنك استخدام «المشاركة المباشرة» فوراً كبديل أو إعادة الاتصال من إعدادات الواتساب.';
                this.lastInitError = this.lastError;
                if (this.hasSavedCredentials()) {
                  this.scheduleSlowRecoveryProbe();
                }
              }
              this.emitStatusBroadcast();
            }
            this.notifyInitialQrOrOpen();
          }
        });

        await this.waitForInitialQrOrOpen(forceRestart ? 5000 : 1500);
        return this.getStatus();
      } catch (err: any) {
        const isOffline = this.isOfflineNetworkError(err);
        if (isOffline) {
          console.info('[WhatsAppWebEngine] Offline / DNS unreachable (normal in offline lab mode):', err?.message || err);
        } else {
          console.warn('[WhatsAppWebEngine] initSocket notice:', err?.message || err);
        }
        this.status = 'DISCONNECTED';
        this.lastInitError = isOffline
          ? 'لا يوجد اتصال بالإنترنت حالياً — يعمل النظام بشكل كامل محلياً ويمكنك استخدام المشاركة المباشرة عند عودة الشبكة.'
          : err?.message || String(err);
        this.lastError = this.lastInitError;
        this.notifyInitialQrOrOpen();
        this.emitStatusBroadcast();
        if (isOffline && !forceRestart) {
          if (this.hasSavedCredentials()) {
            this.scheduleSlowRecoveryProbe();
          }
          return this.getStatus();
        }
        throw err;
      } finally {
        this.isInitializing = false;
        this.initPromise = null;
      }
    };

    this.initPromise = runInit();
    return await this.initPromise;
  }

  public async wakeIfNeeded(reason = 'manual'): Promise<WhatsAppServiceStatus> {
    if (!this.hasSavedCredentials()) {
      return this.getStatus();
    }
    if (this.conflictAttempts > WHATSAPP_MAX_CONFLICT_RETRIES) {
      return this.getStatus();
    }
    if (this.isTransportReady()) {
      if (
        this.lastActivityAt > 0 &&
        Date.now() - this.lastActivityAt >= WHATSAPP_IDLE_PING_THRESHOLD_MS
      ) {
        const alive = await this.probeSocketLiveness(this.sock);
        if (alive) {
          return this.getStatus();
        }
        const deadSock = this.sock;
        this.cleanupSocket(deadSock);
        if (this.sock === deadSock) {
          this.sock = null;
        }
        this.lastActivityAt = 0;
        this.status = 'RECONNECTING';
        this.emitStatusBroadcast();
      } else {
        return this.getStatus();
      }
    }

    if (this.isInitializing && this.initPromise) {
      await this.initPromise.catch(() => {});
      return this.getStatus();
    }

    console.log(`[WhatsAppWebEngine] Waking WhatsApp Web session on demand (reason=${reason})...`);
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempts = 0;
    this.clearSlowRecoveryTimer();
    await this.initSocket(true).catch((err) => {
      console.warn('[WhatsAppWebEngine] wakeIfNeeded reconnect failed:', err?.message || err);
    });
    return this.getStatus();
  }

  private async ensureActiveSocket(
    maxWaitMs = 10000,
    opts?: { wakeFromSlowRecovery?: boolean }
  ): Promise<any> {
    let deadSocketDetected = false;
    if (this.isTransportReady()) {
      const alive = await this.probeSocketLiveness(this.sock);
      if (alive) {
        return this.sock;
      }
      deadSocketDetected = true;
      const deadSock = this.sock;
      this.cleanupSocket(deadSock);
      if (this.sock === deadSock) {
        this.sock = null;
      }
      this.lastActivityAt = 0;
      this.status = this.hasSavedCredentials() ? 'RECONNECTING' : 'DISCONNECTED';
      this.emitStatusBroadcast();
    }

    if (maxWaitMs <= 0) {
      throw new Error('جلسة واتساب ويب غير متصلة. يرجى فتح الإعدادات ومسح رمز الباركود (QR) لربط الحساب أولاً.');
    }

    const deadline = Date.now() + maxWaitMs;
    if (this.hasSavedCredentials() && this.conflictAttempts <= WHATSAPP_MAX_CONFLICT_RETRIES) {
      if (this.isInitializing && this.initPromise) {
        await this.initPromise.catch(() => {});
      } else if (
        deadSocketDetected ||
        (opts?.wakeFromSlowRecovery !== false &&
          (this.reconnectAttempts >= WHATSAPP_MAX_FAST_RECONNECT_ATTEMPTS || !this.sock))
      ) {
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
        this.clearSlowRecoveryTimer();
        this.reconnectAttempts = 0;
        await this.initSocket(true).catch(() => {});
      } else {
        await this.initSocket(false).catch(() => {});
      }
    }

    while (Date.now() < deadline) {
      if (this.isTransportReady()) {
        return this.sock;
      }
      await new Promise((r) => setTimeout(r, 350));
    }
    if (this.isTransportReady()) {
      return this.sock;
    }
    throw new Error('جلسة واتساب ويب غير متصلة. يرجى فتح الإعدادات ومسح رمز الباركود (QR) لربط الحساب أولاً.');
  }

  public getStatus(_waitForQr = false): WhatsAppServiceStatus {
    if (!this.hasCheckedSession && !this.sock) {
      this.checkExistingSession();
    }
    const hasSavedSession = this.hasSavedCredentials();
    const transportOpen = this.isTransportReady();
    const effectiveStatus: WhatsAppConnectionStatus = transportOpen
      ? 'CONNECTED'
      : this.qrDataUrl
        ? 'PAIRING'
        : this.status === 'CONNECTED'
          ? (hasSavedSession && this.conflictAttempts === 0 ? 'RECONNECTING' : 'DISCONNECTED')
          : this.status;
    return {
      connected: transportOpen,
      status: effectiveStatus,
      reconnecting: effectiveStatus === 'RECONNECTING',
      user: this.connectedUser?.id,
      userName: this.connectedUser?.name,
      qr: this.qrDataUrl || undefined,
      qrDataUrl: this.qrDataUrl || undefined,
      hasSavedSession,
      lastError: this.lastError || this.lastInitError || undefined,
      directShareFallbackHint: !transportOpen ? WHATSAPP_DIRECT_SHARE_HINT : undefined,
      conflictBlocked: this.conflictAttempts > WHATSAPP_MAX_CONFLICT_RETRIES,
      slowRecoveryScheduled: Boolean(this.slowRecoveryTimer),
    };
  }

  public shutdown(): void {
    this.socketGeneration++;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.stableOpenTimer) {
      clearTimeout(this.stableOpenTimer);
      this.stableOpenTimer = null;
    }
    this.clearSlowRecoveryTimer();
    if (this.sock) {
      this.cleanupSocket(this.sock);
      this.sock = null;
    }
    this.lastActivityAt = 0;
    this.activeAuthCreds = null;
    this.preferLidForAccount = false;
    this.userDevicesCache.flushAll();
    this.resolvedTargetCache.clear();
    this.status = 'DISCONNECTED';
  }

  public async logout(): Promise<{ success: boolean; message: string }> {
    this.socketGeneration++;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.stableOpenTimer) {
      clearTimeout(this.stableOpenTimer);
      this.stableOpenTimer = null;
    }
    this.clearSlowRecoveryTimer();

    try {
      if (this.sock) {
        await this.sock.logout?.().catch(() => {});
        this.cleanupSocket(this.sock);
      }
    } catch {}

    this.sock = null;
    this.lastActivityAt = 0;
    this.activeAuthCreds = null;
    this.preferLidForAccount = false;
    this.status = 'DISCONNECTED';
    this.qrDataUrl = null;
    this.connectedUser = null;
    this.reconnectAttempts = 0;
    this.conflictAttempts = 0;
    this.lastInitError = null;
    this.lastError = null;
    this.msgRetryCounterCache.flushAll();
    this.userDevicesCache.flushAll();
    this.sentMessagesByComposite.clear();
    this.sentMessagesById.clear();
    this.resolvedTargetCache.clear();
    this.sentCacheLoadedFromDisk = false;

    const authDir = getWhatsAppAuthDir();
    if (fs.existsSync(authDir)) {
      try {
        const files = fs.readdirSync(authDir);
        for (const file of files) {
          try {
            fs.unlinkSync(path.join(authDir, file));
          } catch {}
        }
      } catch (err) {
        console.error('[WhatsAppWebEngine] Error purging auth dir:', err);
      }
    }

    this.emitStatusBroadcast();
    return { success: true, message: 'تم فصل حساب واتساب ومسح الجلسة المحفوظة بنجاح.' };
  }

  public async sendTextMessage(phone: string, text: string): Promise<{ success: boolean; messageId?: string }> {
    const baseJid = formatToWhatsAppJID(phone);
    if (!baseJid) {
      throw new Error('رقم هاتف المريض غير صالح لإرسال رسائل واتساب.');
    }

    const { res } = await this.dispatchWithProtocolRecovery({
      phone,
      isMedia: false,
      waitMs: 10000,
      sendFn: (sock, jid) => sock.sendMessage(jid, { text }),
    });
    if (res?.key && res?.message) {
      this.rememberSentMessage(res.key, res.message);
    }
    return {
      success: true,
      messageId: res?.key?.id || undefined,
    };
  }

  public async sendMedia(params: SendMediaParams): Promise<SendMediaResult> {
    const baseJid = formatToWhatsAppJID(params.phone);
    if (!baseJid) {
      throw new Error('رقم هاتف المريض غير صالح لإرسال رسائل واتساب.');
    }

    let buffer: Buffer;
    let detectedMime = params.mimetype;
    if (Buffer.isBuffer(params.mediaBuffer)) {
      buffer = params.mediaBuffer;
    } else if (typeof params.mediaBuffer === 'string') {
      if (params.mediaBuffer.startsWith('data:image/jpeg')) {
        detectedMime = 'image/jpeg';
      } else if (params.mediaBuffer.startsWith('data:image/png')) {
        detectedMime = 'image/png';
      }
      const base64Data = params.mediaBuffer.includes(',')
        ? params.mediaBuffer.split(',')[1]
        : params.mediaBuffer;
      buffer = Buffer.from(base64Data, 'base64');
    } else {
      throw new Error('بيانات ملف النتيجة غير صالحة.');
    }

    if (params.type !== 'image' && params.type !== 'document') {
      throw new Error(`نوع الوسائط غير مدعوم: ${params.type}`);
    }

    const maxAttempts = Math.max(1, Math.min(5, Number(params.maxAttempts ?? 3)));
    const waitMs = Math.max(0, Number(params.waitForSocketMs ?? 10000));
    let lastErr: any = null;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const { res, deliveredTo } = await this.dispatchWithProtocolRecovery({
          phone: params.phone,
          isMedia: true,
          waitMs,
          sendFn: (sock, jid) => {
            if (params.type === 'image') {
              return sock.sendMessage(jid, {
                image: buffer,
                caption: params.caption,
                mimetype: detectedMime || 'image/png',
              });
            }
            return sock.sendMessage(jid, {
              document: buffer,
              fileName: params.fileName || 'Labryo_Medical_Report.pdf',
              mimetype: detectedMime || 'application/pdf',
              caption: params.caption,
            });
          },
        });

        if (res?.key && res?.message) {
          this.rememberSentMessage(res.key, res.message);
        }

        return {
          success: true,
          messageId: res?.key?.id || undefined,
          deliveredTo,
        };
      } catch (err: any) {
        lastErr = err;
        console.warn(`[WhatsAppWebEngine] sendMedia attempt #${attempt + 1} failed:`, err?.message);
        if (attempt + 1 < maxAttempts) {
          await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
        }
      }
    }

    throw lastErr || new Error('تعذر إرسال ملف النتيجة عبر واتساب بعد عدة محاولات.');
  }
}

const globalForWhatsApp = globalThis as unknown as {
  __labryoWhatsAppWebEngine?: WhatsAppWebEngine;
  __labryoWhatsAppShutdownBound?: boolean;
};

export const whatsappWebEngine: WhatsAppWebEngine =
  globalForWhatsApp.__labryoWhatsAppWebEngine ||
  (globalForWhatsApp.__labryoWhatsAppWebEngine = new WhatsAppWebEngine());

if (typeof process !== 'undefined' && !globalForWhatsApp.__labryoWhatsAppShutdownBound) {
  globalForWhatsApp.__labryoWhatsAppShutdownBound = true;
  const cleanup = () => {
    try {
      whatsappWebEngine.shutdown();
    } catch {}
  };
  process.once('beforeExit', cleanup);
  process.once('SIGINT', cleanup);
  process.once('SIGTERM', cleanup);
}

// Trigger non-blocking session check on module load so existing sessions auto-connect
whatsappWebEngine.checkExistingSession();
