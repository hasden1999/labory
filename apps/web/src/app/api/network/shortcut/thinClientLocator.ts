import fs from 'node:fs';
import path from 'node:path';
import { APP_RUNTIME_VERSION } from '@/lib/appVersion';

export type ThinClientVariant = 'modern' | 'win7' | 'win7-ia32';

export const THIN_CLIENT_GITHUB_OWNER = 'hasden1999';
export const THIN_CLIENT_GITHUB_REPO = 'lab-releases';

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

export function resolveOnlineThinClientBaseUrl(env: NodeJS.ProcessEnv = process.env): {
  baseUrl: string;
  version: string;
} {
  const rawVersion = (env.LABRYO_APP_VERSION || APP_RUNTIME_VERSION || '2.5.4').trim().replace(/^v/i, '');
  const version = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(rawVersion) ? rawVersion : APP_RUNTIME_VERSION;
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
): {
  variant: 'modern' | 'win7';
  fileName: string;
  version: string;
  downloadUrl: string;
} {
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
  onlineInfo: { variant: 'modern' | 'win7'; fileName: string; version: string; downloadUrl: string } | null
): ThinClientPublicArtifact | null {
  if (!localArtifact && !onlineInfo) return null;
  if (onlineInfo) {
    return {
      variant: onlineInfo.variant,
      fileName: localArtifact?.fileName || onlineInfo.fileName,
      sizeBytes: localArtifact?.sizeBytes || 0,
      sizeMb: localArtifact?.sizeMb || '',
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
