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

export function getWhatsAppAuthDir(): string {
  const baseDir = process.env.LABRYO_DATA_DIR
    ? path.resolve(process.env.LABRYO_DATA_DIR)
    : path.resolve(
        process.cwd().includes('apps') ? process.cwd() : path.join(process.cwd(), 'apps', 'web'),
        'data'
      );
  const authDir = path.join(baseDir, 'whatsapp_auth');
  if (!fs.existsSync(authDir)) {
    fs.mkdirSync(authDir, { recursive: true });
  }
  return authDir;
}

export type WhatsAppConnectionStatus = 'DISCONNECTED' | 'PAIRING' | 'CONNECTED';

export interface WhatsAppServiceStatus {
  connected: boolean;
  status: WhatsAppConnectionStatus;
  user?: string;
  userName?: string;
  qr?: string;
  qrDataUrl?: string;
  authDir: string;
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
  }

  public getCachedMessage(key: { id?: string | null; remoteJid?: string | null } | undefined): any | undefined {
    const id = key?.id ? String(key.id).trim() : '';
    if (!id) return undefined;
    const now = Date.now();
    const jid = key?.remoteJid ? String(key.remoteJid).trim() : '';

    if (jid) {
      const compositeKey = `${jid}::${id}`;
      const compositeEntry = this.sentMessagesByComposite.get(compositeKey);
      if (compositeEntry) {
        if (now - compositeEntry.storedAt <= SENT_MESSAGE_TTL_MS) {
          return compositeEntry.message;
        }
        this.sentMessagesByComposite.delete(compositeKey);
      }
    }

    const idEntry = this.sentMessagesById.get(id);
    if (idEntry) {
      if (now - idEntry.storedAt <= SENT_MESSAGE_TTL_MS) {
        return idEntry.message;
      }
      this.sentMessagesById.delete(id);
    }
    return undefined;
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
      const parsed = JSON.parse(raw);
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
        const { state, saveCreds } = await useMultiFileAuthState(authDir);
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
          markOnlineOnConnect: false,
          connectTimeoutMs: 45000,
          keepAliveIntervalMs: 20000,
          defaultQueryTimeoutMs: 60000,
          retryRequestDelayMs: 500,
          msgRetryCounterCache: this.msgRetryCounterCache,
          // Critical for preventing "Waiting for this message. This may take a while" on the sender's primary phone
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
            console.log(`✅ [WhatsAppWebEngine] Connected as: ${cleanId} (${sock.user?.name || 'Lab Account'})`);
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
        console.error('[WhatsAppWebEngine] initSocket error:', err);
        this.status = 'DISCONNECTED';
        this.lastInitError = err?.message || String(err);
        this.lastError = this.lastInitError;
        this.notifyInitialQrOrOpen();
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
      authDir: getWhatsAppAuthDir(),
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

    const jid = formatToWhatsAppJID(phone);
    if (!jid) {
      throw new Error('رقم هاتف المريض غير صالح لإرسال رسائل واتساب.');
    }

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
    const jid = formatToWhatsAppJID(params.phone);
    if (!jid) {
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
