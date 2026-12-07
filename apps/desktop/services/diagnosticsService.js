'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const http = require('node:http');

// Pre-computed IEEE 802.3 CRC-32 lookup table (zero external dependencies)
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date = new Date()) {
  const year = Math.max(1980, date.getUTCFullYear());
  const dosDate = ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  const dosTime =
    (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | Math.floor(date.getUTCSeconds() / 2);
  return { dosDate, dosTime };
}

/**
 * Pure Node.js PKZIP archive generator (DEFLATE / STORE, UTF-8 flag 0x0800).
 * Produces standard .zip files readable by Windows Explorer, 7-Zip, unzip, etc.
 */
function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const { dosDate, dosTime } = toDosTimeDate(new Date());

  for (const entry of entries) {
    const cleanName = String(entry.name || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleanName) continue;
    const nameBuf = Buffer.from(cleanName, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.content)
      ? entry.content
      : Buffer.from(String(entry.content ?? ''), 'utf8');
    const crc = crc32(rawBuf);

    let compBuf = zlib.deflateRawSync(rawBuf, { level: 6 });
    let method = 8; // DEFLATE
    if (compBuf.length >= rawBuf.length) {
      compBuf = rawBuf;
      method = 0; // STORE
    }

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, compBuf);

    // Central Directory File Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compBuf.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // start disk
  eocd.writeUInt16LE(centralParts.length / 2, 8);
  eocd.writeUInt16LE(centralParts.length / 2, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment len

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

/**
 * Pure PKZIP reader helper (used for verification & unit testing).
 */
function parseZipEntries(zipBuffer) {
  const buf = Buffer.isBuffer(zipBuffer) ? zipBuffer : Buffer.from(zipBuffer);
  const entries = new Map();
  let pos = 0;

  while (pos + 30 <= buf.length) {
    const sig = buf.readUInt32LE(pos);
    if (sig !== 0x04034b50) break;
    const method = buf.readUInt16LE(pos + 8);
    const expectedCrc = buf.readUInt32LE(pos + 14);
    const compSize = buf.readUInt32LE(pos + 18);
    const nameLen = buf.readUInt16LE(pos + 26);
    const extraLen = buf.readUInt16LE(pos + 28);
    const nameStart = pos + 30;
    const name = buf.subarray(nameStart, nameStart + nameLen).toString('utf8');
    const dataStart = nameStart + nameLen + extraLen;
    const compData = buf.subarray(dataStart, dataStart + compSize);

    const content = method === 8 ? zlib.inflateRawSync(compData) : Buffer.from(compData);
    const actualCrc = crc32(content);
    if (actualCrc !== expectedCrc) {
      throw new Error(`CRC32 mismatch for ZIP entry ${name}`);
    }
    entries.set(name, content);
    pos = dataStart + compSize;
  }

  return entries;
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Multi-pass Zero-PHI & Zero-Secret redactor for desktop & backend logs.
 */
function redactDiagnosticText(rawText, extraSecrets = []) {
  let text = String(rawText ?? '');
  if (!text) return '';

  // 1. Strip entire legacy WhatsApp client diagnostic JSON blocks if present in old logs
  text = text.replace(
    /={10,}[\r\n]+[^\r\n]*\[WHATSAPP DIAGNOSTIC EVENT RECEIVED FROM CLIENT\][\s\S]*?={10,}/g,
    '[REDACTED_WA_DIAGNOSTIC_BLOCK]'
  );

  // 2. Strip any live runtime secrets explicitly provided (device_seal.key, tokens, etc.)
  const secretList = Array.isArray(extraSecrets) ? extraSecrets : [];
  for (const secret of secretList) {
    if (typeof secret === 'string' && secret.trim().length >= 8) {
      const re = new RegExp(escapeRegExp(secret.trim()), 'g');
      text = text.replace(re, '[REDACTED_SECRET]');
    }
  }

  // 3. Redact PEM private keys
  text = text.replace(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    '[REDACTED_PRIVATE_KEY]'
  );

  // 4. Redact Windows / macOS / Linux home directory usernames
  text = text.replace(/([A-Za-z]:\\Users\\)([^\\/\r\n"'` ]+)/gi, '$1[USER]');
  text = text.replace(/(\/(?:Users|home)\/)([^\\/\r\n"'` ]+)/g, '$1[USER]');

  // 5. Redact auth tokens, JWTs, session tokens (ls1.*, lbs1.*), device tokens (ldv1.*), licenses, GitHub tokens, secret key-value pairs
  text = text.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED_TOKEN]');
  text = text.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_JWT]');
  text = text.replace(/\b(?:lbs1|ls1)\.[A-Za-z0-9._~+/=-]{6,}/g, '[REDACTED_SESSION_TOKEN]');
  text = text.replace(/\bldv1\.[A-Za-z0-9._~+/=-]{6,}/g, '[REDACTED_DEVICE_TOKEN]');
  text = text.replace(/\bLIC2?-[A-Z0-9-]{6,}\b/gi, '[REDACTED_LICENSE]');
  text = text.replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, '[REDACTED_GH_TOKEN]');
  text = text.replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_GH_TOKEN]');
  text = text.replace(
    /(\b(?:GH_TOKEN|LABRYO_DEVICE_SECRET|LABRYO_AUTH_SECRET|LABRYO_ELECTRON_RENDER_TOKEN|LABRYO_PEER_HMAC_KEY|BACKUP_ADMIN_SECRET|BACKUP_ENCRYPTION_KEY|DATABASE_SECRET|JWT_SECRET|x-labryo-bridge-secret|x-labryo-render-token|x-labryo-peer-sig|x-backup-token|authorization|password|passwd|secret|apiKey|api_key|token|pinHash)\b\s*[:=]\s*["']?)([^\s"',}\r\n]+)/gi,
    '$1[REDACTED_SECRET]'
  );
  text = text.replace(/\b[0-9a-f]{64}\b/gi, '[REDACTED_HEX64]');

  // 6. Redact WhatsApp JIDs, connected account lines, Iraqi/international phones (including bare 9647XXXXXXXXX), emails
  text = text.replace(/\b\d{6,16}(?::\d+)?@(?:s\.whatsapp\.net|c\.us|g\.us|lid)\b/gi, '[REDACTED_WA_JID]');
  text = text.replace(/(Connected as:\s*)[^\r\n]+/gi, '$1[REDACTED_ACCOUNT]');
  text = text.replace(
    /(?:(?:\+|00)964[\s-]?7\d{2}[\s-]?\d{3}[\s-]?\d{4}|(?<!\d)9647\d{9}(?!\d)|\b07[3-9]\d[\s-]?\d{3}[\s-]?\d{4}\b|\+\d{1,3}[\s-]?\d{2,4}[\s-]?\d{3,4}[\s-]?\d{3,4})/g,
    '[REDACTED_PHONE]'
  );
  text = text.replace(/[\u0660-\u0669\u06F0-\u06F9]{10,14}/g, '[REDACTED_PHONE]');
  text = text.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]');

  // 7. Redact sensitive JSON PHI fields
  text = text.replace(
    /("(?:patientName|patient_name|fullName|full_name|arabicName|doctorName|labName|whatsappNumber|phone|mobile|address|caption|notes|clinicalNotes|rawPayload|userName|user|recipient|to)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi,
    '$1"[REDACTED_PHI]"'
  );

  // 8. Redact HL7 / ASTM clinical frame lines (may contain patient names, DOB, results)
  text = text.replace(/^(?:PID|OBR|OBX|NTE|NK1)\|.*$/gm, '[REDACTED_CLINICAL_FRAME]');
  text = text.replace(/^\d*(?:P|O|R|C)\|[^|\r\n]*\|.*$/gm, '[REDACTED_CLINICAL_FRAME]');

  return text;
}

function readTailLines(filePath, maxLines = 1000, maxBytes = 1024 * 1024) {
  if (!filePath || !fs.existsSync(filePath)) return '';
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0) return '';
    const start = Math.max(0, stat.size - maxBytes);
    const length = stat.size - start;
    const fd = fs.openSync(filePath, 'r');
    let chunk = '';
    try {
      const buf = Buffer.alloc(length);
      fs.readSync(fd, buf, 0, length, start);
      chunk = buf.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
    const lines = chunk.split(/\r?\n/);
    if (lines.length <= maxLines) return lines.join('\n');
    return lines.slice(lines.length - maxLines).join('\n');
  } catch {
    return '';
  }
}

function sanitizeUpgradeReport(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const safeFields = Array.isArray(raw.repairedFields)
    ? raw.repairedFields
        .filter((f) => typeof f === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(f))
        .slice(0, 60)
    : [];
  return {
    previousVersion: typeof raw.previousVersion === 'string' ? raw.previousVersion.slice(0, 32) : null,
    currentVersion: typeof raw.currentVersion === 'string' ? raw.currentVersion.slice(0, 32) : null,
    checkedAt: typeof raw.checkedAt === 'string' ? raw.checkedAt.slice(0, 40) : null,
    status: typeof raw.status === 'string' ? raw.status.slice(0, 40) : null,
    repaired: Boolean(raw.repaired),
    repairedCount: Number.isFinite(Number(raw.repairedCount)) ? Number(raw.repairedCount) : 0,
    repairedFields: safeFields,
    staleSnapshotWarning: Boolean(raw.staleSnapshotWarning),
  };
}

function inspectConfigLockMetadataOnly(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return {
      fileExists: false,
      fileEnvelopeVersion: null,
      fileChecksumValid: null,
      fileChecksumPrefix8: null,
      fileCapturedAt: null,
      fileAppVersion: null,
      lockedTestsCount: 0,
      catalogPriceMapCount: 0,
    };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const payload = parsed?.payload;
    const declaredChecksum = typeof parsed?.checksum === 'string' ? parsed.checksum.trim().toLowerCase() : '';
    let checksumValid = false;
    if (payload && typeof payload === 'object' && /^[0-9a-f]{64}$/.test(declaredChecksum)) {
      const computed = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      checksumValid = computed === declaredChecksum;
    }
    return {
      fileExists: true,
      fileEnvelopeVersion: Number(parsed?.version) || null,
      fileChecksumValid: checksumValid,
      fileChecksumPrefix8: declaredChecksum ? declaredChecksum.slice(0, 8) : null,
      fileCapturedAt: typeof parsed?.capturedAt === 'string' ? parsed.capturedAt.slice(0, 40) : null,
      fileAppVersion: typeof parsed?.appVersion === 'string' ? parsed.appVersion.slice(0, 32) : null,
      lockedTestsCount: Array.isArray(payload?.lockedTests) ? payload.lockedTests.length : 0,
      catalogPriceMapCount:
        payload?.catalogPriceMap && typeof payload.catalogPriceMap === 'object'
          ? Object.keys(payload.catalogPriceMap).length
          : 0,
    };
  } catch {
    return {
      fileExists: true,
      fileEnvelopeVersion: null,
      fileChecksumValid: false,
      fileChecksumPrefix8: null,
      fileCapturedAt: null,
      fileAppVersion: null,
      lockedTestsCount: 0,
      catalogPriceMapCount: 0,
      parseError: true,
    };
  }
}

function sanitizeUpdaterSettings(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const hist = parsed?.updateHistory;
    return {
      channel: typeof parsed?.channel === 'string' ? parsed.channel.slice(0, 24) : null,
      updateHistory:
        hist && typeof hist === 'object' && typeof hist.targetVersion === 'string'
          ? {
              targetVersion: hist.targetVersion.slice(0, 32),
              attempts: Number(hist.attempts) || 0,
              lastAttemptTime: typeof hist.lastAttemptTime === 'string' ? hist.lastAttemptTime.slice(0, 40) : null,
            }
          : null,
    };
  } catch {
    return null;
  }
}

function fetchBackendDiagnosticsMeta({ webPort, deviceSecret, timeoutMs = 4000 }) {
  return new Promise((resolve) => {
    if (!webPort || !deviceSecret) {
      return resolve({ ok: false, reason: 'unavailable' });
    }
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: Number(webPort),
        path: '/api/internal/diagnostics-meta',
        method: 'GET',
        headers: {
          'x-labryo-bridge-secret': deviceSecret,
          Accept: 'application/json',
          Connection: 'close',
        },
        timeout: timeoutMs,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              const parsed = JSON.parse(body);
              return done({ ok: true, data: parsed });
            } catch {}
          }
          return done({ ok: false, statusCode: res.statusCode });
        });
      }
    );
    req.on('error', (err) => done({ ok: false, reason: err?.code || err?.message || 'error' }));
    req.on('timeout', () => {
      try {
        req.destroy();
      } catch {}
      done({ ok: false, reason: 'timeout' });
    });
    req.end();
  });
}

const FORBIDDEN_BUNDLE_FILENAMES = [
  'lab.db',
  'lab.db-wal',
  'lab.db-shm',
  'lab_store.json',
  '.env',
  'device_seal.key',
  'backup.key',
  'wa_auth.key',
  'whatsapp_auth',
  'config_lock_snapshot.json',
  'creds.json',
];

const SELF_AUDIT_FORBIDDEN_PATTERNS = [
  { label: 'PRIVATE_KEY', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { label: 'GH_TOKEN', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  { label: 'GH_PAT', re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { label: 'LICENSE_KEY', re: /\bLIC2?-[A-Z0-9-]{6,}\b/i },
  { label: 'SESSION_TOKEN', re: /\b(?:lbs1|ls1)\.[A-Za-z0-9._~+/=-]{6,}/ },
  { label: 'DEVICE_TOKEN', re: /\bldv1\.[A-Za-z0-9._~+/=-]{6,}/ },
  { label: 'WHATSAPP_JID', re: /\b\d{6,16}(?::\d+)?@(?:s\.whatsapp\.net|c\.us|lid)\b/i },
  {
    label: 'IRAQI_PHONE',
    re: /(?:\+|00)964[\s-]?7\d{2}[\s-]?\d{3}[\s-]?\d{4}|(?<!\d)9647\d{9}(?!\d)|\b07[3-9]\d[\s-]?\d{3}[\s-]?\d{4}\b/,
  },
];

function assertZeroPhiBundle(entries, extraSecrets = []) {
  for (const entry of entries) {
    const lowerName = String(entry.name || '').toLowerCase();
    for (const forbidden of FORBIDDEN_BUNDLE_FILENAMES) {
      if (lowerName === forbidden || lowerName.endsWith(`/${forbidden}`) || lowerName.includes('whatsapp_auth')) {
        throw new Error(`DIAGNOSTICS_SELF_AUDIT_FAILED: forbidden file included (${entry.name})`);
      }
    }
    const text = Buffer.isBuffer(entry.content) ? entry.content.toString('utf8') : String(entry.content ?? '');
    for (const check of SELF_AUDIT_FORBIDDEN_PATTERNS) {
      if (check.re.test(text)) {
        throw new Error(`DIAGNOSTICS_SELF_AUDIT_FAILED: pattern ${check.label} leaked in ${entry.name}`);
      }
    }
    for (const secret of extraSecrets) {
      if (typeof secret === 'string' && secret.trim().length >= 8 && text.includes(secret.trim())) {
        throw new Error(`DIAGNOSTICS_SELF_AUDIT_FAILED: live secret leaked in ${entry.name}`);
      }
    }
  }
}

async function buildZeroPhiDiagnosticBundle({
  appInfo = {},
  systemInfo = {},
  userDataDir = '',
  dataDir = '',
  guardResult = null,
  webPort = 8080,
  deviceSecret = '',
  extraSecrets = [],
  maxLogLines = 1000,
  fetchBackendMetaFn,
}) {
  const allSecrets = [
    deviceSecret,
    process.env.LABRYO_DEVICE_SECRET,
    process.env.LABRYO_AUTH_SECRET,
    process.env.LABRYO_ELECTRON_RENDER_TOKEN,
    process.env.LABRYO_PEER_HMAC_KEY,
    process.env.BACKUP_ADMIN_SECRET,
    process.env.BACKUP_ENCRYPTION_KEY,
    process.env.DATABASE_SECRET,
    process.env.JWT_SECRET,
    process.env.GH_TOKEN,
    ...(Array.isArray(extraSecrets) ? extraSecrets : []),
  ].filter((s) => typeof s === 'string' && s.trim().length >= 8);

  const logsDir = userDataDir ? path.join(userDataDir, 'logs') : '';
  const engineLogRaw = logsDir ? readTailLines(path.join(logsDir, 'engine.log'), maxLogLines) : '';
  const updaterLogRaw = logsDir ? readTailLines(path.join(logsDir, 'updater.log'), maxLogLines) : '';

  const engineLogRedacted = redactDiagnosticText(engineLogRaw, allSecrets);
  const updaterLogRedacted = redactDiagnosticText(updaterLogRaw, allSecrets);

  // Offline disk metadata (zero PHI)
  const offlineUpgradeReportPath = dataDir ? path.join(dataDir, 'upgrade_report.json') : '';
  let offlineUpgradeReport = null;
  if (offlineUpgradeReportPath && fs.existsSync(offlineUpgradeReportPath)) {
    try {
      offlineUpgradeReport = sanitizeUpgradeReport(JSON.parse(fs.readFileSync(offlineUpgradeReportPath, 'utf8')));
    } catch {
      offlineUpgradeReport = null;
    }
  }

  const configLockFileMeta = dataDir
    ? inspectConfigLockMetadataOnly(path.join(dataDir, 'config_lock_snapshot.json'))
    : null;
  const updaterSettingsMeta = userDataDir
    ? sanitizeUpdaterSettings(path.join(userDataDir, 'updater_settings.json'))
    : null;

  // Snapshot inventory metadata ONLY (counts, timestamps, sizes — no patient data)
  let preUpdateSnapshotCount = 0;
  let preUpdateLatestId = null;
  try {
    const backupsDir = dataDir ? path.join(dataDir, 'backups') : '';
    if (backupsDir && fs.existsSync(backupsDir)) {
      const { parsePreUpdateSnapshotGroups } = require('./recoveryService');
      const groups = parsePreUpdateSnapshotGroups(backupsDir);
      preUpdateSnapshotCount = groups.length;
      preUpdateLatestId = groups[0]?.snapshotId || null;
    }
  } catch {}

  let dbFileSizeBytes = null;
  let walFileSizeBytes = null;
  try {
    const dbPath = dataDir ? path.join(dataDir, 'lab.db') : '';
    if (dbPath && fs.existsSync(dbPath)) dbFileSizeBytes = fs.statSync(dbPath).size;
    const walPath = dataDir ? path.join(dataDir, 'lab.db-wal') : '';
    if (walPath && fs.existsSync(walPath)) walFileSizeBytes = fs.statSync(walPath).size;
  } catch {}

  const backendMetaRes =
    typeof fetchBackendMetaFn === 'function'
      ? await fetchBackendMetaFn()
      : await fetchBackendDiagnosticsMeta({ webPort, deviceSecret });

  const sanitizedGuard = guardResult
    ? {
        status: String(guardResult.status || 'unknown'),
        canonicalFolder: guardResult.canonicalUserData
          ? redactDiagnosticText(guardResult.canonicalUserData, allSecrets)
          : null,
        siblingDetected: Boolean(guardResult.siblingWithDb),
      }
    : null;

  const manifest = {
    schemaVersion: 1,
    zeroPhiGuaranteed: true,
    generatedAt: new Date().toISOString(),
    app: {
      version: appInfo.version || null,
      channel: appInfo.channel || updaterSettingsMeta?.channel || null,
      runtimeMode: appInfo.runtimeMode || null,
      isPackaged: Boolean(appInfo.isPackaged),
      isLanClientMode: Boolean(appInfo.isLanClientMode),
      webPort: Number(webPort) || null,
    },
    system: {
      platform: systemInfo.platform || process.platform,
      arch: systemInfo.arch || process.arch,
      osRelease: systemInfo.osRelease || os.release(),
      nodeVersion: process.version,
      electronVersion: (process.versions && process.versions.electron) || null,
      totalMemMB: Math.round(os.totalmem() / (1024 * 1024)),
      freeMemMB: Math.round(os.freemem() / (1024 * 1024)),
    },
    userDataGuard: sanitizedGuard,
    storage: {
      dbFileSizeBytes,
      walFileSizeBytes,
      preUpdateSnapshotCount,
      preUpdateLatestId,
      configLockFile: configLockFileMeta,
      updaterSettings: updaterSettingsMeta,
    },
    offlineUpgradeReport,
    backendMeta: backendMetaRes && backendMetaRes.ok ? backendMetaRes.data : { available: false, reason: backendMetaRes?.reason || backendMetaRes?.statusCode || 'offline' },
    logsSummary: {
      engineLogLines: engineLogRedacted ? engineLogRedacted.split('\n').length : 0,
      updaterLogLines: updaterLogRedacted ? updaterLogRedacted.split('\n').length : 0,
    },
  };

  const manifestJson = redactDiagnosticText(JSON.stringify(manifest, null, 2), allSecrets);

  const entries = [
    { name: 'manifest.json', content: manifestJson },
    { name: 'logs/engine.redacted.log', content: engineLogRedacted || '(empty)\n' },
    { name: 'logs/updater.redacted.log', content: updaterLogRedacted || '(empty)\n' },
  ];

  // Post-build self-audit gate: MUST pass with zero PHI/secret leaks before zipping
  assertZeroPhiBundle(entries, allSecrets);

  const zipBuffer = buildZipBuffer(entries);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const defaultFileName = `labryo-diagnostics-${appInfo.version || 'unknown'}-${stamp}.zip`;

  return {
    zipBuffer,
    defaultFileName,
    manifest: JSON.parse(manifestJson),
    entryNames: entries.map((e) => e.name),
  };
}

module.exports = {
  crc32,
  buildZipBuffer,
  parseZipEntries,
  redactDiagnosticText,
  readTailLines,
  sanitizeUpgradeReport,
  inspectConfigLockMetadataOnly,
  sanitizeUpdaterSettings,
  fetchBackendDiagnosticsMeta,
  assertZeroPhiBundle,
  buildZeroPhiDiagnosticBundle,
};
