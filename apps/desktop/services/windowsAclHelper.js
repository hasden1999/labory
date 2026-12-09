'use strict';

/**
 * Windows NTFS ACL & Electron DPAPI (safeStorage) Secret Protection Helper (AUD-42).
 *
 * POSIX `mode: 0o600 / 0o700` and `fs.chmodSync` are no-ops for NTFS access control on Windows.
 * This helper enforces explicit Windows NTFS ACLs via `execFile('icacls', ...)` using
 * language-neutral well-known Windows SIDs (*S-1-5-18 = SYSTEM, *S-1-5-32-544 = Administrators)
 * plus the current OS user, stripping inherited Users/Everyone permissions from PHI & secrets dirs.
 *
 * Also provides transparent Electron `safeStorage` (Windows DPAPI) sealing/unsealing for desktop-owned
 * secret files with non-destructive migration.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, execFileSync } = require('child_process');

const DPAPI_PREFIX = 'DPAPIv1:';
const WINDOWS_SID_RE = /^S-1-\d+(?:-\d+){1,15}$/;
// Support Unicode Windows usernames (Arabic, Kurdish, Latin, etc.) while strictly blocking
// control characters and icacls/shell metacharacters (`:`, `*`, `%`, `&`, quotes, redirects, etc.).
const DISALLOWED_USERNAME_CHARS_RE = /[\x00-\x1f\x7f:*?"'`<>|/;,&$^%=()\[\]{}+!]/;

let cachedWindowsUserSid;

/**
 * Validates and normalizes a Windows SID into icacls `*S-1-...` syntax.
 */
function normalizeWindowsSid(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw) return null;
  const bare = raw.startsWith('*') ? raw.slice(1) : raw;
  if (!WINDOWS_SID_RE.test(bare)) return null;
  return `*${bare}`;
}

/**
 * Validates a Windows account principal (including Unicode / Arabic usernames and `DOMAIN\User` or `user@domain`),
 * rejecting control characters, leading flag markers, and icacls/shell metacharacters.
 */
function isValidWindowsUsername(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128) return false;
  if (
    trimmed.startsWith('-') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('\\') ||
    trimmed.endsWith('\\') ||
    trimmed.includes('\\\\')
  ) {
    return false;
  }
  if (DISALLOWED_USERNAME_CHARS_RE.test(trimmed)) return false;
  return true;
}

/**
 * Resolves the current Windows user's language- and encoding-independent SID (`*S-1-5-21-...`)
 * via `whoami /user /fo csv /nh` (cached per process). Immune to Arabic/Unicode username encoding
 * issues, spaces, Microsoft Accounts, and domain prefixes.
 */
function resolveCurrentUserSid(options = {}) {
  const platform = options.platform || process.platform;
  if (platform !== 'win32') return null;

  if (options.currentUserSid !== undefined) {
    return normalizeWindowsSid(options.currentUserSid);
  }

  const useCache = typeof options.execFileSync !== 'function' && options.bypassCache !== true;
  if (useCache && cachedWindowsUserSid !== undefined) {
    return cachedWindowsUserSid;
  }

  const execSyncFn = typeof options.execFileSync === 'function' ? options.execFileSync : execFileSync;
  const timeoutMs = Number(options.sidTimeoutMs) > 0 ? Number(options.sidTimeoutMs) : 4000;
  let resolved = null;

  try {
    const out = execSyncFn('whoami', ['/user', '/fo', 'csv', '/nh'], {
      windowsHide: true,
      timeout: timeoutMs,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const text = String(out || '');
    const match = /\b(S-1-\d+(?:-\d+){1,15})\b/.exec(text);
    if (match && match[1]) {
      resolved = normalizeWindowsSid(match[1]);
    }
  } catch {
    resolved = null;
  }

  if (useCache) {
    cachedWindowsUserSid = resolved;
  }
  return resolved;
}

/**
 * Resolves the sanitized current Windows user principal for `icacls` grants.
 * - When `explicitUser` is provided: validates SID or Unicode username directly (no silent fallback on invalid input).
 * - When omitted: prefers the current Windows user's SID (`*S-1-5-21-...`), falling back to `os.userInfo()` / `USERNAME`.
 */
function resolveCurrentPrincipal(explicitUser, options = {}) {
  if (explicitUser === null) {
    return null;
  }

  if (typeof explicitUser === 'string') {
    const trimmed = explicitUser.trim();
    if (trimmed) {
      const asSid = normalizeWindowsSid(trimmed);
      if (asSid) return asSid;
      return isValidWindowsUsername(trimmed) ? trimmed : null;
    }
    if (options.noFallback === true) {
      return null;
    }
  } else if (explicitUser !== undefined) {
    return null;
  }

  const sid = resolveCurrentUserSid(options);
  if (sid) {
    return sid;
  }

  let candidate = '';
  try {
    const info = os.userInfo();
    if (info && typeof info.username === 'string' && info.username.trim()) {
      candidate = info.username.trim();
    }
  } catch {}

  if (!candidate) {
    candidate = String(process.env.USERNAME || process.env.USER || '').trim();
  }

  const candidateSid = normalizeWindowsSid(candidate);
  if (candidateSid) return candidateSid;
  return isValidWindowsUsername(candidate) ? candidate : null;
}

/**
 * Builds deterministic, injection-safe `icacls` argument vector for a sensitive directory.
 * Uses locale-independent Windows SIDs (*S-1-5-18 SYSTEM, *S-1-5-32-544 Administrators)
 * plus the current user's SID/principal.
 *
 * Fail-safe: returns `null` if the current user principal cannot be resolved so `/inheritance:r`
 * can NEVER strip the active user's access and cause self-lockout.
 */
function buildIcaclsArgs(targetPath, options = {}) {
  const resolved = path.resolve(String(targetPath || ''));
  const isDirectory = options.isDirectory !== false;
  const inheritFlags = isDirectory ? '(OI)(CI)F' : 'F';
  const currentUser = resolveCurrentPrincipal(options.currentUser, {
    platform: options.platform || 'win32',
    currentUserSid: options.currentUserSid,
    execFileSync: options.execFileSync,
    bypassCache: options.bypassCache,
    sidTimeoutMs: options.sidTimeoutMs,
    noFallback: options.currentUser === '',
  });
  if (!currentUser && options.allowMissingCurrentUser !== true) {
    return null;
  }
  const args = [
    resolved,
    '/inheritance:r',
    '/grant:r',
    `*S-1-5-18:${inheritFlags}`,
    `*S-1-5-32-544:${inheritFlags}`,
  ];
  if (currentUser && currentUser !== '*S-1-5-18' && currentUser !== '*S-1-5-32-544') {
    args.push(`${currentUser}:${inheritFlags}`);
  }
  return args;
}

/**
 * Applies restrictive NTFS ACLs (Windows) or chmod 0o700/0o600 (POSIX) to a single path.
 * Never throws; returns a structured status object suitable for startup logging & tests.
 */
function applyPathAcl(targetPath, options = {}) {
  return new Promise((resolve) => {
    const cleanPath = String(targetPath || '').trim();
    if (!cleanPath) {
      return resolve({ path: cleanPath, ok: false, skipped: true, reason: 'empty_path' });
    }
    const resolved = path.resolve(cleanPath);
    const ensureExists = Boolean(options.ensureExists);
    const isDirectory = options.isDirectory !== false;

    try {
      if (!fs.existsSync(resolved)) {
        if (ensureExists && isDirectory) {
          fs.mkdirSync(resolved, { recursive: true, mode: 0o700 });
        } else {
          return resolve({ path: resolved, ok: true, skipped: true, reason: 'not_found' });
        }
      }
    } catch (mkErr) {
      return resolve({ path: resolved, ok: false, skipped: false, error: mkErr?.message || String(mkErr) });
    }

    const platform = options.platform || process.platform;
    if (platform !== 'win32') {
      try {
        fs.chmodSync(resolved, isDirectory ? 0o700 : 0o600);
        return resolve({ path: resolved, ok: true, skipped: false, mode: 'posix-chmod' });
      } catch (chmodErr) {
        return resolve({ path: resolved, ok: false, skipped: false, error: chmodErr?.message || String(chmodErr) });
      }
    }

    const args = buildIcaclsArgs(resolved, {
      isDirectory,
      currentUser: options.currentUser,
      currentUserSid: options.currentUserSid,
      execFileSync: options.execFileSync,
      bypassCache: options.bypassCache,
      sidTimeoutMs: options.sidTimeoutMs,
      platform,
    });
    if (!args) {
      return resolve({
        path: resolved,
        ok: false,
        skipped: true,
        mode: 'win32-icacls',
        reason: 'unresolved_current_principal',
      });
    }
    const execFileFn = typeof options.execFile === 'function' ? options.execFile : execFile;
    const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 10000;

    try {
      execFileFn(
        'icacls',
        args,
        { windowsHide: true, timeout: timeoutMs },
        (err, stdout, stderr) => {
          if (err) {
            return resolve({
              path: resolved,
              ok: false,
              skipped: false,
              mode: 'win32-icacls',
              args,
              error: (stderr || err.message || String(err)).trim().slice(0, 300),
            });
          }
          return resolve({
            path: resolved,
            ok: true,
            skipped: false,
            mode: 'win32-icacls',
            args,
            stdout: String(stdout || '').trim().slice(0, 200),
          });
        }
      );
    } catch (spawnErr) {
      return resolve({
        path: resolved,
        ok: false,
        skipped: false,
        mode: 'win32-icacls',
        args,
        error: spawnErr?.message || String(spawnErr),
      });
    }
  });
}

/**
 * Returns the canonical list of sensitive PHI & secret directories under `dataDir`.
 */
function getSensitiveLabDirectories(dataDir) {
  if (!dataDir || typeof dataDir !== 'string') return [];
  const root = path.resolve(dataDir);
  return [
    root,
    path.join(root, 'secrets'),
    path.join(root, 'backups'),
    path.join(root, 'archives'),
    path.join(root, 'whatsapp_auth'),
    path.join(root, 'outbox_media'),
  ];
}

/**
 * Hardens all sensitive laboratory directories (data, secrets, backups, archives, whatsapp_auth, outbox_media).
 */
async function hardenSensitiveDirectories(dataDir, options = {}) {
  const dirs = Array.isArray(options.directories)
    ? options.directories
    : getSensitiveLabDirectories(dataDir);
  const results = [];
  for (const dir of dirs) {
    const isSecrets = path.basename(dir).toLowerCase() === 'secrets';
    const res = await applyPathAcl(dir, {
      ...options,
      isDirectory: true,
      ensureExists: isSecrets || dir === path.resolve(String(dataDir || '')),
    });
    results.push(res);
  }
  const applied = results.filter((r) => r.ok && !r.skipped).length;
  const skipped = results.filter((r) => r.skipped).length;
  const failed = results.filter((r) => !r.ok && !r.skipped).length;
  return { applied, skipped, failed, results };
}

/**
 * Seals a secret string using Electron `safeStorage` (Windows DPAPI) when available.
 * Returns `{ protected: true, payload: 'DPAPIv1:<base64>' }` or `{ protected: false, payload: plaintext }`.
 */
function protectSecretWithDpapi(plaintext, safeStorageRef) {
  const raw = String(plaintext ?? '');
  if (!raw) return { protected: false, payload: '' };
  if (raw.startsWith(DPAPI_PREFIX)) {
    return { protected: true, payload: raw };
  }
  try {
    if (
      safeStorageRef &&
      typeof safeStorageRef.isEncryptionAvailable === 'function' &&
      safeStorageRef.isEncryptionAvailable() &&
      typeof safeStorageRef.encryptString === 'function'
    ) {
      const cipherBuf = safeStorageRef.encryptString(raw);
      return {
        protected: true,
        payload: `${DPAPI_PREFIX}${Buffer.from(cipherBuf).toString('base64')}`,
      };
    }
  } catch {}
  return { protected: false, payload: raw };
}

/**
 * Unseals a `DPAPIv1:` secret via Electron `safeStorage`, or returns legacy plaintext untouched.
 */
function unprotectSecretWithDpapi(storedValue, safeStorageRef) {
  const raw = String(storedValue ?? '').trim();
  if (!raw) return '';
  if (!raw.startsWith(DPAPI_PREFIX)) {
    return raw;
  }
  const b64 = raw.slice(DPAPI_PREFIX.length);
  if (
    !safeStorageRef ||
    typeof safeStorageRef.decryptString !== 'function' ||
    (typeof safeStorageRef.isEncryptionAvailable === 'function' && !safeStorageRef.isEncryptionAvailable())
  ) {
    throw new Error('DPAPI safeStorage is unavailable to decrypt sealed secret');
  }
  const buf = Buffer.from(b64, 'base64');
  return String(safeStorageRef.decryptString(buf)).trim();
}

/**
 * Reads a desktop-owned secret file, unsealing DPAPI if encrypted, and non-destructively
 * migrates plaintext secrets to DPAPI when `safeStorage` is available.
 */
function readOrMigrateDpapiSecretFile(filePath, options = {}) {
  const safeStorageRef = options.safeStorage;
  const writeAtomicFn = options.writeFileAtomic;
  const fallbackGenerator = options.generateSecret;

  let plaintext = '';
  let needsWrite = false;

  if (fs.existsSync(filePath)) {
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (raw) {
      if (raw.startsWith(DPAPI_PREFIX)) {
        plaintext = unprotectSecretWithDpapi(raw, safeStorageRef);
      } else {
        plaintext = raw;
        const sealed = protectSecretWithDpapi(plaintext, safeStorageRef);
        if (sealed.protected) {
          needsWrite = true;
        }
      }
    }
  }

  if (!plaintext && typeof fallbackGenerator === 'function') {
    plaintext = String(fallbackGenerator() || '').trim();
    needsWrite = Boolean(plaintext);
  }

  if (needsWrite && plaintext) {
    const sealed = protectSecretWithDpapi(plaintext, safeStorageRef);
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    if (typeof writeAtomicFn === 'function') {
      writeAtomicFn(filePath, sealed.payload, 'utf8');
    } else {
      fs.writeFileSync(filePath, sealed.payload, { encoding: 'utf8', mode: 0o600 });
    }
  }

  return plaintext;
}

module.exports = {
  DPAPI_PREFIX,
  normalizeWindowsSid,
  isValidWindowsUsername,
  resolveCurrentUserSid,
  resolveCurrentPrincipal,
  buildIcaclsArgs,
  applyPathAcl,
  getSensitiveLabDirectories,
  hardenSensitiveDirectories,
  protectSecretWithDpapi,
  unprotectSecretWithDpapi,
  readOrMigrateDpapiSecretFile,
};
