'use strict';

/**
 * Windows 7 SP1 compatibility shim for Node.js 18+:
 * ws2_32.dll on Windows 7 does not export GetHostNameW (introduced in Windows 8 / Server 2012),
 * causing libuv's uv_os_gethostname() / os.hostname() to throw:
 *   SystemError [ERR_SYSTEM_ERROR]: A system error occurred: uv_os_gethostname returned ENOSYS (function not implemented)
 *
 * Preloaded via `node -r win7NodeCompat.js server.js` so BOTH application code AND third-party
 * dependencies (such as `pino` used by WhatsApp/Baileys and `bonjour-service` for mDNS)
 * transparently fall back to COMPUTERNAME / HOSTNAME / 'localhost' without crashing on Windows 7.
 * On Windows 8/10/11, the native os.hostname() call succeeds immediately with zero behavior change.
 */

const os = require('os');
const Module = require('module');

const MARKER = Symbol.for('labryo.safeOsHostnameInstalled');
const PROCESS_GUARDS_MARKER = Symbol.for('labryo.globalProcessErrorHandlersInstalled');

function installProcessErrorGuards() {
  try {
    if (typeof process === 'undefined' || typeof process.on !== 'function') return false;
    if (globalThis[PROCESS_GUARDS_MARKER]) return true;
    globalThis[PROCESS_GUARDS_MARKER] = true;
    const summarize = (err) => {
      try {
        if (err instanceof Error) {
          return `${err.name}: ${String(err.message || '').split(/\r?\n/)[0].slice(0, 260)}`;
        }
        return String(err ?? 'Unknown error').split(/\r?\n/)[0].slice(0, 260);
      } catch {
        return 'Unserializable error';
      }
    };
    process.on('unhandledRejection', (reason) => {
      console.error('[Labryo Preload Guard] Unhandled Promise Rejection caught:', summarize(reason));
    });
    process.on('uncaughtExceptionMonitor', (err, origin) => {
      console.error(`[Labryo Preload Guard] Uncaught Exception (${String(origin || 'uncaughtException')}):`, summarize(err));
    });
    return true;
  } catch {
    return false;
  }
}

function resolveFallbackHostname(env) {
  const source = env || process.env || {};
  const computerName = String(source.COMPUTERNAME || '').trim();
  if (computerName) return computerName;
  const envHostname = String(source.HOSTNAME || '').trim();
  if (envHostname && envHostname !== '0.0.0.0' && envHostname !== '::') {
    return envHostname;
  }
  return 'localhost';
}

function getSafeHostname() {
  try {
    const val = os.hostname();
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  } catch {
    // Windows 7 SP1 ENOSYS fallback
  }
  return resolveFallbackHostname();
}

function installSafeOsHostnamePolyfill() {
  try {
    if (!os || typeof os.hostname !== 'function') return false;
    if (os.hostname[MARKER]) return true;

    const origHostname = os.hostname.bind(os);
    const wrapped = function safeOsHostname() {
      try {
        const val = origHostname();
        if (typeof val === 'string' && val.trim().length > 0) {
          return val;
        }
      } catch {
        // Windows 7 SP1: uv_os_gethostname returns ENOSYS -> use COMPUTERNAME/HOSTNAME
      }
      return resolveFallbackHostname();
    };
    wrapped[MARKER] = true;

    os.hostname = wrapped;
    if (Module && typeof Module.syncBuiltinESMExports === 'function') {
      Module.syncBuiltinESMExports();
    }
    return true;
  } catch {
    return false;
  }
}

installSafeOsHostnamePolyfill();
installProcessErrorGuards();

module.exports = {
  getSafeHostname,
  resolveFallbackHostname,
  installSafeOsHostnamePolyfill,
  installProcessErrorGuards,
};
