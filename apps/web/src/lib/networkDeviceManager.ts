import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import { getSafeHostname } from './safeHostname';
import { writeFileAtomicDurable } from './atomicFile';
import {
  DEFAULT_PAIRED_DEVICE_ROLE,
  normalizePairedDeviceRole,
  type PairedDeviceRole,
} from './lanDeviceRoles';

export { DEFAULT_PAIRED_DEVICE_ROLE, type PairedDeviceRole };

export interface PairedDevice {
  id: string;
  name: string;
  platform: 'windows' | 'android' | 'ios' | 'mac' | 'linux' | 'other';
  ip: string;
  token: string;
  role: PairedDeviceRole;
  createdAt: number;
  lastSeenAt: number;
  latencyMs?: number;
  isBlocked?: boolean;
}

export type PublicPairedDevice = Omit<PairedDevice, 'token'>;

export interface PendingPairRequest {
  requestId: string;
  deviceId: string;
  name: string;
  platform: 'windows' | 'android' | 'ios' | 'mac' | 'linux' | 'other';
  ip: string;
  code: string; // 6-digit code like "482-915"
  requestedAt: number;
  expiresAt: number;
}

export interface NetworkEvent {
  eventId: number;
  type: 'SAMPLE' | 'PATIENT' | 'RESULT' | 'FINANCIAL' | 'INVENTORY' | 'SETTING' | 'SYSTEM' | 'CHAT' | 'REVIEW';
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'PING' | 'DEVICE_UPDATE';
  recordId: string;
  timestamp: number;
  data?: any;
}

export function readActorWorkstationId(req?: Request | null): string | undefined {
  if (!req || !req.headers) return undefined;
  const raw = req.headers.get('x-workstation-id')?.trim();
  if (!raw || !/^[a-zA-Z0-9_-]{2,48}$/.test(raw)) return undefined;
  return raw;
}

export interface NetworkDiagnosticLog {
  id: string;
  timestamp: number;
  level: 'INFO' | 'WARN' | 'ERROR';
  category: 'PAIRING' | 'CONNECTION' | 'BROADCAST' | 'HEARTBEAT' | 'SECURITY' | 'SYSTEM';
  message: string;
  details?: any;
}

// Global in-memory state across Next.js requests in the same process
interface GlobalNetworkState {
  pairedDevices: Map<string, PairedDevice>;
  pendingRequests: Map<string, PendingPairRequest>;
  approvedRequests: Map<string, { device: PairedDevice; approvedAt: number }>;
  eventBuffer: NetworkEvent[];
  nextEventId: number;
  logs: NetworkDiagnosticLog[];
  sseClients: Map<string, (event: NetworkEvent) => void>;
  sseClosers: Map<string, () => void>;
  serverBootTime: number;
  isInitialized: boolean;
  devicesFilePath: string | null;
  devicesFileMtimeMs: number;
  devicesFileSize: number;
  cachedSealSecretPath: string | null;
  cachedSealSecretValue: string | null;
  cleanupTimer?: ReturnType<typeof setInterval> | null;
}

export const MAX_SSE_CLIENTS = 64;
const PENDING_REQUEST_TTL_MS = 15 * 60 * 1000;
const APPROVED_REQUEST_TTL_MS = 10 * 60 * 1000;
const NETWORK_MAP_CLEANUP_INTERVAL_MS = 5 * 60 * 1000;

const g = globalThis as unknown as { __labryoNetworkState?: GlobalNetworkState };

if (!g.__labryoNetworkState) {
  g.__labryoNetworkState = {
    pairedDevices: new Map(),
    pendingRequests: new Map(),
    approvedRequests: new Map(),
    eventBuffer: [],
    nextEventId: 1,
    logs: [],
    sseClients: new Map(),
    sseClosers: new Map(),
    serverBootTime: Date.now(),
    isInitialized: false,
    devicesFilePath: null,
    devicesFileMtimeMs: -1,
    devicesFileSize: -1,
    cachedSealSecretPath: null,
    cachedSealSecretValue: null,
  };
}
if (!g.__labryoNetworkState.approvedRequests) {
  g.__labryoNetworkState.approvedRequests = new Map();
}
if (!g.__labryoNetworkState.sseClosers) {
  g.__labryoNetworkState.sseClosers = new Map();
}

const state = g.__labryoNetworkState;

export function pruneStaleNetworkMaps(nowMs = Date.now()): { removedPending: number; removedApproved: number } {
  let removedPending = 0;
  let removedApproved = 0;
  for (const [reqId, req] of Array.from(state.pendingRequests.entries())) {
    if (nowMs - (req.requestedAt || 0) > PENDING_REQUEST_TTL_MS) {
      state.pendingRequests.delete(reqId);
      removedPending += 1;
    }
  }
  for (const [reqId, entry] of Array.from(state.approvedRequests.entries())) {
    if (nowMs - (entry.approvedAt || 0) > APPROVED_REQUEST_TTL_MS) {
      state.approvedRequests.delete(reqId);
      removedApproved += 1;
    }
  }
  // Remove any orphan sseClosers whose clientId is no longer in sseClients
  for (const [cid, closeFn] of Array.from(state.sseClosers.entries())) {
    if (!state.sseClients.has(cid)) {
      state.sseClosers.delete(cid);
      try {
        closeFn();
      } catch {}
    }
  }
  return { removedPending, removedApproved };
}

if (!state.cleanupTimer && typeof setInterval === 'function') {
  state.cleanupTimer = setInterval(() => {
    try {
      pruneStaleNetworkMaps();
    } catch {}
  }, NETWORK_MAP_CLEANUP_INTERVAL_MS);
  if (typeof (state.cleanupTimer as any)?.unref === 'function') {
    (state.cleanupTimer as any).unref();
  }
}

function getDataDir(): string {
  if (process.env.LABRYO_DATA_DIR) {
    return path.resolve(process.env.LABRYO_DATA_DIR);
  }
  const rootDir = process.cwd().includes('apps') ? path.resolve(process.cwd(), '..', '..') : process.cwd();
  const candidate = path.join(rootDir, 'apps', 'web', 'data');
  if (fs.existsSync(candidate)) return candidate;
  const fallback = path.join(process.cwd(), 'data');
  if (!fs.existsSync(fallback)) {
    try { fs.mkdirSync(fallback, { recursive: true }); } catch {}
  }
  return fallback;
}

function getDevicesFilePath(): string {
  return path.join(getDataDir(), 'network_devices.json');
}

function getServerIdFilePath(): string {
  return path.join(getDataDir(), 'network_server_id.txt');
}

function getDeviceSealKeyPath(): string {
  return path.join(getDataDir(), 'secrets', 'device_seal.key');
}

function getOrCreateServerId(): string {
  const serverIdFile = getServerIdFilePath();
  try {
    if (fs.existsSync(serverIdFile)) {
      const existing = fs.readFileSync(serverIdFile, 'utf-8').trim();
      if (existing) return existing;
    }
    const created = `srv_${crypto.randomBytes(6).toString('hex')}`;
    const dir = path.dirname(serverIdFile);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    writeFileAtomicDurable(serverIdFile, created, 'utf8');
    return created;
  } catch {
    return `srv_${getSafeHostname()}`;
  }
}

function syncDevicesFromDiskIfChanged() {
  const devicesFile = getDevicesFilePath();
  if (state.devicesFilePath !== devicesFile) {
    state.pairedDevices.clear();
    state.devicesFilePath = devicesFile;
    state.devicesFileMtimeMs = -1;
    state.devicesFileSize = -1;
    state.isInitialized = false;
  }

  try {
    if (!fs.existsSync(devicesFile)) {
      if (!state.isInitialized) {
        state.isInitialized = true;
        state.devicesFileMtimeMs = -1;
        state.devicesFileSize = -1;
      }
      return;
    }

    const stat = fs.statSync(devicesFile);
    if (
      state.isInitialized &&
      stat.mtimeMs === state.devicesFileMtimeMs &&
      stat.size === state.devicesFileSize
    ) {
      return;
    }

    const raw = fs.readFileSync(devicesFile, 'utf-8');
    const list: PairedDevice[] = JSON.parse(raw);
    state.pairedDevices.clear();
    if (Array.isArray(list)) {
      for (const dev of list) {
        if (dev && typeof dev.id === 'string') {
          state.pairedDevices.set(dev.id, dev);
        }
      }
    }
    state.devicesFileMtimeMs = stat.mtimeMs;
    state.devicesFileSize = stat.size;
    state.isInitialized = true;
  } catch (err) {
    state.isInitialized = true;
    console.warn('[NetworkManager] Error loading devices file:', err);
  }
}

function loadPersistedDevices() {
  syncDevicesFromDiskIfChanged();
}

function savePersistedDevices() {
  const devicesFile = getDevicesFilePath();
  try {
    const list = Array.from(state.pairedDevices.values());
    const dir = path.dirname(devicesFile);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    writeFileAtomicDurable(devicesFile, JSON.stringify(list, null, 2), { encoding: 'utf8', mode: 0o600 });
    try {
      const stat = fs.statSync(devicesFile);
      state.devicesFilePath = devicesFile;
      state.devicesFileMtimeMs = stat.mtimeMs;
      state.devicesFileSize = stat.size;
      state.isInitialized = true;
    } catch {}
  } catch (err) {
    console.error('[NetworkManager] Error saving devices file:', err);
  }
}

export function logNetworkEvent(
  level: 'INFO' | 'WARN' | 'ERROR',
  category: 'PAIRING' | 'CONNECTION' | 'BROADCAST' | 'HEARTBEAT' | 'SECURITY' | 'SYSTEM',
  message: string,
  details?: any
) {
  const entry: NetworkDiagnosticLog = {
    id: crypto.randomUUID(),
    timestamp: Date.now(),
    level,
    category,
    message,
    details,
  };
  state.logs.unshift(entry);
  if (state.logs.length > 100) {
    state.logs.length = 100;
  }
  if (level === 'ERROR') {
    console.error(`[Network ${category}] ${message}`, details || '');
  }
}

export interface LanNetworkInterface {
  name: string;
  address: string;
  netmask: string;
  isWireless: boolean;
  isEthernet: boolean;
  hasDefaultGateway: boolean;
  isPreferred: boolean;
  score: number;
}

const VIRTUAL_IFACE_PATTERN =
  /(vethernet|virtual|hyper-v|wsl|vmware|vbox|docker|tailscale|zerotier|\bvpn\b|\btap\b|\btun\b|bluetooth|hamachi|radmin|loopback|npcap)/i;

function isPrivateIpv4(ip: string): boolean {
  if (ip.startsWith('192.168.') || ip.startsWith('10.')) return true;
  const m = /^172\.(\d+)\./.exec(ip);
  if (m) {
    const second = Number(m[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

function getPreferredLanIpFilePath(): string {
  return path.join(getDataDir(), 'network_lan_pref.json');
}

export function getPreferredLanIp(): string | null {
  try {
    const filePath = getPreferredLanIpFilePath();
    if (!fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    const raw = typeof parsed?.preferredIp === 'string' ? parsed.preferredIp.trim() : '';
    if (raw && /^\d{1,3}(?:\.\d{1,3}){3}$/.test(raw)) {
      return raw;
    }
  } catch {}
  return null;
}

export function setPreferredLanIp(ip: string | null): string | null {
  const clean = typeof ip === 'string' ? ip.trim() : '';
  const validIp = clean && /^\d{1,3}(?:\.\d{1,3}){3}$/.test(clean) ? clean : null;
  try {
    const filePath = getPreferredLanIpFilePath();
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    if (validIp) {
      writeFileAtomicDurable(filePath, JSON.stringify({ preferredIp: validIp, updatedAt: Date.now() }, null, 2), 'utf8');
      logNetworkEvent('INFO', 'SYSTEM', `تم تثبيت كرت شبكة المختبر المفضّل على العنوان ${validIp}`);
    } else if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      logNetworkEvent('INFO', 'SYSTEM', 'تمت إعادة اختيار كرت شبكة المختبر إلى الوضع التلقائي');
    }
  } catch {}
  return validIp;
}

export function resolveActiveServerPort(): number {
  const candidates = [process.env.LABRYO_PUBLIC_PORT, process.env.WEB_PORT, process.env.PORT];
  for (const raw of candidates) {
    if (!raw) continue;
    const parsed = Number.parseInt(String(raw).trim(), 10);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) {
      return parsed;
    }
  }
  return 8080;
}

const gGatewayCache = globalThis as unknown as {
  __labryoGatewayCache?: { ips: string[]; checkedAt: number };
};

export function parseWindowsDefaultRouteInterfaceIps(routeOutput: string): string[] {
  const found = new Set<string>();
  const lines = String(routeOutput || '').split(/\r?\n/);
  for (const line of lines) {
    const match = /^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\d+\.\d+\.\d+\.\d+)\s+(\d+\.\d+\.\d+\.\d+)\s+\d+/.exec(line);
    if (match && match[2] && !match[2].startsWith('127.')) {
      found.add(match[2]);
    }
  }
  return Array.from(found);
}

function getDefaultGatewayInterfaceIps(): Set<string> {
  if (process.platform !== 'win32') return new Set();
  const now = Date.now();
  if (gGatewayCache.__labryoGatewayCache && now - gGatewayCache.__labryoGatewayCache.checkedAt < 60_000) {
    return new Set(gGatewayCache.__labryoGatewayCache.ips);
  }
  try {
    const out = execFileSync('route', ['print', '0.0.0.0'], {
      encoding: 'utf8',
      timeout: 700,
      windowsHide: true,
    });
    const ips = parseWindowsDefaultRouteInterfaceIps(out);
    gGatewayCache.__labryoGatewayCache = { ips, checkedAt: now };
    return new Set(ips);
  } catch {
    gGatewayCache.__labryoGatewayCache = { ips: [], checkedAt: now };
    return new Set();
  }
}

export function rankNetworkInterfaces(
  rawInterfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]>,
  gatewayIps: Set<string>,
  preferredIp: string | null = null
): LanNetworkInterface[] {
  const ranked: LanNetworkInterface[] = [];
  for (const name of Object.keys(rawInterfaces || {})) {
    if (VIRTUAL_IFACE_PATTERN.test(name)) continue;
    const lower = name.toLowerCase();
    const isWireless = /(wi-fi|wifi|wlan|wireless)/i.test(lower);
    const isEthernet = /(ethernet|local area|\blan\b)/i.test(lower);

    for (const iface of rawInterfaces[name] || []) {
      const family = String(iface.family);
      if ((family !== 'IPv4' && family !== '4') || iface.internal) continue;
      if (!iface.address || iface.address.startsWith('127.') || iface.address.startsWith('169.254.')) continue;

      const hasDefaultGateway = gatewayIps.has(iface.address);
      const isPrivate = isPrivateIpv4(iface.address);
      const isManualPreferred = Boolean(preferredIp && iface.address === preferredIp);

      let score = 0;
      if (isManualPreferred) score += 1000;
      if (hasDefaultGateway) score += 500;
      if (isPrivate) score += 100;
      if (isWireless) score += 40;
      else if (isEthernet) score += 20;

      ranked.push({
        name,
        address: iface.address,
        netmask: iface.netmask || '255.255.255.0',
        isWireless,
        isEthernet,
        hasDefaultGateway,
        isPreferred: isManualPreferred,
        score,
      });
    }
  }

  ranked.sort((a, b) => b.score - a.score);
  if (ranked.length > 0 && !ranked.some((r) => r.isPreferred)) {
    ranked[0].isPreferred = true;
  }
  return ranked;
}

export function listNetworkInterfaces(): LanNetworkInterface[] {
  try {
    return rankNetworkInterfaces(
      os.networkInterfaces(),
      getDefaultGatewayInterfaceIps(),
      getPreferredLanIp()
    );
  } catch {
    return [];
  }
}

export function getLocalIpAddress(): string {
  try {
    const ranked = listNetworkInterfaces();
    if (ranked.length > 0) return ranked[0].address;
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
      for (const iface of interfaces[name] || []) {
        if ((String(iface.family) === 'IPv4' || String(iface.family) === '4') && !iface.internal) {
          return iface.address;
        }
      }
    }
  } catch {}
  return '127.0.0.1';
}

export function getServerBootId(): string {
  return String(state.serverBootTime);
}

export function getServerFingerprint(): string {
  const secret = getDeviceTokenSecret();
  return crypto.createHash('sha256').update(`labryo-server-fp-v1:${secret}`, 'utf8').digest('hex').slice(0, 32);
}

export function getServerStatus() {
  loadPersistedDevices();
  const interfaces = listNetworkInterfaces();
  const preferredIp = getPreferredLanIp();
  const ip = interfaces.length > 0 ? interfaces[0].address : getLocalIpAddress();
  const port = resolveActiveServerPort();
  const uptimeSeconds = Math.floor((Date.now() - state.serverBootTime) / 1000);
  const now = Date.now();
  // Active if pinged in last 60s or currently connected via SSE
  let connectedCount = 0;
  for (const dev of Array.from(state.pairedDevices.values())) {
    if (!dev.isBlocked && now - dev.lastSeenAt < 60000) {
      connectedCount++;
    }
  }

  const hostname = getSafeHostname();
  const hostUrl = hostname ? `http://${hostname}:${port}` : `http://${ip}:${port}`;

  return {
    ip,
    port,
    preferredIp,
    interfaces,
    serverId: getOrCreateServerId(),
    serverFingerprint: getServerFingerprint(),
    hostname,
    hostUrl,
    lanUrl: `http://${ip}:${port}`,
    mdnsHost: 'labryo.local',
    mdnsUrl: `http://labryo.local:${port}`,
    uptimeSeconds,
    activeSSECount: state.sseClients.size,
    pairedCount: state.pairedDevices.size,
    connectedCount: Math.max(connectedCount, state.sseClients.size),
    isWindows: process.platform === 'win32',
    serverBootTime: state.serverBootTime,
  };
}

export const MAX_PENDING_PAIRING_REQUESTS = 50;

export class PairingQueueFullError extends Error {
  public readonly code = 'PAIRING_QUEUE_FULL';
  constructor() {
    super('تم الوصول إلى الحد الأقصى لطلبات الاقتران المعلقة (50). يرجى الانتظار أو مراجعة الأجهزة.');
    this.name = 'PairingQueueFullError';
  }
}

export function clearPendingPairingRequestsForTest(): void {
  state.pendingRequests.clear();
}

export function createPairingRequest(
  name: string,
  platform: PairedDevice['platform'],
  clientIp: string
): PendingPairRequest {
  loadPersistedDevices();
  // Clean expired requests
  const now = Date.now();
  for (const [id, req] of Array.from(state.pendingRequests.entries())) {
    if (req.expiresAt < now) {
      state.pendingRequests.delete(id);
    }
  }

  // Hard cap on active pending pairing requests to prevent memory/UI DoS (AUD-45)
  if (state.pendingRequests.size >= MAX_PENDING_PAIRING_REQUESTS) {
    throw new PairingQueueFullError();
  }

  // Generate 6 digit code (3-3 format e.g. 748-291)
  const randomNum = crypto.randomInt(100000, 1000000);
  const code = `${String(randomNum).slice(0, 3)}-${String(randomNum).slice(3)}`;
  const requestId = crypto.randomUUID();
  const deviceId = crypto.randomBytes(8).toString('hex');

  const pairReq: PendingPairRequest = {
    requestId,
    deviceId,
    name: name.trim().slice(0, 80) || `جهاز-${code.replace('-', '')}`,
    platform: platform || 'other',
    ip: clientIp || 'unknown',
    code,
    requestedAt: now,
    expiresAt: now + 10 * 60 * 1000, // 10 minutes
  };

  state.pendingRequests.set(requestId, pairReq);
  logNetworkEvent('INFO', 'PAIRING', `طلب اقتران جديد من جهاز "${pairReq.name}" بالكود [REDACTED_CODE]`, { ip: clientIp, platform });
  return pairReq;
}

export function getPendingRequests(): PendingPairRequest[] {
  const now = Date.now();
  const list: PendingPairRequest[] = [];
  for (const [id, req] of Array.from(state.pendingRequests.entries())) {
    if (req.expiresAt >= now) {
      list.push(req);
    } else {
      state.pendingRequests.delete(id);
    }
  }
  return list.sort((a, b) => b.requestedAt - a.requestedAt);
}

function timingSafeEqualString(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  try {
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

export function getDeviceTokenSecret(): string {
  // Resolution order (aligned with Electron main.js and Edge middleware.ts):
  // 1. LABRYO_DEVICE_SECRET (injected by desktop main.js from <DATA_DIR>/secrets/device_seal.key)
  // 2. JWT_SECRET (server deployments)
  // 3. Persistent per-install 32-byte random hex key at <DATA_DIR>/secrets/device_seal.key (mode 0o600)
  // Never fall back to any hardcoded static secret or BACKUP_ADMIN_SECRET.
  const envSecret = (process.env.LABRYO_DEVICE_SECRET || process.env.JWT_SECRET || '').trim();
  if (envSecret) {
    return envSecret;
  }

  const keyPath = getDeviceSealKeyPath();
  if (state.cachedSealSecretPath === keyPath && state.cachedSealSecretValue) {
    return state.cachedSealSecretValue;
  }

  try {
    if (fs.existsSync(keyPath)) {
      const stored = fs.readFileSync(keyPath, 'utf-8').trim();
      if (stored.length >= 32) {
        state.cachedSealSecretPath = keyPath;
        state.cachedSealSecretValue = stored;
        return stored;
      }
    }
  } catch {}

  const generated = crypto.randomBytes(32).toString('hex');
  try {
    const dir = path.dirname(keyPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    writeFileAtomicDurable(keyPath, generated, { encoding: 'utf8', mode: 0o600 });
  } catch (err) {
    console.warn('[NetworkManager] Could not persist device_seal.key:', err);
  }

  state.cachedSealSecretPath = keyPath;
  state.cachedSealSecretValue = generated;
  return generated;
}

export function isCurrentDeviceTokenSignatureValid(token: string): boolean {
  if (!token || !token.startsWith('lab_') || token.length !== 52) return false;
  const hex = token.slice(4);
  if (!/^[0-9a-f]{48}$/.test(hex)) return false;
  const nonce = hex.slice(0, 32);
  const sig = hex.slice(32);
  const expected = crypto
    .createHmac('sha256', getDeviceTokenSecret())
    .update(`device:${nonce}`)
    .digest('hex')
    .slice(0, 16);
  return timingSafeEqualString(sig, expected);
}

export function computeInternalTokenCheckProof(token: string): string {
  return crypto
    .createHmac('sha256', getDeviceTokenSecret())
    .update(`check:${token}`)
    .digest('hex');
}

export function verifyInternalTokenCheckProof(token: string, proof: string | null | undefined): boolean {
  if (!token || !proof) return false;
  const expected = computeInternalTokenCheckProof(token);
  return timingSafeEqualString(proof.trim(), expected);
}

export function isDeviceTokenActive(
  token: string | null | undefined
): { active: boolean; device?: PairedDevice; reason?: 'INVALID_FORMAT' | 'INVALID_SIGNATURE' | 'NOT_FOUND' | 'BLOCKED' } {
  if (!token || !/^lab_[0-9a-f]{48}$/.test(token)) {
    return { active: false, reason: 'INVALID_FORMAT' };
  }
  if (!isCurrentDeviceTokenSignatureValid(token)) {
    return { active: false, reason: 'INVALID_SIGNATURE' };
  }
  syncDevicesFromDiskIfChanged();
  for (const dev of Array.from(state.pairedDevices.values())) {
    if (timingSafeEqualString(dev.token, token)) {
      if (dev.isBlocked) {
        return { active: false, reason: 'BLOCKED' };
      }
      return { active: true, device: dev };
    }
  }
  return { active: false, reason: 'NOT_FOUND' };
}

export function sanitizePairedDevice(dev: PairedDevice): PublicPairedDevice {
  const { token: _omitted, ...publicFields } = dev;
  return publicFields;
}

export function createSignedDeviceToken(): string {
  const nonce = crypto.randomBytes(16).toString('hex'); // 32 hex chars
  const sig = crypto.createHmac('sha256', getDeviceTokenSecret()).update(`device:${nonce}`).digest('hex').slice(0, 16); // 16 hex chars
  return `lab_${nonce}${sig}`; // exactly 'lab_' + 48 hex chars = 52 chars
}

export function approvePairingRequest(
  requestId: string,
  role: PairedDevice['role'] = DEFAULT_PAIRED_DEVICE_ROLE
): PairedDevice | null {
  loadPersistedDevices();
  const req = state.pendingRequests.get(requestId);
  if (!req) return null;

  const safeRole = normalizePairedDeviceRole(role, DEFAULT_PAIRED_DEVICE_ROLE);
  const token = createSignedDeviceToken();
  const paired: PairedDevice = {
    id: req.deviceId,
    name: req.name,
    platform: req.platform,
    ip: req.ip,
    token,
    role: safeRole,
    createdAt: Date.now(),
    lastSeenAt: Date.now(),
    latencyMs: 1,
    isBlocked: false,
  };

  state.pairedDevices.set(paired.id, paired);
  state.pendingRequests.delete(requestId);
  state.approvedRequests.set(requestId, { device: paired, approvedAt: Date.now() });
  savePersistedDevices();

  logNetworkEvent('INFO', 'PAIRING', `تم اعتماد اقتران الجهاز "${paired.name}" بصلاحية (${paired.role}) بنجاح`, {
    id: paired.id,
    ip: paired.ip,
    role: paired.role,
  });
  
  // Broadcast system device update
  broadcastEvent('SYSTEM', 'DEVICE_UPDATE', paired.id, {
    actionType: 'PAIRED',
    device: { id: paired.id, name: paired.name, role: paired.role },
  });

  return paired;
}

export function autoPairLanDevice(
  name: string,
  platform: PairedDevice['platform'],
  clientIp: string,
  role: PairedDevice['role'] = DEFAULT_PAIRED_DEVICE_ROLE
): { device: PairedDevice | null; blocked?: boolean } {
  loadPersistedDevices();
  const cleanIp = (clientIp || '127.0.0.1').replace(/^::ffff:/i, '');
  const safeRole = normalizePairedDeviceRole(role, DEFAULT_PAIRED_DEVICE_ROLE);

  // Check if a device with the same IP and platform is already paired
  for (const existing of Array.from(state.pairedDevices.values())) {
    const existingIp = (existing.ip || '').replace(/^::ffff:/i, '');
    if (existingIp === cleanIp && existing.platform === (platform || 'other') && cleanIp !== '127.0.0.1') {
      if (existing.isBlocked) {
        return { device: null, blocked: true };
      }
      existing.lastSeenAt = Date.now();
      if (name && name.trim()) {
        existing.name = name.trim();
      }
      savePersistedDevices();
      return { device: existing };
    }
  }

  const deviceId = crypto.randomBytes(8).toString('hex');
  const token = createSignedDeviceToken();
  const paired: PairedDevice = {
    id: deviceId,
    name: (name || '').trim() || `جهاز شبكة (${cleanIp})`,
    platform: platform || 'other',
    ip: cleanIp,
    token,
    role: safeRole,
    createdAt: Date.now(),
    lastSeenAt: Date.now(),
    latencyMs: 1,
    isBlocked: false,
  };

  state.pairedDevices.set(paired.id, paired);
  savePersistedDevices();

  logNetworkEvent('INFO', 'PAIRING', `تم ربط واقتران جهاز الشبكة المحلية تلقائياً: "${paired.name}" بصلاحية (${paired.role})`, {
    id: paired.id,
    ip: paired.ip,
    platform: paired.platform,
    role: paired.role,
  });

  broadcastEvent('SYSTEM', 'DEVICE_UPDATE', paired.id, {
    actionType: 'PAIRED',
    device: { id: paired.id, name: paired.name, role: paired.role },
  });

  return { device: paired };
}

export function rejectPairingRequest(requestId: string): boolean {
  const req = state.pendingRequests.get(requestId);
  state.approvedRequests.delete(requestId);
  if (!req) return false;
  state.pendingRequests.delete(requestId);
  logNetworkEvent('WARN', 'PAIRING', `تم رفض طلب اقتران الجهاز "${req.name}" (كود: ${req.code})`);
  return true;
}

export function checkPairingStatus(requestId: string): { status: 'PENDING' | 'APPROVED' | 'EXPIRED' | 'REJECTED'; device?: PairedDevice } {
  loadPersistedDevices();
  const req = state.pendingRequests.get(requestId);
  if (req) {
    if (Date.now() > req.expiresAt) {
      state.pendingRequests.delete(requestId);
      return { status: 'EXPIRED' };
    }
    return { status: 'PENDING' };
  }

  // Check if device was approved for this specific requestId within 5 minutes
  const approved = state.approvedRequests.get(requestId);
  if (approved) {
    if (Date.now() - approved.approvedAt <= 5 * 60 * 1000) {
      return { status: 'APPROVED', device: approved.device };
    } else {
      state.approvedRequests.delete(requestId);
    }
  }

  return { status: 'REJECTED' };
}

export function getPairedDevices(): PairedDevice[] {
  loadPersistedDevices();
  return Array.from(state.pairedDevices.values()).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
}

export function getOnlineConnectedDevicesSummary(): Array<{
  id: string;
  name: string;
  platform: PairedDevice['platform'];
  role: PairedDevice['role'];
  online: boolean;
  lastSeenAt: number;
}> {
  loadPersistedDevices();
  const activePrefixes = new Set<string>();
  let hostOnline = false;
  for (const clientId of Array.from(state.sseClients.keys())) {
    if (clientId.startsWith('loopback_')) {
      hostOnline = true;
    } else {
      const prefix = clientId.split('_')[0];
      if (prefix) activePrefixes.add(prefix);
    }
  }
  const list: Array<{
    id: string;
    name: string;
    platform: PairedDevice['platform'];
    role: PairedDevice['role'];
    online: boolean;
    lastSeenAt: number;
  }> = [
    {
      id: 'host_server',
      name: 'الحاسبة الرئيسية (السيرفر)',
      platform: 'windows',
      role: 'ADMIN',
      online: hostOnline,
      lastSeenAt: Date.now(),
    },
  ];
  const now = Date.now();
  for (const dev of Array.from(state.pairedDevices.values())) {
    if (dev.isBlocked) continue;
    const online = activePrefixes.has(dev.id) || now - (dev.lastSeenAt || 0) < 45_000;
    list.push({
      id: dev.id,
      name: dev.name,
      platform: dev.platform,
      role: dev.role,
      online,
      lastSeenAt: dev.lastSeenAt,
    });
  }
  return list;
}

function disconnectDeviceSseClients(deviceId: string) {
  const prefix = `${deviceId}_`;
  for (const [clientId] of Array.from(state.sseClients.entries())) {
    if (clientId === deviceId || clientId.startsWith(prefix)) {
      state.sseClients.delete(clientId);
      const closer = state.sseClosers.get(clientId);
      state.sseClosers.delete(clientId);
      if (closer) {
        try {
          closer();
        } catch {}
      }
    }
  }
}

export function revokeDevice(deviceId: string): boolean {
  loadPersistedDevices();
  const dev = state.pairedDevices.get(deviceId);
  if (!dev) return false;
  state.pairedDevices.delete(deviceId);
  savePersistedDevices();

  // Close any active SSE connection for this device immediately
  disconnectDeviceSseClients(deviceId);

  logNetworkEvent('WARN', 'SECURITY', `تم إلغاء اقتران وحذف الجهاز "${dev.name}"`, { id: deviceId });
  broadcastEvent('SYSTEM', 'DEVICE_UPDATE', deviceId, { actionType: 'REVOKED' });
  return true;
}

export function setDeviceBlocked(deviceId: string, isBlocked: boolean): boolean {
  loadPersistedDevices();
  const dev = state.pairedDevices.get(deviceId);
  if (!dev) return false;
  dev.isBlocked = isBlocked;
  savePersistedDevices();
  if (isBlocked) {
    disconnectDeviceSseClients(deviceId);
  }
  logNetworkEvent('WARN', 'SECURITY', `${isBlocked ? 'تم حظر' : 'تم فك حظر'} الجهاز "${dev.name}"`, { id: deviceId });
  broadcastEvent('SYSTEM', 'DEVICE_UPDATE', deviceId, { actionType: isBlocked ? 'BLOCKED' : 'UNBLOCKED' });
  return true;
}

export function setDeviceRole(
  deviceId: string,
  role: PairedDevice['role']
): { updated: PairedDevice; previousRole: PairedDevice['role'] } | null {
  loadPersistedDevices();
  const dev = state.pairedDevices.get(deviceId);
  if (!dev) return null;
  const previousRole = dev.role;
  const safeRole = normalizePairedDeviceRole(role, DEFAULT_PAIRED_DEVICE_ROLE);
  dev.role = safeRole;
  savePersistedDevices();
  logNetworkEvent(
    'INFO',
    'SECURITY',
    `تم تعديل صلاحية الجهاز "${dev.name}" من (${previousRole}) إلى (${safeRole})`,
    { id: deviceId, previousRole, role: safeRole }
  );
  broadcastEvent('SYSTEM', 'DEVICE_UPDATE', deviceId, {
    actionType: 'ROLE_UPDATED',
    deviceId,
    role: safeRole,
    previousRole,
  });
  return { updated: dev, previousRole };
}

export function verifyDeviceToken(token: string | null | undefined, clientIp: string): { valid: boolean; device?: PairedDevice; isLoopback?: boolean } {
  // Loopback (Server itself) is always authorized
  const isLoopback = clientIp === '127.0.0.1' || clientIp === '::1' || clientIp === '::ffff:127.0.0.1' || clientIp === 'localhost';
  if (isLoopback && !token) {
    return { valid: true, isLoopback: true };
  }

  if (!token) return { valid: false };

  loadPersistedDevices();
  const cleanIp = (clientIp || '').replace(/^::ffff:/i, '').trim();
  for (const dev of Array.from(state.pairedDevices.values())) {
    if (timingSafeEqualString(dev.token, token) && !dev.isBlocked) {
      let dirty = false;
      // Self-heal tokens issued under a prior/mismatched secret so Edge middleware accepts them
      if (!isCurrentDeviceTokenSignatureValid(dev.token)) {
        dev.token = createSignedDeviceToken();
        dirty = true;
      }
      // Update last seen & refresh DHCP IP dynamically if router reassigned LAN IPs
      dev.lastSeenAt = Date.now();
      if (cleanIp && cleanIp !== '127.0.0.1' && dev.ip !== cleanIp) {
        dev.ip = cleanIp;
        dirty = true;
      }
      if (dirty) {
        savePersistedDevices();
      }
      return { valid: true, device: dev };
    }
  }

  return { valid: false };
}

export function recordDevicePing(tokenOrId: string, latencyMs?: number): boolean {
  loadPersistedDevices();
  for (const dev of Array.from(state.pairedDevices.values())) {
    if (dev.token === tokenOrId || dev.id === tokenOrId) {
      dev.lastSeenAt = Date.now();
      if (typeof latencyMs === 'number' && latencyMs >= 0) {
        dev.latencyMs = latencyMs;
      }
      return true;
    }
  }
  return false;
}

// --------------------------------------------------------------------------
// Realtime SSE Broadcast Engine with Ring Buffer
// --------------------------------------------------------------------------

export function broadcastEvent(
  type: NetworkEvent['type'],
  action: NetworkEvent['action'],
  recordId: string,
  data?: any
): NetworkEvent {
  const event: NetworkEvent = {
    eventId: state.nextEventId++,
    type,
    action,
    recordId,
    timestamp: Date.now(),
    data,
  };

  // Ring Buffer (Keep last 100 events)
  state.eventBuffer.push(event);
  if (state.eventBuffer.length > 100) {
    state.eventBuffer.shift();
  }

  // Push to all active SSE subscribers (AUD-107: invoke & delete sseClosers on send failure to stop leaked heartbeats)
  for (const [clientId, send] of Array.from(state.sseClients.entries())) {
    try {
      send(event);
    } catch {
      state.sseClients.delete(clientId);
      const closeFn = state.sseClosers.get(clientId);
      state.sseClosers.delete(clientId);
      if (typeof closeFn === 'function') {
        try {
          closeFn();
        } catch {}
      }
    }
  }

  return event;
}

export function getEventsSince(lastEventId: number): NetworkEvent[] {
  if (!lastEventId || isNaN(lastEventId)) return [];
  return state.eventBuffer.filter((e) => e.eventId > lastEventId);
}

export function registerSSEClient(
  clientId: string,
  sendFn: (event: NetworkEvent) => void,
  closeFn?: () => void
): () => void {
  // AUD-107: Enforce hard cap on active SSE clients (evict oldest connection cleanly)
  while (state.sseClients.size >= MAX_SSE_CLIENTS) {
    const oldestId = state.sseClients.keys().next().value as string | undefined;
    if (!oldestId) break;
    state.sseClients.delete(oldestId);
    const oldestCloser = state.sseClosers.get(oldestId);
    state.sseClosers.delete(oldestId);
    if (typeof oldestCloser === 'function') {
      try {
        oldestCloser();
      } catch {}
    }
  }

  state.sseClients.set(clientId, sendFn);
  if (closeFn) {
    state.sseClosers.set(clientId, closeFn);
  }
  logNetworkEvent('INFO', 'CONNECTION', `اتصال عميل جديد للبث المباشر (SSE): ${clientId}`, { totalClients: state.sseClients.size });

  return () => {
    state.sseClients.delete(clientId);
    state.sseClosers.delete(clientId);
    logNetworkEvent('INFO', 'CONNECTION', `انفصال عميل البث المباشر (SSE): ${clientId}`, { totalClients: state.sseClients.size });
  };
}

export function getDiagnostics() {
  loadPersistedDevices();
  const server = getServerStatus();
  return {
    server,
    eventBufferCount: state.eventBuffer.length,
    activeSSECount: state.sseClients.size,
    logs: state.logs.slice(0, 50),
  };
}
