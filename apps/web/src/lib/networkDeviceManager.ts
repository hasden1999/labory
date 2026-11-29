import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';

export interface PairedDevice {
  id: string;
  name: string;
  platform: 'windows' | 'android' | 'ios' | 'mac' | 'linux' | 'other';
  ip: string;
  token: string;
  role: 'ADMIN' | 'OPERATOR' | 'RECEPTION' | 'TECHNICIAN' | 'VIEWER';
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
  type: 'SAMPLE' | 'PATIENT' | 'RESULT' | 'FINANCIAL' | 'INVENTORY' | 'SETTING' | 'SYSTEM';
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'PING' | 'DEVICE_UPDATE';
  recordId: string;
  timestamp: number;
  data?: any;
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
}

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
    fs.writeFileSync(serverIdFile, created, 'utf-8');
    return created;
  } catch {
    return `srv_${os.hostname()}`;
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
    fs.writeFileSync(devicesFile, JSON.stringify(list, null, 2), { encoding: 'utf-8', mode: 0o600 });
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

export function getLocalIpAddress(): string {
  try {
    const interfaces = os.networkInterfaces();
    const candidates: string[] = [];
    for (const name of Object.keys(interfaces)) {
      const lower = name.toLowerCase();
      if (lower.includes('vethernet') || lower.includes('virtual') || lower.includes('hyper-v') || lower.includes('wsl')) {
        continue;
      }
      for (const iface of interfaces[name] || []) {
        if (iface.family === 'IPv4' && !iface.internal) {
          if (iface.address.startsWith('192.168.') || iface.address.startsWith('10.') || iface.address.startsWith('172.16.')) {
            if (lower.includes('wi-fi') || lower.includes('wlan') || lower.includes('wireless') || lower.includes('ethernet')) {
              candidates.unshift(iface.address);
            } else {
              candidates.push(iface.address);
            }
          }
        }
      }
    }
    if (candidates.length > 0) return candidates[0];
    for (const name of Object.keys(interfaces)) {
      for (const iface of interfaces[name] || []) {
        if (iface.family === 'IPv4' && !iface.internal) return iface.address;
      }
    }
  } catch {}
  return '127.0.0.1';
}

export function getServerBootId(): string {
  return String(state.serverBootTime);
}

export function getServerStatus() {
  loadPersistedDevices();
  const ip = getLocalIpAddress();
  const port = 8080;
  const uptimeSeconds = Math.floor((Date.now() - state.serverBootTime) / 1000);
  const now = Date.now();
  // Active if pinged in last 60s or currently connected via SSE
  let connectedCount = 0;
  for (const dev of Array.from(state.pairedDevices.values())) {
    if (!dev.isBlocked && now - dev.lastSeenAt < 60000) {
      connectedCount++;
    }
  }

  const hostname = os.hostname();
  const hostUrl = hostname ? `http://${hostname}:${port}` : `http://${ip}:${port}`;

  return {
    ip,
    port,
    serverId: getOrCreateServerId(),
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

  // Generate 6 digit code (3-3 format e.g. 748-291)
  const randomNum = crypto.randomInt(100000, 1000000);
  const code = `${String(randomNum).slice(0, 3)}-${String(randomNum).slice(3)}`;
  const requestId = crypto.randomUUID();
  const deviceId = crypto.randomBytes(8).toString('hex');

  const pairReq: PendingPairRequest = {
    requestId,
    deviceId,
    name: name.trim() || `جهاز-${code.replace('-', '')}`,
    platform: platform || 'other',
    ip: clientIp || '127.0.0.1',
    code,
    requestedAt: now,
    expiresAt: now + 10 * 60 * 1000, // 10 minutes
  };

  state.pendingRequests.set(requestId, pairReq);
  logNetworkEvent('INFO', 'PAIRING', `طلب اقتران جديد من جهاز "${pairReq.name}" بالكود ${code}`, { ip: clientIp, platform });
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
    fs.writeFileSync(keyPath, generated, { encoding: 'utf-8', mode: 0o600 });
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

export function approvePairingRequest(requestId: string, role: PairedDevice['role'] = 'OPERATOR'): PairedDevice | null {
  loadPersistedDevices();
  const req = state.pendingRequests.get(requestId);
  if (!req) return null;

  const token = createSignedDeviceToken();
  const paired: PairedDevice = {
    id: req.deviceId,
    name: req.name,
    platform: req.platform,
    ip: req.ip,
    token,
    role,
    createdAt: Date.now(),
    lastSeenAt: Date.now(),
    latencyMs: 1,
    isBlocked: false,
  };

  state.pairedDevices.set(paired.id, paired);
  state.pendingRequests.delete(requestId);
  state.approvedRequests.set(requestId, { device: paired, approvedAt: Date.now() });
  savePersistedDevices();

  logNetworkEvent('INFO', 'PAIRING', `تم اعتماد اقتران الجهاز "${paired.name}" بنجاح`, { id: paired.id, ip: paired.ip });
  
  // Broadcast system device update
  broadcastEvent('SYSTEM', 'DEVICE_UPDATE', paired.id, {
    actionType: 'PAIRED',
    device: { id: paired.id, name: paired.name },
  });

  return paired;
}

export function autoPairLanDevice(
  name: string,
  platform: PairedDevice['platform'],
  clientIp: string,
  role: PairedDevice['role'] = 'OPERATOR'
): { device: PairedDevice | null; blocked?: boolean } {
  loadPersistedDevices();
  const cleanIp = (clientIp || '127.0.0.1').replace(/^::ffff:/i, '');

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
    role,
    createdAt: Date.now(),
    lastSeenAt: Date.now(),
    latencyMs: 1,
    isBlocked: false,
  };

  state.pairedDevices.set(paired.id, paired);
  savePersistedDevices();

  logNetworkEvent('INFO', 'PAIRING', `تم ربط واقتران جهاز الشبكة المحلية تلقائياً: "${paired.name}"`, {
    id: paired.id,
    ip: paired.ip,
    platform: paired.platform,
  });

  broadcastEvent('SYSTEM', 'DEVICE_UPDATE', paired.id, {
    actionType: 'PAIRED',
    device: { id: paired.id, name: paired.name },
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

  // Push to all active SSE subscribers
  for (const [clientId, send] of Array.from(state.sseClients.entries())) {
    try {
      send(event);
    } catch (err) {
      state.sseClients.delete(clientId);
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
