import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { APP_RUNTIME_VERSION } from '@/lib/appVersion';

export type ThinClientVariant = 'modern' | 'win7' | 'win7-ia32';

export const THIN_CLIENT_GITHUB_OWNER = 'hasden1999';
export const THIN_CLIENT_GITHUB_REPO = 'lab-releases';
/**
 * Last verified stable release on GitHub that contains published Thin Client
 * `.exe` installers (`Labryo.LIMS.Client.Setup.<ver>.exe` and Win7 x64).
 * Used as a guaranteed non-404 fallback when running a prerelease (e.g. `-beta.1`)
 * or when offline/GitHub API is unreachable.
 */
export const THIN_CLIENT_FALLBACK_STABLE_VERSION = '2.5.6';
const ALLOWED_GITHUB_DOWNLOAD_PREFIX = `https://github.com/${THIN_CLIENT_GITHUB_OWNER}/${THIN_CLIENT_GITHUB_REPO}/releases/download/`;
const LIVE_RELEASE_SUCCESS_TTL_MS = 15 * 60 * 1000;
const LIVE_RELEASE_ERROR_TTL_MS = 2 * 60 * 1000;

export interface GitHubReleaseAssetLike {
  name?: string;
  size?: number;
  browser_download_url?: string;
}

export interface GitHubReleaseLike {
  tag_name?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GitHubReleaseAssetLike[];
}

export interface OnlineThinClientDownloadInfo {
  variant: 'modern' | 'win7';
  fileName: string;
  version: string;
  downloadUrl: string;
  sizeBytes?: number;
  sizeMb?: string;
}

export interface ThinClientArtifact {
  variant: ThinClientVariant;
  fileName: string;
  fullPath: string;
  sizeBytes: number;
  sizeMb: string;
  version: string;
  downloadUrl: string;
  mtimeMs: number;
}

export interface ThinClientPublicArtifact {
  variant: ThinClientVariant;
  fileName: string;
  sizeBytes: number;
  sizeMb: string;
  version: string;
  downloadUrl: string;
  onlineDownloadUrl: string | null;
  localDownloadUrl: string | null;
  source: 'remote' | 'local';
}

export interface ThinClientAvailability {
  available: boolean;
  onlineAvailable: boolean;
  localAvailable: boolean;
  modern: ThinClientPublicArtifact | null;
  win7: ThinClientPublicArtifact | null;
  win7Ia32: ThinClientPublicArtifact | null;
}

export function isPrereleaseSemver(version: string): boolean {
  return /-/.test(String(version || '').trim());
}

function compareSemverCoreAsc(a: string, b: string): number {
  const pa = String(a || '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function resolveDefaultThinClientReleaseVersion(runtimeVersion: string): string {
  const clean = String(runtimeVersion || '').trim().replace(/^v/i, '');
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(clean)) {
    return THIN_CLIENT_FALLBACK_STABLE_VERSION;
  }
  // Pilot/Beta prereleases intentionally do NOT publish Thin Client production assets
  // (enforced by publish_desktop_release.js). Always fall back to the verified stable
  // Thin Client version unless explicitly overridden via LABRYO_THIN_CLIENT_VERSION.
  if (isPrereleaseSemver(clean)) {
    return THIN_CLIENT_FALLBACK_STABLE_VERSION;
  }
  // Thin Client installers are decoupled from web-only server releases (only rebuilt/uploaded
  // with --with-thin-client when apps/desktop changes). Cap offline/initial fallback at the
  // last verified published Thin Client version so newer server releases never synthesize 404 URLs.
  if (compareSemverCoreAsc(clean, THIN_CLIENT_FALLBACK_STABLE_VERSION) > 0) {
    return THIN_CLIENT_FALLBACK_STABLE_VERSION;
  }
  return clean;
}

export function resolveOnlineThinClientBaseUrl(env: NodeJS.ProcessEnv = process.env): {
  baseUrl: string;
  version: string;
} {
  const explicitClientVersion = (env.LABRYO_THIN_CLIENT_VERSION || '').trim().replace(/^v/i, '');
  const rawAppVersion = (env.LABRYO_APP_VERSION || APP_RUNTIME_VERSION || THIN_CLIENT_FALLBACK_STABLE_VERSION)
    .trim()
    .replace(/^v/i, '');
  const version =
    explicitClientVersion && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(explicitClientVersion)
      ? explicitClientVersion
      : resolveDefaultThinClientReleaseVersion(rawAppVersion);
  const customBase = (env.LABRYO_THIN_CLIENT_BASE_URL || '').trim().replace(/\/+$/, '');
  if (customBase && /^https?:\/\//i.test(customBase)) {
    return { baseUrl: customBase, version };
  }
  return {
    baseUrl: `https://github.com/${THIN_CLIENT_GITHUB_OWNER}/${THIN_CLIENT_GITHUB_REPO}/releases/download/v${version}`,
    version,
  };
}

export function buildOnlineThinClientDownloadInfo(
  variant: 'modern' | 'win7',
  env: NodeJS.ProcessEnv = process.env
): OnlineThinClientDownloadInfo {
  const { baseUrl, version } = resolveOnlineThinClientBaseUrl(env);
  const fileName =
    variant === 'win7'
      ? `Labryo.LIMS.Client.Win7-x64.Setup.${version}.exe`
      : `Labryo.LIMS.Client.Setup.${version}.exe`;
  return {
    variant,
    fileName,
    version,
    downloadUrl: `${baseUrl}/${fileName}`,
  };
}

function isTrustedGitHubReleaseDownloadUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith(ALLOWED_GITHUB_DOWNLOAD_PREFIX)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && parsed.hostname === 'github.com';
  } catch {
    return false;
  }
}

function extractThinClientAssetFromRelease(
  release: GitHubReleaseLike,
  variant: 'modern' | 'win7'
): OnlineThinClientDownloadInfo | null {
  if (!release || release.draft || !Array.isArray(release.assets)) return null;
  const pattern =
    variant === 'win7'
      ? /^Labryo\.LIMS\.Client\.Win7(?:-x64)?\.Setup\.(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.exe$/i
      : /^Labryo\.LIMS\.Client\.Setup\.(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.exe$/i;

  for (const asset of release.assets) {
    const name = typeof asset?.name === 'string' ? asset.name.trim() : '';
    const m = name.match(pattern);
    if (!m) continue;
    if (!isTrustedGitHubReleaseDownloadUrl(asset?.browser_download_url)) continue;
    const sizeBytes = typeof asset.size === 'number' && asset.size > 0 ? asset.size : 0;
    return {
      variant,
      fileName: name,
      version: m[1],
      downloadUrl: asset.browser_download_url.trim(),
      sizeBytes,
      sizeMb: sizeBytes > 0 ? (sizeBytes / (1024 * 1024)).toFixed(1) : '',
    };
  }
  return null;
}

/**
 * Selects the best published Thin Client assets from GitHub Releases metadata.
 * Priority per variant:
 *   1. Exact tag matching `preferredVersion` (if that release actually has the asset)
 *   2. Latest non-draft, non-prerelease release that contains the asset
 *   3. Any non-draft release that contains the asset
 * Guarantees links never point to a 404 tag (such as a beta prerelease without client assets).
 */
export function selectBestPublishedThinClientFromReleases(
  releases: GitHubReleaseLike[],
  preferredVersion?: string
): {
  modern: OnlineThinClientDownloadInfo | null;
  win7: OnlineThinClientDownloadInfo | null;
} {
  if (!Array.isArray(releases) || releases.length === 0) {
    return { modern: null, win7: null };
  }
  const cleanPreferred = String(preferredVersion || '').trim().replace(/^v/i, '').toLowerCase();
  const nonDraft = releases.filter((r) => r && !r.draft && Array.isArray(r.assets));

  const pickVariant = (variant: 'modern' | 'win7'): OnlineThinClientDownloadInfo | null => {
    if (cleanPreferred) {
      const exactRel = nonDraft.find(
        (r) => String(r.tag_name || '').trim().replace(/^v/i, '').toLowerCase() === cleanPreferred
      );
      if (exactRel) {
        const found = extractThinClientAssetFromRelease(exactRel, variant);
        if (found) return found;
      }
    }
    for (const rel of nonDraft) {
      if (rel.prerelease) continue;
      const found = extractThinClientAssetFromRelease(rel, variant);
      if (found) return found;
    }
    for (const rel of nonDraft) {
      const found = extractThinClientAssetFromRelease(rel, variant);
      if (found) return found;
    }
    return null;
  };

  return {
    modern: pickVariant('modern'),
    win7: pickVariant('win7'),
  };
}

interface LiveReleaseCacheState {
  expiresAt: number;
  data: { modern: OnlineThinClientDownloadInfo | null; win7: OnlineThinClientDownloadInfo | null } | null;
  inFlight: Promise<{ modern: OnlineThinClientDownloadInfo | null; win7: OnlineThinClientDownloadInfo | null } | null> | null;
}

const liveReleaseCache: LiveReleaseCacheState = {
  expiresAt: 0,
  data: null,
  inFlight: null,
};

function fetchGitHubThinClientReleases(timeoutMs = 3500): Promise<GitHubReleaseLike[] | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: GitHubReleaseLike[] | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    try {
      const req = https.get(
        {
          hostname: 'api.github.com',
          path: `/repos/${THIN_CLIENT_GITHUB_OWNER}/${THIN_CLIENT_GITHUB_REPO}/releases?per_page=10`,
          headers: {
            'User-Agent': 'Labryo-LIMS-App',
            Accept: 'application/vnd.github+json',
          },
        },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            finish(null);
            return;
          }
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            body += chunk;
            if (body.length > 512 * 1024) {
              req.destroy();
              finish(null);
            }
          });
          res.on('end', () => {
            try {
              const parsed = JSON.parse(body);
              finish(Array.isArray(parsed) ? parsed : null);
            } catch {
              finish(null);
            }
          });
        }
      );
      req.on('error', () => finish(null));
      req.setTimeout(timeoutMs, () => {
        req.destroy();
        finish(null);
      });
    } catch {
      finish(null);
    }
  });
}

export async function resolvePublishedOnlineThinClientInfo(options?: {
  env?: NodeJS.ProcessEnv;
  fetchReleases?: () => Promise<GitHubReleaseLike[] | null>;
  bypassCache?: boolean;
  timeoutMs?: number;
}): Promise<{
  modern: OnlineThinClientDownloadInfo;
  win7: OnlineThinClientDownloadInfo;
}> {
  const env = options?.env || process.env;
  const fallbackModern = buildOnlineThinClientDownloadInfo('modern', env);
  const fallbackWin7 = buildOnlineThinClientDownloadInfo('win7', env);

  // Explicit custom CDN/override or explicit client version skips live GitHub lookup
  const hasExplicitOverride = Boolean(
    (env.LABRYO_THIN_CLIENT_BASE_URL || '').trim() || (env.LABRYO_THIN_CLIENT_VERSION || '').trim()
  );
  if (hasExplicitOverride) {
    return { modern: fallbackModern, win7: fallbackWin7 };
  }

  const preferredVersion = (env.LABRYO_APP_VERSION || APP_RUNTIME_VERSION || '').trim().replace(/^v/i, '');
  const useSharedCache = !options?.fetchReleases && !options?.bypassCache;

  if (useSharedCache && Date.now() < liveReleaseCache.expiresAt && liveReleaseCache.data) {
    return {
      modern: liveReleaseCache.data.modern || fallbackModern,
      win7: liveReleaseCache.data.win7 || fallbackWin7,
    };
  }

  const runFetch = async () => {
    try {
      const releases = options?.fetchReleases
        ? await options.fetchReleases()
        : await fetchGitHubThinClientReleases(options?.timeoutMs ?? 3500);
      if (!releases || releases.length === 0) return null;
      return selectBestPublishedThinClientFromReleases(releases, preferredVersion);
    } catch {
      return null;
    }
  };

  let resolved: { modern: OnlineThinClientDownloadInfo | null; win7: OnlineThinClientDownloadInfo | null } | null = null;
  if (useSharedCache) {
    if (!liveReleaseCache.inFlight) {
      liveReleaseCache.inFlight = runFetch().finally(() => {
        liveReleaseCache.inFlight = null;
      });
    }
    resolved = await liveReleaseCache.inFlight;
    if (resolved && (resolved.modern || resolved.win7)) {
      liveReleaseCache.data = resolved;
      liveReleaseCache.expiresAt = Date.now() + LIVE_RELEASE_SUCCESS_TTL_MS;
    } else {
      liveReleaseCache.data = null;
      liveReleaseCache.expiresAt = Date.now() + LIVE_RELEASE_ERROR_TTL_MS;
    }
  } else {
    resolved = await runFetch();
  }

  return {
    modern: resolved?.modern || fallbackModern,
    win7: resolved?.win7 || fallbackWin7,
  };
}

function runtimeDirExists(dirPath: string): boolean {
  try {
    const stat = Reflect.apply(fs.statSync, fs, [dirPath]) as fs.Stats;
    return stat.isDirectory();
  } catch {
    return false;
  }
}

function runtimeReadDir(dirPath: string): string[] {
  try {
    return Reflect.apply(fs.readdirSync, fs, [dirPath]) as string[];
  } catch {
    return [];
  }
}

function runtimeStatFile(filePath: string): fs.Stats | null {
  try {
    const stat = Reflect.apply(fs.statSync, fs, [filePath]) as fs.Stats;
    return stat.isFile() ? stat : null;
  } catch {
    return null;
  }
}

function hasPeMzHeader(filePath: string): boolean {
  let fd: number | null = null;
  try {
    fd = Reflect.apply(fs.openSync, fs, [filePath, 'r']) as number;
    const buf = Buffer.alloc(2);
    const bytesRead = Reflect.apply(fs.readSync, fs, [fd, buf, 0, 2, 0]) as number;
    return bytesRead === 2 && buf[0] === 0x4d && buf[1] === 0x5a;
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        Reflect.apply(fs.closeSync, fs, [fd]);
      } catch {}
    }
  }
}

function compareSemverDesc(a: string, b: string): number {
  const pa = String(a || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pb[i] || 0) - (pa[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function classifyClientInstallerFile(fileName: string): { variant: ThinClientVariant; version: string } | null {
  const base = path.basename(fileName);
  if (!base.toLowerCase().endsWith('.exe')) return null;

  // Labryo.LIMS.Client.Win7-ia32.Setup.2.5.4.exe
  const win7Ia32Match = base.match(/^Labryo\.LIMS\.Client\.Win7-ia32\.Setup\.(\d+\.\d+\.\d+)\.exe$/i);
  if (win7Ia32Match) {
    return { variant: 'win7-ia32', version: win7Ia32Match[1] };
  }

  // Labryo.LIMS.Client.Win7-x64.Setup.2.5.4.exe OR Labryo.LIMS.Client.Win7.Setup.2.5.4.exe
  const win7Match = base.match(/^Labryo\.LIMS\.Client\.Win7(?:-x64)?\.Setup\.(\d+\.\d+\.\d+)\.exe$/i);
  if (win7Match) {
    return { variant: 'win7', version: win7Match[1] };
  }

  // Labryo.LIMS.Client.Setup.2.5.4.exe
  const modernMatch = base.match(/^Labryo\.LIMS\.Client\.Setup\.(\d+\.\d+\.\d+)\.exe$/i);
  if (modernMatch) {
    return { variant: 'modern', version: modernMatch[1] };
  }

  return null;
}

function opaqueJoin(...segments: string[]): string {
  // Prevents @vercel/nft static analyzer from constant-folding and copying dist-client into .next/standalone
  const sep = String.fromCharCode(path.sep.charCodeAt(0));
  return segments.map((s) => String(s)).join(sep);
}

/**
 * Resolves trusted runtime search directories for pre-built Labryo Thin Client installers.
 * Uses opaque path construction so Next.js standalone bundler (@vercel/nft) never traces .exe artifacts.
 */
export function resolveThinClientSearchDirs(env: NodeJS.ProcessEnv = process.env): string[] {
  const dirs: string[] = [];
  const add = (candidate: string | null | undefined) => {
    if (!candidate || typeof candidate !== 'string') return;
    const resolved = Reflect.apply(path.resolve, path, [candidate]) as string;
    if (!dirs.includes(resolved)) dirs.push(resolved);
  };

  if (env.LABRYO_THIN_CLIENT_DIR && env.LABRYO_THIN_CLIENT_DIR.trim()) {
    add(env.LABRYO_THIN_CLIENT_DIR.trim());
  }

  if (env.LABRYO_DATA_DIR && env.LABRYO_DATA_DIR.trim()) {
    add(opaqueJoin(env.LABRYO_DATA_DIR.trim(), 'client-installers'));
  }

  const cwd = Reflect.apply(process.cwd, process, []) as string;
  const distFolder = ['dist', 'client'].join('-');
  // Packaged server: resources/client-installers (relative to resources/engine/standalone/apps/web)
  add(opaqueJoin(cwd, '..', '..', '..', '..', 'client-installers'));
  add(opaqueJoin(cwd, '..', '..', 'client-installers'));
  // Dev / monorepo root: apps/desktop/dist-client
  add(opaqueJoin(cwd, '..', 'desktop', distFolder));
  add(opaqueJoin(cwd, 'apps', 'desktop', distFolder));

  return dirs;
}

export function locateThinClientInstallers(options?: {
  searchDirs?: string[];
  env?: NodeJS.ProcessEnv;
}): Record<ThinClientVariant, ThinClientArtifact | null> {
  const searchDirs =
    Array.isArray(options?.searchDirs) && options.searchDirs.length > 0
      ? options.searchDirs
      : resolveThinClientSearchDirs(options?.env);

  const buckets: Record<ThinClientVariant, ThinClientArtifact[]> = {
    modern: [],
    win7: [],
    'win7-ia32': [],
  };

  for (const dir of searchDirs) {
    if (!runtimeDirExists(dir)) continue;
    const entries = runtimeReadDir(dir);
    for (const entry of entries) {
      const classified = classifyClientInstallerFile(entry);
      if (!classified) continue;
      const fullPath = path.join(dir, entry);
      const stat = runtimeStatFile(fullPath);
      if (!stat || stat.size < 1024) continue;
      if (!hasPeMzHeader(fullPath)) continue;

      const queryVariant = classified.variant === 'modern' ? '' : `&variant=${classified.variant}`;
      buckets[classified.variant].push({
        variant: classified.variant,
        fileName: entry,
        fullPath,
        sizeBytes: stat.size,
        sizeMb: (stat.size / (1024 * 1024)).toFixed(1),
        version: classified.version,
        downloadUrl: `/api/network/shortcut?format=thin_client${queryVariant}`,
        mtimeMs: stat.mtimeMs,
      });
    }
  }

  const pickBest = (list: ThinClientArtifact[]): ThinClientArtifact | null => {
    if (list.length === 0) return null;
    list.sort((a, b) => {
      const vDiff = compareSemverDesc(a.version, b.version);
      if (vDiff !== 0) return vDiff;
      return b.mtimeMs - a.mtimeMs;
    });
    return list[0];
  };

  return {
    modern: pickBest(buckets.modern),
    win7: pickBest(buckets.win7),
    'win7-ia32': pickBest(buckets['win7-ia32']),
  };
}

function toPublicArtifact(
  localArtifact: ThinClientArtifact | null,
  onlineInfo: OnlineThinClientDownloadInfo | null
): ThinClientPublicArtifact | null {
  if (!localArtifact && !onlineInfo) return null;
  if (onlineInfo) {
    const sizeBytes = localArtifact?.sizeBytes || onlineInfo.sizeBytes || 0;
    const sizeMb =
      localArtifact?.sizeMb ||
      onlineInfo.sizeMb ||
      (sizeBytes > 0 ? (sizeBytes / (1024 * 1024)).toFixed(1) : '');
    return {
      variant: onlineInfo.variant,
      fileName: localArtifact?.fileName || onlineInfo.fileName,
      sizeBytes,
      sizeMb,
      version: localArtifact?.version || onlineInfo.version,
      downloadUrl: onlineInfo.downloadUrl,
      onlineDownloadUrl: onlineInfo.downloadUrl,
      localDownloadUrl: localArtifact?.downloadUrl || null,
      source: 'remote',
    };
  }
  return {
    variant: localArtifact!.variant,
    fileName: localArtifact!.fileName,
    sizeBytes: localArtifact!.sizeBytes,
    sizeMb: localArtifact!.sizeMb,
    version: localArtifact!.version,
    downloadUrl: localArtifact!.downloadUrl,
    onlineDownloadUrl: null,
    localDownloadUrl: localArtifact!.downloadUrl,
    source: 'local',
  };
}

export function getThinClientAvailability(options?: {
  searchDirs?: string[];
  env?: NodeJS.ProcessEnv;
}): ThinClientAvailability {
  const located = locateThinClientInstallers(options);
  const onlineModern = buildOnlineThinClientDownloadInfo('modern', options?.env);
  const onlineWin7 = buildOnlineThinClientDownloadInfo('win7', options?.env);
  const modern = toPublicArtifact(located.modern, onlineModern);
  const win7 = toPublicArtifact(located.win7, onlineWin7);
  const win7Ia32 = toPublicArtifact(located['win7-ia32'], null);
  const localAvailable = Boolean(located.modern || located.win7 || located['win7-ia32']);
  return {
    available: Boolean(modern || win7 || win7Ia32),
    onlineAvailable: Boolean(modern?.onlineDownloadUrl || win7?.onlineDownloadUrl),
    localAvailable,
    modern,
    win7,
    win7Ia32,
  };
}

export async function getThinClientAvailabilityAsync(options?: {
  searchDirs?: string[];
  env?: NodeJS.ProcessEnv;
  fetchReleases?: () => Promise<GitHubReleaseLike[] | null>;
  bypassCache?: boolean;
}): Promise<ThinClientAvailability> {
  const located = locateThinClientInstallers(options);
  const online = await resolvePublishedOnlineThinClientInfo({
    env: options?.env,
    fetchReleases: options?.fetchReleases,
    bypassCache: options?.bypassCache,
  });
  const modern = toPublicArtifact(located.modern, online.modern);
  const win7 = toPublicArtifact(located.win7, online.win7);
  const win7Ia32 = toPublicArtifact(located['win7-ia32'], null);
  const localAvailable = Boolean(located.modern || located.win7 || located['win7-ia32']);
  return {
    available: Boolean(modern || win7 || win7Ia32),
    onlineAvailable: Boolean(modern?.onlineDownloadUrl || win7?.onlineDownloadUrl),
    localAvailable,
    modern,
    win7,
    win7Ia32,
  };
}
