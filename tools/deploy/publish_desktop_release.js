#!/usr/bin/env node
// ==============================================================================
// أداة بناء وتجهيز وتوزيع تحديثات تطبيق سطح المكتب لنظام المختبرات (Labryo LIMS)
// تدعم قناتي التوزيع المزدوجتين (modern x64 + legacy Universal LTS) مع الحفاظ
// الإلزامي على بيانات القناة الأخرى في latest.json عند النشر الأحادي:
//   --modern-only   نشر النسخة الحديثة x64 فقط مع الحفاظ على بيانات legacy LTS
//   --legacy-only   نشر النسخة الشاملة legacy فقط مع الحفاظ على بيانات modern
//   --build         بناء المثبّت قبل التجهيز
//   --publish       رفع الأصول إلى GitHub Releases
// ==============================================================================
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const https = require('node:https');
const { execSync, execFileSync } = require('node:child_process');
const { assertReleaseGitAndVersionGuard } = require('../build-standalone-installer');
const { RUNTIME_MANIFEST_FILENAME, readBaseRuntimeManifest } = require('../lib/runtime-fingerprint');

const rootDir = path.resolve(__dirname, '../..');
const desktopDir = path.join(rootDir, 'apps', 'desktop');
const distDir = path.join(desktopDir, 'dist');
const distWin7X64Dir = path.join(desktopDir, 'dist-win7-x64');
const distLegacyDir = path.join(desktopDir, 'dist-legacy');
const distClientDir = path.join(desktopDir, 'dist-client');
const desktopPkg = require(path.join(desktopDir, 'package.json'));

const OWNER = 'hasden1999';
const REPO = 'lab-releases';

// القيم المرجعية الافتراضية المعتمدة لقناة الأجهزة القديمة (Windows 7/8/8.1 & 32-bit LTS)
// تُستخدم كخيار احتياطي آمن إذا لم يحتوي latest.json السابق على قسم legacy بعد
const DEFAULT_LEGACY_LTS_CHANNEL = Object.freeze({
  version: '2.4.6',
  tag: 'v2.4.6',
  filename: 'Labryo.LIMS.Universal.Setup.2.4.6.exe',
  localFilename: 'Labryo_LIMS_v2_Universal_All_Windows_32-64bit_Setup.exe',
  url: `https://github.com/${OWNER}/${REPO}/releases/download/v2.4.6/Labryo.LIMS.Universal.Setup.2.4.6.exe`,
  downloadUrl: `https://github.com/${OWNER}/${REPO}/releases/download/v2.4.6/Labryo.LIMS.Universal.Setup.2.4.6.exe`,
  sha256: '79e7d2ef954f219419750d725cb92545973a5e2d83076b9402dde520c604adef',
  sizeBytes: 92161846,
  arch: 'ia32',
  minOs: 'Windows 7 SP1 / 8 / 8.1 / 10 (32-bit & 64-bit)',
  lts: true,
  releaseDate: '2026-11-25T09:08:41.388Z',
});

function getArgValue(argv, flagName) {
  const prefix = `${flagName}=`;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith(prefix)) {
      return arg.slice(prefix.length).trim();
    }
    if (arg === flagName && i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      return argv[i + 1].trim();
    }
  }
  return '';
}

const DEFAULT_ROLLOUT_POLICY = Object.freeze({
  globalPaused: false,
  stable: Object.freeze({ paused: false, blockedVersions: Object.freeze([]) }),
  beta: Object.freeze({ paused: false, blockedVersions: Object.freeze([]) }),
  win7x64: Object.freeze({ paused: false, blockedVersions: Object.freeze([]) }),
  legacy: Object.freeze({ paused: false, blockedVersions: Object.freeze([]) }),
});

function parsePublishArgs(argv = process.argv.slice(2)) {
  const modernOnly = argv.includes('--modern-only');
  const legacyOnly = argv.includes('--legacy-only');
  const win7x64Only = argv.includes('--win7x64-only') || argv.includes('--win7-x64-only');
  const includeWin7x64 = argv.includes('--with-win7x64') || argv.includes('--include-win7x64');
  const includeThinClient = argv.includes('--with-thin-client') || argv.includes('--include-thin-client');
  const skipSmartInstaller = argv.includes('--skip-smart-installer');

  const exclusiveCount = [modernOnly, legacyOnly, win7x64Only].filter(Boolean).length;
  if (exclusiveCount > 1) {
    throw new Error('لا يمكن الجمع بين --modern-only و --legacy-only و --win7x64-only في نفس الأمر.');
  }

  const rawChannel = (getArgValue(argv, '--channel') || 'stable').toLowerCase();
  if (rawChannel !== 'stable' && rawChannel !== 'beta') {
    throw new Error(`قناة التوزيع غير صالحة (${rawChannel}). القيم المدعومة: stable أو beta.`);
  }
  if (rawChannel === 'beta' && (legacyOnly || win7x64Only)) {
    throw new Error('لا يمكن الجمع بين --channel=beta و --legacy-only أو --win7x64-only (قناة beta مخصّصة لإصدار modern x64).');
  }

  const pauseChannelRaw = getArgValue(argv, '--pause-channel');
  const pausedChannels = pauseChannelRaw
    ? pauseChannelRaw
        .split(',')
        .map((c) => c.trim().toLowerCase())
        .filter((c) => c === 'stable' || c === 'beta' || c === 'win7x64' || c === 'legacy' || c === 'all')
    : [];
  const blockVersionsRaw = getArgValue(argv, '--block-version');
  const blockedVersions = blockVersionsRaw
    ? blockVersionsRaw
        .split(',')
        .map((v) => v.trim().replace(/^v/i, ''))
        .filter(Boolean)
    : [];
  const rolloutMessage = getArgValue(argv, '--rollout-message') || undefined;

  const mode =
    modernOnly || rawChannel === 'beta'
      ? 'modern-only'
      : legacyOnly
        ? 'legacy-only'
        : win7x64Only
          ? 'win7x64-only'
          : 'dual';
  const legacySizeRaw = getArgValue(argv, '--legacy-size');
  const legacySizeNum = legacySizeRaw ? Number(legacySizeRaw) : undefined;

  return {
    mode,
    channel: rawChannel,
    isBetaChannel: rawChannel === 'beta',
    modernOnly: modernOnly || rawChannel === 'beta',
    legacyOnly,
    win7x64Only,
    includeWin7x64,
    includeThinClient,
    skipSmartInstaller,
    shouldBuild: argv.includes('--build'),
    shouldPublish: argv.includes('--publish'),
    allowSameVersion: argv.includes('--allow-same-version'),
    skipRemoteManifestFetch: argv.includes('--no-remote-manifest'),
    rolloutOverrides: {
      pausedChannels,
      blockedVersions,
      message: rolloutMessage,
      disablePatch: argv.includes('--disable-patch'),
    },
    legacyOverrides: {
      version: getArgValue(argv, '--legacy-version') || undefined,
      tag: getArgValue(argv, '--legacy-tag') || undefined,
      filename: getArgValue(argv, '--legacy-filename') || undefined,
      url: getArgValue(argv, '--legacy-url') || undefined,
      sha256: getArgValue(argv, '--legacy-sha256') || undefined,
      sizeBytes: Number.isFinite(legacySizeNum) && legacySizeNum > 0 ? legacySizeNum : undefined,
    },
  };
}

function isValidSha256(val) {
  return typeof val === 'string' && /^[0-9a-f]{64}$/i.test(val.trim());
}

function isValidChannelEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  const url = entry.url || entry.downloadUrl;
  return Boolean(
    typeof entry.version === 'string' &&
      entry.version.trim().length > 0 &&
      typeof url === 'string' &&
      /^https?:\/\//i.test(url.trim()) &&
      isValidSha256(entry.sha256)
  );
}

function normalizeChannelEntry(entry, defaults = {}) {
  const merged = { ...defaults, ...(entry || {}) };
  const version = String(merged.version || '').trim().replace(/^v/i, '');
  const tag = String(merged.tag || (version ? `v${version}` : '')).trim();
  const filename = String(merged.filename || '').trim();
  const resolvedUrl = String(merged.url || merged.downloadUrl || '').trim();
  const sha256 = isValidSha256(merged.sha256) ? merged.sha256.trim().toLowerCase() : '';
  const sizeBytes = Number(merged.sizeBytes) > 0 ? Number(merged.sizeBytes) : 0;

  const out = {
    version,
    tag,
    filename,
    url: resolvedUrl,
    downloadUrl: resolvedUrl,
    sha256,
    sizeBytes,
    arch: merged.arch || defaults.arch || 'x64',
    minOs: merged.minOs || defaults.minOs || 'Windows 10 / 11 (64-bit)',
    releaseDate: merged.releaseDate || defaults.releaseDate || new Date().toISOString(),
  };

  if (merged.localFilename) {
    out.localFilename = String(merged.localFilename).trim();
  }
  if (merged.lts === true || defaults.lts === true) {
    out.lts = true;
  }
  return out;
}

function parseLegacyYmlVersion(ymlContent) {
  if (typeof ymlContent !== 'string') return '';
  const m = ymlContent.match(/^\s*version:\s*['"]?([0-9]+\.[0-9]+\.[0-9]+[^\s'"]*)['"]?/m);
  return m ? m[1].trim() : '';
}

function readExistingManifest(manifestPath) {
  try {
    if (manifestPath && fs.existsSync(manifestPath)) {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    }
  } catch (err) {
    console.warn(`⚠️ تعذر قراءة ملف latest.json السابق (${manifestPath}): ${err.message}`);
  }
  return null;
}

function fetchJsonUrl(url, timeoutMs = 8000, maxRedirects = 5) {
  return new Promise((resolve) => {
    try {
      const parsed = new URL(url);
      const req = https.request(
        {
          hostname: parsed.hostname,
          port: parsed.port || 443,
          path: parsed.pathname + parsed.search,
          method: 'GET',
          headers: {
            'User-Agent': 'NodeJS-Labryo-Deployment',
            Accept: 'application/json',
          },
          timeout: timeoutMs,
        },
        (res) => {
          if (
            res.statusCode >= 300 &&
            res.statusCode < 400 &&
            res.headers.location &&
            maxRedirects > 0
          ) {
            res.resume();
            const nextUrl = new URL(res.headers.location, url).toString();
            resolve(fetchJsonUrl(nextUrl, timeoutMs, maxRedirects - 1));
            return;
          }
          if (res.statusCode !== 200) {
            res.resume();
            resolve(null);
            return;
          }
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            body += chunk;
          });
          res.on('end', () => {
            try {
              const json = JSON.parse(body);
              resolve(json && typeof json === 'object' ? json : null);
            } catch {
              resolve(null);
            }
          });
        }
      );
      req.on('error', () => resolve(null));
      req.on('timeout', () => {
        req.destroy();
        resolve(null);
      });
      req.end();
    } catch {
      resolve(null);
    }
  });
}

function buildLegacyOverridesFromEnv(env = process.env) {
  const sizeRaw = env.LABRYO_LEGACY_SIZE ? Number(env.LABRYO_LEGACY_SIZE) : undefined;
  return {
    version: env.LABRYO_LEGACY_VERSION || undefined,
    tag: env.LABRYO_LEGACY_TAG || undefined,
    filename: env.LABRYO_LEGACY_FILENAME || undefined,
    url: env.LABRYO_LEGACY_URL || undefined,
    sha256: env.LABRYO_LEGACY_SHA256 || undefined,
    sizeBytes: Number.isFinite(sizeRaw) && sizeRaw > 0 ? sizeRaw : undefined,
  };
}

function stripUndefined(obj) {
  const cleaned = {};
  if (!obj || typeof obj !== 'object') return cleaned;
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null && v !== '') {
      cleaned[k] = v;
    }
  }
  return cleaned;
}

/**
 * Resolves the `legacy` channel entry while guaranteeing it is NEVER deleted or set to null.
 * Priority:
 *   1. Freshly built legacy channel (when mode !== 'modern-only' and freshLegacy is valid)
 *   2. Preserved existing manifest's `legacy` entry (if valid)
 *   3. Built-in DEFAULT_LEGACY_LTS_CHANNEL (v2.4.6 Universal LTS)
 *   + Explicit CLI / ENV overrides applied cleanly on top when provided.
 */
function resolveLegacyChannel({
  mode = 'dual',
  freshLegacy = null,
  existingManifest = null,
  cliOverrides = {},
  env = process.env,
} = {}) {
  const existingLegacy =
    existingManifest && isValidChannelEntry(existingManifest.legacy)
      ? existingManifest.legacy
      : null;

  let base;
  if (mode !== 'modern-only' && mode !== 'win7x64-only' && isValidChannelEntry(freshLegacy)) {
    base = normalizeChannelEntry(freshLegacy, DEFAULT_LEGACY_LTS_CHANNEL);
  } else if (existingLegacy) {
    base = normalizeChannelEntry(existingLegacy, DEFAULT_LEGACY_LTS_CHANNEL);
  } else {
    base = normalizeChannelEntry(DEFAULT_LEGACY_LTS_CHANNEL, DEFAULT_LEGACY_LTS_CHANNEL);
  }

  const envOverrides = stripUndefined(buildLegacyOverridesFromEnv(env));
  const explicitCli = stripUndefined(cliOverrides);
  const mergedOverrides = { ...envOverrides, ...explicitCli };

  if (Object.keys(mergedOverrides).length > 0) {
    const nextVersion = mergedOverrides.version || base.version;
    const nextTag = mergedOverrides.tag || `v${nextVersion}`;
    const nextFilename =
      mergedOverrides.filename ||
      (mergedOverrides.version
        ? `Labryo.LIMS.Universal.Setup.${nextVersion}.exe`
        : base.filename);
    const nextUrl =
      mergedOverrides.url ||
      (mergedOverrides.version || mergedOverrides.filename
        ? `https://github.com/${OWNER}/${REPO}/releases/download/${nextTag}/${nextFilename}`
        : base.url);

    return normalizeChannelEntry(
      {
        ...base,
        ...mergedOverrides,
        version: nextVersion,
        tag: nextTag,
        filename: nextFilename,
        url: nextUrl,
        downloadUrl: nextUrl,
      },
      DEFAULT_LEGACY_LTS_CHANNEL
    );
  }

  return base;
}

/**
 * Resolves the `modern` channel entry.
 * In `--legacy-only` mode, preserves existing `modern` (or legacy top-level modern fields) intact.
 */
function resolveModernChannel({
  mode = 'dual',
  freshModern = null,
  existingManifest = null,
} = {}) {
  if (mode !== 'legacy-only' && mode !== 'win7x64-only' && isValidChannelEntry(freshModern)) {
    return normalizeChannelEntry(freshModern, {
      arch: 'x64',
      minOs: 'Windows 10 / 11 (64-bit)',
    });
  }

  if (existingManifest && isValidChannelEntry(existingManifest.modern)) {
    return normalizeChannelEntry(existingManifest.modern, {
      arch: 'x64',
      minOs: 'Windows 10 / 11 (64-bit)',
    });
  }

  // Backward compatibility: upgrade older single-channel latest.json top-level fields into `modern`
  if (existingManifest && isValidChannelEntry(existingManifest)) {
    return normalizeChannelEntry(
      {
        version: existingManifest.version,
        tag: existingManifest.tag,
        filename: existingManifest.filename,
        localFilename: existingManifest.localFilename,
        url: existingManifest.downloadUrl || existingManifest.url,
        downloadUrl: existingManifest.downloadUrl || existingManifest.url,
        sha256: existingManifest.sha256,
        sizeBytes: existingManifest.sizeBytes,
        releaseDate: existingManifest.releaseDate,
        arch: 'x64',
        minOs: 'Windows 10 / 11 (64-bit)',
      },
      {
        arch: 'x64',
        minOs: 'Windows 10 / 11 (64-bit)',
      }
    );
  }

  return null;
}

/**
 * Resolves the `win7x64` channel entry (Windows 7 SP1 / 8 / 8.1 64-bit running latest Electron 22 x64 + Node 18 x64).
 * Preserves existing `win7x64` entry across `--modern-only` / `--legacy-only` releases.
 */
function resolveWin7X64Channel({
  mode = 'dual',
  freshWin7X64 = null,
  existingManifest = null,
} = {}) {
  const defaults = {
    arch: 'x64',
    minOs: 'Windows 7 SP1 / 8 / 8.1 (64-bit)',
  };
  if (mode !== 'legacy-only' && isValidChannelEntry(freshWin7X64)) {
    return normalizeChannelEntry(freshWin7X64, defaults);
  }
  if (existingManifest && isValidChannelEntry(existingManifest.win7x64)) {
    return normalizeChannelEntry(existingManifest.win7x64, defaults);
  }
  return null;
}

function resolveRolloutPolicy({ existingManifest = null, rolloutOverrides = {} } = {}) {
  const prev =
    existingManifest && existingManifest.rollout && typeof existingManifest.rollout === 'object'
      ? existingManifest.rollout
      : {};
  const normalizeChannel = (name) => {
    const raw = prev[name] && typeof prev[name] === 'object' ? prev[name] : {};
    const entry = {
      paused: Boolean(raw.paused),
      blockedVersions: Array.isArray(raw.blockedVersions)
        ? Array.from(new Set(raw.blockedVersions.map((v) => String(v || '').trim().replace(/^v/i, '')).filter(Boolean)))
        : [],
    };
    if (typeof raw.message === 'string' && raw.message.trim()) {
      entry.message = raw.message.trim();
    }
    return entry;
  };

  const policy = {
    globalPaused: Boolean(prev.globalPaused),
    stable: normalizeChannel('stable'),
    beta: normalizeChannel('beta'),
    win7x64: normalizeChannel('win7x64'),
    legacy: normalizeChannel('legacy'),
  };
  if (typeof prev.message === 'string' && prev.message.trim()) {
    policy.message = prev.message.trim();
  }

  const pausedChannels = Array.isArray(rolloutOverrides?.pausedChannels) ? rolloutOverrides.pausedChannels : [];
  for (const ch of pausedChannels) {
    if (ch === 'all') {
      policy.globalPaused = true;
    } else if (policy[ch]) {
      policy[ch].paused = true;
    }
  }

  const blockedVersions = Array.isArray(rolloutOverrides?.blockedVersions) ? rolloutOverrides.blockedVersions : [];
  if (blockedVersions.length > 0) {
    const targetChannels = pausedChannels.filter((c) => c === 'stable' || c === 'beta' || c === 'win7x64' || c === 'legacy');
    const applyTo = targetChannels.length > 0 ? targetChannels : ['stable', 'beta', 'win7x64', 'legacy'];
    for (const ch of applyTo) {
      policy[ch].blockedVersions = Array.from(new Set([...policy[ch].blockedVersions, ...blockedVersions]));
    }
  }

  if (typeof rolloutOverrides?.message === 'string' && rolloutOverrides.message.trim()) {
    policy.message = rolloutOverrides.message.trim();
  }

  return policy;
}

/**
 * Builds the multi-channel `latest.json` manifest (`modern` + optional `win7x64` + `legacy` LTS)
 * while maintaining full backward compatibility with existing top-level fields.
 */
function buildDualChannelManifest({
  productName = desktopPkg.build?.productName || 'Labryo LIMS',
  releaseDate = new Date().toISOString(),
  releaseNotes = '',
  mandatory = false,
  mode = 'dual',
  freshModern = null,
  freshWin7X64 = null,
  freshLegacy = null,
  existingManifest = null,
  cliOverrides = {},
  rolloutOverrides = {},
  env = process.env,
  smartInstaller = null,
  thinClient = null,
  modernPatch = null,
} = {}) {
  const modern = resolveModernChannel({ mode, freshModern, existingManifest });
  const win7x64 = resolveWin7X64Channel({ mode, freshWin7X64, existingManifest });
  const legacy = resolveLegacyChannel({ mode, freshLegacy, existingManifest, cliOverrides, env });

  if (!modern && mode !== 'legacy-only' && mode !== 'win7x64-only') {
    throw new Error('بيانات القناة الحديثة (modern) مطلوبة لبناء بيان الإصدار latest.json.');
  }
  if (!win7x64 && mode === 'win7x64-only') {
    throw new Error('بيانات قناة Windows 7/8 64-bit (win7x64) مطلوبة عند استخدام --win7x64-only.');
  }
  if (!legacy || !isValidChannelEntry(legacy)) {
    throw new Error('بيانات قناة الأجهزة القديمة (legacy) غير صالحة أو مفقودة.');
  }

  const normalizedModern = modern ? { ...modern } : null;
  const effectiveModernPatch =
    modernPatch ||
    (existingManifest &&
    existingManifest.modern &&
    existingManifest.modern.patch &&
    typeof existingManifest.modern.patch === 'object'
      ? existingManifest.modern.patch
      : null);
  if (
    normalizedModern &&
    effectiveModernPatch &&
    typeof effectiveModernPatch === 'object' &&
    isValidSha256(effectiveModernPatch.sha256) &&
    isValidSha256(effectiveModernPatch.requiredBaseRuntimeHash) &&
    typeof effectiveModernPatch.url === 'string' &&
    effectiveModernPatch.url.startsWith('https://') &&
    Number(effectiveModernPatch.sizeBytes) > 0 &&
    String(effectiveModernPatch.version || '').trim().replace(/^v/i, '') === normalizedModern.version
  ) {
    normalizedModern.patch = {
      version: normalizedModern.version,
      filename: String(effectiveModernPatch.filename || `Labryo.LIMS.Patch.${normalizedModern.version}.exe`).trim(),
      url: effectiveModernPatch.url.trim(),
      sha256: effectiveModernPatch.sha256.trim().toLowerCase(),
      sizeBytes: Number(effectiveModernPatch.sizeBytes),
      requiredBaseRuntimeHash: effectiveModernPatch.requiredBaseRuntimeHash.trim().toLowerCase(),
      minShellVersion: String(effectiveModernPatch.minShellVersion || '2.6.0').trim(),
    };
  }

  const rolloutPolicy = resolveRolloutPolicy({ existingManifest, rolloutOverrides });
  if (rolloutOverrides && rolloutOverrides.disablePatch === true) {
    rolloutPolicy.patchEnabled = false;
  } else if (existingManifest && existingManifest.rollout && existingManifest.rollout.patchEnabled === false) {
    rolloutPolicy.patchEnabled = false;
  }

  const primary = normalizedModern || win7x64 || legacy;
  const manifest = {
    schemaVersion: 2,
    version: primary.version,
    tag: primary.tag,
    productName,
    filename: primary.filename,
    ...(primary.localFilename ? { localFilename: primary.localFilename } : {}),
    sizeBytes: primary.sizeBytes,
    sha256: primary.sha256,
    releaseDate: primary.releaseDate || releaseDate,
    downloadUrl: primary.downloadUrl,
    mandatory: Boolean(mandatory),
    releaseNotes:
      releaseNotes ||
      (existingManifest && existingManifest.releaseNotes) ||
      `تحديث Labryo LIMS ${primary.tag}: تحسينات السرعة والاستقرار والأمان.`,
    modern: normalizedModern || null,
    ...(win7x64 ? { win7x64 } : {}),
    legacy,
    rollout: rolloutPolicy,
  };

  if (smartInstaller && smartInstaller.filename && isValidSha256(smartInstaller.sha256)) {
    manifest.smartInstaller = {
      filename: smartInstaller.filename,
      url: smartInstaller.url,
      sha256: smartInstaller.sha256.toLowerCase(),
      sizeBytes: Number(smartInstaller.sizeBytes) || 0,
      ...(smartInstaller.zipFilename && smartInstaller.zipUrl
        ? {
            zipFilename: smartInstaller.zipFilename,
            zipUrl: smartInstaller.zipUrl,
            ...(isValidSha256(smartInstaller.zipSha256) ? { zipSha256: smartInstaller.zipSha256.toLowerCase() } : {}),
            ...(Number(smartInstaller.zipSizeBytes) > 0 ? { zipSizeBytes: Number(smartInstaller.zipSizeBytes) } : {}),
          }
        : {}),
    };
  } else if (
    existingManifest &&
    existingManifest.smartInstaller &&
    isValidSha256(existingManifest.smartInstaller.sha256)
  ) {
    manifest.smartInstaller = existingManifest.smartInstaller;
  }

  const resolvedThinModern =
    (thinClient && thinClient.modern && isValidChannelEntry(thinClient.modern) && thinClient.modern) ||
    (existingManifest &&
      existingManifest.thinClient &&
      existingManifest.thinClient.modern &&
      isValidChannelEntry(existingManifest.thinClient.modern) &&
      existingManifest.thinClient.modern) ||
    null;
  const resolvedThinWin7 =
    (thinClient && thinClient.win7 && isValidChannelEntry(thinClient.win7) && thinClient.win7) ||
    (existingManifest &&
      existingManifest.thinClient &&
      existingManifest.thinClient.win7 &&
      isValidChannelEntry(existingManifest.thinClient.win7) &&
      existingManifest.thinClient.win7) ||
    null;
  if (resolvedThinModern || resolvedThinWin7) {
    manifest.thinClient = {
      ...(resolvedThinModern ? { modern: resolvedThinModern } : {}),
      ...(resolvedThinWin7 ? { win7: resolvedThinWin7 } : {}),
    };
  }

  return manifest;
}

/**
 * Pure helper computing the exact GitHub release assets to upload based on publish mode & channel.
 * Invariants:
 *  - `channel === 'beta'` uploads ONLY modern beta installer + `beta.yml` + `latest.yml` (prerelease),
 *    and NEVER overwrites production `latest.json`, `stable.yml`, `legacy.yml`, or `SmartInstaller`.
 *  - `legacy.yml` is NEVER uploaded as an orphan without its matching `Universal.Setup.<ver>.exe` in the same release.
 */
function collectUploadPlan({
  mode = 'dual',
  channel = 'stable',
  manifestPath,
  modernArtifacts = null,
  modernPatchArtifacts = null,
  win7x64Artifacts = null,
  legacyArtifacts = null,
  smartInstallerArtifacts = null,
  thinClientArtifacts = [],
}) {
  const items = [];
  const isBeta = String(channel || 'stable').toLowerCase() === 'beta';

  if (mode !== 'legacy-only' && mode !== 'win7x64-only' && modernArtifacts) {
    items.push({ localFile: modernArtifacts.exePath, remoteName: modernArtifacts.remoteName });
    if (modernArtifacts.blockmapPath && fs.existsSync(modernArtifacts.blockmapPath)) {
      items.push({
        localFile: modernArtifacts.blockmapPath,
        remoteName: `${modernArtifacts.remoteName}.blockmap`,
      });
    }
    if (modernArtifacts.sha256Path && fs.existsSync(modernArtifacts.sha256Path)) {
      items.push({
        localFile: modernArtifacts.sha256Path,
        remoteName: `${modernArtifacts.remoteName}.sha256`,
      });
    }
    if (
      modernPatchArtifacts &&
      modernPatchArtifacts.exePath &&
      fs.existsSync(modernPatchArtifacts.exePath) &&
      modernPatchArtifacts.remoteName
    ) {
      items.push({ localFile: modernPatchArtifacts.exePath, remoteName: modernPatchArtifacts.remoteName });
      if (modernPatchArtifacts.sha256Path && fs.existsSync(modernPatchArtifacts.sha256Path)) {
        items.push({
          localFile: modernPatchArtifacts.sha256Path,
          remoteName: `${modernPatchArtifacts.remoteName}.sha256`,
        });
      }
    }
    if (modernArtifacts.latestYmlPath) {
      items.push({ localFile: modernArtifacts.latestYmlPath, remoteName: 'latest.yml' });
    }
    if (isBeta) {
      if (modernArtifacts.betaYmlPath) {
        items.push({ localFile: modernArtifacts.betaYmlPath, remoteName: 'beta.yml' });
      }
      // Beta prereleases NEVER overwrite production stable.yml, win7x64.yml, legacy.yml, SmartInstaller, or latest.json
      return items;
    }
    if (modernArtifacts.stableYmlPath) {
      items.push({ localFile: modernArtifacts.stableYmlPath, remoteName: 'stable.yml' });
    }
  }

  if (!isBeta && mode !== 'legacy-only' && win7x64Artifacts) {
    const hasMatchingWin7X64Exe = Boolean(
      win7x64Artifacts.exePath &&
        fs.existsSync(win7x64Artifacts.exePath) &&
        typeof win7x64Artifacts.remoteName === 'string' &&
        win7x64Artifacts.remoteName.trim().length > 0
    );
    if (hasMatchingWin7X64Exe) {
      items.push({ localFile: win7x64Artifacts.exePath, remoteName: win7x64Artifacts.remoteName });
      if (win7x64Artifacts.blockmapPath && fs.existsSync(win7x64Artifacts.blockmapPath)) {
        items.push({
          localFile: win7x64Artifacts.blockmapPath,
          remoteName: `${win7x64Artifacts.remoteName}.blockmap`,
        });
      }
      if (win7x64Artifacts.sha256Path && fs.existsSync(win7x64Artifacts.sha256Path)) {
        items.push({
          localFile: win7x64Artifacts.sha256Path,
          remoteName: `${win7x64Artifacts.remoteName}.sha256`,
        });
      }
      // Invariant: NEVER upload an orphan win7x64.yml unless matching Win7x64 Setup .exe is uploaded alongside it
      if (win7x64Artifacts.win7x64YmlPath && fs.existsSync(win7x64Artifacts.win7x64YmlPath)) {
        items.push({ localFile: win7x64Artifacts.win7x64YmlPath, remoteName: 'win7x64.yml' });
      }
    }
  }

  if (!isBeta && mode !== 'modern-only' && mode !== 'win7x64-only' && legacyArtifacts) {
    const hasMatchingLegacyExe = Boolean(
      legacyArtifacts.exePath &&
        fs.existsSync(legacyArtifacts.exePath) &&
        typeof legacyArtifacts.remoteName === 'string' &&
        legacyArtifacts.remoteName.trim().length > 0
    );
    if (hasMatchingLegacyExe) {
      items.push({ localFile: legacyArtifacts.exePath, remoteName: legacyArtifacts.remoteName });
      if (legacyArtifacts.blockmapPath && fs.existsSync(legacyArtifacts.blockmapPath)) {
        items.push({
          localFile: legacyArtifacts.blockmapPath,
          remoteName: `${legacyArtifacts.remoteName}.blockmap`,
        });
      }
      if (legacyArtifacts.sha256Path && fs.existsSync(legacyArtifacts.sha256Path)) {
        items.push({
          localFile: legacyArtifacts.sha256Path,
          remoteName: `${legacyArtifacts.remoteName}.sha256`,
        });
      }
      // Invariant: NEVER upload an orphan legacy.yml unless matching Universal Setup .exe is uploaded alongside it
      if (legacyArtifacts.legacyYmlPath && fs.existsSync(legacyArtifacts.legacyYmlPath)) {
        items.push({ localFile: legacyArtifacts.legacyYmlPath, remoteName: 'legacy.yml' });
      }
    }
  }

  if (
    !isBeta &&
    smartInstallerArtifacts &&
    smartInstallerArtifacts.exePath &&
    fs.existsSync(smartInstallerArtifacts.exePath)
  ) {
    items.push({
      localFile: smartInstallerArtifacts.exePath,
      remoteName: smartInstallerArtifacts.remoteName,
    });
    if (smartInstallerArtifacts.sha256Path && fs.existsSync(smartInstallerArtifacts.sha256Path)) {
      items.push({
        localFile: smartInstallerArtifacts.sha256Path,
        remoteName: `${smartInstallerArtifacts.remoteName}.sha256`,
      });
    }
    if (smartInstallerArtifacts.zipPath && fs.existsSync(smartInstallerArtifacts.zipPath) && smartInstallerArtifacts.zipRemoteName) {
      items.push({
        localFile: smartInstallerArtifacts.zipPath,
        remoteName: smartInstallerArtifacts.zipRemoteName,
      });
    }
  }

  if (!isBeta && Array.isArray(thinClientArtifacts) && thinClientArtifacts.length > 0) {
    for (const tc of thinClientArtifacts) {
      if (!tc || !tc.exePath || !fs.existsSync(tc.exePath) || !tc.remoteName) continue;
      items.push({ localFile: tc.exePath, remoteName: tc.remoteName });
      if (tc.sha256Path && fs.existsSync(tc.sha256Path)) {
        items.push({ localFile: tc.sha256Path, remoteName: `${tc.remoteName}.sha256` });
      }
    }
  }

  if (!isBeta && manifestPath) {
    items.push({ localFile: manifestPath, remoteName: 'latest.json' });
  }

  return items;
}

function getChangelogNotes(version) {
  const changelogPath = path.join(rootDir, 'CHANGELOG.md');
  if (!fs.existsSync(changelogPath)) return '';
  const content = fs.readFileSync(changelogPath, 'utf8');
  const escapedVersion = String(version).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`##\\s*\\[v?${escapedVersion}\\][^\\n]*\\n([\\s\\S]*?)(?=\\n##\\s*\\[|$)`);
  const match = content.match(regex);
  return match ? match[1].trim() : '';
}

function getUserFriendlyReleaseNotes(version) {
  const section = getChangelogNotes(version);
  if (!section) return '';

  // 1. Prefer explicit plain-Arabic user summary block when authored in CHANGELOG.md
  const markerMatch = section.match(/<!--\s*user-notes:start\s*-->([\s\S]*?)<!--\s*user-notes:end\s*-->/i);
  if (markerMatch && markerMatch[1] && markerMatch[1].trim()) {
    return markerMatch[1].trim();
  }

  // 2. Fallback: extract clean `###` titles without dates/file paths
  const headings = section
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^###\s+/.test(l))
    .map((l) =>
      l
        .replace(/^###\s+/, '')
        .replace(/\s*[—–-]\s*20\d{2}-\d{2}-\d{2}\s*$/, '')
        .replace(/\([^)]*(?:apps\/|packages\/|tests\/|tools\/|\.tsx?|\.jsx?|\.mjs)[^)]*\)/gi, '')
        .replace(/[*_`]+/g, '')
        .trim()
    )
    .filter(Boolean);

  if (headings.length > 0) {
    return headings.slice(0, 8).map((h) => `- ${h}`).join('\n');
  }

  return '';
}

function readPeProductVersion(exePath) {
  const escaped = exePath.replace(/'/g, "''");
  return execFileSync(
    'powershell.exe',
    ['-NoProfile', '-Command', `(Get-Item -LiteralPath '${escaped}').VersionInfo.ProductVersion`],
    { encoding: 'utf8' }
  ).trim();
}

function inspectModernBuild(version) {
  if (!fs.existsSync(distDir)) {
    throw new Error(`مجلد المخرجات غير موجود: ${distDir}`);
  }
  const files = fs.readdirSync(distDir);
  const sanitizedRemoteName = `Labryo.LIMS.Setup.${version}.exe`;
  const setupExe = files.find(
    (f) =>
      f.endsWith('.exe') &&
      !f.includes('Portable') &&
      !f.includes('Smart-Installer') &&
      !f.includes('Universal') &&
      f !== sanitizedRemoteName &&
      f.includes('Setup') &&
      f.includes(version)
  );

  if (!setupExe) {
    throw new Error(`لم يتم العثور على أي ملف تثبيت .exe للإصدار ${version} في مجلد: ${distDir}`);
  }

  const setupExePath = path.join(distDir, setupExe);
  const productVersion = readPeProductVersion(setupExePath);
  if (productVersion !== version) {
    throw new Error(`تعارض في الإصدار الداخلي: الملف يحمل ${productVersion} والمطلوب ${version}`);
  }

  const fileStats = fs.statSync(setupExePath);
  const fileBuffer = fs.readFileSync(setupExePath);
  const sha256Hash = crypto.createHash('sha256').update(fileBuffer).digest('hex');
  const sha512Hash = crypto.createHash('sha512').update(fileBuffer).digest('base64');
  const sha256Path = `${setupExePath}.sha256`;
  fs.writeFileSync(sha256Path, sha256Hash, 'utf8');

  const tag = `v${version}`;
  const downloadUrl = `https://github.com/${OWNER}/${REPO}/releases/download/${tag}/${sanitizedRemoteName}`;
  const releaseDate = new Date().toISOString();

  return {
    channel: {
      version,
      tag,
      filename: sanitizedRemoteName,
      localFilename: setupExe,
      url: downloadUrl,
      downloadUrl,
      sha256: sha256Hash,
      sizeBytes: fileStats.size,
      arch: 'x64',
      minOs: 'Windows 10 / 11 (64-bit)',
      releaseDate,
    },
    artifacts: {
      exePath: setupExePath,
      remoteName: sanitizedRemoteName,
      blockmapPath: `${setupExePath}.blockmap`,
      sha256Path,
      sha512Hash,
      sizeBytes: fileStats.size,
      releaseDate,
    },
  };
}

function inspectModernPatchBuild(version, tag = `v${version}`) {
  const remoteName = `Labryo.LIMS.Patch.${version}.exe`;
  const exePath = path.join(distDir, remoteName);
  if (!fs.existsSync(exePath)) {
    return null;
  }

  const productVersion = readPeProductVersion(exePath);
  if (productVersion !== version) {
    throw new Error(`تعارض في الإصدار الداخلي لمثبّت الترقية الخفيف: الملف يحمل ${productVersion} والمطلوب ${version}`);
  }

  const runtimeManifest =
    readBaseRuntimeManifest(path.join(distDir, 'win-unpacked', 'resources', 'engine', RUNTIME_MANIFEST_FILENAME)) ||
    readBaseRuntimeManifest(path.join(desktopDir, 'engine', RUNTIME_MANIFEST_FILENAME));
  if (!runtimeManifest || !isValidSha256(runtimeManifest.baseRuntimeHash)) {
    throw new Error(`تعذر العثور على base-runtime.json صالح لمثبّت الترقية الخفيف (${remoteName}).`);
  }

  const stats = fs.statSync(exePath);
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(exePath)).digest('hex');
  const sha256Path = `${exePath}.sha256`;
  fs.writeFileSync(sha256Path, `${sha256} *${remoteName}\n`, 'utf8');

  return {
    meta: {
      version,
      filename: remoteName,
      url: `https://github.com/${OWNER}/${REPO}/releases/download/${tag}/${remoteName}`,
      sha256,
      sizeBytes: stats.size,
      requiredBaseRuntimeHash: runtimeManifest.baseRuntimeHash,
      minShellVersion: '2.6.0',
    },
    artifacts: {
      exePath,
      remoteName,
      sha256Path,
    },
  };
}

function inspectWin7X64Build(expectedVersion) {
  if (!fs.existsSync(distWin7X64Dir)) {
    return null;
  }
  const files = fs.readdirSync(distWin7X64Dir);
  const remoteName = `Labryo.LIMS.Win7x64.Setup.${expectedVersion}.exe`;
  const setupExe = files.find(
    (f) =>
      f.endsWith('.exe') &&
      !f.includes('elevate') &&
      !f.includes('unins') &&
      !f.includes('Smart-Installer') &&
      f.includes('Win7x64') &&
      f.includes(expectedVersion)
  );
  if (!setupExe) {
    return null;
  }

  const setupExePath = path.join(distWin7X64Dir, setupExe);
  const productVersion = readPeProductVersion(setupExePath);
  if (productVersion !== expectedVersion) {
    throw new Error(
      `تعارض في الإصدار الداخلي لنسخة Win7x64: الملف يحمل ${productVersion} والمطلوب ${expectedVersion}`
    );
  }

  const stats = fs.statSync(setupExePath);
  const buf = fs.readFileSync(setupExePath);
  const sha256Hash = crypto.createHash('sha256').update(buf).digest('hex');
  const sha512Hash = crypto.createHash('sha512').update(buf).digest('base64');
  const sha256Path = `${setupExePath}.sha256`;
  fs.writeFileSync(sha256Path, `${sha256Hash} *${remoteName}\n`, 'utf8');

  const releaseDate = new Date().toISOString();
  const win7x64YmlPath = path.join(distWin7X64Dir, 'win7x64.yml');
  const ymlContent = `version: ${expectedVersion}
files:
  - url: ${remoteName}
    sha512: ${sha512Hash}
    size: ${stats.size}
path: ${remoteName}
sha512: ${sha512Hash}
releaseDate: '${releaseDate}'
`;
  fs.writeFileSync(win7x64YmlPath, ymlContent, 'utf8');

  const tag = `v${expectedVersion}`;
  const downloadUrl = `https://github.com/${OWNER}/${REPO}/releases/download/${tag}/${remoteName}`;

  return {
    channel: {
      version: expectedVersion,
      tag,
      filename: remoteName,
      localFilename: setupExe,
      url: downloadUrl,
      downloadUrl,
      sha256: sha256Hash,
      sizeBytes: stats.size,
      arch: 'x64',
      minOs: 'Windows 7 SP1 / 8 / 8.1 (64-bit)',
      releaseDate,
    },
    artifacts: {
      exePath: setupExePath,
      remoteName,
      blockmapPath: `${setupExePath}.blockmap`,
      sha256Path,
      win7x64YmlPath,
      sha512Hash,
      sizeBytes: stats.size,
      releaseDate,
    },
  };
}

function inspectLegacyBuild(fallbackVersion) {
  if (!fs.existsSync(distLegacyDir)) {
    return null;
  }
  const legacyFiles = fs.readdirSync(distLegacyDir);
  const legacyExe = legacyFiles.find(
    (f) => f.endsWith('.exe') && !f.includes('elevate') && !f.includes('unins') && !f.includes('Smart-Installer')
  );
  if (!legacyExe) {
    return null;
  }

  const legacyExePath = path.join(distLegacyDir, legacyExe);
  const legacyYmlPath = path.join(distLegacyDir, 'legacy.yml');

  let legacyVersion = '';
  if (fs.existsSync(legacyYmlPath)) {
    legacyVersion = parseLegacyYmlVersion(fs.readFileSync(legacyYmlPath, 'utf8'));
  }
  if (!legacyVersion) {
    try {
      legacyVersion = readPeProductVersion(legacyExePath);
    } catch {
      legacyVersion = fallbackVersion;
    }
  }
  legacyVersion = legacyVersion || fallbackVersion;

  const stats = fs.statSync(legacyExePath);
  const buf = fs.readFileSync(legacyExePath);
  const sha256Hash = crypto.createHash('sha256').update(buf).digest('hex');
  const sha256Path = `${legacyExePath}.sha256`;
  fs.writeFileSync(sha256Path, sha256Hash, 'utf8');

  const tag = `v${legacyVersion}`;
  const legacyRemoteName = `Labryo.LIMS.Universal.Setup.${legacyVersion}.exe`;
  const downloadUrl = `https://github.com/${OWNER}/${REPO}/releases/download/${tag}/${legacyRemoteName}`;

  if (fs.existsSync(legacyYmlPath)) {
    let legContent = fs.readFileSync(legacyYmlPath, 'utf8');
    legContent = legContent
      .replace(/- url:.*$/m, `- url: ${legacyRemoteName}`)
      .replace(/^path:.*$/m, `path: ${legacyRemoteName}`);
    fs.writeFileSync(legacyYmlPath, legContent, 'utf8');
  }

  return {
    channel: {
      version: legacyVersion,
      tag,
      filename: legacyRemoteName,
      localFilename: legacyExe,
      url: downloadUrl,
      downloadUrl,
      sha256: sha256Hash,
      sizeBytes: stats.size,
      arch: 'ia32',
      minOs: 'Windows 7 SP1 / 8 / 8.1 / 10 (32-bit & 64-bit)',
      lts: true,
      releaseDate: new Date().toISOString(),
    },
    artifacts: {
      exePath: legacyExePath,
      remoteName: legacyRemoteName,
      blockmapPath: `${legacyExePath}.blockmap`,
      sha256Path,
      legacyYmlPath: fs.existsSync(legacyYmlPath) ? legacyYmlPath : null,
      sizeBytes: stats.size,
    },
  };
}

function inspectSmartInstaller(tag) {
  const remoteName = 'Labryo-LIMS-Smart-Installer.exe';
  const exePath = path.join(distDir, remoteName);
  if (!fs.existsSync(exePath)) {
    return null;
  }
  const stats = fs.statSync(exePath);
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(exePath)).digest('hex');
  const sha256Path = `${exePath}.sha256`;
  fs.writeFileSync(sha256Path, `${sha256}\n`, 'utf8');

  const zipRemoteName = 'Labryo-LIMS-Smart-Installer.zip';
  const zipPath = path.join(distDir, zipRemoteName);
  let zipMeta = {};
  if (fs.existsSync(zipPath)) {
    const zStats = fs.statSync(zipPath);
    const zSha = crypto.createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex');
    zipMeta = {
      zipFilename: zipRemoteName,
      zipUrl: `https://github.com/${OWNER}/${REPO}/releases/download/${tag}/${zipRemoteName}`,
      zipSha256: zSha,
      zipSizeBytes: zStats.size,
    };
  }

  return {
    meta: {
      filename: remoteName,
      url: `https://github.com/${OWNER}/${REPO}/releases/download/${tag}/${remoteName}`,
      sha256,
      sizeBytes: stats.size,
      ...zipMeta,
    },
    artifacts: {
      exePath,
      remoteName,
      sha256Path,
      zipPath: fs.existsSync(zipPath) ? zipPath : null,
      zipRemoteName,
    },
  };
}

function inspectThinClientBuilds(expectedVersion, tag = `v${expectedVersion}`) {
  if (!fs.existsSync(distClientDir)) {
    return null;
  }
  const candidates = [
    {
      key: 'modern',
      remoteName: `Labryo.LIMS.Client.Setup.${expectedVersion}.exe`,
      arch: 'x64',
      minOs: 'Windows 10 / 11 (64-bit)',
    },
    {
      key: 'win7',
      remoteName: `Labryo.LIMS.Client.Win7-x64.Setup.${expectedVersion}.exe`,
      arch: 'x64',
      minOs: 'Windows 7 SP1 / 8 / 8.1 (64-bit)',
    },
  ];
  const meta = {};
  const artifacts = [];
  for (const cand of candidates) {
    const exePath = path.join(distClientDir, cand.remoteName);
    if (!fs.existsSync(exePath)) continue;
    const stats = fs.statSync(exePath);
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(exePath)).digest('hex');
    const sha256Path = `${exePath}.sha256`;
    fs.writeFileSync(sha256Path, `${sha256} *${cand.remoteName}\n`, 'utf8');
    const downloadUrl = `https://github.com/${OWNER}/${REPO}/releases/download/${tag}/${cand.remoteName}`;
    meta[cand.key] = {
      version: expectedVersion,
      tag,
      filename: cand.remoteName,
      url: downloadUrl,
      downloadUrl,
      sha256,
      sizeBytes: stats.size,
      arch: cand.arch,
      minOs: cand.minOs,
      releaseDate: new Date().toISOString(),
    };
    artifacts.push({
      key: cand.key,
      exePath,
      remoteName: cand.remoteName,
      sha256Path,
      sha256,
      sizeBytes: stats.size,
      downloadUrl,
    });
  }
  if (artifacts.length === 0) return null;
  return { meta, artifacts };
}

function detectDesktopShellChangedSinceTag(repoRoot, sinceTag) {
  const cleanTag = String(sinceTag || '').trim();
  if (!cleanTag) {
    return { checked: false, changed: false, files: [] };
  }
  const desktopShellPaths = [
    'apps/desktop/main.js',
    'apps/desktop/preload.js',
    'apps/desktop/services',
    'apps/desktop/package.json',
    'apps/desktop/electron-builder-lan-client.json',
    'apps/desktop/electron-builder-lan-client-win7.json',
    'apps/desktop/installer-lan-client.nsh',
  ];
  try {
    const out = execFileSync(
      'git',
      ['diff', '--name-only', `${cleanTag}..HEAD`, '--', ...desktopShellPaths],
      {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      }
    );
    const files = String(out || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    return { checked: true, changed: files.length > 0, files };
  } catch {
    return { checked: false, changed: false, files: [] };
  }
}

async function runCli() {
  const parsedArgs = parsePublishArgs(process.argv.slice(2));
  const VERSION = desktopPkg.version || '1.0.2';
  const TAG = `v${VERSION}`;

  console.log('\n======================================================');
  console.log(`  [LIS-RELEASE] معالجة وتوزيع إصدار المختبر: ${VERSION} (${TAG}) | الوضع: ${parsedArgs.mode}`);
  console.log('======================================================');

  // 0. حارس أمان الإصدارات قبل البناء والنشر (تطابق ملفات الإصدار + نظافة Git + مطابقة الوسم المدفوع)
  if (!parsedArgs.legacyOnly) {
    const guardRes = assertReleaseGitAndVersionGuard({
      rootDir,
      isPublishMode: parsedArgs.shouldPublish,
      expectedVersion: VERSION,
      expectedTag: TAG,
      legacyOnly: false,
      verifyRemoteTag: true,
    });
    console.log(
      `✅ [RELEASE-GUARD] تم التحقق بنجاح: v${guardRes.version} (${Object.keys(guardRes.versions || {}).length} ملفات متطابقة${parsedArgs.shouldPublish ? `, Git نظيف، الوسم ${guardRes.tag} مدفوع ومطابق` : ''})`
    );
  }

  // 1. خيار البناء قبل التجهيز
  if (parsedArgs.shouldBuild) {
    const allowSame = parsedArgs.allowSameVersion ? ' --allow-same-version' : '';
    if (parsedArgs.legacyOnly) {
      console.log('⚠️ وضع --legacy-only يستخدم مخرجات apps/desktop/dist-legacy الجاهزة (تخطي بناء modern).');
    } else if (parsedArgs.win7x64Only) {
      console.log('جاري بناء مثبت Windows 7/8/8.1 (64-bit) عبر tools/build-legacy-installer.js --x64...');
      execSync(`node tools/build-legacy-installer.js --x64 --no-desktop-copy${allowSame}`, { cwd: rootDir, stdio: 'inherit' });
    } else {
      console.log('جاري بناء مثبت سطح المكتب عبر tools/build-standalone-installer.js --rebuild...');
      execSync(`node tools/build-standalone-installer.js --rebuild${allowSame}`, { cwd: rootDir, stdio: 'inherit' });
      if (parsedArgs.includeWin7x64) {
        console.log('جاري بناء مثبت Windows 7/8/8.1 (64-bit) عبر tools/build-legacy-installer.js --x64 --skip-web-build...');
        execSync(`node tools/build-legacy-installer.js --x64 --skip-web-build --no-desktop-copy${allowSame}`, {
          cwd: rootDir,
          stdio: 'inherit',
        });
      }
      if (parsedArgs.includeThinClient && !parsedArgs.isBetaChannel) {
        console.log('جاري بناء مثبّتَي الأجهزة الفرعية (Thin Client modern + win7) بطلب صريح (--with-thin-client)...');
        execSync('node tools/build-lan-client-installer.js', { cwd: rootDir, stdio: 'inherit' });
        execSync('node tools/build-lan-client-installer.js --target=win7', { cwd: rootDir, stdio: 'inherit' });
      }
    }
  }

  fs.mkdirSync(distDir, { recursive: true });
  const manifestPath = path.join(distDir, 'latest.json');

  // قراءة latest.json السابق محلياً (ومن GitHub عند النشر إذا لزم) للحفاظ الكامل على القنوات غير المعدّلة
  let existingManifest = readExistingManifest(manifestPath);
  if (
    parsedArgs.shouldPublish &&
    !parsedArgs.skipRemoteManifestFetch &&
    (!existingManifest ||
      !isValidChannelEntry(existingManifest.legacy) ||
      ((parsedArgs.legacyOnly || parsedArgs.win7x64Only) && !isValidChannelEntry(existingManifest.modern)) ||
      (!parsedArgs.win7x64Only && !isValidChannelEntry(existingManifest.win7x64)) ||
      (!parsedArgs.includeThinClient && !isValidChannelEntry(existingManifest.thinClient?.modern)) ||
      (parsedArgs.skipSmartInstaller && !isValidSha256(existingManifest.smartInstaller?.sha256)))
  ) {
    const remoteManifest = await fetchJsonUrl(
      `https://github.com/${OWNER}/${REPO}/releases/latest/download/latest.json`
    );
    if (remoteManifest) {
      existingManifest = {
        ...(remoteManifest || {}),
        ...(existingManifest || {}),
        modern: isValidChannelEntry(existingManifest?.modern)
          ? existingManifest.modern
          : remoteManifest.modern,
        win7x64: isValidChannelEntry(existingManifest?.win7x64)
          ? existingManifest.win7x64
          : remoteManifest.win7x64,
        legacy: isValidChannelEntry(existingManifest?.legacy)
          ? existingManifest.legacy
          : remoteManifest.legacy,
        thinClient:
          existingManifest?.thinClient &&
          (isValidChannelEntry(existingManifest.thinClient.modern) ||
            isValidChannelEntry(existingManifest.thinClient.win7))
            ? existingManifest.thinClient
            : remoteManifest.thinClient,
        smartInstaller: isValidSha256(existingManifest?.smartInstaller?.sha256)
          ? existingManifest.smartInstaller
          : remoteManifest.smartInstaller,
      };
    }
  }

  let modernResult = null;
  let modernPatchResult = null;
  let win7x64Result = null;
  let legacyResult = null;

  if (!parsedArgs.legacyOnly && !parsedArgs.win7x64Only) {
    modernResult = inspectModernBuild(VERSION);
    console.log(`✅ تم التحقق بنجاح من ملف التثبيت الحديث (modern x64): ${modernResult.channel.localFilename}`);
    console.log(`   الإصدار: ${modernResult.channel.version} | الحجم: ${(modernResult.channel.sizeBytes / (1024 * 1024)).toFixed(2)} MB`);
    console.log(`   SHA-256: ${modernResult.channel.sha256}`);

    modernPatchResult = inspectModernPatchBuild(VERSION, TAG);
    if (modernPatchResult) {
      console.log(
        `⚡ تم التحقق من مثبّت الترقية الخفيف (Lightweight Patch): ${modernPatchResult.meta.filename} (${(modernPatchResult.meta.sizeBytes / (1024 * 1024)).toFixed(2)} MB)`
      );
      console.log(`   Base Runtime Hash: ${modernPatchResult.meta.requiredBaseRuntimeHash}`);
    }
  }

  if (!parsedArgs.legacyOnly && !parsedArgs.isBetaChannel && (parsedArgs.win7x64Only || parsedArgs.includeWin7x64 || !parsedArgs.modernOnly)) {
    win7x64Result = inspectWin7X64Build(VERSION);
    if (win7x64Result) {
      console.log(`✅ تم تجهيز مثبت Windows 7/8/8.1 (win7x64): ${win7x64Result.channel.localFilename}`);
      console.log(`   الإصدار: ${win7x64Result.channel.version} | الحجم: ${(win7x64Result.channel.sizeBytes / (1024 * 1024)).toFixed(2)} MB`);
      console.log(`   SHA-256: ${win7x64Result.channel.sha256}`);
    } else if (parsedArgs.win7x64Only) {
      throw new Error(`لم يتم العثور على مثبت Win7x64 للإصدار ${VERSION} في مجلد: ${distWin7X64Dir}`);
    }
  }

  if (!parsedArgs.modernOnly && !parsedArgs.win7x64Only) {
    legacyResult = inspectLegacyBuild(VERSION);
    if (legacyResult) {
      console.log(`📦 تم تجهيز مثبت النسخة الشاملة (legacy ia32): ${legacyResult.channel.localFilename}`);
      console.log(`   الإصدار: ${legacyResult.channel.version} | الحجم: ${(legacyResult.channel.sizeBytes / (1024 * 1024)).toFixed(2)} MB`);
      console.log(`   SHA-256: ${legacyResult.channel.sha256}`);
    } else if (parsedArgs.legacyOnly) {
      throw new Error(`لم يتم العثور على مثبت النسخة الشاملة في مجلد: ${distLegacyDir}`);
    }
  } else {
    console.log('🔒 سيتم الحفاظ على بيانات قناة legacy LTS (v2.4.6 32-bit) في latest.json دون مسح أو استبدال.');
  }

  const releaseTag = parsedArgs.legacyOnly && legacyResult ? legacyResult.channel.tag : TAG;
  const releaseVersion = parsedArgs.legacyOnly && legacyResult ? legacyResult.channel.version : VERSION;

  if (parsedArgs.legacyOnly && parsedArgs.shouldPublish) {
    const legacyGuardRes = assertReleaseGitAndVersionGuard({
      rootDir,
      isPublishMode: true,
      expectedVersion: releaseVersion,
      expectedTag: releaseTag,
      legacyOnly: true,
      verifyRemoteTag: true,
    });
    console.log(
      `✅ [RELEASE-GUARD] تم التحقق بنجاح لقناة legacy: v${legacyGuardRes.version} (Git نظيف، الوسم ${legacyGuardRes.tag} مدفوع ومطابق)`
    );
  }

  const smartInstallerResult = parsedArgs.skipSmartInstaller ? null : inspectSmartInstaller(releaseTag);
  const thinClientResult =
    !parsedArgs.isBetaChannel && parsedArgs.includeThinClient
      ? inspectThinClientBuilds(releaseVersion, releaseTag)
      : null;

  if (!parsedArgs.isBetaChannel && !parsedArgs.includeThinClient) {
    const preservedThinTag =
      existingManifest?.thinClient?.modern?.tag || existingManifest?.thinClient?.win7?.tag || '';
    console.log(
      `🔒 تم تخطي رفع ملفات الأجهزة الفرعية (Thin Client ~176 MB) افتراضياً لعدم تمرير --with-thin-client؛ سيتم الحفاظ على بيانات آخر نسخة منشورة (${preservedThinTag || 'السابقة'}) في latest.json.`
    );
    if (preservedThinTag) {
      const shellDiff = detectDesktopShellChangedSinceTag(rootDir, preservedThinTag);
      if (shellDiff.checked && shellDiff.changed) {
        console.log(
          `💡 ملاحظة: تم رصد تعديلات في غلاف سطح المكتب (apps/desktop/) منذ ${preservedThinTag} (${shellDiff.files.slice(0, 4).join(', ')}${shellDiff.files.length > 4 ? '...' : ''}). إذا أردت تحديث عميل الأجهزة الفرعية بهذه التعديلات أعد التشغيل مع --with-thin-client.`
        );
      }
    }
  } else if (!parsedArgs.isBetaChannel && parsedArgs.includeThinClient && !thinClientResult) {
    throw new Error(
      `تم تمرير --with-thin-client لكن لم يتم العثور على مثبّتَي العميل الفرعي للإصدار ${releaseVersion} داخل apps/desktop/dist-client (أضف --build أو ابنِهما بـ tools/build-lan-client-installer.js).`
    );
  }

  // 2. توليد بيان التحديث متعدد القنوات latest.json (يُستخدم للقناة المستقرة stable فقط؛ beta لا يكتب فوق الإنتاج)
  const manifest = buildDualChannelManifest({
    productName: desktopPkg.build?.productName || 'Labryo LIMS',
    releaseNotes:
      getUserFriendlyReleaseNotes(releaseVersion) ||
      `تحديث Labryo LIMS ${releaseTag}: تحسينات السرعة والاستقرار والأمان.`,
    mandatory: false,
    mode: parsedArgs.mode,
    freshModern: modernResult ? modernResult.channel : null,
    freshWin7X64: win7x64Result ? win7x64Result.channel : null,
    freshLegacy: legacyResult ? legacyResult.channel : null,
    existingManifest,
    cliOverrides: parsedArgs.legacyOverrides,
    rolloutOverrides: parsedArgs.rolloutOverrides,
    env: process.env,
    smartInstaller: smartInstallerResult ? smartInstallerResult.meta : null,
    thinClient: thinClientResult ? thinClientResult.meta : null,
    modernPatch: modernPatchResult ? modernPatchResult.meta : null,
  });

  if (!parsedArgs.isBetaChannel) {
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
    console.log(`✅ تم إنشاء بيان الإصدار متعدد القنوات: ${manifestPath}`);
  } else {
    console.log('🧪 قناة Pilot/Beta مفعّلة: لن يتم تعديل ملف الإنتاج latest.json أو stable.yml.');
  }
  if (manifest.modern) {
    console.log(`   • modern:  v${manifest.modern.version} -> ${manifest.modern.filename}`);
  }
  if (manifest.win7x64) {
    console.log(`   • win7x64: v${manifest.win7x64.version} -> ${manifest.win7x64.filename}`);
  }
  console.log(`   • legacy:  v${manifest.legacy.version} -> ${manifest.legacy.filename} (32-bit LTS محفوظ وموثّق بـ SHA-256)`);

  // 3. النشر على GitHub Releases فقط إذا تم تمرير --publish
  if (!parsedArgs.shouldPublish) {
    console.log('\n💡 للمزامنة والرفع المباشر إلى مستودع التحديثات، أضف الخيار --publish');
    return;
  }

  console.log('\n--- جاري رفع التحديث ومشاركته للمستخدمين على GitHub Releases ---');

  const envPath = path.join(rootDir, '.env');
  let token = null;
  if (fs.existsSync(envPath)) {
    const envContent = fs.readFileSync(envPath, 'utf8');
    const tokenMatch = envContent.match(/GH_TOKEN=([^\r\n]+)/);
    if (tokenMatch) token = tokenMatch[1].trim();
  }
  token = token || process.env.GH_TOKEN;

  if (!token) {
    throw new Error('لم يتم العثور على GH_TOKEN في ملف .env أو متغيرات النظام!');
  }

  function apiRequest(apiPath, method = 'GET', body = null, headers = {}) {
    return new Promise((resolve, reject) => {
      const options = {
        hostname: 'api.github.com',
        path: apiPath,
        method,
        headers: {
          'User-Agent': 'NodeJS-Labryo-Deployment',
          Authorization: 'token ' + token,
          Accept: 'application/vnd.github.v3+json',
          ...headers,
          ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}),
        },
      };
      const req = https.request(options, (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: data ? JSON.parse(data) : null });
          } catch {
            resolve({ status: res.statusCode, raw: data });
          }
        });
      });
      req.on('error', reject);
      if (body) req.write(body);
      req.end();
    });
  }

  function uploadAsset(uploadUrlTemplate, filePath, fileName) {
    return new Promise((resolve, reject) => {
      const cleanUrl = uploadUrlTemplate.split('{')[0];
      const uploadUrl = new URL(cleanUrl);
      uploadUrl.searchParams.set('name', fileName);

      const stats = fs.statSync(filePath);
      console.log(`جاري رفع: ${fileName} (${(stats.size / 1024 / 1024).toFixed(2)} MB)...`);

      const fileStream = fs.createReadStream(filePath);
      const req = https.request(
        {
          hostname: uploadUrl.hostname,
          path: uploadUrl.pathname + uploadUrl.search,
          method: 'POST',
          headers: {
            'User-Agent': 'NodeJS-Labryo-Deployment',
            Authorization: 'token ' + token,
            'Content-Type': 'application/octet-stream',
            'Content-Length': stats.size,
            Accept: 'application/vnd.github.v3+json',
          },
        },
        (res) => {
          let data = '';
          res.on('data', (chunk) => (data += chunk));
          res.on('end', () => {
            try {
              const parsed = data ? JSON.parse(data) : null;
              if (res.statusCode >= 200 && res.statusCode < 300) {
                console.log(`✅ اكتمل رفع ${fileName} بنجاح! [${res.statusCode}]`);
                resolve(parsed);
              } else {
                console.error(`فشل رفع ${fileName}: HTTP ${res.statusCode}`, parsed);
                reject(new Error(`Upload failed with status ${res.statusCode}`));
              }
            } catch (e) {
              reject(e);
            }
          });
        }
      );

      req.on('error', reject);

      let uploadedBytes = 0;
      let lastLog = 0;
      fileStream.on('data', (chunk) => {
        uploadedBytes += chunk.length;
        const pct = stats.size > 0 ? Math.floor((uploadedBytes / stats.size) * 100) : 100;
        if (pct >= lastLog + 25 || pct === 100) {
          console.log(`  نسبة الرفع لـ ${fileName}: ${pct}% (${(uploadedBytes / 1024 / 1024).toFixed(1)} MB)`);
          lastLog = pct;
        }
      });

      fileStream.pipe(req);
    });
  }

  console.log('1. الاستعلام عن بيانات الإصدار من المستودع...');
  let releaseRes = await apiRequest(`/repos/${OWNER}/${REPO}/releases/tags/${releaseTag}`);
  let release = releaseRes.data;

  if (!release || releaseRes.status === 404) {
    const allReleasesRes = await apiRequest(`/repos/${OWNER}/${REPO}/releases`);
    if (Array.isArray(allReleasesRes.data)) {
      const escapedVer = releaseVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const exactVerTokenRegex = new RegExp(`(?:^|\\s|v)${escapedVer}(?=$|\\s)`, 'i');
      release = allReleasesRes.data.find(
        (r) =>
          r.tag_name === releaseTag ||
          r.name === releaseVersion ||
          (r.name && exactVerTokenRegex.test(r.name))
      );
    }
  }

  const changelogSection = getChangelogNotes(releaseVersion);
  const userFriendlyNotes = getUserFriendlyReleaseNotes(releaseVersion);
  const firstLineMatch = changelogSection ? changelogSection.match(/-\s+\*\*([^*]+)\*\*/) : null;
  const subtitle = firstLineMatch ? firstLineMatch[1].trim() : 'تحديث شامل ومستقر لنظام المختبرات الطبية';
  const releaseTitle = `Labryo Clinical LIMS ${releaseTag} - ${subtitle}`;
  const releaseBody = userFriendlyNotes || 'تحسينات عامة على سرعة وأداء واستقرار البرنامج.';

  if (!release) {
    console.log(`2. إنشاء الإصدار الجديد ${releaseTag} على GitHub (${parsedArgs.isBetaChannel ? 'Pre-release / Pilot Beta' : 'Stable'})...`);
    const createRes = await apiRequest(
      `/repos/${OWNER}/${REPO}/releases`,
      'POST',
      JSON.stringify({
        tag_name: releaseTag,
        target_commitish: 'main',
        name: releaseTitle,
        body: releaseBody,
        draft: false,
        prerelease: Boolean(parsedArgs.isBetaChannel),
      }),
      { 'Content-Type': 'application/json' }
    );

    if (createRes.status >= 200 && createRes.status < 300) {
      release = createRes.data;
      console.log(`تم إنشاء الإصدار بنجاح! المعرف: ${release.id}`);
    } else {
      throw new Error(`فشل إنشاء الإصدار: ${createRes.status}`);
    }
  } else {
    console.log(`تم العثور على الإصدار (ID: ${release.id}, Draft: ${release.draft}, Prerelease: ${release.prerelease})`);
    if (release.draft) {
      console.log('نشر الإصدار وإلغاء حالة المسودة (Publishing Draft)...');
      const updateRes = await apiRequest(
        `/repos/${OWNER}/${REPO}/releases/${release.id}`,
        'PATCH',
        JSON.stringify({
          draft: false,
          prerelease: Boolean(parsedArgs.isBetaChannel),
          tag_name: releaseTag,
          name: releaseTitle,
          body: releaseBody,
        }),
        { 'Content-Type': 'application/json' }
      );
      if (updateRes.status >= 200 && updateRes.status < 300) {
        release = updateRes.data;
        console.log('✅ تم نشر الإصدار بنجاح وإلغاء المسودة!');
      } else {
        console.warn(`تحذير أثناء نشر المسودة: ${updateRes.status}`, updateRes.data);
      }
    }
  }

  let modernArtifactsForUpload = null;
  if (!parsedArgs.legacyOnly && modernResult) {
    const latestYml = path.join(distDir, 'latest.yml');
    const stableYml = path.join(distDir, 'stable.yml');
    const betaYml = path.join(distDir, 'beta.yml');
    const ymlContent = `version: ${modernResult.channel.version}
files:
  - url: ${modernResult.artifacts.remoteName}
    sha512: ${modernResult.artifacts.sha512Hash}
    size: ${modernResult.artifacts.sizeBytes}
path: ${modernResult.artifacts.remoteName}
sha512: ${modernResult.artifacts.sha512Hash}
releaseDate: '${modernResult.artifacts.releaseDate}'
`;
    fs.writeFileSync(latestYml, ymlContent, 'utf8');
    if (parsedArgs.isBetaChannel) {
      fs.writeFileSync(betaYml, ymlContent, 'utf8');
    } else {
      fs.writeFileSync(stableYml, ymlContent, 'utf8');
    }

    modernArtifactsForUpload = {
      ...modernResult.artifacts,
      latestYmlPath: latestYml,
      ...(parsedArgs.isBetaChannel ? { betaYmlPath: betaYml } : { stableYmlPath: stableYml }),
    };
  }

  const itemsToUpload = collectUploadPlan({
    mode: parsedArgs.mode,
    channel: parsedArgs.channel,
    manifestPath: parsedArgs.isBetaChannel ? null : manifestPath,
    modernArtifacts: modernArtifactsForUpload,
    modernPatchArtifacts: modernPatchResult ? modernPatchResult.artifacts : null,
    win7x64Artifacts: win7x64Result ? win7x64Result.artifacts : null,
    legacyArtifacts: legacyResult ? legacyResult.artifacts : null,
    smartInstallerArtifacts: parsedArgs.isBetaChannel ? null : (smartInstallerResult ? smartInstallerResult.artifacts : null),
    thinClientArtifacts: parsedArgs.isBetaChannel ? [] : (thinClientResult ? thinClientResult.artifacts : []),
  });

  for (const item of itemsToUpload) {
    const itemStats = fs.statSync(item.localFile);
    const maxRetries = 5;
    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
      try {
        const latestRelRes = await apiRequest(`/repos/${OWNER}/${REPO}/releases/${release.id}`);
        const currentAssets = latestRelRes.data?.assets || [];
        const matched = currentAssets.find((a) => a.name === item.remoteName);

        if (matched) {
          if (
            matched.size === itemStats.size &&
            matched.state === 'uploaded' &&
            !parsedArgs.allowSameVersion
          ) {
            console.log(`الأصل ${item.remoteName} موجود بالفعل وبنفس الحجم، تم التحقق بنجاح.`);
            break;
          }
          console.log(`حذف الأصل السابق/الجزئي ${item.remoteName} (ID: ${matched.id}) قبل المحاولة #${attempt}...`);
          await apiRequest(`/repos/${OWNER}/${REPO}/releases/assets/${matched.id}`, 'DELETE');
          await new Promise((r) => setTimeout(r, 1500));
        }

        await uploadAsset(release.upload_url, item.localFile, item.remoteName);
        break;
      } catch (uploadErr) {
        console.warn(`⚠️ انقطاع أثناء رفع ${item.remoteName} (محاولة ${attempt}/${maxRetries}): ${uploadErr.message}`);
        if (attempt === maxRetries) throw uploadErr;
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }

  console.log('\n======================================================');
  console.log('🎉 تم نشر وتوزيع التحديث بنجاح تام للمستخدمين!');
  console.log('======================================================');
  if (manifest.modern) {
    console.log('\n📥 1. رابط التحميل المباشر للنسخة الحديثة (Modern Setup x64):');
    console.log(manifest.modern.url);
  }
  console.log('\n📥 2. رابط التحميل المباشر للنسخة الشاملة للأجهزة القديمة (Universal LTS 32/64-bit):');
  console.log(manifest.legacy.url);
  console.log('\n⚡ 3. رابط المثبّت الذكي التلقائي (Smart Installer):');
  console.log(`https://github.com/${OWNER}/${REPO}/releases/latest/download/Labryo-LIMS-Smart-Installer.exe`);
  console.log('\n🌐 4. صفحة الإصدار الرسمية على GitHub:');
  console.log(release.html_url || `https://github.com/${OWNER}/${REPO}/releases/tag/${releaseTag}`);
  console.log('======================================================\n');
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error('❌ خطأ أثناء معالجة/نشر الإصدار:', err && err.message ? err.message : err);
    process.exit(1);
  });
}

module.exports = {
  OWNER,
  REPO,
  DEFAULT_LEGACY_LTS_CHANNEL,
  DEFAULT_ROLLOUT_POLICY,
  parsePublishArgs,
  isValidSha256,
  isValidChannelEntry,
  normalizeChannelEntry,
  parseLegacyYmlVersion,
  readExistingManifest,
  resolveLegacyChannel,
  resolveModernChannel,
  resolveWin7X64Channel,
  resolveRolloutPolicy,
  inspectWin7X64Build,
  inspectModernPatchBuild,
  inspectThinClientBuilds,
  detectDesktopShellChangedSinceTag,
  buildDualChannelManifest,
  collectUploadPlan,
  getUserFriendlyReleaseNotes,
};
