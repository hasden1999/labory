import http from 'http';
import https from 'https';
import type { LicenseStore } from './labStoreTypes';
import {
  createRevocationSeal,
  findRevocationEntryForMachine,
  isLicenseSupersedingRevocation,
  sanitizeRevocationReason,
  SignedRevocationManifest,
  verifyRevocationManifest,
  verifyRevocationSeal,
} from './licensing';

export const DEFAULT_REVOCATION_MANIFEST_URL =
  'https://raw.githubusercontent.com/hasden1999/lab-releases/HEAD/revoked.json';

const REVOCATION_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes after a valid verified fetch
const REVOCATION_ERROR_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes after offline/404/network error
const REVOCATION_FETCH_TIMEOUT_MS = 3500;
const MAX_REVOCATION_BODY_BYTES = 512 * 1024; // 512 KB hard cap
const MAX_REDIRECTS = 3;

export const DEFAULT_REVOCATION_MESSAGE =
  'تم إيقاف هذه النسخة من البرنامج من قِبل الإدارة. يرجى التواصل مع الدعم الفني لإعادة التفعيل.';

export interface EffectiveRevocationState {
  isRevoked: boolean;
  revokedAt?: string;
  revokedReason?: string;
  source?: 'REMOTE' | 'LOCAL_SEALED';
}

interface RevocationCacheState {
  manifest: SignedRevocationManifest | null;
  fetchedAtMs: number;
  lastAttemptMs: number;
  lastAttemptSucceeded: boolean;
  inFlight: Promise<SignedRevocationManifest | null> | null;
}

const g = globalThis as unknown as { __labryoRevocationCache?: RevocationCacheState };
if (!g.__labryoRevocationCache) {
  g.__labryoRevocationCache = {
    manifest: null,
    fetchedAtMs: 0,
    lastAttemptMs: 0,
    lastAttemptSucceeded: false,
    inFlight: null,
  };
}

function getCache(): RevocationCacheState {
  return g.__labryoRevocationCache!;
}

export function resetRevocationCacheForTests(): void {
  const cache = getCache();
  cache.manifest = null;
  cache.fetchedAtMs = 0;
  cache.lastAttemptMs = 0;
  cache.lastAttemptSucceeded = false;
  cache.inFlight = null;
}

export function resolveRevocationManifestUrl(): string | null {
  if (process.env.LABRYO_DISABLE_REMOTE_REVOCATION === '1') {
    return null;
  }
  const custom = process.env.LABRYO_REVOCATION_URL?.trim();
  if (custom) {
    return custom;
  }
  if (process.env.NODE_ENV === 'test') {
    return null;
  }
  return DEFAULT_REVOCATION_MANIFEST_URL;
}

export function fetchJsonSafe(
  url: string,
  timeoutMs = REVOCATION_FETCH_TIMEOUT_MS,
  redirectsLeft = MAX_REDIRECTS
): Promise<unknown | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: unknown | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    try {
      const parsed = new URL(url);
      const isHttps = parsed.protocol === 'https:';
      const isHttp = parsed.protocol === 'http:';
      if (!isHttps && !isHttp) {
        finish(null);
        return;
      }

      const transport = isHttps ? https : http;
      const req = transport.request(
        {
          hostname: parsed.hostname,
          port: parsed.port || (isHttps ? 443 : 80),
          path: parsed.pathname + parsed.search,
          method: 'GET',
          headers: {
            'User-Agent': 'Labryo-LIMS-LicenseCheck',
            Accept: 'application/json',
            'Cache-Control': 'no-cache',
          },
          timeout: timeoutMs,
        },
        (res) => {
          const status = res.statusCode || 0;
          if (status >= 300 && status < 400 && res.headers.location && redirectsLeft > 0) {
            res.resume();
            try {
              const nextUrl = new URL(res.headers.location, url).toString();
              fetchJsonSafe(nextUrl, timeoutMs, redirectsLeft - 1).then(finish);
            } catch {
              finish(null);
            }
            return;
          }

          if (status !== 200) {
            res.resume();
            finish(null);
            return;
          }

          const chunks: Buffer[] = [];
          let totalBytes = 0;

          res.on('data', (chunk: Buffer | string) => {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
            totalBytes += buf.length;
            if (totalBytes > MAX_REVOCATION_BODY_BYTES) {
              res.destroy();
              finish(null);
              return;
            }
            chunks.push(buf);
          });

          res.on('end', () => {
            try {
              const text = Buffer.concat(chunks).toString('utf8');
              const parsedJson = JSON.parse(text);
              finish(parsedJson);
            } catch {
              finish(null);
            }
          });

          res.on('error', () => finish(null));
        }
      );

      req.on('socket', (socket) => {
        // Never keep CLI/test processes alive waiting on a background revocation check
        if (typeof socket.unref === 'function') {
          socket.unref();
        }
      });

      req.on('timeout', () => {
        try {
          req.destroy();
        } catch {
          // ignore
        }
        finish(null);
      });

      req.on('error', () => finish(null));
      req.end();
    } catch {
      finish(null);
    }
  });
}

/**
 * Fetches and cryptographically verifies the remote Ed25519-signed revocation manifest.
 * Strictly Fail-Open: returns null on ANY network, timeout, 404, JSON, or signature failure.
 */
export async function fetchVerifiedRevocationManifest(options?: {
  force?: boolean;
  url?: string;
}): Promise<SignedRevocationManifest | null> {
  const url = options?.url || resolveRevocationManifestUrl();
  if (!url) return null;

  const cache = getCache();
  const nowMs = Date.now();

  if (!options?.force) {
    if (cache.inFlight) {
      return cache.inFlight;
    }
    if (cache.lastAttemptSucceeded && cache.manifest && nowMs - cache.fetchedAtMs < REVOCATION_CACHE_TTL_MS) {
      return cache.manifest;
    }
    if (!cache.lastAttemptSucceeded && cache.lastAttemptMs > 0 && nowMs - cache.lastAttemptMs < REVOCATION_ERROR_COOLDOWN_MS) {
      return cache.manifest;
    }
  }

  const promise = (async (): Promise<SignedRevocationManifest | null> => {
    const attemptStart = Date.now();
    try {
      const raw = await fetchJsonSafe(url);
      if (!raw) {
        cache.lastAttemptMs = attemptStart;
        cache.lastAttemptSucceeded = false;
        return cache.manifest;
      }

      const verified = verifyRevocationManifest(raw);
      if (!verified.valid || !verified.manifest) {
        cache.lastAttemptMs = attemptStart;
        cache.lastAttemptSucceeded = false;
        return cache.manifest;
      }

      cache.manifest = verified.manifest;
      cache.fetchedAtMs = Date.now();
      cache.lastAttemptMs = cache.fetchedAtMs;
      cache.lastAttemptSucceeded = true;
      return verified.manifest;
    } catch {
      cache.lastAttemptMs = attemptStart;
      cache.lastAttemptSucceeded = false;
      return cache.manifest;
    } finally {
      cache.inFlight = null;
    }
  })();

  cache.inFlight = promise;
  return promise;
}

/**
 * Checks whether a persisted local revocation flag in LicenseStore is authentic and active.
 * Tampered/unsigned flags are ignored so corrupt storage can never cause a false lockout.
 */
export function hasValidLocalRevocation(
  license: Partial<LicenseStore> | null | undefined,
  hardwareId: string
): { active: boolean; revokedAt?: string; revokedReason?: string } {
  if (!license || license.isRevoked !== true || !license.revokedAt || !license.revocationSeal) {
    return { active: false };
  }

  const targetHwid = String(hardwareId || license.hardwareId || '').trim().toUpperCase();
  if (!targetHwid) return { active: false };

  const valid = verifyRevocationSeal(
    {
      hardwareId: targetHwid,
      revokedAt: license.revokedAt,
      revokedReason: license.revokedReason,
    },
    license.revocationSeal
  );

  if (!valid) {
    return { active: false };
  }

  return {
    active: true,
    revokedAt: license.revokedAt,
    revokedReason: sanitizeRevocationReason(license.revokedReason) || undefined,
  };
}

/**
 * Pure evaluation of effective revocation state combining local sealed state,
 * optional verified remote manifest, and whether a newer LIC2- key supersedes the ban.
 */
export function evaluateEffectiveRevocation(params: {
  hardwareId: string;
  legacyHardwareId?: string;
  license: Partial<LicenseStore> | null | undefined;
  verifiedLicenseIssuedAt?: string | null;
  verifiedManifest?: SignedRevocationManifest | null;
}): EffectiveRevocationState {
  const candidateHwids = [params.hardwareId, params.legacyHardwareId || ''].filter(Boolean);
  const manifest = params.verifiedManifest ?? getCache().manifest;

  // 1. If we have a verified remote manifest, check it first
  if (manifest) {
    const matched = findRevocationEntryForMachine(manifest, candidateHwids);
    if (matched) {
      if (isLicenseSupersedingRevocation(params.verifiedLicenseIssuedAt, matched.revokedAt)) {
        return { isRevoked: false };
      }
      return {
        isRevoked: true,
        revokedAt: matched.revokedAt,
        revokedReason: sanitizeRevocationReason(matched.reason) || DEFAULT_REVOCATION_MESSAGE,
        source: 'REMOTE',
      };
    }

    // Verified clean manifest fetched: if a prior local ban existed and manifest is newer than it, unban immediately
    const local = hasValidLocalRevocation(params.license, params.hardwareId);
    if (local.active && local.revokedAt) {
      const manifestMs = Date.parse(manifest.updatedAt);
      const localRevokedMs = Date.parse(local.revokedAt);
      if (Number.isFinite(manifestMs) && Number.isFinite(localRevokedMs) && manifestMs >= localRevokedMs) {
        return { isRevoked: false };
      }
    }
  }

  // 2. Fall back to locally sealed revocation (persists even when offline!)
  const local = hasValidLocalRevocation(params.license, params.hardwareId);
  if (local.active && local.revokedAt) {
    if (isLicenseSupersedingRevocation(params.verifiedLicenseIssuedAt, local.revokedAt)) {
      return { isRevoked: false };
    }
    return {
      isRevoked: true,
      revokedAt: local.revokedAt,
      revokedReason: local.revokedReason || DEFAULT_REVOCATION_MESSAGE,
      source: 'LOCAL_SEALED',
    };
  }

  return { isRevoked: false };
}

/**
 * Applies a freshly verified manifest to the local persistent store (persist ban or clear unban).
 * Never alters existing isActivated, licenseKey, or tamperSeal fields!
 */
export async function applyVerifiedManifestToStore(params: {
  manifest: SignedRevocationManifest;
  hardwareId: string;
  legacyHardwareId?: string;
  currentLicense: Partial<LicenseStore> | null | undefined;
  verifiedLicenseIssuedAt?: string | null;
  persistUpdate: (patch: Partial<LicenseStore>) => Promise<unknown>;
}): Promise<EffectiveRevocationState> {
  const candidateHwids = [params.hardwareId, params.legacyHardwareId || ''].filter(Boolean);
  const matched = findRevocationEntryForMachine(params.manifest, candidateHwids);
  const nowIso = new Date().toISOString();

  if (matched) {
    if (isLicenseSupersedingRevocation(params.verifiedLicenseIssuedAt, matched.revokedAt)) {
      if (params.currentLicense?.isRevoked) {
        await params.persistUpdate({
          isRevoked: false,
          revokedAt: '',
          revokedReason: '',
          revocationSeal: '',
          lastRevocationCheck: nowIso,
        });
      }
      return { isRevoked: false };
    }

    const reason = sanitizeRevocationReason(matched.reason);
    const seal = createRevocationSeal({
      hardwareId: params.hardwareId,
      revokedAt: matched.revokedAt,
      revokedReason: reason,
    });

    const alreadyPersisted =
      params.currentLicense?.isRevoked === true &&
      params.currentLicense?.revokedAt === matched.revokedAt &&
      params.currentLicense?.revokedReason === reason &&
      params.currentLicense?.revocationSeal === seal;

    if (!alreadyPersisted) {
      await params.persistUpdate({
        hardwareId: params.currentLicense?.hardwareId || params.hardwareId,
        isRevoked: true,
        revokedAt: matched.revokedAt,
        revokedReason: reason,
        revocationSeal: seal,
        lastRevocationCheck: nowIso,
      });
    }

    return {
      isRevoked: true,
      revokedAt: matched.revokedAt,
      revokedReason: reason || DEFAULT_REVOCATION_MESSAGE,
      source: 'REMOTE',
    };
  }

  // Not in manifest: if previously locally revoked and manifest is at least as recent, clear ban!
  const local = hasValidLocalRevocation(params.currentLicense, params.hardwareId);
  if (local.active) {
    const manifestMs = Date.parse(params.manifest.updatedAt);
    const localRevokedMs = local.revokedAt ? Date.parse(local.revokedAt) : 0;
    if (Number.isFinite(manifestMs) && manifestMs >= localRevokedMs) {
      await params.persistUpdate({
        isRevoked: false,
        revokedAt: '',
        revokedReason: '',
        revocationSeal: '',
        lastRevocationCheck: nowIso,
      });
    }
  }

  return { isRevoked: false };
}

/**
 * Triggers a non-blocking background fetch + persistence sync when the cache is stale.
 * Adds 0ms to /api/license/status latency for both offline and online labs.
 */
export function triggerRevocationSyncInBackground(params: {
  hardwareId: string;
  legacyHardwareId?: string;
  currentLicense: Partial<LicenseStore> | null | undefined;
  verifiedLicenseIssuedAt?: string | null;
  persistUpdate: (patch: Partial<LicenseStore>) => Promise<unknown>;
  force?: boolean;
}): void {
  const url = resolveRevocationManifestUrl();
  if (!url) return;

  const cache = getCache();
  const nowMs = Date.now();
  if (!params.force) {
    if (cache.inFlight) return;
    if (cache.lastAttemptSucceeded && cache.manifest && nowMs - cache.fetchedAtMs < REVOCATION_CACHE_TTL_MS) {
      return;
    }
    if (!cache.lastAttemptSucceeded && cache.lastAttemptMs > 0 && nowMs - cache.lastAttemptMs < REVOCATION_ERROR_COOLDOWN_MS) {
      return;
    }
  }

  void fetchVerifiedRevocationManifest({ force: params.force, url })
    .then(async (manifest) => {
      if (!manifest) return;
      await applyVerifiedManifestToStore({
        manifest,
        hardwareId: params.hardwareId,
        legacyHardwareId: params.legacyHardwareId,
        currentLicense: params.currentLicense,
        verifiedLicenseIssuedAt: params.verifiedLicenseIssuedAt,
        persistUpdate: params.persistUpdate,
      });
    })
    .catch(() => {
      // Strictly fail-open: never surface background revocation sync errors to labs
    });
}
