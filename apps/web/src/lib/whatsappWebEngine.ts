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

export type WhatsAppConnectionStatus = 'DISCONNECTED' | 'PAIRING' | 'CONNECTED';

export interface WhatsAppServiceStatus {
  connected: boolean;
  status: WhatsAppConnectionStatus;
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
export const WHATSAPP_DIRECT_SHARE_HINT =
  'المشاركة المباشرة (Direct Share) متاحة وتعمل فوراً كبديل لإرسال التقارير للمرضى.';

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

class WhatsAppWebEngine {
  private sock: any = null;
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
  private sentMessagesByComposite = new Map<string, { message: any; storedAt: number }>();
  private sentMessagesById = new Map<string, { message: any; storedAt: number }>();
  private resolvedJidCache = new Map<string, { jid: string; cachedAt: number }>();
  private baileysBufferJson: any = null;
  private baileysProto: any = null;
  private sentCacheLoadedFromDisk = false;
  private sentCacheSaveTimer: NodeJS.Timeout | null = null;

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

  private async resolveRecipientJid(sock: any, phone: string): Promise<string> {
    const fallbackJid = formatToWhatsAppJID(phone);
    if (!fallbackJid) return '';
    const cached = this.resolvedJidCache.get(fallbackJid);
    if (cached && Date.now() - cached.cachedAt < 15 * 60 * 1000) {
      return cached.jid;
    }
    try {
      if (typeof sock?.onWhatsApp === 'function') {
        const lookup = await Promise.race([
          sock.onWhatsApp(fallbackJid),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
        ]);
        const match = Array.isArray(lookup) ? lookup.find((r: any) => r?.exists && r?.jid) : null;
        if (match?.jid) {
          const verifiedJid = String(match.jid);
          this.resolvedJidCache.set(fallbackJid, { jid: verifiedJid, cachedAt: Date.now() });
          return verifiedJid;
        }
      }
    } catch {}
    return fallbackJid;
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
    if (this.status === 'CONNECTED' || (this.status === 'PAIRING' && this.qrDataUrl)) {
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
        this.sock ||
        this.status === 'CONNECTED' ||
        this.isInitializing ||
        this.conflictAttempts > WHATSAPP_MAX_CONFLICT_RETRIES ||
        !this.hasSavedCredentials()
      ) {
        return;
      }
      console.log('[WhatsAppWebEngine] Running gentle 5-minute slow recovery probe...');
      this.initSocket(false, true).catch((err) => {
        console.warn('[WhatsAppWebEngine] Slow recovery probe failed:', err?.message || err);
        if (!this.sock && this.status !== 'CONNECTED' && this.hasSavedCredentials()) {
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
        return this.getStatus();
      }
      if (this.sock && this.status === 'PAIRING') {
        await this.waitForInitialQrOrOpen(1500);
        return this.getStatus();
      }
      if (this.isInitializing && this.initPromise) {
        return await this.initPromise;
      }
    }

    const runInit = async (): Promise<WhatsAppServiceStatus> => {
      this.isInitializing = true;
      if (this.status !== 'CONNECTED') {
        this.status = 'PAIRING';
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
        const { state, saveCreds } = await encryptedMultiFileAuthState(authDir, baileysMod);
        const logger = pino({ level: 'warn' });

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
          // Critical for preventing "Waiting for this message. This may take a while" on recipient & linked phones
          getMessage: async (key: any) => {
            return this.getCachedMessage(key);
          },
        };

        const sock = makeWASocket(socketConfig);
        this.sock = sock;

        sock.ev.on('creds.update', saveCreds);

        // Cache outgoing messages emitted by Baileys so retry receipts from the linked primary phone decrypt seamlessly
        sock.ev.on('messages.upsert', (upsert: any) => {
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
            console.log('✅ [WhatsAppWebEngine] Connected successfully (session active)');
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
              this.status = 'DISCONNECTED';

              if (this.conflictAttempts <= WHATSAPP_MAX_CONFLICT_RETRIES && this.hasSavedCredentials()) {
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
                this.connectedUser = null;
                this.lastError =
                  'تعارض في جلسة واتساب ويب (440): توجد جلسة واتساب ويب أخرى نشطة على جهاز أو متصفح آخر. تم إيقاف إعادة الاتصال التلقائي؛ يمكنك استخدام «المشاركة المباشرة» فوراً كبديل، أو إغلاق الجلسة الأخرى وإعادة الربط من الإعدادات.';
                this.lastInitError = this.lastError;
                console.warn(
                  '[WhatsAppWebEngine] Conflict retry limit reached (3). Auto-reconnect halted; Direct Share fallback advised.'
                );
              }
            } else if (this.hasSavedCredentials() && this.reconnectAttempts < WHATSAPP_MAX_FAST_RECONNECT_ATTEMPTS) {
              // Keep status as CONNECTED if we already had a verified user and are doing a fast background reconnect (e.g. 515 restartRequired)
              const isFastRestart = statusCode === DisconnectReason?.restartRequired || statusCode === 515 || this.reconnectAttempts < 2;
              if (!isFastRestart || !this.connectedUser) {
                this.status = 'DISCONNECTED';
              }
              this.reconnectAttempts++;
              const delay = statusCode === 515
                ? 800
                : Math.min(60000, Math.round(3000 * Math.pow(1.8, this.reconnectAttempts)));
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

  private async ensureActiveSocket(maxWaitMs = 10000): Promise<any> {
    if (this.sock && this.status === 'CONNECTED') {
      return this.sock;
    }
    if (maxWaitMs <= 0) {
      throw new Error('جلسة واتساب ويب غير متصلة. يرجى فتح الإعدادات ومسح رمز الباركود (QR) لربط الحساب أولاً.');
    }
    if (this.hasSavedCredentials()) {
      await this.initSocket(false).catch(() => {});
    }
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
      if (this.sock && this.status === 'CONNECTED' && this.sock.sendMessage) {
        return this.sock;
      }
      await new Promise((r) => setTimeout(r, 350));
    }
    if (!this.sock || this.status !== 'CONNECTED') {
      throw new Error('جلسة واتساب ويب غير متصلة. يرجى فتح الإعدادات ومسح رمز الباركود (QR) لربط الحساب أولاً.');
    }
    return this.sock;
  }

  public getStatus(_waitForQr = false): WhatsAppServiceStatus {
    if (!this.hasCheckedSession && !this.sock) {
      this.checkExistingSession();
    }
    const isEffectivelyConnected =
      this.status === 'CONNECTED' ||
      Boolean(
        this.connectedUser &&
          this.hasSavedCredentials() &&
          !this.qrDataUrl &&
          this.conflictAttempts === 0 &&
          this.reconnectAttempts < WHATSAPP_MAX_FAST_RECONNECT_ATTEMPTS
      );
    const effectiveStatus: WhatsAppConnectionStatus =
      isEffectivelyConnected
        ? 'CONNECTED'
        : this.qrDataUrl
          ? 'PAIRING'
          : this.status;
    return {
      connected: isEffectivelyConnected,
      status: effectiveStatus,
      user: this.connectedUser?.id,
      userName: this.connectedUser?.name,
      qr: this.qrDataUrl || undefined,
      qrDataUrl: this.qrDataUrl || undefined,
      hasSavedSession: this.hasSavedCredentials(),
      lastError: this.lastError || this.lastInitError || undefined,
      directShareFallbackHint: !isEffectivelyConnected ? WHATSAPP_DIRECT_SHARE_HINT : undefined,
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
    this.status = 'DISCONNECTED';
    this.qrDataUrl = null;
    this.connectedUser = null;
    this.reconnectAttempts = 0;
    this.conflictAttempts = 0;
    this.lastInitError = null;
    this.lastError = null;
    this.msgRetryCounterCache.flushAll();
    this.sentMessagesByComposite.clear();
    this.sentMessagesById.clear();
    this.resolvedJidCache.clear();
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

    return { success: true, message: 'تم فصل حساب واتساب ومسح الجلسة المحفوظة بنجاح.' };
  }

  public async sendTextMessage(phone: string, text: string): Promise<{ success: boolean; messageId?: string }> {
    const sock = await this.ensureActiveSocket();

    const jid = await this.resolveRecipientJid(sock, phone);
    if (!jid) {
      throw new Error('رقم هاتف المريض غير صالح لإرسال رسائل واتساب.');
    }

    try {
      if (typeof sock.assertSessions === 'function') {
        await sock.assertSessions([jid], false).catch(() => {});
      }
    } catch {}

    const res = await sock.sendMessage(jid, { text });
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

    const maxAttempts = Math.max(1, Math.min(5, Number(params.maxAttempts ?? 3)));
    const waitMs = Math.max(0, Number(params.waitForSocketMs ?? 10000));
    let lastErr: any = null;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const sock = await this.ensureActiveSocket(waitMs);
        const jid = await this.resolveRecipientJid(sock, params.phone);
        try {
          if (typeof sock.assertSessions === 'function') {
            await sock.assertSessions([jid], attempt > 0).catch(() => {});
          }
        } catch {}
        let res: any;
        if (params.type === 'image') {
          res = await sock.sendMessage(jid, {
            image: buffer,
            caption: params.caption,
            mimetype: detectedMime || 'image/png',
          });
        } else if (params.type === 'document') {
          res = await sock.sendMessage(jid, {
            document: buffer,
            fileName: params.fileName || 'Labryo_Medical_Report.pdf',
            mimetype: detectedMime || 'application/pdf',
            caption: params.caption,
          });
        } else {
          throw new Error(`نوع الوسائط غير مدعوم: ${params.type}`);
        }

        if (res?.key && res?.message) {
          this.rememberSentMessage(res.key, res.message);
        }

        return {
          success: true,
          messageId: res?.key?.id || undefined,
          deliveredTo: jid,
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
