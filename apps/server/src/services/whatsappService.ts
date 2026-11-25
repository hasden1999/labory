import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
  WASocket,
  proto,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import fs from 'fs';
import path from 'path';
import { Boom } from '@hapi/boom';

export function getWhatsAppAuthDir(): string {
  const baseDir = process.env.LABRYO_DATA_DIR
    ? path.resolve(process.env.LABRYO_DATA_DIR)
    : path.resolve(process.cwd(), 'data');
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
  authDir: string;
}

export interface SendMediaParams {
  phone: string;
  type: 'image' | 'document';
  mediaBuffer: Buffer | string; // Buffer or base64 string
  caption?: string;
  fileName?: string;
  mimetype?: string;
}

export interface SendMediaResult {
  success: boolean;
  messageId?: string;
  deliveredTo?: string;
  error?: string;
}

export function formatToWhatsAppJID(phone: string): string {
  if (!phone) return '';
  let clean = phone.replace(/[^0-9]/g, '');
  if (!clean) return '';

  // Iraqi national format conversion:
  // 07XXXXXXXXX (11 digits) -> 9647XXXXXXXXX
  if (clean.startsWith('07') && clean.length === 11) {
    clean = '964' + clean.slice(1);
  } else if (clean.startsWith('7') && clean.length === 10) {
    // 7XXXXXXXXX (10 digits) -> 9647XXXXXXXXX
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
  let clean = phone.replace(/[^0-9]/g, '');
  if (clean.startsWith('07') && clean.length === 11) {
    clean = '964' + clean.slice(1);
  } else if (clean.startsWith('7') && clean.length === 10) {
    clean = '964' + clean;
  }
  return clean;
}

const MAX_SENT_CACHE = 500;
const SENT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

class SimpleRetryCache {
  private store = new Map<string, { value: any; expiresAt: number }>();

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
    if (this.store.size >= 1000 && !this.store.has(key)) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
    this.store.set(key, { value, expiresAt: Date.now() + 60 * 60 * 1000 });
  }

  del(key: string): void {
    this.store.delete(key);
  }

  flushAll(): void {
    this.store.clear();
  }
}

class WhatsAppService {
  private sock: WASocket | null = null;
  private status: WhatsAppConnectionStatus = 'DISCONNECTED';
  private qrDataUrl: string | null = null;
  private connectedUser: { id: string; name?: string } | null = null;
  private isInitializing: boolean = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts: number = 0;
  private hasCheckedSession: boolean = false;
  private msgRetryCounterCache = new SimpleRetryCache();
  private sentMessagesByComposite = new Map<string, { message: proto.IMessage; storedAt: number }>();
  private sentMessagesById = new Map<string, { message: proto.IMessage; storedAt: number }>();

  private rememberSentMessage(key: proto.IMessageKey | null | undefined, message: proto.IMessage | null | undefined) {
    const id = key?.id ? String(key.id).trim() : '';
    if (!id || !message) return;
    const entry = { message, storedAt: Date.now() };
    if (this.sentMessagesById.size >= MAX_SENT_CACHE && !this.sentMessagesById.has(id)) {
      const oldest = this.sentMessagesById.keys().next().value;
      if (oldest !== undefined) this.sentMessagesById.delete(oldest);
    }
    this.sentMessagesById.set(id, entry);
    const jid = key?.remoteJid ? String(key.remoteJid).trim() : '';
    if (jid) {
      const comp = `${jid}::${id}`;
      if (this.sentMessagesByComposite.size >= MAX_SENT_CACHE && !this.sentMessagesByComposite.has(comp)) {
        const oldest = this.sentMessagesByComposite.keys().next().value;
        if (oldest !== undefined) this.sentMessagesByComposite.delete(oldest);
      }
      this.sentMessagesByComposite.set(comp, entry);
    }
  }

  private getCachedMessage(key: proto.IMessageKey | undefined): proto.IMessage | undefined {
    const id = key?.id ? String(key.id).trim() : '';
    if (!id) return undefined;
    const now = Date.now();
    const jid = key?.remoteJid ? String(key.remoteJid).trim() : '';
    if (jid) {
      const comp = `${jid}::${id}`;
      const hit = this.sentMessagesByComposite.get(comp);
      if (hit) {
        if (now - hit.storedAt <= SENT_CACHE_TTL_MS) return hit.message;
        this.sentMessagesByComposite.delete(comp);
      }
    }
    const idHit = this.sentMessagesById.get(id);
    if (idHit) {
      if (now - idHit.storedAt <= SENT_CACHE_TTL_MS) return idHit.message;
      this.sentMessagesById.delete(id);
    }
    return undefined;
  }

  constructor() {
    // Heavy Baileys socket initialization deferred to background after UI is ready or on-demand
  }

  private hasRegisteredCredentials(): boolean {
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
    const isBench = process.env.LABRYO_STARTUP_BENCHMARK === '1' || process.env.DEBUG_STARTUP_BENCHMARK === '1';
    const t0 = isBench ? process.hrtime.bigint() : 0n;
    try {
      if (this.hasRegisteredCredentials()) {
        console.log('[WhatsAppService] Existing session detected, auto-initiating socket...');
        this.initSocket().then(() => {
          if (isBench) {
            const ms = Number(process.hrtime.bigint() - t0) / 1e6;
            console.log(`⏱️ [BENCHMARK] واتساب (Baileys): ${ms.toFixed(2)}ms`);
          }
        }).catch((err) => {
          console.error('[WhatsAppService] Auto-init failed:', err?.message);
        });
      } else {
        if (isBench) {
          const ms = Number(process.hrtime.bigint() - t0) / 1e6;
          console.log(`⏱️ [BENCHMARK] واتساب (Baileys): ${ms.toFixed(2)}ms (no session)`);
        }
      }
    } catch (err) {
      console.error('[WhatsAppService] checkExistingSession error:', err);
    }
  }

  public async initSocket(forceRestart = false): Promise<WhatsAppServiceStatus> {
    if (this.sock && this.status === 'CONNECTED' && !forceRestart) {
      return this.getStatus();
    }

    if (this.isInitializing) {
      return this.getStatus();
    }

    this.isInitializing = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    try {
      const authDir = getWhatsAppAuthDir();
      const { state, saveCreds } = await useMultiFileAuthState(authDir);
      const logger = pino({ level: 'silent' });

      let waVersion: [number, number, number] | undefined;
      try {
        const fetched = await Promise.race([
          fetchLatestBaileysVersion(),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
        ]);
        if (fetched && Array.isArray(fetched.version) && fetched.version.length === 3) {
          waVersion = fetched.version as [number, number, number];
        }
      } catch {}

      const socketConfig: any = {
        ...(waVersion ? { version: waVersion } : {}),
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(state.keys, logger),
        },
        printQRInTerminal: false,
        logger,
        browser: typeof Browsers?.appropriate === 'function' ? Browsers.appropriate('Desktop') : ['Labryo Clinical LIS', 'Desktop', '1.0.0'],
        syncFullHistory: false,
        connectTimeoutMs: 30000,
        keepAliveIntervalMs: 25000,
        defaultQueryTimeoutMs: 40000,
        msgRetryCounterCache: this.msgRetryCounterCache,
        getMessage: async (key: proto.IMessageKey) => this.getCachedMessage(key),
      };

      const sock = makeWASocket(socketConfig);
      this.sock = sock;

      sock.ev.on('creds.update', saveCreds);
      sock.ev.on('messages.upsert', (upsert) => {
        try {
          for (const msg of upsert?.messages || []) {
            if (msg?.key?.fromMe && msg?.message) {
              this.rememberSentMessage(msg.key, msg.message);
            }
          }
        } catch {}
      });

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          try {
            this.qrDataUrl = await QRCode.toDataURL(qr, {
              margin: 2,
              width: 320,
              color: {
                dark: '#0f172a',
                light: '#ffffff',
              },
            });
            this.status = 'PAIRING';
            console.log('[WhatsAppService] New QR code generated for pairing.');
          } catch (qrErr) {
            console.error('[WhatsAppService] Error generating QR code:', qrErr);
          }
        }

        if (connection === 'open') {
          this.status = 'CONNECTED';
          this.qrDataUrl = null;
          this.reconnectAttempts = 0;
          const rawId = sock.user?.id || '';
          const cleanId = rawId.split(':')[0].split('@')[0];
          this.connectedUser = {
            id: cleanId,
            name: sock.user?.name || undefined,
          };
          console.log(`✅ [WhatsAppService] Connected successfully as: ${cleanId} (${sock.user?.name || 'Lab User'})`);
        }

        if (connection === 'close') {
          const statusCode = (lastDisconnect?.error as Boom)?.output?.statusCode;
          const isLoggedOut = statusCode === DisconnectReason.loggedOut;
          console.log(`⚠️ [WhatsAppService] Connection closed. Status: ${statusCode}, LoggedOut: ${isLoggedOut}`);

          if (isLoggedOut) {
            this.reconnectAttempts = 0;
            await this.logout();
          } else if (this.hasRegisteredCredentials() && (this.reconnectAttempts || 0) < 8) {
            this.status = 'DISCONNECTED';
            this.sock = null;
            const delay = Math.min(60000, 4000 * Math.pow(1.8, this.reconnectAttempts || 0));
            this.reconnectAttempts = (this.reconnectAttempts || 0) + 1;
            this.reconnectTimer = setTimeout(() => {
              console.log(`[WhatsAppService] Attempting reconnection (delay: ${Math.round(delay)}ms, attempt: ${this.reconnectAttempts})...`);
              this.initSocket().catch((e) => {
                console.error('[WhatsAppService] Reconnect error:', e?.message);
              });
            }, delay);
          } else {
            this.status = 'DISCONNECTED';
            this.sock = null;
            this.qrDataUrl = null;
          }
        }
      });

      return this.getStatus();
    } catch (err: any) {
      console.error('[WhatsAppService] initSocket error:', err);
      this.status = 'DISCONNECTED';
      throw err;
    } finally {
      this.isInitializing = false;
    }
  }

  public getStatus(): WhatsAppServiceStatus {
    if (!this.hasCheckedSession && !this.sock) {
      this.checkExistingSession();
    }
    return {
      connected: this.status === 'CONNECTED',
      status: this.status,
      user: this.connectedUser?.id,
      userName: this.connectedUser?.name,
      qr: this.qrDataUrl || undefined,
      authDir: getWhatsAppAuthDir(),
    };
  }

  public async logout(): Promise<{ success: boolean; message: string }> {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    try {
      if (this.sock) {
        await this.sock.logout?.().catch(() => {});
        this.sock.end?.(undefined);
      }
    } catch (e) {
      // ignore
    }

    this.sock = null;
    this.status = 'DISCONNECTED';
    this.qrDataUrl = null;
    this.connectedUser = null;
    this.reconnectAttempts = 0;

    // Purge local credentials safely
    const authDir = getWhatsAppAuthDir();
    if (fs.existsSync(authDir)) {
      try {
        const files = fs.readdirSync(authDir);
        for (const file of files) {
          fs.unlinkSync(path.join(authDir, file));
        }
        console.log('[WhatsAppService] Cleared WhatsApp auth credentials directory.');
      } catch (err) {
        console.error('[WhatsAppService] Error purging auth dir:', err);
      }
    }

    return { success: true, message: 'تم تسجيل الخروج ومسح بيانات الجلسة بنجاح.' };
  }

  public async sendTextMessage(phone: string, text: string): Promise<{ success: boolean; messageId?: string }> {
    if (!this.sock || this.status !== 'CONNECTED') {
      throw new Error('جلسة واتساب غير متصلة. يرجى فتح الإعدادات ومسح رمز الـ QR لربط الحساب أولاً.');
    }

    const jid = formatToWhatsAppJID(phone);
    if (!jid) {
      throw new Error('رقم هاتف المريض غير صالح لإرسال رسائل واتساب.');
    }

    const res = await this.sock.sendMessage(jid, { text });
    if (res?.key && res?.message) {
      this.rememberSentMessage(res.key, res.message);
    }
    return {
      success: true,
      messageId: res?.key?.id || undefined,
    };
  }

  public async sendMedia(params: SendMediaParams): Promise<SendMediaResult> {
    if (!this.sock || this.status !== 'CONNECTED') {
      throw new Error('جلسة واتساب غير متصلة. يرجى فتح الإعدادات ومسح رمز الـ QR لربط الحساب أولاً.');
    }

    const jid = formatToWhatsAppJID(params.phone);
    if (!jid) {
      throw new Error('رقم هاتف المريض غير صالح لإرسال رسائل واتساب.');
    }

    let buffer: Buffer;
    if (Buffer.isBuffer(params.mediaBuffer)) {
      buffer = params.mediaBuffer;
    } else if (typeof params.mediaBuffer === 'string') {
      const base64Data = params.mediaBuffer.includes(',')
        ? params.mediaBuffer.split(',')[1]
        : params.mediaBuffer;
      buffer = Buffer.from(base64Data, 'base64');
    } else {
      throw new Error('بيانات الوسائط غير صالحة.');
    }

    let res: proto.WebMessageInfo | undefined;

    if (params.type === 'image') {
      res = await this.sock.sendMessage(jid, {
        image: buffer,
        caption: params.caption,
        mimetype: params.mimetype || 'image/jpeg',
      });
    } else if (params.type === 'document') {
      res = await this.sock.sendMessage(jid, {
        document: buffer,
        fileName: params.fileName || 'Labryo_Medical_Report.pdf',
        mimetype: params.mimetype || 'application/pdf',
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
  }
}

export const whatsappService = new WhatsAppService();
