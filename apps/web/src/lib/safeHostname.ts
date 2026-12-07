import os from 'os';
import Module from 'module';

const SAFE_HOSTNAME_MARKER = Symbol.for('labryo.safeOsHostnameInstalled');

export function resolveFallbackHostname(env: NodeJS.ProcessEnv = process.env): string {
  const computerName = String(env.COMPUTERNAME || '').trim();
  if (computerName) return computerName;
  const envHostname = String(env.HOSTNAME || '').trim();
  if (envHostname && envHostname !== '0.0.0.0' && envHostname !== '::') {
    return envHostname;
  }
  return 'localhost';
}

/**
 * Windows 7 SP1 compatibility helper for Node.js 18+:
 * ws2_32.dll on Windows 7 does not export GetHostNameW (added in Windows 8),
 * causing libuv's uv_os_gethostname() / os.hostname() to throw ERR_SYSTEM_ERROR (ENOSYS).
 * Always falls back safely to COMPUTERNAME / HOSTNAME / 'localhost'.
 */
export function getSafeHostname(): string {
  try {
    const value = os.hostname();
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  } catch {
    // Fall back when uv_os_gethostname returns ENOSYS (e.g. Windows 7 SP1 + Node 18)
  }
  return resolveFallbackHostname();
}

/**
 * Idempotently patches Node's built-in `os.hostname()` so third-party modules
 * (such as `pino` used by WhatsApp/Baileys and `bonjour-service`) also never crash
 * with `uv_os_gethostname returned ENOSYS` on Windows 7 SP1.
 */
export function installSafeOsHostnamePolyfill(): boolean {
  try {
    const osMod = os as unknown as {
      hostname?: (() => string) & { [SAFE_HOSTNAME_MARKER]?: boolean };
    };
    const current = osMod.hostname;
    if (typeof current !== 'function') return false;
    if (current[SAFE_HOSTNAME_MARKER]) return true;

    const origHostname = current.bind(os);
    const wrapped = Object.assign(
      function safeOsHostname(): string {
        try {
          const val = origHostname();
          if (typeof val === 'string' && val.trim().length > 0) {
            return val;
          }
        } catch {
          // Windows 7 SP1 ENOSYS fallback
        }
        return resolveFallbackHostname();
      },
      { [SAFE_HOSTNAME_MARKER]: true }
    );

    osMod.hostname = wrapped;
    const modApi = Module as unknown as { syncBuiltinESMExports?: () => void };
    if (typeof modApi.syncBuiltinESMExports === 'function') {
      modApi.syncBuiltinESMExports();
    }
    return true;
  } catch {
    return false;
  }
}

installSafeOsHostnamePolyfill();
