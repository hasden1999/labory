/**
 * Client-side Version Handshake & Versioned Browser Cache Purge Coordinator.
 *
 * Strictly separates storage classes:
 * - Class (A) Auth / Pairing / Session -> NEVER purged on version bump.
 * - Class (B) Per-Workstation UI Preferences -> NEVER purged on version bump.
 * - Class (C) Shared Lab Settings (version-tagged read-through cache) -> purged on mismatch
 *   (NOTE: legacy unmigrated `labryo_cbc_*` keys are NOT blindly deleted here so
 *   `cbcDeviceConfig.ts` conflict-safe one-time migration can archive/prompt first).
 * - Class (D) Versioned Catalog / API / Frequency Caches -> ALWAYS purged on mismatch.
 */

import {
  APP_RUNTIME_VERSION,
  APP_SCHEMA_VERSION,
  MIN_COMPATIBLE_DESKTOP_SHELL_VERSION,
  LABRYO_VERSION_HEADERS,
  compareSemverVersions,
  normalizeSemverString,
} from './appVersion';

export const CLIENT_CACHE_VERSION_KEY = 'labryo_client_cache_version';
export const VERSION_RELOAD_GUARD_KEY = 'labryo_version_reload_guard';
export const VERSION_MISMATCH_EVENT = 'labryo:version-mismatch';

const RELOAD_GUARD_WINDOW_MS = 60_000;

/**
 * Exact Class (D) and version-tagged Class (C) localStorage keys safe to purge
 * on version mismatch. Class (A) auth/pairing keys, Class (B) workstation UI prefs,
 * and unmigrated `labryo_cbc_*` keys are intentionally excluded.
 */
export const PURGEABLE_VERSIONED_STORAGE_KEYS = [
  'labryo_catalog_version',
  'labryo_server_catalog_version',
  'labryo_cached_tests',
  'labryo_cached_panels',
  'labryo_cached_doctors',
  'labryo_cached_frequencies',
  'labryo_test_frequencies',
  'lab_profile_settings',
  'labryo_favorite_test_ids',
] as const;

export interface VersionMismatchDetail {
  clientVersion: string;
  serverVersion: string;
  serverSchemaVersion: string | null;
  minClientVersion: string | null;
  isBreaking: boolean;
  reloadLoopGuarded: boolean;
  serverBootId?: string | null;
}

export interface DesktopShellCompatibilityResult {
  compatible: boolean;
  shellVersion: string;
  minShellVersion: string;
}

let observedServerBootId = '';
let lastPurgedForTarget = '';
let lastDispatchedMismatchKey = '';
let hasBootVersionChecked = false;
const inMemoryCacheClearers = new Set<() => void>();

export function registerInMemoryCacheClearer(clearer: () => void): () => void {
  inMemoryCacheClearers.add(clearer);
  return () => {
    inMemoryCacheClearers.delete(clearer);
  };
}

export function getObservedServerBootId(): string {
  return observedServerBootId;
}

export function setObservedServerBootId(bootId: string | number | null | undefined): boolean {
  const next = bootId !== null && bootId !== undefined ? String(bootId).trim() : '';
  if (!next) return false;
  const changed = Boolean(observedServerBootId && observedServerBootId !== next);
  observedServerBootId = next;
  return changed;
}

/**
 * Test helper to reset module-level state between isolated unit tests.
 */
export function __resetVersionHandshakeStateForTests(): void {
  observedServerBootId = '';
  lastPurgedForTarget = '';
  lastDispatchedMismatchKey = '';
  hasBootVersionChecked = false;
}

function readHeaderValue(
  headers: Headers | Record<string, string | null | undefined> | null | undefined,
  name: string
): string | null {
  if (!headers) return null;
  if (typeof (headers as Headers).get === 'function') {
    const val = (headers as Headers).get(name);
    return val ? val.trim() : null;
  }
  const lower = name.toLowerCase();
  const record = headers as Record<string, string | null | undefined>;
  for (const [k, v] of Object.entries(record)) {
    if (k.toLowerCase() === lower && typeof v === 'string' && v.trim()) {
      return v.trim();
    }
  }
  return null;
}

export function isVersionReloadLoopGuarded(
  fromVersion: string,
  toVersion: string,
  nowMs = Date.now()
): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.sessionStorage?.getItem(VERSION_RELOAD_GUARD_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      parsed.from === normalizeSemverString(fromVersion) &&
      parsed.to === normalizeSemverString(toVersion) &&
      typeof parsed.at === 'number' &&
      nowMs - parsed.at < RELOAD_GUARD_WINDOW_MS
    ) {
      return true;
    }
  } catch {}
  return false;
}

export function recordVersionReloadAttempt(
  fromVersion: string,
  toVersion: string,
  nowMs = Date.now()
): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage?.setItem(
      VERSION_RELOAD_GUARD_KEY,
      JSON.stringify({
        from: normalizeSemverString(fromVersion),
        to: normalizeSemverString(toVersion),
        at: nowMs,
      })
    );
  } catch {}
}

/**
 * Purges ONLY Class (D) and version-tagged Class (C) browser caches + in-memory caches
 * + Cache Storage entries and triggers a non-blocking Service Worker update check.
 * Preserves Class (A) auth/device tokens, Class (B) workstation preferences, and
 * legacy `labryo_cbc_*` keys (which are reconciled safely by `cbcDeviceConfig.ts`).
 */
export function purgeVersionedBrowserCaches(
  targetVersion: string = APP_RUNTIME_VERSION,
  serverBootId?: string | null
): { removedKeys: string[]; targetVersion: string } {
  const normalizedTarget = normalizeSemverString(targetVersion) || APP_RUNTIME_VERSION;
  const removedKeys: string[] = [];

  if (serverBootId) {
    setObservedServerBootId(serverBootId);
  }

  if (typeof window !== 'undefined') {
    try {
      for (const key of PURGEABLE_VERSIONED_STORAGE_KEYS) {
        if (window.localStorage.getItem(key) !== null) {
          window.localStorage.removeItem(key);
          removedKeys.push(key);
        }
      }
      window.localStorage.setItem(CLIENT_CACHE_VERSION_KEY, normalizedTarget);
    } catch {}

    // Best-effort purge of Cache Storage & SW refresh (never blocks UI)
    try {
      if (typeof window.caches !== 'undefined' && typeof window.caches.keys === 'function') {
        void window.caches
          .keys()
          .then((keys) => Promise.all(keys.map((k) => window.caches.delete(k))))
          .catch(() => {});
      }
      if (
        typeof navigator !== 'undefined' &&
        navigator.serviceWorker &&
        typeof navigator.serviceWorker.getRegistrations === 'function'
      ) {
        void navigator.serviceWorker
          .getRegistrations()
          .then((regs) => {
            for (const reg of regs) {
              void reg.update().catch(() => {});
            }
          })
          .catch(() => {});
      }
    } catch {}
  }

  inMemoryCacheClearers.forEach((clearer) => {
    try {
      clearer();
    } catch {}
  });

  return { removedKeys, targetVersion: normalizedTarget };
}

/**
 * Runs synchronously once per browser session before reading Class (C)/(D) caches.
 * If the stored `labryo_client_cache_version` does not match `APP_RUNTIME_VERSION`,
 * purges stale versioned caches immediately while preserving auth & workstation prefs.
 */
export function ensureClientCacheVersionSynced(currentVersion: string = APP_RUNTIME_VERSION): boolean {
  if (typeof window === 'undefined') return false;
  const normalizedCurrent = normalizeSemverString(currentVersion) || APP_RUNTIME_VERSION;
  if (hasBootVersionChecked) return false;
  hasBootVersionChecked = true;
  try {
    const stored = normalizeSemverString(window.localStorage.getItem(CLIENT_CACHE_VERSION_KEY));
    if (stored !== normalizedCurrent) {
      purgeVersionedBrowserCaches(normalizedCurrent);
      return true;
    }
  } catch {}
  return false;
}

/**
 * Inspects additive LAN version headers (`x-labryo-version`, `x-labryo-schema-version`,
 * `x-labryo-min-client-version`) on every HTTP response (including `304` and error responses)
 * or SSE `connected` frame.
 */
export function inspectServerVersionHeaders(
  headers: Headers | Record<string, string | null | undefined> | null | undefined,
  options?: {
    clientVersion?: string;
    clientSchemaVersion?: string;
    serverBootId?: string | null;
    nowMs?: number;
  }
): VersionMismatchDetail | null {
  const serverVersionRaw = readHeaderValue(headers, LABRYO_VERSION_HEADERS.VERSION);
  if (!serverVersionRaw) return null;

  const clientVersion = normalizeSemverString(options?.clientVersion || APP_RUNTIME_VERSION);
  const clientSchemaVersion = String(options?.clientSchemaVersion || APP_SCHEMA_VERSION).trim();
  const serverVersion = normalizeSemverString(serverVersionRaw);
  const serverSchemaVersion = readHeaderValue(headers, LABRYO_VERSION_HEADERS.SCHEMA_VERSION);
  const minClientVersion = readHeaderValue(headers, LABRYO_VERSION_HEADERS.MIN_CLIENT_VERSION);
  const normalizedMinClient = minClientVersion ? normalizeSemverString(minClientVersion) : null;

  if (options?.serverBootId) {
    setObservedServerBootId(options.serverBootId);
  }

  const versionDiffers = Boolean(serverVersion && serverVersion !== clientVersion);
  const schemaDiffers = Boolean(serverSchemaVersion && serverSchemaVersion !== clientSchemaVersion);

  if (!versionDiffers && !schemaDiffers) {
    return null;
  }

  const isBelowMinClient = Boolean(
    normalizedMinClient && compareSemverVersions(clientVersion, normalizedMinClient) < 0
  );
  const isBreaking = isBelowMinClient || schemaDiffers;
  const targetKey = `${clientVersion}->${serverVersion}:${serverSchemaVersion || ''}`;

  if (lastPurgedForTarget !== targetKey) {
    lastPurgedForTarget = targetKey;
    purgeVersionedBrowserCaches(serverVersion, options?.serverBootId);
  }

  const reloadLoopGuarded = isVersionReloadLoopGuarded(clientVersion, serverVersion, options?.nowMs);
  const detail: VersionMismatchDetail = {
    clientVersion,
    serverVersion,
    serverSchemaVersion,
    minClientVersion: normalizedMinClient,
    isBreaking,
    reloadLoopGuarded,
    serverBootId: options?.serverBootId ?? (observedServerBootId || null),
  };

  if (typeof window !== 'undefined' && lastDispatchedMismatchKey !== targetKey) {
    lastDispatchedMismatchKey = targetKey;
    try {
      window.dispatchEvent(new CustomEvent<VersionMismatchDetail>(VERSION_MISMATCH_EVENT, { detail }));
    } catch {}
  }

  return detail;
}

/**
 * Verifies an Electron LAN client shell version (`window.electronDesktop.getAppVersion()`).
 * Legacy `ia32` v2.4.6 shells load the central server's web bundle directly via URL and
 * remain 100% compatible (`2.4.6 >= 2.4.0`).
 */
export function checkDesktopShellCompatibility(
  shellVersion: string | null | undefined,
  minShellVersion: string = MIN_COMPATIBLE_DESKTOP_SHELL_VERSION
): DesktopShellCompatibilityResult {
  const normalizedShell = normalizeSemverString(shellVersion);
  const normalizedMin = normalizeSemverString(minShellVersion) || MIN_COMPATIBLE_DESKTOP_SHELL_VERSION;
  if (!normalizedShell) {
    return { compatible: true, shellVersion: '', minShellVersion: normalizedMin };
  }
  return {
    compatible: compareSemverVersions(normalizedShell, normalizedMin) >= 0,
    shellVersion: normalizedShell,
    minShellVersion: normalizedMin,
  };
}
